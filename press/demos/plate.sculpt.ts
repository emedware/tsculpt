import {
	ContourBase,
	type Decimal,
	circle,
	contour,
	cylinder,
	linearExtrude,
	union,
	v2,
	v3,
} from 'tsculpt'

// A mounting plate with four through holes and a central axle.
// The holes are
// cut in the 2D profile before extrusion; the axle is unioned
// afterwards.
export default function plate({
	// @group Plate
	'Plate width': width = 60 as Decimal<30, 90>,
	'Plate depth': depth = 40 as Decimal<20, 70>,
	'Plate thickness': thickness = 6 as Decimal<2, 12>,
	// @group Holes
	'Hole diameter': hole = 8 as Decimal<3, 16>,
	'Hole inset': inset = 10 as Decimal<6, 20>,
	// @group Axle
	'Axle radius': axleRadius = 6 as Decimal<2, 12>,
	'Axle height': axleHeight = 24 as Decimal<8, 40>,
} = {}) {
	const w = width / 2
	const d = depth / 2
	const outline = ContourBase.from([
		v2(-w, -d),
		v2(w, -d),
		v2(w, d),
		v2(-w, d),
	])
	const cutter = circle({ radius: hole / 2, segments: 20 })
	const x = w - inset
	const y = d - inset
	const holeAt = (hx: number, hy: number) =>
		cutter.translate(v2(hx, hy))
	const holes = [
		holeAt(-x, -y),
		holeAt(x, -y),
		holeAt(-x, y),
		holeAt(x, y),
	]
	const profile = contour`
		${outline} - ${holes[0]} - ${holes[1]}
		- ${holes[2]} - ${holes[3]}
	`
	const body = linearExtrude(profile, {
		height: thickness,
		center: true,
	})
	const axle = cylinder({
		radius: axleRadius,
		height: axleHeight,
		segments: 28,
	}).translate(v3(0, 0, axleHeight / 2))
	return union(body, axle)
}
