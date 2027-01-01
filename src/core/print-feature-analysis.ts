import { type Computable, isComputation, isPromiseLike } from './computed'
import {
	type DiagnosticMode,
	normalizeDiagnosticMode,
	recordAutomaticDiagnostic,
} from './diagnostics'
import { analyzeGeometry, planeFrame } from './geometry-utils'
import { type FrameOptions, LocalFrameBase, frameBase } from './local-coordinate-frames'
import { currentPrintingSelection } from './manufacturing'
import type { AMesh } from './types/mesh'
import { flattenModelValues, getModelPathValue } from './types/parameters'

/**
 * Print feature analysis (`tsculpt/manufacturing`): measure thin walls, weak
 * pin sections, narrow slots and undersized embossed or engraved details in
 * build coordinates, compare them to per-feature process profile minima, and
 * report measured values, locations, deficits and sampling uncertainty.
 *
 * Wall/pin/slot measurements come from opposing surface distances sampled on
 * the mesh faces; pin sections also use cross sections perpendicular to each
 * connected mesh component's principal axes.
 * Raised and recessed marks are measured from parallel coplanar face patches
 * separated along their common normal. When sampling resolution cannot
 * distinguish a slot, the measurement stays in the report as unresolved with
 * the refinement it requires instead of being dropped or silently accepted.
 *
 * Every analysis is self-contained: no profile, resolution or calibration
 * state is shared between evaluations.
 */

type V3 = [number, number, number]

export const PRINT_FEATURE_KINDS = ['wall', 'pin', 'slot', 'embossed', 'engraved'] as const
export type PrintFeatureKind = (typeof PRINT_FEATURE_KINDS)[number]

export type PrintFeatureStatus = 'ok' | 'below-minimum' | 'unresolved'

export interface PrintFeatureProfile {
	/** Minimum printable wall thickness in mm. */
	minWallMm?: number
	/** Minimum printable pin section width/diameter in mm. */
	minPinMm?: number
	/** Alias of `minPinMm`. */
	minPinSectionMm?: number
	/** Alias of `minPinMm`. */
	minPinDiameterMm?: number
	/** Minimum printable slot width in mm. */
	minSlotMm?: number
	/** Alias of `minSlotMm`. */
	minSlotWidthMm?: number
	/** Minimum printable embossed detail height in mm. */
	minEmbossMm?: number
	/** Alias of `minEmbossMm`. */
	minEmbossedMm?: number
	/** Alias of `minEmbossMm`. */
	minEmbossedDetailMm?: number
	/** Alias of `minEmbossMm`. */
	minRaisedMm?: number
	/** Minimum printable engraved detail depth in mm. */
	minEngraveMm?: number
	/** Alias of `minEngraveMm`. */
	minEngravedMm?: number
	/** Alias of `minEngraveMm`. */
	minEngravedDetailMm?: number
	/** Alias of `minEngraveMm`. */
	minRecessedMm?: number
	/** Fallback minimum for both embossed and engraved details in mm. */
	minDetailMm?: number
	/** Optional process/profile name carried into the report. */
	name?: string
}

export interface PrintFeatureAnalysisOptions extends PrintFeatureProfile {
	/** Selected process profile: a preset id or a per-feature minima object. */
	profile?: PrintFeatureProfile | string
	/** Alias of `profile`. */
	processProfile?: PrintFeatureProfile | string
	/** Frame that maps part coordinates to the build coordinates of the mesh. Measurements are reported in this frame. Default identity. */
	partFrame?: FrameOptions | LocalFrameBase
	/** Alias of `partFrame`. */
	frame?: FrameOptions | LocalFrameBase
	/**
	 * Measurement/sampling resolution in mm. Slots at or below this width are
	 * reported as unresolved, and the value contributes to sampling
	 * uncertainty. Default `0.1`.
	 */
	resolutionMm?: number
	/** Alias of `resolutionMm`. */
	resolution?: number
	/** Alias of `resolutionMm`. */
	samplingResolutionMm?: number
	/** Spacing of pin cross sections along each component's principal axes in mm. Default `max(0.25, resolutionMm)`, capped by the slice budget. */
	sliceSpacingMm?: number
	/** Maximum pin slices per principal axis of each component. Default `48`. */
	maxSlices?: number
	/** Largest parallel-plane separation treated as an embossed/engraved detail height in mm. Default `max(2, 4 * emboss/engrave minima)`. */
	maxDetailHeightMm?: number
	/** Smallest parallel-plane separation treated as a detail height in mm. */
	minDetailHeightMm?: number
	/** Diagnostic mode for automatic findings. Default `'auto'`. */
	diagnostics?: DiagnosticMode
}

export interface PrintFeatureFinding {
	id: string
	kind: PrintFeatureKind
	status: PrintFeatureStatus
	/** Measured feature size (wall thickness, pin section, slot width or detail height/depth) in mm. */
	measuredMm: number
	/** Alias of `measuredMm`. */
	measuredValueMm: number
	/** Applicable per-feature profile minimum in mm. */
	thresholdMm: number
	/** Alias of `thresholdMm`. */
	limitMm: number
	/** Positive shortfall below the threshold in mm (`0` when at or above it). */
	deficitMm: number
	/** Representative location in the part frame. */
	location: V3
	/** Same location in build coordinates. */
	locationBuildFrame: V3
	/** Extent of the measured feature in the part frame. */
	bounds: { min: V3; max: V3 }
	/** Sampling uncertainty in mm. */
	uncertaintyMm: number
	/** Alias of `uncertaintyMm`. */
	samplingUncertaintyMm: number
	/** Required resolution refinement in mm for unresolved measurements. */
	requiredRefinementMm?: number
	/** Number of samples supporting the measurement. */
	sampleCount: number
	message: string
}

export interface PrintFeatureAnalysisReport {
	ok: boolean
	status: 'ok' | 'below-minimum' | 'unresolved'
	profileName: string
	profile: Required<
		Pick<
			PrintFeatureProfile,
			'minWallMm' | 'minPinMm' | 'minSlotMm' | 'minEmbossMm' | 'minEngraveMm'
		>
	>
	partFrame: {
		origin: V3
		xAxis: V3
		yAxis: V3
		zAxis: V3
		handedness: 1 | -1
	}
	resolutionMm: number
	sliceSpacingMm: number
	/** Every detected feature measurement (including passing ones). */
	measurements: PrintFeatureFinding[]
	/** Measurements below their threshold or unresolved. */
	findings: PrintFeatureFinding[]
	/** Alias of `findings`. */
	highlights: PrintFeatureFinding[]
	/** Below-minimum findings only. */
	violations: PrintFeatureFinding[]
	/** Unresolved measurements only. */
	unresolved: PrintFeatureFinding[]
	counts: Record<PrintFeatureKind, number>
	/** Mesh validity is reported separately; feature measurement does not depend on it. */
	mesh: {
		printability: string
		isWatertight: boolean
		isManifold: boolean
		isConsistentOrientation: boolean
		volumeMm3: number
	}
	message: string
}

export const DEFAULT_PRINT_FEATURE_PROFILE: Readonly<
	Required<
		Pick<
			PrintFeatureProfile,
			'minWallMm' | 'minPinMm' | 'minSlotMm' | 'minEmbossMm' | 'minEngraveMm'
		>
	>
> = Object.freeze({
	minWallMm: 0.8,
	minPinMm: 0.8,
	minSlotMm: 0.4,
	minEmbossMm: 0.4,
	minEngraveMm: 0.4,
})

export const PRINT_PROCESS_PROFILES: Readonly<Record<string, PrintFeatureProfile>> = Object.freeze({
	fdm: { ...DEFAULT_PRINT_FEATURE_PROFILE, name: 'fdm' },
	'fdm-fine': {
		minWallMm: 0.4,
		minPinMm: 0.4,
		minSlotMm: 0.2,
		minEmbossMm: 0.2,
		minEngraveMm: 0.2,
		name: 'fdm-fine',
	},
	sla: {
		minWallMm: 0.3,
		minPinMm: 0.3,
		minSlotMm: 0.15,
		minEmbossMm: 0.15,
		minEngraveMm: 0.15,
		name: 'sla',
	},
})

interface Thresholds {
	minWallMm: number
	minPinMm: number
	minSlotMm: number
	minEmbossMm: number
	minEngraveMm: number
}

interface NormalizedOptions {
	thresholds: Thresholds
	profileName: string
	resolutionMm: number
	sliceSpacingOptionMm?: number
	maxSlices: number
	maxDetailHeightMm: number
	minDetailHeightMm?: number
	partFrame: LocalFrameBase
	diagnostics: DiagnosticMode
}

// ---------------------------------------------------------------------------
// Small vector helpers
// ---------------------------------------------------------------------------

const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const scale = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s]
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: V3, b: V3): V3 => [
	a[1] * b[2] - a[2] * b[1],
	a[2] * b[0] - a[0] * b[2],
	a[0] * b[1] - a[1] * b[0],
]
const len = (a: V3): number => Math.hypot(a[0], a[1], a[2])
const distance = (a: V3, b: V3): number => len(sub(a, b))
const lerp = (a: V3, b: V3, t: number): V3 => add(a, scale(sub(b, a), t))

function toV3(v: readonly number[]): V3 {
	return [v[0]!, v[1]!, v[2]!]
}

function assertFiniteNumber(name: string, value: number): void {
	if (typeof value !== 'number' || !Number.isFinite(value))
		throw new Error(`print feature analysis: ${name} must be a finite number, got ${String(value)}`)
}

function assertPositiveOption(name: string, value: number): void {
	assertFiniteNumber(name, value)
	if (!(value > 0))
		throw new Error(`print feature analysis: ${name} must be positive, got ${value}`)
}

function assertNonNegativeOption(name: string, value: number): void {
	assertFiniteNumber(name, value)
	if (value < 0)
		throw new Error(`print feature analysis: ${name} must not be negative, got ${value}`)
}

function pickNumber(...values: (number | undefined)[]): number | undefined {
	for (const value of values) if (value !== undefined) return value
	return undefined
}

function resolveProfile(
	profileInput: PrintFeatureProfile | string | undefined,
	options: PrintFeatureAnalysisOptions
): { thresholds: Thresholds; profileName: string } {
	let source: PrintFeatureProfile = {}
	let profileName = 'custom'
	if (typeof profileInput === 'string') {
		const preset = PRINT_PROCESS_PROFILES[profileInput]
		if (!preset)
			throw new Error(
				`print feature analysis: unknown process profile "${profileInput}" (available: ${Object.keys(PRINT_PROCESS_PROFILES).join(', ')})`
			)
		source = preset
		profileName = profileInput
	} else if (profileInput && typeof profileInput === 'object') {
		source = profileInput
		profileName = source.name ?? 'custom'
	} else if (profileInput !== undefined) {
		throw new Error('print feature analysis: profile must be a process profile id or an object')
	}
	const merged: PrintFeatureProfile = { ...source, ...options }
	const detail = pickNumber(merged.minDetailMm)
	const validation = currentPrintingSelection()?.validation
	const sharedFeatureMin = validation?.minFeatureSizeMm
	const thresholds: Thresholds = {
		minWallMm:
			pickNumber(merged.minWallMm) ??
			validation?.minWallMm ??
			DEFAULT_PRINT_FEATURE_PROFILE.minWallMm,
		minPinMm:
			pickNumber(merged.minPinMm, merged.minPinSectionMm, merged.minPinDiameterMm) ??
			DEFAULT_PRINT_FEATURE_PROFILE.minPinMm,
		minSlotMm:
			pickNumber(merged.minSlotMm, merged.minSlotWidthMm) ??
			sharedFeatureMin ??
			DEFAULT_PRINT_FEATURE_PROFILE.minSlotMm,
		minEmbossMm:
			pickNumber(
				merged.minEmbossMm,
				merged.minEmbossedMm,
				merged.minEmbossedDetailMm,
				merged.minRaisedMm,
				detail
			) ??
			sharedFeatureMin ??
			DEFAULT_PRINT_FEATURE_PROFILE.minEmbossMm,
		minEngraveMm:
			pickNumber(
				merged.minEngraveMm,
				merged.minEngravedMm,
				merged.minEngravedDetailMm,
				merged.minRecessedMm,
				detail
			) ??
			sharedFeatureMin ??
			DEFAULT_PRINT_FEATURE_PROFILE.minEngraveMm,
	}
	assertNonNegativeOption('minWallMm', thresholds.minWallMm)
	assertNonNegativeOption('minPinMm', thresholds.minPinMm)
	assertNonNegativeOption('minSlotMm', thresholds.minSlotMm)
	assertNonNegativeOption('minEmbossMm', thresholds.minEmbossMm)
	assertNonNegativeOption('minEngraveMm', thresholds.minEngraveMm)
	if (merged.name && typeof merged.name === 'string') profileName = merged.name
	return { thresholds, profileName }
}

function normalizeOptions(options: PrintFeatureAnalysisOptions): NormalizedOptions {
	const profileInput = options.processProfile ?? options.profile
	const { thresholds, profileName } = resolveProfile(profileInput, options)
	const rawResolution = pickNumber(
		options.resolutionMm,
		options.samplingResolutionMm,
		options.resolution
	)
	const resolutionMm = rawResolution ?? 0.1
	assertPositiveOption('resolutionMm', resolutionMm)
	if (options.sliceSpacingMm !== undefined)
		assertPositiveOption('sliceSpacingMm', options.sliceSpacingMm)
	const maxSlices = options.maxSlices ?? 48
	if (!Number.isInteger(maxSlices) || maxSlices < 1)
		throw new Error(
			`print feature analysis: maxSlices must be a positive integer, got ${maxSlices}`
		)
	const defaultMaxDetail = Math.max(2, thresholds.minEmbossMm * 4, thresholds.minEngraveMm * 4)
	const maxDetailHeightMm = options.maxDetailHeightMm ?? defaultMaxDetail
	assertPositiveOption('maxDetailHeightMm', maxDetailHeightMm)
	if (options.minDetailHeightMm !== undefined)
		assertPositiveOption('minDetailHeightMm', options.minDetailHeightMm)
	const frameOption = options.partFrame ?? options.frame
	const partFrame =
		frameOption === undefined
			? frameBase()
			: frameOption instanceof LocalFrameBase
				? frameOption
				: frameBase(frameOption)
	return {
		thresholds,
		profileName,
		resolutionMm,
		sliceSpacingOptionMm: options.sliceSpacingMm,
		maxSlices,
		maxDetailHeightMm,
		minDetailHeightMm: options.minDetailHeightMm,
		partFrame,
		diagnostics: normalizeDiagnosticMode(options.diagnostics),
	}
}

// ---------------------------------------------------------------------------
// Triangle extraction and BVH ray casting
// ---------------------------------------------------------------------------

interface Tri {
	index: number
	p0: V3
	p1: V3
	p2: V3
	centroid: V3
	normal: V3
	area: number
	planeOffset: number
	minEdge: number
	maxEdge: number
	min: V3
	max: V3
}

interface BvhNode {
	min: V3
	max: V3
	indices?: number[]
	left?: BvhNode
	right?: BvhNode
}

function collectTriangles(mesh: AMesh): { tris: Tri[]; diagonal: number; min: V3; max: V3 } {
	const faces = mesh.faces
	const vectors = mesh.vectors
	const tris: Tri[] = []
	const min: V3 = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY]
	const max: V3 = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY]
	for (const face of faces) {
		const indices = [face[0], face[1], face[2]]
		if (!indices.every((i) => Number.isInteger(i) && i >= 0 && i < vectors.length)) continue
		const raw = indices.map((i) => vectors[i]!)
		if (!raw.every((p) => p.every((c) => Number.isFinite(c)))) continue
		const p0 = toV3(raw[0]!)
		const p1 = toV3(raw[1]!)
		const p2 = toV3(raw[2]!)
		const e1 = sub(p1, p0)
		const e2 = sub(p2, p0)
		const c = cross(e1, e2)
		const doubleArea = len(c)
		if (!(doubleArea > 0)) continue
		const normal = scale(c, 1 / doubleArea)
		const centroid: V3 = [
			(p0[0] + p1[0] + p2[0]) / 3,
			(p0[1] + p1[1] + p2[1]) / 3,
			(p0[2] + p1[2] + p2[2]) / 3,
		]
		for (const p of [p0, p1, p2]) {
			for (let a = 0; a < 3; a++) {
				if (p[a]! < min[a]!) min[a] = p[a]!
				if (p[a]! > max[a]!) max[a] = p[a]!
			}
		}
		const edges = [len(sub(p1, p0)), len(sub(p2, p1)), len(sub(p0, p2))]
		tris.push({
			index: tris.length,
			p0,
			p1,
			p2,
			centroid,
			normal,
			area: doubleArea / 2,
			planeOffset: dot(normal, centroid),
			minEdge: Math.min(...edges),
			maxEdge: Math.max(...edges),
			min: [
				Math.min(p0[0], p1[0], p2[0]),
				Math.min(p0[1], p1[1], p2[1]),
				Math.min(p0[2], p1[2], p2[2]),
			],
			max: [
				Math.max(p0[0], p1[0], p2[0]),
				Math.max(p0[1], p1[1], p2[1]),
				Math.max(p0[2], p1[2], p2[2]),
			],
		})
	}
	const diagonal = Number.isFinite(min[0])
		? Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2])
		: 0
	return {
		tris,
		diagonal,
		min: Number.isFinite(min[0]) ? min : [0, 0, 0],
		max: Number.isFinite(max[0]) ? max : [0, 0, 0],
	}
}

function buildBvh(tris: readonly Tri[], indices: number[], depth = 0): BvhNode | null {
	if (indices.length === 0) return null
	const min: V3 = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY]
	const max: V3 = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY]
	for (const index of indices) {
		const tri = tris[index]!
		for (let a = 0; a < 3; a++) {
			if (tri.min[a]! < min[a]!) min[a] = tri.min[a]!
			if (tri.max[a]! > max[a]!) max[a] = tri.max[a]!
		}
	}
	if (indices.length <= 8 || depth > 32) return { min, max, indices }
	const centerMin: V3 = [
		Number.POSITIVE_INFINITY,
		Number.POSITIVE_INFINITY,
		Number.POSITIVE_INFINITY,
	]
	const centerMax: V3 = [
		Number.NEGATIVE_INFINITY,
		Number.NEGATIVE_INFINITY,
		Number.NEGATIVE_INFINITY,
	]
	for (const index of indices) {
		const c = tris[index]!.centroid
		for (let a = 0; a < 3; a++) {
			if (c[a]! < centerMin[a]!) centerMin[a] = c[a]!
			if (c[a]! > centerMax[a]!) centerMax[a] = c[a]!
		}
	}
	const extents: V3 = [
		centerMax[0] - centerMin[0],
		centerMax[1] - centerMin[1],
		centerMax[2] - centerMin[2],
	]
	let axis = 0
	if (extents[1] > extents[axis]) axis = 1
	if (extents[2] > extents[axis]) axis = 2
	const sorted = [...indices].sort(
		(a, b) => tris[a]!.centroid[axis]! - tris[b]!.centroid[axis]! || tris[a]!.index - tris[b]!.index
	)
	const mid = Math.floor(sorted.length / 2)
	const left = buildBvh(tris, sorted.slice(0, mid), depth + 1)
	const right = buildBvh(tris, sorted.slice(mid), depth + 1)
	return { min, max, left: left ?? undefined, right: right ?? undefined }
}

function intersectAabb(node: BvhNode, origin: V3, dir: V3, maxT: number): number | null {
	let tMin = 0
	let tMax = maxT
	for (let a = 0; a < 3; a++) {
		const o = origin[a]!
		const d = dir[a]!
		if (Math.abs(d) < 1e-15) {
			if (o < node.min[a]! || o > node.max[a]!) return null
			continue
		}
		let t1 = (node.min[a]! - o) / d
		let t2 = (node.max[a]! - o) / d
		if (t1 > t2) [t1, t2] = [t2, t1]
		if (t1 > tMin) tMin = t1
		if (t2 < tMax) tMax = t2
		if (tMin > tMax) return null
	}
	return tMin
}

interface RayHit {
	tri: Tri
	point: V3
	distance: number
}

function rayIntersect(
	tris: readonly Tri[],
	root: BvhNode | null,
	origin: V3,
	dir: V3,
	excludeIndex: number,
	referenceNormal: V3,
	opposingOnly: boolean,
	maxT: number,
	epsilon: number
): RayHit | null {
	if (!root) return null
	let bestT = maxT
	let bestTri: Tri | null = null
	const stack: BvhNode[] = [root]
	while (stack.length > 0) {
		const node = stack.pop()!
		const enter = intersectAabb(node, origin, dir, bestT)
		if (enter === null) continue
		if (node.indices) {
			for (const index of node.indices) {
				if (index === excludeIndex) continue
				const tri = tris[index]!
				if (opposingOnly && dot(tri.normal, referenceNormal) > -0.5) continue
				const e1 = sub(tri.p1, tri.p0)
				const e2 = sub(tri.p2, tri.p0)
				const pvec = cross(dir, e2)
				const det = dot(e1, pvec)
				if (Math.abs(det) < 1e-14) continue
				const inv = 1 / det
				const tvec = sub(origin, tri.p0)
				const u = dot(tvec, pvec) * inv
				if (u < -1e-7 || u > 1 + 1e-7) continue
				const qvec = cross(tvec, e1)
				const v = dot(dir, qvec) * inv
				if (v < -1e-7 || u + v > 1 + 1e-7) continue
				const t = dot(e2, qvec) * inv
				if (t <= epsilon || t >= bestT) continue
				bestT = t
				bestTri = tri
			}
		} else {
			if (node.left) stack.push(node.left)
			if (node.right) stack.push(node.right)
		}
	}
	if (!bestTri) return null
	const point = add(origin, scale(dir, bestT))
	return { tri: bestTri, point, distance: len(sub(point, origin)) }
}

// ---------------------------------------------------------------------------
// Feature measurements
// ---------------------------------------------------------------------------

interface RawFeature {
	kind: PrintFeatureKind
	measuredMm: number
	location: V3
	boundsMin: V3
	boundsMax: V3
	boundsPoints?: V3[]
	sampleCount: number
	uncertaintyMm: number
	requiredRefinementMm?: number
	unresolved?: boolean
}

interface PinFeature {
	measuredMm: number
	location: V3
	min: V3
	max: V3
	points: V3[]
	sampleCount: number
}
/** @internal exported for tests of the measurement helpers is not needed. */

function minCaliperWidth(points: readonly { x: number; y: number }[]): number {
	if (points.length < 3) return 0
	let best = Number.POSITIVE_INFINITY
	for (let i = 0; i < points.length; i++) {
		const a = points[i]!
		const b = points[(i + 1) % points.length]!
		const dx = b.x - a.x
		const dy = b.y - a.y
		const l = Math.hypot(dx, dy)
		if (!(l > 0)) continue
		const nx = -dy / l
		const ny = dx / l
		let lo = Number.POSITIVE_INFINITY
		let hi = Number.NEGATIVE_INFINITY
		for (const p of points) {
			const proj = p.x * nx + p.y * ny
			if (proj < lo) lo = proj
			if (proj > hi) hi = proj
		}
		const width = hi - lo
		if (width < best) best = width
	}
	return Number.isFinite(best) ? best : 0
}

function polygonArea(points: readonly { x: number; y: number }[]): number {
	let twice = 0
	for (let i = 0; i < points.length; i++) {
		const a = points[i]!
		const b = points[(i + 1) % points.length]!
		twice += a.x * b.y - b.x * a.y
	}
	return twice / 2
}

function polygonCentroid(points: readonly { x: number; y: number }[]): { x: number; y: number } {
	const area = polygonArea(points)
	if (!(Math.abs(area) > 0)) {
		const n = Math.max(1, points.length)
		return {
			x: points.reduce((sum, p) => sum + p.x, 0) / n,
			y: points.reduce((sum, p) => sum + p.y, 0) / n,
		}
	}
	let cx = 0
	let cy = 0
	for (let i = 0; i < points.length; i++) {
		const a = points[i]!
		const b = points[(i + 1) % points.length]!
		const f = a.x * b.y - b.x * a.y
		cx += (a.x + b.x) * f
		cy += (a.y + b.y) * f
	}
	return { x: cx / (6 * area), y: cy / (6 * area) }
}

interface Loop2D {
	points: { x: number; y: number }[]
	area: number
}

function pointInPolygon2D(
	point: { x: number; y: number },
	polygon: readonly { x: number; y: number }[]
): boolean {
	let inside = false
	for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
		const a = polygon[i]!
		const b = polygon[j]!
		if (
			a.y > point.y !== b.y > point.y &&
			point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x
		)
			inside = !inside
	}
	return inside
}

/** Slice triangles with a plane and return closed loops in the plane's 2D frame, outer loops only. */
function sliceLoops(
	tris: readonly Tri[],
	normal: V3,
	coord: number,
	u: V3,
	v: V3,
	diagonal: number
): Loop2D[] {
	const eps = Math.max(diagonal * 1e-9, 1e-9)
	const segments: [V3, V3][] = []
	for (const tri of tris) {
		const points = [tri.p0, tri.p1, tri.p2]
		const dists = points.map((p) => dot(normal, p) - coord)
		if (dists.every((d) => Math.abs(d) <= eps)) continue
		const crossings: V3[] = []
		for (let i = 0; i < 3; i++) {
			const j = (i + 1) % 3
			const da = dists[i]!
			const db = dists[j]!
			if ((da > eps && db < -eps) || (da < -eps && db > eps)) {
				crossings.push(lerp(points[i]!, points[j]!, da / (da - db)))
			}
		}
		if (crossings.length === 2) {
			segments.push([crossings[0]!, crossings[1]!])
		} else if (crossings.length > 2) {
			// Degenerate but finite: keep the farthest pair.
			let best = 0
			let pair: [V3, V3] = [crossings[0]!, crossings[1]!]
			for (let i = 0; i < crossings.length; i++)
				for (let j = i + 1; j < crossings.length; j++) {
					const d = distance(crossings[i]!, crossings[j]!)
					if (d > best) {
						best = d
						pair = [crossings[i]!, crossings[j]!]
					}
				}
			if (best > eps) segments.push(pair)
		}
	}
	if (segments.length === 0) return []
	// Stitch segment endpoints with a tolerance-aware spatial hash. A fixed grid
	// rounding key splits shared intersections that happen to straddle a cell
	// boundary, which silently drops whole loops at some slice positions.
	const weldTol = Math.max(diagonal * 1e-5, 1e-4)
	const cellSize = weldTol
	const nodes: V3[] = []
	const cells = new Map<string, number[]>()
	const cellKey = (cx: number, cy: number, cz: number) => `${cx},${cy},${cz}`
	const nodeFor = (p: V3): number => {
		const cx = Math.floor(p[0] / cellSize)
		const cy = Math.floor(p[1] / cellSize)
		const cz = Math.floor(p[2] / cellSize)
		for (let dx = -1; dx <= 1; dx++)
			for (let dy = -1; dy <= 1; dy++)
				for (let dz = -1; dz <= 1; dz++) {
					const list = cells.get(cellKey(cx + dx, cy + dy, cz + dz))
					if (!list) continue
					for (const id of list) {
						if (distance(nodes[id]!, p) <= weldTol) return id
					}
				}
		const id = nodes.length
		nodes.push(p)
		const key = cellKey(cx, cy, cz)
		const list = cells.get(key)
		if (list) list.push(id)
		else cells.set(key, [id])
		return id
	}
	const adjacency = new Map<number, number[]>()
	const segmentKeys: [number, number][] = []
	const seenEdges = new Set<string>()
	const pairKey = (a: number, b: number) => (a < b ? `${a}|${b}` : `${b}|${a}`)
	for (const [a, b] of segments) {
		const ia = nodeFor(a)
		const ib = nodeFor(b)
		if (ia === ib) continue
		const key = pairKey(ia, ib)
		if (seenEdges.has(key)) continue
		seenEdges.add(key)
		segmentKeys.push([ia, ib])
		const la = adjacency.get(ia)
		if (la) la.push(ib)
		else adjacency.set(ia, [ib])
		const lb = adjacency.get(ib)
		if (lb) lb.push(ia)
		else adjacency.set(ib, [ia])
	}
	const used = new Set<string>()
	const loops: Loop2D[] = []
	for (const [startA, startB] of segmentKeys) {
		const firstEdge = pairKey(startA, startB)
		if (used.has(firstEdge)) continue
		const ids = [startA]
		used.add(firstEdge)
		let current = startB
		while (current !== startA) {
			ids.push(current)
			const neighbours = adjacency.get(current) ?? []
			const next = neighbours.find((candidate) => !used.has(pairKey(current, candidate)))
			if (next === undefined) break
			used.add(pairKey(current, next))
			current = next
		}
		if (current !== startA || ids.length < 3) continue
		const points = ids.map((id) => nodes[id]!).map((p) => ({ x: dot(p, u), y: dot(p, v) }))
		const area = polygonArea(points)
		if (!(Math.abs(area) > diagonal * diagonal * 1e-10)) continue
		loops.push({ points, area })
	}
	if (loops.length <= 1) return loops
	const sorted = [...loops].sort((a, b) => Math.abs(b.area) - Math.abs(a.area))
	const outers: Loop2D[] = []
	for (const loop of sorted) {
		const centroid = polygonCentroid(loop.points)
		const contained = outers.some((outer) => pointInPolygon2D(centroid, outer.points))
		if (!contained) outers.push(loop)
	}
	return outers
}

function triangleComponents(tris: readonly Tri[], diagonal: number): Tri[][] {
	const parent = tris.map((_, index) => index)
	const find = (index: number): number => {
		let root = index
		while (parent[root] !== root) root = parent[root]!
		let current = index
		while (parent[current] !== current) {
			const next = parent[current]!
			parent[current] = root
			current = next
		}
		return root
	}
	const union = (a: number, b: number): void => {
		const ra = find(a)
		const rb = find(b)
		if (ra !== rb) parent[rb] = ra
	}
	const weldTol = Math.max(diagonal * 1e-6, 1e-9)
	const firstByVertex = new Map<string, number>()
	const keyOf = (p: V3): string =>
		`${Math.round(p[0] / weldTol)},${Math.round(p[1] / weldTol)},${Math.round(p[2] / weldTol)}`
	for (let index = 0; index < tris.length; index++) {
		const tri = tris[index]!
		for (const p of [tri.p0, tri.p1, tri.p2]) {
			const key = keyOf(p)
			const previous = firstByVertex.get(key)
			if (previous === undefined) firstByVertex.set(key, index)
			else union(previous, index)
		}
	}
	const groups = new Map<number, Tri[]>()
	for (let index = 0; index < tris.length; index++) {
		const root = find(index)
		const group = groups.get(root)
		if (group) group.push(tris[index]!)
		else groups.set(root, [tris[index]!])
	}
	return [...groups.values()]
}

/** Jacobi eigen-decomposition of a symmetric 3x3 covariance matrix. */
function symmetricEigenvectors3(matrix: number[][]): V3[] {
	const a = matrix.map((row) => row.slice())
	const v = [
		[1, 0, 0],
		[0, 1, 0],
		[0, 0, 1],
	]
	for (let iteration = 0; iteration < 32; iteration++) {
		let p = 0
		let q = 1
		let max = Math.abs(a[0]![1]!)
		for (const [i, j] of [
			[0, 1],
			[0, 2],
			[1, 2],
		] as const) {
			const value = Math.abs(a[i]![j]!)
			if (value > max) {
				max = value
				p = i
				q = j
			}
		}
		if (max < 1e-12) break
		const theta = 0.5 * Math.atan2(2 * a[p]![q]!, a[q]![q]! - a[p]![p]!)
		const c = Math.cos(theta)
		const s = Math.sin(theta)
		for (let k = 0; k < 3; k++) {
			if (k === p || k === q) continue
			const akp = a[k]![p]!
			const akq = a[k]![q]!
			a[k]![p] = c * akp - s * akq
			a[p]![k] = a[k]![p]!
			a[k]![q] = s * akp + c * akq
			a[q]![k] = a[k]![q]!
		}
		const app = a[p]![p]!
		const aqq = a[q]![q]!
		const apq = a[p]![q]!
		a[p]![p] = c * c * app - 2 * s * c * apq + s * s * aqq
		a[q]![q] = s * s * app + 2 * s * c * apq + c * c * aqq
		a[p]![q] = 0
		a[q]![p] = 0
		for (let k = 0; k < 3; k++) {
			const vkp = v[k]![p]!
			const vkq = v[k]![q]!
			v[k]![p] = c * vkp - s * vkq
			v[k]![q] = s * vkp + c * vkq
		}
	}
	const axes: V3[] = []
	for (let column = 0; column < 3; column++) {
		const raw: V3 = [v[0]![column]!, v[1]![column]!, v[2]![column]!]
		const length = len(raw)
		if (length > 0) axes.push(scale(raw, 1 / length))
	}
	return axes
}

function detectPins(
	tris: readonly Tri[],
	options: NormalizedOptions,
	scanLimitPin: number,
	diagonal: number
): PinFeature[] {
	const sliceEpsilon = Math.max(diagonal * 1e-9, 1e-9)
	const allPins: PinFeature[] = []
	for (const component of triangleComponents(tris, diagonal)) {
		if (component.length === 0) continue
		let totalArea = 0
		const firstSum: V3 = [0, 0, 0]
		const secondSum = [
			[0, 0, 0],
			[0, 0, 0],
			[0, 0, 0],
		]
		for (const tri of component) {
			const area = tri.area
			const s = add(add(tri.p0, tri.p1), tri.p2)
			for (let i = 0; i < 3; i++) firstSum[i] += (area * s[i]!) / 3
			for (let i = 0; i < 3; i++)
				for (let j = 0; j < 3; j++) {
					secondSum[i]![j] +=
						(area / 12) *
						(s[i]! * s[j]! +
							tri.p0[i]! * tri.p0[j]! +
							tri.p1[i]! * tri.p1[j]! +
							tri.p2[i]! * tri.p2[j]!)
				}
			totalArea += area
		}
		if (!(totalArea > 0)) continue
		const centroid = scale(firstSum, 1 / totalArea)
		const covariance = [
			[0, 0, 0],
			[0, 0, 0],
			[0, 0, 0],
		]
		for (let i = 0; i < 3; i++)
			for (let j = 0; j < 3; j++)
				covariance[i]![j] = secondSum[i]![j]! / totalArea - centroid[i]! * centroid[j]!
		// Slice perpendicular to the component's own principal axes so widths,
		// counts and bounds do not depend on how the part is oriented in build space.
		const axes = symmetricEigenvectors3(covariance)
		const rawClusters: PinFeature[] = []
		for (const axis of axes) {
			let minCoord = Number.POSITIVE_INFINITY
			let maxCoord = Number.NEGATIVE_INFINITY
			for (const tri of component)
				for (const p of [tri.p0, tri.p1, tri.p2]) {
					const projection = dot(axis, p)
					if (projection < minCoord) minCoord = projection
					if (projection > maxCoord) maxCoord = projection
				}
			const span = maxCoord - minCoord
			if (!(span > sliceEpsilon)) continue
			const spacing = Math.max(
				options.sliceSpacingOptionMm ?? Math.max(0.25, options.resolutionMm),
				span / options.maxSlices
			)
			const frame2 = planeFrame(axis)
			const u: V3 = [frame2.u[0], frame2.u[1], frame2.u[2]]
			const v: V3 = [frame2.v[0], frame2.v[1], frame2.v[2]]
			const sliceCount = Math.max(1, Math.ceil(span / spacing - 1e-9))
			const sliceStep = span / sliceCount
			interface AxisCluster {
				axis: V3
				centerU: number
				centerV: number
				minCoord: number
				maxCoord: number
				lastCoord: number
				firstCoord: number
				measuredMm: number
				sampleCount: number
				points: V3[]
				firstPoints: V3[]
				lastPoints: V3[]
				min: V3
				max: V3
			}
			const clusters: AxisCluster[] = []
			for (let s = 0; s < sliceCount; s++) {
				const coord = minCoord + (s + 0.5) * sliceStep
				const origin = scale(axis, coord)
				const loops = sliceLoops(component, axis, coord, u, v, diagonal)
				for (const loop of loops) {
					const points = loop.points
					if (points.length < 3) continue
					let minU = Number.POSITIVE_INFINITY
					let maxU = Number.NEGATIVE_INFINITY
					let minV = Number.POSITIVE_INFINITY
					let maxV = Number.NEGATIVE_INFINITY
					for (const p of points) {
						if (p.x < minU) minU = p.x
						if (p.x > maxU) maxU = p.x
						if (p.y < minV) minV = p.y
						if (p.y > maxV) maxV = p.y
					}
					const dimU = maxU - minU
					const dimV = maxV - minV
					if (!(dimU > sliceEpsilon) || !(dimV > sliceEpsilon)) continue
					if (Math.max(dimU, dimV) > scanLimitPin) continue
					const width = minCaliperWidth(points)
					if (!(width > sliceEpsilon) || width > scanLimitPin) continue
					const centroid2 = polygonCentroid(points)
					const loopPoints = points.map((p) => add(origin, add(scale(u, p.x), scale(v, p.y))))
					const min: V3 = [
						Number.POSITIVE_INFINITY,
						Number.POSITIVE_INFINITY,
						Number.POSITIVE_INFINITY,
					]
					const max: V3 = [
						Number.NEGATIVE_INFINITY,
						Number.NEGATIVE_INFINITY,
						Number.NEGATIVE_INFINITY,
					]
					for (const w of loopPoints) {
						for (let a = 0; a < 3; a++) {
							if (w[a]! < min[a]!) min[a] = w[a]!
							if (w[a]! > max[a]!) max[a] = w[a]!
						}
					}
					const centerTol = Math.max(scanLimitPin * 1.5, sliceStep * 2)
					let cluster = clusters.find(
						(candidate) =>
							Math.abs(coord - candidate.lastCoord) <= sliceStep * 1.5 &&
							Math.hypot(centroid2.x - candidate.centerU, centroid2.y - candidate.centerV) <=
								centerTol
					)
					if (!cluster) {
						cluster = {
							axis,
							centerU: centroid2.x,
							centerV: centroid2.y,
							minCoord: coord,
							maxCoord: coord,
							lastCoord: coord,
							firstCoord: coord,
							measuredMm: width,
							sampleCount: 1,
							points: loopPoints.slice(),
							firstPoints: loopPoints.slice(),
							lastPoints: loopPoints.slice(),
							min,
							max,
						}
						clusters.push(cluster)
					} else {
						const count = cluster.sampleCount
						const previousLast = cluster.lastCoord
						cluster.centerU = (cluster.centerU * count + centroid2.x) / (count + 1)
						cluster.centerV = (cluster.centerV * count + centroid2.y) / (count + 1)
						cluster.sampleCount = count + 1
						cluster.minCoord = Math.min(cluster.minCoord, coord)
						cluster.maxCoord = Math.max(cluster.maxCoord, coord)
						cluster.lastCoord = coord
						cluster.measuredMm = Math.min(cluster.measuredMm, width)
						cluster.points.push(...loopPoints)
						if (coord < cluster.firstCoord) {
							cluster.firstCoord = coord
							cluster.firstPoints = loopPoints.slice()
						}
						if (coord > previousLast) cluster.lastPoints = loopPoints.slice()
						for (let a = 0; a < 3; a++) {
							if (min[a]! < cluster.min[a]!) cluster.min[a] = min[a]!
							if (max[a]! > cluster.max[a]!) cluster.max[a] = max[a]!
						}
					}
				}
			}
			for (const cluster of clusters) {
				const coordMid = (cluster.minCoord + cluster.maxCoord) / 2
				const origin = scale(cluster.axis, coordMid)
				const frame2 = planeFrame(cluster.axis)
				const u: V3 = [frame2.u[0], frame2.u[1], frame2.u[2]]
				const v: V3 = [frame2.v[0], frame2.v[1], frame2.v[2]]
				const location = add(origin, add(scale(u, cluster.centerU), scale(v, cluster.centerV)))
				const points = cluster.points.slice()
				const firstShift = cluster.minCoord - sliceStep / 2 - cluster.firstCoord
				const lastShift = cluster.maxCoord + sliceStep / 2 - cluster.lastCoord
				for (const p of cluster.firstPoints) points.push(add(p, scale(cluster.axis, firstShift)))
				for (const p of cluster.lastPoints) points.push(add(p, scale(cluster.axis, lastShift)))
				const min: V3 = [
					Number.POSITIVE_INFINITY,
					Number.POSITIVE_INFINITY,
					Number.POSITIVE_INFINITY,
				]
				const max: V3 = [
					Number.NEGATIVE_INFINITY,
					Number.NEGATIVE_INFINITY,
					Number.NEGATIVE_INFINITY,
				]
				for (const w of points)
					for (let a = 0; a < 3; a++) {
						if (w[a]! < min[a]!) min[a] = w[a]!
						if (w[a]! > max[a]!) max[a] = w[a]!
					}
				rawClusters.push({
					measuredMm: cluster.measuredMm,
					location,
					min,
					max,
					points,
					sampleCount: cluster.sampleCount,
				})
			}
		}
		// Deduplicate pin detections from different axes of the same component.
		const unique: PinFeature[] = []
		for (const candidate of rawClusters) {
			const existing = unique.find(
				(feature) =>
					distance(feature.location, candidate.location) <=
						Math.max(scanLimitPin * 1.5, options.resolutionMm * 4) ||
					(feature.min[0]! <= candidate.max[0]! &&
						feature.max[0]! >= candidate.min[0]! &&
						feature.min[1]! <= candidate.max[1]! &&
						feature.max[1]! >= candidate.min[1]! &&
						feature.min[2]! <= candidate.max[2]! &&
						feature.max[2]! >= candidate.min[2]!)
			)
			if (!existing) {
				unique.push(candidate)
				continue
			}
			const existingCount = existing.sampleCount
			existing.measuredMm = Math.min(existing.measuredMm, candidate.measuredMm)
			existing.sampleCount = Math.max(existing.sampleCount, candidate.sampleCount)
			if (candidate.sampleCount > existingCount) existing.location = candidate.location
			existing.points.push(...candidate.points)
			for (let a = 0; a < 3; a++) {
				if (candidate.min[a]! < existing.min[a]!) existing.min[a] = candidate.min[a]!
				if (candidate.max[a]! > existing.max[a]!) existing.max[a] = candidate.max[a]!
			}
		}
		allPins.push(...unique)
	}
	return allPins
}

interface PlaneCluster {
	normal: V3
	offset: number
	area: number
	centroidWeighted: V3
	weightSum: number
	triIndices: number[]
	uMin: number
	uMax: number
	vMin: number
	vMax: number
	min: V3
	max: V3
}

interface MarkFeature {
	kind: 'embossed' | 'engraved'
	measuredMm: number
	location: V3
	normal: V3
	min: V3
	max: V3
	points: V3[]
	sampleCount: number
	faceIndices: number[]
}

function normalKey(n: V3): string {
	// Canonical orientation so opposite-facing parallel planes stay separate
	// while small numerical differences still merge.
	const sign =
		n[0] < -1e-9 ? -1 : n[0] > 1e-9 ? 1 : n[1] < -1e-9 ? -1 : n[1] > 1e-9 ? 1 : n[2] < 0 ? -1 : 1
	const s = sign
	return `${Math.round(n[0] * s * 1000)},${Math.round(n[1] * s * 1000)},${Math.round(n[2] * s * 1000)}`
}

function detectMarks(
	tris: readonly Tri[],
	options: NormalizedOptions,
	diagonal: number
): MarkFeature[] {
	const planeTol = Math.max(diagonal * 1e-5, 1e-4)
	const buckets = new Map<string, PlaneCluster[]>()
	for (const tri of tris) {
		const key = normalKey(tri.normal)
		let bucket = buckets.get(key)
		if (!bucket) {
			bucket = []
			buckets.set(key, bucket)
		}
		let cluster = bucket.find(
			(candidate) =>
				dot(candidate.normal, tri.normal) > 0.9995 &&
				Math.abs(candidate.offset - tri.planeOffset) <= planeTol
		)
		if (!cluster) {
			cluster = {
				normal: tri.normal,
				offset: tri.planeOffset,
				area: 0,
				centroidWeighted: [0, 0, 0],
				weightSum: 0,
				triIndices: [],
				uMin: Number.POSITIVE_INFINITY,
				uMax: Number.NEGATIVE_INFINITY,
				vMin: Number.POSITIVE_INFINITY,
				vMax: Number.NEGATIVE_INFINITY,
				min: [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY],
				max: [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY],
			}
			bucket.push(cluster)
		}
		cluster.area += tri.area
		cluster.centroidWeighted = add(cluster.centroidWeighted, scale(tri.centroid, tri.area))
		cluster.weightSum += tri.area
		cluster.triIndices.push(tri.index)
		for (const p of [tri.p0, tri.p1, tri.p2]) {
			for (let a = 0; a < 3; a++) {
				if (p[a]! < cluster.min[a]!) cluster.min[a] = p[a]!
				if (p[a]! > cluster.max[a]!) cluster.max[a] = p[a]!
			}
		}
	}
	// Project plane-cluster bounds into each cluster's in-plane frame.
	for (const bucket of buckets.values()) {
		for (const cluster of bucket) {
			const frame2 = planeFrame(cluster.normal)
			const u: V3 = [frame2.u[0], frame2.u[1], frame2.u[2]]
			const v: V3 = [frame2.v[0], frame2.v[1], frame2.v[2]]
			for (const triIndex of cluster.triIndices) {
				const tri = tris[triIndex]!
				for (const p of [tri.p0, tri.p1, tri.p2]) {
					const pu = dot(p, u)
					const pv = dot(p, v)
					if (pu < cluster.uMin) cluster.uMin = pu
					if (pu > cluster.uMax) cluster.uMax = pu
					if (pv < cluster.vMin) cluster.vMin = pv
					if (pv > cluster.vMax) cluster.vMax = pv
				}
			}
		}
	}
	const minHeight = options.minDetailHeightMm ?? Math.max(diagonal * 1e-6, 1e-4)
	const details = new Map<string, { mark: MarkFeature; detailArea: number; baseArea: number }>()
	const allClusters = [...buckets.values()].flat()
	// Group near-parallel same-facing planes regardless of rounding bucket, so a
	// tiny normal difference after a rotated/translated build placement can
	// never separate a detail plane from its base shelf.
	const normalGroups: PlaneCluster[][] = []
	for (const cluster of allClusters) {
		const group = normalGroups.find(
			(candidate) => dot(candidate[0]!.normal, cluster.normal) > 0.9995
		)
		if (group) group.push(cluster)
		else normalGroups.push([cluster])
	}
	// Project the candidate detail's vertices into the base cluster's own plane
	// basis. Comparing both clusters in one shared frame makes containment
	// invariant to each cluster's independently chosen in-plane basis.
	const containsInFrame = (base: PlaneCluster, other: PlaneCluster, tol: number): boolean => {
		const frame2 = planeFrame(base.normal)
		const u: V3 = [frame2.u[0], frame2.u[1], frame2.u[2]]
		const v: V3 = [frame2.v[0], frame2.v[1], frame2.v[2]]
		let uMin = Number.POSITIVE_INFINITY
		let uMax = Number.NEGATIVE_INFINITY
		let vMin = Number.POSITIVE_INFINITY
		let vMax = Number.NEGATIVE_INFINITY
		for (const triIndex of other.triIndices) {
			const tri = tris[triIndex]!
			for (const p of [tri.p0, tri.p1, tri.p2]) {
				const pu = dot(p, u)
				const pv = dot(p, v)
				if (pu < uMin) uMin = pu
				if (pu > uMax) uMax = pu
				if (pv < vMin) vMin = pv
				if (pv > vMax) vMax = pv
			}
		}
		return (
			uMin >= base.uMin - tol &&
			uMax <= base.uMax + tol &&
			vMin >= base.vMin - tol &&
			vMax <= base.vMax + tol
		)
	}
	const boxTol = Math.max(diagonal * 1e-4, 1e-4)
	for (const bucket of normalGroups) {
		for (let i = 0; i < bucket.length; i++) {
			const a = bucket[i]!
			if (!(a.area > 0) || !(a.weightSum > 0)) continue
			for (let j = i + 1; j < bucket.length; j++) {
				const b = bucket[j]!
				if (!(b.area > 0) || !(b.weightSum > 0)) continue
				if (dot(a.normal, b.normal) < 0.9999) continue
				const base = a.area > b.area ? a : b
				const detail = base === a ? b : a
				if (!(detail.area < base.area * 0.95)) continue
				const location = scale(detail.centroidWeighted, 1 / detail.weightSum)
				const signed = dot(
					sub(location, scale(base.centroidWeighted, 1 / base.weightSum)),
					base.normal
				)
				const height = Math.abs(signed)
				if (!(height >= minHeight) || height > options.maxDetailHeightMm) continue
				if (!containsInFrame(base, detail, boxTol) || containsInFrame(detail, base, boxTol))
					continue
				const key = detail.triIndices
					.slice()
					.sort((x, y) => x - y)
					.join(',')
				const kind: 'embossed' | 'engraved' = signed > 0 ? 'embossed' : 'engraved'
				const existing = details.get(key)
				if (existing && existing.baseArea >= base.area) continue
				details.set(key, {
					detailArea: detail.area,
					baseArea: base.area,
					mark: {
						kind,
						measuredMm: height,
						location,
						normal: base.normal,
						min: detail.min,
						max: detail.max,
						points: detail.triIndices.flatMap((triIndex) => {
							const tri = tris[triIndex]!
							return [tri.p0, tri.p1, tri.p2]
						}),
						sampleCount: detail.triIndices.length,
						faceIndices: detail.triIndices.slice(),
					},
				})
			}
		}
	}
	return [...details.values()].map((entry) => entry.mark)
}

function canonicalPlane(normal: V3, point: V3): { normal: V3; offset: number } {
	const sign =
		normal[0] < -1e-9
			? -1
			: normal[0] > 1e-9
				? 1
				: normal[1] < -1e-9
					? -1
					: normal[1] > 1e-9
						? 1
						: normal[2] < 0
							? -1
							: 1
	const n: V3 = [normal[0] * sign, normal[1] * sign, normal[2] * sign]
	return { normal: n, offset: dot(n, point) }
}

function insideExpandedBounds(point: V3, min: V3, max: V3, expansion: number): boolean {
	for (let a = 0; a < 3; a++) {
		if (point[a]! < min[a]! - expansion || point[a]! > max[a]! + expansion) return false
	}
	return true
}

function boundsOverlap(aMin: V3, aMax: V3, bMin: V3, bMax: V3): boolean {
	for (let a = 0; a < 3; a++) {
		if (aMax[a]! < bMin[a]! || aMin[a]! > bMax[a]!) return false
	}
	return true
}

function markVolumeBounds(mark: MarkFeature, tolerance: number): { min: V3; max: V3 } {
	const shift = scale(mark.normal, mark.kind === 'embossed' ? -mark.measuredMm : mark.measuredMm)
	const min: V3 = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY]
	const max: V3 = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY]
	for (const x of [mark.min[0], mark.max[0]])
		for (const y of [mark.min[1], mark.max[1]])
			for (const z of [mark.min[2], mark.max[2]]) {
				const corner: V3 = [x!, y!, z!]
				for (const offset of [[0, 0, 0] as V3, shift]) {
					const p = add(corner, offset)
					for (let a = 0; a < 3; a++) {
						if (p[a]! - tolerance < min[a]!) min[a] = p[a]! - tolerance
						if (p[a]! + tolerance > max[a]!) max[a] = p[a]! + tolerance
					}
				}
			}
	return { min, max }
}

function measureFeatures(
	tris: readonly Tri[],
	root: BvhNode | null,
	options: NormalizedOptions,
	diagonal: number
): RawFeature[] {
	const scanLimit = (threshold: number): number =>
		Math.max(threshold * 2, threshold + options.resolutionMm * 2, options.resolutionMm * 4)
	const scanLimitWall = scanLimit(options.thresholds.minWallMm)
	const scanLimitPin = scanLimit(options.thresholds.minPinMm)
	const scanLimitSlot = scanLimit(options.thresholds.minSlotMm)
	const eps = Math.max(diagonal * 1e-9, 1e-9)
	const originOffset = Math.max(diagonal * 1e-7, 1e-7)
	const uncertaintyRay = Math.max(options.resolutionMm / 2, diagonal * 1e-7)
	const features: RawFeature[] = []

	const marks = detectMarks(tris, options, diagonal)
	const detailFaces = new Set<number>()
	for (const mark of marks) {
		for (const index of mark.faceIndices) detailFaces.add(index)
		features.push({
			kind: mark.kind,
			measuredMm: mark.measuredMm,
			location: mark.location,
			boundsMin: mark.min,
			boundsMax: mark.max,
			boundsPoints: mark.points,
			sampleCount: mark.sampleCount,
			uncertaintyMm: uncertaintyRay,
		})
	}

	const pins = detectPins(tris, options, scanLimitPin, diagonal)
	const markTolerance = Math.max(options.resolutionMm * 0.5, diagonal * 1e-5)
	const markVolumes = marks.map((mark) => markVolumeBounds(mark, markTolerance))
	const pinExpansion = Math.max(
		options.sliceSpacingOptionMm ?? Math.max(0.25, options.resolutionMm),
		options.resolutionMm,
		1e-4
	)
	for (const pin of pins) {
		if (markVolumes.some((volume) => boundsOverlap(pin.min, pin.max, volume.min, volume.max)))
			continue
		features.push({
			kind: 'pin',
			measuredMm: pin.measuredMm,
			location: pin.location,
			boundsMin: pin.min,
			boundsMax: pin.max,
			boundsPoints: pin.points,
			sampleCount: pin.sampleCount,
			uncertaintyMm: uncertaintyRay,
		})
	}

	interface WallSample {
		measuredMm: number
		mid: V3
		min: V3
		max: V3
		points: V3[]
	}
	const wallSamples: WallSample[] = []
	interface SlotSample {
		measuredMm: number
		mid: V3
		min: V3
		max: V3
		points: V3[]
	}
	const slotGroups = new Map<string, { samples: SlotSample[]; baseSample: SlotSample }>()
	const planeKeyTol = Math.max(options.resolutionMm * 0.25, diagonal * 1e-5, 1e-5)
	const roundPlane = (value: number): number => Math.round(value / planeKeyTol) * planeKeyTol

	for (const tri of tris) {
		// Inward opposing ray: material thickness (walls, pins).
		const inwardOrigin = add(tri.centroid, scale(tri.normal, -originOffset))
		const inward = rayIntersect(
			tris,
			root,
			inwardOrigin,
			scale(tri.normal, -1),
			tri.index,
			tri.normal,
			true,
			Math.max(scanLimitWall, scanLimitPin) * 2,
			eps
		)
		if (inward) {
			const start = add(tri.centroid, scale(tri.normal, originOffset))
			const measured = distance(start, inward.point)
			const mid = lerp(start, inward.point, 0.5)
			const inPin = pins.some((pin) => insideExpandedBounds(mid, pin.min, pin.max, pinExpansion))
			if (measured > eps && measured <= scanLimitWall && !inPin && !detailFaces.has(tri.index)) {
				wallSamples.push({
					measuredMm: measured,
					mid,
					points: [start, inward.point],
					min: [
						Math.min(start[0], inward.point[0]),
						Math.min(start[1], inward.point[1]),
						Math.min(start[2], inward.point[2]),
					],
					max: [
						Math.max(start[0], inward.point[0]),
						Math.max(start[1], inward.point[1]),
						Math.max(start[2], inward.point[2]),
					],
				})
			}
		}
		// Outward opposing ray: void width across facing surfaces (slots).
		const outwardOrigin = add(tri.centroid, scale(tri.normal, originOffset))
		const outward = rayIntersect(
			tris,
			root,
			outwardOrigin,
			tri.normal,
			tri.index,
			tri.normal,
			true,
			scanLimitSlot * 2,
			eps
		)
		if (outward) {
			const start = add(tri.centroid, scale(tri.normal, originOffset))
			const measured = distance(start, outward.point)
			if (measured > eps && measured <= scanLimitSlot) {
				const mid = lerp(start, outward.point, 0.5)
				const planeA = canonicalPlane(tri.normal, tri.centroid)
				const planeB = canonicalPlane(outward.tri.normal, outward.point)
				const offsets = [planeA.offset, planeB.offset].sort((x, y) => x - y)
				const n = planeA.normal
				const key = `${roundPlane(n[0])},${roundPlane(n[1])},${roundPlane(n[2])}|${roundPlane(offsets[0]!)}|${roundPlane(offsets[1]!)}`
				const sample: SlotSample = {
					measuredMm: measured,
					mid,
					points: [start, outward.point],
					min: [
						Math.min(start[0], outward.point[0]),
						Math.min(start[1], outward.point[1]),
						Math.min(start[2], outward.point[2]),
					],
					max: [
						Math.max(start[0], outward.point[0]),
						Math.max(start[1], outward.point[1]),
						Math.max(start[2], outward.point[2]),
					],
				}
				const group = slotGroups.get(key)
				if (group) group.samples.push(sample)
				else slotGroups.set(key, { samples: [sample], baseSample: sample })
			}
		}
	}

	// Merge wall samples into nearby same-thickness features.
	const wallTolerance = Math.max(diagonal * 1e-5, options.resolutionMm * 0.5)
	const wallMergeDistance = Math.max(
		scanLimitWall * 0.25,
		options.resolutionMm * 2,
		diagonal * 1e-4
	)
	const wallClusters: WallSample[][] = []
	for (const sample of wallSamples) {
		const cluster = wallClusters.find(
			(existing) =>
				Math.abs(existing[0]!.measuredMm - sample.measuredMm) <= wallTolerance &&
				existing.some((candidate) => distance(candidate.mid, sample.mid) <= wallMergeDistance)
		)
		if (cluster) cluster.push(sample)
		else wallClusters.push([sample])
	}
	for (const cluster of wallClusters) {
		const measured = Math.min(...cluster.map((sample) => sample.measuredMm))
		const center = scale(
			cluster.reduce((sum, sample) => add(sum, sample.mid), [0, 0, 0] as V3),
			1 / cluster.length
		)
		features.push({
			kind: 'wall',
			measuredMm: measured,
			location: center,
			boundsPoints: cluster.flatMap((sample) => sample.points),
			boundsMin: [
				Math.min(...cluster.map((sample) => sample.min[0]!)),
				Math.min(...cluster.map((sample) => sample.min[1]!)),
				Math.min(...cluster.map((sample) => sample.min[2]!)),
			],
			boundsMax: [
				Math.max(...cluster.map((sample) => sample.max[0]!)),
				Math.max(...cluster.map((sample) => sample.max[1]!)),
				Math.max(...cluster.map((sample) => sample.max[2]!)),
			],
			sampleCount: cluster.length,
			uncertaintyMm: uncertaintyRay,
		})
	}

	for (const group of slotGroups.values()) {
		const samples = group.samples
		const measured = Math.min(...samples.map((sample) => sample.measuredMm))
		const center = scale(
			samples.reduce((sum, sample) => add(sum, sample.mid), [0, 0, 0] as V3),
			1 / samples.length
		)
		const unresolved = measured <= options.resolutionMm + eps
		features.push({
			kind: 'slot',
			measuredMm: measured,
			location: center,
			boundsPoints: samples.flatMap((sample) => sample.points),
			boundsMin: [
				Math.min(...samples.map((sample) => sample.min[0]!)),
				Math.min(...samples.map((sample) => sample.min[1]!)),
				Math.min(...samples.map((sample) => sample.min[2]!)),
			],
			boundsMax: [
				Math.max(...samples.map((sample) => sample.max[0]!)),
				Math.max(...samples.map((sample) => sample.max[1]!)),
				Math.max(...samples.map((sample) => sample.max[2]!)),
			],
			sampleCount: samples.length,
			uncertaintyMm: uncertaintyRay,
			...(unresolved
				? {
						unresolved: true,
						requiredRefinementMm: Math.max(measured / 2, diagonal * 1e-6),
					}
				: {}),
		})
	}
	return features
}

// ---------------------------------------------------------------------------
// Public entry point
// ---------------------------------------------------------------------------

function frameReport(frame: LocalFrameBase): PrintFeatureAnalysisReport['partFrame'] {
	return {
		origin: [frame.origin[0]!, frame.origin[1]!, frame.origin[2]!],
		xAxis: [frame.xAxis[0]!, frame.xAxis[1]!, frame.xAxis[2]!],
		yAxis: [frame.yAxis[0]!, frame.yAxis[1]!, frame.yAxis[2]!],
		zAxis: [frame.zAxis[0]!, frame.zAxis[1]!, frame.zAxis[2]!],
		handedness: frame.handedness,
	}
}

function boundsInPart(inv: LocalFrameBase, min: V3, max: V3, points?: V3[]): { min: V3; max: V3 } {
	const corners: V3[] = []
	if (points && points.length > 0) {
		for (const point of points) {
			const p = inv.point(point)
			corners.push([p[0]!, p[1]!, p[2]!])
		}
	} else {
		for (const x of [min[0], max[0]])
			for (const y of [min[1], max[1]])
				for (const z of [min[2], max[2]]) {
					const p = inv.point([x!, y!, z!])
					corners.push([p[0]!, p[1]!, p[2]!])
				}
	}
	const outMin: V3 = [
		Math.min(...corners.map((p) => p[0])),
		Math.min(...corners.map((p) => p[1])),
		Math.min(...corners.map((p) => p[2])),
	]
	const outMax: V3 = [
		Math.max(...corners.map((p) => p[0])),
		Math.max(...corners.map((p) => p[1])),
		Math.max(...corners.map((p) => p[2])),
	]
	return { min: outMin, max: outMax }
}

export function analyzePrintFeatures(
	mesh: AMesh,
	options?: PrintFeatureAnalysisOptions
): PrintFeatureAnalysisReport
export function analyzePrintFeatures(
	options: PrintFeatureAnalysisOptions & { mesh: AMesh }
): PrintFeatureAnalysisReport
export function analyzePrintFeatures(
	mesh: Computable<AMesh>,
	options?: PrintFeatureAnalysisOptions
): Promise<PrintFeatureAnalysisReport>
export function analyzePrintFeatures(
	meshOrOptions: Computable<AMesh> | (PrintFeatureAnalysisOptions & { mesh: AMesh }),
	maybeOptions: PrintFeatureAnalysisOptions = {}
): PrintFeatureAnalysisReport | Promise<PrintFeatureAnalysisReport> {
	let mesh: Computable<AMesh>
	let options: PrintFeatureAnalysisOptions
	const candidate = meshOrOptions as
		| (PrintFeatureAnalysisOptions & { mesh?: AMesh })
		| null
		| undefined
	if (
		candidate &&
		typeof candidate === 'object' &&
		'mesh' in candidate &&
		candidate.mesh &&
		!('faces' in candidate && 'vectors' in candidate)
	) {
		mesh = candidate.mesh
		options = meshOrOptions as PrintFeatureAnalysisOptions & { mesh: AMesh }
	} else {
		mesh = meshOrOptions as Computable<AMesh>
		options = maybeOptions
	}
	if (isComputation(mesh)) {
		return mesh.compute().then((resolved) => analyzePrintFeaturesBase(resolved, options))
	}
	if (isPromiseLike(mesh)) {
		return Promise.resolve(mesh).then((resolved) => analyzePrintFeaturesBase(resolved, options))
	}
	return analyzePrintFeaturesBase(mesh, options)
}

function analyzePrintFeaturesBase(
	mesh: AMesh,
	options: PrintFeatureAnalysisOptions
): PrintFeatureAnalysisReport {
	if (
		!mesh ||
		typeof mesh !== 'object' ||
		!Array.isArray(mesh.faces) ||
		!Array.isArray(mesh.vectors)
	)
		throw new Error('print feature analysis: mesh must provide faces and vectors arrays')
	const normalized = normalizeOptions(options)
	const { tris, diagonal, min: bboxMin, max: bboxMax } = collectTriangles(mesh)
	const geometry = analyzeGeometry(mesh, { diagnostics: 'silent' })
	const root = buildBvh(
		tris,
		tris.map((tri) => tri.index)
	)
	const rawFeatures: RawFeature[] =
		tris.length === 0 ? [] : measureFeatures(tris, root, normalized, diagonal)
	const invFrame = normalized.partFrame.inverse()
	const thresholdOf = (kind: PrintFeatureKind): number => {
		switch (kind) {
			case 'wall':
				return normalized.thresholds.minWallMm
			case 'pin':
				return normalized.thresholds.minPinMm
			case 'slot':
				return normalized.thresholds.minSlotMm
			case 'embossed':
				return normalized.thresholds.minEmbossMm
			case 'engraved':
				return normalized.thresholds.minEngraveMm
		}
	}
	const kindOrder: Record<PrintFeatureKind, number> = {
		wall: 0,
		pin: 1,
		slot: 2,
		embossed: 3,
		engraved: 4,
	}
	rawFeatures.sort(
		(a, b) =>
			kindOrder[a.kind] - kindOrder[b.kind] ||
			a.location[0] - b.location[0] ||
			a.location[1] - b.location[1] ||
			a.location[2] - b.location[2] ||
			a.measuredMm - b.measuredMm
	)
	const counts: Record<PrintFeatureKind, number> = {
		wall: 0,
		pin: 0,
		slot: 0,
		embossed: 0,
		engraved: 0,
	}
	const measurements: PrintFeatureFinding[] = rawFeatures.map((feature) => {
		counts[feature.kind] += 1
		const thresholdMm = thresholdOf(feature.kind)
		const deficitMm = Math.max(0, thresholdMm - feature.measuredMm)
		const below = feature.measuredMm < thresholdMm
		const status: PrintFeatureStatus = feature.unresolved
			? 'unresolved'
			: below
				? 'below-minimum'
				: 'ok'
		const locationPartVec = invFrame.point(feature.location)
		const location: V3 = [locationPartVec[0]!, locationPartVec[1]!, locationPartVec[2]!]
		const locationBuildFrame: V3 = [...feature.location]
		const bounds = boundsInPart(
			invFrame,
			feature.boundsMin,
			feature.boundsMax,
			feature.boundsPoints
		)
		const id = `${feature.kind}-${counts[feature.kind]}`
		const message =
			status === 'unresolved'
				? `${feature.kind} is unresolved at ${feature.measuredMm.toFixed(3)} mm (resolution ${normalized.resolutionMm} mm); refine to ${feature.requiredRefinementMm!.toFixed(3)} mm (${feature.boundsMin.map((v) => v.toFixed(2)).join(', ')} to ${feature.boundsMax.map((v) => v.toFixed(2)).join(', ')})`
				: status === 'below-minimum'
					? `${feature.kind} ${feature.measuredMm.toFixed(3)} mm is below the ${thresholdMm.toFixed(3)} mm minimum by ${deficitMm.toFixed(3)} mm at [${location.map((v) => v.toFixed(2)).join(', ')}]`
					: `${feature.kind} ${feature.measuredMm.toFixed(3)} mm meets the ${thresholdMm.toFixed(3)} mm minimum at [${location.map((v) => v.toFixed(2)).join(', ')}]`
		return {
			id,
			kind: feature.kind,
			status,
			measuredMm: feature.measuredMm,
			measuredValueMm: feature.measuredMm,
			thresholdMm,
			limitMm: thresholdMm,
			deficitMm,
			location,
			locationBuildFrame,
			bounds,
			uncertaintyMm: feature.uncertaintyMm,
			samplingUncertaintyMm: feature.uncertaintyMm,
			...(feature.requiredRefinementMm !== undefined
				? { requiredRefinementMm: feature.requiredRefinementMm }
				: {}),
			sampleCount: feature.sampleCount,
			message,
		}
	})
	const findings = measurements.filter((finding) => finding.status !== 'ok')
	const violations = findings.filter((finding) => finding.status === 'below-minimum')
	const unresolved = findings.filter((finding) => finding.status === 'unresolved')
	const status: PrintFeatureAnalysisReport['status'] = unresolved.length
		? 'unresolved'
		: violations.length
			? 'below-minimum'
			: 'ok'
	const ok = findings.length === 0
	const sliceSpacingMm = Math.max(
		normalized.sliceSpacingOptionMm ?? Math.max(0.25, normalized.resolutionMm),
		Math.max(bboxMax[0] - bboxMin[0], bboxMax[1] - bboxMin[1], bboxMax[2] - bboxMin[2]) /
			normalized.maxSlices
	)
	const message = ok
		? `print feature analysis: all ${measurements.length} measured feature(s) meet profile minima (${normalized.profileName})`
		: status === 'unresolved'
			? `print feature analysis: ${unresolved.length} unresolved measurement(s), ${violations.length} below minimum (${normalized.profileName}); refine resolution to ${Math.min(...unresolved.map((finding) => finding.requiredRefinementMm ?? normalized.resolutionMm)).toFixed(3)} mm or finer`
			: `print feature analysis: ${violations.length} feature(s) below minimum (${normalized.profileName}); deficit up to ${Math.max(...violations.map((finding) => finding.deficitMm)).toFixed(3)} mm`
	for (const finding of findings) {
		recordAutomaticDiagnostic(normalized.diagnostics, {
			severity: finding.status === 'unresolved' ? 'warning' : 'error',
			code:
				finding.status === 'unresolved'
					? 'print-feature-unresolved'
					: 'print-feature-below-minimum',
			source: 'print-feature-analysis',
			message: finding.message,
			details: {
				id: finding.id,
				kind: finding.kind,
				status: finding.status,
				measuredMm: finding.measuredMm,
				thresholdMm: finding.thresholdMm,
				deficitMm: finding.deficitMm,
				location: finding.location,
				locationBuildFrame: finding.locationBuildFrame,
				uncertaintyMm: finding.uncertaintyMm,
				...(finding.requiredRefinementMm !== undefined
					? { requiredRefinementMm: finding.requiredRefinementMm }
					: {}),
			},
		})
	}
	return {
		ok,
		status,
		profileName: normalized.profileName,
		profile: {
			minWallMm: normalized.thresholds.minWallMm,
			minPinMm: normalized.thresholds.minPinMm,
			minSlotMm: normalized.thresholds.minSlotMm,
			minEmbossMm: normalized.thresholds.minEmbossMm,
			minEngraveMm: normalized.thresholds.minEngraveMm,
		},
		partFrame: frameReport(normalized.partFrame),
		resolutionMm: normalized.resolutionMm,
		sliceSpacingMm,
		measurements,
		findings,
		highlights: findings,
		violations,
		unresolved,
		counts,
		mesh: {
			printability: geometry.printability,
			isWatertight: geometry.isWatertight,
			isManifold: geometry.isManifold,
			isConsistentOrientation: geometry.isConsistentOrientation,
			volumeMm3: geometry.volume,
		},
		message,
	}
}

/** Explicit sculpt declaration opting a model control into host print-feature analysis. */
export interface StandardPrintFeatureDeclaration {
	/** Label of the model parameter selecting a print-feature process profile. */
	processProfile: string
}

/** Resolved host analysis request carried from a render to deferred analysis. */
export interface StandardPrintFeatureHostRequest {
	profile: string
	label?: string
}

/** Host-managed standard print-feature report driven by a declared model control. */
export interface StandardPrintFeatureHostReport {
	profileName: string
	report: PrintFeatureAnalysisReport
	message: string
	details: Record<string, unknown>
}

/** Module export name (`export const printFeatureAnalysis = { processProfile: '...' }`). */
export const STANDARD_PRINT_FEATURE_DECLARATION = 'printFeatureAnalysis'

export function standardPrintFeatureDeclarationFromModule(
	module: Record<string, unknown> | undefined
): StandardPrintFeatureDeclaration | undefined {
	const declaration = module?.[STANDARD_PRINT_FEATURE_DECLARATION]
	if (!declaration || typeof declaration !== 'object') return undefined
	const processProfile = (declaration as { processProfile?: unknown }).processProfile
	if (typeof processProfile !== 'string' || processProfile.trim().length === 0) return undefined
	return { processProfile }
}

export function standardPrintFeatureHostRequest(
	declaration: StandardPrintFeatureDeclaration | undefined,
	modelValues: Record<string, unknown> | undefined,
	label?: string
): StandardPrintFeatureHostRequest | undefined {
	if (!declaration || !modelValues) return undefined
	const processProfile = declaration.processProfile
	let selected: unknown
	if (Object.prototype.hasOwnProperty.call(modelValues, processProfile))
		selected = modelValues[processProfile]
	if (selected === undefined) {
		const nested = getModelPathValue(modelValues, processProfile.split('.'))
		if (nested !== undefined) selected = nested
	}
	if (selected === undefined) {
		const flat = flattenModelValues(modelValues)
		if (Object.prototype.hasOwnProperty.call(flat, processProfile)) selected = flat[processProfile]
		else if (!processProfile.includes('.')) {
			// Only a bare name can refer to a unique leaf. Dotted paths are absolute.
			const matches = Object.entries(flat).filter(
				([key, value]) =>
					key.endsWith(`.${processProfile}`) && typeof value === 'string' && value.trim().length > 0
			)
			if (matches.length === 1) selected = matches[0]![1]
		}
	}
	if (typeof selected !== 'string' || selected.trim().length === 0) return undefined
	return { profile: selected, label }
}

export function standardPrintFeatureHostReport(
	mesh: AMesh,
	request: StandardPrintFeatureHostRequest | undefined
): StandardPrintFeatureHostReport | undefined {
	if (!request || request.profile.trim().length === 0) return undefined
	if (
		!mesh ||
		typeof mesh !== 'object' ||
		!Array.isArray(mesh.vectors) ||
		!Array.isArray(mesh.faces)
	)
		return undefined
	const report = analyzePrintFeatures(mesh, { profile: request.profile, diagnostics: 'silent' })
	const label = request.label ?? 'model'
	return {
		profileName: report.profileName,
		report,
		message: `${label} print features (${report.profileName}): min wall ${report.profile.minWallMm} mm, min pin ${report.profile.minPinMm} mm, status ${report.status}`,
		details: {
			check: 'print-feature',
			label,
			profile: report.profileName,
			minWallMm: report.profile.minWallMm,
			report,
		},
	}
}

/** Alias of `analyzePrintFeatures`. */
export const analyzePrintFeature = analyzePrintFeatures
/** Alias of `analyzePrintFeatures`. */
export const printFeatureAnalysis = analyzePrintFeatures
