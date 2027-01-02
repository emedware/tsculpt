/** A concave outline with an extra boundary segment and two separate cutouts. */
import { type Decimal, frameBase, planarFace, v3 } from 'tsculpt'

export default function panel({
	/** Tilt (degrees) */ tilt = 25 as Decimal<0, 60>,
	/** Opening width */ width = 4 as Decimal<2, 6>,
} = {}) {
	const angle = (tilt * Math.PI) / 180
	const placement = frameBase({
		z: v3(0, -Math.sin(angle), Math.cos(angle)),
		xHint: v3(1, 0, 0),
	})
	const point = (x: number, y: number) => placement.point(v3(x, y, 0))
	return planarFace({
		outer: [
			point(0, 0),
			point(10, 0),
			point(30, 0),
			point(30, 10),
			point(20, 10),
			point(20, 20),
			point(0, 20),
		],
		holes: [
			[point(3, 3), point(3 + width, 3), point(3 + width, 7), point(3, 7)],
			[point(12, 12), point(12, 16), point(17, 16), point(17, 12)],
		],
	})
}
