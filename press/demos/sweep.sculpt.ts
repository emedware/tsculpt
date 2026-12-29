import { type Decimal, guidedSweep, rect, v2, v3 } from 'tsculpt'

function sCurve(count = 24, amplitude = 1, length = 12) {
	return Array.from({ length: count + 1 }, (_, index) => {
		const t = index / count
		return v3(amplitude * Math.sin(2 * Math.PI * t), 0, length * t)
	})
}

// Guided sweep demo (add-guided-sweep). A tapered rectangular profile crosses
// the inflection of an S-shaped path while a guide rail keeps its designated
// side oriented and the twist control rolls the section around the tangent.
export default async function guidedSweepDemo({
	Taper: taper = 0.75 as Decimal<0.5, 1>,
	'Twist (degrees)': twistDegrees = 0 as Decimal<-45, 45>,
} = {}) {
	const path = sCurve()
	const guide = path.map((point) => v3(point[0] + 3, point[1], point[2]))
	return await guidedSweep({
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
}
