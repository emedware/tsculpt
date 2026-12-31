import {
	type DiagnosticMode,
	normalizeDiagnosticMode,
	recordAutomaticDiagnostic,
} from './diagnostics'
import { analyzeGeometry } from './geometry-utils'
import { type HoleSpec, holesMesh } from './holes'
import {
	type FrameOptions,
	LocalFrameBase,
	type Vec3Input,
	frameBase,
} from './local-coordinate-frames'
import { currentPrintingSelection, getMaterial } from './manufacturing'
import { type AMesh, MeshBase } from './types/mesh'

/**
 * Hollow-part drainage (`tsculpt/manufacturing`): detect enclosed cavities in
 * a closed shell, trace low drain and high vent paths to the exterior in the
 * requested build orientation, verify wall limits and forbidden surfaces, cut
 * the openings with the hole API, and recheck shell connectivity and residual
 * pockets.
 *
 * The input mesh is never mutated. When every candidate site for a chamber
 * violates the configured limits (or no valid site exists), the operation
 * retains the source mesh unchanged and reports the trapped chamber locally.
 * Every evaluation resolves its own frames, limits and material profile; no
 * calibration or candidate state is shared between calls.
 */

type V3 = [number, number, number]

const DEFAULT_MIN_WALL_MM = 0.8
const DEFAULT_DRAIN_DIAMETER_MM = 2
const DEFAULT_VENT_DIAMETER_MM = 2
const DEFAULT_SEGMENTS = 24
const NORMAL_DOT_EPS = 1e-6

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
const norm = (a: V3): V3 => {
	const l = len(a)
	return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]
}
const toV3 = (v: readonly number[]): V3 => [v[0]!, v[1]!, v[2]!]

function parseV3(value: Vec3Input, label: string): V3 {
	const raw = Array.isArray(value)
		? [value[0], value[1], value[2]]
		: [(value as { x?: unknown })?.x, (value as { y?: unknown })?.y, (value as { z?: unknown })?.z]
	if (
		!raw ||
		raw.length !== 3 ||
		(Array.isArray(value) && (value as readonly unknown[]).length !== 3) ||
		!raw.every((c) => typeof c === 'number' && Number.isFinite(c))
	)
		throw new Error(`cavity drainage: ${label} must have three finite numeric components`)
	return raw as V3
}

function assertFinite(name: string, value: number): void {
	if (typeof value !== 'number' || !Number.isFinite(value))
		throw new Error(`cavity drainage: ${name} must be a finite number, got ${String(value)}`)
}

function assertPositive(name: string, value: number): void {
	assertFinite(name, value)
	if (!(value > 0)) throw new Error(`cavity drainage: ${name} must be positive, got ${value}`)
}

function assertNonNegative(name: string, value: number): void {
	assertFinite(name, value)
	if (value < 0) throw new Error(`cavity drainage: ${name} must not be negative, got ${value}`)
}

export interface CavityForbiddenSurface {
	/** Stable identifier used in reports and diagnostics. Defaults to `forbidden-<n>`. */
	id?: string
	/** Source face indices (in the supplied mesh). */
	faces?: readonly number[]
	/** Outward plane normal in part coordinates. */
	normal?: Vec3Input
	/** Point on the plane in part coordinates. */
	point?: Vec3Input
	/** Plane matching tolerance in mm. Default `max(1e-4, diagonal × 1e-6)`. */
	toleranceMm?: number
}

export interface CavityDrainageOptions {
	/** Frame mapping the supplied mesh coordinates into build coordinates. Default identity. */
	buildFrame?: FrameOptions | LocalFrameBase
	/** Alias of `buildFrame`. */
	frame?: FrameOptions | LocalFrameBase
	/** Frame mapping part coordinates into the supplied mesh coordinates. Default identity. */
	partFrame?: FrameOptions | LocalFrameBase
	/** Drain opening diameter in mm. Default `2`. */
	drainDiameterMm?: number
	/** Vent opening diameter in mm. Default `2`. */
	ventDiameterMm?: number
	/** Alias setting both drain and vent diameters when their specific option is omitted. */
	openingDiameterMm?: number
	/** Opening cylinder segments. Default `24`. */
	segments?: number
	/** Minimum allowed wall thickness around an opening in mm. Default `0.8` (or `materialId` guidance). */
	minWallMm?: number
	/** Maximum allowed wall thickness around an opening in mm. Default unbounded. */
	maxWallMm?: number
	/** Optional material catalog id whose minimum wall guidance supplies the default `minWallMm`. */
	materialId?: string
	/** Source face indices no opening may cut through. */
	forbiddenFaces?: readonly number[]
	/** Planar or face-based forbidden surfaces no opening may cut through. */
	forbiddenSurfaces?: readonly CavityForbiddenSurface[]
	/** Diagnostic mode for automatic findings. Default `'auto'`. */
	diagnostics?: DiagnosticMode
}

export type CavityDrainageStatus = 'drained' | 'clear' | 'trapped'
export type CavityOpeningRole = 'drain' | 'vent'

export interface CavityOpening {
	id: string
	chamberId: string
	role: CavityOpeningRole
	diameterMm: number
	/** Wall thickness along the opening axis between the cavity and exterior in mm. */
	wallThicknessMm: number
	/** Minimum wall thickness sampled around the opening rim in mm. */
	remainingWallMm: number
	/** Entry face index in the supplied mesh (on the cavity boundary). */
	entryFace: number
	/** Exit face index in the supplied mesh (on the exterior surface). */
	exitFace: number
	/** Entry point in the part frame and build frame. */
	locationPartFrame: V3
	locationBuildFrame: V3
	/** Exit point in the part frame and build frame. */
	exitPartFrame: V3
	exitBuildFrame: V3
	/** Outward cutting direction from the cavity through the wall. */
	directionPartFrame: V3
	directionBuildFrame: V3
	verified: boolean
}

export interface CavityChamber {
	id: string
	index: number
	volumeMm3: number
	boundsPartFrame: { min: V3; max: V3 }
	boundsBuildFrame: { min: V3; max: V3 }
	centroidPartFrame: V3
	centroidBuildFrame: V3
	lowPointPartFrame: V3
	lowPointBuildFrame: V3
	highPointPartFrame: V3
	highPointBuildFrame: V3
	status: 'drained' | 'trapped'
	drain?: CavityOpening
	vent?: CavityOpening
	openings: CavityOpening[]
	rejectedSites: number
	rejectionReasons: string[]
	trappedReason?: string
	message: string
}

export interface CavityResidualPocket {
	chamberId?: string
	locationPartFrame: V3
	boundsPartFrame: { min: V3; max: V3 }
	volumeMm3: number
	reason: string
}

export interface CavityDrainageMeasurements {
	cavityCount: number
	drainedCavityCount: number
	trappedCavityCount: number
	openingCount: number
	minWallMm: number
	maxWallMm: number | null
	drainDiameterMm: number
	ventDiameterMm: number
	minimumWallThicknessMm: number
	maximumWallThicknessMm: number
	minimumRemainingWallMm: number
	residualPocketCount: number
}

export interface CavityDrainageReport {
	ok: boolean
	status: CavityDrainageStatus
	partFrame: {
		origin: V3
		xAxis: V3
		yAxis: V3
		zAxis: V3
		handedness: 1 | -1
	}
	buildFrame: {
		origin: V3
		xAxis: V3
		yAxis: V3
		zAxis: V3
		handedness: 1 | -1
	}
	measurements: CavityDrainageMeasurements
	cavities: CavityChamber[]
	chambers: CavityChamber[]
	openings: CavityOpening[]
	trappedChambers: CavityChamber[]
	trapped: CavityChamber[]
	residualPockets: CavityResidualPocket[]
	verification: {
		outputValid: boolean
		residualCavityCount: number
		connected: boolean
		message: string
	}
	sourceRetained: boolean
	message: string
}

export interface CavityDrainageResult {
	ok: boolean
	status: CavityDrainageStatus
	/** Drained mesh on success; the unchanged source mesh when trapped or already clear. */
	mesh: AMesh
	report: CavityDrainageReport
	message: string
}

interface FrameReport {
	origin: V3
	xAxis: V3
	yAxis: V3
	zAxis: V3
	handedness: 1 | -1
}

interface InputTri {
	index: number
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

interface BuildMeshData {
	vectorsInput: V3[]
	vectorsBuild: V3[]
	tris: InputTri[]
	componentOfFace: number[]
	componentVolumes: number[]
	outerComponents: Set<number>
	diagonal: number
}

interface Candidate {
	point: V3
	normal: V3
	sourceFace: number
	score: number
	sortKey: [number, number, number]
}

interface CandidateResult {
	ok: boolean
	reason?: string
	opening?: CavityOpening
	holeSpec?: HoleSpec
}

interface NormalizedForbidden {
	id: string
	faces: Set<number>
	normal?: V3
	point?: V3
	toleranceMm?: number
}

interface ResolvedOptions {
	buildFrame: LocalFrameBase
	partFrame: LocalFrameBase
	drainDiameterMm: number
	ventDiameterMm: number
	segments: number
	minWallMm: number
	maxWallMm: number
	forbiddenFaces: Set<number>
	forbiddenSurfaces: NormalizedForbidden[]
	diagnostics: DiagnosticMode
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
	value: FrameOptions | LocalFrameBase | undefined,
	fallback?: LocalFrameBase
): LocalFrameBase {
	if (value === undefined) return fallback ?? frameBase()
	return value instanceof LocalFrameBase ? value : frameBase(value)
}

function validateMesh(mesh: AMesh): void {
	if (
		!mesh ||
		typeof mesh !== 'object' ||
		!Array.isArray(mesh.faces) ||
		!Array.isArray(mesh.vectors)
	)
		throw new Error('cavity drainage: mesh must be a Mesh with faces and vectors')
	if (mesh.faces.length === 0 || mesh.vectors.length === 0)
		throw new Error('cavity drainage: mesh must contain at least one face and vertex')
	for (const face of mesh.faces) {
		if (
			!Array.isArray(face) ||
			face.length !== 3 ||
			!face.every((i) => Number.isInteger(i) && i >= 0 && i < mesh.vectors.length)
		)
			throw new Error('cavity drainage: mesh has an invalid face index')
	}
	for (const vertex of mesh.vectors) {
		if (!vertex || vertex.length !== 3 || ![0, 1, 2].every((i) => Number.isFinite(vertex[i])))
			throw new Error('cavity drainage: mesh vertices must be finite 3D points')
	}
	const stats = analyzeGeometry(mesh, { diagnostics: 'silent' })
	if (
		!stats.isWatertight ||
		!stats.isManifold ||
		!stats.isConsistentOrientation ||
		stats.degenerateFaces > 0 ||
		stats.invalidIndices > 0 ||
		stats.nonFiniteVertices > 0 ||
		!(stats.signedVolume > 0)
	)
		throw new Error(
			`cavity drainage: mesh must be a closed manifold solid with consistent orientation and positive volume (watertight=${stats.isWatertight}, manifold=${stats.isManifold}, consistentOrientation=${stats.isConsistentOrientation}, signedVolume=${stats.signedVolume})`
		)
}

function resolveOptions(options: CavityDrainageOptions): ResolvedOptions {
	if (!options || typeof options !== 'object')
		throw new Error('cavity drainage: options must be an object')
	const buildFrame = resolveFrame(options.buildFrame ?? options.frame)
	const partFrame = resolveFrame(options.partFrame)
	const openingDiameter = options.openingDiameterMm
	if (openingDiameter !== undefined) assertPositive('openingDiameterMm', openingDiameter)
	const drainDiameterMm = options.drainDiameterMm ?? openingDiameter ?? DEFAULT_DRAIN_DIAMETER_MM
	const ventDiameterMm = options.ventDiameterMm ?? openingDiameter ?? DEFAULT_VENT_DIAMETER_MM
	assertPositive('drainDiameterMm', drainDiameterMm)
	assertPositive('ventDiameterMm', ventDiameterMm)
	const segments = options.segments ?? DEFAULT_SEGMENTS
	assertFinite('segments', segments)
	if (!Number.isInteger(segments) || segments < 3)
		throw new Error(`cavity drainage: segments must be an integer >= 3, got ${segments}`)
	let defaultMinWall = currentPrintingSelection()?.validation.minWallMm ?? DEFAULT_MIN_WALL_MM
	if (options.materialId !== undefined) {
		const material = getMaterial(options.materialId)
		defaultMinWall = material.minWallMm
	}
	const minWallMm = options.minWallMm ?? defaultMinWall
	assertNonNegative('minWallMm', minWallMm)
	if (options.maxWallMm !== undefined) assertFinite('maxWallMm', options.maxWallMm)
	const maxWallMm = options.maxWallMm ?? Number.POSITIVE_INFINITY
	if (!(maxWallMm > 0))
		throw new Error(`cavity drainage: maxWallMm must be positive, got ${maxWallMm}`)
	if (maxWallMm < minWallMm)
		throw new Error(
			`cavity drainage: maxWallMm (${maxWallMm}) must not be less than minWallMm (${minWallMm})`
		)
	const forbiddenFaces = new Set<number>()
	if (options.forbiddenFaces !== undefined) {
		if (!Array.isArray(options.forbiddenFaces))
			throw new Error('cavity drainage: forbiddenFaces must be an array of face indices')
		for (const [index, face] of options.forbiddenFaces.entries()) {
			if (!Number.isInteger(face) || face < 0)
				throw new Error(
					`cavity drainage: forbiddenFaces[${index}] must be a non-negative integer, got ${String(face)}`
				)
			forbiddenFaces.add(face)
		}
	}
	const forbiddenSurfaces: NormalizedForbidden[] = []
	if (options.forbiddenSurfaces !== undefined) {
		if (!Array.isArray(options.forbiddenSurfaces))
			throw new Error('cavity drainage: forbiddenSurfaces must be an array')
		options.forbiddenSurfaces.forEach((surface, index) => {
			if (!surface || typeof surface !== 'object')
				throw new Error(`cavity drainage: forbiddenSurfaces[${index}] must be an object`)
			const id = surface.id ?? `forbidden-${index + 1}`
			const faces = new Set<number>()
			for (const [fi, face] of (surface.faces ?? []).entries()) {
				if (!Number.isInteger(face) || face < 0)
					throw new Error(
						`cavity drainage: forbidden surface "${id}" faces[${fi}] must be a non-negative integer, got ${String(face)}`
					)
				faces.add(face)
			}
			const hasPlane = surface.normal !== undefined || surface.point !== undefined
			if (hasPlane && (surface.normal === undefined || surface.point === undefined))
				throw new Error(
					`cavity drainage: forbidden surface "${id}" needs both normal and point when defining a plane`
				)
			const normal = hasPlane
				? norm(parseV3(surface.normal!, `forbidden surface "${id}" normal`))
				: undefined
			if (normal && !(len(normal) > 0))
				throw new Error(`cavity drainage: forbidden surface "${id}" normal must be non-zero`)
			const point = hasPlane
				? parseV3(surface.point!, `forbidden surface "${id}" point`)
				: undefined
			const toleranceMm = surface.toleranceMm
			if (toleranceMm !== undefined)
				assertNonNegative(`forbidden surface "${id}" toleranceMm`, toleranceMm)
			if (faces.size === 0 && !normal)
				throw new Error(
					`cavity drainage: forbidden surface "${id}" must name faces or a planar normal/point`
				)
			forbiddenSurfaces.push({ id, faces, normal, point, toleranceMm })
		})
	}
	return {
		buildFrame,
		partFrame,
		drainDiameterMm,
		ventDiameterMm,
		segments,
		minWallMm,
		maxWallMm,
		forbiddenFaces,
		forbiddenSurfaces,
		diagnostics: normalizeDiagnosticMode(options.diagnostics),
	}
}

function componentLabels(mesh: AMesh): number[] {
	const edgeFaces = new Map<string, number[]>()
	mesh.faces.forEach((face, fi) => {
		for (let e = 0; e < 3; e++) {
			const a = face[e]!
			const b = face[(e + 1) % 3]!
			const key = a < b ? `${a}|${b}` : `${b}|${a}`
			const arr = edgeFaces.get(key) ?? []
			arr.push(fi)
			edgeFaces.set(key, arr)
		}
	})
	const labels = new Array<number>(mesh.faces.length).fill(-1)
	let next = 0
	for (let seed = 0; seed < mesh.faces.length; seed++) {
		if (labels[seed] !== -1) continue
		const label = next++
		labels[seed] = label
		const stack = [seed]
		while (stack.length > 0) {
			const fi = stack.pop()!
			const face = mesh.faces[fi]!
			for (let e = 0; e < 3; e++) {
				const a = face[e]!
				const b = face[(e + 1) % 3]!
				const key = a < b ? `${a}|${b}` : `${b}|${a}`
				for (const nb of edgeFaces.get(key) ?? []) {
					if (labels[nb] === -1) {
						labels[nb] = label
						stack.push(nb)
					}
				}
			}
		}
	}
	return labels
}

function signedVolumeOfFaceSet(
	mesh: AMesh,
	faceIndices: readonly number[],
	vectors: readonly V3[]
): number {
	if (faceIndices.length === 0) return 0
	const ref = vectors[mesh.faces[faceIndices[0]!]![0]!]!
	let volume = 0
	for (const fi of faceIndices) {
		const face = mesh.faces[fi]!
		const a = sub(vectors[face[0]!]!, ref)
		const b = sub(vectors[face[1]!]!, ref)
		const c = sub(vectors[face[2]!]!, ref)
		volume += dot(a, cross(b, c)) / 6
	}
	return volume
}

function buildMeshData(mesh: AMesh, options: ResolvedOptions): BuildMeshData {
	const vectorsInput = mesh.vectors.map(toV3)
	const vectorsBuild = vectorsInput.map((v) => toV3(options.buildFrame.point(v)))
	const flip = options.buildFrame.handedness < 0
	const tris: InputTri[] = []
	for (let fi = 0; fi < mesh.faces.length; fi++) {
		const face = mesh.faces[fi]!
		const ids = flip ? [face[0], face[2], face[1]] : [face[0], face[1], face[2]]
		const p0 = vectorsBuild[ids[0]!]!
		const p1 = vectorsBuild[ids[1]!]!
		const p2 = vectorsBuild[ids[2]!]!
		const c = cross(sub(p1, p0), sub(p2, p0))
		const doubleArea = len(c)
		if (!(doubleArea > 0)) continue
		const normal = scale(c, 1 / doubleArea)
		const centroid: V3 = [
			(p0[0] + p1[0] + p2[0]) / 3,
			(p0[1] + p1[1] + p2[1]) / 3,
			(p0[2] + p1[2] + p2[2]) / 3,
		]
		tris.push({
			index: tris.length,
			sourceFace: fi,
			p0,
			p1,
			p2,
			centroid,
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
	const componentOfFace = componentLabels(mesh)
	const faceGroups = new Map<number, number[]>()
	componentOfFace.forEach((label, fi) => {
		const list = faceGroups.get(label) ?? []
		list.push(fi)
		faceGroups.set(label, list)
	})
	const componentVolumes: number[] = []
	const outerComponents = new Set<number>()
	for (const [label, faces] of faceGroups) {
		const volume = signedVolumeOfFaceSet(mesh, faces, vectorsInput)
		componentVolumes[label] = volume
		if (volume > 0) outerComponents.add(label)
	}
	const min: V3 = [
		Math.min(...vectorsBuild.map((v) => v[0])),
		Math.min(...vectorsBuild.map((v) => v[1])),
		Math.min(...vectorsBuild.map((v) => v[2])),
	]
	const max: V3 = [
		Math.max(...vectorsBuild.map((v) => v[0])),
		Math.max(...vectorsBuild.map((v) => v[1])),
		Math.max(...vectorsBuild.map((v) => v[2])),
	]
	const diagonal = len(sub(max, min))
	return {
		vectorsInput,
		vectorsBuild,
		tris,
		componentOfFace,
		componentVolumes,
		outerComponents,
		diagonal,
	}
}

interface ChamberGeometry {
	id: string
	index: number
	component: number
	faces: Set<number>
	triangles: InputTri[]
	volumeMm3: number
	boundsBuild: { min: V3; max: V3 }
	boundsPart: { min: V3; max: V3 }
	centroidBuild: V3
	centroidPart: V3
	lowPointBuild: V3
	lowPointPart: V3
	highPointBuild: V3
	highPointPart: V3
}

function boundsOfPoints(points: readonly V3[]): { min: V3; max: V3 } {
	const min: V3 = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY]
	const max: V3 = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY]
	for (const p of points) {
		for (let a = 0; a < 3; a++) {
			if (p[a]! < min[a]!) min[a] = p[a]!
			if (p[a]! > max[a]!) max[a] = p[a]!
		}
	}
	return { min, max }
}

function detectChambers(
	mesh: AMesh,
	data: BuildMeshData,
	options: ResolvedOptions
): ChamberGeometry[] {
	const byComponent = new Map<number, InputTri[]>()
	for (const tri of data.tris) {
		const comp = data.componentOfFace[tri.sourceFace]!
		if (data.componentVolumes[comp]! < 0) {
			const list = byComponent.get(comp) ?? []
			list.push(tri)
			byComponent.set(comp, list)
		}
	}
	const chambers: ChamberGeometry[] = []
	const components = [...byComponent.keys()].sort((a, b) => a - b)
	const invPart = options.partFrame.inverse()
	for (let index = 0; index < components.length; index++) {
		const component = components[index]!
		const triangles = byComponent.get(component)!
		const faces = new Set(triangles.map((t) => t.sourceFace))
		const buildPoints: V3[] = []
		const inputPoints: V3[] = []
		for (const tri of triangles) {
			const face = mesh.faces[tri.sourceFace]!
			for (const vertexIndex of face) {
				buildPoints.push(data.vectorsBuild[vertexIndex]!)
				inputPoints.push(data.vectorsInput[vertexIndex]!)
			}
		}
		const boundsBuild = boundsOfPoints(buildPoints)
		const boundsPart = boundsOfPoints(inputPoints.map((p) => toV3(invPart.point(p))))
		const centroidBuild: V3 = [
			(boundsBuild.min[0] + boundsBuild.max[0]) / 2,
			(boundsBuild.min[1] + boundsBuild.max[1]) / 2,
			(boundsBuild.min[2] + boundsBuild.max[2]) / 2,
		]
		const centroidPart: V3 = [
			(boundsPart.min[0] + boundsPart.max[0]) / 2,
			(boundsPart.min[1] + boundsPart.max[1]) / 2,
			(boundsPart.min[2] + boundsPart.max[2]) / 2,
		]
		const lowPointBuild = buildPoints.reduce((best, p) => (p[2] < best[2] ? p : best))
		const highPointBuild = buildPoints.reduce((best, p) => (p[2] > best[2] ? p : best))
		const lowPointInput = inputPoints[buildPoints.indexOf(lowPointBuild)] ??
			inputPoints[0] ?? [0, 0, 0]
		const highPointInput = inputPoints[buildPoints.indexOf(highPointBuild)] ??
			inputPoints[0] ?? [0, 0, 0]
		chambers.push({
			id: `chamber-${index + 1}`,
			index,
			component,
			faces,
			triangles,
			volumeMm3: Math.abs(data.componentVolumes[component]!),
			boundsBuild,
			boundsPart,
			centroidBuild,
			centroidPart,
			lowPointBuild,
			lowPointPart: toV3(invPart.point(lowPointInput)),
			highPointBuild,
			highPointPart: toV3(invPart.point(highPointInput)),
		})
	}
	return chambers
}

function forbiddenFaceSet(mesh: AMesh, data: BuildMeshData, options: ResolvedOptions): Set<number> {
	const forbidden = new Set(options.forbiddenFaces)
	for (const face of forbidden) {
		if (face >= mesh.faces.length)
			throw new Error(
				`cavity drainage: forbidden face index ${face} is out of range (${mesh.faces.length} faces)`
			)
	}
	if (options.forbiddenSurfaces.length === 0) return forbidden
	const diagonal = data.diagonal
	for (const surface of options.forbiddenSurfaces) {
		for (const face of surface.faces) {
			if (face >= mesh.faces.length)
				throw new Error(
					`cavity drainage: forbidden surface "${surface.id}" face index ${face} is out of range (${mesh.faces.length} faces)`
				)
			forbidden.add(face)
		}
		if (!surface.normal || !surface.point) continue
		// Forbidden planes are given in part coordinates; convert to mesh/input
		// coordinates through the forward part frame.
		const inputNormal = norm(toV3(options.partFrame.direction(surface.normal)))
		const inputPoint = toV3(options.partFrame.point(surface.point))
		const tol = surface.toleranceMm ?? Math.max(1e-4, diagonal * 1e-6)
		for (const tri of data.tris) {
			const face = mesh.faces[tri.sourceFace]!
			const p0 = data.vectorsInput[face[0]!]!
			const p1 = data.vectorsInput[face[1]!]!
			const p2 = data.vectorsInput[face[2]!]!
			const c = cross(sub(p1, p0), sub(p2, p0))
			const doubleArea = len(c)
			if (!(doubleArea > 0)) continue
			const n = scale(c, 1 / doubleArea)
			if (Math.abs(dot(n, inputNormal)) < 1 - NORMAL_DOT_EPS) continue
			const centroid: V3 = [
				(p0[0] + p1[0] + p2[0]) / 3,
				(p0[1] + p1[1] + p2[1]) / 3,
				(p0[2] + p1[2] + p2[2]) / 3,
			]
			if (Math.abs(dot(inputNormal, sub(centroid, inputPoint))) <= tol)
				forbidden.add(tri.sourceFace)
		}
	}
	return forbidden
}

function rayTriangleT(o: V3, d: V3, a: V3, b: V3, c: V3): number | null {
	const e1 = sub(b, a)
	const e2 = sub(c, a)
	const p = cross(d, e2)
	const det = dot(e1, p)
	if (!(Math.abs(det) > 1e-300) || !Number.isFinite(det)) return null
	const inv = 1 / det
	const tv = sub(o, a)
	const u = dot(tv, p) * inv
	if (u < -1e-9 || u > 1 + 1e-9) return null
	const q = cross(tv, e1)
	const v = dot(d, q) * inv
	if (v < -1e-9 || u + v > 1 + 1e-9) return null
	const t = dot(e2, q) * inv
	return Number.isFinite(t) ? t : null
}

function castRay(
	data: BuildMeshData,
	origin: V3,
	direction: V3,
	minT: number
): { t: number; tri: InputTri; point: V3 } | null {
	let best: { t: number; tri: InputTri } | null = null
	for (const tri of data.tris) {
		const t = rayTriangleT(origin, direction, tri.p0, tri.p1, tri.p2)
		if (t === null || t <= minT) continue
		if (!best || t < best.t) best = { t, tri }
	}
	if (!best) return null
	return { t: best.t, tri: best.tri, point: add(origin, scale(direction, best.t)) }
}

function pointInTriangle(p: V3, a: V3, b: V3, c: V3, normal: V3, tolerance: number): boolean {
	const v0 = sub(b, a)
	const v1 = sub(c, a)
	const v2 = sub(p, a)
	const dot00 = dot(v0, v0)
	const dot01 = dot(v0, v1)
	const dot02 = dot(v0, v2)
	const dot11 = dot(v1, v1)
	const dot12 = dot(v1, v2)
	const denom = dot00 * dot11 - dot01 * dot01
	if (!(Math.abs(denom) > 1e-300)) return false
	const inv = 1 / denom
	const u = (dot11 * dot02 - dot01 * dot12) * inv
	const v = (dot00 * dot12 - dot01 * dot02) * inv
	const w = 1 - u - v
	const planeDist = Math.abs(dot(normal, v2))
	const scaleTol = tolerance / Math.max(1, Math.sqrt(Math.max(dot00, dot11)))
	return planeDist <= tolerance && u >= -scaleTol && v >= -scaleTol && w >= -scaleTol
}

function planeDistance(tri: InputTri, normal: V3, point: V3): number {
	const offset = dot(normal, point)
	return Math.abs(dot(normal, tri.centroid) - offset)
}

function coplanarPatch(
	data: BuildMeshData,
	component: number,
	normal: V3,
	point: V3,
	tolerance: number
): InputTri[] {
	const patch: InputTri[] = []
	for (const tri of data.tris) {
		if (data.componentOfFace[tri.sourceFace] !== component) continue
		if (dot(tri.normal, normal) < 1 - NORMAL_DOT_EPS) continue
		if (planeDistance(tri, normal, point) <= tolerance) patch.push(tri)
	}
	return patch
}

function pointInPatch(
	point: V3,
	patch: readonly InputTri[],
	normal: V3,
	tolerance: number
): boolean {
	for (const tri of patch) {
		if (pointInTriangle(point, tri.p0, tri.p1, tri.p2, normal, tolerance)) return true
	}
	return false
}

function candidatePointsForTri(tri: InputTri): V3[] {
	const barycentric: Array<[number, number, number]> = [
		[1 / 3, 1 / 3, 1 / 3],
		[0.6, 0.2, 0.2],
		[0.2, 0.6, 0.2],
		[0.2, 0.2, 0.6],
	]
	return barycentric.map(([a, b, c]) => {
		return [
			tri.p0[0] * a + tri.p1[0] * b + tri.p2[0] * c,
			tri.p0[1] * a + tri.p1[1] * b + tri.p2[1] * c,
			tri.p0[2] * a + tri.p1[2] * b + tri.p2[2] * c,
		] as V3
	})
}

function gatherCandidates(
	chamber: ChamberGeometry,
	role: CavityOpeningRole
): { candidates: Candidate[]; eligibleTriangles: number } {
	const drain = role === 'drain'
	const candidates: Candidate[] = []
	let eligibleTriangles = 0
	for (const tri of chamber.triangles) {
		const facing = drain ? tri.normal[2] > 0.1 : tri.normal[2] < -0.1
		if (!facing) continue
		eligibleTriangles++
		for (const point of candidatePointsForTri(tri)) {
			candidates.push({
				point,
				normal: tri.normal,
				sourceFace: tri.sourceFace,
				score: drain ? point[2] : -point[2],
				sortKey: [point[2], point[0], point[1]],
			})
		}
	}
	candidates.sort((a, b) => {
		const za = drain ? a.point[2] : -a.point[2]
		const zb = drain ? b.point[2] : -b.point[2]
		if (Math.abs(za - zb) > 1e-9) return za - zb
		if (Math.abs(a.point[0] - b.point[0]) > 1e-9) return a.point[0] - b.point[0]
		if (Math.abs(a.point[1] - b.point[1]) > 1e-9) return a.point[1] - b.point[1]
		return a.sourceFace - b.sourceFace
	})
	return { candidates, eligibleTriangles }
}

function rejectedReason(role: CavityOpeningRole, reason: string): string {
	return `${role}:${reason}`
}

function evaluateCandidate(
	data: BuildMeshData,
	chamber: ChamberGeometry,
	role: CavityOpeningRole,
	candidate: Candidate,
	forbiddenFaces: Set<number>,
	options: ResolvedOptions
): CandidateResult {
	const drain = role === 'drain'
	const directionBuild: V3 = drain ? [0, 0, -1] : [0, 0, 1]
	const diameterMm = drain ? options.drainDiameterMm : options.ventDiameterMm
	const radius = diameterMm / 2
	const tolerance = Math.max(1e-6, data.diagonal * 1e-6)
	const eps = Math.max(1e-7, data.diagonal * 1e-7)
	const start = add(candidate.point, scale(directionBuild, eps))
	if (forbiddenFaces.has(candidate.sourceFace))
		return { ok: false, reason: rejectedReason(role, 'forbidden-surface') }
	const hit = castRay(data, start, directionBuild, eps * 0.5)
	if (!hit) return { ok: false, reason: rejectedReason(role, 'no-exit') }
	const exitComponent = data.componentOfFace[hit.tri.sourceFace]!
	if (!data.outerComponents.has(exitComponent))
		return { ok: false, reason: rejectedReason(role, 'hits-cavity') }
	if (forbiddenFaces.has(hit.tri.sourceFace))
		return { ok: false, reason: rejectedReason(role, 'forbidden-surface') }
	// The ray must leave the solid through an outward-facing exterior face.
	if (!(dot(hit.tri.normal, directionBuild) > 0.1))
		return { ok: false, reason: rejectedReason(role, 'exit-orientation') }
	const wallThickness = eps + hit.t
	if (!(wallThickness >= options.minWallMm - tolerance))
		return { ok: false, reason: rejectedReason(role, 'wall-limit') }
	if (wallThickness > options.maxWallMm + tolerance)
		return { ok: false, reason: rejectedReason(role, 'wall-limit') }

	const normal = norm(candidate.normal)
	const patchTol = Math.max(tolerance, data.diagonal * 1e-5)
	const entryPatch = coplanarPatch(data, chamber.component, normal, candidate.point, patchTol)
	if (entryPatch.length === 0) return { ok: false, reason: rejectedReason(role, 'entry-face') }
	const helper: V3 = Math.abs(normal[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]
	const u = norm(cross(normal, helper))
	const v = cross(normal, u)
	const exitNormal = hit.tri.normal
	const exitPatch = coplanarPatch(data, exitComponent, exitNormal, hit.point, patchTol)
	if (exitPatch.length === 0) return { ok: false, reason: rejectedReason(role, 'exit-face') }

	let remainingWall = wallThickness
	const ringSamples = 8
	for (let i = 0; i < ringSamples; i++) {
		const angle = (2 * Math.PI * i) / ringSamples
		const q = add(
			candidate.point,
			add(scale(u, Math.cos(angle) * radius), scale(v, Math.sin(angle) * radius))
		)
		if (!pointInPatch(q, entryPatch, normal, tolerance * 4))
			return { ok: false, reason: rejectedReason(role, 'remaining-material') }
		const qHit = castRay(data, add(q, scale(directionBuild, eps)), directionBuild, eps * 0.5)
		if (!qHit) return { ok: false, reason: rejectedReason(role, 'remaining-material') }
		const qExitComp = data.componentOfFace[qHit.tri.sourceFace]!
		if (!data.outerComponents.has(qExitComp))
			return { ok: false, reason: rejectedReason(role, 'remaining-material') }
		if (forbiddenFaces.has(qHit.tri.sourceFace))
			return { ok: false, reason: rejectedReason(role, 'forbidden-surface') }
		if (!(dot(qHit.tri.normal, directionBuild) > 0.1))
			return { ok: false, reason: rejectedReason(role, 'remaining-material') }
		if (!pointInPatch(qHit.point, exitPatch, exitNormal, tolerance * 4))
			return { ok: false, reason: rejectedReason(role, 'remaining-material') }
		const qWall = eps + qHit.t
		if (!(qWall >= options.minWallMm - tolerance) || qWall > options.maxWallMm + tolerance)
			return { ok: false, reason: rejectedReason(role, 'wall-limit') }
		if (qWall < remainingWall) remainingWall = qWall
	}

	const invBuild = options.buildFrame.inverse()
	const entryInput = toV3(invBuild.point(candidate.point))
	const exitInput = toV3(invBuild.point(hit.point))
	const directionInput = norm(toV3(invBuild.direction(directionBuild)))
	const invPart = options.partFrame.inverse()
	const locationPartFrame = toV3(invPart.point(entryInput))
	const exitPartFrame = toV3(invPart.point(exitInput))
	const directionPartFrame = norm(toV3(invPart.direction(directionInput)))
	const opening: CavityOpening = {
		id: `${chamber.id}-${role}`,
		chamberId: chamber.id,
		role,
		diameterMm,
		wallThicknessMm: wallThickness,
		remainingWallMm: remainingWall,
		entryFace: candidate.sourceFace,
		exitFace: hit.tri.sourceFace,
		locationPartFrame,
		locationBuildFrame: candidate.point,
		exitPartFrame,
		exitBuildFrame: hit.point,
		directionPartFrame,
		directionBuildFrame: directionBuild,
		verified: false,
	}
	const holeSpec: HoleSpec = {
		origin: entryInput,
		z: directionInput,
		diameter: diameterMm,
		through: true,
		segments: options.segments,
	}
	return { ok: true, opening, holeSpec }
}

function findOpening(
	data: BuildMeshData,
	chamber: ChamberGeometry,
	role: CavityOpeningRole,
	forbiddenFaces: Set<number>,
	options: ResolvedOptions
): {
	opening?: CavityOpening
	holeSpec?: HoleSpec
	rejectedSites: number
	rejectionReasons: string[]
} {
	const { candidates } = gatherCandidates(chamber, role)
	const reasons = new Set<string>()
	let rejectedSites = 0
	for (const candidate of candidates) {
		const result = evaluateCandidate(data, chamber, role, candidate, forbiddenFaces, options)
		if (result.ok && result.opening && result.holeSpec) {
			return {
				opening: result.opening,
				holeSpec: result.holeSpec,
				rejectedSites,
				rejectionReasons: [...reasons],
			}
		}
		rejectedSites++
		if (result.reason) reasons.add(result.reason)
	}
	if (reasons.size === 0) reasons.add(rejectedReason(role, 'no-candidate-site'))
	return { rejectedSites, rejectionReasons: [...reasons] }
}

function emptyReport(options: ResolvedOptions, status: CavityDrainageStatus): CavityDrainageReport {
	return {
		ok: status !== 'trapped',
		status,
		partFrame: frameReport(options.partFrame),
		buildFrame: frameReport(options.buildFrame),
		measurements: {
			cavityCount: 0,
			drainedCavityCount: 0,
			trappedCavityCount: 0,
			openingCount: 0,
			minWallMm: options.minWallMm,
			maxWallMm: Number.isFinite(options.maxWallMm) ? options.maxWallMm : null,
			drainDiameterMm: options.drainDiameterMm,
			ventDiameterMm: options.ventDiameterMm,
			minimumWallThicknessMm: 0,
			maximumWallThicknessMm: 0,
			minimumRemainingWallMm: 0,
			residualPocketCount: 0,
		},
		cavities: [],
		chambers: [],
		openings: [],
		trappedChambers: [],
		trapped: [],
		residualPockets: [],
		verification: {
			outputValid: true,
			residualCavityCount: 0,
			connected: true,
			message: 'no enclosed cavities detected',
		},
		sourceRetained: true,
		message: 'cavity drainage: no enclosed cavities detected; source retained',
	}
}

function buildMeasurements(
	chambers: readonly CavityChamber[],
	openings: readonly CavityOpening[],
	options: ResolvedOptions,
	residualPockets: readonly CavityResidualPocket[]
): CavityDrainageMeasurements {
	const drained = chambers.filter((c) => c.status === 'drained').length
	const trapped = chambers.length - drained
	const walls = openings.map((o) => o.wallThicknessMm)
	const remaining = openings.map((o) => o.remainingWallMm)
	return {
		cavityCount: chambers.length,
		drainedCavityCount: drained,
		trappedCavityCount: trapped,
		openingCount: openings.length,
		minWallMm: options.minWallMm,
		maxWallMm: Number.isFinite(options.maxWallMm) ? options.maxWallMm : null,
		drainDiameterMm: options.drainDiameterMm,
		ventDiameterMm: options.ventDiameterMm,
		minimumWallThicknessMm: walls.length > 0 ? Math.min(...walls) : 0,
		maximumWallThicknessMm: walls.length > 0 ? Math.max(...walls) : 0,
		minimumRemainingWallMm: remaining.length > 0 ? Math.min(...remaining) : 0,
		residualPocketCount: residualPockets.length,
	}
}

function trappedResult(
	mesh: AMesh,
	options: ResolvedOptions,
	chambers: CavityChamber[],
	verificationMessage: string
): CavityDrainageResult {
	const causeIds = chambers
		.filter((chamber) => chamber.status === 'trapped')
		.map((chamber) => chamber.id)
	const causeLabel = causeIds.length > 0 ? `${causeIds.join(', ')} trapped` : 'source retained'
	const trappedChambers: CavityChamber[] = chambers.map((chamber) => {
		if (chamber.status === 'trapped') {
			return {
				...chamber,
				drain: undefined,
				vent: undefined,
				openings: [],
			}
		}
		return {
			...chamber,
			status: 'trapped' as const,
			trappedReason: `source-retained: ${causeLabel}`,
			rejectionReasons: [...chamber.rejectionReasons, `source-retained: ${causeLabel}`],
			drain: undefined,
			vent: undefined,
			openings: [],
			message: `${chamber.id}: not cut because ${causeLabel}; source retained`,
		}
	})
	const residualPockets: CavityResidualPocket[] = trappedChambers.map((chamber) => ({
		chamberId: chamber.id,
		locationPartFrame: chamber.centroidPartFrame,
		boundsPartFrame: chamber.boundsPartFrame,
		volumeMm3: chamber.volumeMm3,
		reason: chamber.trappedReason ?? 'trapped',
	}))
	const message = `cavity drainage: ${trappedChambers.length} trapped chamber(s) (${trappedChambers
		.map((c) => `${c.id}: ${c.trappedReason ?? 'unresolved'}`)
		.join('; ')}); source retained`
	for (const chamber of trappedChambers) {
		recordAutomaticDiagnostic(options.diagnostics, {
			severity: 'warning',
			code: 'cavity-trapped',
			source: 'cavity-drainage',
			message: `${chamber.id} trapped (${chamber.trappedReason ?? 'unresolved'}) at [${chamber.centroidPartFrame.map((v) => v.toFixed(2)).join(', ')}]; source retained: ${chamber.message}`,
			details: {
				chamberId: chamber.id,
				reason: chamber.trappedReason,
				rejectionReasons: [...chamber.rejectionReasons],
				rejectedSites: chamber.rejectedSites,
				locationPartFrame: [...chamber.centroidPartFrame],
				boundsPartFrame: {
					min: [...chamber.boundsPartFrame.min],
					max: [...chamber.boundsPartFrame.max],
				},
				volumeMm3: chamber.volumeMm3,
				sourceRetained: true,
			},
		})
	}
	const report: CavityDrainageReport = {
		ok: false,
		status: 'trapped',
		partFrame: frameReport(options.partFrame),
		buildFrame: frameReport(options.buildFrame),
		measurements: buildMeasurements(trappedChambers, [], options, residualPockets),
		cavities: trappedChambers,
		chambers: trappedChambers,
		openings: [],
		trappedChambers,
		trapped: trappedChambers,
		residualPockets,
		verification: {
			outputValid: false,
			residualCavityCount: residualPockets.length,
			connected: false,
			message: verificationMessage,
		},
		sourceRetained: true,
		message,
	}
	return { ok: false, status: 'trapped', mesh, report, message }
}

function verifyOutput(
	mesh: AMesh,
	sourceStats: ReturnType<typeof analyzeGeometry>,
	buildFrame: LocalFrameBase,
	partFrame: LocalFrameBase
): {
	ok: boolean
	reason?: string
	residual: CavityResidualPocket[]
	message: string
} {
	const stats = analyzeGeometry(mesh, { diagnostics: 'silent' })
	if (
		!stats.isWatertight ||
		!stats.isManifold ||
		!stats.isConsistentOrientation ||
		stats.degenerateFaces > 0 ||
		stats.invalidIndices > 0 ||
		stats.nonFiniteVertices > 0 ||
		!(stats.signedVolume > 0) ||
		!(stats.volume < sourceStats.volume)
	) {
		return {
			ok: false,
			reason: 'cut-validation',
			residual: [],
			message: `drained mesh failed validation (watertight=${stats.isWatertight}, manifold=${stats.isManifold}, consistentOrientation=${stats.isConsistentOrientation}, volume ${stats.volume} from ${sourceStats.volume})`,
		}
	}
	const options: ResolvedOptions = {
		buildFrame,
		partFrame,
		drainDiameterMm: 1,
		ventDiameterMm: 1,
		segments: 8,
		minWallMm: 0,
		maxWallMm: Number.POSITIVE_INFINITY,
		forbiddenFaces: new Set(),
		forbiddenSurfaces: [],
		diagnostics: 'silent',
	}
	const data = buildMeshData(mesh, options)
	const residualChambers = detectChambers(mesh, data, options)
	const residual: CavityResidualPocket[] = residualChambers.map((chamber) => ({
		locationPartFrame: chamber.centroidPart,
		boundsPartFrame: chamber.boundsPart,
		volumeMm3: chamber.volumeMm3,
		reason: 'residual-pocket',
	}))
	if (residual.length > 0) {
		return {
			ok: false,
			reason: 'residual-pocket',
			residual,
			message: `${residual.length} residual enclosed pocket(s) remain after cutting`,
		}
	}
	return {
		ok: true,
		residual: [],
		message: 'all chambers connect to the exterior; no residual pockets',
	}
}

function finishSuccess(
	sourceMesh: AMesh,
	options: ResolvedOptions,
	chambers: CavityChamber[],
	openings: CavityOpening[],
	drainedMesh: AMesh,
	sourceStats: ReturnType<typeof analyzeGeometry>,
	buildFrame: LocalFrameBase
): CavityDrainageResult {
	const verification = verifyOutput(drainedMesh, sourceStats, buildFrame, options.partFrame)
	if (!verification.ok) {
		const reason = verification.reason ?? 'cut-validation'
		const trapped = chambers.map((chamber) => ({
			...chamber,
			status: 'trapped' as const,
			trappedReason: reason,
			message: `${chamber.id} could not be verified after cutting (${reason}): ${verification.message}`,
		}))
		return trappedResult(sourceMesh, options, trapped, verification.message)
	}
	for (const opening of openings) opening.verified = true
	const verifiedChambers = chambers.map((chamber) => ({
		...chamber,
		status: 'drained' as const,
		openings: chamber.openings.map((opening) => ({ ...opening, verified: true })),
		drain: chamber.drain ? { ...chamber.drain, verified: true } : undefined,
		vent: chamber.vent ? { ...chamber.vent, verified: true } : undefined,
	}))
	const verifiedOpenings = verifiedChambers.flatMap((chamber) => chamber.openings)
	const message = `cavity drainage: drained ${verifiedChambers.length} chamber(s) with ${verifiedOpenings.length} verified opening(s); ${verification.message}`
	const report: CavityDrainageReport = {
		ok: true,
		status: 'drained',
		partFrame: frameReport(options.partFrame),
		buildFrame: frameReport(options.buildFrame),
		measurements: buildMeasurements(verifiedChambers, verifiedOpenings, options, []),
		cavities: verifiedChambers,
		chambers: verifiedChambers,
		openings: verifiedOpenings,
		trappedChambers: [],
		trapped: [],
		residualPockets: [],
		verification: {
			outputValid: true,
			residualCavityCount: 0,
			connected: true,
			message: verification.message,
		},
		sourceRetained: false,
		message,
	}
	return { ok: true, status: 'drained', mesh: drainedMesh, report, message }
}

/**
 * Detect enclosed cavities, place verified low drain and high vent openings in
 * the configured build orientation, cut them with the hole API, and recheck
 * shell connectivity. Retains the source mesh and reports trapped chambers
 * when no candidate site satisfies the wall and forbidden-surface limits.
 */
export function drainCavities(
	mesh: AMesh,
	options?: CavityDrainageOptions
): CavityDrainageResult | Promise<CavityDrainageResult>
export function drainCavities(
	options: CavityDrainageOptions & { mesh: AMesh }
): CavityDrainageResult | Promise<CavityDrainageResult>
export function drainCavities(
	meshOrOptions: AMesh | (CavityDrainageOptions & { mesh: AMesh }),
	maybeOptions: CavityDrainageOptions = {}
): CavityDrainageResult | Promise<CavityDrainageResult> {
	const candidate = meshOrOptions as (CavityDrainageOptions & { mesh?: AMesh }) | null | undefined
	let mesh: AMesh
	let options: CavityDrainageOptions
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
		options = maybeOptions ?? {}
	}
	if (options && typeof options === 'object' && 'mesh' in options) {
		const { mesh: _ignore, ...rest } = options
		options = rest
	}
	validateMesh(mesh)
	const resolved = resolveOptions(options)
	const sourceStats = analyzeGeometry(mesh, { diagnostics: 'silent' })
	const data = buildMeshData(mesh, resolved)
	const forbidden = forbiddenFaceSet(mesh, data, resolved)
	const chamberGeometry = detectChambers(mesh, data, resolved)
	if (chamberGeometry.length === 0) {
		const report = emptyReport(resolved, 'clear')
		return { ok: true, status: 'clear', mesh, report, message: report.message }
	}

	const chambers: CavityChamber[] = []
	const openings: CavityOpening[] = []
	const holeSpecs: HoleSpec[] = []
	let anyTrapped = false
	for (const geometry of chamberGeometry) {
		const drain = findOpening(data, geometry, 'drain', forbidden, resolved)
		const vent = findOpening(data, geometry, 'vent', forbidden, resolved)
		const chamberOpenings = [drain.opening, vent.opening].filter(
			(entry): entry is CavityOpening => entry !== undefined
		)
		const rejectedSites = drain.rejectedSites + vent.rejectedSites
		const rejectionReasons = [...new Set([...drain.rejectionReasons, ...vent.rejectionReasons])]
		const missing: string[] = []
		if (!drain.opening) missing.push('drain')
		if (!vent.opening) missing.push('vent')
		const status: CavityChamber['status'] = missing.length === 0 ? 'drained' : 'trapped'
		const trappedReason = missing.length === 0 ? undefined : rejectionReasons.join(', ')
		const message =
			status === 'drained'
				? `${geometry.id}: drain and vent verified (wall ${drain.opening!.wallThicknessMm.toFixed(3)} mm / ${vent.opening!.wallThicknessMm.toFixed(3)} mm, remaining ${Math.min(drain.opening!.remainingWallMm, vent.opening!.remainingWallMm).toFixed(3)} mm)`
				: `${geometry.id}: ${missing.join(' and ')} unavailable (${trappedReason ?? 'unresolved'}), ${rejectedSites} candidate site(s) rejected`
		const chamber: CavityChamber = {
			id: geometry.id,
			index: geometry.index,
			volumeMm3: geometry.volumeMm3,
			boundsPartFrame: geometry.boundsPart,
			boundsBuildFrame: geometry.boundsBuild,
			centroidPartFrame: geometry.centroidPart,
			centroidBuildFrame: geometry.centroidBuild,
			lowPointPartFrame: geometry.lowPointPart,
			lowPointBuildFrame: geometry.lowPointBuild,
			highPointPartFrame: geometry.highPointPart,
			highPointBuildFrame: geometry.highPointBuild,
			status,
			drain: drain.opening,
			vent: vent.opening,
			openings: chamberOpenings,
			rejectedSites,
			rejectionReasons,
			...(trappedReason !== undefined ? { trappedReason } : {}),
			message,
		}
		chambers.push(chamber)
		openings.push(...chamberOpenings)
		if (drain.holeSpec) holeSpecs.push(drain.holeSpec)
		if (vent.holeSpec) holeSpecs.push(vent.holeSpec)
		if (status === 'trapped') anyTrapped = true
	}

	if (anyTrapped) {
		return trappedResult(mesh, resolved, chambers, 'no geometry cut; source retained')
	}

	const fail = (error: unknown): CavityDrainageResult => {
		const reason = `cut-failed: ${error instanceof Error ? error.message : String(error)}`
		const trapped = chambers.map((chamber) => ({
			...chamber,
			status: 'trapped' as const,
			trappedReason: reason,
			message: `${chamber.id}: ${reason}`,
		}))
		return trappedResult(mesh, resolved, trapped, `opening cut failed: ${reason}`)
	}
	const finish = (holed: AMesh): CavityDrainageResult => {
		try {
			return finishSuccess(
				mesh,
				resolved,
				chambers,
				openings,
				holed,
				sourceStats,
				resolved.buildFrame
			)
		} catch (error) {
			return fail(error)
		}
	}

	let holed: MeshBase | Promise<MeshBase>
	try {
		holed = holesMesh(mesh, holeSpecs)
	} catch (error) {
		return fail(error)
	}
	if (holed && typeof (holed as Promise<MeshBase>).then === 'function')
		return (holed as Promise<MeshBase>).then(
			(result) => finish(result),
			(error) => fail(error)
		)
	return finish(holed as MeshBase)
}

/** Alias of `drainCavities`. */
export const ensureCavityDrainage = drainCavities
/** Alias of `drainCavities`. */
export const cavityDrainage = drainCavities
