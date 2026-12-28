import {
	type Decimal,
	circle,
	loftSolid,
	square,
	v3,
} from 'tsculpt'

// A square flows into a tilted circle: the four corners are
// anchored to
// circle vertices, so the twist control rotates the seam
// without crossing.
// Adapted from the squareToCircle export in
// example/features/loft.sculpt.ts.
export default function squareToCircle({
	'Circle diameter': diameter = 8 as Decimal<4, 12>,
	'Tilt (degrees)': tilt = 12 as Decimal<-15, 15>,
	'Seam twist (degrees)': twist = 0 as Decimal<0, 45>,
} = {}) {
	// 32 segments puts a vertex at each square corner's diagonal
	// (225°, 315°,
	// 45°, 135°); twist shifts all four anchors.
	const segments = 32
	const step = segments / 4
	const base = (5 * segments) / 8
	const offset = Math.round((twist / 360) * segments)
	const anchors = [0, 1, 2, 3].map((corner) => ({
		a: corner,
		b: (base + offset + corner * step) % segments,
	}))
	const angle = (tilt * Math.PI) / 180
	return loftSolid(
		[
			{
				contour: square({ size: 10 }),
				origin: v3(0, 0, 0),
				xAxis: v3(1, 0, 0),
				yAxis: v3(0, 1, 0),
			},
			{
				contour: circle({ radius: diameter / 2, segments }),
				origin: v3(0, 0, 6),
				xAxis: v3(1, 0, 0),
				yAxis: v3(0, Math.cos(angle), Math.sin(angle)),
			},
		],
		{ anchors }
	)
}
