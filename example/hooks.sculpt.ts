import { type Decimal, Mesh, type Vector3, v3 } from 'tsculpt'

// These fittings are constructed as one continuous surface, with rounded
// arm outlines and raised tips. Z is vertical and +X is the rod's lean direction.
export function centerHooks({
	'Hook reach': reach = 65 as Decimal<45, 90>,
	'Socket depth': depth = 25 as Decimal<20, 30>,
} = {}) {
	return hookFitting(3, reach, 0, depth)
}

// Closed collar. Slide it over a rod end before assembly. No taper or clamp.
export function sideHooks({
	'Hook reach': reach = 65 as Decimal<45, 90>,
	'Rod angle from vertical': degrees = 12.32842132 as Decimal<0, 20>,
} = {}) {
	return hookFitting(2, reach, (degrees * Math.PI) / 180)
}

function hookFitting(count: number, reach: number, tilt: number, depth?: number) {
	const n = 720
	// Place the two side arms symmetrically around the outward rod lean (+X).
	const firstArmAngle = count === 2 ? -Math.PI / 3 : 0
	const base = 17
	const bottom = -16
	const top = depth === undefined ? 16 : depth - 9
	const faces: [Vector3, Vector3, Vector3][] = []
	const radial = (r: number, a: number, z: number) => v3(r * Math.cos(a), r * Math.sin(a), z)
	const mouth = (z: number) =>
		Array.from({ length: n }, (_, i) => {
			const a = (i * 2 * Math.PI) / n
			return v3(z * Math.tan(tilt) + (9 * Math.cos(a)) / Math.cos(tilt), 9 * Math.sin(a), z)
		})
	const lower = mouth(bottom)
	const outerLower: Vector3[] = []
	const outerUpper: Vector3[] = []
	for (let i = 0; i < n; i++) {
		const a = (i * 2 * Math.PI) / n
		let radius = base
		for (let hook = 0; hook < count; hook++) {
			const local = a - firstArmAngle - (hook * 2 * Math.PI) / 3
			const c = Math.cos(local)
			const s = Math.sin(local)
			if (c <= 0) continue
			const end = reach - 6
			const discriminant = 36 - end * end * s * s
			if (discriminant >= 0) radius = Math.max(radius, end * c + Math.sqrt(discriminant))
			if (Math.abs(s) > 1e-10) {
				const r = 6 / Math.abs(s)
				if (r * c >= 0 && r * c <= end) radius = Math.max(radius, r)
			}
		}
		// Ramp the lower shoulder into each arm, leaving a substantial root.
		const lift = Math.min(1, Math.max(0, (radius - base) / 10))
		const raised = 10 * Math.min(1, Math.max(0, (radius - (reach - 13)) / 7))
		outerLower.push(radial(radius, a, bottom + 22 * lift))
		outerUpper.push(radial(radius, a, top + raised))
	}
	const upper =
		depth === undefined
			? mouth(top)
			: Array.from({ length: n }, (_, i) => radial(8.5, (i * 2 * Math.PI) / n, top - 7))
	const neck =
		depth === undefined
			? upper
			: Array.from({ length: n }, (_, i) => radial(12, (i * 2 * Math.PI) / n, top))
	const profile = [lower, outerLower, outerUpper, neck]
	if (depth !== undefined) profile.push(upper)
	for (let k = 1; k < profile.length; k++)
		for (let i = 0; i < n; i++) {
			const j = (i + 1) % n
			const a = profile[k - 1]
			const b = profile[k]
			faces.push([a[i], a[j], b[i]], [a[j], b[j], b[i]])
		}
	if (depth === undefined) {
		for (let i = 0; i < n; i++) {
			const j = (i + 1) % n
			faces.push([upper[i], upper[j], lower[i]], [upper[j], lower[j], lower[i]])
		}
	} else {
		// The socket opens below and ends at a flat blind stop.
		// Replace the top's inner cone with a flat closed cap, then add bore walls.
		const cap = v3(0, 0, top)
		faces.splice(faces.length - 2 * n, 2 * n)
		for (let i = 0; i < n; i++) {
			const j = (i + 1) % n
			faces.push([cap, neck[i], neck[j]])
			faces.push([upper[i], lower[j], lower[i]], [upper[i], upper[j], lower[j]])
			faces.push([v3(0, 0, top - 7), upper[j], upper[i]])
		}
	}
	return new Mesh(faces)
}
