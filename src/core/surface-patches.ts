import type { Vec3Input } from './local-coordinate-frames'
import { Vector3 } from './types/bunches'
import { MeshBase } from './types/mesh'

type V3 = [number, number, number]

export type SurfacePatchCurve = readonly Vec3Input[]

export type SurfacePatchSide = 'bottom' | 'right' | 'top' | 'left' | 'first' | 'second'

export interface SurfacePatchTangent {
	/** Adjacent surface whose tangent plane is continued at this boundary. */
	surface?: MeshBase
	/** Alias for `surface`. */
	neighbor?: MeshBase
	/** Derivative direction pointing into the patch, or one per boundary input sample. */
	direction?: Vec3Input | readonly Vec3Input[]
	/** Maximum tangent angle in radians for this boundary; defaults to `angleTolerance`. */
	angleTolerance?: number
}

export type SurfacePatchTangentMap = Partial<
	Record<
		'bottom' | 'right' | 'top' | 'left' | 'first' | 'second' | 'start' | 'end',
		SurfacePatchTangent
	>
>

export type SurfacePatchTangents =
	| SurfacePatchTangentMap
	| readonly (SurfacePatchTangent | undefined)[]

export interface SurfacePatchSegments {
	/** Minimum number of grid intervals along the u direction. */
	u?: number
	/** Minimum number of grid intervals along the v direction. */
	v?: number
}

export interface SurfacePatchBaseOptions {
	/** Maximum boundary/corner deviation in model units. Default `1e-6`. */
	tolerance?: number
	/** Maximum tangent-plane error in radians. Default `Math.PI / 180` (1 degree). */
	angleTolerance?: number
	/** Minimum grid refinement; input boundary samples are always locked and preserved. */
	segments?: number | SurfacePatchSegments
	/** Optional tangent continuity constraints. */
	tangents?: SurfacePatchTangents
	/** Reverse face winding (orientation is otherwise `du x dv`). */
	flip?: boolean
}

export type SurfacePatchBoundaries =
	| readonly SurfacePatchCurve[]
	| {
			bottom: SurfacePatchCurve
			right: SurfacePatchCurve
			top: SurfacePatchCurve
			left: SurfacePatchCurve
	  }
	| {
			first: SurfacePatchCurve
			second: SurfacePatchCurve
	  }

export interface SurfacePatchOptions extends SurfacePatchBaseOptions {
	/** Two curves for a ruled patch, or four curves in loop order for a boundary network. */
	boundaries?: SurfacePatchBoundaries
	/** Alias for `boundaries`. */
	curves?: SurfacePatchBoundaries
	/** Named boundary-network sides, oriented along increasing u (bottom/top) or v (left/right). */
	bottom?: SurfacePatchCurve
	right?: SurfacePatchCurve
	top?: SurfacePatchCurve
	left?: SurfacePatchCurve
	/** Named ruled-patch sides. */
	first?: SurfacePatchCurve
	second?: SurfacePatchCurve
}

export interface SurfacePatchBoundaryReport {
	side: string
	/** Number of input samples on this boundary curve. */
	samples: number
	constrained: boolean
	maxPositionError: number
	maxTangentError: number
	/** Effective angle tolerance applied to this side. */
	angleTolerance: number
}

export interface SurfacePatchCornerGap {
	/** Corner index in loop order: 0=(0,0), 1=(1,0), 2=(1,1), 3=(0,1). */
	corner: number
	sides: [string, string]
	first: [number, number, number]
	second: [number, number, number]
	gap: number
}

export interface SurfacePatchReport {
	ok: boolean
	kind: 'ruled' | 'boundary-network'
	sides: string[]
	tolerance: number
	angleTolerance: number
	boundaryError: number
	tangentError: number
	boundaries: SurfacePatchBoundaryReport[]
	cornerGaps: SurfacePatchCornerGap[]
	vertices: number
	triangles: number
}

export interface SurfacePatchResult {
	mesh: MeshBase
	report: SurfacePatchReport
}

const DEFAULT_TOLERANCE = 1e-6
const DEFAULT_ANGLE_TOLERANCE = Math.PI / 180
const PARAM_EPS = 1e-9
const DIST_EPS = 1e-12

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
const dist3 = (a: V3, b: V3): number => length3(sub3(a, b))
const distSq3 = (a: V3, b: V3): number => {
	const dx = a[0] - b[0]
	const dy = a[1] - b[1]
	const dz = a[2] - b[2]
	return dx * dx + dy * dy + dz * dz
}
const lerp3 = (a: V3, b: V3, t: number): V3 => [
	a[0] + (b[0] - a[0]) * t,
	a[1] + (b[1] - a[1]) * t,
	a[2] + (b[2] - a[2]) * t,
]

function normalize3(a: V3, label: string): V3 {
	const len = length3(a)
	if (!(len > 0) || !Number.isFinite(len))
		throw new Error(`surfacePatch: ${label} must be a non-zero finite vector`)
	return scale3(a, 1 / len)
}

function components3(value: unknown, label: string): V3 {
	const raw = Array.isArray(value)
		? [value[0], value[1], value[2]]
		: [(value as { x?: unknown })?.x, (value as { y?: unknown })?.y, (value as { z?: unknown })?.z]
	if (
		!raw ||
		raw.length !== 3 ||
		(Array.isArray(value) && (value as readonly unknown[]).length !== 3) ||
		!raw.every((c) => typeof c === 'number' && Number.isFinite(c))
	)
		throw new Error(`surfacePatch: ${label} must have three finite numeric components`)
	return raw as V3
}

function parseCurve(raw: unknown, label: string): V3[] {
	if (!Array.isArray(raw)) throw new Error(`surfacePatch: ${label} must be an array of 3D points`)
	if (raw.length < 2)
		throw new Error(`surfacePatch: ${label} needs at least 2 samples (got ${raw.length})`)
	const points = raw.map((point, index) => components3(point, `${label} sample ${index}`))
	for (let i = 1; i < points.length; i++) {
		if (dist3(points[i - 1], points[i]) <= DIST_EPS)
			throw new Error(
				`surfacePatch: ${label} samples ${i - 1} and ${i} coincide; curve samples must be distinct`
			)
	}
	if (points.length > 2 && dist3(points[0], points[points.length - 1]) <= DIST_EPS)
		throw new Error(
			`surfacePatch: ${label} must be an open chain (first and last samples coincide)`
		)
	return points
}

function evalCurve(points: readonly V3[], t: number): V3 {
	const segments = points.length - 1
	if (t <= 0) return [...points[0]] as V3
	if (t >= 1) return [...points[segments]] as V3
	const x = t * segments
	const index = Math.min(segments - 1, Math.floor(x))
	const f = x - index
	return lerp3(points[index], points[index + 1], f)
}

function curveParams(count: number): number[] {
	const params = new Array<number>(count)
	for (let i = 0; i < count; i++) params[i] = i / (count - 1)
	return params
}

function uniqueParams(values: readonly number[]): number[] {
	const sorted = values.map((v) => Math.min(1, Math.max(0, v))).sort((a, b) => a - b)
	const out: number[] = []
	for (const value of sorted) {
		if (!out.length || value - out[out.length - 1] > PARAM_EPS) out.push(value)
	}
	if (!out.length) return [0, 1]
	if (Math.abs(out[0]) <= PARAM_EPS) out[0] = 0
	else out.unshift(0)
	if (Math.abs(out[out.length - 1] - 1) <= PARAM_EPS) out[out.length - 1] = 1
	else out.push(1)
	return out
}

function addUniformParams(stations: readonly number[], intervals: number): number[] {
	const values = [...stations]
	for (let k = 0; k <= intervals; k++) values.push(k / intervals)
	return uniqueParams(values)
}

function ensureIntervals(stations: readonly number[], required: number): number[] {
	if (stations.length - 1 >= required) return [...stations]
	return addUniformParams(stations, required)
}

function parseNonNegative(value: unknown, name: string, fallback: number): number {
	if (value === undefined) return fallback
	if (typeof value !== 'number' || !Number.isFinite(value) || value < 0)
		throw new Error(
			`surfacePatch: ${name} must be a non-negative finite number (got ${String(value)})`
		)
	return value
}

function parsePositiveInteger(value: unknown, name: string): number {
	if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0)
		throw new Error(`surfacePatch: ${name} must be a positive integer (got ${String(value)})`)
	return value
}

function parseSegments(raw: unknown): { u?: number; v?: number } {
	if (raw === undefined) return {}
	if (typeof raw === 'number') {
		const n = parsePositiveInteger(raw, 'segments')
		return { u: n, v: n }
	}
	if (!raw || typeof raw !== 'object' || Array.isArray(raw))
		throw new Error('surfacePatch: segments must be a positive integer or { u?, v? } object')
	const obj = raw as { u?: unknown; v?: unknown }
	const out: { u?: number; v?: number } = {}
	if (obj.u !== undefined) out.u = parsePositiveInteger(obj.u, 'segments.u')
	if (obj.v !== undefined) out.v = parsePositiveInteger(obj.v, 'segments.v')
	return out
}

function isMeshLike(value: unknown): value is MeshBase {
	if (!value || typeof value !== 'object') return false
	const mesh = value as { faces?: unknown; vectors?: unknown }
	return Array.isArray(mesh.faces) && Array.isArray(mesh.vectors)
}

interface TangentDirectionInput {
	single: boolean
	vector?: V3
	vectors?: V3[]
}

interface TangentConstraint {
	side: string
	surface?: MeshBase
	direction?: TangentDirectionInput
	angleTolerance: number
}

function parseDirectionInput(raw: unknown, label: string): TangentDirectionInput {
	const isObjectVector =
		!!raw &&
		typeof raw === 'object' &&
		!Array.isArray(raw) &&
		'x' in raw &&
		'y' in raw &&
		'z' in raw
	const isArrayVector =
		Array.isArray(raw) && raw.length === 3 && raw.every((c) => typeof c === 'number')
	if (isObjectVector || isArrayVector) {
		const vector = components3(raw, `${label} direction`)
		if (!(length3(vector) > 1e-15))
			throw new Error(`surfacePatch: ${label} direction must be a non-zero vector`)
		return { single: true, vector }
	}
	if (!Array.isArray(raw) || raw.length === 0)
		throw new Error(
			`surfacePatch: ${label} direction must be a 3D vector or non-empty array of 3D vectors`
		)
	const vectors = raw.map((entry, index) => {
		const vector = components3(entry, `${label} direction[${index}]`)
		if (!(length3(vector) > 1e-15))
			throw new Error(`surfacePatch: ${label} direction[${index}] must be a non-zero vector`)
		return vector
	})
	return { single: false, vectors }
}

function parseTangent(
	raw: unknown,
	side: string,
	defaultAngleTolerance: number
): TangentConstraint | undefined {
	if (raw === undefined) return undefined
	if (!raw || typeof raw !== 'object' || Array.isArray(raw))
		throw new Error(`surfacePatch: tangents.${side} must be an object`)
	const entry = raw as {
		surface?: unknown
		neighbor?: unknown
		direction?: unknown
		angleTolerance?: unknown
	}
	const surfaceRaw = entry.surface ?? entry.neighbor
	const hasSurface = surfaceRaw !== undefined
	const hasDirection = entry.direction !== undefined
	if (hasSurface === hasDirection)
		throw new Error(
			`surfacePatch: tangents.${side} must specify either an adjacent surface or direction (exactly one)`
		)
	let surface: MeshBase | undefined
	if (hasSurface) {
		if (!isMeshLike(surfaceRaw) || (surfaceRaw as MeshBase).faces.length === 0)
			throw new Error(`surfacePatch: tangents.${side} surface must be a mesh with faces`)
		surface = surfaceRaw as MeshBase
	}
	const direction = hasDirection
		? parseDirectionInput(entry.direction, `tangents.${side}`)
		: undefined
	const angleTolerance = parseNonNegative(
		entry.angleTolerance,
		`tangents.${side}.angleTolerance`,
		defaultAngleTolerance
	)
	return { side, surface, direction, angleTolerance }
}

function parseTangents(
	raw: unknown,
	canonicalSides: readonly string[],
	defaultAngleTolerance: number
): Record<string, TangentConstraint | undefined> {
	const result: Record<string, TangentConstraint | undefined> = {}
	if (raw === undefined) return result
	const alias: Record<string, string> =
		canonicalSides[0] === 'first'
			? { first: 'first', start: 'first', second: 'second', end: 'second' }
			: { bottom: 'bottom', right: 'right', top: 'top', left: 'left' }
	if (Array.isArray(raw)) {
		if (raw.length !== canonicalSides.length)
			throw new Error(
				`surfacePatch: tangents array must have ${canonicalSides.length} entries (got ${raw.length})`
			)
		for (let i = 0; i < canonicalSides.length; i++) {
			const parsed = parseTangent(raw[i], canonicalSides[i], defaultAngleTolerance)
			if (parsed) result[canonicalSides[i]] = parsed
		}
		return result
	}
	if (!raw || typeof raw !== 'object')
		throw new Error('surfacePatch: tangents must be an object or array')
	for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
		if (value === undefined) continue
		const canonical = alias[key]
		if (!canonical)
			throw new Error(
				`surfacePatch: unknown tangent side "${key}" (expected ${canonicalSides.join(', ')})`
			)
		if (result[canonical])
			throw new Error(`surfacePatch: tangents.${canonical} is specified more than once`)
		const parsed = parseTangent(value, canonical, defaultAngleTolerance)
		if (parsed) result[canonical] = parsed
	}
	return result
}

interface ParsedBoundaries {
	kind: 'ruled' | 'network'
	curves: {
		name: string
		points: V3[]
		reversed: boolean
		gridStartCorner?: number
		gridEndCorner?: number
	}[]
}

function resolveBoundaries(options: SurfacePatchOptions): ParsedBoundaries {
	const raw = options.boundaries ?? options.curves
	if (raw !== undefined) {
		if (Array.isArray(raw)) {
			if (raw.length === 2) {
				return {
					kind: 'ruled',
					curves: [
						{ name: 'first', points: parseCurve(raw[0], 'boundary first'), reversed: false },
						{ name: 'second', points: parseCurve(raw[1], 'boundary second'), reversed: false },
					],
				}
			}
			if (raw.length === 4) {
				return {
					kind: 'network',
					curves: [
						{
							name: 'bottom',
							points: parseCurve(raw[0], 'boundary bottom'),
							reversed: false,
							gridStartCorner: 0,
							gridEndCorner: 1,
						},
						{
							name: 'right',
							points: parseCurve(raw[1], 'boundary right'),
							reversed: false,
							gridStartCorner: 1,
							gridEndCorner: 2,
						},
						{
							name: 'top',
							points: parseCurve(raw[2], 'boundary top'),
							reversed: true,
							gridStartCorner: 3,
							gridEndCorner: 2,
						},
						{
							name: 'left',
							points: parseCurve(raw[3], 'boundary left'),
							reversed: true,
							gridStartCorner: 0,
							gridEndCorner: 3,
						},
					],
				}
			}
			throw new Error(
				`surfacePatch: boundaries must contain 2 curves (ruled) or 4 curves (boundary network); got ${raw.length}`
			)
		}
		if (raw && typeof raw === 'object') {
			const obj = raw as Record<string, unknown>
			const hasFirst = obj.first !== undefined || obj.second !== undefined
			if (hasFirst) {
				if (obj.first === undefined || obj.second === undefined)
					throw new Error(
						'surfacePatch: ruled boundaries object requires both first and second curves'
					)
				return {
					kind: 'ruled',
					curves: [
						{ name: 'first', points: parseCurve(obj.first, 'boundary first'), reversed: false },
						{ name: 'second', points: parseCurve(obj.second, 'boundary second'), reversed: false },
					],
				}
			}
			const keys = ['bottom', 'right', 'top', 'left'] as const
			for (const key of keys)
				if (obj[key] === undefined)
					throw new Error(`surfacePatch: boundary network is missing ${key}`)
			return {
				kind: 'network',
				curves: [
					{
						name: 'bottom',
						points: parseCurve(obj.bottom, 'boundary bottom'),
						reversed: false,
						gridStartCorner: 0,
						gridEndCorner: 1,
					},
					{
						name: 'right',
						points: parseCurve(obj.right, 'boundary right'),
						reversed: false,
						gridStartCorner: 1,
						gridEndCorner: 2,
					},
					{
						name: 'top',
						points: parseCurve(obj.top, 'boundary top'),
						reversed: false,
						gridStartCorner: 3,
						gridEndCorner: 2,
					},
					{
						name: 'left',
						points: parseCurve(obj.left, 'boundary left'),
						reversed: false,
						gridStartCorner: 0,
						gridEndCorner: 3,
					},
				],
			}
		}
		throw new Error('surfacePatch: boundaries must be an array or named boundary object')
	}
	const hasNetworkTopLevel =
		options.bottom !== undefined ||
		options.right !== undefined ||
		options.top !== undefined ||
		options.left !== undefined
	if (hasNetworkTopLevel) {
		const keys = ['bottom', 'right', 'top', 'left'] as const
		for (const key of keys)
			if (options[key] === undefined)
				throw new Error(`surfacePatch: boundary network is missing ${key}`)
		return {
			kind: 'network',
			curves: [
				{
					name: 'bottom',
					points: parseCurve(options.bottom, 'boundary bottom'),
					reversed: false,
					gridStartCorner: 0,
					gridEndCorner: 1,
				},
				{
					name: 'right',
					points: parseCurve(options.right, 'boundary right'),
					reversed: false,
					gridStartCorner: 1,
					gridEndCorner: 2,
				},
				{
					name: 'top',
					points: parseCurve(options.top, 'boundary top'),
					reversed: false,
					gridStartCorner: 3,
					gridEndCorner: 2,
				},
				{
					name: 'left',
					points: parseCurve(options.left, 'boundary left'),
					reversed: false,
					gridStartCorner: 0,
					gridEndCorner: 3,
				},
			],
		}
	}
	if (options.first !== undefined || options.second !== undefined) {
		if (options.first === undefined || options.second === undefined)
			throw new Error('surfacePatch: ruled patch requires both first and second curves')
		return {
			kind: 'ruled',
			curves: [
				{ name: 'first', points: parseCurve(options.first, 'boundary first'), reversed: false },
				{ name: 'second', points: parseCurve(options.second, 'boundary second'), reversed: false },
			],
		}
	}
	throw new Error(
		'surfacePatch: expected 2 or 4 boundary curves via boundaries, curves, or named sides'
	)
}

function closestPointOnTriangle(p: V3, a: V3, b: V3, c: V3): V3 {
	const ab = sub3(b, a)
	const ac = sub3(c, a)
	const ap = sub3(p, a)
	const d1 = dot3(ab, ap)
	const d2 = dot3(ac, ap)
	if (d1 <= 0 && d2 <= 0) return a
	const bp = sub3(p, b)
	const d3 = dot3(ab, bp)
	const d4 = dot3(ac, bp)
	if (d3 >= 0 && d4 <= d3) return b
	const vc = d1 * d4 - d3 * d2
	if (vc <= 0 && d1 >= 0 && d3 <= 0) {
		const v = d1 / (d1 - d3)
		return add3(a, scale3(ab, v))
	}
	const cp = sub3(p, c)
	const d5 = dot3(ab, cp)
	const d6 = dot3(ac, cp)
	if (d6 >= 0 && d5 <= d6) return c
	const vb = d5 * d2 - d1 * d6
	if (vb <= 0 && d2 >= 0 && d6 <= 0) {
		const w = d2 / (d2 - d6)
		return add3(a, scale3(ac, w))
	}
	const va = d3 * d6 - d5 * d4
	if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
		const w = (d4 - d3) / (d4 - d3 + (d5 - d6))
		return add3(b, scale3(sub3(c, b), w))
	}
	const denom = 1 / (va + vb + vc)
	const v = vb * denom
	const w = vc * denom
	return add3(a, add3(scale3(ab, v), scale3(ac, w)))
}

interface NeighborTriangle {
	a: V3
	b: V3
	c: V3
	normal: V3
	area: number
}

interface PreparedNeighbor {
	triangles: NeighborTriangle[]
	scale: number
}

function prepareNeighbor(surface: MeshBase): PreparedNeighbor {
	const triangles: NeighborTriangle[] = []
	const min: V3 = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY]
	const max: V3 = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY]
	const vectors = surface.vectors
	for (const vector of vectors) {
		const point: V3 = [vector[0], vector[1], vector[2]]
		for (let axis = 0; axis < 3; axis++) {
			if (point[axis] < min[axis]) min[axis] = point[axis]
			if (point[axis] > max[axis]) max[axis] = point[axis]
		}
	}
	for (const face of surface.faces) {
		const av = vectors[face[0]]
		const bv = vectors[face[1]]
		const cv = vectors[face[2]]
		if (!av || !bv || !cv) continue
		const a: V3 = [av[0], av[1], av[2]]
		const b: V3 = [bv[0], bv[1], bv[2]]
		const c: V3 = [cv[0], cv[1], cv[2]]
		const raw = cross3(sub3(b, a), sub3(c, a))
		const len = length3(raw)
		if (!(len > 0) || !Number.isFinite(len)) continue
		triangles.push({ a, b, c, normal: scale3(raw, 1 / len), area: len / 2 })
	}
	if (!triangles.length)
		throw new Error('surfacePatch: adjacent tangent surface has no non-degenerate triangles')
	const diagonal = dist3(min, max)
	return { triangles, scale: diagonal > 0 ? diagonal : 1 }
}

function neighborNormalAt(prepared: PreparedNeighbor, point: V3): V3 {
	let minD2 = Number.POSITIVE_INFINITY
	const distances = new Array<number>(prepared.triangles.length)
	for (let i = 0; i < prepared.triangles.length; i++) {
		const tri = prepared.triangles[i]
		const closest = closestPointOnTriangle(point, tri.a, tri.b, tri.c)
		const d2 = distSq3(point, closest)
		distances[i] = d2
		if (d2 < minD2) minD2 = d2
	}
	const minDist = Math.sqrt(minD2)
	const contactTol = Math.max(1e-9, prepared.scale * 1e-9)
	const threshold = minDist + contactTol
	const sum: V3 = [0, 0, 0]
	for (let i = 0; i < prepared.triangles.length; i++) {
		if (Math.sqrt(distances[i]) <= threshold) {
			const tri = prepared.triangles[i]
			sum[0] += tri.normal[0] * tri.area
			sum[1] += tri.normal[1] * tri.area
			sum[2] += tri.normal[2] * tri.area
		}
	}
	if (!(length3(sum) > 1e-15)) {
		let nearest = prepared.triangles[0]
		let nearestD2 = Number.POSITIVE_INFINITY
		for (let i = 0; i < prepared.triangles.length; i++) {
			if (distances[i] < nearestD2) {
				nearestD2 = distances[i]
				nearest = prepared.triangles[i]
			}
		}
		return nearest.normal
	}
	return normalize3(sum, 'adjacent surface normal')
}

function findStationIndex(stations: readonly number[], param: number): number {
	let best = 0
	let bestDiff = Number.POSITIVE_INFINITY
	for (let i = 0; i < stations.length; i++) {
		const diff = Math.abs(stations[i] - param)
		if (diff < bestDiff) {
			bestDiff = diff
			best = i
		}
	}
	if (bestDiff > 1e-6) throw new Error(`surfacePatch: internal station lookup failed at ${param}`)
	return best
}

function sampleArray(values: readonly V3[], stations: readonly number[], t: number): V3 {
	const segments = stations.length - 1
	if (t <= stations[0]) return [...values[0]] as V3
	if (t >= stations[segments]) return [...values[segments]] as V3
	let low = 0
	let high = segments
	while (low + 1 < high) {
		const mid = (low + high) >> 1
		if (stations[mid] <= t) low = mid
		else high = mid
	}
	const span = stations[low + 1] - stations[low]
	const f = span > 0 ? (t - stations[low]) / span : 0
	return lerp3(values[low], values[low + 1], f)
}

function resolveSideDirections(
	constraint: TangentConstraint,
	side: string,
	inputCount: number,
	gridParams: readonly number[],
	reversed: boolean
): V3[] {
	const direction = constraint.direction!
	if (direction.single) {
		const unit = normalize3(direction.vector!, `tangents.${side} direction`)
		return gridParams.map(() => unit)
	}
	const source = direction.vectors!.map((vector, index) =>
		normalize3(vector, `tangents.${side} direction[${index}]`)
	)
	if (source.length === 1) return gridParams.map(() => source[0])
	if (source.length === gridParams.length && source.length !== inputCount)
		return source.map((vector) => vector)
	if (source.length !== inputCount)
		throw new Error(
			`surfacePatch: tangents.${side} direction has ${source.length} vectors; expected 1, ${inputCount} input samples, or ${gridParams.length} grid samples`
		)
	return gridParams.map((gridParam) => {
		const inputParam = reversed ? 1 - gridParam : gridParam
		const x = inputParam * (source.length - 1)
		const index = Math.min(source.length - 2, Math.max(0, Math.floor(x)))
		if (source.length === 1) return source[0]
		if (index < 0) return source[0]
		if (x >= source.length - 1) return source[source.length - 1]
		const f = x - index
		return normalize3(
			lerp3(source[index], source[index + 1], f),
			`tangents.${side} interpolated direction`
		)
	})
}

function constrainCandidate(
	p: V3,
	q: V3,
	direction: V3 | undefined,
	normal: V3 | undefined,
	fallbackTangent: V3 | undefined
): V3 {
	const w = sub3(q, p)
	const h = length3(w)
	if (!(h > 1e-15)) return q
	let target: V3 | undefined
	if (direction) {
		target = direction
	} else if (normal) {
		let projected = sub3(w, scale3(normal, dot3(w, normal)))
		let projectedLength = length3(projected)
		if (projectedLength <= 1e-12 * h && fallbackTangent) {
			const fallback = cross3(normal, fallbackTangent)
			const fallbackLength = length3(fallback)
			if (fallbackLength > 1e-12) {
				projected = fallback
				projectedLength = fallbackLength
			}
		}
		if (projectedLength > 1e-12) target = scale3(projected, 1 / projectedLength)
	}
	if (!target) return q
	return add3(p, scale3(target, h))
}

function boundaryTangentAt(values: readonly V3[], index: number): V3 {
	if (values.length < 2) return [1, 0, 0]
	const before = values[Math.max(0, index - 1)]
	const after = values[Math.min(values.length - 1, index + 1)]
	const tangent = sub3(after, before)
	return length3(tangent) > 1e-15 ? normalize3(tangent, 'boundary tangent') : [1, 0, 0]
}

function edgeKey(a: number, b: number): string {
	return a < b ? `${a}:${b}` : `${b}:${a}`
}

function facePlaneNormal(a: Vector3, b: Vector3, c: Vector3): V3 {
	const av: V3 = [a[0], a[1], a[2]]
	const bv: V3 = [b[0], b[1], b[2]]
	const cv: V3 = [c[0], c[1], c[2]]
	const raw = cross3(sub3(bv, av), sub3(cv, av))
	const len = length3(raw)
	if (!(len > 0)) throw new Error('surfacePatch: patch produced a degenerate triangle')
	return scale3(raw, 1 / len)
}

function buildFaceEdges(
	faces: readonly (readonly [number, number, number])[],
	vectors: readonly Vector3[]
): Map<string, V3[]> {
	const map = new Map<string, V3[]>()
	for (const face of faces) {
		const normal = facePlaneNormal(vectors[face[0]], vectors[face[1]], vectors[face[2]])
		for (let i = 0; i < 3; i++) {
			const a = face[i]
			const b = face[(i + 1) % 3]
			const key = edgeKey(a, b)
			const list = map.get(key)
			if (list) list.push(normal)
			else map.set(key, [normal])
		}
	}
	return map
}

function angleBetweenPlanes(actual: V3, expected: V3): number {
	const crossLength = length3(cross3(actual, expected))
	const dot = Math.abs(dot3(actual, expected))
	return Math.atan2(crossLength, dot)
}

interface TangentEvaluationSide {
	side: string
	constraint: TangentConstraint
	points: readonly V3[]
	stations: readonly number[]
	gridParams: readonly number[]
	boundaryEdgeIndices: readonly (readonly [number, number])[]
	directions?: V3[]
	reversed: boolean
}

function evaluateTangentError(
	spec: TangentEvaluationSide,
	edgeNormals: Map<string, V3[]>,
	neighbors: Map<MeshBase, PreparedNeighbor>
): number {
	let maxAngle = 0
	for (let k = 0; k < spec.boundaryEdgeIndices.length; k++) {
		const [a, b] = spec.boundaryEdgeIndices[k]
		const normals = edgeNormals.get(edgeKey(a, b))
		if (!normals || !normals.length)
			throw new Error(`surfacePatch: boundary edge ${spec.side}[${k}] has no adjacent face`)
		const actual = normals[0]
		let expected: V3
		if (spec.constraint.surface) {
			const prepared =
				neighbors.get(spec.constraint.surface) ?? prepareNeighbor(spec.constraint.surface)
			neighbors.set(spec.constraint.surface, prepared)
			const p0 = spec.points[k]
			const p1 = spec.points[k + 1]
			const mid = scale3(add3(p0, p1), 0.5)
			expected = neighborNormalAt(prepared, mid)
		} else {
			const dirs = spec.directions!
			const p0 = spec.points[k]
			const p1 = spec.points[k + 1]
			const edgeVector = sub3(p1, p0)
			let dMid = add3(dirs[k], dirs[k + 1])
			if (!(length3(dMid) > 1e-15)) dMid = dirs[k]
			dMid = normalize3(dMid, `tangents.${spec.side} direction at edge ${k}`)
			const raw = cross3(edgeVector, dMid)
			if (!(length3(raw) > 1e-15))
				throw new Error(
					`surfacePatch: tangents.${spec.side} direction is parallel to boundary edge ${k}`
				)
			expected = normalize3(raw, `tangents.${spec.side} expected normal`)
		}
		const angle = angleBetweenPlanes(actual, expected)
		if (angle > maxAngle) maxAngle = angle
	}
	return maxAngle
}

function makeResult(
	kind: 'ruled' | 'boundary-network',
	faces: [number, number, number][],
	vectors: Vector3[],
	sides: string[],
	tolerance: number,
	angleTolerance: number,
	boundaries: SurfacePatchBoundaryReport[],
	cornerGaps: SurfacePatchCornerGap[],
	flip: boolean
): SurfacePatchResult {
	const finalFaces = flip ? faces.map(([a, b, c]) => [a, c, b] as [number, number, number]) : faces
	const mesh = MeshBase.preservingTopology(finalFaces, vectors)
	const boundaryError = boundaries.reduce((max, entry) => Math.max(max, entry.maxPositionError), 0)
	const tangentError = boundaries.reduce((max, entry) => Math.max(max, entry.maxTangentError), 0)
	const tolerancesOk =
		boundaryError <= tolerance + 1e-12 &&
		boundaries.every((entry) => entry.maxTangentError <= entry.angleTolerance + 1e-12)
	return {
		mesh,
		report: {
			ok: tolerancesOk && cornerGaps.length === 0,
			kind,
			sides,
			tolerance,
			angleTolerance,
			boundaryError,
			tangentError,
			boundaries,
			cornerGaps,
			vertices: vectors.length,
			triangles: finalFaces.length,
		},
	}
}

function buildRuled(
	curves: ParsedBoundaries['curves'],
	segments: { u?: number; v?: number },
	tangents: Record<string, TangentConstraint | undefined>,
	tolerance: number,
	angleTolerance: number,
	flip: boolean
): SurfacePatchResult {
	const first = curves[0]
	const second = curves[1]
	const firstParams = curveParams(first.points.length)
	const secondParams = curveParams(second.points.length)
	let uStations = uniqueParams([...firstParams, ...secondParams])
	if (segments.u !== undefined) uStations = addUniformParams(uStations, segments.u)
	const tangentFirst = tangents.first
	const tangentSecond = tangents.second
	let vIntervals = 1
	if (tangentFirst && tangentSecond) vIntervals = 3
	else if (tangentFirst || tangentSecond) vIntervals = 2
	if (segments.v !== undefined) vIntervals = Math.max(vIntervals, segments.v)
	const vStations = uniqueParams(Array.from({ length: vIntervals + 1 }, (_, k) => k / vIntervals))
	const nu = uStations.length - 1
	const nv = vStations.length - 1

	const firstRow = uStations.map((u) => evalCurve(first.points, u))
	const secondRow = uStations.map((u) => evalCurve(second.points, u))
	const grid: V3[][] = []
	for (let j = 0; j <= nv; j++) {
		const v = vStations[j]
		const row: V3[] = []
		for (let i = 0; i <= nu; i++) row.push(lerp3(firstRow[i], secondRow[i], v))
		grid.push(row)
	}

	const neighbors = new Map<MeshBase, PreparedNeighbor>()
	const adjustments = new Map<string, { base: V3; sum: V3; count: number }>()
	const addAdjustment = (i: number, j: number, candidate: V3) => {
		const key = `${i}:${j}`
		const base = grid[j][i]
		const entry = adjustments.get(key) ?? { base, sum: [0, 0, 0] as V3, count: 0 }
		const delta = sub3(candidate, base)
		entry.sum = add3(entry.sum, delta)
		entry.count += 1
		adjustments.set(key, entry)
	}
	const applySide = (
		sideName: 'first' | 'second',
		constraint: TangentConstraint,
		boundaryValues: V3[],
		rowIndex: number
	) => {
		const directions = constraint.direction
			? resolveSideDirections(
					constraint,
					sideName,
					sideName === 'first' ? first.points.length : second.points.length,
					uStations,
					false
				)
			: undefined
		let prepared: PreparedNeighbor | undefined
		if (constraint.surface) {
			prepared = neighbors.get(constraint.surface) ?? prepareNeighbor(constraint.surface)
			neighbors.set(constraint.surface, prepared)
		}
		for (let i = 0; i <= nu; i++) {
			const p = boundaryValues[i]
			const base = grid[rowIndex][i]
			const fallback = boundaryTangentAt(boundaryValues, i)
			const normal = prepared ? neighborNormalAt(prepared, p) : undefined
			const candidate = constrainCandidate(p, base, directions?.[i], normal, fallback)
			addAdjustment(i, rowIndex, candidate)
		}
	}
	if (tangentFirst) applySide('first', tangentFirst, firstRow, 1)
	if (tangentSecond) applySide('second', tangentSecond, secondRow, nv - 1)
	for (const [key, entry] of adjustments) {
		const [iText, jText] = key.split(':')
		const i = Number(iText)
		const j = Number(jText)
		grid[j][i] = add3(entry.base, scale3(entry.sum, 1 / entry.count))
	}

	const vectors: Vector3[] = []
	const index = (i: number, j: number) => j * (nu + 1) + i
	for (let j = 0; j <= nv; j++)
		for (let i = 0; i <= nu; i++) {
			const p = grid[j][i]
			vectors.push(new Vector3(p[0], p[1], p[2]))
		}
	const faces: [number, number, number][] = []
	for (let j = 0; j < nv; j++) {
		for (let i = 0; i < nu; i++) {
			const a = index(i, j)
			const b = index(i + 1, j)
			const c = index(i + 1, j + 1)
			const d = index(i, j + 1)
			facePlaneNormal(vectors[a], vectors[b], vectors[c])
			facePlaneNormal(vectors[a], vectors[c], vectors[d])
			faces.push([a, b, c], [a, c, d])
		}
	}
	const edgeNormals = buildFaceEdges(faces, vectors)
	const boundaryReports: SurfacePatchBoundaryReport[] = []
	const boundarySpecs: {
		side: 'first' | 'second'
		points: V3[]
		boundaryValues: V3[]
		edgeIndices: [number, number][]
		constraint?: TangentConstraint
	}[] = [
		{
			side: 'first',
			points: first.points,
			boundaryValues: firstRow,
			edgeIndices: Array.from({ length: nu }, (_, i) => [index(i, 0), index(i + 1, 0)]),
			constraint: tangentFirst,
		},
		{
			side: 'second',
			points: second.points,
			boundaryValues: secondRow,
			edgeIndices: Array.from({ length: nu }, (_, i) => [index(i, nv), index(i + 1, nv)]),
			constraint: tangentSecond,
		},
	]
	for (const spec of boundarySpecs) {
		let maxPositionError = 0
		for (let k = 0; k < spec.points.length; k++) {
			const param = k / (spec.points.length - 1)
			const stationIndex = findStationIndex(uStations, param)
			const error = dist3(spec.boundaryValues[stationIndex], spec.points[k])
			if (error > maxPositionError) maxPositionError = error
		}
		let maxTangentError = 0
		if (spec.constraint) {
			const directions = spec.constraint.direction
				? resolveSideDirections(spec.constraint, spec.side, spec.points.length, uStations, false)
				: undefined
			maxTangentError = evaluateTangentError(
				{
					side: spec.side,
					constraint: spec.constraint,
					points: spec.boundaryValues,
					stations: uStations,
					gridParams: uStations,
					boundaryEdgeIndices: spec.edgeIndices,
					directions,
					reversed: false,
				},
				edgeNormals,
				neighbors
			)
		}
		boundaryReports.push({
			side: spec.side,
			samples: spec.points.length,
			constrained: !!spec.constraint,
			maxPositionError,
			maxTangentError,
			angleTolerance: spec.constraint?.angleTolerance ?? angleTolerance,
		})
	}
	return makeResult(
		'ruled',
		faces,
		vectors,
		['first', 'second'],
		tolerance,
		angleTolerance,
		boundaryReports,
		[],
		flip
	)
}

function reversedPoints(points: readonly V3[]): V3[] {
	return points.slice().reverse()
}

function buildNetwork(
	curves: ParsedBoundaries['curves'],
	segments: { u?: number; v?: number },
	tangents: Record<string, TangentConstraint | undefined>,
	tolerance: number,
	angleTolerance: number,
	flip: boolean
): SurfacePatchResult {
	const byName = new Map(curves.map((curve) => [curve.name, curve]))
	const names = ['bottom', 'right', 'top', 'left'] as const
	const sides = names.map((name) => byName.get(name)!) as typeof curves
	// Internal grid parameter directions: bottom/top along +u, left/right along +v.
	const grids = sides.map((side) => {
		const points = side.reversed ? reversedPoints(side.points) : side.points
		return { name: side.name, points, reversed: side.reversed }
	})
	const [bottom, right, top, left] = grids

	const cornerGaps: SurfacePatchCornerGap[] = []
	const match = [false, false, false, false]
	const canonical: (V3 | undefined)[] = [undefined, undefined, undefined, undefined]
	const endpoints = {
		bottomStart: evalCurve(bottom.points, 0),
		bottomEnd: evalCurve(bottom.points, 1),
		rightStart: evalCurve(right.points, 0),
		rightEnd: evalCurve(right.points, 1),
		topStart: evalCurve(top.points, 0),
		topEnd: evalCurve(top.points, 1),
		leftStart: evalCurve(left.points, 0),
		leftEnd: evalCurve(left.points, 1),
	}
	const cornerPairs: {
		corner: number
		sides: [string, string]
		first: V3
		second: V3
	}[] = [
		{
			corner: 0,
			sides: ['left', 'bottom'],
			first: endpoints.leftStart,
			second: endpoints.bottomStart,
		},
		{
			corner: 1,
			sides: ['bottom', 'right'],
			first: endpoints.bottomEnd,
			second: endpoints.rightStart,
		},
		{ corner: 2, sides: ['right', 'top'], first: endpoints.rightEnd, second: endpoints.topEnd },
		{ corner: 3, sides: ['top', 'left'], first: endpoints.topStart, second: endpoints.leftEnd },
	]
	for (const pair of cornerPairs) {
		const gap = dist3(pair.first, pair.second)
		if (gap > tolerance) {
			cornerGaps.push({
				corner: pair.corner,
				sides: pair.sides,
				first: pair.first,
				second: pair.second,
				gap,
			})
		} else {
			match[pair.corner] = true
			canonical[pair.corner] = scale3(add3(pair.first, pair.second), 0.5)
		}
	}

	const cornerStart: Record<string, number> = { bottom: 0, right: 1, top: 3, left: 0 }
	const cornerEnd: Record<string, number> = { bottom: 1, right: 2, top: 2, left: 3 }
	void cornerStart
	void cornerEnd

	const tangentBottom = tangents.bottom
	const tangentRight = tangents.right
	const tangentTop = tangents.top
	const tangentLeft = tangents.left
	const anyTangent = !!(tangentBottom || tangentRight || tangentTop || tangentLeft)
	let uStations = uniqueParams([
		...curveParams(bottom.points.length),
		...curveParams(top.points.length),
	])
	let vStations = uniqueParams([
		...curveParams(right.points.length),
		...curveParams(left.points.length),
	])
	if (segments.u !== undefined) uStations = addUniformParams(uStations, segments.u)
	if (segments.v !== undefined) vStations = addUniformParams(vStations, segments.v)
	if (anyTangent) {
		let needU = 1
		let needV = 1
		if (tangentBottom || tangentTop) {
			needV = Math.max(needV, 2)
			needU = Math.max(needU, 2)
		}
		if (tangentLeft || tangentRight) {
			needU = Math.max(needU, 2)
			needV = Math.max(needV, 2)
		}
		if (tangentBottom && tangentTop) needV = Math.max(needV, 3)
		if (tangentLeft && tangentRight) needU = Math.max(needU, 3)
		uStations = ensureIntervals(uStations, needU)
		vStations = ensureIntervals(vStations, needV)
	}
	const nu = uStations.length - 1
	const nv = vStations.length - 1

	const sideGridEval = (
		side: (typeof grids)[number],
		param: number,
		startCorner: number,
		endCorner: number
	): V3 => {
		if (param <= 0 && match[startCorner] && canonical[startCorner])
			return [...canonical[startCorner]!] as V3
		if (param >= 1 && match[endCorner] && canonical[endCorner])
			return [...canonical[endCorner]!] as V3
		return evalCurve(side.points, param)
	}
	const bottomValues = uStations.map((u) => sideGridEval(bottom, u, 0, 1))
	const topValues = uStations.map((u) => sideGridEval(top, u, 3, 2))
	const leftValues = vStations.map((v) => sideGridEval(left, v, 0, 3))
	const rightValues = vStations.map((v) => sideGridEval(right, v, 1, 2))

	const cornerValue = (corner: number, first: V3, second: V3): V3 => {
		if (match[corner] && canonical[corner]) return [...canonical[corner]!] as V3
		return scale3(add3(first, second), 0.5)
	}
	const c00 = cornerValue(0, bottomValues[0], leftValues[0])
	const c10 = cornerValue(1, bottomValues[nu], rightValues[0])
	const c11 = cornerValue(2, rightValues[nv], topValues[nu])
	const c01 = cornerValue(3, topValues[0], leftValues[nv])

	const grid: V3[][] = []
	for (let j = 0; j <= nv; j++) {
		const row: V3[] = []
		for (let i = 0; i <= nu; i++) row.push([0, 0, 0])
		grid.push(row)
	}
	for (let i = 0; i <= nu; i++) {
		grid[0][i] = [...bottomValues[i]] as V3
		grid[nv][i] = [...topValues[i]] as V3
	}
	for (let j = 0; j <= nv; j++) {
		grid[j][0] = [...leftValues[j]] as V3
		grid[j][nu] = [...rightValues[j]] as V3
	}
	for (let j = 1; j < nv; j++) {
		const v = vStations[j]
		for (let i = 1; i < nu; i++) {
			const u = uStations[i]
			const b = sampleArray(bottomValues, uStations, u)
			const t = sampleArray(topValues, uStations, u)
			const l = sampleArray(leftValues, vStations, v)
			const r = sampleArray(rightValues, vStations, v)
			const blended: V3 = [0, 0, 0]
			for (let axis = 0; axis < 3; axis++) {
				blended[axis] =
					(1 - v) * b[axis] +
					v * t[axis] +
					(1 - u) * l[axis] +
					u * r[axis] -
					((1 - u) * (1 - v) * c00[axis] +
						u * (1 - v) * c10[axis] +
						u * v * c11[axis] +
						(1 - u) * v * c01[axis])
			}
			grid[j][i] = blended
		}
	}

	const neighbors = new Map<MeshBase, PreparedNeighbor>()
	const adjustments = new Map<string, { base: V3; sum: V3; count: number }>()
	const addAdjustment = (i: number, j: number, candidate: V3) => {
		const key = `${i}:${j}`
		const base = grid[j][i]
		const entry = adjustments.get(key) ?? { base, sum: [0, 0, 0] as V3, count: 0 }
		const delta = sub3(candidate, base)
		entry.sum = add3(entry.sum, delta)
		entry.count += 1
		adjustments.set(key, entry)
	}
	const applyNetworkSide = (
		sideName: 'bottom' | 'right' | 'top' | 'left',
		constraint: TangentConstraint,
		boundaryValues: V3[],
		params: number[],
		reversed: boolean,
		mode: 'row' | 'column',
		first: number,
		second: number
	) => {
		const inputCount =
			sideName === 'bottom'
				? bottom.points.length
				: sideName === 'right'
					? right.points.length
					: sideName === 'top'
						? top.points.length
						: left.points.length
		const directions = constraint.direction
			? resolveSideDirections(constraint, sideName, inputCount, params, reversed)
			: undefined
		let prepared: PreparedNeighbor | undefined
		if (constraint.surface) {
			prepared = neighbors.get(constraint.surface) ?? prepareNeighbor(constraint.surface)
			neighbors.set(constraint.surface, prepared)
		}
		if (mode === 'row') {
			const j = first
			for (let i = second; i <= nu - second; i++) {
				const p = boundaryValues[i]
				const base = grid[j][i]
				const fallback = boundaryTangentAt(boundaryValues, i)
				const normal = prepared ? neighborNormalAt(prepared, p) : undefined
				const candidate = constrainCandidate(p, base, directions?.[i], normal, fallback)
				addAdjustment(i, j, candidate)
			}
		} else {
			const i = first
			for (let j = second; j <= nv - second; j++) {
				const p = boundaryValues[j]
				const base = grid[j][i]
				const fallback = boundaryTangentAt(boundaryValues, j)
				const normal = prepared ? neighborNormalAt(prepared, p) : undefined
				const candidate = constrainCandidate(p, base, directions?.[j], normal, fallback)
				addAdjustment(i, j, candidate)
			}
		}
	}
	if (tangentBottom)
		applyNetworkSide('bottom', tangentBottom, bottomValues, uStations, bottom.reversed, 'row', 1, 1)
	if (tangentTop)
		applyNetworkSide('top', tangentTop, topValues, uStations, top.reversed, 'row', nv - 1, 1)
	if (tangentLeft)
		applyNetworkSide('left', tangentLeft, leftValues, vStations, left.reversed, 'column', 1, 1)
	if (tangentRight)
		applyNetworkSide(
			'right',
			tangentRight,
			rightValues,
			vStations,
			right.reversed,
			'column',
			nu - 1,
			1
		)
	for (const [key, entry] of adjustments) {
		const [iText, jText] = key.split(':')
		const i = Number(iText)
		const j = Number(jText)
		grid[j][i] = add3(entry.base, scale3(entry.sum, 1 / entry.count))
	}

	const vectors: Vector3[] = []
	const addVertex = (p: V3): number => {
		vectors.push(new Vector3(p[0], p[1], p[2]))
		return vectors.length - 1
	}
	const cornerIndices: (number | undefined)[] = [undefined, undefined, undefined, undefined]
	for (let k = 0; k < 4; k++)
		if (match[k] && canonical[k]) cornerIndices[k] = addVertex(canonical[k]!)
	const buildSideIndices = (
		values: readonly V3[],
		startCorner: number,
		endCorner: number
	): number[] => {
		const indices = new Array<number>(values.length)
		for (let k = 0; k < values.length; k++) {
			if (k === 0 && match[startCorner] && cornerIndices[startCorner] !== undefined)
				indices[k] = cornerIndices[startCorner]!
			else if (
				k === values.length - 1 &&
				match[endCorner] &&
				cornerIndices[endCorner] !== undefined
			)
				indices[k] = cornerIndices[endCorner]!
			else indices[k] = addVertex(values[k])
		}
		return indices
	}
	const bottomIdx = buildSideIndices(bottomValues, 0, 1)
	const rightIdx = buildSideIndices(rightValues, 1, 2)
	const topIdx = buildSideIndices(topValues, 3, 2)
	const leftIdx = buildSideIndices(leftValues, 0, 3)
	const interiorIdx: number[][] = []
	for (let i = 0; i <= nu; i++) interiorIdx.push(new Array<number>(nv + 1))
	for (let j = 1; j < nv; j++)
		for (let i = 1; i < nu; i++) interiorIdx[i][j] = addVertex(grid[j][i])

	const cornerIndex = (corner: number): number => {
		if (cornerIndices[corner] !== undefined) return cornerIndices[corner]!
		throw new Error(`surfacePatch: internal missing corner ${corner}`)
	}
	const gridVertex = (i: number, j: number): number => {
		if (i === 0 && j === 0) return match[0] ? cornerIndex(0) : bottomIdx[0]
		if (i === nu && j === 0) return match[1] ? cornerIndex(1) : bottomIdx[nu]
		if (i === nu && j === nv) return match[2] ? cornerIndex(2) : topIdx[nu]
		if (i === 0 && j === nv) return match[3] ? cornerIndex(3) : topIdx[0]
		if (j === 0) return bottomIdx[i]
		if (j === nv) return topIdx[i]
		if (i === 0) return leftIdx[j]
		if (i === nu) return rightIdx[j]
		return interiorIdx[i][j]
	}
	const faces: [number, number, number][] = []
	const addFace = (a: number, b: number, c: number) => {
		facePlaneNormal(vectors[a], vectors[b], vectors[c])
		faces.push([a, b, c])
	}
	for (let j = 0; j < nv; j++) {
		for (let i = 0; i < nu; i++) {
			const polygon: number[] = []
			const push = (vertex: number) => {
				if (polygon.length === 0 || polygon[polygon.length - 1] !== vertex) polygon.push(vertex)
			}
			if (i === 0 && j === 0 && !match[0]) push(bottomIdx[0])
			else push(gridVertex(i, j))
			if (i + 1 === nu && j === 0 && !match[1]) {
				push(bottomIdx[nu])
				push(rightIdx[0])
			} else push(gridVertex(i + 1, j))
			if (i + 1 === nu && j + 1 === nv && !match[2]) {
				push(rightIdx[nv])
				push(topIdx[nu])
			} else push(gridVertex(i + 1, j + 1))
			if (i === 0 && j + 1 === nv && !match[3]) {
				push(topIdx[0])
				push(leftIdx[nv])
			} else push(gridVertex(i, j + 1))
			if (i === 0 && j === 0 && !match[0]) push(leftIdx[0])
			if (polygon.length > 1 && polygon[0] === polygon[polygon.length - 1]) polygon.pop()
			if (polygon.length < 3)
				throw new Error('surfacePatch: patch cell collapsed to fewer than three distinct vertices')
			if (polygon.length === 3) addFace(polygon[0], polygon[1], polygon[2])
			else if (polygon.length === 4) {
				if ((i === nu - 1 && j === 0) || (i === 0 && j === nv - 1)) {
					addFace(polygon[0], polygon[1], polygon[3])
					addFace(polygon[1], polygon[2], polygon[3])
				} else {
					addFace(polygon[0], polygon[1], polygon[2])
					addFace(polygon[0], polygon[2], polygon[3])
				}
			} else {
				const centroid: V3 = [0, 0, 0]
				for (const vertex of polygon) {
					const p = vectors[vertex]
					centroid[0] += p[0] / polygon.length
					centroid[1] += p[1] / polygon.length
					centroid[2] += p[2] / polygon.length
				}
				const center = addVertex(centroid)
				for (let k = 0; k < polygon.length; k++)
					addFace(center, polygon[k], polygon[(k + 1) % polygon.length])
			}
		}
	}

	const edgeNormals = buildFaceEdges(faces, vectors)
	const boundarySpecs: {
		side: 'bottom' | 'right' | 'top' | 'left'
		sideCurve: (typeof sides)[number]
		gridCurve: (typeof grids)[number]
		points: V3[]
		boundaryValues: V3[]
		stations: number[]
		edgeIndices: [number, number][]
		constraint?: TangentConstraint
	}[] = [
		{
			side: 'bottom',
			sideCurve: sides[0],
			gridCurve: bottom,
			points: sides[0].points,
			boundaryValues: bottomValues,
			stations: uStations,
			edgeIndices: Array.from({ length: nu }, (_, i) => [bottomIdx[i], bottomIdx[i + 1]]),
			constraint: tangentBottom,
		},
		{
			side: 'right',
			sideCurve: sides[1],
			gridCurve: right,
			points: sides[1].points,
			boundaryValues: rightValues,
			stations: vStations,
			edgeIndices: Array.from({ length: nv }, (_, j) => [rightIdx[j], rightIdx[j + 1]]),
			constraint: tangentRight,
		},
		{
			side: 'top',
			sideCurve: sides[2],
			gridCurve: top,
			points: sides[2].points,
			boundaryValues: topValues,
			stations: uStations,
			edgeIndices: Array.from({ length: nu }, (_, i) => [topIdx[i], topIdx[i + 1]]),
			constraint: tangentTop,
		},
		{
			side: 'left',
			sideCurve: sides[3],
			gridCurve: left,
			points: sides[3].points,
			boundaryValues: leftValues,
			stations: vStations,
			edgeIndices: Array.from({ length: nv }, (_, j) => [leftIdx[j], leftIdx[j + 1]]),
			constraint: tangentLeft,
		},
	]
	const boundaryReports: SurfacePatchBoundaryReport[] = []
	for (const spec of boundarySpecs) {
		const reversed = spec.sideCurve.reversed
		let maxPositionError = 0
		for (let k = 0; k < spec.points.length; k++) {
			const inputParam = k / (spec.points.length - 1)
			const gridParam = reversed ? 1 - inputParam : inputParam
			const stationIndex = findStationIndex(spec.stations, gridParam)
			const error = dist3(spec.boundaryValues[stationIndex], spec.points[k])
			if (error > maxPositionError) maxPositionError = error
		}
		let maxTangentError = 0
		if (spec.constraint) {
			const directions = spec.constraint.direction
				? resolveSideDirections(
						spec.constraint,
						spec.side,
						spec.points.length,
						spec.stations,
						reversed
					)
				: undefined
			maxTangentError = evaluateTangentError(
				{
					side: spec.side,
					constraint: spec.constraint,
					points: spec.boundaryValues,
					stations: spec.stations,
					gridParams: spec.stations,
					boundaryEdgeIndices: spec.edgeIndices,
					directions,
					reversed,
				},
				edgeNormals,
				neighbors
			)
		}
		boundaryReports.push({
			side: spec.side,
			samples: spec.points.length,
			constrained: !!spec.constraint,
			maxPositionError,
			maxTangentError,
			angleTolerance: spec.constraint?.angleTolerance ?? angleTolerance,
		})
	}
	return makeResult(
		'boundary-network',
		faces,
		vectors,
		['bottom', 'right', 'top', 'left'],
		tolerance,
		angleTolerance,
		boundaryReports,
		cornerGaps,
		flip
	)
}

/**
 * Build a ruled surface (two paired chains) or a transfinite/Coons boundary
 * patch (four boundary curves) with locked boundary samples and optional
 * tangent continuity. Returns the mesh plus diagnostics; corner mismatches
 * beyond `tolerance` are reported in `report.cornerGaps` without stretching
 * either boundary.
 */
export function surfacePatchBase(options: SurfacePatchOptions): SurfacePatchResult {
	if (!options || typeof options !== 'object' || Array.isArray(options))
		throw new Error('surfacePatch: options must be an object')
	const tolerance = parseNonNegative(options.tolerance, 'tolerance', DEFAULT_TOLERANCE)
	const angleTolerance = parseNonNegative(
		options.angleTolerance,
		'angleTolerance',
		DEFAULT_ANGLE_TOLERANCE
	)
	if (options.flip !== undefined && typeof options.flip !== 'boolean')
		throw new Error('surfacePatch: flip must be a boolean')
	const flip = options.flip === true
	const segments = parseSegments(options.segments)
	const parsed = resolveBoundaries(options)
	const canonicalSides =
		parsed.kind === 'ruled' ? ['first', 'second'] : ['bottom', 'right', 'top', 'left']
	const tangents = parseTangents(options.tangents, canonicalSides, angleTolerance)
	if (parsed.kind === 'ruled') {
		const first = parsed.curves[0]
		const second = parsed.curves[1]
		return buildRuled([first, second], segments, tangents, tolerance, angleTolerance, flip)
	}
	return buildNetwork(parsed.curves, segments, tangents, tolerance, angleTolerance, flip)
}

/** Convenience wrapper for a ruled surface between two paired chains. */
export function ruledSurfaceBase(
	first: SurfacePatchCurve,
	second: SurfacePatchCurve,
	options: Omit<
		SurfacePatchOptions,
		'boundaries' | 'curves' | 'first' | 'second' | 'bottom' | 'right' | 'top' | 'left'
	> = {}
): SurfacePatchResult {
	return surfacePatchBase({ ...options, boundaries: [first, second] })
}

/** Convenience wrapper for a four-boundary network patch. */
export function boundaryPatchBase(options: SurfacePatchOptions = {}): SurfacePatchResult {
	return surfacePatchBase(options)
}

export { DEFAULT_ANGLE_TOLERANCE, DEFAULT_TOLERANCE }
