import {
	type DiagnosticMode,
	normalizeDiagnosticMode,
	recordAutomaticDiagnostic,
} from './diagnostics'

import {
	type FrameOptions,
	LocalFrameBase,
	type Vec3Input,
	frameBase,
} from './local-coordinate-frames'
import { Vector3, v2, v3 } from './types'
import { type Contour, ContourBase } from './types/contour'
import { type AMesh, Mesh } from './types/mesh'

/**
 * Build orientation and supports (`tsculpt/manufacturing`).
 *
 * The public API compares candidate build directions by transforming the part
 * into print coordinates and comparing successive layer footprints. It
 * reports bed contact, overhangs, bridge spans, unsupported islands, affected
 * mating faces and the removable support plan. Optional self-supporting hole
 * profiles and detachable support bodies are separate operations, so the
 * source geometry is never modified unless the caller applies them.
 *
 * Every evaluation resolves its own frames, weights and calibration-free
 * state; nothing is shared between calls.
 */

type V3 = [number, number, number]

export interface BuildOrientationWeights {
	/** Reward per mm² of bed contact (subtracted from the score). Default 1. */
	bedContact: number
	/** Penalty per mm² of overhang surface. Default 1. */
	overhang: number
	/** Penalty per mm² of bridge span. Default 2. */
	bridges: number
	/** Penalty per mm² of unsupported area (any kind). Default 2. */
	unsupported: number
	/** Penalty per mm² of unsupported island. Default 4. */
	islands: number
	/** Penalty per affected mating face. Default 10. */
	matingFaces: number
	/** Penalty per mm³ of planned removable support. Default 0.05. */
	supports: number
}

export const DEFAULT_BUILD_ORIENTATION_WEIGHTS: Readonly<BuildOrientationWeights> = Object.freeze({
	bedContact: 1,
	overhang: 1,
	bridges: 2,
	unsupported: 2,
	islands: 4,
	matingFaces: 10,
	supports: 0.05,
})

export interface BuildOrientationCandidate {
	/** Stable candidate id. Defaults to `orientation-<index + 1>`. */
	id?: string
	label?: string
	/** Frame mapping part coordinates into candidate build coordinates. */
	frame?: FrameOptions | LocalFrameBase
	/** Alias of `frame`. */
	partFrame?: FrameOptions | LocalFrameBase
	/** Build-up direction in part coordinates (converted to a frame with `z`). */
	buildDirection?: Vec3Input
	/** Alias of `buildDirection`. */
	up?: Vec3Input
	/** Optional frame hint when a build direction is supplied directly. */
	xHint?: Vec3Input
	/** Optional frame origin when a build direction is supplied directly. */
	origin?: Vec3Input
}

export interface BuildFitFace {
	id?: string
	/** Source mesh face indices (in the supplied mesh coordinates). */
	faces?: readonly number[]
	/** Outward normal of a planar fit surface in part coordinates. */
	normal?: Vec3Input
	/** Point on the fit surface in part coordinates. */
	point?: Vec3Input
	/** Reported nominal area in mm²; defaults to the matched triangles' area. */
	areaMm2?: number
	/** Protected fit surfaces must not be blocked by supports. Default true. */
	protected?: boolean
	/** Plane matching tolerance in mm. Default `max(1e-4, diagonal × 5e-3)`. */
	toleranceMm?: number
}

export interface BuildSupportSettings {
	/** Gap between a support top and the supported surface in mm. Default 0.2. */
	zGapMm?: number
	/** Gap between the support body and the lower material/bed in mm. Default 0. */
	bedGapMm?: number
	/** Clearance used when checking whether supports block free space. Default 0.2. */
	conflictClearanceMm?: number
	/** Shrink each support column inside its cell in mm. Default `cell × 0.1`. */
	columnInsetMm?: number
	/** Ignore support columns with a footprint below this area in mm². Default 0. */
	minAreaMm2?: number
	/** Maximum support columns emitted; extra columns are reported unresolved. Default 2000. */
	maxColumns?: number
}

export interface BuildOrientationOptions {
	/** Candidate orientations. Defaults to the six axis-aligned build directions. */
	orientations?: readonly BuildOrientationCandidate[]
	/** Alias of `orientations`. */
	candidates?: readonly BuildOrientationCandidate[]
	/** Convenience list of build-up directions in part coordinates. */
	buildDirections?: readonly Vec3Input[]
	/** Frame mapping part coordinates into the supplied mesh coordinates. Default identity. */
	partFrame?: FrameOptions | LocalFrameBase
	/** Alias of `partFrame`. */
	frame?: FrameOptions | LocalFrameBase
	/** Explicit ranking weights; unspecified fields use defaults. */
	weights?: Partial<BuildOrientationWeights>
	/** Slice thickness when vertex levels are too many; also default comparison slab. Default `max(height / 96, 1e-4)`. */
	layerHeightMm?: number
	/** Horizontal grid cell size in mm. Default derived from `maxCells`. */
	resolutionMm?: number
	/** Maximum samples used when the mesh has more distinct Z levels. Default 96. */
	maxLayers?: number
	/** Maximum horizontal grid cells. Default 1600. */
	maxCells?: number
	/** Overhang threshold from vertical in degrees. Default 45. */
	overhangThresholdDeg?: number
	/** Bed plane height in candidate build coordinates. Default minimum build Z. */
	bedZ?: number
	/** Critical/mating fit surfaces reported and checked for support conflicts. */
	matingFaces?: readonly BuildFitFace[]
	/** Alias of `matingFaces`. */
	protectedFaces?: readonly BuildFitFace[]
	/** Alias of `matingFaces`. */
	fitSurfaces?: readonly BuildFitFace[]
	/** Removable support planning defaults. */
	support?: BuildSupportSettings
	/** Diagnostic mode for automatic findings. Default `'auto'`. */
	diagnostics?: DiagnosticMode
}

export interface BuildOrientationSupportPlan {
	required: boolean
	columnCount: number
	/** Planned support footprint area in mm² (sum of column footprints). */
	areaMm2: number
	/** Planned support volume in mm³. */
	volumeMm3: number
	/** Support setting resolution retained in the report. */
	bounds?: { min: V3; max: V3 }
}

export interface BuildOrientationFinding {
	id: string
	kind: 'bridge' | 'island'
	/** Bridge span between the supporting ends in mm (0 for islands). */
	spanMm: number
	areaMm2: number
	/** Build-layer underside height in build coordinates. */
	layerZMm: number
	location: V3
	locationBuildFrame: V3
	supportedEnds: 0 | 2
	axis?: 'x' | 'y'
	message: string
}

export interface BuildOrientationOverhang {
	id: string
	areaMm2: number
	angleDeg: number
	location: V3
	locationBuildFrame: V3
}

export interface BuildMatingFaceReport {
	id: string
	protected: boolean
	resolved: boolean
	areaMm2: number
	affected: boolean
	reasons: string[]
	location: V3
	locationBuildFrame: V3
	message: string
}

export interface BuildOrientationConflict {
	id: string
	fitFaceId: string
	orientationId: string
	reason: 'protected-fit-surface'
	areaMm2: number
	location: V3
	locationBuildFrame: V3
	message: string
}

export interface BuildOrientationResult {
	id: string
	label: string
	index: number
	rank: number
	/** Candidate frame mapping part coordinates to build coordinates. */
	frame: FrameReport
	/** Build-up direction expressed in part coordinates. */
	buildDirectionPartFrame: V3
	score: number
	scoreTerms: Record<keyof BuildOrientationWeights, number>
	bedZ: number
	buildHeightMm: number
	bedContactAreaMm2: number
	projectedFootprintAreaMm2: number
	bedContactFraction: number
	overhangAreaMm2: number
	overhangs: BuildOrientationOverhang[]
	bridgeAreaMm2: number
	bridgeSpans: BuildOrientationFinding[]
	bridges: BuildOrientationFinding[]
	unsupportedIslandAreaMm2: number
	unsupportedIslands: BuildOrientationFinding[]
	islands: BuildOrientationFinding[]
	/** Every unsupported contiguous region (bridges and islands). */
	unsupportedSpans: BuildOrientationFinding[]
	unsupportedAreaMm2: number
	affectedMatingFaces: BuildMatingFaceReport[]
	matingFaces: BuildMatingFaceReport[]
	conflicts: BuildOrientationConflict[]
	support: BuildOrientationSupportPlan
	message: string
}

export interface BuildOrientationReport {
	ok: boolean
	status: 'ok' | 'conflict'
	partFrame: FrameReport
	weights: BuildOrientationWeights
	layerHeightMm: number
	resolutionMm: number
	grid: { columns: number; rows: number; cellWidthMm: number; cellHeightMm: number }
	overhangThresholdDeg: number
	orientations: BuildOrientationResult[]
	candidates: BuildOrientationResult[]
	ranked: BuildOrientationResult[]
	best: BuildOrientationResult | undefined
	bestOrientationId: string | undefined
	conflicts: BuildOrientationConflict[]
	message: string
}

export interface DetachableSupportBody {
	id: string
	/** Support geometry as an independent closed body; never merged into the source. */
	mesh: Mesh
	columnCount: number
	areaMm2: number
	volumeMm3: number
	zMinMm: number
	zMaxMm: number
	boundsPartFrame: { min: V3; max: V3 }
	boundsBuildFrame: { min: V3; max: V3 }
	location: V3
	locationBuildFrame: V3
	detachable: true
}

export interface BuildSupportOptions extends BuildOrientationOptions {
	/** Candidate, candidate id, or `'best'`. Default identity orientation. */
	orientation?: BuildOrientationCandidate | string
	/** Alias of `orientation`. */
	buildOrientation?: BuildOrientationCandidate | string
	/** Support geometry settings. */
	support?: BuildSupportSettings
	/** Throw instead of returning a conflict report when a support blocks a protected fit surface. */
	throwOnConflict?: boolean
}

export interface BuildSupportResult {
	ok: boolean
	status: 'ok' | 'conflict'
	orientationId: string
	frame: FrameReport
	partFrame: FrameReport
	report: BuildOrientationResult
	conflicts: BuildOrientationConflict[]
	supports: DetachableSupportBody[]
	bodies: DetachableSupportBody[]
	supportMeshes: Mesh[]
	/** Source mesh is never mutated by support generation. */
	sourceMeshUnchanged: true
	unresolvedColumns: number
	message: string
}

interface FrameReport {
	origin: V3
	xAxis: V3
	yAxis: V3
	zAxis: V3
	handedness: 1 | -1
}

interface Tri {
	sourceFace: number
	p0: V3
	p1: V3
	p2: V3
	centroid: V3
	normal: V3
	area: number
	min: V3
	max: V3
}

interface Slab {
	bottom: number
	top: number
	z: number
	cells: Uint8Array
	occupied: number
}

interface Grid {
	columns: number
	rows: number
	cellWidthMm: number
	cellHeightMm: number
	xMin: number
	yMin: number
	cellAreaMm2: number
}

interface SupportColumn {
	cell: number
	c: number
	r: number
	x0: number
	x1: number
	y0: number
	y1: number
	bottomZ: number
	topZ: number
	layer: number
	component: number
}

interface NormalizedFitFace {
	id: string
	faces?: number[]
	normal?: V3
	point?: V3
	areaMm2?: number
	protected: boolean
	toleranceMm?: number
}

interface InternalOrientation {
	frame: LocalFrameBase
	result: BuildOrientationResult
	supportColumns: SupportColumn[]
	grid: Grid
}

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

function toV3(v: readonly number[]): V3 {
	return [v[0]!, v[1]!, v[2]!]
}

function resolveColumnInset(settings: Required<BuildSupportSettings>, grid: Grid): number {
	return Number.isNaN(settings.columnInsetMm)
		? Math.min(grid.cellWidthMm, grid.cellHeightMm) * 0.1
		: settings.columnInsetMm
}

function frameReport(frame: LocalFrameBase): FrameReport {
	return {
		origin: toV3(frame.origin),
		xAxis: toV3(frame.xAxis),
		yAxis: toV3(frame.yAxis),
		zAxis: toV3(frame.zAxis),
		handedness: frame.handedness,
	}
}

function resolveFrame(
	value: FrameOptions | LocalFrameBase | undefined
): LocalFrameBase | undefined {
	if (value === undefined) return undefined
	return value instanceof LocalFrameBase ? value : frameBase(value)
}

function assertFinite(name: string, value: number): void {
	if (typeof value !== 'number' || !Number.isFinite(value))
		throw new Error(`build orientation: ${name} must be a finite number, got ${String(value)}`)
}

function assertPositive(name: string, value: number): void {
	assertFinite(name, value)
	if (!(value > 0)) throw new Error(`build orientation: ${name} must be positive, got ${value}`)
}

function assertNonNegative(name: string, value: number): void {
	assertFinite(name, value)
	if (value < 0) throw new Error(`build orientation: ${name} must not be negative, got ${value}`)
}

function normalizeWeights(
	input: Partial<BuildOrientationWeights> | undefined
): BuildOrientationWeights {
	const weights: BuildOrientationWeights = {
		...DEFAULT_BUILD_ORIENTATION_WEIGHTS,
		...(input ?? {}),
	}
	for (const key of Object.keys(
		DEFAULT_BUILD_ORIENTATION_WEIGHTS
	) as (keyof BuildOrientationWeights)[]) {
		assertNonNegative(`weights.${key}`, weights[key])
	}
	return weights
}

function normalizeSupportSettings(
	input: BuildSupportSettings | undefined
): Required<BuildSupportSettings> {
	const zGapMm = input?.zGapMm ?? 0.2
	const bedGapMm = input?.bedGapMm ?? 0
	const conflictClearanceMm = input?.conflictClearanceMm ?? 0.2
	const columnInsetMm = input?.columnInsetMm ?? Number.NaN
	const minAreaMm2 = input?.minAreaMm2 ?? 0
	const maxColumns = input?.maxColumns ?? 2000
	assertNonNegative('support.zGapMm', zGapMm)
	assertNonNegative('support.bedGapMm', bedGapMm)
	assertNonNegative('support.conflictClearanceMm', conflictClearanceMm)
	if (!Number.isNaN(columnInsetMm)) assertNonNegative('support.columnInsetMm', columnInsetMm)
	assertNonNegative('support.minAreaMm2', minAreaMm2)
	if (!Number.isInteger(maxColumns) || maxColumns < 1)
		throw new Error(
			`build orientation: support.maxColumns must be a positive integer, got ${maxColumns}`
		)
	return {
		zGapMm,
		bedGapMm,
		conflictClearanceMm,
		columnInsetMm,
		minAreaMm2,
		maxColumns: maxColumns as number,
	}
}

function parseVec3(value: Vec3Input, label: string): V3 {
	const raw = Array.isArray(value)
		? [value[0], value[1], value[2]]
		: [(value as { x?: number })?.x, (value as { y?: number })?.y, (value as { z?: number })?.z]
	if (raw.length !== 3 || !raw.every((c) => typeof c === 'number' && Number.isFinite(c)))
		throw new Error(`build orientation: ${label} must have finite components`)
	return raw as V3
}

function candidateFrame(candidate: BuildOrientationCandidate): LocalFrameBase {
	const explicit = resolveFrame(candidate.frame ?? candidate.partFrame)
	if (explicit) return explicit
	const direction = candidate.buildDirection ?? candidate.up
	if (direction !== undefined) {
		// `buildDirection`/`up` is the part direction that becomes build +Z.
		// Invert the frame whose local Z maps to that direction so the
		// resulting part→build frame maps `direction` onto build +Z.
		const basis = frameBase({
			origin: candidate.origin,
			z: direction,
			xHint: candidate.xHint,
		})
		return basis.inverse()
	}
	if (candidate.origin !== undefined || candidate.xHint !== undefined)
		return frameBase({ origin: candidate.origin, xHint: candidate.xHint })
	return frameBase()
}

function defaultCandidates(): BuildOrientationCandidate[] {
	return [
		{ id: '+z', label: '+Z', buildDirection: [0, 0, 1], xHint: [1, 0, 0] },
		{ id: '-z', label: '-Z', buildDirection: [0, 0, -1], xHint: [1, 0, 0] },
		{ id: '+x', label: '+X', buildDirection: [1, 0, 0], xHint: [0, 1, 0] },
		{ id: '-x', label: '-X', buildDirection: [-1, 0, 0], xHint: [0, 1, 0] },
		{ id: '+y', label: '+Y', buildDirection: [0, 1, 0], xHint: [0, 0, 1] },
		{ id: '-y', label: '-Y', buildDirection: [0, -1, 0], xHint: [0, 0, 1] },
	]
}

function normalizeCandidates(options: BuildOrientationOptions): BuildOrientationCandidate[] {
	const raw =
		options.orientations ??
		options.candidates ??
		(options.buildDirections
			? options.buildDirections.map((direction, index) => ({
					id: `direction-${index + 1}`,
					label: `direction ${index + 1}`,
					buildDirection: direction,
				}))
			: undefined) ??
		defaultCandidates()
	if (!Array.isArray(raw) || raw.length === 0)
		throw new Error('build orientation: orientations must be a non-empty array')
	const seen = new Set<string>()
	return raw.map((candidate, index) => {
		if (!candidate || typeof candidate !== 'object')
			throw new Error(`build orientation: orientation ${index + 1} must be an object`)
		const id = candidate.id ?? `orientation-${index + 1}`
		if (!id || typeof id !== 'string')
			throw new Error(`build orientation: orientation ${index + 1} id must be a non-empty string`)
		if (seen.has(id)) throw new Error(`build orientation: duplicate orientation id "${id}"`)
		seen.add(id)
		return { ...candidate, id, label: candidate.label ?? id }
	})
}

function normalizeFitFaces(options: BuildOrientationOptions): NormalizedFitFace[] {
	const input = options.matingFaces ?? options.protectedFaces ?? options.fitSurfaces ?? []
	if (!Array.isArray(input)) throw new Error('build orientation: matingFaces must be an array')
	return input.map((fit, index) => {
		if (!fit || typeof fit !== 'object')
			throw new Error(`build orientation: mating face ${index + 1} must be an object`)
		const id = fit.id ?? `mating-face-${index + 1}`
		if (!id || typeof id !== 'string')
			throw new Error(`build orientation: mating face ${index + 1} id must be a non-empty string`)
		if (fit.faces !== undefined) {
			if (!Array.isArray(fit.faces) || fit.faces.length === 0)
				throw new Error(`build orientation: mating face "${id}" faces must be a non-empty array`)
			for (const face of fit.faces) {
				if (!Number.isInteger(face) || face < 0)
					throw new Error(
						`build orientation: mating face "${id}" has an invalid face index ${String(face)}`
					)
			}
		}
		if (fit.faces === undefined && (fit.normal === undefined || fit.point === undefined))
			throw new Error(
				`build orientation: mating face "${id}" must supply faces or a planar normal and point`
			)
		if (fit.normal !== undefined) parseVec3(fit.normal, `mating face "${id}" normal`)
		if (fit.point !== undefined) parseVec3(fit.point, `mating face "${id}" point`)
		if (fit.areaMm2 !== undefined) assertNonNegative(`mating face "${id}" areaMm2`, fit.areaMm2)
		if (fit.toleranceMm !== undefined)
			assertPositive(`mating face "${id}" toleranceMm`, fit.toleranceMm)
		return {
			id,
			faces: fit.faces ? [...fit.faces] : undefined,
			normal: fit.normal ? parseVec3(fit.normal, `mating face "${id}" normal`) : undefined,
			point: fit.point ? parseVec3(fit.point, `mating face "${id}" point`) : undefined,
			areaMm2: fit.areaMm2,
			protected: fit.protected ?? true,
			toleranceMm: fit.toleranceMm,
		}
	})
}

function validateMesh(mesh: AMesh): void {
	if (
		!mesh ||
		typeof mesh !== 'object' ||
		!Array.isArray(mesh.faces) ||
		!Array.isArray(mesh.vectors)
	)
		throw new Error('build orientation: mesh must provide faces and vectors arrays')
	if (mesh.faces.length === 0 || mesh.vectors.length === 0)
		throw new Error('build orientation: mesh must contain at least one face and vertex')
	for (const face of mesh.faces) {
		if (
			!Array.isArray(face) ||
			face.length !== 3 ||
			!face.every((i) => Number.isInteger(i) && i >= 0 && i < mesh.vectors.length)
		)
			throw new Error('build orientation: mesh has an invalid face index')
	}
	for (const vertex of mesh.vectors) {
		if (!vertex || vertex.length !== 3 || ![0, 1, 2].every((i) => Number.isFinite(vertex[i])))
			throw new Error('build orientation: mesh vertices must be finite 3D points')
	}
}

function collectBuildTriangles(mesh: AMesh, inputToBuild: LocalFrameBase): Tri[] {
	const transformedPoints = mesh.vectors.map((v) => toV3(inputToBuild.point(v)))
	const flip = inputToBuild.handedness < 0
	const tris: Tri[] = []
	for (let fi = 0; fi < mesh.faces.length; fi++) {
		const face = mesh.faces[fi]!
		const ids = flip ? [face[0], face[2], face[1]] : [face[0], face[1], face[2]]
		const p0 = transformedPoints[ids[0]!]!
		const p1 = transformedPoints[ids[1]!]!
		const p2 = transformedPoints[ids[2]!]!
		const c = cross(sub(p1, p0), sub(p2, p0))
		const doubleArea = len(c)
		if (!(doubleArea > 0)) continue
		const normal = scale(c, 1 / doubleArea)
		tris.push({
			sourceFace: fi,
			p0,
			p1,
			p2,
			centroid: [
				(p0[0] + p1[0] + p2[0]) / 3,
				(p0[1] + p1[1] + p2[1]) / 3,
				(p0[2] + p1[2] + p2[2]) / 3,
			],
			normal,
			area: doubleArea / 2,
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
	return tris
}

function triangleBBox(tris: readonly Tri[]): {
	min: V3
	max: V3
	height: number
	diagonal: number
} {
	const min: V3 = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY]
	const max: V3 = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY]
	for (const tri of tris) {
		for (let a = 0; a < 3; a++) {
			if (tri.min[a]! < min[a]!) min[a] = tri.min[a]!
			if (tri.max[a]! > max[a]!) max[a] = tri.max[a]!
		}
	}
	if (!Number.isFinite(min[0])) return { min: [0, 0, 0], max: [0, 0, 0], height: 0, diagonal: 0 }
	const height = max[2] - min[2]
	const diagonal = Math.hypot(max[0] - min[0], max[1] - min[1], height)
	return { min, max, height, diagonal }
}

function buildGrid(
	bboxMin: V3,
	bboxMax: V3,
	options: { resolutionMm?: number; maxCells: number }
): Grid {
	const extentX = Math.max(0, bboxMax[0] - bboxMin[0])
	const extentY = Math.max(0, bboxMax[1] - bboxMin[1])
	let columns: number
	let rows: number
	if (options.resolutionMm !== undefined) {
		columns = Math.max(1, Math.ceil(extentX / options.resolutionMm))
		rows = Math.max(1, Math.ceil(extentY / options.resolutionMm))
		if (columns * rows > options.maxCells) {
			const factor = Math.sqrt(options.maxCells / (columns * rows))
			columns = Math.max(1, Math.floor(columns * factor))
			rows = Math.max(1, Math.floor(rows * factor))
		}
	} else {
		if (extentX <= 0 && extentY <= 0) {
			columns = 1
			rows = 1
		} else if (extentX <= 0) {
			columns = 1
			rows = Math.max(1, Math.min(options.maxCells, Math.round(Math.sqrt(options.maxCells))))
		} else if (extentY <= 0) {
			rows = 1
			columns = Math.max(1, Math.min(options.maxCells, Math.round(Math.sqrt(options.maxCells))))
		} else {
			const aspect = extentX / extentY
			columns = Math.max(1, Math.round(Math.sqrt(options.maxCells * aspect)))
			rows = Math.max(1, Math.min(options.maxCells, Math.round(options.maxCells / columns)))
			while (columns * rows > options.maxCells && columns > 1) columns -= 1
		}
	}
	const cellWidthMm = extentX > 0 ? extentX / columns : (options.resolutionMm ?? 1)
	const cellHeightMm = extentY > 0 ? extentY / rows : (options.resolutionMm ?? 1)
	return {
		columns,
		rows,
		cellWidthMm,
		cellHeightMm,
		xMin: bboxMin[0],
		yMin: bboxMin[1],
		cellAreaMm2: extentX > 0 && extentY > 0 ? cellWidthMm * cellHeightMm : 0,
	}
}

function sliceSegments(
	tris: readonly Tri[],
	z: number
): { a: [number, number]; b: [number, number] }[] {
	const segments: { a: [number, number]; b: [number, number] }[] = []
	for (const tri of tris) {
		if (z < tri.min[2] - 1e-12 || z > tri.max[2] + 1e-12) continue
		const points: [number, number][] = []
		const verts = [tri.p0, tri.p1, tri.p2]
		for (let i = 0; i < 3; i++) {
			const p = verts[i]!
			const q = verts[(i + 1) % 3]!
			const aboveP = p[2] > z
			const aboveQ = q[2] > z
			if (aboveP === aboveQ) continue
			const t = (z - p[2]) / (q[2] - p[2])
			points.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])])
		}
		if (points.length === 2) {
			const a = points[0]!
			const b = points[1]!
			if (Math.hypot(a[0] - b[0], a[1] - b[1]) > 1e-14) segments.push({ a, b })
		}
	}
	return segments
}

function rasterizeSegments(
	segments: readonly { a: [number, number]; b: [number, number] }[],
	grid: Grid
): Uint8Array {
	const cells = new Uint8Array(grid.columns * grid.rows)
	if (segments.length === 0) return cells
	let occupied = 0
	for (let r = 0; r < grid.rows; r++) {
		const y = grid.yMin + (r + 0.5) * grid.cellHeightMm
		for (let c = 0; c < grid.columns; c++) {
			const x = grid.xMin + (c + 0.5) * grid.cellWidthMm
			let inside = false
			for (const seg of segments) {
				const { a, b } = seg
				if (a[1] > y !== b[1] > y) {
					const ix = a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1])
					if (ix > x) inside = !inside
				}
			}
			if (inside) {
				cells[r * grid.columns + c] = 1
				occupied += 1
			}
		}
	}
	return cells
}

function slabSamples(
	tris: readonly Tri[],
	bbox: ReturnType<typeof triangleBBox>,
	layerHeightOption: number | undefined,
	maxLayers: number
): { bottom: number; top: number; z: number }[] {
	const minZ = bbox.min[2]
	const maxZ = bbox.max[2]
	const height = maxZ - minZ
	if (!(height > 0)) return [{ bottom: minZ, top: maxZ, z: minZ }]
	const tolerance = Math.max(1e-7, height * 1e-7)
	const rawLevels = tris.flatMap((tri) => [tri.p0[2], tri.p1[2], tri.p2[2]]).sort((a, b) => a - b)
	const levels: number[] = []
	for (const z of rawLevels) {
		if (levels.length === 0 || z - levels[levels.length - 1]! > tolerance) levels.push(z)
	}
	const samples: { bottom: number; top: number; z: number }[] = []
	if (levels.length >= 2 && levels.length - 1 <= maxLayers) {
		for (let i = 0; i + 1 < levels.length; i++) {
			const bottom = levels[i]!
			const top = levels[i + 1]!
			if (top - bottom > 1e-12) samples.push({ bottom, top, z: (bottom + top) / 2 })
		}
		return samples
	}
	const count = Math.max(1, maxLayers)
	const step =
		layerHeightOption !== undefined && layerHeightOption > 0
			? layerHeightOption
			: Math.max(height / count, 1e-4)
	const n = Math.max(1, Math.min(maxLayers, Math.ceil(height / step)))
	for (let i = 0; i < n; i++) {
		const bottom = minZ + (i * height) / n
		const top = minZ + ((i + 1) * height) / n
		if (top - bottom > 1e-12) samples.push({ bottom, top, z: (bottom + top) / 2 })
	}
	return samples
}

function isOverhangTriangle(tri: Tri, thresholdRadians: number): boolean {
	if (!(tri.normal[2] < 0)) return false
	const angle = Math.asin(Math.min(1, Math.max(0, -tri.normal[2])))
	return angle > thresholdRadians + 1e-9
}

function fitFaceTriangles(
	fit: NormalizedFitFace,
	tris: readonly Tri[],
	candidate: LocalFrameBase,
	diagonal: number
): Tri[] {
	if (fit.faces) {
		const set = new Set(fit.faces)
		return tris.filter((tri) => set.has(tri.sourceFace))
	}
	const desiredNormal = toV3(candidate.direction(fit.normal!))
	const nLen = len(desiredNormal)
	const unitNormal = scale(desiredNormal, 1 / nLen)
	const desiredPoint = toV3(candidate.point(fit.point!))
	const tolerance = fit.toleranceMm ?? Math.max(1e-4, diagonal * 5e-3)
	return tris.filter((tri) => {
		if (dot(tri.normal, unitNormal) < 0.95) return false
		return Math.abs(dot(sub(tri.centroid, desiredPoint), unitNormal)) <= tolerance
	})
}

function triRectOverlapXY(tri: Tri, x0: number, x1: number, y0: number, y1: number): boolean {
	const triMinX = tri.min[0]
	const triMaxX = tri.max[0]
	const triMinY = tri.min[1]
	const triMaxY = tri.max[1]
	if (triMaxX < x0 || triMinX > x1 || triMaxY < y0 || triMinY > y1) return false
	const rect: [number, number][] = [
		[x0, y0],
		[x1, y0],
		[x1, y1],
		[x0, y1],
	]
	const pts: [number, number][] = [
		[tri.p0[0], tri.p0[1]],
		[tri.p1[0], tri.p1[1]],
		[tri.p2[0], tri.p2[1]],
	]
	const axes: [number, number][] = [
		[1, 0],
		[0, 1],
	]
	for (let i = 0; i < 3; i++) {
		const a = pts[i]!
		const b = pts[(i + 1) % 3]!
		const ex = b[0] - a[0]
		const ey = b[1] - a[1]
		const l = Math.hypot(ex, ey)
		if (l > 0) axes.push([-ey / l, ex / l])
	}
	for (const [ax, ay] of axes) {
		const project = (p: [number, number]) => p[0] * ax + p[1] * ay
		const t = pts.map(project)
		const r = rect.map(project)
		if (Math.min(...t) > Math.max(...r) + 1e-12 || Math.max(...t) < Math.min(...r) - 1e-12)
			return false
	}
	return true
}

function transformBounds(
	frame: LocalFrameBase,
	vertices: readonly Vector3[]
): { min: V3; max: V3 } {
	const outMin: V3 = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY]
	const outMax: V3 = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY]
	for (const vertex of vertices) {
		const mapped = toV3(frame.point(vertex))
		for (let axis = 0; axis < 3; axis++) {
			if (mapped[axis]! < outMin[axis]!) outMin[axis] = mapped[axis]!
			if (mapped[axis]! > outMax[axis]!) outMax[axis] = mapped[axis]!
		}
	}
	return { min: outMin, max: outMax }
}

function boxGeometry(
	x0: number,
	x1: number,
	y0: number,
	y1: number,
	z0: number,
	z1: number
): { verts: V3[]; faces: [number, number, number][] } {
	const verts: V3[] = [
		[x0, y0, z0],
		[x1, y0, z0],
		[x1, y1, z0],
		[x0, y1, z0],
		[x0, y0, z1],
		[x1, y0, z1],
		[x1, y1, z1],
		[x0, y1, z1],
	]
	const faces: [number, number, number][] = [
		[0, 2, 1],
		[0, 3, 2],
		[4, 5, 6],
		[4, 6, 7],
		[0, 1, 5],
		[0, 5, 4],
		[1, 2, 6],
		[1, 6, 5],
		[2, 3, 7],
		[2, 7, 6],
		[3, 0, 4],
		[3, 4, 7],
	]
	return { verts, faces }
}

function analyzeOrientation(
	mesh: AMesh,
	inputFrame: LocalFrameBase,
	candidate: LocalFrameBase,
	candidateMeta: BuildOrientationCandidate,
	index: number,
	options: {
		weights: BuildOrientationWeights
		layerHeightMm?: number
		resolutionMm?: number
		maxLayers: number
		maxCells: number
		overhangThresholdDeg: number
		bedZ?: number
		fits: readonly NormalizedFitFace[]
		support: Required<BuildSupportSettings>
	}
): InternalOrientation {
	const combined = candidate.compose(inputFrame.inverse())
	const tris = collectBuildTriangles(mesh, combined)
	const bbox = triangleBBox(tris)
	const height = bbox.height
	const diagonal = bbox.diagonal
	const baseZ = options.bedZ ?? bbox.min[2]
	const thresholdRadians = (options.overhangThresholdDeg * Math.PI) / 180
	const grid = buildGrid(bbox.min, bbox.max, {
		resolutionMm: options.resolutionMm,
		maxCells: options.maxCells,
	})
	const tolerance = Math.max(1e-6, diagonal * 1e-6)

	// Bed contact: downward-facing triangles lying on the bed plane.
	let bedContactAreaMm2 = 0
	const overhangs: BuildOrientationOverhang[] = []
	let overhangAreaMm2 = 0
	const overhangCounts = new Map<string, number>()
	for (const tri of tris) {
		const onBed =
			Math.abs(tri.min[2] - baseZ) <= tolerance &&
			Math.abs(tri.max[2] - baseZ) <= tolerance &&
			tri.normal[2] < -0.5
		if (onBed) {
			bedContactAreaMm2 += tri.area * Math.abs(tri.normal[2])
			continue
		}
		if (isOverhangTriangle(tri, thresholdRadians)) {
			overhangAreaMm2 += tri.area
			const key = `${Math.round(tri.centroid[0] * 10)}:${Math.round(tri.centroid[1] * 10)}`
			const count = (overhangCounts.get(key) ?? 0) + 1
			overhangCounts.set(key, count)
			const angleDeg = (Math.asin(Math.min(1, Math.max(0, -tri.normal[2]))) * 180) / Math.PI
			const pointPart = candidate.inverse().point(tri.centroid)
			overhangs.push({
				id: `overhang-${overhangs.length + 1}`,
				areaMm2: tri.area,
				angleDeg,
				location: toV3(pointPart),
				locationBuildFrame: tri.centroid,
			})
		}
	}

	// Successive layer footprints.
	const samples = slabSamples(tris, bbox, options.layerHeightMm, options.maxLayers)
	const slabs: Slab[] = samples.map((sample) => {
		const segments = sliceSegments(tris, sample.z)
		const cells = rasterizeSegments(segments, grid)
		let occupied = 0
		for (const cell of cells) occupied += cell
		return { ...sample, cells, occupied }
	})

	const projectedFootprintAreaMm2 = slabs.length > 0 ? slabs[0]!.occupied * grid.cellAreaMm2 : 0
	const bedContactFraction =
		projectedFootprintAreaMm2 > 0 ? Math.min(1, bedContactAreaMm2 / projectedFootprintAreaMm2) : 0

	const bridgeSpans: BuildOrientationFinding[] = []
	const unsupportedIslands: BuildOrientationFinding[] = []
	const supportColumns: SupportColumn[] = []
	const columnSlotSet = new Set<string>()
	let unsupportedAreaMm2 = 0
	let bridgeAreaMm2 = 0
	let unsupportedIslandAreaMm2 = 0
	let componentCounter = 0

	const cellNeighbors = (cell: number): number[] => {
		const c = cell % grid.columns
		const r = Math.floor(cell / grid.columns)
		const out: number[] = []
		if (c > 0) out.push(cell - 1)
		if (c + 1 < grid.columns) out.push(cell + 1)
		if (r > 0) out.push(cell - grid.columns)
		if (r + 1 < grid.rows) out.push(cell + grid.columns)
		return out
	}

	for (let layerIndex = 1; layerIndex < slabs.length; layerIndex++) {
		const current = slabs[layerIndex]!
		const previous = slabs[layerIndex - 1]!
		const unsupported = new Uint8Array(current.cells.length)
		let anyUnsupported = false
		for (let i = 0; i < current.cells.length; i++) {
			if (current.cells[i] && !previous.cells[i]) {
				unsupported[i] = 1
				anyUnsupported = true
			}
		}
		if (!anyUnsupported) continue
		unsupportedAreaMm2 += countOnes(unsupported) * grid.cellAreaMm2
		const visited = new Uint8Array(current.cells.length)
		for (let start = 0; start < unsupported.length; start++) {
			if (!unsupported[start] || visited[start]) continue
			const queue = [start]
			visited[start] = 1
			const component: number[] = []
			while (queue.length > 0) {
				const cell = queue.pop()!
				component.push(cell)
				for (const neighbor of cellNeighbors(cell)) {
					if (unsupported[neighbor] && !visited[neighbor]) {
						visited[neighbor] = 1
						queue.push(neighbor)
					}
				}
			}
			componentCounter += 1
			const componentId = componentCounter
			const componentSet = new Set(component)
			let left = false
			let right = false
			let down = false
			let up = false
			let minC = grid.columns
			let maxC = -1
			let minR = grid.rows
			let maxR = -1
			let sumX = 0
			let sumY = 0
			for (const cell of component) {
				const c = cell % grid.columns
				const r = Math.floor(cell / grid.columns)
				minC = Math.min(minC, c)
				maxC = Math.max(maxC, c)
				minR = Math.min(minR, r)
				maxR = Math.max(maxR, r)
				sumX += grid.xMin + (c + 0.5) * grid.cellWidthMm
				sumY += grid.yMin + (r + 0.5) * grid.cellHeightMm
				const supportedNeighbors: [number, 'left' | 'right' | 'down' | 'up'][] = []
				if (c > 0) supportedNeighbors.push([cell - 1, 'left'])
				if (c + 1 < grid.columns) supportedNeighbors.push([cell + 1, 'right'])
				if (r > 0) supportedNeighbors.push([cell - grid.columns, 'down'])
				if (r + 1 < grid.rows) supportedNeighbors.push([cell + grid.columns, 'up'])
				for (const [neighbor, side] of supportedNeighbors) {
					if (neighbor < 0 || neighbor >= current.cells.length) continue
					if (componentSet.has(neighbor)) continue
					if (current.cells[neighbor] && previous.cells[neighbor]) {
						if (side === 'left') left = true
						else if (side === 'right') right = true
						else if (side === 'down') down = true
						else up = true
					}
				}
			}
			const areaMm2 = component.length * grid.cellAreaMm2
			const centroidX = sumX / component.length
			const centroidY = sumY / component.length
			const buildPoint: V3 = [centroidX, centroidY, current.bottom]
			const partPoint = toV3(candidate.inverse().point(buildPoint))
			const oppositeX = left && right
			const oppositeY = down && up
			const isBridge = oppositeX || oppositeY
			const hasAnySupport = left || right || down || up
			const isIsland = !hasAnySupport
			if (isBridge) {
				const axis: 'x' | 'y' = oppositeX && (!oppositeY || maxC - minC >= maxR - minR) ? 'x' : 'y'
				const cellsAlong = axis === 'x' ? maxC - minC + 1 : maxR - minR + 1
				const spanMm = cellsAlong * (axis === 'x' ? grid.cellWidthMm : grid.cellHeightMm)
				const finding: BuildOrientationFinding = {
					id: `bridge-${bridgeSpans.length + 1}`,
					kind: 'bridge',
					spanMm,
					areaMm2,
					layerZMm: current.bottom,
					location: partPoint,
					locationBuildFrame: buildPoint,
					supportedEnds: 2,
					axis,
					message: `bridge span ${spanMm.toFixed(3)} mm between two supported ends at build Z ${current.bottom.toFixed(3)} mm`,
				}
				bridgeSpans.push(finding)
				bridgeAreaMm2 += areaMm2
			} else if (isIsland) {
				const finding: BuildOrientationFinding = {
					id: `island-${unsupportedIslands.length + 1}`,
					kind: 'island',
					spanMm: 0,
					areaMm2,
					layerZMm: current.bottom,
					location: partPoint,
					locationBuildFrame: buildPoint,
					supportedEnds: 0,
					message: `unsupported island (${areaMm2.toFixed(3)} mm²) has no preceding contact at build Z ${current.bottom.toFixed(3)} mm`,
				}
				unsupportedIslands.push(finding)
				unsupportedIslandAreaMm2 += areaMm2
			}

			// Plan a support column for each newly unsupported cell not already covered at this layer.
			for (const cell of component) {
				const slotKey = `${cell}:${layerIndex}`
				if (columnSlotSet.has(slotKey)) continue
				const minArea = options.support.minAreaMm2
				if (grid.cellAreaMm2 < minArea) continue
				columnSlotSet.add(slotKey)
				let bottomZ = baseZ
				for (let lower = layerIndex - 1; lower >= 0; lower--) {
					const slab = slabs[lower]!
					if (slab.cells[cell]) {
						bottomZ = slab.top
						break
					}
				}
				const c = cell % grid.columns
				const r = Math.floor(cell / grid.columns)
				supportColumns.push({
					cell,
					c,
					r,
					x0: grid.xMin + c * grid.cellWidthMm,
					x1: grid.xMin + (c + 1) * grid.cellWidthMm,
					y0: grid.yMin + r * grid.cellHeightMm,
					y1: grid.yMin + (r + 1) * grid.cellHeightMm,
					bottomZ,
					topZ: current.bottom,
					layer: layerIndex,
					component: componentId,
				})
			}
		}
	}

	// Plan area/volume.
	let supportAreaMm2 = 0
	let supportVolumeMm3 = 0
	const supportMin: V3 = [
		Number.POSITIVE_INFINITY,
		Number.POSITIVE_INFINITY,
		Number.POSITIVE_INFINITY,
	]
	const supportMax: V3 = [
		Number.NEGATIVE_INFINITY,
		Number.NEGATIVE_INFINITY,
		Number.NEGATIVE_INFINITY,
	]
	const inset = resolveColumnInset(options.support, grid)
	for (const column of supportColumns) {
		const bottom = column.bottomZ + options.support.bedGapMm
		const top = column.topZ - options.support.zGapMm
		if (!(top > bottom)) continue
		const x0 = column.x0 + inset
		const x1 = column.x1 - inset
		const y0 = column.y0 + inset
		const y1 = column.y1 - inset
		if (!(x1 > x0) || !(y1 > y0)) continue
		const footprintArea = (x1 - x0) * (y1 - y0)
		supportAreaMm2 += footprintArea
		supportVolumeMm3 += footprintArea * (top - bottom)
		const quad: V3[] = [
			[x0, y0, bottom],
			[x1, y0, bottom],
			[x1, y1, bottom],
			[x0, y1, bottom],
			[x0, y0, top],
			[x1, y0, top],
			[x1, y1, top],
			[x0, y1, top],
		]
		for (const p of quad) {
			for (let a = 0; a < 3; a++) {
				if (p[a]! < supportMin[a]!) supportMin[a] = p[a]!
				if (p[a]! > supportMax[a]!) supportMax[a] = p[a]!
			}
		}
	}
	const hasSupportBounds = Number.isFinite(supportMin[0])
	const supportPlan: BuildOrientationSupportPlan = {
		required: supportColumns.length > 0,
		columnCount: supportColumns.length,
		areaMm2: supportAreaMm2,
		volumeMm3: supportVolumeMm3,
		...(hasSupportBounds ? { bounds: { min: supportMin, max: supportMax } } : {}),
	}

	// Mating/fit faces and support conflicts.
	const matingFaces: BuildMatingFaceReport[] = []
	const conflicts: BuildOrientationConflict[] = []
	for (const fit of options.fits) {
		const selected = fitFaceTriangles(fit, tris, candidate, diagonal)
		const areaMm2 = fit.areaMm2 ?? selected.reduce((sum, tri) => sum + tri.area, 0)
		const reasons: string[] = []
		const fitMin: V3 = [
			Number.POSITIVE_INFINITY,
			Number.POSITIVE_INFINITY,
			Number.POSITIVE_INFINITY,
		]
		const fitMax: V3 = [
			Number.NEGATIVE_INFINITY,
			Number.NEGATIVE_INFINITY,
			Number.NEGATIVE_INFINITY,
		]
		let sumPoint: V3 = [0, 0, 0]
		for (const tri of selected) {
			for (let a = 0; a < 3; a++) {
				if (tri.min[a]! < fitMin[a]!) fitMin[a] = tri.min[a]!
				if (tri.max[a]! > fitMax[a]!) fitMax[a] = tri.max[a]!
			}
			sumPoint = add(sumPoint, tri.centroid)
		}
		const hasSelected = selected.length > 0
		const locationBuild: V3 = hasSelected ? scale(sumPoint, 1 / selected.length) : [0, 0, 0]
		const locationPart: V3 = hasSelected
			? toV3(candidate.inverse().point(locationBuild))
			: [0, 0, 0]
		if (selected.some((tri) => isOverhangTriangle(tri, thresholdRadians))) reasons.push('overhang')
		if (
			selected.some(
				(tri) =>
					Math.abs(tri.min[2] - baseZ) <= tolerance &&
					Math.abs(tri.max[2] - baseZ) <= tolerance &&
					tri.normal[2] < -0.5
			)
		)
			reasons.push('bed-contact')
		let blockedArea = 0
		let conflictCount = 0
		if (fit.protected && selected.length > 0 && supportColumns.length > 0) {
			const clearance = options.support.conflictClearanceMm
			const inset = resolveColumnInset(options.support, grid)
			for (const column of supportColumns) {
				const bottom = column.bottomZ + options.support.bedGapMm
				const top = column.topZ - options.support.zGapMm
				if (!(top > bottom)) continue
				const x0Actual = column.x0 + inset
				const x1Actual = column.x1 - inset
				const y0Actual = column.y0 + inset
				const y1Actual = column.y1 - inset
				if (!(x1Actual > x0Actual) || !(y1Actual > y0Actual)) continue
				const x0 = x0Actual - clearance
				const x1 = x1Actual + clearance
				const y0 = y0Actual - clearance
				const y1 = y1Actual + clearance
				if (y1 < fitMin[1] || y0 > fitMax[1] || x1 < fitMin[0] || x0 > fitMax[0]) continue
				const overlaps = selected.some((tri) => {
					if (tri.max[2] + clearance < bottom || tri.min[2] - clearance > top) return false
					return triRectOverlapXY(tri, x0, x1, y0, y1)
				})
				if (overlaps) {
					conflictCount += 1
					blockedArea += (x1Actual - x0Actual) * (y1Actual - y0Actual)
				}
			}
		}
		if (conflictCount > 0) {
			reasons.push('support-conflict')
			const conflict: BuildOrientationConflict = {
				id: `conflict-${conflicts.length + 1}`,
				fitFaceId: fit.id,
				orientationId: candidateMeta.id!,
				reason: 'protected-fit-surface',
				areaMm2: blockedArea,
				location: locationPart,
				locationBuildFrame: locationBuild,
				message: `requested support would block protected fit surface "${fit.id}" (${conflictCount} column${conflictCount === 1 ? '' : 's'}, ${blockedArea.toFixed(3)} mm²) before adding geometry`,
			}
			conflicts.push(conflict)
		}
		const affected = reasons.length > 0
		matingFaces.push({
			id: fit.id,
			protected: fit.protected,
			resolved: hasSelected,
			areaMm2,
			affected,
			reasons,
			location: locationPart,
			locationBuildFrame: locationBuild,
			message: !hasSelected
				? `mating face "${fit.id}" did not resolve to any surface triangles`
				: affected
					? `mating face "${fit.id}" is affected (${reasons.join(', ')})`
					: `mating face "${fit.id}" is clear`,
		})
	}
	const affectedMatingFaces = matingFaces.filter((face) => face.affected)

	const unsupportedSpans = [
		...bridgeSpans.map((finding) => ({ ...finding })),
		...unsupportedIslands.map((finding) => ({ ...finding })),
	]

	const scoreTerms: Record<keyof BuildOrientationWeights, number> = {
		bedContact: -options.weights.bedContact * bedContactAreaMm2,
		overhang: options.weights.overhang * overhangAreaMm2,
		bridges: options.weights.bridges * bridgeAreaMm2,
		unsupported: options.weights.unsupported * unsupportedAreaMm2,
		islands: options.weights.islands * unsupportedIslandAreaMm2,
		matingFaces: options.weights.matingFaces * affectedMatingFaces.length,
		supports: options.weights.supports * supportVolumeMm3,
	}
	const score = Object.values(scoreTerms).reduce((sum, value) => sum + value, 0)

	const buildDirectionPart = toV3(candidate.inverse().direction([0, 0, 1]))

	const result: BuildOrientationResult = {
		id: candidateMeta.id!,
		label: candidateMeta.label ?? candidateMeta.id!,
		index,
		rank: 0,
		frame: frameReport(candidate),
		buildDirectionPartFrame: buildDirectionPart,
		score,
		scoreTerms,
		bedZ: baseZ,
		buildHeightMm: height,
		bedContactAreaMm2,
		projectedFootprintAreaMm2,
		bedContactFraction,
		overhangAreaMm2,
		overhangs,
		bridgeAreaMm2,
		bridgeSpans,
		bridges: bridgeSpans,
		unsupportedIslandAreaMm2,
		unsupportedIslands,
		islands: unsupportedIslands,
		unsupportedSpans,
		unsupportedAreaMm2,
		affectedMatingFaces,
		matingFaces,
		conflicts,
		support: supportPlan,
		message:
			`orientation ${candidateMeta.id}: bed contact ${bedContactAreaMm2.toFixed(2)} mm² (${(bedContactFraction * 100).toFixed(1)}%), ` +
			`overhang ${overhangAreaMm2.toFixed(2)} mm², ${bridgeSpans.length} bridge span(s), ` +
			`${unsupportedIslands.length} unsupported island(s), ${affectedMatingFaces.length} affected mating face(s), ` +
			`${conflicts.length} support conflict(s), score ${score.toFixed(3)}`,
	}
	return { result, supportColumns, grid, frame: candidate }
}

function countOnes(cells: Uint8Array): number {
	let count = 0
	for (const cell of cells) if (cell) count += 1
	return count
}

function normalizeOrientationOptions(options: BuildOrientationOptions): {
	weights: BuildOrientationWeights
	layerHeightMm?: number
	resolutionMm?: number
	maxLayers: number
	maxCells: number
	overhangThresholdDeg: number
	bedZ?: number
	inputFrame: LocalFrameBase
	candidates: BuildOrientationCandidate[]
	fits: NormalizedFitFace[]
	support: Required<BuildSupportSettings>
	diagnostics: DiagnosticMode
} {
	if (!options || typeof options !== 'object')
		throw new Error('build orientation: options must be an object')
	if (options.layerHeightMm !== undefined) assertPositive('layerHeightMm', options.layerHeightMm)
	if (options.resolutionMm !== undefined) assertPositive('resolutionMm', options.resolutionMm)
	const maxLayers = options.maxLayers ?? 96
	if (!Number.isInteger(maxLayers) || maxLayers < 1)
		throw new Error(`build orientation: maxLayers must be a positive integer, got ${maxLayers}`)
	const maxCells = options.maxCells ?? 1600
	if (!Number.isInteger(maxCells) || maxCells < 1)
		throw new Error(`build orientation: maxCells must be a positive integer, got ${maxCells}`)
	const overhangThresholdDeg = options.overhangThresholdDeg ?? 45
	assertFinite('overhangThresholdDeg', overhangThresholdDeg)
	if (overhangThresholdDeg < 0 || overhangThresholdDeg > 90)
		throw new Error(
			`build orientation: overhangThresholdDeg must be in [0, 90], got ${overhangThresholdDeg}`
		)
	if (options.bedZ !== undefined) assertFinite('bedZ', options.bedZ)
	return {
		weights: normalizeWeights(options.weights),
		layerHeightMm: options.layerHeightMm,
		resolutionMm: options.resolutionMm,
		maxLayers,
		maxCells,
		overhangThresholdDeg,
		bedZ: options.bedZ,
		inputFrame: resolveFrame(options.partFrame ?? options.frame) ?? frameBase(),
		candidates: normalizeCandidates(options),
		fits: normalizeFitFaces(options),
		support: normalizeSupportSettings(options.support),
		diagnostics: normalizeDiagnosticMode(options.diagnostics),
	}
}

function analyzeInternal(
	mesh: AMesh,
	options: BuildOrientationOptions
): {
	report: BuildOrientationReport
	internal: InternalOrientation[]
} {
	validateMesh(mesh)
	const normalized = normalizeOrientationOptions(options)
	const internal: InternalOrientation[] = []
	const orientations: BuildOrientationResult[] = []
	for (let i = 0; i < normalized.candidates.length; i++) {
		const candidateMeta = normalized.candidates[i]!
		const candidate = candidateFrame(candidateMeta)
		const evaluated = analyzeOrientation(mesh, normalized.inputFrame, candidate, candidateMeta, i, {
			weights: normalized.weights,
			layerHeightMm: normalized.layerHeightMm,
			resolutionMm: normalized.resolutionMm,
			maxLayers: normalized.maxLayers,
			maxCells: normalized.maxCells,
			overhangThresholdDeg: normalized.overhangThresholdDeg,
			bedZ: normalized.bedZ,
			fits: normalized.fits,
			support: normalized.support,
		})
		internal.push(evaluated)
		orientations.push(evaluated.result)
	}
	const ranked = [...orientations].sort(
		(a, b) => a.score - b.score || a.index - b.index || a.id.localeCompare(b.id)
	)
	ranked.forEach((result, rankIndex) => {
		result.rank = rankIndex + 1
	})
	const conflicts = orientations.flatMap((result) => result.conflicts)
	const best = ranked[0]
	const status: BuildOrientationReport['status'] = conflicts.length > 0 ? 'conflict' : 'ok'
	const firstGrid = internal[0]?.grid ?? {
		columns: 1,
		rows: 1,
		cellWidthMm: 0,
		cellHeightMm: 0,
		xMin: 0,
		yMin: 0,
		cellAreaMm2: 0,
	}
	const report: BuildOrientationReport = {
		ok: status === 'ok',
		status,
		partFrame: frameReport(normalized.inputFrame),
		weights: normalized.weights,
		layerHeightMm: normalized.layerHeightMm ?? Math.max((best?.buildHeightMm ?? 0) / 96, 1e-4),
		resolutionMm: normalized.resolutionMm ?? firstGrid.cellWidthMm,
		grid: {
			columns: firstGrid.columns,
			rows: firstGrid.rows,
			cellWidthMm: firstGrid.cellWidthMm,
			cellHeightMm: firstGrid.cellHeightMm,
		},
		overhangThresholdDeg: normalized.overhangThresholdDeg,
		orientations,
		candidates: orientations,
		ranked,
		best,
		bestOrientationId: best?.id,
		conflicts,
		message:
			conflicts.length > 0
				? `build orientation: ${conflicts.length} support conflict(s) with protected fit surface(s) before adding geometry; best ${best?.id ?? 'n/a'} (score ${best?.score.toFixed(3) ?? 'n/a'})`
				: `build orientation: ranked ${orientations.length} candidate(s); best ${best?.id ?? 'n/a'} (score ${best?.score.toFixed(3) ?? 'n/a'})`,
	}
	return { report, internal }
}

/** Compare build directions for bed contact, overhangs, bridges, islands and protected fit surfaces. */
export function analyzeBuildOrientation(
	mesh: AMesh,
	options?: BuildOrientationOptions
): BuildOrientationReport
export function analyzeBuildOrientation(
	options: BuildOrientationOptions & { mesh: AMesh }
): BuildOrientationReport
export function analyzeBuildOrientation(
	meshOrOptions: AMesh | (BuildOrientationOptions & { mesh: AMesh }),
	maybeOptions: BuildOrientationOptions = {}
): BuildOrientationReport {
	const candidate = meshOrOptions as (BuildOrientationOptions & { mesh?: AMesh }) | undefined
	let mesh: AMesh
	let options: BuildOrientationOptions
	if (
		candidate &&
		typeof candidate === 'object' &&
		'mesh' in candidate &&
		candidate.mesh &&
		!('faces' in candidate && 'vectors' in candidate)
	) {
		mesh = candidate.mesh
		options = candidate
	} else {
		mesh = meshOrOptions as AMesh
		options = maybeOptions
	}
	const { report } = analyzeInternal(mesh, options ?? {})
	for (const conflict of report.conflicts) {
		recordAutomaticDiagnostic(options?.diagnostics, {
			severity: 'warning',
			code: 'build-orientation-support-conflict',
			source: 'build-orientation',
			message: conflict.message,
			details: { ...conflict },
		})
	}
	return report
}

/** Alias of `analyzeBuildOrientation`. */
export const compareBuildOrientations = analyzeBuildOrientation
/** Alias of `analyzeBuildOrientation`. */
export const buildOrientationAnalysis = analyzeBuildOrientation
/** Alias of `analyzeBuildOrientation`. */
export const orientationAnalysis = analyzeBuildOrientation

function resolveSelectedOrientation(
	mesh: AMesh,
	options: BuildSupportOptions
): {
	report: BuildOrientationReport
	selected: InternalOrientation
	inputFrame: LocalFrameBase
} {
	const normalized = normalizeOrientationOptions(options)
	const { report, internal } = analyzeInternal(mesh, options)
	let selectedId: string
	const selector = options.orientation ?? options.buildOrientation
	if (selector === undefined) {
		selectedId = normalized.candidates[0]!.id!
	} else if (typeof selector === 'string') {
		if (selector === 'best') {
			if (!report.bestOrientationId)
				throw new Error('build supports: no best orientation is available')
			selectedId = report.bestOrientationId
		} else {
			if (!report.orientations.some((orientation) => orientation.id === selector))
				throw new Error(
					`build supports: unknown orientation "${selector}" (available: ${report.orientations.map((o) => o.id).join(', ')})`
				)
			selectedId = selector
		}
	} else {
		const id = selector.id ?? `orientation-${report.orientations.length + 1}`
		const candidate = candidateFrame({ ...selector, id })
		// Ensure the candidate is evaluated through the same path as analysis.
		const evaluated = analyzeOrientation(
			mesh,
			normalized.inputFrame,
			candidate,
			{ ...selector, id, label: selector.label ?? id },
			report.orientations.length,
			{
				weights: normalized.weights,
				layerHeightMm: normalized.layerHeightMm,
				resolutionMm: normalized.resolutionMm,
				maxLayers: normalized.maxLayers,
				maxCells: normalized.maxCells,
				overhangThresholdDeg: normalized.overhangThresholdDeg,
				bedZ: normalized.bedZ,
				fits: normalized.fits,
				support: normalized.support,
			}
		)
		return {
			report: {
				...report,
				orientations: [...report.orientations, evaluated.result],
				candidates: [...report.candidates, evaluated.result],
				ranked: [...report.ranked, evaluated.result],
				best: report.best,
				bestOrientationId: report.bestOrientationId,
				conflicts: [...report.conflicts, ...evaluated.result.conflicts],
				status: report.conflicts.length + evaluated.result.conflicts.length > 0 ? 'conflict' : 'ok',
				ok: report.conflicts.length + evaluated.result.conflicts.length === 0,
			},
			selected: evaluated,
			inputFrame: normalized.inputFrame,
		}
	}
	const index = internal.findIndex((entry) => entry.result.id === selectedId)
	if (index < 0)
		throw new Error(`build supports: orientation "${selectedId}" could not be resolved`)
	return { report, selected: internal[index]!, inputFrame: normalized.inputFrame }
}

function supportBodies(
	selected: InternalOrientation,
	options: BuildSupportOptions
): { bodies: DetachableSupportBody[]; unresolvedColumns: number } {
	const settings = normalizeSupportSettings(options.support)
	const grid = selected.grid
	const columns = selected.supportColumns.filter((column) => {
		const bottom = column.bottomZ + settings.bedGapMm
		const top = column.topZ - settings.zGapMm
		return top > bottom
	})
	const unresolvedColumns = Math.max(0, columns.length - settings.maxColumns)
	const usable = columns.slice(0, settings.maxColumns)
	const inverse = selected.frame.inverse()
	const inset = resolveColumnInset(settings, grid)

	// Group support columns into connected XY clusters; each cluster is one detachable body.
	const cellKey = (c: number, r: number) => `${c}:${r}`
	const byCell = new Map<string, number>()
	usable.forEach((column, index) => byCell.set(cellKey(column.c, column.r), index))
	const visited = new Uint8Array(usable.length)
	const clusters: number[][] = []
	for (let start = 0; start < usable.length; start++) {
		if (visited[start]) continue
		visited[start] = 1
		const queue = [start]
		const cluster: number[] = []
		while (queue.length > 0) {
			const index = queue.pop()!
			cluster.push(index)
			const column = usable[index]!
			for (const [dc, dr] of [
				[-1, 0],
				[1, 0],
				[0, -1],
				[0, 1],
			] as const) {
				const neighbor = byCell.get(cellKey(column.c + dc, column.r + dr))
				if (neighbor !== undefined && !visited[neighbor]) {
					visited[neighbor] = 1
					queue.push(neighbor)
				}
			}
		}
		clusters.push(cluster)
	}

	const bodies: DetachableSupportBody[] = []
	for (let clusterIndex = 0; clusterIndex < clusters.length; clusterIndex++) {
		const cluster = clusters[clusterIndex]!
		const verts: Vector3[] = []
		const faces: [number, number, number][] = []
		let areaMm2 = 0
		let volumeMm3 = 0
		let zMin = Number.POSITIVE_INFINITY
		let zMax = Number.NEGATIVE_INFINITY
		const bMin: V3 = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY]
		const bMax: V3 = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY]
		for (const index of cluster) {
			const column = usable[index]!
			const x0 = column.x0 + inset
			const x1 = column.x1 - inset
			const y0 = column.y0 + inset
			const y1 = column.y1 - inset
			const z0 = column.bottomZ + settings.bedGapMm
			const z1 = column.topZ - settings.zGapMm
			if (!(x1 > x0) || !(y1 > y0) || !(z1 > z0)) continue
			const box = boxGeometry(x0, x1, y0, y1, z0, z1)
			const offset = verts.length
			for (const p of box.verts) {
				verts.push(v3(p[0], p[1], p[2]))
				for (let a = 0; a < 3; a++) {
					if (p[a]! < bMin[a]!) bMin[a] = p[a]!
					if (p[a]! > bMax[a]!) bMax[a] = p[a]!
				}
			}
			for (const face of box.faces)
				faces.push([face[0] + offset, face[1] + offset, face[2] + offset])
			const columnArea = (x1 - x0) * (y1 - y0)
			areaMm2 += columnArea
			volumeMm3 += columnArea * (z1 - z0)
			zMin = Math.min(zMin, z0)
			zMax = Math.max(zMax, z1)
		}
		if (verts.length === 0) continue
		const supportMesh = Mesh.preservingTopology(faces, verts)
		const centerBuild: V3 = [(bMin[0] + bMax[0]) / 2, (bMin[1] + bMax[1]) / 2, (zMin + zMax) / 2]
		const locationPart = toV3(inverse.point(centerBuild))
		const partBounds = transformBounds(inverse, supportMesh.vectors)
		const body: DetachableSupportBody = {
			id: `support-${clusterIndex + 1}`,
			mesh: supportMesh,
			columnCount: cluster.length,
			areaMm2,
			volumeMm3,
			zMinMm: zMin,
			zMaxMm: zMax,
			boundsPartFrame: partBounds,
			boundsBuildFrame: { min: bMin, max: bMax },
			location: locationPart,
			locationBuildFrame: centerBuild,
			detachable: true,
		}
		bodies.push(body)
	}
	return { bodies, unresolvedColumns }
}

/**
 * Plan or build removable support bodies for one orientation. Supports are
 * emitted as separate closed meshes; the source is never modified. If a
 * requested support would block a protected fit surface, the operation
 * returns a conflict report with no support geometry before creating any body.
 */
export function generateBuildSupports(
	mesh: AMesh,
	options?: BuildSupportOptions
): BuildSupportResult
export function generateBuildSupports(
	options: BuildSupportOptions & { mesh: AMesh }
): BuildSupportResult
export function generateBuildSupports(
	meshOrOptions: AMesh | (BuildSupportOptions & { mesh: AMesh }),
	maybeOptions: BuildSupportOptions = {}
): BuildSupportResult {
	const candidate = meshOrOptions as (BuildSupportOptions & { mesh?: AMesh }) | undefined
	let mesh: AMesh
	let options: BuildSupportOptions
	if (
		candidate &&
		typeof candidate === 'object' &&
		'mesh' in candidate &&
		candidate.mesh &&
		!('faces' in candidate && 'vectors' in candidate)
	) {
		mesh = candidate.mesh
		options = candidate
	} else {
		mesh = meshOrOptions as AMesh
		options = maybeOptions
	}
	options = options ?? {}
	validateMesh(mesh)
	const { report, selected } = resolveSelectedOrientation(mesh, options)
	const conflicts = selected.result.conflicts
	if (conflicts.length > 0) {
		if (options.throwOnConflict)
			throw new Error(conflicts[0]?.message ?? 'build supports: protected fit surface conflict')
		for (const conflict of conflicts) {
			recordAutomaticDiagnostic(options.diagnostics, {
				severity: 'warning',
				code: 'build-orientation-support-conflict',
				source: 'build-orientation',
				message: conflict.message,
				details: { ...conflict },
			})
		}
		const result: BuildSupportResult = {
			ok: false,
			status: 'conflict',
			orientationId: selected.result.id,
			frame: selected.result.frame,
			partFrame: report.partFrame,
			report: selected.result,
			conflicts,
			supports: [],
			bodies: [],
			supportMeshes: [],
			sourceMeshUnchanged: true,
			unresolvedColumns: selected.result.support.columnCount,
			message: `build supports: ${conflicts.length} conflict(s) with protected fit surface(s); conflict flagged before adding geometry`,
		}
		return result
	}
	// Build geometry only after confirming no protected-surface conflict.
	const built = supportBodies(selected, options)
	const result: BuildSupportResult = {
		ok: true,
		status: 'ok',
		orientationId: selected.result.id,
		frame: selected.result.frame,
		partFrame: report.partFrame,
		report: selected.result,
		conflicts: [],
		supports: built.bodies,
		bodies: built.bodies,
		supportMeshes: built.bodies.map((body) => body.mesh),
		sourceMeshUnchanged: true,
		unresolvedColumns: built.unresolvedColumns,
		message:
			built.bodies.length > 0
				? `build supports: ${built.bodies.length} detachable support body(ies), ${built.bodies.reduce((sum, body) => sum + body.columnCount, 0)} column(s), ${built.bodies.reduce((sum, body) => sum + body.volumeMm3, 0).toFixed(2)} mm³ for orientation ${selected.result.id}`
				: `build supports: no support geometry required for orientation ${selected.result.id}`,
	}
	return result
}

/** Alias of `generateBuildSupports`. */
export const planBuildSupports = generateBuildSupports
/** Alias of `generateBuildSupports`. */
export const removableSupports = generateBuildSupports

export interface SelfSupportingHoleOptions {
	/** Hole diameter in mm. Default 5. */
	diameter?: number
	/** Alias of `diameter`. */
	radius?: number
	/** Self-supporting profile shape. Default `'teardrop'`. */
	kind?: 'teardrop' | 'diamond'
	/** Maximum overhang angle from vertical in degrees. Default 45. */
	overhangAngleDeg?: number
	/** Arc sampling segments for the teardrop circle part. Default 32. */
	segments?: number
}

function selfSupportingHoleProfileBase(
	input: number | SelfSupportingHoleOptions | undefined
): Contour {
	const options: SelfSupportingHoleOptions =
		typeof input === 'number' ? { diameter: input } : (input ?? {})
	const diameter = options.diameter ?? (options.radius !== undefined ? options.radius * 2 : 5)
	assertPositive('selfSupportingHole diameter', diameter)
	const radius = diameter / 2
	const kind = options.kind ?? 'teardrop'
	if (kind !== 'teardrop' && kind !== 'diamond')
		throw new Error(
			`build orientation: selfSupportingHole kind must be 'teardrop' or 'diamond' (got ${String(kind)})`
		)
	const angleDeg = options.overhangAngleDeg ?? 45
	assertFinite('selfSupportingHole overhangAngleDeg', angleDeg)
	if (!(angleDeg > 0 && angleDeg < 90))
		throw new Error(
			`build orientation: selfSupportingHole overhangAngleDeg must be in (0, 90), got ${angleDeg}`
		)
	const segments = options.segments ?? 32
	if (!Number.isInteger(segments) || segments < 4)
		throw new Error(
			`build orientation: selfSupportingHole segments must be an integer >= 4, got ${segments}`
		)
	const theta = (angleDeg * Math.PI) / 180
	const apexY = radius / Math.sin(theta)
	const points: { x: number; y: number }[] = []
	if (kind === 'diamond') {
		points.push({ x: 0, y: apexY }, { x: radius, y: 0 }, { x: 0, y: -radius }, { x: -radius, y: 0 })
	} else {
		points.push({ x: 0, y: apexY })
		const rightTangent = theta
		const endAngle = -(Math.PI + theta)
		const arcSteps = Math.max(
			4,
			Math.ceil((segments * (2 * Math.PI - (Math.PI - 2 * theta))) / (2 * Math.PI))
		)
		for (let i = 0; i <= arcSteps; i++) {
			const angle = rightTangent + ((endAngle - rightTangent) * i) / arcSteps
			points.push({ x: radius * Math.cos(angle), y: radius * Math.sin(angle) })
		}
	}
	let twiceArea = 0
	for (let i = 0; i < points.length; i++) {
		const a = points[i]!
		const b = points[(i + 1) % points.length]!
		twiceArea += a.x * b.y - b.x * a.y
	}
	if (twiceArea < 0) points.reverse()
	return ContourBase.from(points.map((p) => v2(p.x, p.y)))
}

/** Generate a self-supporting hole profile (teardrop by default) as a separate 2D contour. */
export function selfSupportingHoleProfile(input?: number | SelfSupportingHoleOptions): Contour {
	return selfSupportingHoleProfileBase(input)
}

/** Alias of `selfSupportingHoleProfile`. */
export const selfSupportingHole = selfSupportingHoleProfile
/** Alias of `selfSupportingHoleProfile`. */
export const selfSupportingHoleContour = selfSupportingHoleProfile
