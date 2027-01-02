/** Sample the curved edge before extruding the closed profile. */
import { ContourBase, type Decimal, type Integer, bezier, linearExtrude, v2 } from 'tsculpt'

export default async function bezierPlate({
	/** Curve rise */ rise = 8 as Decimal<2, 20>,
	/** Plate height */ height = 6 as Decimal<2, 12>,
	/** Segments */ segments = 12 as Integer<4, 24>,
} = {}) {
	const curve = await bezier([v2(0, 0), v2(15, rise), v2(25, rise), v2(40, 0)], {
		segments,
	}).compute()
	const points = [...curve[0].polygon, v2(40, -10), v2(0, -10)]
	// Extrude a counterclockwise outline for outward faces.
	return linearExtrude(ContourBase.from(points.reverse()), {
		height,
		center: true,
	})
}
