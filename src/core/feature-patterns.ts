import { isComputation, isPromiseLike } from './computed/base'
import type { Computable } from './computed/types'
import { analyzeGeometry } from './geometry-utils'
import { type HoleSpec, holesMesh } from './holes'
import {
	type FrameOptions,
	LocalFrameBase,
	type Vec3Input,
	frameBase,
} from './local-coordinate-frames'
import { type SelectionHandle, resolveSelectionBase } from './persistent-selection'
import di from './ts/di'
import { Vector3 } from './types/bunches'
import { type AMesh, MeshBase } from './types/mesh'

const { subtract3 } = di()

type V3 = [number, number, number]

const sub3 = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const add3 = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const scale3 = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s]
const dot3 = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross3 = (a: V3, b: V3): V3 => [
	a[1] * b[2] - a[2] * b[1],
	a[2] * b[0] - a[0] * b[2],
	a[0] * b[1] - a[1] * b[0],
]
const len3 = (a: V3): number => Math.hypot(a[0], a[1], a[2])
const norm3 = (a: V3): V3 => {
	const l = len3(a)
	return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]
}
/** Three-component input accepted by pattern site sources (vector object or tuple). */
export type FeatureVec3Input = Vec3Input | readonly [number, number, number]

const toV3 = (value: FeatureVec3Input, label: string): V3 => {
	const raw = Array.isArray(value)
		? [value[0], value[1], value[2]]
		: [(value as { x?: unknown })?.x, (value as { y?: unknown })?.y, (value as { z?: unknown })?.z]
	if (
		!raw ||
		raw.length !== 3 ||
		(Array.isArray(value) && (value as readonly unknown[]).length !== 3) ||
		!raw.every((c) => typeof c === 'number' && Number.isFinite(c))
	)
		throw new Error(`featurePattern: ${label} must have three finite numeric components`)
	return raw as V3
}

/** Orientation rule applied to site frames derived from (or aligned to) the host surface. */
export type FeaturePatternOrientation = 'inward' | 'normal' | 'outward' | 'tangent' | 'frame'

/** Explicit caller placement: a frame, frame options, or a frame with a stable site id. */
export type FeatureFrameInput =
	| LocalFrameBase
	| FrameOptions
	| { readonly id?: string | number; readonly frame: LocalFrameBase | FrameOptions }

export interface CurvePatternSource {
	readonly points: readonly FeatureVec3Input[]
	/** Number of evenly spaced sites (open curves include both ends; closed curves omit the duplicate end). */
	readonly count?: number
	/** Explicit arc-length distances along the polyline; overrides `count`. */
	readonly distances?: readonly number[]
	readonly closed?: boolean
	readonly xHint?: FeatureVec3Input
}

export interface FacePatternSource {
	/** A persistent face selection handle resolved on the host or a host face index. */
	readonly face: SelectionHandle | number
	/** Planar face coordinates `[u, v]`, mapped through `frame` or the selected face frame. */
	readonly coordinates: readonly (readonly [number, number])[]
	readonly frame?: LocalFrameBase | FrameOptions
	readonly xHint?: FeatureVec3Input
}

export type FeaturePatternSites =
	| readonly FeatureFrameInput[]
	| { readonly mode: 'frames'; readonly frames: readonly FeatureFrameInput[] }
	| ({ readonly mode?: 'curve' } & CurvePatternSource)
	| ({ readonly mode?: 'face' } & FacePatternSource)
	| { readonly curve: CurvePatternSource }
	| { readonly face: FacePatternSource }
	| { readonly frames: readonly FeatureFrameInput[] }

/** Per-site information passed to the feature callback and recorded in the report. */
export interface FeaturePatternSite {
	readonly index: number
	readonly id: string | number
	/** Frame positioned on the host surface with the requested orientation. */
	readonly frame: LocalFrameBase
	readonly origin: V3
	/** Outward host surface normal at the site (before the orientation rule). */
	readonly normal: V3
	readonly tangent?: V3
}

export type FeaturePatternFeatureResult = HoleSpec | AMesh
export type FeaturePatternFeature =
	| HoleSpec
	| ((
			site: FeaturePatternSite
	  ) => FeaturePatternFeatureResult | Promise<FeaturePatternFeatureResult>)

export interface FeaturePatternOptions {
	/** Host mesh that the features edit and whose surface orients and validates sites. */
	readonly host: AMesh
	/** Site source: explicit frames, curve distances or face coordinates. */
	readonly sites: FeaturePatternSites
	/** Stable site ids parallel to the generated sites; defaults to 0-based indices. */
	readonly ids?: readonly (string | number)[]
	/** Sites skipped before host validation and feature invocation (matches site id or index). */
	readonly exclude?: readonly (number | string)[]
	/** Orientation rule. Defaults to `'frame'` for explicit frames and `'inward'` for host-derived sites. */
	readonly orientation?: FeaturePatternOrientation
	/** Maximum distance from the host surface for a site to resolve (default 1e-6, or 1e-7 of the bounding diagonal when larger). */
	readonly tolerance?: number
	/** Hole spec template or callback invoked once per active site, in site order. */
	readonly feature: FeaturePatternFeature
}

/** Options for the mesh method form, which supplies the host mesh itself. */
export type FeaturePatternMethodOptions = Omit<FeaturePatternOptions, 'host'>

type ComputableOrValue<T> = T | Computable<T>

export interface ComputableCurvePatternSource {
	readonly mode?: 'curve'
	readonly points:
		| ComputableOrValue<readonly FeatureVec3Input[]>
		| readonly ComputableOrValue<FeatureVec3Input>[]
	readonly count?: ComputableOrValue<number>
	readonly distances?: ComputableOrValue<readonly number[]> | readonly ComputableOrValue<number>[]
	readonly closed?: ComputableOrValue<boolean>
	readonly xHint?: ComputableOrValue<FeatureVec3Input>
}

export interface ComputableFacePatternSource {
	readonly mode?: 'face'
	readonly face: ComputableOrValue<SelectionHandle | number>
	readonly coordinates:
		| ComputableOrValue<readonly (readonly [number, number])[]>
		| readonly ComputableOrValue<readonly [number, number]>[]
	readonly frame?: ComputableOrValue<LocalFrameBase | FrameOptions>
	readonly xHint?: ComputableOrValue<FeatureVec3Input>
}

export type ComputableFeatureFrameInput =
	| ComputableOrValue<FeatureFrameInput>
	| {
			readonly id?: ComputableOrValue<string | number>
			readonly frame: ComputableOrValue<LocalFrameBase | FrameOptions>
	  }

export type ComputableFeaturePatternSites =
	| ComputableOrValue<FeaturePatternSites>
	| readonly ComputableFeatureFrameInput[]
	| { readonly mode: 'frames'; readonly frames: readonly ComputableFeatureFrameInput[] }
	| { readonly frames: readonly ComputableFeatureFrameInput[] }
	| ComputableCurvePatternSource
	| ComputableFacePatternSource
	| { readonly curve: ComputableOrValue<CurvePatternSource> }
	| { readonly face: ComputableOrValue<FacePatternSource> }

/** Method-form options for `mesh.featurePattern`, whose fields may be computed. */
export interface ComputableFeaturePatternMethodOptions {
	sites: ComputableFeaturePatternSites
	ids?: ComputableOrValue<readonly (string | number)[]>
	exclude?: ComputableOrValue<readonly (number | string)[]>
	orientation?: ComputableOrValue<FeaturePatternOrientation>
	tolerance?: ComputableOrValue<number>
	feature: ComputableOrValue<FeaturePatternFeature>
}

export interface FeaturePatternSiteInfo {
	readonly index: number
	readonly id: string | number
	readonly status: 'applied' | 'excluded' | 'failed' | 'pending'
	readonly origin?: V3
	readonly normal?: V3
	readonly frame?: LocalFrameBase
	readonly message?: string
}

export interface FeaturePatternFailedSite {
	readonly index: number
	readonly id: string | number
	readonly message: string
}

export interface FeaturePatternReport {
	readonly ok: boolean
	readonly status: 'applied' | 'unresolved'
	readonly mode: 'frames' | 'curve' | 'face'
	readonly orientation: FeaturePatternOrientation
	readonly tolerance: number
	/** Every input site in input order, including excluded and failed sites. */
	readonly sites: readonly FeaturePatternSiteInfo[]
	/** Site ids applied in site order. */
	readonly appliedSites: readonly (string | number)[]
	/** Site ids skipped by `exclude`, in site order. */
	readonly excludedSites: readonly (string | number)[]
	readonly failedSites: readonly FeaturePatternFailedSite[]
	readonly vertices?: number
	readonly triangles?: number
	readonly volume?: number
	readonly message: string
}

export interface FeaturePatternResult {
	/** Present only when `report.ok` is true. Inputs are never mutated. */
	readonly mesh?: MeshBase
	readonly report: FeaturePatternReport
}

type SiteMode = 'frames' | 'curve' | 'face'

interface NormalizedFrameSite {
	readonly kind: 'frame'
	readonly index: number
	readonly id: string | number
	readonly frame?: LocalFrameBase
}

interface NormalizedCurveSite {
	readonly kind: 'curve'
	readonly index: number
	readonly id: string | number
	readonly point: V3
	readonly tangent: V3
}

interface NormalizedFaceSite {
	readonly kind: 'face'
	readonly index: number
	readonly id: string | number
	readonly coordinate: readonly [number, number]
}

type NormalizedSite = NormalizedFrameSite | NormalizedCurveSite | NormalizedFaceSite

interface NormalizedSites {
	readonly mode: SiteMode
	readonly sites: readonly NormalizedSite[]
	readonly source: CurvePatternSource | FacePatternSource | null
}

interface FaceRegion {
	readonly normal: V3
	readonly centroid: V3
	readonly frame: LocalFrameBase
	/** Caller-supplied face frame kept for `orientation: 'frame'`. */
	readonly suppliedFrame?: LocalFrameBase
	readonly triangleIndices: readonly number[]
}

interface TriInfo {
	readonly index: number
	readonly idx: [number, number, number]
	readonly a: V3
	readonly b: V3
	readonly c: V3
	readonly normal: V3
	readonly area: number
}

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return false
	const proto = Object.getPrototypeOf(value)
	return proto === Object.prototype || proto === null
}

const isHandle = (value: unknown): value is SelectionHandle =>
	!!value &&
	typeof value === 'object' &&
	'kind' in (value as object) &&
	'snapshot' in (value as object) &&
	'lineage' in (value as object)

interface ExcludeMatcher {
	hasIndex(index: number): boolean
	hasId(id: string | number): boolean
}

function parseExclude(exclude: readonly (number | string)[] | undefined): ExcludeMatcher {
	if (exclude === undefined) return { hasIndex: () => false, hasId: () => false }
	if (!Array.isArray(exclude))
		throw new Error('featurePattern: exclude must be an array of site ids or indices')
	const indices = new Set<number>()
	const ids = new Set<string>()
	for (const [i, entry] of exclude.entries()) {
		if (typeof entry === 'number') {
			if (!Number.isInteger(entry) || entry < 0)
				throw new Error(
					`featurePattern: exclude[${i}] must be a non-negative integer index or site id (got ${String(entry)})`
				)
			indices.add(entry)
			ids.add(`number:${entry}`)
		} else if (typeof entry === 'string' && entry.length > 0) {
			ids.add(`string:${entry}`)
		} else {
			throw new Error(
				`featurePattern: exclude[${i}] must be a non-negative integer index or non-empty string id`
			)
		}
	}
	return {
		hasIndex: (index) => indices.has(index),
		hasId: (id) => ids.has(`${typeof id}:${String(id)}`),
	}
}

function isExcludedSite(matcher: ExcludeMatcher, index: number, id: string | number): boolean {
	return matcher.hasIndex(index) || matcher.hasId(id)
}

function isValidSiteId(id: unknown): id is string | number {
	return (
		(typeof id === 'string' && id.length > 0) || (typeof id === 'number' && Number.isFinite(id))
	)
}

/** Resolve computations/promises nested inside options for the computed mesh method. */
function containsNestedComputable(value: unknown, seen = new Set<object>()): boolean {
	if (isComputation(value) || isPromiseLike(value)) return true
	if (!value || typeof value !== 'object' || seen.has(value)) return false
	seen.add(value)
	if (Array.isArray(value)) return value.some((v) => containsNestedComputable(v, seen))
	if (isHandle(value)) return false
	const proto = Object.getPrototypeOf(value)
	if (proto !== Object.prototype && proto !== null) return false
	return Object.values(value as Record<string, unknown>).some((v) =>
		containsNestedComputable(v, seen)
	)
}

async function resolveNestedComputables(value: unknown): Promise<unknown> {
	if (isComputation(value)) return value.compute()
	if (isPromiseLike(value)) return value
	if (!value || typeof value !== 'object') return value
	if (Array.isArray(value)) {
		const out: unknown[] = []
		for (const item of value) out.push(await resolveNestedComputables(item))
		return out
	}
	const proto = Object.getPrototypeOf(value)
	if (proto !== Object.prototype && proto !== null) return value
	if (isHandle(value)) return value
	const out: Record<string, unknown> = {}
	for (const [key, entry] of Object.entries(value as Record<string, unknown>))
		out[key] = await resolveNestedComputables(entry)
	return out
}

function isLocalFrame(value: unknown): value is LocalFrameBase {
	return value instanceof LocalFrameBase
}

function toFrame(input: LocalFrameBase | FrameOptions, label: string): LocalFrameBase {
	if (isLocalFrame(input)) return input
	if (!input || typeof input !== 'object' || Array.isArray(input))
		throw new Error(
			`featurePattern: ${label} must be a frame or frame options { origin, z, xHint }`
		)
	return frameBase(input)
}

function frameEntryOf(
	entry: FeatureFrameInput,
	label: string
): { id?: string | number; frame: LocalFrameBase } {
	if (isLocalFrame(entry)) return { frame: entry }
	if (isPlainObject(entry) && 'frame' in entry) {
		const wrapper = entry as { id?: string | number; frame: LocalFrameBase | FrameOptions }
		if (
			wrapper.id !== undefined &&
			typeof wrapper.id !== 'string' &&
			typeof wrapper.id !== 'number'
		)
			throw new Error(`featurePattern: ${label} id must be a string or number`)
		if (typeof wrapper.id === 'number' && !Number.isFinite(wrapper.id))
			throw new Error(`featurePattern: ${label} id must be finite`)
		return {
			...(wrapper.id === undefined ? {} : { id: wrapper.id }),
			frame: toFrame(wrapper.frame, label),
		}
	}
	return { frame: toFrame(entry as FrameOptions, label) }
}

function assertSiteId(id: unknown, label: string): void {
	if (typeof id === 'string' && id.length > 0) return
	if (typeof id === 'number' && Number.isFinite(id)) return
	throw new Error(`featurePattern: ${label} id must be a non-empty string or finite number`)
}

function samplePolyline(
	points: readonly FeatureVec3Input[],
	distances: readonly number[]
): { point: V3; tangent: V3 }[] {
	const pts = points.map((p, i) => toV3(p, `curve point[${i}]`))
	if (pts.length < 2)
		throw new Error('featurePattern: curve points must contain at least two points')
	const cumulative: number[] = [0]
	for (let i = 1; i < pts.length; i++) {
		const segment = sub3(pts[i], pts[i - 1])
		const length = len3(segment)
		if (!(length > 0) || !Number.isFinite(length))
			throw new Error(`featurePattern: curve points ${i - 1} and ${i} must be distinct`)
		cumulative.push(cumulative[i - 1] + length)
	}
	const total = cumulative[cumulative.length - 1]
	if (!(total > 0) || !Number.isFinite(total))
		throw new Error('featurePattern: curve must have positive finite length')
	const sampled: { point: V3; tangent: V3 }[] = []
	for (const [siteIndex, distance] of distances.entries()) {
		if (
			typeof distance !== 'number' ||
			!Number.isFinite(distance) ||
			distance < -1e-12 ||
			distance > total + 1e-12
		)
			throw new Error(
				`featurePattern: curve distance[${siteIndex}] must be within [0, ${total}] (got ${String(distance)})`
			)
		const d = Math.min(total, Math.max(0, distance))
		let segmentIndex = 0
		while (segmentIndex < pts.length - 2 && cumulative[segmentIndex + 1] < d - 1e-15) segmentIndex++
		const start = cumulative[segmentIndex]
		const end = cumulative[segmentIndex + 1]
		const t = end > start ? Math.min(1, Math.max(0, (d - start) / (end - start))) : 0
		const a = pts[segmentIndex]
		const b = pts[segmentIndex + 1]
		sampled.push({
			point: add3(a, scale3(sub3(b, a), t)),
			tangent: norm3(sub3(b, a)),
		})
	}
	return sampled
}

function curveDistances(
	source: CurvePatternSource,
	points: readonly FeatureVec3Input[],
	closed: boolean,
	isExcludedIndex: (index: number) => boolean
): number[] {
	const allPoints = closed ? [...points, points[0]] : points
	const pts = allPoints.map((p, i) => toV3(p, `curve point[${i}]`))
	if (pts.length < 2)
		throw new Error('featurePattern: curve points must contain at least two points')
	let total = 0
	for (let i = 1; i < pts.length; i++) {
		const segment = sub3(pts[i], pts[i - 1])
		const length = len3(segment)
		if (!(length > 0) || !Number.isFinite(length))
			throw new Error(`featurePattern: curve points ${i - 1} and ${i} must be distinct`)
		total += length
	}
	if (!(total > 0) || !Number.isFinite(total))
		throw new Error('featurePattern: curve must have positive finite length')
	if (source.distances !== undefined) {
		if (!Array.isArray(source.distances))
			throw new Error('featurePattern: curve distances must be an array')
		if (source.distances.length === 0)
			throw new Error('featurePattern: curve distances must not be empty')
		return source.distances.map((distance, siteIndex) => {
			if (isExcludedIndex(siteIndex)) {
				if (typeof distance === 'number' && Number.isFinite(distance))
					return Math.min(total, Math.max(0, distance))
				return 0
			}
			if (
				typeof distance !== 'number' ||
				!Number.isFinite(distance) ||
				distance < -1e-12 ||
				distance > total + 1e-12
			)
				throw new Error(
					`featurePattern: curve distance[${siteIndex}] must be within [0, ${total}] (got ${String(distance)})`
				)
			return Math.min(total, Math.max(0, distance))
		})
	}
	const count = source.count ?? points.length
	if (!Number.isInteger(count) || count < 1 || !Number.isFinite(count))
		throw new Error(`featurePattern: curve count must be a positive integer (got ${count})`)
	if (closed) return Array.from({ length: count }, (_, i) => Math.min(total, (total * i) / count))
	if (count === 1) return [0]
	return Array.from({ length: count }, (_, i) =>
		i === count - 1 ? total : Math.min(total, (total * i) / (count - 1))
	)
}

function normalizeSites(
	sites: FeaturePatternSites,
	ids: readonly (string | number)[] | undefined,
	exclude: ExcludeMatcher
): NormalizedSites {
	if (!sites || (typeof sites !== 'object' && !Array.isArray(sites)))
		throw new Error(
			'featurePattern: sites must be an array of frames, a curve source or a face source'
		)
	if (ids !== undefined) {
		if (!Array.isArray(ids)) throw new Error('featurePattern: ids must be an array')
		for (const [i, id] of ids.entries()) assertSiteId(id, `ids[${i}]`)
	}
	const buildIds = (count: number): (string | number)[] => {
		if (ids !== undefined && ids.length !== count)
			throw new Error(
				`featurePattern: ids length ${ids.length} must match the ${count} generated site(s)`
			)
		return Array.from({ length: count }, (_, i) => (ids ? ids[i] : i))
	}

	let mode: SiteMode
	let rawSites: NormalizedSite[] = []
	let source: CurvePatternSource | FacePatternSource | null = null

	const isArray = Array.isArray(sites)
	const record = sites as unknown as Record<string, unknown>
	let framesInput: readonly FeatureFrameInput[] | undefined
	if (isArray) framesInput = sites as readonly FeatureFrameInput[]
	else if (record.mode === 'frames' || 'frames' in record)
		framesInput = record.frames as readonly FeatureFrameInput[]
	if (framesInput !== undefined) {
		if (!Array.isArray(framesInput)) throw new Error('featurePattern: frames must be an array')
		mode = 'frames'
		const resolvedIds = buildIds(framesInput.length)
		rawSites = framesInput.map((entry, index) => {
			let explicitId: string | number | undefined
			if (isPlainObject(entry) && 'frame' in entry) {
				const rawId = entry.id
				if (rawId !== undefined && isValidSiteId(rawId)) explicitId = rawId
			}
			if (exclude.hasIndex(index)) {
				const id = explicitId ?? resolvedIds[index]
				return { kind: 'frame', index, id }
			}
			if (explicitId !== undefined) {
				if (exclude.hasId(explicitId)) return { kind: 'frame', index, id: explicitId }
			} else if (exclude.hasId(resolvedIds[index])) {
				return { kind: 'frame', index, id: resolvedIds[index] }
			}
			const parsed = frameEntryOf(entry, `frames[${index}]`)
			const id = parsed.id ?? resolvedIds[index]
			assertSiteId(id, `site[${index}]`)
			return { kind: 'frame', index, id, frame: parsed.frame }
		})
	} else {
		const curveSource =
			record.mode === 'curve'
				? (record as unknown as CurvePatternSource)
				: 'curve' in record && isPlainObject(record.curve)
					? (record.curve as unknown as CurvePatternSource)
					: 'points' in record
						? (record as unknown as CurvePatternSource)
						: undefined
		let faceSource: FacePatternSource | undefined
		if (record.mode === 'face') faceSource = record as unknown as FacePatternSource
		else if ('face' in record) {
			const faceValue = record.face
			if (
				faceValue &&
				typeof faceValue === 'object' &&
				!Array.isArray(faceValue) &&
				!isHandle(faceValue) &&
				'coordinates' in (faceValue as object)
			)
				faceSource = faceValue as FacePatternSource
			else if ('coordinates' in record) faceSource = record as unknown as FacePatternSource
		} else if ('coordinates' in record) faceSource = record as unknown as FacePatternSource
		if (curveSource && faceSource)
			throw new Error('featurePattern: specify exactly one site source (frames, curve or face)')
		if (curveSource) {
			mode = 'curve'
			source = curveSource
			if (!Array.isArray(curveSource.points))
				throw new Error('featurePattern: curve points must be an array')
			const closed = curveSource.closed === true
			const allPoints = closed ? [...curveSource.points, curveSource.points[0]] : curveSource.points
			const distances = curveDistances(
				curveSource,
				curveSource.points,
				closed,
				(index) =>
					exclude.hasIndex(index) ||
					(ids !== undefined && ids[index] !== undefined && exclude.hasId(ids[index]))
			)
			const resolvedIds = buildIds(distances.length)
			const sampled = samplePolyline(allPoints, distances)
			rawSites = sampled.map((site, index) => ({
				kind: 'curve',
				index,
				id: resolvedIds[index],
				point: site.point,
				tangent: site.tangent,
			}))
		} else if (faceSource) {
			mode = 'face'
			source = faceSource
			if (!Array.isArray(faceSource.coordinates))
				throw new Error('featurePattern: face coordinates must be an array')
			const resolvedIds = buildIds(faceSource.coordinates.length)
			rawSites = faceSource.coordinates.map((coordinate, index) => {
				const id = resolvedIds[index]
				if (isExcludedSite(exclude, index, id)) {
					return { kind: 'face', index, id, coordinate: [0, 0] as const }
				}
				if (
					!Array.isArray(coordinate) ||
					coordinate.length !== 2 ||
					!coordinate.every((c) => typeof c === 'number' && Number.isFinite(c))
				)
					throw new Error(`featurePattern: face coordinate[${index}] must be a finite [u, v] pair`)
				return {
					kind: 'face',
					index,
					id,
					coordinate: [coordinate[0], coordinate[1]],
				}
			})
		} else {
			throw new Error(
				'featurePattern: sites must be an array of frames, a curve source (points) or a face source (face, coordinates)'
			)
		}
	}
	const seenIds = new Set<string>()
	for (const site of rawSites) {
		const key = `${typeof site.id}:${String(site.id)}`
		if (seenIds.has(key))
			throw new Error(`featurePattern: duplicate site id ${JSON.stringify(site.id)}`)
		seenIds.add(key)
	}
	return { mode, sites: rawSites, source }
}

function defaultTolerance(host: AMesh): number {
	let minX = Number.POSITIVE_INFINITY
	let minY = Number.POSITIVE_INFINITY
	let minZ = Number.POSITIVE_INFINITY
	let maxX = Number.NEGATIVE_INFINITY
	let maxY = Number.NEGATIVE_INFINITY
	let maxZ = Number.NEGATIVE_INFINITY
	for (const v of host.vectors) {
		if (!v || !Number.isFinite(v[0]) || !Number.isFinite(v[1]) || !Number.isFinite(v[2])) continue
		minX = Math.min(minX, v[0])
		minY = Math.min(minY, v[1])
		minZ = Math.min(minZ, v[2])
		maxX = Math.max(maxX, v[0])
		maxY = Math.max(maxY, v[1])
		maxZ = Math.max(maxZ, v[2])
	}
	if (!Number.isFinite(minX)) return 1e-6
	const diagonal = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ)
	return Math.max(1e-6, diagonal * 1e-7)
}

function validationTolerance(tolerance: number | undefined, host: AMesh): number {
	if (tolerance === undefined) return defaultTolerance(host)
	if (typeof tolerance !== 'number' || !Number.isFinite(tolerance) || tolerance <= 0)
		throw new Error(
			`featurePattern: tolerance must be a finite positive number (got ${String(tolerance)})`
		)
	return tolerance
}

function orientationRule(
	orientation: FeaturePatternOrientation | undefined,
	mode: SiteMode
): FeaturePatternOrientation {
	const effective = orientation ?? (mode === 'frames' ? 'frame' : 'inward')
	if (
		effective !== 'inward' &&
		effective !== 'normal' &&
		effective !== 'outward' &&
		effective !== 'tangent' &&
		effective !== 'frame'
	)
		throw new Error(
			`featurePattern: orientation must be 'inward', 'normal', 'outward', 'tangent' or 'frame' (got ${String(orientation)})`
		)
	if (effective === 'tangent' && mode !== 'curve')
		throw new Error("featurePattern: orientation 'tangent' is only available for curve sites")
	if (effective === 'frame' && mode === 'curve')
		throw new Error("featurePattern: orientation 'frame' is not available for curve sites")
	return effective
}

function buildTris(mesh: AMesh): TriInfo[] {
	if (
		!mesh ||
		typeof mesh !== 'object' ||
		!Array.isArray(mesh.faces) ||
		!Array.isArray(mesh.vectors)
	)
		throw new Error('featurePattern: host must be a mesh with vectors and faces')
	const vectors = mesh.vectors
	const tris: TriInfo[] = []
	for (let index = 0; index < mesh.faces.length; index++) {
		const face = mesh.faces[index]
		if (
			!face ||
			face.length !== 3 ||
			!face.every((i: number) => Number.isInteger(i) && i >= 0 && i < vectors.length)
		)
			throw new Error(`featurePattern: host face ${index} has an invalid index`)
		const a = toV3(vectors[face[0]] as FeatureVec3Input, `host vertex ${face[0]}`)
		const b = toV3(vectors[face[1]] as FeatureVec3Input, `host vertex ${face[1]}`)
		const c = toV3(vectors[face[2]] as FeatureVec3Input, `host vertex ${face[2]}`)
		const cross = cross3(sub3(b, a), sub3(c, a))
		const length = len3(cross)
		tris.push({
			index,
			idx: [face[0], face[1], face[2]],
			a,
			b,
			c,
			normal: length > 0 ? scale3(cross, 1 / length) : [0, 0, 0],
			area: length / 2,
		})
	}
	return tris
}

function closestPointOnTriangle(
	p: V3,
	a: V3,
	b: V3,
	c: V3
): { point: V3; distSq: number; bary: [number, number, number] } {
	const ab = sub3(b, a)
	const ac = sub3(c, a)
	const ap = sub3(p, a)
	const d1 = dot3(ab, ap)
	const d2 = dot3(ac, ap)
	if (d1 <= 0 && d2 <= 0) {
		const point = a
		return { point, distSq: dot3(sub3(p, point), sub3(p, point)), bary: [1, 0, 0] }
	}
	const bp = sub3(p, b)
	const d3 = dot3(ab, bp)
	const d4 = dot3(ac, bp)
	if (d3 >= 0 && d4 <= d3) {
		const point = b
		return { point, distSq: dot3(sub3(p, point), sub3(p, point)), bary: [0, 1, 0] }
	}
	const vc = d1 * d4 - d3 * d2
	if (vc <= 0 && d1 >= 0 && d3 <= 0) {
		const v = d1 / (d1 - d3)
		const point = add3(a, scale3(ab, v))
		return { point, distSq: dot3(sub3(p, point), sub3(p, point)), bary: [1 - v, v, 0] }
	}
	const cp = sub3(p, c)
	const d5 = dot3(ab, cp)
	const d6 = dot3(ac, cp)
	if (d6 >= 0 && d5 <= d6) {
		const point = c
		return { point, distSq: dot3(sub3(p, point), sub3(p, point)), bary: [0, 0, 1] }
	}
	const vb = d5 * d2 - d1 * d6
	if (vb <= 0 && d2 >= 0 && d6 <= 0) {
		const w = d2 / (d2 - d6)
		const point = add3(a, scale3(ac, w))
		return { point, distSq: dot3(sub3(p, point), sub3(p, point)), bary: [1 - w, 0, w] }
	}
	const va = d3 * d6 - d5 * d4
	if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
		const w = (d4 - d3) / (d4 - d3 + (d5 - d6))
		const point = add3(b, scale3(sub3(c, b), w))
		return { point, distSq: dot3(sub3(p, point), sub3(p, point)), bary: [0, 1 - w, w] }
	}
	const denom = 1 / (va + vb + vc)
	const v = vb * denom
	const w = vc * denom
	const point = add3(add3(a, scale3(ab, v)), scale3(ac, w))
	return {
		point,
		distSq: dot3(sub3(p, point), sub3(p, point)),
		bary: [1 - v - w, v, w],
	}
}

function matchTriangle(
	tris: readonly TriInfo[],
	p: V3,
	tolerance: number,
	allowed?: Set<number>
): {
	tri: TriInfo
	point: V3
	distance: number
	bary: [number, number, number]
} | null {
	let best: {
		tri: TriInfo
		point: V3
		distance: number
		bary: [number, number, number]
	} | null = null
	for (const tri of tris) {
		if (allowed && !allowed.has(tri.index)) continue
		const closest = closestPointOnTriangle(p, tri.a, tri.b, tri.c)
		const distance = Math.sqrt(closest.distSq)
		if (
			!best ||
			distance < best.distance - 1e-15 ||
			(Math.abs(distance - best.distance) <= 1e-15 && tri.index < best.tri.index)
		) {
			best = { tri, point: closest.point, distance, bary: closest.bary }
		}
	}
	if (!best || best.distance > tolerance) return null
	return best
}

function buildFrame(origin: V3, z: V3, xHint?: V3): LocalFrameBase {
	if (xHint !== undefined) {
		try {
			return frameBase({ origin, z, xHint })
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error)
			if (!/parallel|xHint/.test(message)) throw error
		}
	}
	return frameBase({ origin, z })
}

function frameAxes(frame: LocalFrameBase): { z: V3; x: V3 } {
	return {
		z: [frame.zAxis[0], frame.zAxis[1], frame.zAxis[2]],
		x: [frame.xAxis[0], frame.xAxis[1], frame.xAxis[2]],
	}
}

function resolveFaceRegion(
	host: AMesh,
	source: FacePatternSource,
	tris: readonly TriInfo[],
	tolerance: number
): FaceRegion | string {
	let faceIndices: number[]
	if (typeof source.face === 'number') {
		if (!Number.isInteger(source.face) || source.face < 0 || source.face >= host.faces.length)
			return `face index ${String(source.face)} is out of range`
		faceIndices = [source.face]
	} else if (isHandle(source.face)) {
		const resolved = resolveSelectionBase(host, source.face)
		if (resolved.status !== 'resolved')
			return `face selection "${resolved.name}" is ${resolved.status}: ${resolved.message}`
		if (resolved.kind !== 'face' || resolved.faces.length === 0)
			return `selection "${resolved.name}" did not resolve to any face`
		faceIndices = [...resolved.faces]
	} else {
		throw new Error('featurePattern: face source requires a selection handle or face index')
	}
	const selected = faceIndices.map((index) => {
		const tri = tris[index]
		if (!tri) throw new Error(`featurePattern: face index ${index} is out of range`)
		return tri
	})
	let areaSum = 0
	let normalSum: V3 = [0, 0, 0]
	let centroidSum: V3 = [0, 0, 0]
	for (const tri of selected) {
		areaSum += tri.area
		normalSum = add3(normalSum, scale3(tri.normal, tri.area))
		const centroid = scale3(add3(add3(tri.a, tri.b), tri.c), 1 / 3)
		centroidSum = add3(centroidSum, scale3(centroid, tri.area))
	}
	const normal = norm3(normalSum)
	if (!(areaSum > 0) || len3(normal) === 0) return 'selected face has zero area'
	const centroid = scale3(centroidSum, 1 / areaSum)
	const planeTol = Math.max(tolerance * 4, Math.max(areaSum, 1) * 1e-9)
	for (const tri of selected) {
		for (const p of [tri.a, tri.b, tri.c]) {
			if (Math.abs(dot3(sub3(p, centroid), normal)) > planeTol)
				return 'face coordinates require a single coplanar selected face (selected faces are not coplanar)'
		}
	}
	let placement: LocalFrameBase
	let suppliedFrame: LocalFrameBase | undefined
	if (source.frame !== undefined) {
		placement = toFrame(source.frame, 'face frame')
		suppliedFrame = placement
	} else {
		const xHint = source.xHint === undefined ? undefined : toV3(source.xHint, 'face xHint')
		placement = buildFrame(centroid, normal, xHint)
	}
	return {
		normal,
		centroid,
		frame: placement,
		...(suppliedFrame ? { suppliedFrame } : {}),
		triangleIndices: faceIndices,
	}
}

function orientedFrame(
	base: { point: V3; normal: V3; tangent?: V3; xHint?: V3; frame?: LocalFrameBase },
	orientation: FeaturePatternOrientation,
	label: string
): LocalFrameBase {
	if (orientation === 'frame') {
		if (base.frame) {
			const origin: V3 = [base.frame.origin[0], base.frame.origin[1], base.frame.origin[2]]
			if (len3(sub3(base.point, origin)) <= 1e-12) return base.frame
			// Translate the supplied frame to the snapped point while preserving
			// every axis and its handedness (including mirrored frames).
			const translation = new LocalFrameBase({
				origin: sub3(base.point, origin),
				z: [0, 0, 1],
				xHint: [1, 0, 0],
			})
			return translation.compose(base.frame)
		}
		return buildFrame(base.point, base.normal, base.xHint)
	}
	if (orientation === 'tangent') {
		const tangent = base.tangent
		if (!tangent)
			throw new Error(`featurePattern: ${label} has no tangent for 'tangent' orientation`)
		return buildFrame(base.point, tangent, base.xHint ?? base.normal)
	}
	const z = orientation === 'inward' ? scale3(base.normal, -1) : base.normal
	const xHint = base.xHint ?? base.tangent
	return buildFrame(base.point, z, xHint)
}

function pointInTriangleWithTolerance(p: V3, tri: TriInfo, tolerance: number): boolean {
	const closest = closestPointOnTriangle(p, tri.a, tri.b, tri.c)
	if (Math.sqrt(closest.distSq) > tolerance) return false
	const { bary } = closest
	const maxEdge = Math.max(
		len3(sub3(tri.b, tri.a)),
		len3(sub3(tri.c, tri.b)),
		len3(sub3(tri.a, tri.c)),
		1e-12
	)
	const baryTol = Math.max(1e-6, tolerance / maxEdge)
	return bary.every((w) => w >= -baryTol)
}

function isHoleSpec(value: unknown): value is HoleSpec {
	return isPlainObject(value) && 'diameter' in value && !(value as { faces?: unknown }).faces
}

function isMeshLike(value: unknown): value is AMesh {
	return (
		!!value &&
		typeof value === 'object' &&
		Array.isArray((value as AMesh).faces) &&
		Array.isArray((value as AMesh).vectors)
	)
}

function copyMesh(mesh: AMesh): MeshBase {
	return MeshBase.preservingTopology(
		mesh.faces.map((face) => [face[0], face[1], face[2]] as [number, number, number]),
		mesh.vectors.map((v) => new Vector3(v[0], v[1], v[2]))
	)
}

function meshStats(mesh: AMesh): { vertices: number; triangles: number; volume: number } {
	const stats = analyzeGeometry(mesh, { diagnostics: 'silent' })
	return {
		vertices: mesh.vectors.length,
		triangles: mesh.faces.length,
		volume: stats.volume,
	}
}

/**
 * Apply a feature at every resolved site of a host mesh. Sites may come from
 * explicit frames, a 3D polyline sampled by arc length, or coordinates on a
 * coplanar selected face. Exclusions are applied before any site is validated
 * or any feature is invoked; if any active site leaves the host surface (or a
 * feature fails), the report names the failed site and no partial mesh is
 * returned. Hole specs are batched through `holesMesh` (independent cuts rebuild
 * shared faces once; overlapping cuts keep site order); cutter meshes are
 * subtracted sequentially in site order.
 */
export async function featurePatternBase(
	inputOptions: FeaturePatternOptions
): Promise<FeaturePatternResult> {
	let options: unknown = inputOptions
	if (containsNestedComputable(options)) options = await resolveNestedComputables(options)
	if (!options || typeof options !== 'object' || Array.isArray(options))
		throw new Error('featurePattern: options must be an object { host, sites, feature }')
	const opts = options as FeaturePatternOptions
	const host = opts.host
	if (!isMeshLike(host))
		throw new Error('featurePattern: host must be a mesh with vectors and faces')
	if (opts.feature === undefined)
		throw new Error(
			'featurePattern: feature is required (a hole spec or callback returning a hole spec or cutter mesh)'
		)
	const tolerance = validationTolerance(opts.tolerance, host)
	const excludeMatcher = parseExclude(opts.exclude)
	const normalized = normalizeSites(opts.sites, opts.ids, excludeMatcher)
	const orientation = orientationRule(opts.orientation, normalized.mode)
	const isExcluded = (site: NormalizedSite): boolean =>
		isExcludedSite(excludeMatcher, site.index, site.id)

	const tris = buildTris(host)
	const siteInfos: FeaturePatternSiteInfo[] = normalized.sites.map((site) => ({
		index: site.index,
		id: site.id,
		status: isExcluded(site) ? 'excluded' : 'pending',
	}))
	const excludedSites = normalized.sites.filter(isExcluded).map((site) => site.id)
	const activeSites = normalized.sites.filter((site) => !isExcluded(site))

	// Resolve a face coordinate source once so all coordinates share one plane frame.
	let faceRegion: FaceRegion | null = null
	let faceRegionError: string | null = null
	if (normalized.mode === 'face' && activeSites.length > 0) {
		const resolved = resolveFaceRegion(
			host,
			normalized.source as FacePatternSource,
			tris,
			tolerance
		)
		if (typeof resolved === 'string') faceRegionError = resolved
		else faceRegion = resolved
	}

	const failedSites: FeaturePatternFailedSite[] = []
	const prepared: {
		site: NormalizedSite
		frame: LocalFrameBase
		origin: V3
		normal: V3
		tangent?: V3
	}[] = []

	const failSite = (site: NormalizedSite, message: string) => {
		failedSites.push({ index: site.index, id: site.id, message })
		const info = siteInfos[site.index]
		siteInfos[site.index] = {
			...info,
			status: 'failed',
			message,
		}
	}

	for (const site of activeSites) {
		try {
			let point: V3
			let tangent: V3 | undefined
			let xHint: V3 | undefined
			let rawFrame: LocalFrameBase | undefined
			let allowedFaces: Set<number> | undefined

			if (site.kind === 'frame') {
				const frame = site.frame
				if (!frame) throw new Error(`site ${JSON.stringify(site.id)} has no frame`)
				rawFrame = frame
				const axes = frameAxes(frame)
				xHint = axes.x
				point = [frame.origin[0], frame.origin[1], frame.origin[2]]
			} else if (site.kind === 'curve') {
				point = site.point
				tangent = site.tangent
				const source = normalized.source as CurvePatternSource
				xHint = source.xHint === undefined ? undefined : toV3(source.xHint, 'curve xHint')
			} else {
				if (faceRegionError || !faceRegion)
					throw new Error(faceRegionError ?? 'face source could not be resolved')
				const [u, v] = site.coordinate
				const mapped = faceRegion.frame.point(new Vector3(u, v, 0))
				point = [mapped[0], mapped[1], mapped[2]]
				xHint = [faceRegion.frame.xAxis[0], faceRegion.frame.xAxis[1], faceRegion.frame.xAxis[2]]
				if (faceRegion.suppliedFrame) rawFrame = faceRegion.suppliedFrame
				allowedFaces = new Set(faceRegion.triangleIndices)
			}

			const matched = matchTriangle(tris, point, tolerance, allowedFaces)
			if (!matched) {
				const candidates = allowedFaces ? tris.filter((tri) => allowedFaces?.has(tri.index)) : tris
				let nearest = Number.POSITIVE_INFINITY
				for (const tri of candidates) {
					const distance = Math.sqrt(closestPointOnTriangle(point, tri.a, tri.b, tri.c).distSq)
					if (distance < nearest) nearest = distance
				}
				const where = site.kind === 'face' ? 'selected face/surface' : 'host surface'
				const detail = Number.isFinite(nearest) ? ` (nearest distance ${nearest})` : ''
				throw new Error(
					`site ${JSON.stringify(site.id)} (index ${site.index}) leaves the ${where}${detail}`
				)
			}
			if (site.kind === 'face' && faceRegion) {
				const selectedTris = faceRegion.triangleIndices
					.map((index) => tris[index])
					.filter((tri): tri is TriInfo => !!tri)
				if (!selectedTris.some((tri) => pointInTriangleWithTolerance(point, tri, tolerance)))
					throw new Error(
						`site ${JSON.stringify(site.id)} (index ${site.index}) leaves the selected face`
					)
			}

			const normal = matched.tri.normal
			const frame = orientedFrame(
				{
					point: matched.point,
					normal,
					...(tangent ? { tangent } : {}),
					...(xHint ? { xHint } : {}),
					...(rawFrame ? { frame: rawFrame } : {}),
				},
				orientation,
				`site ${JSON.stringify(site.id)}`
			)
			prepared.push({
				site,
				frame,
				origin: matched.point,
				normal,
				...(tangent ? { tangent } : {}),
			})
			siteInfos[site.index] = {
				...siteInfos[site.index],
				origin: matched.point,
				normal,
				frame,
			}
		} catch (error) {
			failSite(site, error instanceof Error ? error.message : String(error))
		}
	}

	if (failedSites.length > 0) {
		return {
			report: {
				ok: false,
				status: 'unresolved',
				mode: normalized.mode,
				orientation,
				tolerance,
				sites: siteInfos,
				appliedSites: [],
				excludedSites,
				failedSites,
				message: `unresolved site ${JSON.stringify(failedSites[0].id)}: ${failedSites[0].message}`,
			},
		}
	}

	if (prepared.length === 0) {
		const copy = copyMesh(host)
		const stats = meshStats(copy)
		return {
			mesh: copy,
			report: {
				ok: true,
				status: 'applied',
				mode: normalized.mode,
				orientation,
				tolerance,
				sites: siteInfos,
				appliedSites: [],
				excludedSites,
				failedSites: [],
				...stats,
				message: `no active sites (${excludedSites.length} excluded)`,
			},
		}
	}

	// Invoke each feature in site order before committing geometry, so one bad
	// feature result never publishes a partial pattern.
	const feature = opts.feature
	const featureResults: {
		prepared: (typeof prepared)[number]
		value: FeaturePatternFeatureResult
	}[] = []
	for (const item of prepared) {
		try {
			let value: FeaturePatternFeatureResult
			if (typeof feature === 'function') {
				const callbackValue = feature({
					index: item.site.index,
					id: item.site.id,
					frame: item.frame,
					origin: item.origin,
					normal: item.normal,
					...(item.tangent ? { tangent: item.tangent } : {}),
				})
				value = await callbackValue
			} else {
				value = feature
			}
			if (isMeshLike(value)) {
				featureResults.push({ prepared: item, value })
			} else if (isHoleSpec(value)) {
				const spec: HoleSpec = { ...value }
				if (spec.frame === undefined && spec.origin === undefined) spec.frame = item.frame
				featureResults.push({ prepared: item, value: spec })
			} else {
				throw new Error(
					`feature must return a hole spec or a cutter mesh (got ${value === null ? 'null' : typeof value})`
				)
			}
		} catch (error) {
			failSite(item.site, error instanceof Error ? error.message : String(error))
		}
	}
	if (failedSites.length > 0) {
		return {
			report: {
				ok: false,
				status: 'unresolved',
				mode: normalized.mode,
				orientation,
				tolerance,
				sites: siteInfos,
				appliedSites: [],
				excludedSites,
				failedSites,
				message: `site ${JSON.stringify(failedSites[0].id)} failed: ${failedSites[0].message}`,
			},
		}
	}

	const allHoles = featureResults.every((entry) => isHoleSpec(entry.value))
	const allCutters = featureResults.every((entry) => isMeshLike(entry.value))
	if (!allHoles && !allCutters)
		throw new Error(
			'featurePattern: feature results must be all hole specs or all cutter meshes (mixed results are not supported)'
		)

	let mesh: AMesh
	const failResult = (message: string): FeaturePatternResult => ({
		report: {
			ok: false,
			status: 'unresolved',
			mode: normalized.mode,
			orientation,
			tolerance,
			sites: siteInfos,
			appliedSites: [],
			excludedSites,
			failedSites,
			message: `site ${JSON.stringify(failedSites[0]?.id ?? 0)} failed: ${failedSites[0]?.message ?? message}`,
		},
	})

	if (allHoles) {
		const specs = featureResults.map((entry) => entry.value as HoleSpec)
		try {
			mesh = await holesMesh(host, specs)
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error)
			const match = /^hole\[(\d+)\]/.exec(message)
			const failedIndex = match ? Number(match[1]) : 0
			const item = prepared[Math.min(Math.max(0, failedIndex), prepared.length - 1)]
			if (item) failSite(item.site, message)
			else failedSites.push({ index: 0, id: 0, message })
			return failResult(message)
		}
	} else {
		let current: AMesh = host
		for (const entry of featureResults) {
			try {
				current = await subtract3(current, entry.value as AMesh)
			} catch (error) {
				failSite(entry.prepared.site, error instanceof Error ? error.message : String(error))
				break
			}
		}
		if (failedSites.length > 0) return failResult(failedSites[0].message)
		mesh = current
	}

	const output = mesh instanceof MeshBase ? mesh : copyMesh(mesh)
	const appliedSites = prepared.map((item) => item.site.id)
	for (const item of prepared) {
		siteInfos[item.site.index] = {
			...siteInfos[item.site.index],
			status: 'applied',
		}
	}
	const stats = meshStats(output)
	return {
		mesh: output,
		report: {
			ok: true,
			status: 'applied',
			mode: normalized.mode,
			orientation,
			tolerance,
			sites: siteInfos,
			appliedSites,
			excludedSites,
			failedSites: [],
			...stats,
			message: `applied ${appliedSites.length} site(s)${excludedSites.length ? `, ${excludedSites.length} excluded` : ''}`,
		},
	}
}
