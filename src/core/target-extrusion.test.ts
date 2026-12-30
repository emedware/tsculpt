import { describe, expect, expectTypeOf, it } from 'vitest'
import { invalidateComputations, isComputed } from './computed/base'
import { lift } from './computed/factories'
import type { Computed } from './computed/types'
import { box } from './geometries'
import { analyzeGeometry } from './geometry-utils'
import { type SelectionHandle, nameSelectionBase } from './persistent-selection'
import { extrudeToFace, extrudeToTarget, planarFace, square } from './public'
import {
	type TargetExtrusionResult,
	extrudeToFaceBase,
	extrudeToTargetBase,
} from './target-extrusion'
import { v2, v3 } from './types/builders'
import { Contour, type ContourBase, Polygon, Shape } from './types/contour'
import { type AMesh, MeshBase } from './types/mesh'

function squareContour(size: number): ContourBase {
	const h = size / 2
	return new Contour(new Shape(new Polygon(v2(-h, -h), v2(h, -h), v2(h, h), v2(-h, h))))
}

function holeContour(outerSize: number, holeSize: number): ContourBase {
	const o = outerSize / 2
	const h = holeSize / 2
	return new Contour(
		new Shape(new Polygon(v2(-o, -o), v2(o, -o), v2(o, o), v2(-o, o)), [
			new Polygon(v2(-h, -h), v2(-h, h), v2(h, h), v2(h, -h)),
		])
	)
}

function tiltedReference(height: number, slope = 0.25, half = 2.5) {
	const planeZ = (x: number) => height + slope * x
	return planarFace({
		outer: [
			v3(-half, -half, planeZ(-half)),
			v3(half, -half, planeZ(half)),
			v3(half, half, planeZ(half)),
			v3(-half, half, planeZ(-half)),
		],
		normal: v3(-slope, 0, 1),
	})
}

function referenceTypeChecks(
	profile: Computed<ContourBase>,
	baseProfile: ContourBase,
	owner: Computed<AMesh>,
	mesh: AMesh,
	selection: SelectionHandle
) {
	// @ts-expect-error missing reference
	extrudeToTarget(profile, {})
	// @ts-expect-error conflicting references
	extrudeToTarget(profile, { height: 5, owner, selection })
	// @ts-expect-error multiple selections
	extrudeToTarget(profile, { owner, selection: [selection, selection] })
	// @ts-expect-error owner without selection
	extrudeToTarget(profile, { owner })
	// @ts-expect-error selection without owner
	extrudeToTarget(profile, { selection })
	// @ts-expect-error unsupported legacy target
	extrudeToTarget(profile, { targets: owner })
	extrudeToTarget(profile, { height: 5 })
	extrudeToTarget(profile, { owner, selection })

	// @ts-expect-error missing reference
	extrudeToTargetBase(baseProfile, {})
	// @ts-expect-error conflicting references
	extrudeToTargetBase(baseProfile, { height: 5, owner: mesh, selection })
	// @ts-expect-error multiple selections
	extrudeToTargetBase(baseProfile, { owner: mesh, selection: [selection, selection] })
	// @ts-expect-error owner without selection
	extrudeToTargetBase(baseProfile, { owner: mesh })
	// @ts-expect-error selection without owner
	extrudeToTargetBase(baseProfile, { selection })
	// @ts-expect-error unsupported legacy target
	extrudeToTargetBase(baseProfile, { targets: mesh })
	extrudeToTargetBase(baseProfile, { height: 5 })
	extrudeToTargetBase(baseProfile, { owner: mesh, selection })
}
void referenceTypeChecks

describe('target extrusion (concrete and computed API)', () => {
	it('type-level: computed facade returns Computed<TargetExtrusionResult>, concrete is async, aliases match', () => {
		expectTypeOf(extrudeToTarget(square({ size: 2 }), { height: 5 })).toEqualTypeOf<
			Computed<TargetExtrusionResult>
		>()
		expectTypeOf(extrudeToTargetBase(squareContour(2), { height: 5 })).toEqualTypeOf<
			Promise<TargetExtrusionResult>
		>()
		expect(extrudeToFace).toBe(extrudeToTarget)
		expect(extrudeToFaceBase).toBe(extrudeToTargetBase)
	})

	it('matches the analytic absolute-height, inclined-face and holed-profile spec examples', async () => {
		const raised = await extrudeToTargetBase(squareContour(8), {
			origin: v3(0, 0, 3),
			height: 10,
		})
		const raisedStats = analyzeGeometry(raised.mesh as MeshBase)
		expect(raisedStats.boundingBox.min[2]).toBeCloseTo(3, 9)
		expect(raisedStats.boundingBox.max[2]).toBeCloseTo(10, 9)
		expect(raisedStats.volume).toBeCloseTo(8 * 8 * 7, 9)

		const owner = tiltedReference(10, 0.25)
		const selection = owner.select('inclined reference', {
			kind: 'face',
			predicate: (face) => face.normal[2] > 0.5,
		})
		const inclined = await extrudeToTarget(square({ size: 8 }), {
			owner,
			selection,
		}).compute()
		const inclinedStats = analyzeGeometry(inclined.mesh as MeshBase)
		expect(inclinedStats.volume).toBeCloseTo(640, 9)
		expect(inclinedStats.boundingBox.min[0]).toBeCloseTo(-4, 9)
		expect(inclinedStats.boundingBox.max[0]).toBeCloseTo(4, 9)
		expect(inclinedStats.boundingBox.min[1]).toBeCloseTo(-4, 9)
		expect(inclinedStats.boundingBox.max[1]).toBeCloseTo(4, 9)
		const capAt = (x: number) => {
			const at = inclined.mesh!.vectors.filter(
				(vector) =>
					Math.abs(vector[0] - x) < 1e-9 && Math.abs(vector[1] + 4) < 1e-9 && vector[2] > 0
			)
			expect(at).toHaveLength(1)
			return at[0][2]
		}
		expect(capAt(-4)).toBeCloseTo(9, 9)
		expect(capAt(4)).toBeCloseTo(11, 9)

		const holed = await extrudeToTargetBase(holeContour(12, 4), {
			height: 10,
			offset: -2,
		})
		const holedStats = analyzeGeometry(holed.mesh as MeshBase)
		expect(holedStats.volume).toBeCloseTo(1024, 9)
		expect(holedStats.boundaryEdges).toBe(0)
	})

	it('extrudes to a horizontal world-Z height with triangulation, shared indices and winding', async () => {
		const result = await extrudeToTargetBase(squareContour(4), { height: 10 })
		expect(result.report.ok).toBe(true)
		expect(result.report.status).toBe('extruded')
		const mesh = result.mesh as MeshBase
		const stats = analyzeGeometry(mesh)
		expect(stats.printability).toBe('printable')
		expect(stats.volume).toBeCloseTo(160, 9)
		expect(mesh.vectors).toHaveLength(8)
		expect(mesh.faces).toHaveLength(12)
		expect(stats.boundingBox.min).toEqual([-2, -2, 0])
		expect(stats.boundingBox.max).toEqual([2, 2, 10])
		expect(result.report.minDistance).toBeCloseTo(10, 9)
		expect(result.report.maxDistance).toBeCloseTo(10, 9)
		expect(result.report.selectedFaces).toEqual([])
		const capNormalSigns = mesh.faces
			.map((face) => {
				const [a, b, c] = face.map((index) => mesh.vectors[index])
				const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
				const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]
				const normal = [
					u[1] * v[2] - u[2] * v[1],
					u[2] * v[0] - u[0] * v[2],
					u[0] * v[1] - u[1] * v[0],
				]
				return Math.abs(normal[2]) > 1e-9 ? Math.sign(normal[2]) : 0
			})
			.filter((sign) => sign !== 0)
		expect(capNormalSigns.filter((sign) => sign > 0)).toHaveLength(2)
		expect(capNormalSigns.filter((sign) => sign < 0)).toHaveLength(2)
	})

	it('uses signed offset along the normalized direction and supports negative directions', async () => {
		const beyond = await extrudeToTargetBase(squareContour(2), {
			height: 10,
			direction: v3(0, 0, 2),
			offset: 2,
		})
		expect(beyond.report.ok).toBe(true)
		expect(analyzeGeometry(beyond.mesh!).boundingBox.max[2]).toBeCloseTo(12, 9)

		const short = await extrudeToTargetBase(squareContour(2), {
			height: 10,
			offset: -2.5,
		})
		expect(analyzeGeometry(short.mesh!).boundingBox.max[2]).toBeCloseTo(7.5, 9)
		expect(analyzeGeometry(short.mesh!).volume).toBeCloseTo(4 * 7.5, 9)

		const downward = await extrudeToTargetBase(squareContour(2), {
			height: 10,
			direction: v3(0, 0, -1),
			origin: v3(0, 0, 12),
			offset: -1,
		})
		const downStats = analyzeGeometry(downward.mesh as MeshBase)
		expect(downStats.signedVolume).toBeGreaterThan(0)
		expect(downStats.printability).toBe('printable')
		expect(downStats.boundingBox.min[2]).toBeCloseTo(11, 9)
		expect(downStats.boundingBox.max[2]).toBeCloseTo(12, 9)
		expect(downStats.volume).toBeCloseTo(4, 9)
	})

	it('throws for missing, conflicting, multiple and unsupported references', async () => {
		const profile = squareContour(2)
		const owner = box({ radius: v3(1, 1, 1) })
		const face = nameSelectionBase(owner, 'top', {
			kind: 'face',
			predicate: (candidate) => candidate.normal[2] > 0.5,
		})
		await expect(extrudeToTargetBase(profile, {} as never)).rejects.toThrow(
			/reference|height|selection/
		)
		await expect(
			extrudeToTargetBase(profile, { height: 10, owner, selection: face } as never)
		).rejects.toThrow(/conflicting/)
		await expect(
			extrudeToTargetBase(profile, { selection: [face, face] } as never)
		).rejects.toThrow(/multiple selections|exactly one/)
		await expect(extrudeToTargetBase(profile, { owner } as never)).rejects.toThrow(
			/selection|missing/
		)
		await expect(extrudeToTargetBase(profile, { selection: face } as never)).rejects.toThrow(
			/owner/
		)
		await expect(extrudeToTargetBase(profile, { targets: owner } as never)).rejects.toThrow(
			/unsupported reference/
		)
		const vertex = nameSelectionBase(owner, 'corner', { kind: 'vertex', index: 0 })
		await expect(
			extrudeToTargetBase(profile, { owner, selection: vertex } as never)
		).rejects.toThrow(/unsupported selection|face selection/)
	})

	it('preserves far-translated outer and hole profiles using local area differences', async () => {
		const x = 1e8
		const y = 1e8
		const outerHalf = 1
		const square = new Contour(
			new Shape(
				new Polygon(
					v2(x - outerHalf, y - outerHalf),
					v2(x + outerHalf, y - outerHalf),
					v2(x + outerHalf, y + outerHalf),
					v2(x - outerHalf, y + outerHalf)
				)
			)
		)
		const squareResult = await extrudeToTargetBase(square, {
			origin: v3(x, y, 0),
			height: 4,
		})
		expect(squareResult.report.ok).toBe(true)
		const squareStats = analyzeGeometry(squareResult.mesh as MeshBase)
		expect(squareStats.isWatertight).toBe(true)
		expect(squareStats.boundaryEdges).toBe(0)
		expect(squareStats.volume).toBeCloseTo(16, 6)

		const outer = 6
		const hole = 2
		const holed = new Contour(
			new Shape(
				new Polygon(
					v2(x - outer, y - outer),
					v2(x + outer, y - outer),
					v2(x + outer, y + outer),
					v2(x - outer, y + outer)
				),
				[
					new Polygon(
						v2(x - hole, y - hole),
						v2(x - hole, y + hole),
						v2(x + hole, y + hole),
						v2(x + hole, y - hole)
					),
				]
			)
		)
		const holedResult = await extrudeToTargetBase(holed, {
			origin: v3(x, y, 0),
			height: 4,
		})
		expect(holedResult.report.ok).toBe(true)
		const holedStats = analyzeGeometry(holedResult.mesh as MeshBase)
		expect(holedStats.isWatertight).toBe(true)
		expect(holedStats.boundaryEdges).toBe(0)
		expect(holedStats.volume).toBeCloseTo((144 - 16) * 4, 6)
	})

	it('keeps explicit tolerance values monotonic and separate from planarity', async () => {
		const nonplanar = MeshBase.preservingTopology(
			[
				[0, 1, 2],
				[0, 2, 3],
			],
			[v3(-5, -5, 10), v3(5, -5, 10), v3(5, 5, 10), v3(-5, 5, 10 + 5e-8)]
		)
		const selection = nameSelectionBase(nonplanar, 'bent', {
			kind: 'face',
			indices: [0, 1],
		})
		for (const tolerance of [undefined, 1e-6, 1e-8, 1e-7, 1.0000000000000002e-6] as const) {
			await expect(
				extrudeToTargetBase(squareContour(2), {
					owner: nonplanar,
					selection,
					...(tolerance === undefined ? {} : { tolerance }),
				})
			).rejects.toThrow(/nonplanar/)
		}
	})

	it('supports collinear outer vertices with a through-hole without creating T-junctions', async () => {
		const contour = new Contour(
			new Shape(new Polygon(v2(-6, -6), v2(0, -6), v2(6, -6), v2(6, 6), v2(-6, 6)), [
				new Polygon(v2(-2, -2), v2(-2, 2), v2(2, 2), v2(2, -2)),
			])
		)
		const result = await extrudeToTargetBase(contour, { height: 4 })
		expect(result.report.ok).toBe(true)
		const stats = analyzeGeometry(result.mesh as MeshBase)
		expect(stats.isWatertight).toBe(true)
		expect(stats.boundaryEdges).toBe(0)
		expect(stats.nonManifoldEdges).toBe(0)
		expect(stats.degenerateFaces).toBe(0)
		expect(stats.volume).toBeCloseTo((144 - 16) * 4, 9)
		expect(result.mesh?.vectors).toHaveLength(18)
	})

	it('handles rotated earcut slivers that bypass collinear boundary midpoints', async () => {
		const angle = Math.PI / 6
		const rotate = (x: number, y: number) =>
			v2(x * Math.cos(angle) - y * Math.sin(angle), x * Math.sin(angle) + y * Math.cos(angle))
		const outer = [
			[-5, -5],
			[0, -5],
			[5, -5],
			[5, 0],
			[5, 5],
			[0, 5],
			[-5, 5],
			[-5, 0],
		].map(([x, y]) => rotate(x, y))
		const hole = [
			[-1, -1],
			[-1, 1],
			[1, 1],
			[1, -1],
		].map(([x, y]) => rotate(x, y))
		const contour = new Contour(new Shape(new Polygon(...outer), [new Polygon(...hole)]))
		const result = await extrudeToTargetBase(contour, { height: 1 })
		expect(result.report.ok).toBe(true)
		const stats = analyzeGeometry(result.mesh as MeshBase)
		expect(stats.isWatertight).toBe(true)
		expect(stats.boundaryEdges).toBe(0)
		expect(stats.nonManifoldEdges).toBe(0)
		expect(stats.degenerateFaces).toBe(0)
		expect(stats.volume).toBeCloseTo((100 - 4) * 1, 9)
		expect(result.mesh?.vectors).toHaveLength(24)
	})

	it('keeps near-axis rotated cap and wall edges matched for every midpoint pattern', async () => {
		const angle = Math.PI / 2 - 0.01
		const rotate = (x: number, y: number) =>
			v2(
				100 * (x * Math.cos(angle) - y * Math.sin(angle)),
				100 * (x * Math.sin(angle) + y * Math.cos(angle))
			)
		const ring = (r: number, mask: number) =>
			[
				[-r, -r],
				[0, -r],
				[r, -r],
				[r, 0],
				[r, r],
				[0, r],
				[-r, r],
				[-r, 0],
			]
				.filter((_, i) => i % 2 === 0 || (mask & (1 << (i >> 1))) !== 0)
				.map(([x, y]) => rotate(x, y))
		// Mask 2 is the original single right-edge midpoint reproduction.
		for (let mask = 0; mask < 256; mask++) {
			const outer = ring(5, mask)
			const [first, ...rest] = ring(1, mask >> 4)
			const hole = [first, ...rest.reverse()]
			const profile = new Contour(new Shape(new Polygon(...outer), [new Polygon(...hole)]))
			const { mesh } = await extrudeToTargetBase(profile, { height: 1 })
			expect(mesh?.vectors).toHaveLength(2 * (outer.length + hole.length))
			const stats = analyzeGeometry(mesh as MeshBase)
			expect(stats.boundaryEdges).toBe(0)
			expect(stats.nonManifoldEdges).toBe(0)
			expect(stats.degenerateFaces).toBe(0)
			expect(stats.isConsistentOrientation).toBe(true)
			expect(stats.signedVolume).toBeCloseTo(960000, 7)
		}
	})

	it('keeps midpoint-subdivided L profiles watertight across scales and near-axis rotations', async () => {
		const withMidpoints = (corners: readonly (readonly [number, number])[]) => {
			const points: [number, number][] = []
			for (let i = 0; i < corners.length; i++) {
				const a = corners[i]
				const b = corners[(i + 1) % corners.length]
				points.push([a[0], a[1]], [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2])
			}
			return points
		}
		const lRing = withMidpoints([
			[0, 0],
			[6, 0],
			[6, 3],
			[3, 3],
			[3, 6],
			[0, 6],
		])
		const angles = [
			Math.PI / 4,
			Math.PI / 4 + 0.01,
			...Array.from({ length: 4 }, (_, quadrant) =>
				[-0.001, -0.0005, -1e-8, 0, 1e-8, 0.0005, 0.001].map(
					(delta) => (quadrant * Math.PI) / 2 + delta
				)
			).flat(),
		]
		for (const [angle, scale] of angles.flatMap((angle) =>
			[1e-3, 0.3, 1, 100].map((scale) => [angle, scale] as const)
		)) {
			const cos = Math.cos(angle)
			const sin = Math.sin(angle)
			const ring = lRing.map(([x, y]) =>
				v2(scale * (x * cos - y * sin), scale * (x * sin + y * cos))
			)
			const result = await extrudeToTargetBase(new Contour(new Shape(new Polygon(...ring))), {
				height: 2,
			})
			expect(result.report.ok).toBe(true)
			expect(result.mesh?.vectors).toHaveLength(24)
			const stats = analyzeGeometry(result.mesh as MeshBase)
			expect(stats.isWatertight).toBe(true)
			expect(stats.boundaryEdges).toBe(0)
			expect(stats.nonManifoldEdges).toBe(0)
			expect(stats.degenerateFaces).toBe(0)
			expect(stats.signedVolume / (scale * scale)).toBeCloseTo(54, 9)
		}
	})

	it('handles multiple collinear boundary points per edge after rotation', async () => {
		const angle = Math.PI / 4
		const rotate = (x: number, y: number) =>
			v2(x * Math.cos(angle) - y * Math.sin(angle), x * Math.sin(angle) + y * Math.cos(angle))
		const outer = [
			[-6, -6],
			[-2, -6],
			[2, -6],
			[6, -6],
			[6, -2],
			[6, 2],
			[6, 6],
			[2, 6],
			[-2, 6],
			[-6, 6],
			[-6, 2],
			[-6, -2],
		].map(([x, y]) => rotate(x, y))
		const hole = [
			[-2, -2],
			[-2, 2],
			[2, 2],
			[2, -2],
		].map(([x, y]) => rotate(x, y))
		const contour = new Contour(new Shape(new Polygon(...outer), [new Polygon(...hole)]))
		const result = await extrudeToTargetBase(contour, { height: 3 })
		expect(result.report.ok).toBe(true)
		expect(result.mesh?.vectors).toHaveLength(32)
		const stats = analyzeGeometry(result.mesh as MeshBase)
		expect(stats.isWatertight).toBe(true)
		expect(stats.boundaryEdges).toBe(0)
		expect(stats.degenerateFaces).toBe(0)
		expect(stats.signedVolume).toBeCloseTo((144 - 16) * 3, 9)
	})

	it('keeps rotated multi-hole midpoint profiles watertight when edges cross retained vertices', async () => {
		const withMidpoints = (corners: readonly (readonly [number, number])[]) => {
			const points: [number, number][] = []
			for (let i = 0; i < corners.length; i++) {
				const a = corners[i]
				const b = corners[(i + 1) % corners.length]
				points.push([a[0], a[1]], [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2])
			}
			return points
		}
		const outerRing = withMidpoints([
			[-6, -4],
			[6, -4],
			[6, 4],
			[-6, 4],
		])
		const hole1 = withMidpoints([
			[-4, -1],
			[-4, 1],
			[-2, 1],
			[-2, -1],
		])
		const hole2 = withMidpoints([
			[2, -1],
			[2, 1],
			[4, 1],
			[4, -1],
		])
		for (const angle of [Math.PI / 4, Math.PI / 4 + 0.01, Math.PI / 3, 1.234]) {
			for (const scale of [1, 1e-3]) {
				const cos = Math.cos(angle)
				const sin = Math.sin(angle)
				const transform = (ring: readonly (readonly [number, number])[]) =>
					ring.map(([x, y]) => v2(scale * (x * cos - y * sin), scale * (x * sin + y * cos)))
				const contour = new Contour(
					new Shape(new Polygon(...transform(outerRing)), [
						new Polygon(...transform(hole1)),
						new Polygon(...transform(hole2)),
					])
				)
				const result = await extrudeToTargetBase(contour, { height: 2 })
				expect(result.report.ok).toBe(true)
				expect(result.mesh?.vectors).toHaveLength(48)
				expect(result.mesh?.faces).toHaveLength(100)
				const stats = analyzeGeometry(result.mesh as MeshBase)
				expect(stats.isWatertight).toBe(true)
				expect(stats.boundaryEdges).toBe(0)
				expect(stats.nonManifoldEdges).toBe(0)
				expect(stats.degenerateFaces).toBe(0)
				expect(stats.isConsistentOrientation).toBe(true)
				expect(stats.signedVolume).toBeCloseTo(176 * scale * scale, 9)
			}
		}
	})

	it('restores consecutive omitted vertices across the ring seam', async () => {
		const outer = new Polygon(
			v2(0, -6),
			v2(3, -6),
			v2(6, -6),
			v2(6, 6),
			v2(-6, 6),
			v2(-6, -6),
			v2(-3, -6)
		)
		const hole = new Polygon(v2(-2, -2), v2(-2, 2), v2(2, 2), v2(2, -2))
		const profile = new Contour(new Shape(outer, [hole]))
		const { mesh } = await extrudeToTargetBase(profile, { height: 4 })
		expect(mesh?.vectors).toHaveLength(22)
		expect(mesh?.faces).toHaveLength(44)
		const stats = analyzeGeometry(mesh as MeshBase)
		expect(stats.isWatertight).toBe(true)
		expect(stats.degenerateFaces).toBe(0)
		expect(stats.signedVolume).toBeCloseTo(512, 9)
	})

	it('preserves tiny through-holes with and without collinear midpoints', async () => {
		const h = 5e-9
		const subdivided = new Contour(
			new Shape(new Polygon(v2(-5, -5), v2(5, -5), v2(5, 5), v2(-5, 5)), [
				new Polygon(
					v2(-h, -h),
					v2(-h, 0),
					v2(-h, h),
					v2(0, h),
					v2(h, h),
					v2(h, 0),
					v2(h, -h),
					v2(0, -h)
				),
			])
		)
		for (const [profile, count, volume] of [
			[subdivided, 12, 100],
			[holeContour(1000, 1e-6), 8, 1e6],
		] as const) {
			const result = await extrudeToTargetBase(profile, { height: 1 })
			expect(result.report.ok).toBe(true)
			expect(result.mesh?.vectors).toHaveLength(2 * count)
			expect(result.mesh?.faces).toHaveLength(4 * count)
			const stats = analyzeGeometry(result.mesh as MeshBase)
			expect(stats.isWatertight).toBe(true)
			expect(stats.isConsistentOrientation).toBe(true)
			expect(stats.boundaryEdges).toBe(0)
			expect(stats.nonManifoldEdges).toBe(0)
			expect(stats.degenerateFaces).toBe(0)
			expect(stats.signedVolume).toBeCloseTo(volume, 8)
		}
	})

	it('removes known computed option fields that resolve to undefined', async () => {
		const defaulted = await extrudeToTarget(square({ size: 2 }), {
			height: 10,
			offset: lift(() => undefined as unknown as number)(),
		}).compute()
		expect(defaulted.report.ok).toBe(true)
		expect(defaulted.report.offset).toBe(0)
		expect(analyzeGeometry(defaulted.mesh as MeshBase).volume).toBeCloseTo(40, 9)
		expect(analyzeGeometry(defaulted.mesh as MeshBase).boundingBox.max[2]).toBeCloseTo(10, 9)

		await expect(
			extrudeToTarget(square({ size: 2 }), {
				height: lift(() => undefined as unknown as number)(),
			}).compute()
		).rejects.toThrow(/reference is required/)
	})

	it('forwards legacy/unknown reference properties through the computed plain-options facade', async () => {
		const profile = square({ size: 2 })
		await expect(
			extrudeToTarget(profile, { height: 10, targets: {} } as never).compute()
		).rejects.toThrow(/unsupported reference/)
		await expect(extrudeToTarget(profile, { targets: {} } as never).compute()).rejects.toThrow(
			/unsupported reference/
		)
		const wholeOptions = lift(() => ({ height: 10, targets: {} }) as never)()
		await expect(extrudeToTarget(profile, wholeOptions).compute()).rejects.toThrow(
			/unsupported reference/
		)
	})

	it('resolves one selected planar face to its infinite supporting plane', async () => {
		const owner = tiltedReference(10)
		const handle = owner.select('inclined reference', {
			kind: 'face',
			predicate: (face) => face.normal[2] > 0.5,
		})
		const result = await extrudeToTarget(square({ size: 8 }), {
			owner,
			selection: handle,
			offset: -2,
		}).compute()
		expect(result.report.ok).toBe(true)
		const stats = analyzeGeometry(result.mesh as MeshBase)
		expect(stats.printability).toBe('printable')
		expect(stats.volume).toBeCloseTo(8 * 8 * 8, 9)
		expect(stats.boundingBox.max[2]).toBeCloseTo(8 + 0.25 * 4, 9)
		expect(stats.boundingBox.min[2]).toBeCloseTo(0, 9)
		expect(result.report.minCapDistance).toBeCloseTo(8 - 0.25 * 4, 9)
		expect(result.report.maxCapDistance).toBeCloseTo(8 + 0.25 * 4, 9)
		expect(result.report.selectedFaces.length).toBeGreaterThan(0)
	})

	it('is independent of triangulation and normal orientation for coplanar selected triangles', async () => {
		const planeZ = (x: number) => 10 + 0.25 * x
		const simple = planarFace({
			outer: [
				v3(-2, -2, planeZ(-2)),
				v3(2, -2, planeZ(2)),
				v3(2, 2, planeZ(2)),
				v3(-2, 2, planeZ(-2)),
			],
			normal: v3(-0.25, 0, 1),
		})
		const flipped = planarFace({
			outer: [
				v3(-2, 2, planeZ(-2)),
				v3(2, 2, planeZ(2)),
				v3(2, -2, planeZ(2)),
				v3(-2, -2, planeZ(-2)),
			],
			normal: v3(0.25, 0, -1),
		})
		const handleFor = (mesh: typeof simple) =>
			mesh.select('reference', {
				kind: 'face',
				predicate: (face) => Math.abs(face.normal[2]) > 0.5,
			})
		const a = await extrudeToTarget(square({ size: 8 }), {
			owner: simple,
			selection: handleFor(simple),
			offset: -2,
		}).compute()
		const b = await extrudeToTarget(square({ size: 8 }), {
			owner: flipped,
			selection: handleFor(flipped),
			offset: -2,
		}).compute()
		expect(a.report.ok && b.report.ok).toBe(true)
		const sa = analyzeGeometry(a.mesh as MeshBase)
		const sb = analyzeGeometry(b.mesh as MeshBase)
		expect(sa.volume).toBeCloseTo(sb.volume, 9)
		expect(sa.volume).toBeCloseTo(512, 9)
		expect(sa.boundingBox.max[2]).toBeCloseTo(sb.boundingBox.max[2], 9)
	})

	it('rejects nonplanar and degenerate selections and returns no solid for a lost selection', async () => {
		const nonplanar = MeshBase.preservingTopology(
			[
				[0, 1, 2],
				[0, 2, 3],
			],
			[v3(0, 0, 0), v3(1, 0, 0), v3(1, 1, 0), v3(0, 1, 0.25)]
		)
		const flatFace = nameSelectionBase(nonplanar, 'flat', { kind: 'face', index: 0 })
		const directFlat = await extrudeToTargetBase(squareContour(2), {
			owner: nonplanar,
			selection: flatFace,
			origin: v3(0, 0, -5),
		})
		expect(directFlat.report.ok).toBe(true)
		const group = nameSelectionBase(nonplanar, 'both', {
			kind: 'face',
			indices: [0, 1],
		})
		await expect(
			extrudeToTargetBase(squareContour(2), { owner: nonplanar, selection: group })
		).rejects.toThrow(/nonplanar/)

		const degenerate = MeshBase.preservingTopology(
			[[0, 1, 2]],
			[v3(0, 0, 0), v3(1, 0, 0), v3(2, 0, 0)]
		)
		const degenerateFace = nameSelectionBase(degenerate, 'collapsed', {
			kind: 'face',
			index: 0,
		})
		await expect(
			extrudeToTargetBase(squareContour(2), {
				owner: degenerate,
				selection: degenerateFace,
			})
		).rejects.toThrow(/degenerate/)

		const source = planarFace({
			outer: [v3(-1, -1, 10), v3(1, -1, 10), v3(1, 1, 10), v3(-1, 1, 10)],
		})
		const lost = await source.select('missing', { kind: 'face', index: 0 }).compute()
		const movedOwner = await planarFace({
			outer: [v3(-1, -1, 30), v3(1, -1, 30), v3(1, 1, 30), v3(-1, 1, 30)],
		}).compute()
		const lostResult = await extrudeToTargetBase(squareContour(2), {
			owner: movedOwner,
			selection: lost,
		})
		expect(lostResult.report.ok).toBe(false)
		expect(lostResult.report.status).toBe('unresolved')
		expect(lostResult.mesh).toBeUndefined()
		expect(lostResult.report.message).toContain('missing')
	})

	it('supports concave profiles, through-holes and separate components', async () => {
		const holed = await extrudeToTargetBase(holeContour(12, 4), { height: 10, offset: -2 })
		const holedStats = analyzeGeometry(holed.mesh as MeshBase)
		expect(holedStats.printability).toBe('printable')
		expect(holedStats.volume).toBeCloseTo((144 - 16) * 8, 9)

		const lShape = new Contour(
			new Shape(new Polygon(v2(0, 0), v2(6, 0), v2(6, 3), v2(3, 3), v2(3, 6), v2(0, 6)))
		)
		const lResult = await extrudeToTargetBase(lShape, { height: 5 })
		expect(analyzeGeometry(lResult.mesh as MeshBase).volume).toBeCloseTo(27 * 5, 9)

		const separate = new Contour(
			new Shape(new Polygon(v2(0, 0), v2(2, 0), v2(2, 2), v2(0, 2))),
			new Shape(new Polygon(v2(4, 0), v2(6, 0), v2(6, 2), v2(4, 2)))
		)
		const separateResult = await extrudeToTargetBase(separate, { height: 3 })
		const separateStats = analyzeGeometry(separateResult.mesh as MeshBase)
		expect(separateStats.printability).toBe('printable')
		expect(separateStats.volume).toBeCloseTo(8 * 3, 9)
		expect(separateResult.mesh?.vectors).toHaveLength(16)
	})

	it('rejects a direction transverse to the profile but parallel to the selected plane', async () => {
		const owner = tiltedReference(10, 0.25)
		const selection = owner.select('inclined reference', {
			kind: 'face',
			predicate: (face) => face.normal[2] > 0.5,
		})
		await expect(
			extrudeToTarget(square({ size: 2 }), {
				owner,
				selection,
				direction: v3(1, 0, 0.25),
			}).compute()
		).rejects.toThrow(/transverse to the reference plane/)
	})

	it('rejects invalid frames, parallel directions, intersections behind the base and offset collapse', async () => {
		const profile = squareContour(2)
		await expect(
			extrudeToTargetBase(profile, { height: 10, direction: v3(0, 0, 0) })
		).rejects.toThrow(/direction/)
		await expect(
			extrudeToTargetBase(profile, { height: 10, direction: v3(1, 0, 0) })
		).rejects.toThrow(/transverse|profile plane/)
		await expect(
			extrudeToTargetBase(profile, { height: 10, origin: v3(0, 0, 12) })
		).rejects.toThrow(/crosses|behind/)
		await expect(extrudeToTargetBase(profile, { height: 10, offset: -10 })).rejects.toThrow(
			/collapse/
		)
		await expect(extrudeToTargetBase(profile, { height: Number.NaN })).rejects.toThrow(/height/)
		await expect(
			extrudeToTargetBase(profile, { height: 10, offset: Number.POSITIVE_INFINITY })
		).rejects.toThrow(/offset/)
		await expect(
			extrudeToTargetBase(profile, {
				height: 10,
				xAxis: v3(1, 0, 0),
				yAxis: v3(2, 0, 0),
			})
		).rejects.toThrow(/parallel/)
		await expect(extrudeToTargetBase(profile, { height: 10, tolerance: -1 })).rejects.toThrow(
			/tolerance/
		)
	})

	it('recomputes from the current selected face as its owner moves and suppresses stale output', async () => {
		let height = 10
		let slope = 0.25
		let offset = -2
		const ownerOptions = lift(() => {
			const planeZ = (x: number) => height + slope * x
			return {
				outer: [
					v3(-2, -2, planeZ(-2)),
					v3(2, -2, planeZ(2)),
					v3(2, 2, planeZ(2)),
					v3(-2, 2, planeZ(-2)),
				],
			}
		})()
		const owner = planarFace(ownerOptions)
		const selection = owner.select('reference', {
			kind: 'face',
			predicate: (face) => face.normal[2] > 0.5,
		})
		const result = extrudeToTarget(square({ size: 8 }), {
			owner,
			selection,
			offset: lift(() => offset)(),
		})
		expect(isComputed(result)).toBe(true)
		const first = await result.compute()
		expect(first.report.ok).toBe(true)
		expect(analyzeGeometry(first.mesh as MeshBase).volume).toBeCloseTo(512, 9)
		const firstOwner = await owner.compute()
		const fixedHandle = nameSelectionBase(firstOwner, 'fixed', {
			kind: 'face',
			indices: [0, 1],
		})

		height = 13
		slope = 0.5
		invalidateComputations(result as never)
		const second = await result.compute()
		expect(second.mesh).not.toBe(first.mesh)
		expect(analyzeGeometry(second.mesh as MeshBase).volume).toBeCloseTo(8 * 8 * 11, 9)
		expect(analyzeGeometry(second.mesh as MeshBase).boundingBox.max[2]).toBeCloseTo(13, 9)

		offset = -3
		invalidateComputations(result as never)
		const third = await result.compute()
		expect(third.mesh).not.toBe(second.mesh)
		expect(analyzeGeometry(third.mesh as MeshBase).volume).toBeCloseTo(8 * 8 * 10, 9)
		expect(analyzeGeometry(third.mesh as MeshBase).boundingBox.max[2]).toBeCloseTo(12, 9)

		height = -5
		invalidateComputations(result as never)
		await expect(result.compute()).rejects.toThrow(/crosses|behind/)

		height = 30
		invalidateComputations(result as never)
		const lost = await extrudeToTarget(square({ size: 8 }), {
			owner,
			selection: fixedHandle,
			offset: -2,
		}).compute()
		expect(lost.report.ok).toBe(false)
		expect(lost.report.status).toBe('unresolved')
		expect(lost.mesh).toBeUndefined()
	})
})
