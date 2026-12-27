import { type Decimal, loftSolid, square, v3 } from 'tsculpt'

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

export default function capped({
	'Top width': size = 6 as Decimal<4, 12>,
	'Tilt (degrees)': tilt = 8 as Decimal<-10, 10>,
} = {}) {
	return transition(size, tilt, true)
}

export function openEnds({
	'Top width': size = 6 as Decimal<4, 12>,
	'Tilt (degrees)': tilt = 8 as Decimal<-10, 10>,
} = {}) {
	return transition(size, tilt, false)
}
