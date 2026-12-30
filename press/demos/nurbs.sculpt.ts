import { type Decimal, nurbsSurface, v2, v3 } from 'tsculpt'

const ARC_CONTROLS = [v2(1, 0), v2(1, 1), v2(0, 1)]
const ARC_KNOTS = [0, 0, 0, 1, 1, 1]
const SWEEP_KNOTS = [0, 0, 0, 0.5, 1, 1, 1]

// NURBS surface demo (add-nurbs-surfaces). A rational quadratic quarter
// circle with middle weight sqrt(0.5) is swept across a v control net with
// one interior knot span so neighboring spans share their boundary row.
export default async function nurbsSurfaceDemo({
	'Middle weight': weight = Math.SQRT1_2 as Decimal<0.5, 1>,
	Height: height = 10 as Decimal<4, 16>,
} = {}) {
	const weights = [1, weight, 1]
	const levels = [0, height * 0.4, height * 0.7, height]
	const controls = ARC_CONTROLS.map((point) => levels.map((z) => v3(point.x, point.y, z)))
	const { mesh } = await nurbsSurface({
		controls,
		degreeU: 2,
		degreeV: 2,
		knotsU: ARC_KNOTS,
		knotsV: SWEEP_KNOTS,
		weights: ARC_CONTROLS.map((_, u) => levels.map(() => weights[u])),
		segments: { u: 12, v: 8 },
	}).compute()
	return mesh
}
