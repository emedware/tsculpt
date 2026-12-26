import { type Decimal, Mesh, type Vector3, v3 } from 'tsculpt'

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
		socket([apex, ...arc(lower, 4 * i + 10)], 4 * i * step, footTilt, true, bottomR, bottomZ)
	}
	for (let i = 0; i < 12; i++) {
		const j = (i + 1) % 12
		faces.push([lower[i], lower[j], upper[j]], [lower[i], upper[j], upper[i]])
	}
	const hub = new Mesh(faces)
	// Show the assembly upright in the viewer's default front view.
	return showRods ? hub.rotateZ(Math.PI / 10).rotateX(-Math.PI / 2) : hub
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
