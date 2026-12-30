import { analyzeGeometry } from './geometry-utils'
import { generation } from './globals'
import type { Vec3Input } from './local-coordinate-frames'
import { epsilon } from './math'
import { type LoftSection, loftSolidBase } from './solid-loft'
import { resolveSegmentCount } from './tessellation'
import { v2 } from './types/builders'
import { type AContour, Contour } from './types/contour'
import type { MeshBase } from './types/mesh'

export type GuidedSweepVec2Input = readonly [number, number] | { x: number; y: number }

export type GuidedSweepAnchor = number | GuidedSweepVec2Input

export interface GuidedSweepProfileStation {
	/** Normalized arc-length position in [0, 1]; defaults to even key spacing. */
	at?: number
	/** Uniform or independent (x, y) scale applied to the base profile. */
	scale?: number | GuidedSweepVec2Input
	/** Replacement profile with the same vertex count and ordering as the base profile. */
	contour?: AContour
}

export interface GuidedSweepTwistStation {
	/** Normalized arc-length position in [0, 1]; defaults to even key spacing. */
	at?: number
	/** Absolute twist angle in radians at this station. */
	angle: number
}

export interface GuidedSweepOptions {
	/** Ordered 3D polyline stations; uniformly resampled along arc length. */
	path: readonly Vec3Input[]
	/** Base closed 2D profile (a single outer polygon; holes are not supported). */
	profile: AContour
	/** Close the path into a loop with one shared seam and no duplicated end station. */
	closed?: boolean
	/** Close the guide rail; defaults to `closed`. */
	guideClosed?: boolean
	/** Number of sweep segments; defaults to the current grain estimate. */
	segments?: number
	/** Guide rail polyline followed by the designated profile anchor. */
	guide?: readonly Vec3Input[]
	/** Direction used when the guide crosses the path and the projected offset vanishes. */
	replacementDirection?: Vec3Input
	/** Profile anchor point (local 2D) or base-profile vertex index aligned to the guide; default vertex 0. */
	anchor?: GuidedSweepAnchor
	/** Profile keyframes interpolated along normalized arc length. */
	profileStations?: readonly GuidedSweepProfileStation[]
	/** Total twist (radians, linear from 0) or twist keyframes interpolated along arc length. */
	twist?: number | readonly GuidedSweepTwistStation[]
	/** Cap open ends (default true); closed loops never get caps. */
	caps?: boolean
	/** Initial X direction hint projected onto the first normal plane. */
	xHint?: Vec3Input
}

type V3 = [number, number, number]
type P2 = { x: number; y: number }

interface Frame {
	origin: V3
	tangent: V3
	x: V3
	y: V3
	t: number
}

interface ProfileKey {
	at: number
	verts: P2[]
	anchor: P2
}

interface TwistKey {
	at: number
	angle: number
}

const add3 = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const sub3 = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const scale3 = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s]
const dot3 = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross3 = (a: V3, b: V3): V3 => [
	a[1] * b[2] - a[2] * b[1],
	a[2] * b[0] - a[0] * b[2],
	a[0] * b[1] - a[1] * b[0],
]
const length3 = (a: V3): number => Math.hypot(a[0], a[1], a[2])
const distSq3 = (a: V3, b: V3): number => {
	const dx = a[0] - b[0]
	const dy = a[1] - b[1]
	const dz = a[2] - b[2]
	return dx * dx + dy * dy + dz * dz
}

function normalize3(a: V3, label: string): V3 {
	const len = length3(a)
	if (!(len > 0) || !Number.isFinite(len))
		throw new Error(`guidedSweep: ${label} must be a non-zero finite vector`)
	return scale3(a, 1 / len)
}

function projectPerp(v: V3, axis: V3): V3 {
	return sub3(v, scale3(axis, dot3(v, axis)))
}

function rotateAroundAxis(v: V3, axis: V3, angle: number): V3 {
	if (angle === 0) return v
	const c = Math.cos(angle)
	const s = Math.sin(angle)
	const kxv = cross3(axis, v)
	return add3(add3(scale3(v, c), scale3(kxv, s)), scale3(axis, dot3(axis, v) * (1 - c)))
}

function minimalRotation(v: V3, from: V3, to: V3, fallbackAxis: V3): V3 {
	const c = Math.max(-1, Math.min(1, dot3(from, to)))
	if (c > 1 - 1e-12) return v
	if (c < -1 + 1e-12) {
		// Antiparallel tangents: a half turn about an axis perpendicular to
		// `from` preserves the old profile X direction instead of flipping.
		let axis = projectPerp(fallbackAxis, from)
		if (length3(axis) <= 1e-12) {
			const candidate: V3 =
				Math.abs(from[0]) <= Math.abs(from[1]) && Math.abs(from[0]) <= Math.abs(from[2])
					? [1, 0, 0]
					: Math.abs(from[1]) <= Math.abs(from[2])
						? [0, 1, 0]
						: [0, 0, 1]
			axis = projectPerp(candidate, from)
		}
		axis = normalize3(axis, 'minimal rotation axis')
		return rotateAroundAxis(v, axis, Math.PI)
	}
	const axis = normalize3(cross3(from, to), 'minimal rotation axis')
	return rotateAroundAxis(v, axis, Math.acos(c))
}

function components3(value: unknown, label: string): V3 {
	if (Array.isArray(value)) {
		if (
			value.length !== 3 ||
			!value.every((component) => typeof component === 'number' && Number.isFinite(component))
		)
			throw new Error(`guidedSweep: ${label} must have three finite numeric components`)
		return [value[0], value[1], value[2]]
	}
	if (value && typeof value === 'object') {
		const object = value as { x?: unknown; y?: unknown; z?: unknown }
		if (
			typeof object.x === 'number' &&
			typeof object.y === 'number' &&
			typeof object.z === 'number' &&
			Number.isFinite(object.x) &&
			Number.isFinite(object.y) &&
			Number.isFinite(object.z)
		)
			return [object.x, object.y, object.z]
	}
	throw new Error(`guidedSweep: ${label} must have three finite numeric components`)
}

function components2(value: unknown, label: string): P2 {
	if (Array.isArray(value)) {
		if (
			value.length !== 2 ||
			!value.every((component) => typeof component === 'number' && Number.isFinite(component))
		)
			throw new Error(`guidedSweep: ${label} must have two finite numeric components`)
		return { x: value[0], y: value[1] }
	}
	if (value && typeof value === 'object') {
		const object = value as { x?: unknown; y?: unknown }
		if (
			typeof object.x === 'number' &&
			typeof object.y === 'number' &&
			Number.isFinite(object.x) &&
			Number.isFinite(object.y)
		)
			return { x: object.x, y: object.y }
	}
	throw new Error(`guidedSweep: ${label} must have two finite numeric components`)
}

function parsePolyline(raw: unknown, label: string, closed: boolean, minimum: number): V3[] {
	if (!Array.isArray(raw)) throw new Error(`guidedSweep: ${label} must be an array of 3D points`)
	let points = raw.map((point, index) => components3(point, `${label} station ${index}`))
	if (
		closed &&
		points.length >= 2 &&
		distSq3(points[0], points[points.length - 1]) <= epsilon * epsilon
	)
		points = points.slice(0, -1)
	if (points.length < minimum)
		throw new Error(
			`guidedSweep: ${label} needs at least ${minimum} distinct station${minimum === 1 ? '' : 's'} (got ${points.length})`
		)
	const segments = closed ? points.length : points.length - 1
	for (let i = 0; i < segments; i++) {
		const a = points[i]
		const b = points[(i + 1) % points.length]
		if (distSq3(a, b) <= epsilon * epsilon)
			throw new Error(
				`guidedSweep: ${label} stations ${i} and ${(i + 1) % points.length} coincide; path segments must be non-zero`
			)
	}
	if (
		!closed &&
		points.length >= 2 &&
		distSq3(points[0], points[points.length - 1]) <= epsilon * epsilon
	)
		throw new Error(
			`guidedSweep: open ${label} start and end coincide; set closed: true for a closed loop`
		)
	return points
}

function resamplePolyline(
	points: readonly V3[],
	closed: boolean,
	segments: number
): { stations: V3[]; fractions: number[]; totalLength: number } {
	const segmentCount = closed ? points.length : points.length - 1
	const cumulative = new Array<number>(segmentCount + 1)
	cumulative[0] = 0
	for (let i = 0; i < segmentCount; i++) {
		const a = points[i]
		const b = points[(i + 1) % points.length]
		cumulative[i + 1] = cumulative[i] + length3(sub3(b, a))
	}
	const totalLength = cumulative[segmentCount]
	const stationCount = closed ? segments : segments + 1
	const stations: V3[] = []
	const fractions: number[] = []
	let cursor = 0
	for (let k = 0; k < stationCount; k++) {
		const fraction = k / segments
		const distance = totalLength * fraction
		while (cursor < segmentCount - 1 && distance > cumulative[cursor + 1]) cursor++
		const span = cumulative[cursor + 1] - cumulative[cursor]
		const local = span > 0 ? Math.min(1, Math.max(0, (distance - cumulative[cursor]) / span)) : 0
		const a = points[cursor]
		const b = points[(cursor + 1) % points.length]
		stations.push([
			a[0] + (b[0] - a[0]) * local,
			a[1] + (b[1] - a[1]) * local,
			a[2] + (b[2] - a[2]) * local,
		])
		fractions.push(fraction)
	}
	return { stations, fractions, totalLength }
}

function stationTangents(points: readonly V3[], closed: boolean, label: string): V3[] {
	const n = points.length
	const tangents: V3[] = []
	for (let i = 0; i < n; i++) {
		if (closed) {
			const previous = points[(i - 1 + n) % n]
			const next = points[(i + 1) % n]
			tangents.push(normalize3(sub3(next, previous), `${label} tangent at station ${i}`))
		} else if (i === 0) {
			tangents.push(normalize3(sub3(points[1], points[0]), `${label} tangent at station 0`))
		} else if (i === n - 1) {
			tangents.push(
				normalize3(sub3(points[n - 1], points[n - 2]), `${label} tangent at station ${i}`)
			)
		} else {
			tangents.push(
				normalize3(sub3(points[i + 1], points[i - 1]), `${label} tangent at station ${i}`)
			)
		}
	}
	return tangents
}

function initialFrameX(tangent: V3, xHint: unknown, label: string): V3 {
	if (xHint !== undefined) {
		const hint = components3(xHint, `${label} xHint`)
		const projected = projectPerp(hint, tangent)
		if (length3(projected) <= 1e-12)
			throw new Error(`guidedSweep: ${label} xHint is parallel to the initial tangent`)
		return normalize3(projected, `${label} xHint`)
	}
	const axes: V3[] = [
		[1, 0, 0],
		[0, 1, 0],
		[0, 0, 1],
	]
	// Least aligned axis with XYZ tie order.
	let best = axes[0]
	let bestAlignment = Math.abs(dot3(axes[0], tangent))
	for (let i = 1; i < axes.length; i++) {
		const alignment = Math.abs(dot3(axes[i], tangent))
		if (alignment < bestAlignment - 1e-12) {
			best = axes[i]
			bestAlignment = alignment
		}
	}
	return normalize3(projectPerp(best, tangent), `${label} initial X axis`)
}

function extractProfile(raw: unknown, label: string): P2[] {
	if (!raw || typeof raw !== 'object' || typeof (raw as { length?: unknown }).length !== 'number')
		throw new Error(`guidedSweep: ${label} must be a Contour with one outer polygon`)
	const contour = raw as AContour
	if (contour.length !== 1)
		throw new Error(
			`guidedSweep: ${label} must contain a single outer polygon (got ${contour.length} shapes)`
		)
	const shape = contour[0] as unknown as {
		polygon?: { array?: unknown[] } | unknown[]
		holes?: unknown[]
	}
	if (Array.isArray(shape.holes) && shape.holes.length > 0)
		throw new Error(`guidedSweep: ${label} does not support holes; supply a single outer polygon`)
	const polygon = shape.polygon
	const rawVertices = Array.isArray(polygon)
		? polygon
		: (polygon as { array?: unknown[] } | undefined)?.array
	if (!Array.isArray(rawVertices) || rawVertices.length < 3)
		throw new Error(`guidedSweep: ${label} requires a polygon with at least 3 vertices`)
	const points = rawVertices.map((vertex, index) => {
		const v = vertex as { x?: unknown; y?: unknown } | readonly unknown[]
		const x = Array.isArray(vertex) ? (v as readonly unknown[])[0] : (v as { x?: unknown }).x
		const y = Array.isArray(vertex) ? (v as readonly unknown[])[1] : (v as { y?: unknown }).y
		if (
			typeof x !== 'number' ||
			typeof y !== 'number' ||
			!Number.isFinite(x) ||
			!Number.isFinite(y)
		)
			throw new Error(`guidedSweep: ${label} vertex ${index} must be finite`)
		return { x, y }
	})
	let area = 0
	for (let i = 0; i < points.length; i++) {
		const a = points[i]
		const b = points[(i + 1) % points.length]
		area += a.x * b.y - b.x * a.y
	}
	if (Math.abs(area) <= 1e-12)
		throw new Error(`guidedSweep: ${label} has zero area; supply a non-degenerate profile`)
	return points
}

type ParsedAnchor = { kind: 'index'; index: number } | { kind: 'point'; point: P2 }

function parseAnchor(raw: unknown, vertexCount: number, label: string): ParsedAnchor {
	if (raw === undefined) return { kind: 'index', index: 0 }
	if (typeof raw === 'number') {
		if (!Number.isInteger(raw) || raw < 0 || raw >= vertexCount)
			throw new Error(
				`guidedSweep: ${label} anchor vertex index must be an integer in [0, ${vertexCount - 1}] (got ${raw})`
			)
		return { kind: 'index', index: raw }
	}
	if (Array.isArray(raw) || (raw && typeof raw === 'object'))
		return { kind: 'point', point: components2(raw, `${label} anchor`) }
	throw new Error(`guidedSweep: ${label} anchor must be a vertex index or 2D point`)
}

function parseProfileKeys(
	rawStations: unknown,
	base: readonly P2[],
	anchor: ParsedAnchor,
	closed: boolean
): { keys: ProfileKey[]; profileAt: (t: number) => { verts: P2[]; anchor: P2 } } {
	let rawList: unknown[]
	if (rawStations === undefined) rawList = [{ at: 0 }]
	else if (!Array.isArray(rawStations) || rawStations.length === 0)
		throw new Error('guidedSweep: profileStations must be a non-empty array when provided')
	else rawList = rawStations
	const resolved = rawList.map((raw, index) => {
		const station = raw as {
			at?: unknown
			scale?: unknown
			contour?: unknown
		}
		if (!station || typeof station !== 'object' || Array.isArray(station))
			throw new Error(`guidedSweep: profileStations[${index}] must be an object`)
		const at =
			station.at === undefined
				? rawList.length === 1
					? 0
					: index / (rawList.length - 1)
				: station.at
		if (typeof at !== 'number' || !Number.isFinite(at) || at < 0 || at > 1)
			throw new Error(
				`guidedSweep: profileStations[${index}] at must be a finite number in [0, 1] (got ${String(at)})`
			)
		if (station.scale !== undefined && station.contour !== undefined)
			throw new Error(
				`guidedSweep: profileStations[${index}] must specify either contour or scale, not both`
			)
		let verts: P2[]
		let scaled: [number, number] | undefined
		if (station.contour !== undefined) {
			verts = extractProfile(station.contour, `profileStations[${index}] contour`)
			if (verts.length !== base.length)
				throw new Error(
					`guidedSweep: profileStations[${index}] contour has ${verts.length} vertices; expected ${base.length} to match the base profile`
				)
		} else if (station.scale !== undefined) {
			const scale = station.scale
			if (typeof scale === 'number') {
				if (!Number.isFinite(scale) || scale <= 0)
					throw new Error(
						`guidedSweep: profileStations[${index}] scale must be a positive finite number (got ${scale})`
					)
				scaled = [scale, scale]
			} else {
				const pair = components2(scale, `profileStations[${index}] scale`)
				if (pair.x <= 0 || pair.y <= 0)
					throw new Error(
						`guidedSweep: profileStations[${index}] scale components must be positive and finite`
					)
				scaled = [pair.x, pair.y]
			}
			verts = base.map((point) => ({ x: point.x * scaled![0], y: point.y * scaled![1] }))
		} else {
			verts = base.map((point) => ({ x: point.x, y: point.y }))
		}
		let anchorPoint: P2
		if (anchor.kind === 'index')
			anchorPoint = { x: verts[anchor.index].x, y: verts[anchor.index].y }
		else if (scaled) anchorPoint = { x: anchor.point.x * scaled[0], y: anchor.point.y * scaled[1] }
		else anchorPoint = { x: anchor.point.x, y: anchor.point.y }
		return { at, verts, anchor: anchorPoint }
	})
	for (let i = 1; i < resolved.length; i++) {
		if (!(resolved[i].at > resolved[i - 1].at))
			throw new Error(
				`guidedSweep: profileStations at values must be strictly increasing (station ${i - 1}: ${resolved[i - 1].at}, station ${i}: ${resolved[i].at})`
			)
	}
	const keys = resolved as ProfileKey[]
	const profileAt = (t: number): { verts: P2[]; anchor: P2 } => {
		if (keys.length === 1)
			return { verts: keys[0].verts.map((p) => ({ ...p })), anchor: { ...keys[0].anchor } }
		if (t <= keys[0].at)
			return { verts: keys[0].verts.map((p) => ({ ...p })), anchor: { ...keys[0].anchor } }
		const last = keys[keys.length - 1]
		if (t >= last.at)
			return { verts: last.verts.map((p) => ({ ...p })), anchor: { ...last.anchor } }
		let index = 0
		while (index < keys.length - 2 && t > keys[index + 1].at) index++
		const a = keys[index]
		const b = keys[index + 1]
		const alpha = (t - a.at) / (b.at - a.at)
		return {
			verts: a.verts.map((point, i) => ({
				x: point.x + (b.verts[i].x - point.x) * alpha,
				y: point.y + (b.verts[i].y - point.y) * alpha,
			})),
			anchor: {
				x: a.anchor.x + (b.anchor.x - a.anchor.x) * alpha,
				y: a.anchor.y + (b.anchor.y - a.anchor.y) * alpha,
			},
		}
	}
	if (closed) {
		const first = profileAt(0)
		const last = profileAt(1)
		const tolerance = 1e-9
		const same =
			first.verts.length === last.verts.length &&
			first.verts.every(
				(point, index) =>
					Math.abs(point.x - last.verts[index].x) <= tolerance &&
					Math.abs(point.y - last.verts[index].y) <= tolerance
			) &&
			Math.abs(first.anchor.x - last.anchor.x) <= tolerance &&
			Math.abs(first.anchor.y - last.anchor.y) <= tolerance
		if (!same)
			throw new Error(
				'guidedSweep: closed sweep requires profile stations to close: profile at t=1 must match profile at t=0'
			)
	}
	return { keys, profileAt }
}

function parseTwistKeys(raw: unknown, closed: boolean): (t: number) => number {
	let keys: TwistKey[] = [
		{ at: 0, angle: 0 },
		{ at: 1, angle: 0 },
	]
	if (raw !== undefined) {
		if (typeof raw === 'number') {
			if (!Number.isFinite(raw))
				throw new Error(`guidedSweep: twist must be a finite number of radians (got ${raw})`)
			keys = [
				{ at: 0, angle: 0 },
				{ at: 1, angle: raw },
			]
		} else if (Array.isArray(raw)) {
			if (raw.length === 0)
				throw new Error('guidedSweep: twist keyframes must be a non-empty array when provided')
			keys = raw.map((entry, index) => {
				const station = entry as { at?: unknown; angle?: unknown }
				if (!station || typeof station !== 'object' || Array.isArray(station))
					throw new Error(`guidedSweep: twist[${index}] must be an object`)
				const at =
					station.at === undefined ? (raw.length === 1 ? 0 : index / (raw.length - 1)) : station.at
				if (typeof at !== 'number' || !Number.isFinite(at) || at < 0 || at > 1)
					throw new Error(
						`guidedSweep: twist[${index}] at must be a finite number in [0, 1] (got ${String(at)})`
					)
				if (typeof station.angle !== 'number' || !Number.isFinite(station.angle))
					throw new Error(`guidedSweep: twist[${index}] angle must be a finite number`)
				return { at, angle: station.angle }
			})
			for (let i = 1; i < keys.length; i++) {
				if (!(keys[i].at > keys[i - 1].at))
					throw new Error(
						`guidedSweep: twist at values must be strictly increasing (key ${i - 1}: ${keys[i - 1].at}, key ${i}: ${keys[i].at})`
					)
			}
		} else {
			throw new Error('guidedSweep: twist must be a finite number or an array of keyframes')
		}
	}
	const twistAt = (t: number): number => {
		if (keys.length === 1) return keys[0].angle
		if (t <= keys[0].at) return keys[0].angle
		const last = keys[keys.length - 1]
		if (t >= last.at) return last.angle
		let index = 0
		while (index < keys.length - 2 && t > keys[index + 1].at) index++
		const a = keys[index]
		const b = keys[index + 1]
		const alpha = (t - a.at) / (b.at - a.at)
		return a.angle + (b.angle - a.angle) * alpha
	}
	if (closed) {
		const delta = twistAt(1) - twistAt(0)
		const turns = delta / (2 * Math.PI)
		if (Math.abs(turns - Math.round(turns)) > 1e-9)
			throw new Error(
				`guidedSweep: closed sweep requires total twist to be a whole number of turns (multiples of 2π); got ${delta} rad (${turns} turns)`
			)
	}
	return twistAt
}

function closestPointOnPolyline(point: V3, guide: readonly V3[], closed: boolean): V3 {
	const segmentCount = closed ? guide.length : guide.length - 1
	let best: V3 = guide[0]
	let bestDistance = Number.POSITIVE_INFINITY
	for (let i = 0; i < segmentCount; i++) {
		const a = guide[i]
		const b = guide[(i + 1) % guide.length]
		const ab = sub3(b, a)
		const lengthSq = dot3(ab, ab)
		let local = lengthSq > 0 ? dot3(sub3(point, a), ab) / lengthSq : 0
		local = Math.min(1, Math.max(0, local))
		const candidate = add3(a, scale3(ab, local))
		const distance = distSq3(point, candidate)
		if (distance < bestDistance) {
			bestDistance = distance
			best = candidate
		}
	}
	return best
}

/**
 * Sweep a varying 2D profile along a 3D path with parallel-transport orientation,
 * optional twist and guide-rail alignment. The synchronous concrete form of the
 * computed `guidedSweep` facade.
 */
export async function guidedSweepBase(options: GuidedSweepOptions): Promise<MeshBase> {
	if (!options || typeof options !== 'object' || Array.isArray(options))
		throw new Error('guidedSweep: options must be an object')
	const closed = options.closed ?? false
	if (typeof closed !== 'boolean')
		throw new Error(`guidedSweep: closed must be a boolean (got ${String(closed)})`)
	const guideClosedRaw = options.guideClosed ?? closed
	if (typeof guideClosedRaw !== 'boolean')
		throw new Error(`guidedSweep: guideClosed must be a boolean (got ${String(guideClosedRaw)})`)
	const capsRaw = options.caps ?? true
	if (typeof capsRaw !== 'boolean')
		throw new Error(`guidedSweep: caps must be a boolean (got ${String(capsRaw)})`)
	const pathPoints = parsePolyline(options.path, 'path', closed, closed ? 3 : 2)
	const guidePoints =
		options.guide === undefined
			? undefined
			: parsePolyline(options.guide, 'guide', guideClosedRaw, guideClosedRaw ? 3 : 2)
	const replacementDirectionRaw =
		options.replacementDirection === undefined
			? undefined
			: components3(options.replacementDirection, 'replacementDirection')
	if (replacementDirectionRaw) {
		const length = length3(replacementDirectionRaw)
		if (!(length > 0) || !Number.isFinite(length))
			throw new Error('guidedSweep: replacementDirection must be a non-zero finite vector')
	}
	const baseProfile = extractProfile(options.profile, 'profile')
	const anchor = parseAnchor(options.anchor, baseProfile.length, 'profile')
	const { profileAt } = parseProfileKeys(options.profileStations, baseProfile, anchor, closed)
	const twistAt = parseTwistKeys(options.twist, closed)

	const structuralMinimum = closed ? 3 : 2
	let segmentCount: number
	if (options.segments !== undefined) {
		if (!Number.isInteger(options.segments) || options.segments < (closed ? 3 : 1))
			throw new Error(
				`guidedSweep: segments must be an integer of at least ${closed ? 3 : 1} (got ${String(options.segments)})`
			)
		segmentCount = options.segments
	} else {
		const pathLength = pathPoints.reduce(
			(sum, point, index) =>
				index === 0
					? sum
					: sum +
						length3(sub3(point, pathPoints[(index - 1 + pathPoints.length) % pathPoints.length])),
			0
		)
		const total =
			pathLength + (closed ? length3(sub3(pathPoints[0], pathPoints[pathPoints.length - 1])) : 0)
		const grain = generation.grain
		if (!(grain > 0) || !Number.isFinite(grain))
			throw new Error(
				`guidedSweep: generation.grain must be a positive finite number (got ${String(grain)})`
			)
		segmentCount = resolveSegmentCount({
			grainEstimate: Math.max(structuralMinimum, Math.ceil(total / grain)),
			structuralMinimum,
			referenceLength: total,
		})
	}

	const resampled = resamplePolyline(pathPoints, closed, segmentCount)
	const tangents = stationTangents(resampled.stations, closed, 'path')
	const x0 = initialFrameX(tangents[0], options.xHint, 'path')
	const stationCount = resampled.stations.length
	const frames: Frame[] = []
	let previousX = x0
	for (let i = 0; i < stationCount; i++) {
		const tangent = tangents[i]
		let x: V3
		if (i === 0) x = x0
		else {
			const rotated = minimalRotation(previousX, tangents[i - 1], tangent, previousX)
			const projected = projectPerp(rotated, tangent)
			x = normalize3(projected, `parallel-transport frame at station ${i}`)
		}
		const y = normalize3(cross3(tangent, x), `parallel-transport Y axis at station ${i}`)
		frames.push({
			origin: resampled.stations[i],
			tangent,
			x,
			y,
			t: resampled.fractions[i],
		})
		previousX = x
	}

	if (closed) {
		const closingX = minimalRotation(
			frames[stationCount - 1].x,
			tangents[stationCount - 1],
			tangents[0],
			frames[stationCount - 1].x
		)
		const projectedClosing = normalize3(
			projectPerp(closingX, tangents[0]),
			'closed-loop closing frame'
		)
		const residual = Math.atan2(
			dot3(cross3(projectedClosing, frames[0].x), frames[0].tangent),
			dot3(projectedClosing, frames[0].x)
		)
		for (const frame of frames) {
			const angle = residual * frame.t
			frame.x = normalize3(
				rotateAroundAxis(frame.x, frame.tangent, angle),
				'closed-loop seam correction'
			)
			frame.y = normalize3(cross3(frame.tangent, frame.x), 'frame Y at station')
		}
	}

	const singularTolerance = 1e-9 * Math.max(resampled.totalLength, 1)
	if (guidePoints) {
		for (const frame of frames) {
			const guidePoint = closestPointOnPolyline(frame.origin, guidePoints, guideClosedRaw)
			const offset = sub3(guidePoint, frame.origin)
			let projected = projectPerp(offset, frame.tangent)
			if (length3(projected) <= singularTolerance) {
				const stationIndex = frames.indexOf(frame)
				if (!replacementDirectionRaw)
					throw new Error(
						`guidedSweep: guide crosses the path at singular station ${stationIndex} (arc fraction ${frame.t.toFixed(6)}): projected guide offset is zero, so the designated anchor direction is undefined; request a replacement direction via replacementDirection`
					)
				projected = projectPerp(replacementDirectionRaw, frame.tangent)
				if (length3(projected) <= singularTolerance)
					throw new Error(
						`guidedSweep: guide crosses the path at singular station ${stationIndex} (arc fraction ${frame.t.toFixed(6)}): replacementDirection is parallel to the path tangent; request a non-parallel replacement direction`
					)
			}
			const desired = normalize3(projected, 'projected guide offset')
			const { anchor: anchorPoint } = profileAt(frame.t)
			const anchorWorld = add3(scale3(frame.x, anchorPoint.x), scale3(frame.y, anchorPoint.y))
			if (length3(anchorWorld) <= 1e-12)
				throw new Error(
					`guidedSweep: profile anchor is at the profile origin at arc fraction ${frame.t.toFixed(6)}; choose a non-zero anchor for guide alignment`
				)
			const angle = Math.atan2(
				dot3(cross3(anchorWorld, desired), frame.tangent),
				dot3(anchorWorld, desired)
			)
			frame.x = normalize3(
				rotateAroundAxis(frame.x, frame.tangent, angle),
				`guide alignment X axis at station ${frames.indexOf(frame)}`
			)
			frame.y = normalize3(cross3(frame.tangent, frame.x), 'guide alignment Y axis')
		}
	}

	const sections: LoftSection[] = []
	for (const frame of frames) {
		const twist = twistAt(frame.t)
		if (twist !== 0) {
			frame.x = normalize3(
				rotateAroundAxis(frame.x, frame.tangent, twist),
				'twist X axis at station'
			)
			frame.y = normalize3(cross3(frame.tangent, frame.x), 'twist Y axis at station')
		}
		const { verts } = profileAt(frame.t)
		sections.push({
			contour: Contour.from(verts.map((point) => v2(point.x, point.y))),
			origin: frame.origin,
			xAxis: frame.x,
			yAxis: frame.y,
		})
	}
	if (closed) sections.push(sections[0])

	let mesh: MeshBase
	try {
		mesh = await loftSolidBase(sections, { caps: closed ? false : capsRaw })
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error)
		throw new Error(message.replace(/^loftSolid:/, 'guidedSweep:'))
	}
	if (closed) {
		const stats = analyzeGeometry(mesh, { diagnostics: 'silent' })
		if (stats.printability !== 'printable')
			throw new Error(
				`guidedSweep: closed sweep failed seam validation (printability=${stats.printability}, watertight=${stats.isWatertight}, manifold=${stats.isManifold}, consistentOrientation=${stats.isConsistentOrientation}, boundaryEdges=${stats.boundaryEdges}, nonManifoldEdges=${stats.nonManifoldEdges}, signedVolume=${stats.signedVolume}): ${stats.issues.join('; ') || stats.printability}`
			)
	}
	return mesh
}
