import { describe, expect, it } from 'vitest'
import { generalSubtractStats, planarSubtractStats } from '../algorithms/ts-csg'
import { lift } from '../core/computed/factories'
import { analyzeGeometry } from '../core/geometry-utils'
import { nurbsCurveBase, nurbsSurfaceBase } from '../core/nurbs'
import { nurbsCurve, nurbsSurface } from '../core/public'
import { v2, v3 } from '../core/types/builders'

const WEIGHTS = [1, Math.sqrt(0.5), 1]
const KNOTS = [0, 0, 0, 1, 1, 1]

function quarterNet(weightScale = 1) {
	const controls = [
		[v3(1, 0, 0), v3(1, 0, 8)],
		[v3(1, 1, 0), v3(1, 1, 8)],
		[v3(0, 1, 0), v3(0, 1, 8)],
	]
	const weights = WEIGHTS.map((weight) => [weight * weightScale, weight * weightScale])
	return { controls, weights }
}

describe('nurbs public workflow', () => {
	it('samples a rational quarter-circle curve and a swept surface through computed facades with zero Boolean calls', async () => {
		const before = generalSubtractStats.calls + planarSubtractStats.accelerated
		const curve = await nurbsCurve(
			[lift(() => v2(1, 0))(), lift(() => v2(1, 1))(), lift(() => v2(0, 1))()],
			{
				degree: 2,
				knots: KNOTS,
				weights: lift(() => WEIGHTS)(),
				segments: 16,
			}
		).compute()
		const afterCurve = generalSubtractStats.calls + planarSubtractStats.accelerated
		expect(afterCurve - before, 'nurbsCurve Boolean calls').toBe(0)
		const polygon = (curve as any)[0].polygon.array as readonly { x: number; y: number }[]
		expect(polygon).toHaveLength(17)
		for (const point of polygon) expect(Math.hypot(point.x, point.y)).toBeCloseTo(1, 9)

		const { controls, weights } = quarterNet()
		const result = await nurbsSurface(
			lift(() => ({
				controls,
				degreeU: 2,
				degreeV: 1,
				knotsU: KNOTS,
				knotsV: [0, 0, 1, 1],
				weights,
				segments: { u: 16, v: 6 },
			}))()
		).compute()
		const afterSurface = generalSubtractStats.calls + planarSubtractStats.accelerated
		expect(afterSurface - afterCurve, 'nurbsSurface Boolean calls').toBe(0)
		expect(result.report.ok).toBe(true)
		expect(result.report.segments).toEqual({ u: 16, v: 6 })
		expect(result.mesh.vectors).toHaveLength(17 * 7)
		expect(result.mesh.faces).toHaveLength(16 * 6 * 2)
		for (const vertex of result.mesh.vectors) {
			expect(Math.hypot(vertex.x, vertex.y)).toBeCloseTo(1, 9)
			expect(vertex.z).toBeGreaterThanOrEqual(-1e-9)
			expect(vertex.z).toBeLessThanOrEqual(8 + 1e-9)
		}
		const stats = analyzeGeometry(result.mesh)
		expect(stats.nonManifoldEdges).toBe(0)
		expect(stats.boundaryEdges).toBe(2 * (16 + 6))
		expect(stats.isConsistentOrientation).toBe(true)

		const eager = nurbsSurfaceBase({
			controls,
			degreeU: 2,
			degreeV: 1,
			knotsU: KNOTS,
			knotsV: [0, 0, 1, 1],
			weights,
			segments: { u: 16, v: 6 },
		})
		expect(eager.mesh.vectors).toHaveLength(result.mesh.vectors.length)
		expect(eager.mesh.faces).toHaveLength(result.mesh.faces.length)
		const curveBase = nurbsCurveBase([v2(1, 0), v2(1, 1), v2(0, 1)], {
			degree: 2,
			knots: KNOTS,
			weights: WEIGHTS,
			segments: 16,
		})
		expect(curveBase).toBeInstanceOf(Object)
	})

	it('scales all weights by five without moving samples and supports parameter edits', async () => {
		const baseOptions = (scale: number) => {
			const { controls, weights } = quarterNet(scale)
			return {
				controls,
				degreeU: 2,
				degreeV: 1,
				knotsU: KNOTS,
				knotsV: [0, 0, 1, 1],
				weights,
				segments: { u: 8, v: 4 },
			}
		}
		const base = await nurbsSurface(baseOptions(1)).compute()
		const scaled = await nurbsSurface(baseOptions(5)).compute()
		for (let i = 0; i < base.mesh.vectors.length; i++) {
			const a = base.mesh.vectors[i]
			const b = scaled.mesh.vectors[i]
			expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeLessThan(1e-9)
		}
		const editedControls = quarterNet().controls.map((row) =>
			row.map((point) => v3(point.x, point.y, point.z + 2))
		)
		const edited = await nurbsSurface({
			...baseOptions(1),
			controls: editedControls,
		}).compute()
		let maxZ = Number.NEGATIVE_INFINITY
		for (const vertex of edited.mesh.vectors) maxZ = Math.max(maxZ, vertex.z)
		expect(maxZ).toBeCloseTo(10, 9)
	})

	it('rejects invalid knot order and mismatched weight dimensions through the public facade', async () => {
		const { controls, weights } = quarterNet()
		const valid = {
			controls,
			degreeU: 2,
			degreeV: 1,
			knotsU: KNOTS,
			knotsV: [0, 0, 1, 1],
			weights,
			segments: { u: 4, v: 2 },
		}
		await expect(
			nurbsSurface({ ...valid, knotsU: [0, 0, 0, 1, 0.5, 1] }).compute()
		).rejects.toThrow(/knot index 4/)
		await expect(
			nurbsSurface({ ...valid, weights: weights.slice(0, 2) }).compute()
		).rejects.toThrow(/axis u.*weight index u=2/)
		await expect(
			nurbsSurface({
				...valid,
				weights: weights.map((row, i) => (i === 1 ? row.slice(0, 1) : row)),
			}).compute()
		).rejects.toThrow(/axis v.*weight index u=1, v=1/)
		expect(() =>
			nurbsCurveBase([v2(1, 0), v2(1, 1), v2(0, 1)], {
				degree: 2,
				knots: KNOTS,
				weights: [1, 1],
				segments: 4,
			})
		).toThrow(/weight index 2/)
	})
})
