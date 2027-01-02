/**
 * Each loft joins matching points on successive cross-sections. Inspect the seams as the
 * sections change shape or tilt.
 */
import { type Decimal, circle, loftSolid, square, v2, v3 } from 'tsculpt'

function transition(size: number, tilt: number, caps: boolean) {
	const angle = (tilt * Math.PI) / 180
	const section = (width: number, z: number, slope = 0) => ({
		contour: square({ size: width }),
		origin: v3(0, 0, z),
		xAxis: v3(1, 0, 0),
		yAxis: v3(0, Math.cos(slope), Math.sin(slope)),
	})
	// Each corner joins the corresponding corner of the next square.
	return loftSolid([section(10, 0), section((10 + size) / 2, 2), section(size, 4, angle)], { caps })
}

/** The top and bottom faces close the transition between three square sections. */
export default function capped({
	/** Top width */ size = 6 as Decimal<4, 12>,
	/** Tilt (degrees) */ tilt = 8 as Decimal<-10, 10>,
} = {}) {
	return transition(size, tilt, true)
}

/** Both ends stay open so you can inspect how the corners connect. */
export function openEnds({
	/** Top width */ size = 6 as Decimal<4, 12>,
	/** Tilt (degrees) */ tilt = 8 as Decimal<-10, 10>,
} = {}) {
	return transition(size, tilt, false)
}

/**
 * The four corners of the square connect to fixed vertices on the tilted circle. Twist
 * rotates the seam without crossing the connecting edges.
 */
export function squareToCircle({
	/** Circle diameter */ circleDiameter = 8 as Decimal<4, 12>,
	/** Circle tilt (degrees) */ circleTilt = 12 as Decimal<-15, 15>,
	/** Seam twist (degrees) */ twist = 0 as Decimal<0, 45>,
} = {}) {
	// 32 segments puts a vertex at each square corner's diagonal (225°, 315°,
	// 45°, 135°); the twist shifts every anchor around the circle.
	const segments = 32
	const step = segments / 4
	const base = (5 * segments) / 8
	const offset = Math.round((twist / 360) * segments)
	const anchors = [0, 1, 2, 3].map((corner) => ({
		a: corner,
		b: (base + offset + corner * step) % segments,
	}))
	const angle = (circleTilt * Math.PI) / 180
	return loftSolid(
		[
			{
				contour: square({ size: 10 }),
				origin: v3(0, 0, 0),
				xAxis: v3(1, 0, 0),
				yAxis: v3(0, 1, 0),
			},
			{
				contour: circle({ radius: circleDiameter / 2, segments }),
				origin: v3(0, 0, 6),
				xAxis: v3(1, 0, 0),
				yAxis: v3(0, Math.cos(angle), Math.sin(angle)),
			},
		],
		{ anchors }
	)
}

/**
 * A wide square pad tapers to the neck width. Two bores keep their ids when the upper
 * sections list them in swapped order.
 */
export function reducer({
	/** Neck width */ neck = 14 as Decimal<12, 18>,
	/** Bore diameter */ boreDiameter = 4 as Decimal<2, 4>,
} = {}) {
	const large = boreDiameter / 2
	const small = large * 0.6
	const section = (width: number, z: number, swapped: boolean) => {
		const offset = width / 4
		const boreA = {
			contour: circle({ radius: large, center: v2(-offset, 0), segments: 16 }),
		}
		const boreB = {
			contour: circle({ radius: small, center: v2(offset, 0), segments: 16 }),
		}
		return {
			contour: square({ size: width }),
			origin: v3(0, 0, z),
			xAxis: v3(1, 0, 0),
			yAxis: v3(0, 1, 0),
			holes: swapped ? { 'bore-b': boreB, 'bore-a': boreA } : { 'bore-a': boreA, 'bore-b': boreB },
		}
	}
	const mid = (20 + neck) / 2
	return loftSolid([section(20, 0, false), section(mid, 3, true), section(neck, 6, true)])
}
