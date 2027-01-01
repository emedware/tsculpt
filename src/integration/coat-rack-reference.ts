import { generalSubtract3, generalSubtractStats } from '../algorithms/ts-csg'
import { box } from '../core/geometries'
import type { Vector3 } from '../core/types'
import { v3 } from '../core/types/builders'
import { Mesh } from '../core/types/mesh'

export { generalSubtractStats }

// Reference pre-direct construction (task 1.1 of construct-coat-rack-sole-directly):
// the original pointed hub plus the explicit oversized-box ts-csg subtraction
// at the sole plane. Kept in test support so the direct example can be
// compared against the exact original Boolean workload — volume, bounds,
// socket sections and topology — without the example retaining a Boolean call.
// Do not "improve" this copy; its value is being the reference baseline.

export interface CoatRackParams {
	'Socket depth'?: number
	'Foot angle from vertical'?: number
}

/** Sole plane depth below the midplane: bottomZ + 13*sin(footTilt). */
export function coatRackFlatZ(params: CoatRackParams = {}): number {
	const depth = params['Socket depth'] ?? 25
	const footTilt = ((params['Foot angle from vertical'] ?? 32) * Math.PI) / 180
	return 7 + depth * Math.cos(footTilt) + 13 * Math.sin(footTilt)
}

/** The original pointed hub, before any truncation (blind sockets). */
export function pointedCoatRackHub(params: CoatRackParams = {}): Mesh {
	const depth = params['Socket depth'] ?? 25
	const footDegrees = params['Foot angle from vertical'] ?? 32
	const length = 580
	const footRoot = 13
	const hangerRoot = 22
	const footTilt = (footDegrees * Math.PI) / 180
	const footReach = footRoot + length * Math.sin(footTilt)
	const hangerTilt = Math.asin((footReach / 2 - 9 - hangerRoot) / (length + depth))

	const step = Math.PI / 6
	const outerRadius = 44
	const crown = 13
	const faces: [Vector3, Vector3, Vector3][] = []
	const polar = (r: number, a: number, z: number) => v3(r * Math.cos(a), r * Math.sin(a), z)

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

		const h = -depth
		const radius = 8.5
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
	return new Mesh(faces)
}

/**
 * Blind-stop centres of all seven sockets (top, upper×3, lower×3) for the
 * given parameters, in hub coordinates — the points a correct hub must
 * contain as vertices. Shared by the CSG equivalence test and the
 * benchmark gate so both assert the same socket geometry.
 */
export function coatRackBlindStops(
	params: CoatRackParams = {}
): { x: number; y: number; z: number }[] {
	const depth = params['Socket depth'] ?? 25
	const footDegrees = params['Foot angle from vertical'] ?? 32
	const length = 580
	const footTilt = (footDegrees * Math.PI) / 180
	const footReach = 13 + length * Math.sin(footTilt)
	const hangerTilt = Math.asin((footReach / 2 - 9 - 22) / (length + depth))
	const topR = 22 + depth * Math.sin(hangerTilt)
	const topZ = 7 + depth * Math.cos(hangerTilt)
	const bottomR = 13 + depth * Math.sin(footTilt)
	const bottomZ = 7 + depth * Math.cos(footTilt)
	const peak = topZ + (topR - 13) * Math.tan(hangerTilt)
	const step = Math.PI / 6
	// Socket frame: local (x,y,h) -> world, h=-depth at the blind stop.
	const stop = (azimuth: number, tilt: number, down: boolean, r: number, z: number) => {
		const c = Math.cos(tilt)
		const s = Math.sin(tilt)
		const u = Math.cos(azimuth)
		const v = Math.sin(azimuth)
		const radial = r - depth * s
		return { x: radial * u, y: radial * v, z: (down ? -1 : 1) * (z - depth * c) }
	}
	const stops = [stop(0, 0, false, 0, peak)]
	for (let i = 0; i < 3; i++) stops.push(stop((4 * i + 2) * step, hangerTilt, false, topR, topZ))
	for (let i = 0; i < 3; i++) stops.push(stop(4 * i * step, footTilt, true, bottomR, bottomZ))
	return stops
}

/**
 * Reference printable hub: pointed hub minus the oversized box whose top
 * face is the sole plane — the original explicit ts-csg subtraction.
 *
 * Bound deliberately to the raw general kernel (`generalSubtract3` from
 * the ts-csg adapter), NOT to `Mesh.subtract()`/`subtract3` dispatch: if a
 * future change accelerates verified planar box cuts inside that dispatch
 * (accelerate-planar-boolean-cuts), this reference baseline must keep running
 * the general BSP subtraction so it cannot mask the original workload.
 * `generalSubtractStats.calls` increments per invocation; tests assert it.
 */
export function referenceCoatRackHub(params: CoatRackParams = {}) {
	const flatZ = coatRackFlatZ(params)
	return generalSubtract3(
		pointedCoatRackHub(params),
		box([v3(-100, -100, -100), v3(100, 100, -flatZ)])
	)
}
