/** Follow the orientation of the cross-section as it moves along an open or closed path. */
import { type Decimal, guidedSweep, rect, v2, v3 } from 'tsculpt'

function sCurve(count = 24, amplitude = 1, length = 12) {
	return Array.from({ length: count + 1 }, (_, index) => {
		const t = index / count
		return v3(amplitude * Math.sin(2 * Math.PI * t), 0, length * t)
	})
}

function circlePath(count = 32, radius = 8) {
	return Array.from({ length: count }, (_, index) => {
		const angle = (2 * Math.PI * index) / count
		return v3(radius * Math.cos(angle), radius * Math.sin(angle), 0)
	})
}

/**
 * The guide rail keeps the +X side of the tapered rectangle facing the rail through the
 * S-curve. Twist adds roll around the tangent.
 */
export default async function guidedSweepDemo({
	/** Taper */ taper = 0.75 as Decimal<0.5, 1>,
	/** Twist (degrees) */ twistDegrees = 0 as Decimal<-45, 45>,
} = {}) {
	const path = sCurve()
	const guide = path.map((point) => v3(point[0] + 3, point[1], point[2]))
	const mesh = await guidedSweep({
		path,
		profile: rect({ size: v2(4, 2), center: v2(1, 0) }),
		guide,
		anchor: [3, 0],
		segments: 16,
		profileStations: [
			{ at: 0, scale: [1, 1] },
			{ at: 1, scale: [taper, 1.2] },
		],
		twist: (twistDegrees * Math.PI) / 180,
	}).compute()
	console.warn(`sweep: open, ${mesh.vectors.length} vertices, ${mesh.faces.length} faces`)
	return mesh
}

/**
 * Closed circular rail carrying a full turn of twist. The seam ring is shared with
 * station 0, so the final frame matches the initial frame without a duplicated end
 * station.
 */
export async function loop({ Radius: radius = 8 as Decimal<7, 10> } = {}) {
	const mesh = await guidedSweep({
		path: circlePath(32, radius),
		profile: rect({ size: v2(2.4, 1.6) }),
		closed: true,
		segments: 24,
		twist: 2 * Math.PI,
	}).compute()
	console.warn(`sweep: closed loop, ${mesh.vectors.length} vertices, shared seam`)
	return mesh
}
