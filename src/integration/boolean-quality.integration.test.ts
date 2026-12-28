import { describe, expect, it, vi } from 'vitest'
import { box, cylinder } from '../core/geometries'
import type { AMesh } from '../core/types'
import { v3 } from '../core/types/builders'
import { buildCavityBrick, checkMeshStl, rawUnionCounts } from './boolean-quality-support'

// fix-boolean-mesh-quality regression coverage: boolean results over closed
// solids must be printable out of the box — closed, manifold, consistently
// oriented, degenerate-free in `analyze()`, and edge-consistent at exact
// float32 coordinates in exported binary STL.
//
// Diagnosis recorded here (task 1.2): on the pre-cleanup code the seams were
// introduced by the second stud union onward (near-duplicate intersection
// vertices ~1e-6..1e-4 of the diagonal apart) and amplified by successive
// unions; the 24-segment baseline was nearly clean (3 boundary edges on the
// full brick). The post-boolean cleanup pass now closes every step.

function expectPrintable(label: string, mesh: AMesh) {
	const stats = mesh.analyze()
	expect(stats.printability, label).toBe('printable')
	expect(stats.isWatertight, label).toBe(true)
	expect(stats.isManifold, label).toBe(true)
	expect(stats.isConsistentOrientation, label).toBe(true)
	expect(stats.boundaryEdges, label).toBe(0)
	expect(stats.nonManifoldEdges, label).toBe(0)
	expect(stats.inconsistentOrientationEdges, label).toBe(0)
	expect(stats.degenerateFaces, label).toBe(0)
	const stl = checkMeshStl(mesh)
	expect(stl.badEdges, `${label} STL bad edges`).toBe(0)
	expect(stl.boundaryEdges, `${label} STL boundary`).toBe(0)
	expect(stl.nonManifoldEdges, `${label} STL non-manifold`).toBe(0)
	expect(stl.sameDirectionEdges, `${label} STL same-direction`).toBe(0)
	expect(stl.degenerateTriangles, `${label} STL degenerate`).toBe(0)
	return stats
}

describe('boolean mesh quality (fix-boolean-mesh-quality)', () => {
	it('48-segment 4x2 brick and plate are printable with exact-coordinate STL', async () => {
		const { bodyPlusStuds, afterCavity, brick, plate } = await buildCavityBrick(48)

		// Per-step cleanliness (the seams used to appear from the second
		// stud union onward and grow through cavity/ring booleans).
		expectPrintable('body+studs', bodyPlusStuds)
		expectPrintable('after cavity', afterCavity)
		const brickStats = expectPrintable('brick', brick)
		expectPrintable('plate', plate)

		// Bounds preserved: body 31.8 x 15.8, studs reach z = 9.6 + 1.8.
		expect(brickStats.boundingBox.min[0]).toBeCloseTo(-15.9, 5)
		expect(brickStats.boundingBox.max[0]).toBeCloseTo(15.9, 5)
		expect(brickStats.boundingBox.min[1]).toBeCloseTo(-7.9, 5)
		expect(brickStats.boundingBox.max[1]).toBeCloseTo(7.9, 5)
		expect(brickStats.boundingBox.min[2]).toBeCloseTo(0, 5)
		expect(brickStats.boundingBox.max[2]).toBeCloseTo(11.4, 5)

		// Volume preserved within tolerance of the analytic value:
		// box - cavity + 8 studs above the top + 3 ring tubes below the
		// cavity ceiling (48-gon areas scale as r^2).
		const gonArea = (r: number) => 24 * r * r * Math.sin((2 * Math.PI) / 48)
		const expected =
			31.8 * 15.8 * 9.6 -
			29.4 * 13.4 * 8.4 +
			8 * gonArea(2.4) * 1.8 +
			3 * (gonArea(3.3) - gonArea(2.4)) * 8.4
		expect(brickStats.volume).toBeCloseTo(expected, 0)
	}, 300_000)

	it('24-segment baseline brick stays printable', async () => {
		const { brick } = await buildCavityBrick(24)
		expectPrintable('brick-24', brick)
	}, 300_000)

	it('rotated-cylinder unions are printable and never regress vs raw WASM', async () => {
		// Regressions (fix rounds 1-2): T-junction splitting used to explode
		// on rotated-cylinder unions, and boundary/non-manifold seam defects
		// (near-duplicate twins, count-3 duplicate slivers) survived as
		// non-printable results. Cleanup must close these seams to zero bad
		// counts, stay within 2x of the raw face count, preserve volume,
		// and never return worse per-category counts than the raw kernel.
		const operandPairs: [string, () => AMesh, () => AMesh][] = [
			[
				'box+rotY0.3',
				() => box([v3(-10, -10, -10), v3(10, 10, 10)]),
				() => cylinder({ radius: 6, height: 14, segments: 48 }).rotateY(0.3) as AMesh,
			],
			[
				'box+rotY0.9',
				() => box([v3(-10, -10, -10), v3(10, 10, 10)]),
				() => cylinder({ radius: 6, height: 14, segments: 48 }).rotateY(0.9) as AMesh,
			],
			[
				'box+rotX0.9-r5',
				() => box([v3(-10, -10, -10), v3(10, 10, 10)]),
				() => cylinder({ radius: 5, height: 14, segments: 48 }).rotateX(0.9) as AMesh,
			],
			[
				'box+rotX0.3-r8',
				() => box([v3(-10, -10, -10), v3(10, 10, 10)]),
				() => cylinder({ radius: 8, height: 14, segments: 48 }).rotateX(0.3) as AMesh,
			],
			[
				'cyl+rotX0.6',
				() => cylinder({ radius: 9, height: 18, segments: 48 }),
				() => cylinder({ radius: 6, height: 14, segments: 48 }).rotateX(0.6) as AMesh,
			],
			[
				'cyl+rotX0.524',
				() => cylinder({ radius: 6, height: 18, segments: 32 }),
				() =>
					cylinder({ radius: 4, height: 14, segments: 32 }).rotateX((2 * Math.PI) / 12) as AMesh,
			],
			[
				'cyl+rotX2.356',
				() => cylinder({ radius: 6, height: 18, segments: 32 }),
				() =>
					cylinder({ radius: 4, height: 14, segments: 32 }).rotateX((9 * Math.PI) / 12) as AMesh,
			],
		]
		for (const [label, makeA, makeB] of operandPairs) {
			const a = makeA()
			const b = makeB()
			const raw = await rawUnionCounts(a, b)
			const cleaned: AMesh = await a.union(b)
			// Fully printable: zero boundary/non-manifold/orientation/
			// degenerate counts and zero bad STL edges (expectPrintable).
			const stats = expectPrintable(label, cleaned)
			// No explosion: at most 2x the raw face count. (Legitimate
			// coplanar merging may shrink the count far below raw — that is
			// guarded by volume/area/bounds validation instead of a floor.)
			expect(stats.faceCount).toBeLessThanOrEqual(Math.max(2 * raw.faceCount, raw.faceCount + 10))
			expect(Math.abs(stats.volume - Math.abs(raw.volume))).toBeLessThanOrEqual(
				Math.abs(raw.volume) * 1e-4 + 1e-9
			)
		}
	}, 300_000)

	it('near-angle rotated-cylinder unions (fuzzed rotX/rotY) are printable', async () => {
		// Recovery regressions for the BSP splitting seams on a box face when a
		// rotated cylinder is contained in the box. The reported rotX1.1-class
		// repro (e.g. r=6, 48 segments, rotX(1.2): raw 30 boundary + 4
		// non-manifold edges) and surrounding near-angle rotX/rotY pairs used to
		// leave 12-30 boundary edges (or non-manifold seams) after cleanup.
		// Every pair must now be printable with zero STL bad edges/degenerate
		// triangles, box bounds and volume preserved, and no face explosion.
		const angleCases: [string, number, number, 'x' | 'y'][] = []
		const angles = new Set<number>()
		for (let k = 0; k < 24; k++) angles.add((k * Math.PI) / 12)
		for (let k = 0; k <= 12; k++) angles.add(0.9 + k * 0.025)
		for (const radius of [5, 6]) {
			for (const angle of angles) {
				for (const axis of ['x', 'y'] as const) {
					angleCases.push([
						`r${radius}-rot${axis.toUpperCase()}${angle.toFixed(3)}`,
						radius,
						angle,
						axis,
					])
				}
			}
		}
		// Reported repro: raw kernel output has 30 boundary + 4 non-manifold
		// edges; cleanup must make it printable with exact-coordinate STL.
		{
			const reproBox = box([v3(-10, -10, -10), v3(10, 10, 10)])
			const reproCylinder = cylinder({ radius: 6, height: 14, segments: 48 }).rotateX(1.2) as AMesh
			const rawRepro = await rawUnionCounts(reproBox, reproCylinder)
			expect(rawRepro.boundaryEdges).toBe(30)
			expect(rawRepro.nonManifoldEdges).toBe(4)
			const reproCleaned: AMesh = await reproBox.union(reproCylinder)
			const reproStats = expectPrintable('repro-rotX1.2', reproCleaned)
			expect(reproStats.faceCount).toBeLessThanOrEqual(
				Math.max(2 * rawRepro.faceCount, rawRepro.faceCount + 10)
			)
		}
		for (const [label, radius, angle, axis] of angleCases) {
			const boxMesh = box([v3(-10, -10, -10), v3(10, 10, 10)])
			const cylinderMesh = cylinder({ radius, height: 14, segments: 48 })
			const rotated = (
				axis === 'x' ? cylinderMesh.rotateX(angle) : cylinderMesh.rotateY(angle)
			) as AMesh
			const cleaned: AMesh = await boxMesh.union(rotated)
			const stats = expectPrintable(label, cleaned)
			// The cylinder is fully contained in the box, so the union is the box.
			expect(stats.volume, label).toBeCloseTo(8000, 2)
			expect(stats.boundingBox.min[0], label).toBeCloseTo(-10, 5)
			expect(stats.boundingBox.max[0], label).toBeCloseTo(10, 5)
			expect(stats.boundingBox.min[1], label).toBeCloseTo(-10, 5)
			expect(stats.boundingBox.max[1], label).toBeCloseTo(10, 5)
			expect(stats.boundingBox.min[2], label).toBeCloseTo(-10, 5)
			expect(stats.boundingBox.max[2], label).toBeCloseTo(10, 5)
		}
	}, 300_000)

	it('exact reported rotX1.1 offset-center cases are printable', async () => {
		// Recovery regressions (exact reviewer fixtures): box[10,6,4]
		// rotX(1.1) seg36 offset-center (raw 2908 faces, 30 boundary / 4
		// non-manifold) and the box[9,7,5] rotX(1.25) fuzz variants, which
		// persisted at boundary 24/13 through several cleanup revisions.
		const cases: [string, AMesh, AMesh][] = [
			[
				'orig-rotX1.1-box[10,6,4]-seg36-c(3,-2,0)',
				box({ radius: v3(10, 6, 4) }),
				cylinder({ radius: 4, height: 14, segments: 36, center: v3(3, -2, 0) }).rotateX(
					1.1
				) as AMesh,
			],
			[
				'fuzz1-rotX1.25-box[9,7,5]-r3-seg24-c(0,-1,0)',
				box({ radius: v3(9, 7, 5) }),
				cylinder({ radius: 3, height: 16, segments: 24, center: v3(0, -1, 0) }).rotateX(
					1.25
				) as AMesh,
			],
			[
				'fuzz2-rotX1.25-box[9,7,5]-r4-seg36-c(1,0,0)',
				box({ radius: v3(9, 7, 5) }),
				cylinder({ radius: 4, height: 16, segments: 36, center: v3(1, 0, 0) }).rotateX(
					1.25
				) as AMesh,
			],
			[
				'fuzz3-rotX1.25-box[9,7,5]-r3-seg24-c(-2,-1,0)',
				box({ radius: v3(9, 7, 5) }),
				cylinder({ radius: 3, height: 16, segments: 24, center: v3(-2, -1, 0) }).rotateX(
					1.25
				) as AMesh,
			],
		]
		for (const [label, a, b] of cases) {
			const raw = await rawUnionCounts(a, b)
			const cleaned: AMesh = await a.union(b)
			const stats = expectPrintable(label, cleaned)
			expect(stats.faceCount, label).toBeLessThanOrEqual(
				Math.max(2 * raw.faceCount, raw.faceCount + 10)
			)
			expect(Math.abs(stats.volume - Math.abs(raw.volume)), label).toBeLessThanOrEqual(
				Math.abs(raw.volume) * 1e-4 + 1e-9
			)
		}
	}, 300_000)

	it('exact-corner-coincident subtract reports the diagnosed non-manifold residual', async () => {
		// At pi/4 and 3pi/4 the rotated cylinder (radius = box half-width)
		// surface passes exactly through box corners: its surface contains
		// the box-face diagonal as a straight generator, so the BSP result
		// has one count-4 edge where the two surfaces kiss. This exact-
		// coincidence contact is excluded from the printable guarantee
		// (see spec): cleanup must return the mesh with a diagnostic naming
		// the residual count instead of throwing or silently cleaning it.
		for (const angle of [Math.PI / 4, (3 * Math.PI) / 4]) {
			const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
			try {
				const a = box({ radius: v3(4, 4, 4) })
				const b = cylinder({ radius: 4, height: 14, segments: 24 }).rotateX(angle) as AMesh
				const cleaned: AMesh = await a.subtract(b)
				const stats = cleaned.analyze()
				expect(stats.boundaryEdges).toBe(0)
				expect(stats.nonManifoldEdges).toBe(1)
				expect(stats.degenerateFaces).toBe(0)
				expect(stats.printability).toBe('non-manifold')
				const messages = warn.mock.calls.map(([msg]) => String(msg)).join('\n')
				expect(messages).toContain('unresolved counts after cleanup')
				expect(messages).toContain('nonManifoldEdges=1')
			} finally {
				warn.mockRestore()
			}
		}
	}, 300_000)

	it('existing through-hole fixtures stay printable', async () => {
		// Through-cylinder subtracted from a box.
		const plateBox = box([v3(-20, -15, -1.5), v3(20, 15, 1.5)])
		const through = cylinder({ radius: 4, height: 10, segments: 48, center: v3(0, 0, 0) })
		const withHole: AMesh = await plateBox.subtract(through)
		const holeStats = expectPrintable('through-hole', withHole)
		expect(holeStats.volume).toBeLessThan(40 * 30 * 3)
		expect(holeStats.volume).toBeGreaterThan(40 * 30 * 3 - Math.PI * 16 * 3 - 1)

		// Four separated through-cylinders subtracted in sequence.
		let fourHoles: AMesh = plateBox
		for (const [x, y] of [
			[-12, -8],
			[12, -8],
			[-12, 8],
			[12, 8],
		] as const) {
			fourHoles = await fourHoles.subtract(
				cylinder({ radius: 3, height: 10, segments: 48, center: v3(x, y, 0) })
			)
		}
		expectPrintable('four-holes', fourHoles)
	}, 300_000)
})
