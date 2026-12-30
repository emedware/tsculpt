import { type Decimal, nurbsCurve, nurbsSurface, v2, v3 } from 'tsculpt'

const ARC_CONTROLS = [v2(1, 0), v2(1, 1), v2(0, 1)]
const ARC_KNOTS = [0, 0, 0, 1, 1, 1]
const SWEEP_KNOTS = [0, 0, 0, 0.5, 1, 1, 1]

function arcWeights(weight: number) {
	return [1, weight, 1]
}

function surfaceNet(height: number, weights: readonly number[]) {
	const levels = [0, height * 0.4, height * 0.7, height]
	const controls = ARC_CONTROLS.map((point) => levels.map((z) => v3(point.x, point.y, z)))
	const weightMatrix = ARC_CONTROLS.map((_, u) => levels.map(() => weights[u]))
	return { controls, weights: weightMatrix }
}

function radiusRange(points: readonly { x: number; y: number }[]) {
	let min = Number.POSITIVE_INFINITY
	let max = 0
	for (const point of points) {
		const radius = Math.hypot(point.x, point.y)
		if (radius < min) min = radius
		if (radius > max) max = radius
	}
	return { min, max }
}

// NURBS demo (add-nurbs-surfaces). A rational quadratic quarter circle is
// swept across a v control net with one interior knot span; the middle
// weight defaults to sqrt(0.5), giving unit-radius samples, and neighboring v
// spans share their boundary row.
export default async function nurbsSurfaceDemo({
	'Middle weight': weight = Math.SQRT1_2 as Decimal<0.5, 1>,
	Height: height = 10 as Decimal<4, 16>,
} = {}) {
	const weights = arcWeights(weight)
	const arc = await nurbsCurve(ARC_CONTROLS, {
		degree: 2,
		knots: ARC_KNOTS,
		weights,
		segments: 12,
	}).compute()
	const arcPoints = (arc as any)[0].polygon.array as readonly { x: number; y: number }[]
	const { controls, weights: weightMatrix } = surfaceNet(height, weights)
	const { mesh, report } = await nurbsSurface({
		controls,
		degreeU: 2,
		degreeV: 2,
		knotsU: ARC_KNOTS,
		knotsV: SWEEP_KNOTS,
		weights: weightMatrix,
		segments: { u: 12, v: 8 },
	}).compute()
	const surfaceRadii = radiusRange(mesh.vectors.map((vertex) => ({ x: vertex.x, y: vertex.y })))
	const arcRadii = radiusRange(arcPoints)
	console.warn(
		`nurbs: rational arc radius ${arcRadii.min.toFixed(6)}..${arcRadii.max.toFixed(6)}, ` +
			`surface radius ${surfaceRadii.min.toFixed(6)}..${surfaceRadii.max.toFixed(6)}, ` +
			`${report.spans.u} u span x ${report.spans.v} v spans share ${
				report.segments.u + 1
			} boundary samples`
	)
	return mesh
}

// The same rational arc swept as a short ribbon (degree 1 along v) so the
// arc weights can be compared on their own without changing u sampling.
export async function arc({
	'Middle weight': weight = Math.SQRT1_2 as Decimal<0.5, 1>,
	Height: height = 10 as Decimal<4, 16>,
} = {}) {
	const weights = arcWeights(weight)
	const controls = ARC_CONTROLS.map((point) => [
		v3(point.x, point.y, 0),
		v3(point.x, point.y, height / 2),
	])
	const { mesh } = await nurbsSurface({
		controls,
		degreeU: 2,
		degreeV: 1,
		knotsU: ARC_KNOTS,
		knotsV: [0, 0, 1, 1],
		weights: ARC_CONTROLS.map((_, u) => [weights[u], weights[u]]),
		segments: { u: 12, v: 1 },
	}).compute()
	return mesh
}
