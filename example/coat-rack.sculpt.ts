import { type Decimal, Mesh, type Vector3, box, v3 } from 'tsculpt'

// All lengths in mm. Z is vertical. Radii below locate the centres of the blind ends.
export default function hangerHub({
	'Socket depth': depth = 25 as Decimal<20, 30>,
	'Foot angle from vertical': footDegrees = 32 as Decimal<25, 35>,
	'Show rods': showRods = false as boolean,
} = {}) {
	const length = 580
	const footRoot = 13
	const hangerRoot = 22
	const footTilt = (footDegrees * Math.PI) / 180
	// An equilateral triangle's side midpoints lie at half its circumradius.
	// Keep the full Ø18 hanger inside the footprint, even with zero insertion.
	const footReach = footRoot + length * Math.sin(footTilt)
	const hangerTilt = Math.asin((footReach / 2 - 9 - hangerRoot) / (length + depth))

	const step = Math.PI / 6
	const outerRadius = 44
	const crown = 13 // inradius of the triangular seat for the vertical rod
	const faces: [Vector3, Vector3, Vector3][] = []
	const polar = (r: number, a: number, z: number) => v3(r * Math.cos(a), r * Math.sin(a), z)

	// Each socket gets its own planar facet. Work in a local frame with outward
	// normal +Z, then tilt it and reflect the lower set through the XY plane.
	function socket(
		outline: Vector3[],
		azimuth: number,
		tilt: number,
		down: boolean,
		r: number,
		z: number
	) {
		const c = Math.cos(tilt)
		const s = Math.sin(tilt)
		const u = Math.cos(azimuth)
		const v = Math.sin(azimuth)
		function point(x: number, y: number, h: number) {
			const radial = r + x * c + h * s
			return v3(radial * u - y * v, radial * v + y * u, (down ? -1 : 1) * (z - x * s + h * c))
		}
		function triangle(a: Vector3, b: Vector3, d: Vector3) {
			faces.push(down ? [a, d, b] : [a, b, d])
		}
		const n = 96
		const pitch = (2 * Math.PI) / n
		const ring = (radius: number, h: number) =>
			Array.from({ length: n }, (_, i) =>
				point(radius * Math.cos(i * pitch), radius * Math.sin(i * pitch), h)
			)
		const rim = ring(11, 0)
		// Join each polygon edge to its nearest parallel tangent on the mouth.
		// Fan the intervening arc to the shared corner, leaving no seams.
		const tangent = outline.map((a, i) => {
			const b = outline[(i + 1) % outline.length]
			const dx = ((b.x - a.x) * u + (b.y - a.y) * v) / c
			const dy = (b.y - a.y) * u - (b.x - a.x) * v
			return (Math.round(Math.atan2(-dx, dy) / pitch) + n) % n
		})
		outline.forEach((a, i) => {
			const j = (i + 1) % outline.length
			triangle(a, outline[j], rim[tangent[i]])
			for (let k = tangent[i]; k !== tangent[j]; k = (k + 1) % n)
				triangle(outline[j], rim[(k + 1) % n], rim[k])
		})

		// Traverse the profile from the flat rim to the axis. Extra rings near
		// sharp edges keep the viewer's averaged normals local to those edges.
		// In the preview the profile continues out along the rod instead of
		// ending at the blind stop.
		const h = showRods ? length - depth : -depth
		const radius = showRods ? 9 : 8.5
		const center = point(0, 0, h)
		const wall = (t: number) => ring(9 + (radius - 9) * t, h * t)
		const inset = 0.2 / Math.abs(h)
		const profile = [rim, wall(0), wall(inset), wall(1 - inset), wall(1), ring(radius - 0.2, h)]
		for (let i = 0; i < n; i++) {
			const j = (i + 1) % n
			for (let k = 1; k < profile.length; k++) {
				const a = profile[k - 1]
				const b = profile[k]
				triangle(a[i], a[j], b[i])
				triangle(b[i], a[j], b[j])
			}
			const cap = profile[profile.length - 1]
			triangle(center, cap[i], cap[j])
		}
	}

	// Leave 7 mm from each inclined socket's floor centre to the midplane.
	const topR = hangerRoot + depth * Math.sin(hangerTilt)
	const bottomR = footRoot + depth * Math.sin(footTilt)
	const topZ = 7 + depth * Math.cos(hangerTilt)
	const bottomZ = 7 + depth * Math.cos(footTilt)
	const peak = topZ + (topR - crown) * Math.tan(hangerTilt)
	const apex = v3(0, 0, -bottomZ - bottomR * Math.tan(footTilt))
	const corners = [0, 4, 8].map((i) => polar(2 * crown, i * step, peak))
	socket(corners, 0, 0, false, 0, peak)

	const upper: Vector3[] = []
	const lower: Vector3[] = []
	for (let i = 0; i < 12; i++) {
		const x = outerRadius * Math.cos(((i % 4) - 2) * step)
		const y = outerRadius * Math.cos((((i + 2) % 4) - 2) * step)
		upper.push(polar(outerRadius, i * step, topZ + (topR - x) * Math.tan(hangerTilt)))
		lower.push(polar(outerRadius, i * step, -bottomZ - (bottomR - y) * Math.tan(footTilt)))
	}
	// The three lower sockets meet at the apex, on the hub's hidden underside.
	// The tip is cut off below (see the box subtraction) 2 mm outside their
	// 11 mm mouth rims so the hub stands on a flat triangle instead of a
	// point when printed.
	const flatZ = bottomZ + 13 * Math.sin(footTilt)
	// Preview-only truncation: with rods shown, the lower sockets are
	// outlined from the ridge points on the sole plane (and capped by the
	// sole triangle below) so the box cut used for printing cannot
	// shorten the rods, which pass through that plane.
	const ridge = [0, 1, 2].map((i) => {
		const rim = lower[(4 * i + 2) % 12]
		const t = (-flatZ - apex.z) / (rim.z - apex.z)
		return v3(rim.x * t, rim.y * t, -flatZ)
	})
	for (let i = 0; i < 3; i++) {
		const arc = (rim: Vector3[], start: number) => [0, 1, 2, 3, 4].map((k) => rim[(start + k) % 12])
		socket(
			[corners[i], ...arc(upper, 4 * i), corners[(i + 1) % 3]],
			(4 * i + 2) * step,
			hangerTilt,
			false,
			topR,
			topZ
		)
		socket(
			showRods
				? [ridge[(i + 2) % 3], ...arc(lower, 4 * i + 10), ridge[i]]
				: [apex, ...arc(lower, 4 * i + 10)],
			4 * i * step,
			footTilt,
			true,
			bottomR,
			bottomZ
		)
	}
	if (showRods) faces.push([ridge[0], ridge[2], ridge[1]])
	for (let i = 0; i < 12; i++) {
		const j = (i + 1) % 12
		faces.push([lower[i], lower[j], upper[j]], [lower[i], upper[j], upper[i]])
	}
	const hub = new Mesh(faces)
	// Show the assembly upright in the viewer's default front view. The
	// preview hub is already truncated at the sole plane (ridge outline
	// above), so no subtraction touches its rods.
	if (showRods) return hub.rotateZ(Math.PI / 10).rotateX(-Math.PI / 2)
	// Flatten the pointed underside with one box cut at the sole plane.
	// Oversize the box so only its top plane crosses the hub body.
	return hub.subtract(box([v3(-100, -100, -100), v3(100, 100, -flatZ)]))
}

// Print three copies. The flat sole lies on Z=0 and the socket points toward
// the hub. Match the angle control to the hub when changing the leg splay.
export function foot({
	'Foot angle from vertical': footDegrees = 32 as Decimal<25, 35>,
	'Socket depth': depth = 25 as Decimal<20, 30>,
} = {}) {
	const n = 96
	const tilt = (footDegrees * Math.PI) / 180
	const c = Math.cos(tilt)
	const s = Math.sin(tilt)
	const faces: [Vector3, Vector3, Vector3][] = []
	const level = (r: number, z: number) =>
		Array.from({ length: n }, (_, i) => {
			const a = (i * 2 * Math.PI) / n
			return v3(r * Math.cos(a), r * Math.sin(a), z)
		})
	// The rod stop has at least 7 mm of material beneath its lowest point.
	const stopHeight = 7 + 8.5 * s
	const socketRing = (r: number, h: number) =>
		Array.from({ length: n }, (_, i) => {
			const a = (i * 2 * Math.PI) / n
			const x = r * Math.cos(a)
			const y = r * Math.sin(a)
			return v3(h * s + x * c, y, stopHeight + h * c - x * s)
		})
	// Quarter-circle fillets round both edges of the 50 mm pad.
	const profile: Vector3[][] = [level(22, 0)]
	for (let i = 1; i <= 8; i++) {
		const a = (i * Math.PI) / 16
		profile.push(level(22 + 3 * Math.sin(a), 3 - 3 * Math.cos(a)))
	}
	profile.push(level(25, 5))
	for (let i = 1; i <= 8; i++) {
		const a = (i * Math.PI) / 16
		profile.push(level(22 + 3 * Math.cos(a), 5 + 3 * Math.sin(a)))
	}
	// Smooth shoulder rising into the inclined neck, followed by its flat rim.
	profile.push(socketRing(14, depth - 3), socketRing(13, depth))
	profile.push(socketRing(9, depth), socketRing(8.5, 0))
	const sole = v3(0, 0, 0)
	const stop = v3(0, 0, stopHeight)
	for (let i = 0; i < n; i++) {
		const j = (i + 1) % n
		faces.push([sole, profile[0][j], profile[0][i]])
		for (let k = 1; k < profile.length; k++) {
			const a = profile[k - 1]
			const b = profile[k]
			faces.push([a[i], a[j], b[i]], [a[j], b[j], b[i]])
		}
		const end = profile[profile.length - 1]
		faces.push([stop, end[i], end[j]])
	}
	return new Mesh(faces)
}

// Hook fittings for the rack. Each is constructed as one continuous surface,
// with rounded arm outlines and raised tips. Z is vertical and +X is the rod's
// lean direction.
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
