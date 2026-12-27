import { describe, expect, it } from 'vitest'
import { computedRegistry } from './computed/registry'
import { createComputation, isComputation, isComputed } from './computed/base'
import { loftSolidBase, type LoftSection } from './solid-loft'
import { loftSolid } from './public'
import { square as squareBase, rect as rectBase } from './shapes'
import { regularPolygon } from './shapes'
import { v2, v3 } from './types/builders'
import { Contour, Polygon, Shape } from './types/contour'
import { MeshBase } from './types/mesh'

const squareContour = (size = 10) => squareBase({ size })
const section = (
	contour: LoftSection['contour'],
	origin = v3(0, 0, 0),
	xAxis = v3(1, 0, 0),
	yAxis = v3(0, 1, 0)
): LoftSection => ({ contour, origin, xAxis, yAxis })

const boundaryEdgeCount = (mesh: MeshBase) => {
	const counts = new Map<string, number>()
	for (const f of mesh.faces)
		for (let i = 0; i < 3; i++) {
			const a = f[i],
				b = f[(i + 1) % 3]
			const k = `${Math.min(a, b)}-${Math.max(a, b)}`
			counts.set(k, (counts.get(k) ?? 0) + 1)
		}
	return [...counts.values()].filter((c) => c === 1).length
}

describe('loftSolid', () => {
	it('two 10x10 squares 4 apart: volume 400, bounds, printable', async () => {
		const mesh = await loftSolidBase([
			section(squareContour(), v3(0, 0, 0)),
			section(squareContour(), v3(0, 0, 4)),
		])
		const stats = mesh.analyze()
		expect(stats.volume).toBeCloseTo(400, 6)
		expect(stats.signedVolume).toBeGreaterThan(0)
		expect(stats.printability).toBe('printable')
		expect(stats.boundingBox.min).toEqual([-5, -5, 0])
		expect(stats.boundingBox.max).toEqual([5, 5, 4])
	})

	it('three tapered tilted sections are closed and printable', async () => {
		const a = squareContour(10)
		const b = squareContour(6)
		const c = squareContour(4)
		// Tilt the middle frame slightly around X, top frame more.
		const mesh = await loftSolidBase([
			section(a, v3(0, 0, 0)),
			section(b, v3(1, 0, 4), v3(1, 0, 0), v3(0, 1, 0.2)),
			section(c, v3(2, 0.5, 8), v3(1, 0, 0.3), v3(0, 1, 0.3)),
		])
		const stats = mesh.analyze()
		expect(stats.isWatertight).toBe(true)
		expect(stats.isConsistentOrientation).toBe(true)
		expect(stats.printability).toBe('printable')
	})

	it('caps exist by default and are absent with caps:false (boundary edges appear once)', async () => {
		const capped = await loftSolidBase([
			section(squareContour()),
			section(squareContour(), v3(0, 0, 4)),
		])
		expect(capped.analyze().isWatertight).toBe(true)
		expect(boundaryEdgeCount(capped)).toBe(0)

		const open = await loftSolidBase(
			[section(squareContour()), section(squareContour(), v3(0, 0, 4))],
			{ caps: false }
		)
		// 4 boundary edges on each end ring.
		expect(boundaryEdgeCount(open)).toBe(8)
		expect(open.faces.length).toBeLessThan(capped.faces.length)
	})

	it('rejects fewer than two sections', async () => {
		await expect(loftSolidBase([])).rejects.toThrow(/at least two sections/)
		await expect(loftSolidBase([section(squareContour())])).rejects.toThrow(/at least two sections/)
	})

	it('rejects mismatched vertex counts', async () => {
		await expect(
			loftSolidBase([section(squareContour()), section(regularPolygon({ sides: 6, radius: 5 }), v3(0, 0, 4))])
		).rejects.toThrow(/vertex-count mismatch.*same vertex count/)
	})

	it('rejects a section with a hole', async () => {
		const holed = new Contour(
			new Shape(squareBase({ size: 10 })[0].polygon, [squareBase({ size: 4 })[0].polygon])
		)
		await expect(
			loftSolidBase([section(holed), section(squareContour(), v3(0, 0, 4))])
		).rejects.toThrow(/single outer polygon.*no holes/)
	})

	it('rejects multiple shapes in a section', async () => {
		const sq = (cx: number) =>
			new Shape(
				new Polygon(v2(cx, 0), v2(cx + 2, 0), v2(cx + 2, 2), v2(cx, 2))
			)
		const two = new Contour(sq(0), sq(10))
		await expect(
			loftSolidBase([section(two), section(squareContour(), v3(0, 0, 4))])
		).rejects.toThrow(/single outer polygon/)
	})

	it('rejects inconsistent winding', async () => {
		const reversed = Contour.from(new Polygon(...[...squareContour().flatPolygons[0].array].reverse()))
		await expect(
			loftSolidBase([section(squareContour()), section(reversed, v3(0, 0, 4))])
		).rejects.toThrow(/winding inconsistency.*consistent winding/)
	})

	it('rejects invalid frames naming the section and field', async () => {
		await expect(
			loftSolidBase([section(squareContour(), v3(Number.NaN, 0, 0)), section(squareContour(), v3(0, 0, 4))])
		).rejects.toThrow(/section 0.*invalid frame origin.*finite/)
		await expect(
			loftSolidBase([section(squareContour(), v3(0, 0, 0), v3(0, 0, 0)), section(squareContour(), v3(0, 0, 4))])
		).rejects.toThrow(/section 0.*invalid frame xAxis.*non-zero/)
		await expect(
			loftSolidBase([section(squareContour(), v3(0, 0, 0), v3(1, 0, 0), v3(2, 0, 0)), section(squareContour(), v3(0, 0, 4))])
		).rejects.toThrow(/section 0.*invalid frame.*non-parallel/)
	})

	it('rejects coincident consecutive sections', async () => {
		await expect(
			loftSolidBase([section(squareContour()), section(squareContour(), v3(0, 0, 0))])
		).rejects.toThrow(/coincident consecutive sections 0 and 1/)
	})

	it('throws when the built mesh fails validation (reversed progression gives negative volume)', async () => {
		await expect(
			loftSolidBase([section(squareContour(), v3(0, 0, 4)), section(squareContour(), v3(0, 0, 0))])
		).rejects.toThrow(/failed validation/)
	})

	it('public computed loftSolid resolves computed contours to a mesh', async () => {
		const { square } = await import('./public')
		const mesh = loftSolid([
			section(square({ size: 10 }) as never, v3(0, 0, 0)),
			section(square({ size: 10 }) as never, v3(0, 0, 4)),
		])
		expect(isComputed(mesh)).toBe(true)
		const resolved = (await mesh.compute()) as MeshBase
		expect(resolved).toBeInstanceOf(MeshBase)
		expect(resolved.analyze().volume).toBeCloseTo(400, 6)
		expect(resolved.analyze().printability).toBe('printable')
	})

	it('consistent CW sections are flipped to an outward printable solid', async () => {
		const reversed = () =>
			Contour.from(new Polygon(...[...squareContour().flatPolygons[0].array].reverse()))
		const mesh = await loftSolidBase([
			section(reversed(), v3(0, 0, 0)),
			section(reversed(), v3(0, 0, 4)),
		])
		const stats = mesh.analyze()
		expect(stats.printability).toBe('printable')
		expect(stats.volume).toBeCloseTo(400, 6)
		expect(stats.signedVolume).toBeCloseTo(400, 6)
	})

	it('rejects a mirrored frame that produces a degenerate sliver solid', async () => {
		await expect(
			loftSolidBase([
				section(squareContour(), v3(0, 0, 0)),
				section(squareContour(), v3(0, 0, 4), v3(-1, 0, 0), v3(0, 1, 0)),
			])
		).rejects.toThrow(/failed validation.*printability=|failed validation/)
	})

	it('rejects a near-degenerate tiny-volume loft', async () => {
		// side 3e-4 (area 9e-8) x height 1e-5 => volume 9e-13 < 1e-12 cutoff
		await expect(
			loftSolidBase([
				section(squareContour(3e-4), v3(0, 0, 0)),
				section(squareContour(3e-4), v3(0, 0, 1e-5)),
			])
		).rejects.toThrow(/failed validation.*degenerate|failed validation/)
	})

	it('caps:false still rejects an inside-out strip (reversed progression)', async () => {
		await expect(
			loftSolidBase(
				[section(squareContour(), v3(0, 0, 4)), section(squareContour(), v3(0, 0, 0))],
				{ caps: false }
			)
		).rejects.toThrow(/failed validation.*inside-out/)
	})

	it('90°-twisted frame loft is accepted capped and with caps:false', async () => {
		// Second frame rotated 90° about the progression axis (z):
		// xAxis (1,0,0)->(0,1,0), yAxis (0,1,0)->(-1,0,0); frame normal stays +z.
		const twisted = [
			section(squareContour(), v3(0, 0, 0)),
			section(squareContour(), v3(0, 0, 4), v3(0, 1, 0), v3(-1, 0, 0)),
		]
		const capped = await loftSolidBase(twisted)
		expect(capped.analyze().printability).toBe('printable')
		expect(capped.analyze().signedVolume).toBeGreaterThan(0)

		const open = await loftSolidBase(twisted, { caps: false })
		expect(open.analyze().isManifold).toBe(true)
		expect(open.analyze().isConsistentOrientation).toBe(true)
		expect(boundaryEdgeCount(open)).toBe(8)
	})

	it('three-section 180° twist (two 90° steps) is accepted capped and with caps:false', async () => {
		const sections = [
			section(squareContour(), v3(0, 0, 0)),
			section(squareContour(), v3(0, 0, 4), v3(0, 1, 0), v3(-1, 0, 0)),
			section(squareContour(), v3(0, 0, 8), v3(-1, 0, 0), v3(0, -1, 0)),
		]
		const capped = await loftSolidBase(sections)
		expect(capped.analyze().printability).toBe('printable')
		expect(capped.analyze().signedVolume).toBeGreaterThan(0)

		const open = await loftSolidBase(sections, { caps: false })
		expect(open.analyze().isManifold).toBe(true)
		expect(open.analyze().isConsistentOrientation).toBe(true)
		expect(boundaryEdgeCount(open)).toBe(8)
	})

	it('computed options ({caps:false} as a real Computation) produce no cap faces', async () => {
		const options = computedRegistry.wrap(createComputation(() => ({ caps: false })))
		expect(isComputation(options)).toBe(true)
		const mesh = loftSolid(
			[
				section(squareContour(), v3(0, 0, 0)),
				section(squareContour(), v3(0, 0, 4)),
			],
			options as never
		)
		const resolved = (await mesh.compute()) as MeshBase
		// Open square strip: 4 edges x 2 triangles, no cap triangles.
		expect(resolved.faces.length).toBe(8)
		expect(boundaryEdgeCount(resolved)).toBe(8)
	})

	it('documented example: two rect squares lofted 4 apart has volume 400', async () => {
		const mesh = await loftSolidBase([
			{ contour: rectBase({ size: 10 }), origin: v3(0, 0, 0), xAxis: v3(1, 0, 0), yAxis: v3(0, 1, 0) },
			{ contour: rectBase({ size: 10 }), origin: v3(0, 0, 4), xAxis: v3(1, 0, 0), yAxis: v3(0, 1, 0) },
		])
		expect(mesh.analyze().volume).toBeCloseTo(400, 6)
		expect(mesh.analyze().printability).toBe('printable')
		void v2
	})
})
