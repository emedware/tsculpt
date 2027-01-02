import { Triangle, Vector3 } from 'three'
import { afterEach, describe, expect, it } from 'vitest'
import { isComputed } from './computed/base'
import { analyzeGeometry } from './geometry-utils'
import { generation, setGenerationForTests } from './globals'
import { type NurbsSurfaceOptions, nurbsCurveBase, nurbsSurfaceBase } from './nurbs'
import { nurbsCurve, nurbsSurface } from './public'
import type { ContourBase } from './types'
import { v2, v3 } from './types/builders'

const QUARTER_CIRCLE_CONTROLS = [v2(1, 0), v2(1, 1), v2(0, 1)]
const QUARTER_CIRCLE_WEIGHTS = [1, Math.sqrt(0.5), 1]
const QUARTER_CIRCLE_KNOTS = [0, 0, 0, 1, 1, 1]

function polygonOf(contour: ContourBase): readonly { x: number; y: number }[] {
	return (contour as any)[0].polygon.array as readonly { x: number; y: number }[]
}

function sweptQuarterCircle(
	weights: readonly number[] = QUARTER_CIRCLE_WEIGHTS
): NurbsSurfaceOptions {
	// u runs the rational quadratic quarter circle; v sweeps it across three
	// control rows with one interior knot span so neighboring v spans share a
	// boundary row.
	const zLevels = [0, 5, 10]
	const controls = QUARTER_CIRCLE_CONTROLS.map((point) =>
		zLevels.map((z) => v3(point.x, point.y, z))
	)
	const weightMatrix = QUARTER_CIRCLE_CONTROLS.map((_, u) => zLevels.map(() => weights[u]))
	return {
		controls,
		degreeU: 2,
		degreeV: 1,
		knotsU: QUARTER_CIRCLE_KNOTS,
		knotsV: [0, 0, 0.5, 1, 1],
		weights: weightMatrix,
		segments: { u: 16, v: 8 },
	}
}

describe('nurbs curves', () => {
	it('samples a rational quadratic quarter circle at unit radius', () => {
		const contour = nurbsCurveBase(QUARTER_CIRCLE_CONTROLS, {
			degree: 2,
			knots: QUARTER_CIRCLE_KNOTS,
			weights: QUARTER_CIRCLE_WEIGHTS,
			segments: 24,
		})
		const points = polygonOf(contour)
		expect(points).toHaveLength(25)
		for (const point of points) {
			expect(Math.hypot(point.x, point.y)).toBeCloseTo(1, 10)
		}
		expect(points[0].x).toBeCloseTo(1, 10)
		expect(points[0].y).toBeCloseTo(0, 10)
		expect(points[points.length - 1].x).toBeCloseTo(0, 10)
		expect(points[points.length - 1].y).toBeCloseTo(1, 10)
	})

	it('shares knot-span boundary samples and refines automatically by generation controls', () => {
		const inner = nurbsCurveBase([v2(0, 0), v2(0.5, 1), v2(1, 0)], {
			degree: 1,
			knots: [0, 0, 0.5, 1, 1],
			segments: 4,
		})
		// Two knot spans with two intervals each share the middle station:
		// 4 intervals produce 5 vertices, not 6.
		expect(polygonOf(inner)).toHaveLength(5)
		const combined = nurbsCurveBase([v2(0, 0), v2(1, 1), v2(2, 1), v2(3, 0), v2(4, 0)], {
			knots: [0, 0, 0, 0, 0.5, 1, 1, 1, 1],
		})
		const originalGrain = generation.grain
		try {
			setGenerationForTests({ grain: 1 })
			const coarse = polygonOf(
				nurbsCurveBase([v2(0, 0), v2(1, 1), v2(2, 1), v2(3, 0), v2(4, 0)], {
					knots: [0, 0, 0, 0, 0.5, 1, 1, 1, 1],
				})
			).length
			setGenerationForTests({ grain: 0.1 })
			const fine = polygonOf(
				nurbsCurveBase([v2(0, 0), v2(1, 1), v2(2, 1), v2(3, 0), v2(4, 0)], {
					knots: [0, 0, 0, 0, 0.5, 1, 1, 1, 1],
				})
			).length
			expect(fine).toBeGreaterThan(coarse)
		} finally {
			setGenerationForTests({ grain: originalGrain })
		}
		const points = polygonOf(combined)
		expect(Math.hypot(points[0].x, points[0].y)).toBeCloseTo(0, 10)
	})

	it('keeps sample positions unchanged when all weights are scaled', () => {
		const base = polygonOf(
			nurbsCurveBase(QUARTER_CIRCLE_CONTROLS, {
				degree: 2,
				knots: QUARTER_CIRCLE_KNOTS,
				weights: QUARTER_CIRCLE_WEIGHTS,
				segments: 12,
			})
		)
		const scaled = polygonOf(
			nurbsCurveBase(QUARTER_CIRCLE_CONTROLS, {
				degree: 2,
				knots: QUARTER_CIRCLE_KNOTS,
				weights: QUARTER_CIRCLE_WEIGHTS.map((weight) => weight * 5),
				segments: 12,
			})
		)
		expect(scaled).toHaveLength(base.length)
		for (let i = 0; i < base.length; i++) {
			expect(scaled[i].x).toBeCloseTo(base[i].x, 10)
			expect(scaled[i].y).toBeCloseTo(base[i].y, 10)
		}
	})

	it('rejects invalid degrees, knots, weights and segments', () => {
		expect(() => nurbsCurveBase([v2(0, 0)])).toThrow(/at least 2/)
		expect(() =>
			nurbsCurveBase(QUARTER_CIRCLE_CONTROLS, { degree: 3, knots: [0, 0, 0, 0, 1, 1, 1] })
		).toThrow(/axis|degree/)
		expect(() =>
			nurbsCurveBase(QUARTER_CIRCLE_CONTROLS, {
				degree: 2,
				knots: [0, 0, 0, 1, 0.5, 1],
			})
		).toThrow(/knot index 4/)
		expect(() =>
			nurbsCurveBase(QUARTER_CIRCLE_CONTROLS, {
				degree: 2,
				knots: QUARTER_CIRCLE_KNOTS,
				weights: [1, 1],
			})
		).toThrow(/weight index 2/)
		expect(() =>
			nurbsCurveBase(QUARTER_CIRCLE_CONTROLS, {
				degree: 2,
				knots: QUARTER_CIRCLE_KNOTS,
				weights: [1, 0, 1],
			})
		).toThrow(/weight index 1/)
		expect(() =>
			nurbsCurveBase(QUARTER_CIRCLE_CONTROLS, {
				degree: 2,
				knots: QUARTER_CIRCLE_KNOTS,
				segments: 0,
			})
		).toThrow(/positive integer/)
	})
})

describe('nurbs surfaces', () => {
	it('sweeps a rational quadratic quarter circle across a control net', async () => {
		const options = sweptQuarterCircle()
		const result = await nurbsSurface(options).compute()
		const { mesh, report } = result
		expect(report.ok).toBe(true)
		expect(report.degrees).toEqual({ u: 2, v: 1 })
		expect(report.controls).toEqual({ u: 3, v: 3 })
		expect(report.spans).toEqual({ u: 1, v: 2 })
		expect(report.segments).toEqual({ u: 16, v: 8 })
		expect(report.vertices).toBe(17 * 9)
		expect(report.triangles).toBe(16 * 8 * 2)
		expect(mesh.vectors).toHaveLength(17 * 9)
		expect(mesh.faces).toHaveLength(16 * 8 * 2)
		for (const vertex of mesh.vectors) {
			expect(Math.hypot(vertex.x, vertex.y)).toBeCloseTo(1, 9)
			expect(vertex.z).toBeGreaterThanOrEqual(-1e-9)
			expect(vertex.z).toBeLessThanOrEqual(10 + 1e-9)
		}
		// The shared interior v knot (0.5 -> z = 5 for the straight z sweep) is
		// one row of 17 samples, so neighboring spans have identical boundary
		// samples and no duplicated seam vertices.
		const sharedRow = mesh.vectors.filter((vertex) => Math.abs(vertex.z - 5) < 1e-9)
		expect(sharedRow).toHaveLength(17)
		const stats = analyzeGeometry(mesh)
		expect(stats.nonManifoldEdges).toBe(0)
		expect(stats.isConsistentOrientation).toBe(true)
		expect(stats.boundaryEdges).toBe(2 * (16 + 8))
		const eager = nurbsSurfaceBase(options)
		expect(eager.mesh.vectors).toHaveLength(mesh.vectors.length)
		expect(eager.mesh.faces).toHaveLength(mesh.faces.length)
		for (let i = 0; i < mesh.vectors.length; i++) {
			expect(mesh.vectors[i].x).toBeCloseTo(eager.mesh.vectors[i].x, 12)
			expect(mesh.vectors[i].y).toBeCloseTo(eager.mesh.vectors[i].y, 12)
			expect(mesh.vectors[i].z).toBeCloseTo(eager.mesh.vectors[i].z, 12)
		}
	})

	it('keeps sample positions unchanged when all patch weights are multiplied by five', () => {
		const base = nurbsSurfaceBase(sweptQuarterCircle())
		const scaledOptions = sweptQuarterCircle(QUARTER_CIRCLE_WEIGHTS.map((w) => w * 5))
		const scaled = nurbsSurfaceBase(scaledOptions)
		expect(scaled.mesh.vectors).toHaveLength(base.mesh.vectors.length)
		for (let i = 0; i < base.mesh.vectors.length; i++) {
			const a = base.mesh.vectors[i]
			const b = scaled.mesh.vectors[i]
			expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeLessThan(1e-9)
		}
	})

	it('shares knot-span boundary samples along the swept arc and handles rational poles', () => {
		const controls = QUARTER_CIRCLE_CONTROLS.map((point) => [
			v3(point.x, point.y, 0),
			v3(point.x, point.y, 1),
		])
		const result = nurbsSurfaceBase({
			controls,
			degreeU: 2,
			degreeV: 1,
			knotsU: QUARTER_CIRCLE_KNOTS,
			knotsV: [0, 0, 1, 1],
			weights: QUARTER_CIRCLE_WEIGHTS.map((weight) => [weight, weight]),
			segments: { u: 8, v: 2 },
		})
		expect(result.mesh.vectors).toHaveLength(9 * 3)
		for (const vertex of result.mesh.vectors) {
			expect(Math.hypot(vertex.x, vertex.y)).toBeCloseTo(1, 9)
		}
	})

	it('rejects decreasing knot order and mismatched weight dimensions with the offending axis or index', () => {
		const base = sweptQuarterCircle()
		expect(() =>
			nurbsSurfaceBase({
				...base,
				knotsU: [0, 0, 0, 1, 0.5, 1],
			})
		).toThrow(/axis u.*knot index 4|knot index 4.*axis u/)
		expect(() =>
			nurbsSurfaceBase({
				...base,
				knotsV: [0, 0, 1, 0.5, 1],
			})
		).toThrow(/axis v.*knot index 3|knot index 3.*axis v/)
		const weights = base.weights as number[][]
		expect(() =>
			nurbsSurfaceBase({
				...base,
				weights: weights.slice(0, 2),
			})
		).toThrow(/weights dimension differs along axis u.*weight index u=2/)
		expect(() =>
			nurbsSurfaceBase({
				...base,
				weights: weights.map((row, i) => (i === 1 ? row.slice(0, 2) : row)),
			})
		).toThrow(/weights dimension differs along axis v.*weight index u=1, v=2/)
		expect(() =>
			nurbsSurfaceBase({
				...base,
				weights: weights.map((row, i) => (i === 0 ? row.map((w, j) => (j === 2 ? -1 : w)) : row)),
			})
		).toThrow(/weight index u=0, v=2/)
		expect(() =>
			nurbsSurfaceBase({
				...base,
				controls: base.controls.map((row) => row.map((p) => p)),
				degreeU: 5,
				knotsU: undefined,
			})
		).toThrow(/axis u/)
		expect(() =>
			nurbsSurfaceBase({
				...base,
				segments: { u: 0, v: 2 },
			})
		).toThrow(/segments\.u/)
		expect(() =>
			nurbsSurfaceBase({
				...base,
				controls: base.controls.map((row, i) =>
					i === 0 ? row.map((point, j) => (j === 1 ? v3(Number.NaN, 0, 0) : point)) : row
				),
			})
		).toThrow(/control point\[0\]\[1\].*finite/)
	})

	it('supports computed facade values and weight edits', async () => {
		const computed = nurbsSurface({
			...sweptQuarterCircle(),
			weights: sweptQuarterCircle().weights,
		})
		expect(isComputed(computed)).toBe(true)
		const result = await computed.compute()
		expect(result.report.ok).toBe(true)
		const curveComputed = nurbsCurve(QUARTER_CIRCLE_CONTROLS, {
			degree: 2,
			knots: QUARTER_CIRCLE_KNOTS,
			weights: QUARTER_CIRCLE_WEIGHTS,
			segments: 4,
		})
		expect(isComputed(curveComputed)).toBe(true)
		const contour = await curveComputed.compute()
		expect(polygonOf(contour)).toHaveLength(5)
	})

	it('refines automatically to generation tolerances and respects maxEdgeLength', () => {
		const original = {
			grain: generation.grain,
			tolerance: generation.tolerance,
			angleTolerance: generation.angleTolerance,
			maxEdgeLength: generation.maxEdgeLength,
		}
		afterEach(() => {
			setGenerationForTests(original)
		})
		const options: NurbsSurfaceOptions = {
			controls: QUARTER_CIRCLE_CONTROLS.map((point) => [
				v3(point.x, point.y, 0),
				v3(point.x, point.y, 1),
			]),
			degreeU: 2,
			degreeV: 1,
			knotsU: QUARTER_CIRCLE_KNOTS,
			knotsV: [0, 0, 1, 1],
			weights: QUARTER_CIRCLE_CONTROLS.map((_, i) => [
				QUARTER_CIRCLE_WEIGHTS[i],
				QUARTER_CIRCLE_WEIGHTS[i],
			]),
		}
		setGenerationForTests({ grain: 10 })
		setGenerationForTests({ tolerance: 0 })
		setGenerationForTests({ angleTolerance: 0 })
		setGenerationForTests({ maxEdgeLength: 0 })
		const coarse = nurbsSurfaceBase(options)
		setGenerationForTests({ tolerance: 0.01 })
		setGenerationForTests({ angleTolerance: 0.2 })
		const refined = nurbsSurfaceBase(options)
		expect(refined.mesh.vectors.length).toBeGreaterThan(coarse.mesh.vectors.length)
		for (const vertex of refined.mesh.vectors) {
			expect(Math.hypot(vertex.x, vertex.y)).toBeCloseTo(1, 6)
		}
		setGenerationForTests({ tolerance: 0 })
		setGenerationForTests({ angleTolerance: 0 })
		setGenerationForTests({ maxEdgeLength: 0.2 })
		const capped = nurbsSurfaceBase(options)
		for (const face of capped.mesh.faces) {
			for (let k = 0; k < 3; k++) {
				const a = capped.mesh.vectors[face[k]]
				const b = capped.mesh.vectors[face[(k + 1) % 3]]
				expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeLessThanOrEqual(0.2 + 1e-9)
			}
		}
	})

	it('enforces maxEdgeLength across localized control-row features on the emitted mesh', () => {
		const original = {
			grain: generation.grain,
			tolerance: generation.tolerance,
			angleTolerance: generation.angleTolerance,
			maxEdgeLength: generation.maxEdgeLength,
			minEdgeLength: generation.minEdgeLength,
		}
		try {
			const vCount = 40
			const spikeRow = 17
			const controls = QUARTER_CIRCLE_CONTROLS.map((point) =>
				Array.from({ length: vCount }, (_, j) => {
					const scale = j === spikeRow ? 4 : 1
					return v3(point.x * scale, point.y * scale, j * 0.25)
				})
			)
			const weights = QUARTER_CIRCLE_CONTROLS.map((_, u) =>
				Array.from({ length: vCount }, () => QUARTER_CIRCLE_WEIGHTS[u])
			)
			setGenerationForTests({ grain: 20 })
			setGenerationForTests({ tolerance: 0 })
			setGenerationForTests({ angleTolerance: 0 })
			setGenerationForTests({ maxEdgeLength: 0.5 })
			setGenerationForTests({ minEdgeLength: 0 })
			const result = nurbsSurfaceBase({ controls, degreeU: 2, degreeV: 1, weights })
			expect(result.report.segments.u).toBeLessThan(1000)
			expect(result.report.segments.v).toBeLessThan(1000)
			for (const face of result.mesh.faces) {
				for (let k = 0; k < 3; k++) {
					const a = result.mesh.vectors[face[k]]
					const b = result.mesh.vectors[face[(k + 1) % 3]]
					expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeLessThanOrEqual(0.5 + 1e-9)
				}
			}
		} finally {
			setGenerationForTests(original)
		}
	})

	it('enforces maxEdgeLength on sheared cells including emitted triangle diagonals', () => {
		const original = {
			grain: generation.grain,
			tolerance: generation.tolerance,
			angleTolerance: generation.angleTolerance,
			maxEdgeLength: generation.maxEdgeLength,
			minEdgeLength: generation.minEdgeLength,
		}
		try {
			setGenerationForTests({ grain: 20 })
			setGenerationForTests({ tolerance: 0 })
			setGenerationForTests({ angleTolerance: 0 })
			setGenerationForTests({ maxEdgeLength: 0.2 })
			setGenerationForTests({ minEdgeLength: 0 })
			const result = nurbsSurfaceBase({
				controls: [
					[v3(0, 0, 0), v3(1, 1, 0)],
					[v3(1, 0, 0), v3(2, 1, 0)],
				],
				degreeU: 1,
				degreeV: 1,
			})
			for (const face of result.mesh.faces) {
				for (let k = 0; k < 3; k++) {
					const a = result.mesh.vectors[face[k]]
					const b = result.mesh.vectors[face[(k + 1) % 3]]
					expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeLessThanOrEqual(0.2 + 1e-9)
				}
			}
		} finally {
			setGenerationForTests(original)
		}
	})

	it('bounds diagonals near a fixed chord limit without chasing an impossible equality', () => {
		const original = { ...generation }
		try {
			setGenerationForTests({
				grain: 0.5,
				tolerance: 0,
				angleTolerance: 0,
				minEdgeLength: 0,
			})
			const controls = [
				[v3(0, 0, 0), v3(0, 1, 0)],
				[v3(1, 0, 0), v3(1, 1, 0)],
			]
			for (const fixed of ['u', 'v'] as const) {
				const free = fixed === 'u' ? 'v' : 'u'
				const options = fixed === 'u' ? { segmentsU: 1 } : { segmentsV: 1 }
				setGenerationForTests({ maxEdgeLength: 1.00001 })
				const { mesh, report } = nurbsSurfaceBase({ controls, ...options })
				expect(report.segments[fixed]).toBe(1)
				let longest = 0
				for (const face of mesh.faces) {
					for (let k = 0; k < 3; k++) {
						const a = mesh.vectors[face[k]]
						const b = mesh.vectors[face[(k + 1) % 3]]
						longest = Math.max(longest, Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z))
					}
				}
				expect(longest).toBeLessThanOrEqual(generation.maxEdgeLength)
				expect(report.segments[free]).toBeLessThan(448)

				setGenerationForTests({ maxEdgeLength: 1 })
				const limited = nurbsSurfaceBase({ controls, ...options })
				expect(limited.report.segments[fixed]).toBe(1)
				expect(limited.report.segments[free]).toBe(2)
			}
		} finally {
			setGenerationForTests(original)
		}
	})

	it('treats knot-span boundaries as C0 creases without exploding under angleTolerance', () => {
		const original = {
			grain: generation.grain,
			tolerance: generation.tolerance,
			angleTolerance: generation.angleTolerance,
			maxEdgeLength: generation.maxEdgeLength,
			minEdgeLength: generation.minEdgeLength,
		}
		try {
			setGenerationForTests({ grain: 20 })
			setGenerationForTests({ tolerance: 0 })
			setGenerationForTests({ angleTolerance: 0.1 })
			setGenerationForTests({ maxEdgeLength: 0 })
			setGenerationForTests({ minEdgeLength: 0 })
			const curve = nurbsCurveBase([v2(0, 0), v2(0.5, 0.5), v2(1, 0)], {
				degree: 1,
				knots: [0, 0, 0.5, 1, 1],
			})
			expect(polygonOf(curve).length).toBeLessThan(100)
			const surface = nurbsSurfaceBase({
				controls: [
					[v3(0, 0, 0), v3(0, 1, 0)],
					[v3(0.5, 0, 0.5), v3(0.5, 1, 0.5)],
					[v3(1, 0, 0), v3(1, 1, 0)],
				],
				degreeU: 1,
				degreeV: 1,
				knotsU: [0, 0, 0.5, 1, 1],
			})
			expect(surface.report.segments.u).toBeLessThan(100)
			expect(surface.report.segments.v).toBeLessThan(100)
			expect(surface.mesh.vectors.length).toBeLessThan(10000)
		} finally {
			setGenerationForTests(original)
		}
	})

	it('seeds two intervals per span when only angleTolerance is active', () => {
		const original = {
			grain: generation.grain,
			tolerance: generation.tolerance,
			angleTolerance: generation.angleTolerance,
			maxEdgeLength: generation.maxEdgeLength,
			minEdgeLength: generation.minEdgeLength,
		}
		try {
			setGenerationForTests({ grain: 20 })
			setGenerationForTests({ tolerance: 0 })
			setGenerationForTests({ angleTolerance: 0.05 })
			setGenerationForTests({ maxEdgeLength: 0 })
			setGenerationForTests({ minEdgeLength: 0 })
			const curve = nurbsCurveBase([v2(0, 0), v2(0.5, 1), v2(1, 0)], { degree: 2 })
			expect(polygonOf(curve).length).toBeGreaterThan(3)
			const surface = nurbsSurfaceBase({
				controls: [
					[v3(0, 0, 0), v3(0, 1, 0)],
					[v3(0.5, 1, 0), v3(0.5, 1, 1)],
					[v3(1, 0, 0), v3(1, 1, 0)],
				],
				degreeU: 2,
				degreeV: 1,
			})
			expect(surface.report.segments.u).toBeGreaterThan(1)
			expect(surface.report.segments.v).toBeGreaterThan(1)
		} finally {
			setGenerationForTests(original)
		}
	})

	it('bounds all adjacent facet angles on a twisted span with straight grid lines', () => {
		const original = { ...generation }
		try {
			setGenerationForTests({
				grain: 20,
				tolerance: 0,
				angleTolerance: 0.05,
				maxEdgeLength: 0,
				minEdgeLength: 0,
			})
			const { mesh } = nurbsSurfaceBase({
				controls: [
					[v3(0, 0, 0), v3(0, 1, 0)],
					[v3(1, 0, 0), v3(1, 1, 1)],
				],
			})
			const points = mesh.vectors.map((p) => new Vector3(p.x, p.y, p.z))
			const normals = new Map<string, Vector3>()
			let worst = 0
			for (const face of mesh.faces) {
				const [a, b, c] = face.map((i) => points[i])
				const normal = new Triangle(a, b, c).getNormal(new Vector3())
				for (let k = 0; k < 3; k++) {
					const from = face[k]
					const to = face[(k + 1) % 3]
					const other = normals.get(`${to}:${from}`)
					if (other) worst = Math.max(worst, normal.angleTo(other))
					normals.set(`${from}:${to}`, normal)
				}
			}
			expect(worst).toBeGreaterThan(0)
			expect(worst).toBeLessThanOrEqual(0.05)
		} finally {
			setGenerationForTests(original)
		}
	})

	it('caps both distance and angle refinement at minEdgeLength without overriding explicit counts', () => {
		const original = { ...generation }
		try {
			const options = {
				controls: QUARTER_CIRCLE_CONTROLS.map(({ x, y }) => [v3(x, y, 0), v3(x, y, 1)]),
				weights: QUARTER_CIRCLE_WEIGHTS.map((w) => [w, w]),
			}
			setGenerationForTests({
				grain: 20,
				tolerance: 0.01,
				angleTolerance: 0,
				maxEdgeLength: 0,
				minEdgeLength: 1,
			})
			expect(nurbsSurfaceBase(options).report.segments).toEqual({ u: 1, v: 1 })
			setGenerationForTests({ tolerance: 0 })
			setGenerationForTests({ angleTolerance: 0.05 })
			setGenerationForTests({ minEdgeLength: 0.6 })
			expect(nurbsSurfaceBase(options).report.segments).toEqual({ u: 2, v: 1 })
			expect(nurbsSurfaceBase({ ...options, segmentsU: 8 }).report.segments.u).toBe(8)
			setGenerationForTests({ maxEdgeLength: 0.5 })
			const { mesh } = nurbsSurfaceBase(options)
			for (const face of mesh.faces) {
				for (let k = 0; k < 3; k++) {
					const a = mesh.vectors[face[k]]
					const b = mesh.vectors[face[(k + 1) % 3]]
					expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeLessThanOrEqual(0.5)
				}
			}
		} finally {
			setGenerationForTests(original)
		}
	})

	it('checks cell-center tolerance against the emitted triangle diagonal on twisted patches', () => {
		const original = {
			grain: generation.grain,
			tolerance: generation.tolerance,
			angleTolerance: generation.angleTolerance,
			maxEdgeLength: generation.maxEdgeLength,
			minEdgeLength: generation.minEdgeLength,
		}
		try {
			setGenerationForTests({ grain: 20 })
			setGenerationForTests({ tolerance: 0.01 })
			setGenerationForTests({ angleTolerance: 0 })
			setGenerationForTests({ maxEdgeLength: 0 })
			setGenerationForTests({ minEdgeLength: 0 })
			const result = nurbsSurfaceBase({
				controls: [
					[v3(0, 0, 0), v3(0, 1, 0)],
					[v3(1, 0, 0), v3(1, 1, 1)],
				],
				degreeU: 1,
				degreeV: 1,
			})
			expect(result.report.segments.u).toBeGreaterThan(1)
			expect(result.report.segments.v).toBeGreaterThan(1)
			const nu = result.report.segments.u + 1
			const nv = result.report.segments.v + 1
			const vertex = (i: number, j: number) => result.mesh.vectors[j * nu + i]
			for (let j = 0; j < nv - 1; j++) {
				for (let i = 0; i < nu - 1; i++) {
					const a = vertex(i, j)
					const b = vertex(i + 1, j)
					const c = vertex(i + 1, j + 1)
					const d = vertex(i, j + 1)
					// For a twisted bilinear patch the exact center is the corner
					// average; the emitted diagonal midpoint is (a + c) / 2.
					const deviation = Math.hypot(
						(b.x + d.x - a.x - c.x) / 4,
						(b.y + d.y - a.y - c.y) / 4,
						(b.z + d.z - a.z - c.z) / 4
					)
					expect(deviation).toBeLessThanOrEqual(0.01 + 1e-9)
				}
			}
		} finally {
			setGenerationForTests(original)
		}
	})

	it('does not explode a free axis when the other axis is explicit under angleTolerance', () => {
		const original = { ...generation }
		try {
			setGenerationForTests({
				grain: 20,
				tolerance: 0,
				angleTolerance: 0.05,
				maxEdgeLength: 0,
				minEdgeLength: 0,
			})
			const controls = [
				[v3(0, 0, 0), v3(0, 1, 0)],
				[v3(1, 0, 0), v3(1, 1, 1)],
			]
			const explicitU = nurbsSurfaceBase({ controls, segmentsU: 1 })
			expect(explicitU.report.segments).toEqual({ u: 1, v: 2 })
			expect(explicitU.mesh.vectors).toHaveLength(6)
			const explicitV = nurbsSurfaceBase({ controls, segmentsV: 1 })
			expect(explicitV.report.segments).toEqual({ u: 2, v: 1 })
			expect(explicitV.mesh.vectors).toHaveLength(6)
		} finally {
			setGenerationForTests(original)
		}
	})

	it('caps minEdgeLength against every emitted triangle edge including diagonals', () => {
		const original = { ...generation }
		try {
			setGenerationForTests({
				grain: 20,
				tolerance: 0.002,
				angleTolerance: 0,
				maxEdgeLength: 0,
				minEdgeLength: 0.25,
			})
			const result = nurbsSurfaceBase({
				controls: [
					[v3(0, 0, 0), v3(-0.8, 0, 0)],
					[v3(1, 1, 0), v3(0.2, 1, 0)],
					[v3(2, 0, 0), v3(1.2, 0, 0)],
				],
				degreeU: 2,
				degreeV: 1,
			})
			expect(result.report.segments.u).toBeLessThan(100)
			expect(result.report.segments.v).toBeLessThan(100)
			for (const face of result.mesh.faces) {
				for (let k = 0; k < 3; k++) {
					const a = result.mesh.vectors[face[k]]
					const b = result.mesh.vectors[face[(k + 1) % 3]]
					expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeGreaterThanOrEqual(0.25 - 1e-9)
				}
			}
		} finally {
			setGenerationForTests(original)
		}
	})
})
