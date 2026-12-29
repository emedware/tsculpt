import { describe, expect, it } from 'vitest'
import { generalSubtractStats, planarSubtractStats } from '../algorithms/ts-csg'
import { lift } from '../core/computed/factories'
import { analyzeGeometry } from '../core/geometry-utils'
import { planarFaceBase } from '../core/planar-face'
import { planarFace, ruledSurface, surfacePatch } from '../core/public'
import { surfacePatchBase } from '../core/surface-patches'
import { v3 } from '../core/types/builders'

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

function pointCoords(
	point: readonly number[] | { readonly x: number; readonly y: number; readonly z: number }
): [number, number, number] {
	if (Array.isArray(point)) return [point[0], point[1], point[2]]
	const p = point as { readonly x: number; readonly y: number; readonly z: number }
	return [p.x, p.y, p.z]
}

function hasVertex(
	mesh: { vectors: readonly { readonly x: number; readonly y: number; readonly z: number }[] },
	point: readonly number[] | { readonly x: number; readonly y: number; readonly z: number },
	tolerance = 1e-9
) {
	const [px, py, pz] = pointCoords(point)
	return mesh.vectors.some((vertex) => {
		const [vx, vy, vz] = pointCoords(vertex)
		return Math.hypot(vx - px, vy - py, vz - pz) <= tolerance
	})
}

describe('surface patches public workflow', () => {
	it('builds a smooth four-boundary transition against a computed planarFace neighbor with zero Boolean calls', async () => {
		const curves = bilinearCurves()
		const neighbor = planarFace({
			outer: [v3(0, 0, 0), v3(0, -4, 0), v3(W, -4, 0), v3(W, 0, 0)],
		})
		const before = generalSubtractStats.calls + planarSubtractStats.accelerated
		const result = await surfacePatch({
			boundaries: lift(() => curves)(),
			tangents: { bottom: { surface: neighbor } },
			tolerance: 1e-6,
			angleTolerance: Math.PI / 180,
		}).compute()
		const after = generalSubtractStats.calls + planarSubtractStats.accelerated
		expect(after - before, 'surfacePatch Boolean calls').toBe(0)
		expect(result.report.ok).toBe(true)
		expect(result.report.kind).toBe('boundary-network')
		expect(result.report.cornerGaps).toEqual([])
		expect(result.report.boundaryError).toBeLessThan(1e-9)
		const bottom = result.report.boundaries.find((entry) => entry.side === 'bottom')!
		expect(bottom.constrained).toBe(true)
		expect(bottom.maxTangentError).toBeLessThanOrEqual(Math.PI / 180)
		for (const side of ['bottom', 'right', 'top', 'left'] as const)
			for (const point of curves[side]) expect(hasVertex(result.mesh, point)).toBe(true)
		const stats = analyzeGeometry(result.mesh)
		expect(stats.isConsistentOrientation).toBe(true)
		expect(stats.nonManifoldEdges).toBe(0)
		expect(stats.boundaryEdges).toBe(16)
		// Concrete eager path agrees with the computed facade.
		const concreteNeighbor = await planarFaceBase({
			outer: [v3(0, 0, 0), v3(0, -4, 0), v3(W, -4, 0), v3(W, 0, 0)],
		})
		const eager = surfacePatchBase({
			boundaries: curves,
			tangents: { bottom: { surface: concreteNeighbor } },
			tolerance: 1e-6,
			angleTolerance: Math.PI / 180,
		})
		expect(result.mesh.faces.length).toBe(eager.mesh.faces.length)
		expect(result.mesh.vectors.length).toBe(eager.mesh.vectors.length)
		expect(result.report.tangentError).toBeCloseTo(eager.report.tangentError, 12)
	})

	it('builds a ruled strip with unequal sample counts and reports a corner gap through public APIs', async () => {
		const first = [v3(0, 0, 0), v3(5, 2, 0), v3(10, 0, 0)]
		const second = [v3(0, 5, 3), v3(2.5, 5, 4), v3(5, 5, 5), v3(7.5, 5, 4), v3(10, 5, 3)]
		const ruled = await ruledSurface(lift(() => first)(), lift(() => second)(), {
			segments: { u: lift(() => 4)(), v: lift(() => 1)() },
		}).compute()
		expect(ruled.report.ok).toBe(true)
		expect(ruled.report.kind).toBe('ruled')
		expect(ruled.report.boundaryError).toBeLessThan(1e-12)
		for (const point of [...first, ...second]) expect(hasVertex(ruled.mesh, point)).toBe(true)
		const stats = analyzeGeometry(ruled.mesh)
		expect(stats.isConsistentOrientation).toBe(true)
		expect(stats.nonManifoldEdges).toBe(0)
		expect(stats.boundaryEdges).toBeGreaterThan(0)

		const bottom = [v3(0, 0, 0), v3(5, 0, 0), v3(10, 0, 0)]
		const right = [v3(10.5, 0, 0), v3(10.5, 4, 0), v3(10.5, 8, 0)]
		const top = [v3(0, 8, 0), v3(5, 8, 0), v3(10.5, 8, 0)]
		const left = [v3(0, 0, 0), v3(0, 4, 0), v3(0, 8, 0)]
		const before = generalSubtractStats.calls + planarSubtractStats.accelerated
		const gap = await surfacePatch({
			boundaries: { bottom, right, top, left },
			tolerance: 1e-6,
		}).compute()
		const after = generalSubtractStats.calls + planarSubtractStats.accelerated
		expect(after - before).toBe(0)
		expect(gap.report.ok).toBe(false)
		expect(gap.report.cornerGaps).toHaveLength(1)
		expect(gap.report.cornerGaps[0].corner).toBe(1)
		expect(gap.report.cornerGaps[0].gap).toBeCloseTo(0.5, 12)
		expect(hasVertex(gap.mesh, [10, 0, 0], 1e-12)).toBe(true)
		expect(hasVertex(gap.mesh, [10.5, 0, 0], 1e-12)).toBe(true)
		expect(analyzeGeometry(gap.mesh).isConsistentOrientation).toBe(true)
	})
})
