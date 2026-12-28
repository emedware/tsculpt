import {
	ContourBase,
	type Decimal,
	type Integer,
	box,
	cylinder,
	linearExtrude,
	union,
	v2,
	v3,
} from 'tsculpt'

// Left to right: original, flat bevel, circular rounding.
export default function compare({
	'Edge size': size = 2 as Decimal<0, 4>,
	'Arc segments': segments = 5 as Integer<2, 10>,
} = {}) {
	const cube = box({ radius: 5 })
	return union(
		cube.translate(v3(-13, 0, 0)),
		cube.chamfer(size),
		cube.fillet(size, segments).translate(v3(13, 0, 0))
	)
}

// A 4 mm width leaves only 2 mm on each side for the bevel.
export function narrow({ Bevel: bevel = 5 as Decimal<0, 5> } = {}) {
	return box({ radius: v3(2, 5, 5) }).chamfer(bevel)
}

// Selected edges only: round the upper rim loop of a fine cylinder and
// leave the lower rim sharp. The position seed near (25, 0, 4) finds rim
// segments there and `connected` expands along the rim loop.
export function selected({
	'Rim radius': radius = 3 as Decimal<0, 3>,
	'Rim arc segments': segments = 4 as Integer<1, 8>,
} = {}) {
	return cylinder({ radius: 25, height: 8, segments: 96 }).fillet(radius, {
		segments,
		at: [25, 0, 4],
		tolerance: 2,
		connected: true,
	})
}

// Recessed (concave) edge: fillet only the L-bracket's notch edge, which
// adds material into the recess and leaves every other edge sharp.
export function recessed({
	'Edge radius': radius = 0.5 as Decimal<0, 1>,
	'Recess arc segments': segments = 3 as Integer<1, 8>,
} = {}) {
	const outline = ContourBase.from([v2(0, 0), v2(30, 0), v2(30, 8), v2(8, 8), v2(8, 24), v2(0, 24)])
	return linearExtrude(outline, { height: 6 }).fillet(radius, {
		segments,
		// The subdivided vertical notch edge at (8, 8), all sub-segments.
		predicate: (e) => Math.abs(e.midpoint[0] - 8) < 1e-9 && Math.abs(e.midpoint[1] - 8) < 1e-9,
	})
}
