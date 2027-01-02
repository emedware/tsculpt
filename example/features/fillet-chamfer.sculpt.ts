/**
 * Compare a flat chamfer with a rounded fillet and inspect how the available space
 * limits each cut.
 */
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

/** Compare the original, flat bevel and circular rounding from left to right. */
export default function compare({
	/** Edge size */ size = 2 as Decimal<0, 4>,
	/** Arc segments */ segments = 5 as Integer<2, 10>,
} = {}) {
	const cube = box({ radius: 5 })
	return union(
		cube.translate(v3(-13, 0, 0)),
		cube.chamfer(size),
		cube.fillet(size, segments).translate(v3(13, 0, 0))
	)
}

/** A 4 mm width leaves only 2 mm on each side for the bevel. */
export function narrow({ Bevel: bevel = 5 as Decimal<0, 5> } = {}) {
	return box({ radius: v3(2, 5, 5) }).chamfer(bevel)
}

/**
 * Only the upper rim is rounded. A seed near (25, 0, 4) selects the first segments and
 * `connected` follows the rim.
 */
export function selected({
	/** Rim radius */ rimRadius = 3 as Decimal<0, 3>,
	/** Rim arc segments */ rimSegments = 4 as Integer<1, 8>,
} = {}) {
	return cylinder({ radius: 25, height: 8, segments: 96 }).fillet(rimRadius, {
		segments: rimSegments,
		at: [25, 0, 4],
		tolerance: 2,
		connected: true,
	})
}

/**
 * Rounding the inside corner adds material to the notch and leaves the other edges
 * sharp.
 */
export function recessed({
	/** Edge radius */ edgeRadius = 0.5 as Decimal<0, 1>,
	/** Recess arc segments */ recessSegments = 3 as Integer<1, 8>,
} = {}) {
	const outline = ContourBase.from([v2(0, 0), v2(30, 0), v2(30, 8), v2(8, 8), v2(8, 24), v2(0, 24)])
	return linearExtrude(outline, { height: 6 }).fillet(edgeRadius, {
		segments: recessSegments,
		// The subdivided vertical notch edge at (8, 8), all sub-segments.
		predicate: (e) => Math.abs(e.midpoint[0] - 8) < 1e-9 && Math.abs(e.midpoint[1] - 8) < 1e-9,
	})
}
