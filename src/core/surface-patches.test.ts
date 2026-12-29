import { describe, expect, expectTypeOf, it } from 'vitest'
import { isComputed } from './computed/base'
import { lift } from './computed/factories'
import type { Computed } from './computed/types'
import { analyzeGeometry } from './geometry-utils'
import { boundaryPatch, ruledSurface, surfacePatch } from './public'
import {
	type SurfacePatchCurve,
	type SurfacePatchOptions,
	type SurfacePatchResult,
	boundaryPatchBase,
	ruledSurfaceBase,
	surfacePatchBase,
} from './surface-patches'
import { v3 } from './types/builders'
import { Vector3 } from './types/bunches'
import { MeshBase } from './types/mesh'

const W = 10
const H = 8

function bilinearCurves(samples = 5) {
	const t = (i: number) => i / (samples - 1)
	const point = (x: number, y: number) => v3(x, y, 0.05 * x * y)
	return {
		bottom: Array.from({ length: samples }, (_, i) => point(W * t(i), 0)),
		right: Array.from({ length: samples }, (_, i) => point(W, H * t(i))),
		top: Array.from({ length: samples }, (_, i) => point(W * t(i), H)),
		left: Array.from({ length: samples }, (_, i) => point(0, H * t(i))),
	}
}

function neighborPanel(): MeshBase {
	return MeshBase.preservingTopology(
		[
			[0, 1, 2],
			[0, 2, 3],
		],
		[
			[0, 0, 0],
			[0, -4, 0],
			[W, -4, 0],
			[W, 0, 0],
		].map(([x, y, z]) => new Vector3(x, y, z))
	)
}

function pointCoords(
	point: readonly number[] | { readonly x: number; readonly y: number; readonly z: number }
): [number, number, number] {
	if (Array.isArray(point)) return [point[0], point[1], point[2]]
	const p = point as { readonly x: number; readonly y: number; readonly z: number }
	return [p.x, p.y, p.z]
}

function hasVertex(
	mesh: MeshBase,
	point: readonly number[] | { readonly x: number; readonly y: number; readonly z: number },
	tolerance = 1e-9
): boolean {
	const [px, py, pz] = pointCoords(point)
	return mesh.vectors.some((vertex) => {
		const [vx, vy, vz] = pointCoords(vertex)
		return Math.hypot(vx - px, vy - py, vz - pz) <= tolerance
	})
}

function boundaryEdgeCounts(mesh: MeshBase): Map<string, number> {
	const counts = new Map<string, number>()
	for (const face of mesh.faces) {
		for (let i = 0; i < 3; i++) {
			const a = face[i]
			const b = face[(i + 1) % 3]
			const key = a < b ? `${a}:${b}` : `${b}:${a}`
			counts.set(key, (counts.get(key) ?? 0) + 1)
		}
	}
	return counts
}

function onlyBoundaryEdges(mesh: MeshBase): Map<string, number> {
	const edges = boundaryEdgeCounts(mesh)
	for (const [key, count] of edges) {
		if (count > 2) throw new Error(`non-manifold edge ${key} count=${count}`)
	}
	return new Map([...edges].filter(([, count]) => count === 1))
}

describe('surface patches', () => {
	it('type-level: computed facades return SurfacePatchResult and base helpers are concrete', async () => {
		const curves = bilinearCurves()
		const computed = surfacePatch({ boundaries: curves })
		expectTypeOf(computed).toEqualTypeOf<Computed<SurfacePatchResult>>()
		expect(isComputed(computed)).toBe(true)
		const ruled = ruledSurface(curves.bottom, curves.right)
		expectTypeOf(ruled).toEqualTypeOf<Computed<SurfacePatchResult>>()
		expect(isComputed(ruled)).toBe(true)
		const boundary = boundaryPatch({ boundaries: curves })
		expectTypeOf(boundary).toEqualTypeOf<Computed<SurfacePatchResult>>()
		expect(isComputed(boundary)).toBe(true)
		expect(surfacePatchBase({ boundaries: curves }).mesh.faces.length).toBeGreaterThan(0)
		expect(ruledSurfaceBase(curves.bottom, curves.right).mesh.faces.length).toBeGreaterThan(0)
		expect(boundaryPatchBase({ boundaries: curves }).report.kind).toBe('boundary-network')
	})

	it('builds a four-boundary transition matching all boundaries with one smooth neighbor', async () => {
		const curves = bilinearCurves()
		const neighbor = neighborPanel()
		const requestedAngle = Math.PI / 180
		const result = await surfacePatch({
			boundaries: curves,
			tangents: { bottom: { surface: neighbor } },
			angleTolerance: requestedAngle,
		}).compute()
		expect(result.report.ok).toBe(true)
		expect(result.report.kind).toBe('boundary-network')
		expect(result.report.cornerGaps).toEqual([])
		expect(result.report.boundaryError).toBeLessThan(1e-9)
		const bottomReport = result.report.boundaries.find((entry) => entry.side === 'bottom')!
		expect(bottomReport.constrained).toBe(true)
		expect(bottomReport.maxPositionError).toBeLessThan(1e-9)
		expect(bottomReport.maxTangentError).toBeLessThanOrEqual(requestedAngle)
		expect(result.report.tangentError).toBeLessThanOrEqual(requestedAngle)
		for (const side of ['bottom', 'right', 'top', 'left'] as const) {
			const report = result.report.boundaries.find((entry) => entry.side === side)!
			expect(report.samples).toBe(5)
			expect(report.maxPositionError).toBeLessThan(1e-9)
			for (const point of curves[side]) expect(hasVertex(result.mesh, point)).toBe(true)
		}
		const stats = analyzeGeometry(result.mesh)
		expect(stats.isConsistentOrientation).toBe(true)
		expect(stats.nonManifoldEdges).toBe(0)
		expect(stats.boundaryEdges).toBe(16)
		expect(stats.vertexCount).toBe(25)
		expect(stats.faceCount).toBe(32)
		expect(result.mesh.vectors[0][0]).toBeGreaterThanOrEqual(0)
		expect(result.mesh.vectors[0][1]).toBeGreaterThanOrEqual(0)
		// The smooth neighbor is the plane z = 0, so the first interior row
		// leaves the bottom boundary with no normal component in z.
		const zValues = result.mesh.vectors.map((v) => v[2])
		expect(Math.min(...zValues)).toBeCloseTo(0, 12)
		expect(Math.max(...zValues)).toBeCloseTo(4, 12)
	})

	it('constrains first interior samples with explicit tangent directions', () => {
		const curves = bilinearCurves()
		const result = surfacePatchBase({
			boundaries: curves,
			tangents: { bottom: { direction: [0, 0, 1] } },
			angleTolerance: Math.PI / 180,
		})
		expect(result.report.ok).toBe(true)
		const bottomReport = result.report.boundaries.find((entry) => entry.side === 'bottom')!
		expect(bottomReport.maxTangentError).toBeLessThan(1e-9)
		// Every first-row point sits above its bottom boundary sample with the
		// same x/y coordinates because the requested direction is +Z.
		const bottomPoints = curves.bottom
		for (const point of bottomPoints.slice(1, -1)) {
			const match = result.mesh.vectors.find(
				(v) => Math.abs(v[0] - point[0]) < 1e-9 && Math.abs(v[1] - point[1]) < 1e-9 && v[2] > 1e-6
			)
			expect(match).toBeDefined()
		}
	})

	it('preserves both boundaries of a ruled patch with unequal sample counts without cracks', () => {
		const first: SurfacePatchCurve = [v3(0, 0, 0), v3(5, 2, 0), v3(10, 0, 0)]
		const second: SurfacePatchCurve = [
			v3(0, 5, 3),
			v3(2.5, 5, 4),
			v3(5, 5, 5),
			v3(7.5, 5, 4),
			v3(10, 5, 3),
		]
		const result = surfacePatchBase({ boundaries: [first, second] })
		expect(result.report.ok).toBe(true)
		expect(result.report.kind).toBe('ruled')
		expect(result.report.sides).toEqual(['first', 'second'])
		expect(result.report.cornerGaps).toEqual([])
		expect(result.report.boundaryError).toBeLessThan(1e-12)
		const reports = result.report.boundaries
		expect(reports[0]).toMatchObject({ side: 'first', samples: 3, maxPositionError: 0 })
		expect(reports[1]).toMatchObject({ side: 'second', samples: 5, maxPositionError: 0 })
		for (const point of [...first, ...second]) expect(hasVertex(result.mesh, point)).toBe(true)
		const stats = analyzeGeometry(result.mesh)
		expect(stats.isConsistentOrientation).toBe(true)
		expect(stats.nonManifoldEdges).toBe(0)
		expect(stats.boundaryEdges).toBe(10)
		expect(stats.vertexCount).toBe(10)
		expect(stats.faceCount).toBe(8)
		const boundaryEdges = onlyBoundaryEdges(result.mesh)
		expect(boundaryEdges.size).toBe(10)
		// The union of stations is 0, 0.25, 0.5, 0.75, 1: every input sample of
		// both unequal chains is locked as a mesh vertex.
		expect(result.mesh.vectors.length).toBe(5 * 2)
	})

	it('locks shared samples while refining the grid', () => {
		const curves = bilinearCurves()
		const refined = surfacePatchBase({
			boundaries: curves,
			segments: { u: 6, v: 6 },
		})
		expect(refined.report.ok).toBe(true)
		expect(refined.report.boundaryError).toBeLessThan(1e-12)
		expect(refined.report.vertices).toBe(81)
		expect(refined.report.triangles).toBe(128)
		for (const side of ['bottom', 'right', 'top', 'left'] as const)
			for (const point of curves[side]) expect(hasVertex(refined.mesh, point)).toBe(true)
		const ruled = ruledSurfaceBase(curves.bottom, [curves.top[0], curves.top[2], curves.top[4]], {
			segments: { u: 8, v: 2 },
		})
		expect(ruled.report.ok).toBe(true)
		expect(ruled.report.boundaryError).toBeLessThan(1e-12)
		expect(ruled.report.vertices).toBe(27)
		expect(ruled.report.triangles).toBe(32)
		for (const point of [...curves.bottom, curves.top[0], curves.top[2], curves.top[4]])
			expect(hasVertex(ruled.mesh, point)).toBe(true)
		expect(analyzeGeometry(ruled.mesh).isConsistentOrientation).toBe(true)
	})

	it('reports a corner gap without stretching either boundary', () => {
		const bottom = [v3(0, 0, 0), v3(5, 0, 0), v3(10, 0, 0)]
		const right = [v3(10.5, 0, 0), v3(10.5, 4, 0), v3(10.5, 8, 0)]
		const top = [v3(0, 8, 0), v3(5, 8, 0), v3(10.5, 8, 0)]
		const left = [v3(0, 0, 0), v3(0, 4, 0), v3(0, 8, 0)]
		const result = surfacePatchBase({
			boundaries: { bottom, right, top, left },
			tolerance: 1e-6,
		})
		expect(result.report.ok).toBe(false)
		expect(result.report.cornerGaps).toHaveLength(1)
		const gap = result.report.cornerGaps[0]
		expect(gap.corner).toBe(1)
		expect(gap.sides).toEqual(['bottom', 'right'])
		expect(gap.gap).toBeCloseTo(0.5, 12)
		expect(gap.first).toEqual([10, 0, 0])
		expect(gap.second).toEqual([10.5, 0, 0])
		const bottomReport = result.report.boundaries.find((entry) => entry.side === 'bottom')!
		const rightReport = result.report.boundaries.find((entry) => entry.side === 'right')!
		expect(bottomReport.maxPositionError).toBeLessThan(1e-12)
		expect(rightReport.maxPositionError).toBeLessThan(1e-12)
		expect(hasVertex(result.mesh, [10, 0, 0], 1e-12)).toBe(true)
		expect(hasVertex(result.mesh, [10.5, 0, 0], 1e-12)).toBe(true)
		const stats = analyzeGeometry(result.mesh)
		expect(stats.isConsistentOrientation).toBe(true)
		expect(stats.nonManifoldEdges).toBe(0)
	})

	it('snaps corners within tolerance and keeps boundary error within tolerance', () => {
		const bottom = [v3(0, 0, 0), v3(5, 0, 0), v3(10, 0, 0)]
		const right = [v3(10 + 1e-8, 0, 0), v3(10 + 1e-8, 4, 0), v3(10 + 1e-8, 8, 0)]
		const top = [v3(0, 8, 0), v3(5, 8, 0), v3(10 + 1e-8, 8, 0)]
		const left = [v3(0, 0, 0), v3(0, 4, 0), v3(0, 8, 0)]
		const result = surfacePatchBase({
			boundaries: { bottom, right, top, left },
			tolerance: 1e-6,
		})
		expect(result.report.ok).toBe(true)
		expect(result.report.cornerGaps).toEqual([])
		expect(result.report.boundaryError).toBeGreaterThan(0)
		expect(result.report.boundaryError).toBeLessThanOrEqual(1e-6)
	})

	it('supports loop-order boundary arrays and face winding flips', () => {
		const curves = bilinearCurves()
		const loopOrder = [
			curves.bottom,
			curves.right,
			[...curves.top].reverse(),
			[...curves.left].reverse(),
		]
		const named = surfacePatchBase({ boundaries: curves })
		const arrayResult = surfacePatchBase({ boundaries: loopOrder })
		expect(arrayResult.report.ok).toBe(true)
		expect(arrayResult.report.boundaryError).toBeLessThan(1e-12)
		expect(arrayResult.report.vertices).toBe(named.report.vertices)
		expect(arrayResult.report.triangles).toBe(named.report.triangles)
		expect(analyzeGeometry(arrayResult.mesh).surfaceArea).toBeCloseTo(
			analyzeGeometry(named.mesh).surfaceArea,
			12
		)
		const flipped = surfacePatchBase({ boundaries: curves, flip: true })
		const stats = analyzeGeometry(flipped.mesh)
		expect(stats.isConsistentOrientation).toBe(true)
		expect(stats.surfaceArea).toBeCloseTo(analyzeGeometry(named.mesh).surfaceArea, 12)
		const n0 = analyzeGeometry(named.mesh).signedVolume
		const n1 = stats.signedVolume
		expect(n0).toBeCloseTo(-n1, 12)
	})

	it('rejects malformed boundaries, controls and tangent constraints', () => {
		const curves = bilinearCurves()
		expect(() => surfacePatchBase({})).toThrow(/expected 2 or 4 boundary curves/)
		expect(() =>
			surfacePatchBase({ boundaries: [curves.bottom] as unknown as SurfacePatchCurve[] })
		).toThrow(/must contain 2 curves.*or 4 curves/)
		expect(() =>
			surfacePatchBase({
				boundaries: [curves.bottom.slice(0, 1), curves.right],
			})
		).toThrow(/needs at least 2 samples/)
		expect(() =>
			surfacePatchBase({
				boundaries: { bottom: curves.bottom, right: curves.right, top: curves.top },
			} as unknown as SurfacePatchOptions)
		).toThrow(/missing left/)
		expect(() => surfacePatchBase({ boundaries: curves, tolerance: -1 })).toThrow(
			/tolerance must be a non-negative finite number/
		)
		expect(() => surfacePatchBase({ boundaries: curves, angleTolerance: Number.NaN })).toThrow(
			/angleTolerance must be a non-negative finite number/
		)
		expect(() => surfacePatchBase({ boundaries: curves, segments: 0 })).toThrow(
			/segments must be a positive integer/
		)
		expect(() => surfacePatchBase({ boundaries: curves, segments: { u: 1.5 } })).toThrow(
			/segments\.u must be a positive integer/
		)
		expect(() =>
			surfacePatchBase({
				boundaries: curves,
				tangents: { bottom: {} },
			})
		).toThrow(/must specify either an adjacent surface or direction/)
		expect(() =>
			surfacePatchBase({
				boundaries: curves,
				tangents: { bottom: { surface: neighborPanel(), direction: [0, 0, 1] } },
			})
		).toThrow(/must specify either an adjacent surface or direction/)
		expect(() =>
			surfacePatchBase({
				boundaries: curves,
				tangents: { bottom: { direction: [0, 0, 1, 1] as unknown as [number, number, number] } },
			})
		).toThrow(/three finite numeric components/)
		expect(() =>
			surfacePatchBase({
				boundaries: curves,
				tangents: { side: { direction: [0, 0, 1] } } as Partial<
					Record<'bottom', { direction: [number, number, number] }>
				>,
			})
		).toThrow(/unknown tangent side/)
		expect(() =>
			surfacePatchBase({
				boundaries: curves,
				tangents: { bottom: { surface: neighborPanel() } },
				flip: 'yes' as unknown as boolean,
			})
		).toThrow(/flip must be a boolean/)
	})

	it('resolves computed boundaries, controls, tangent surfaces and whole options', async () => {
		const curves = bilinearCurves()
		const neighbor = neighborPanel()
		const eager = surfacePatchBase({
			boundaries: curves,
			tangents: { bottom: { surface: neighbor } },
			segments: { u: 5, v: 5 },
			tolerance: 1e-5,
			angleTolerance: Math.PI / 90,
		})
		const computed = surfacePatch({
			boundaries: lift(() => curves)(),
			tolerance: lift(() => 1e-5)(),
			angleTolerance: lift(() => Math.PI / 90)(),
			segments: { u: lift(() => 5)(), v: lift(() => 5)() },
			tangents: {
				bottom: { surface: lift(() => neighbor)() },
			},
		})
		expect(isComputed(computed)).toBe(true)
		const resolved = await computed.compute()
		expect(resolved.report.ok).toBe(true)
		expect(resolved.mesh.faces.length).toBe(eager.mesh.faces.length)
		expect(resolved.mesh.vectors.length).toBe(eager.mesh.vectors.length)
		expect(resolved.report.boundaries.map((entry) => entry.maxPositionError)).toEqual(
			eager.report.boundaries.map((entry) => entry.maxPositionError)
		)
		const computedBoundaries = surfacePatch({
			boundaries: {
				bottom: lift(() => curves.bottom)(),
				right: lift(() => curves.right)(),
				top: lift(() => curves.top)(),
				left: lift(() => curves.left)(),
			},
			tangents: {
				bottom: { direction: lift(() => [0, 0, 1] as const)() },
			},
		})
		const directionResolved = await computedBoundaries.compute()
		expect(directionResolved.report.ok).toBe(true)
		expect(directionResolved.report.tangentError).toBeLessThan(1e-9)
		const optionsObject = lift(
			(): SurfacePatchOptions => ({
				boundaries: curves,
				segments: { u: 5, v: 5 },
			})
		)()
		const wholeResolved = await surfacePatch(optionsObject).compute()
		expect(wholeResolved.report.ok).toBe(true)
		expect(wholeResolved.mesh.faces.length).toBe(eager.mesh.faces.length)
		const computedRuled = ruledSurface(lift(() => curves.bottom)(), lift(() => curves.right)(), {
			tolerance: lift(() => 1e-5)(),
			flip: lift(() => false)(),
		})
		const ruledResolved = await computedRuled.compute()
		expect(ruledResolved.report.kind).toBe('ruled')
		expect(ruledResolved.report.ok).toBe(true)
	})
})
