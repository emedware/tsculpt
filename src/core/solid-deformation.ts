import { analyzeGeometry, trianglesCollide } from './geometry-utils'
import {
	type FrameOptions,
	LocalFrameBase,
	type Vec3Input,
	frameBase,
} from './local-coordinate-frames'
import { copyMeshSelectionMetadata } from './selection-metadata'
import { resolveSegmentCount } from './tessellation'
import { Vector3 } from './types/bunches'
import { type AMesh, MeshBase } from './types/mesh'

type V3 = [number, number, number]
type Numbers3 = readonly [number, number, number]

const sub3 = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const cross3 = (a: V3, b: V3): V3 => [
	a[1] * b[2] - a[2] * b[1],
	a[2] * b[0] - a[0] * b[2],
	a[0] * b[1] - a[1] * b[0],
]
const dot3 = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

function toV3(value: Vec3Input, label: string): V3 {
	const raw = Array.isArray(value)
		? [value[0], value[1], value[2]]
		: [(value as { x?: unknown })?.x, (value as { y?: unknown })?.y, (value as { z?: unknown })?.z]
	if (
		!raw ||
		raw.length !== 3 ||
		(Array.isArray(value) && (value as readonly unknown[]).length !== 3) ||
		!raw.every((c) => typeof c === 'number' && Number.isFinite(c))
	)
		throw new Error(`deform: ${label} must have three finite numeric components`)
	return raw as V3
}

/** Like {@link toV3} but keeps non-finite numbers so the report can flag them. */
function mapResultToV3(value: unknown): V3 {
	if (value === null || typeof value !== 'object')
		throw new Error('deform: map result must have three numeric components')
	const raw = Array.isArray(value)
		? [value[0], value[1], value[2]]
		: [(value as { x?: unknown })?.x, (value as { y?: unknown })?.y, (value as { z?: unknown })?.z]
	if (
		!raw ||
		raw.length !== 3 ||
		(Array.isArray(value) && (value as readonly unknown[]).length !== 3) ||
		!raw.every((c) => typeof c === 'number')
	)
		throw new Error('deform: map result must have three numeric components')
	return raw as V3
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === 'object' && !Array.isArray(value)
}

function signedVolumeRelative(faces: readonly Numbers3[], positions: readonly V3[]): number {
	const ref = positions[0] ?? [0, 0, 0]
	let volume = 0
	for (const face of faces) {
		const a = sub3(positions[face[0]], ref)
		const b = sub3(positions[face[1]], ref)
		const c = sub3(positions[face[2]], ref)
		volume += dot3(a, cross3(b, c)) / 6
	}
	return volume
}

function faceArea(positions: readonly V3[], face: Numbers3): number {
	const [a, b, c] = [positions[face[0]], positions[face[1]], positions[face[2]]]
	return Math.hypot(...cross3(sub3(b, a), sub3(c, a))) / 2
}

function uniqueSortedInputFaces(indices: readonly number[]): number[] {
	return [...new Set(indices)].sort((a, b) => a - b)
}

export interface SolidDeformationPointContext {
	/** Frame used for the deformation. */
	readonly frame: LocalFrameBase
	/** Frame-local vertex before bend and twist (after edge refinement). */
	readonly source: readonly [number, number, number]
	/** Frame-local point after bend and twist, before the custom map. */
	readonly local: readonly [number, number, number]
	/** World point after bend and twist, before the custom map. */
	readonly world: readonly [number, number, number]
	/** Clamped axial parameter in `[0, 1]` over the active interval. */
	readonly t: number
	/** Frame-local axial coordinate of the source vertex. */
	readonly axial: number
	/** Active axial interval `[from, to]` in local coordinates. */
	readonly interval: readonly [number, number]
}

/**
 * Custom point map applied in the deformation frame after bend and twist.
 * Receives the frame-local point and returns a frame-local point.
 */
export type SolidDeformationMap = (
	point: Vector3,
	context: SolidDeformationPointContext
) => Vec3Input

export interface SolidDeformationOptions {
	/** Local frame whose Z axis is the axial direction. Default identity. */
	frame?: FrameOptions | LocalFrameBase
	/** Start of the active axial interval in local Z. Default mesh bounds. */
	from?: number
	/** End of the active axial interval in local Z. Default mesh bounds. */
	to?: number
	/** Alias for `[from, to]`; explicit `from`/`to` override its endpoints. */
	interval?: readonly [number, number]
	/**
	 * Signed bend radius in local units. Positive radii bend toward local +Y,
	 * negative radii toward local -Y. `0` disables bending. Default `0`.
	 */
	bendRadius?: number
	/** Alias for `bendRadius`. */
	bend?: number
	/** Total twist angle in radians across the active interval. Default `0`. */
	twistAngle?: number
	/** Alias for `twistAngle`. */
	twist?: number
	/** Custom point map applied after bend and twist, in the selected frame. */
	map?: SolidDeformationMap
	/** Explicit maximum axial edge span refined before nonlinear deformation. */
	maxEdgeLength?: number
	/** Explicit axial segment count used to derive the refinement span. */
	segments?: number
	/** Collapse/collision tolerance. Default `max(1e-9, diagonal × 1e-9)`. */
	tolerance?: number
	/**
	 * Check non-adjacent triangle collisions (default `true`). Orientation,
	 * watertightness and manifoldness are always validated regardless.
	 */
	validate?: boolean
}

export interface SolidDeformationReport {
	readonly ok: boolean
	readonly status: 'deformed' | 'collapsed' | 'collision' | 'orientation' | 'invalid'
	readonly frame: {
		readonly origin: V3
		readonly xAxis: V3
		readonly yAxis: V3
		readonly zAxis: V3
		readonly handedness: 1 | -1
	}
	readonly from: number
	readonly to: number
	readonly bendRadius: number
	readonly twistAngle: number
	readonly vertices: number
	readonly triangles: number
	readonly originalVertices: number
	readonly originalTriangles: number
	readonly refinedVertices: number
	readonly refinedFaces: number
	readonly refinedEdges: number
	/**
	 * Original input face indices that collapsed to zero area (or otherwise
	 * failed), sorted and unique. Indices always refer to the input mesh faces,
	 * even when long edges were refined into additional triangles.
	 */
	readonly collapsedFaces: readonly number[]
	/** Alias covering every failed input face (collapsed, invalid or colliding). */
	readonly failedFaces: readonly number[]
	/**
	 * Distinct non-adjacent input face pairs that collide after deformation,
	 * mapped from refined triangles back to their source input face indices.
	 * Self-intersections within one input face are reported separately in
	 * `selfIntersectingFaces` rather than as `[i, i]` pairs.
	 */
	readonly collisionPairs: readonly (readonly [number, number])[]
	/**
	 * Input faces whose own refined triangles collide after deformation, sorted
	 * and unique. Such single-face self-intersections still set
	 * `status: 'collision'` and appear in `failedFaces`.
	 */
	readonly selfIntersectingFaces: readonly number[]
	readonly volume: number
	readonly minFaceArea: number
	readonly message: string
}

export interface SolidDeformationResult {
	/** Present only when `report.ok` is true. Inputs are never mutated. */
	readonly mesh?: MeshBase
	readonly report: SolidDeformationReport
}

interface RefineResult {
	readonly vectors: V3[]
	readonly faces: Numbers3[]
	/** Source input face index for each refined face. */
	readonly sources: number[]
	readonly splitEdges: number
}

function interpolateEdge(positions: readonly V3[], a: number, b: number, t: number): V3 {
	const pa = positions[a]
	const pb = positions[b]
	return [pa[0] + (pb[0] - pa[0]) * t, pa[1] + (pb[1] - pa[1]) * t, pa[2] + (pb[2] - pa[2]) * t]
}

function subdivideFace(
	a: number,
	b: number,
	c: number,
	mab: number | undefined,
	mbc: number | undefined,
	mca: number | undefined
): [number, number, number][] {
	const mask =
		(mab !== undefined ? 1 : 0) | (mbc !== undefined ? 2 : 0) | (mca !== undefined ? 4 : 0)
	if (mask === 0) return [[a, b, c]]
	if (mask === 1)
		return [
			[a, mab as number, c],
			[mab as number, b, c],
		]
	if (mask === 2)
		return [
			[b, mbc as number, a],
			[mbc as number, c, a],
		]
	if (mask === 4)
		return [
			[c, mca as number, b],
			[mca as number, a, b],
		]
	if (mask === 3) {
		const m01 = mab as number
		const m12 = mbc as number
		return [
			[a, m01, c],
			[m01, b, m12],
			[m01, m12, c],
		]
	}
	if (mask === 6) {
		const m01 = mbc as number
		const m12 = mca as number
		return [
			[b, m01, a],
			[m01, c, m12],
			[m01, m12, a],
		]
	}
	if (mask === 5) {
		const m01 = mca as number
		const m12 = mab as number
		return [
			[c, m01, b],
			[m01, a, m12],
			[m01, m12, b],
		]
	}
	const m01 = mab as number
	const m12 = mbc as number
	const m20 = mca as number
	return [
		[a, m01, m20],
		[m01, b, m12],
		[m20, m12, c],
		[m01, m12, m20],
	]
}

/**
 * Refine long axial edges intersecting the active interval `[from, to]`,
 * keeping shared seam edges split once across all incident faces so the
 * deformed surface stays conforming and closed. Edges crossing `from` or `to`
 * split at the interval boundary first so clamped endpoint frames stay exact;
 * edges inside the interval split at their midpoint until their axial span is
 * at most `maxAxialStep`. Constant-Z cross-section edges and edges wholly
 * outside the interval are left untouched.
 */
function refineLongEdges(
	inputVectors: readonly V3[],
	inputFaces: readonly Numbers3[],
	from: number,
	to: number,
	maxAxialStep: number
): RefineResult {
	const vectors = inputVectors.map((p) => [p[0], p[1], p[2]] as V3)
	let faces = inputFaces.map((f) => [f[0], f[1], f[2]] as Numbers3)
	let sources = inputFaces.map((_, index) => index)
	let splitEdges = 0
	const maxIterations = 48
	const maxVertices = 500_000
	for (let iteration = 0; iteration < maxIterations; iteration++) {
		const midpoints = new Map<string, number>()
		const edgeOrder: [number, number][] = []
		const edgeParams: number[] = []
		const edgeKeys: string[] = []
		const seen = new Set<string>()
		for (const face of faces) {
			const edges: [number, number][] = [
				[face[0], face[1]],
				[face[1], face[2]],
				[face[2], face[0]],
			]
			for (const [i, j] of edges) {
				const key = i < j ? `${i}:${j}` : `${j}:${i}`
				if (seen.has(key)) continue
				seen.add(key)
				const pi = vectors[i]
				const pj = vectors[j]
				const dz = Math.abs(pj[2] - pi[2])
				if (!(dz > 1e-12)) continue
				const zLo = Math.min(pi[2], pj[2])
				const zHi = Math.max(pi[2], pj[2])
				// Only edges whose axial range overlaps the active interval.
				if (!(zHi > from && zLo < to)) continue
				let targetZ: number | undefined
				if (zLo < from && zHi > from) targetZ = from
				else if (zLo < to && zHi > to) targetZ = to
				else if (dz > maxAxialStep * (1 + 1e-12)) targetZ = (zLo + zHi) / 2
				if (targetZ === undefined) continue
				const t = (targetZ - pi[2]) / (pj[2] - pi[2])
				if (!(t > 1e-9 && t < 1 - 1e-9)) continue
				edgeOrder.push([i, j])
				edgeParams.push(t)
				edgeKeys.push(key)
			}
		}
		if (edgeOrder.length === 0) break
		if (vectors.length + edgeOrder.length > maxVertices)
			throw new Error(
				`deform: edge refinement exceeded ${maxVertices} vertices (maxEdgeLength=${maxAxialStep})`
			)
		for (let index = 0; index < edgeOrder.length; index++) {
			const [i, j] = edgeOrder[index]
			const midpointIndex = vectors.length
			vectors.push(interpolateEdge(vectors, i, j, edgeParams[index]))
			midpoints.set(edgeKeys[index], midpointIndex)
		}
		splitEdges += edgeOrder.length
		const nextFaces: Numbers3[] = []
		const nextSources: number[] = []
		for (let faceIndex = 0; faceIndex < faces.length; faceIndex++) {
			const face = faces[faceIndex]
			const [a, b, c] = face
			const key = (i: number, j: number) => (i < j ? `${i}:${j}` : `${j}:${i}`)
			const mab = midpoints.get(key(a, b))
			const mbc = midpoints.get(key(b, c))
			const mca = midpoints.get(key(c, a))
			for (const sub of subdivideFace(a, b, c, mab, mbc, mca)) {
				nextFaces.push(sub as Numbers3)
				nextSources.push(sources[faceIndex])
			}
		}
		faces = nextFaces
		sources = nextSources
	}
	return { vectors, faces, sources, splitEdges }
}

function clamp01(value: number): number {
	return value < 0 ? 0 : value > 1 ? 1 : value
}

function collisionPairsFor(
	faces: readonly Numbers3[],
	positions: readonly V3[],
	tolerance: number
): [number, number][] {
	const bounds = faces.map((face, index) => {
		const a = positions[face[0]]
		const b = positions[face[1]]
		const c = positions[face[2]]
		return {
			index,
			minX: Math.min(a[0], b[0], c[0]) - tolerance,
			maxX: Math.max(a[0], b[0], c[0]) + tolerance,
			minY: Math.min(a[1], b[1], c[1]) - tolerance,
			maxY: Math.max(a[1], b[1], c[1]) + tolerance,
			minZ: Math.min(a[2], b[2], c[2]) - tolerance,
			maxZ: Math.max(a[2], b[2], c[2]) + tolerance,
		}
	})
	bounds.sort((a, b) => a.minX - b.minX || a.index - b.index)
	const pairs: [number, number][] = []
	// `trianglesCollide` reads vertex coordinates through index access; the
	// tuple positions work directly, so pass a lightweight Vector3 view.
	const vectorPositions = positions.map((p) => new Vector3(p[0], p[1], p[2]))
	for (let i = 0; i < bounds.length; i++) {
		const first = bounds[i]
		for (let j = i + 1; j < bounds.length; j++) {
			const second = bounds[j]
			if (second.minX > first.maxX) break
			if (second.minY > first.maxY || second.maxY < first.minY) continue
			if (second.minZ > first.maxZ || second.maxZ < first.minZ) continue
			const faceA = faces[first.index]
			const faceB = faces[second.index]
			// Topologically connected triangles share vertices and legitimately
			// touch there; floating-point rotation can otherwise confuse the
			// segment/coplanar tests into a false positive. Disjoint triangles
			// still catch self-intersections introduced by the deformation.
			let sharedVertices = 0
			for (const vertex of faceA) if (faceB.includes(vertex)) sharedVertices++
			if (sharedVertices > 0) continue
			if (!trianglesCollide(faceA, faceB, vectorPositions, tolerance)) continue
			const pair: [number, number] =
				first.index < second.index ? [first.index, second.index] : [second.index, first.index]
			pairs.push(pair)
		}
	}
	pairs.sort((a, b) => a[0] - b[0] || a[1] - b[1])
	return pairs
}

/**
 * Parametrically deform a complete solid with bend, twist and/or a custom
 * point map in a chosen local frame over a bounded axial interval.
 *
 * Vertices are mapped once in the frame's local coordinates. Long axial edges
 * whose Z range intersects the active interval are refined conformingly
 * before nonlinear bend or twist (splitting at `from`/`to` boundaries first
 * and then at midpoints inside the interval), so curved surfaces are sampled
 * along the deformation without changing constant-Z cross-section edges or
 * geometry wholly outside the interval. Points outside the active interval
 * carry the endpoint frames rigidly: below `from` they keep the start frame
 * (identity), above `to` they follow the end frame. Bend rotates the local
 * cross-section about local X with the given signed radius (positive bends
 * toward local +Y); twist rotates the cross-section about local Z by
 * `twistAngle` across the interval; the optional `map` then receives the
 * frame-local point after bend and twist and returns a frame-local point. The
 * selected frame is applied once when converting back to world coordinates.
 *
 * Returns `{ mesh, report }` on success. When the mapping collapses distinct
 * faces into zero area, produces non-finite vertices, inverts orientation or
 * causes non-adjacent triangles to collide, the result omits `mesh` and the
 * report lists the affected input face indices while the input remains
 * unchanged; collision reports separate distinct face pairs in
 * `collisionPairs` from single-face self-intersections in
 * `selfIntersectingFaces`, with both included in `failedFaces`. Orientation,
 * watertightness and manifoldness are always validated; `validate: false`
 * only skips the non-adjacent collision check. Malformed options and non-solid
 * inputs throw.
 */
export function deformSolidBase(
	mesh: AMesh,
	options: SolidDeformationOptions = {}
): SolidDeformationResult {
	if (!options || typeof options !== 'object' || Array.isArray(options))
		throw new Error('deform: options must be an object')
	if (
		!mesh ||
		typeof mesh !== 'object' ||
		!Array.isArray(mesh.vectors) ||
		!Array.isArray(mesh.faces)
	)
		throw new Error('deform: mesh must be a Mesh with vectors and faces')

	const rawBend = options.bendRadius ?? options.bend ?? 0
	if (typeof rawBend !== 'number' || !Number.isFinite(rawBend))
		throw new Error(`deform: bendRadius must be a finite number (got ${String(rawBend)})`)
	const bendRadius = rawBend
	const rawTwist = options.twistAngle ?? options.twist ?? 0
	if (typeof rawTwist !== 'number' || !Number.isFinite(rawTwist))
		throw new Error(
			`deform: twistAngle must be a finite number in radians (got ${String(rawTwist)})`
		)
	const twistAngle = rawTwist
	const map = options.map
	if (map !== undefined && typeof map !== 'function')
		throw new Error('deform: map must be a function (point, context) => point')
	const maxEdgeOption = options.maxEdgeLength
	if (
		maxEdgeOption !== undefined &&
		(typeof maxEdgeOption !== 'number' || !Number.isFinite(maxEdgeOption) || !(maxEdgeOption > 0))
	)
		throw new Error(
			`deform: maxEdgeLength must be a positive finite number (got ${String(maxEdgeOption)})`
		)
	const segmentsOption = options.segments
	if (
		segmentsOption !== undefined &&
		(typeof segmentsOption !== 'number' || !Number.isInteger(segmentsOption) || segmentsOption < 1)
	)
		throw new Error(`deform: segments must be a positive integer (got ${String(segmentsOption)})`)
	const toleranceOption = options.tolerance
	if (
		toleranceOption !== undefined &&
		(typeof toleranceOption !== 'number' ||
			!Number.isFinite(toleranceOption) ||
			toleranceOption < 0)
	)
		throw new Error(
			`deform: tolerance must be a finite non-negative number (got ${String(toleranceOption)})`
		)
	if (options.validate !== undefined && typeof options.validate !== 'boolean')
		throw new Error(`deform: validate must be a boolean (got ${String(options.validate)})`)
	const validate = options.validate ?? true

	let frame: LocalFrameBase
	if (options.frame === undefined) frame = frameBase()
	else if (options.frame instanceof LocalFrameBase) frame = options.frame
	else if (isPlainObject(options.frame)) frame = frameBase(options.frame as FrameOptions)
	else throw new Error('deform: frame must be a frame or { origin, z, xHint } object')

	// Snapshot the source mesh so inputs are never mutated and repeated
	// evaluations observe the values at call time.
	const inputVectorsWorld: V3[] = mesh.vectors.map((p) => {
		if (![p[0], p[1], p[2]].every((c) => typeof c === 'number' && Number.isFinite(c)))
			throw new Error('deform: mesh has a non-finite vertex')
		return [p[0], p[1], p[2]]
	})
	const inputFaces: Numbers3[] = mesh.faces.map((face, index) => {
		if (
			!face ||
			face.length !== 3 ||
			!face.every((i: number) => Number.isInteger(i) && i >= 0 && i < inputVectorsWorld.length)
		)
			throw new Error(`deform: mesh face ${index} has an invalid index`)
		return [face[0], face[1], face[2]]
	})

	const inputStats = analyzeGeometry(mesh, { diagnostics: 'silent' })
	const inputVolume = signedVolumeRelative(inputFaces, inputVectorsWorld)
	if (
		!inputStats.isWatertight ||
		!inputStats.isManifold ||
		!inputStats.isConsistentOrientation ||
		inputStats.degenerateFaces > 0 ||
		inputStats.invalidIndices > 0 ||
		inputStats.nonFiniteVertices > 0 ||
		!(inputVolume > 0) ||
		inputFaces.length === 0
	)
		throw new Error(
			`deform requires a closed manifold solid with consistent orientation and positive volume (printability: ${inputStats.printability})`
		)

	const inverse = frame.inverse()
	const localVectors: V3[] = inputVectorsWorld.map((p) => {
		const local = inverse.point(p)
		return [local[0], local[1], local[2]]
	})
	const minZ = Math.min(...localVectors.map((p) => p[2]))
	const maxZ = Math.max(...localVectors.map((p) => p[2]))
	let from = minZ
	let to = maxZ
	if (options.interval !== undefined) {
		const interval = options.interval
		if (
			!Array.isArray(interval) ||
			interval.length !== 2 ||
			!interval.every((value) => typeof value === 'number' && Number.isFinite(value))
		)
			throw new Error('deform: interval must be [from, to] with two finite numbers')
		from = interval[0]
		to = interval[1]
	}
	if (options.from !== undefined) {
		if (typeof options.from !== 'number' || !Number.isFinite(options.from))
			throw new Error(`deform: from must be a finite number (got ${String(options.from)})`)
		from = options.from
	}
	if (options.to !== undefined) {
		if (typeof options.to !== 'number' || !Number.isFinite(options.to))
			throw new Error(`deform: to must be a finite number (got ${String(options.to)})`)
		to = options.to
	}
	if (!(to > from))
		throw new Error(`deform: axial interval must satisfy from < to (got from=${from}, to=${to})`)
	const intervalLength = to - from

	const bboxMin: V3 = [
		Math.min(...inputVectorsWorld.map((p) => p[0])),
		Math.min(...inputVectorsWorld.map((p) => p[1])),
		Math.min(...inputVectorsWorld.map((p) => p[2])),
	]
	const bboxMax: V3 = [
		Math.max(...inputVectorsWorld.map((p) => p[0])),
		Math.max(...inputVectorsWorld.map((p) => p[1])),
		Math.max(...inputVectorsWorld.map((p) => p[2])),
	]
	const diagonal = Math.hypot(
		bboxMax[0] - bboxMin[0],
		bboxMax[1] - bboxMin[1],
		bboxMax[2] - bboxMin[2]
	)
	const scale = Math.max(diagonal, 1)
	const tolerance = toleranceOption ?? scale * 1e-9

	const hasBend = bendRadius !== 0
	const hasTwist = twistAngle !== 0
	const hasMap = map !== undefined
	const baseReport = {
		frame: {
			origin: [frame.origin[0], frame.origin[1], frame.origin[2]] as V3,
			xAxis: [frame.xAxis[0], frame.xAxis[1], frame.xAxis[2]] as V3,
			yAxis: [frame.yAxis[0], frame.yAxis[1], frame.yAxis[2]] as V3,
			zAxis: [frame.zAxis[0], frame.zAxis[1], frame.zAxis[2]] as V3,
			handedness: frame.handedness,
		},
		from,
		to,
		bendRadius,
		twistAngle,
		originalVertices: inputVectorsWorld.length,
		originalTriangles: inputFaces.length,
	}

	// Determine the edge refinement limit for nonlinear bend/twist fields.
	let refineLimit: number | undefined
	if (maxEdgeOption !== undefined) {
		refineLimit = maxEdgeOption
	} else if (segmentsOption !== undefined) {
		refineLimit = intervalLength / segmentsOption
	} else if (hasBend || hasTwist) {
		const maxRadius = Math.max(0, ...localVectors.map((p) => Math.hypot(p[0], p[1])))
		let required = 1
		if (hasBend) {
			const absRadius = Math.abs(bendRadius)
			const sweep = intervalLength / absRadius
			required = Math.max(
				required,
				resolveSegmentCount({
					grainEstimate: Math.max(1, Math.ceil(sweep / (Math.PI / 8))),
					structuralMinimum: 1,
					sweepAngle: sweep,
					curvatureRadius: absRadius,
					referenceLength: intervalLength,
					minChordRadius: absRadius,
				})
			)
		}
		if (hasTwist) {
			const sweep = Math.abs(twistAngle)
			required = Math.max(
				required,
				resolveSegmentCount({
					grainEstimate: Math.max(1, Math.ceil(sweep / (Math.PI / 8))),
					structuralMinimum: 1,
					sweepAngle: sweep,
					...(maxRadius > 0 ? { curvatureRadius: maxRadius, minChordRadius: maxRadius } : {}),
					referenceLength: intervalLength,
				})
			)
		}
		if (required > 1) refineLimit = intervalLength / required
	}

	const flipWinding = frame.handedness < 0
	const localFaceInput: Numbers3[] = flipWinding
		? inputFaces.map((face) => [face[0], face[2], face[1]] as Numbers3)
		: inputFaces
	let workVectors = localVectors
	let workFaces: Numbers3[] = localFaceInput
	let workSources = inputFaces.map((_, index) => index)
	let splitEdges = 0
	if (refineLimit !== undefined && Number.isFinite(refineLimit) && refineLimit > 0) {
		const refined = refineLongEdges(localVectors, localFaceInput, from, to, refineLimit)
		workVectors = refined.vectors
		workFaces = refined.faces
		workSources = refined.sources
		splitEdges = refined.splitEdges
	}

	const interval: readonly [number, number] = [from, to]
	const pointContext = (source: V3, local: V3, t: number): SolidDeformationPointContext => {
		const world = frame.point(local)
		return {
			frame,
			source: [source[0], source[1], source[2]],
			local: [local[0], local[1], local[2]],
			world: [world[0], world[1], world[2]],
			t,
			axial: source[2],
			interval,
		}
	}

	const deformLocal = (source: V3, sourceForMap: V3 = source): V3 => {
		const [sx, sy, sz] = source
		const t = clamp01((sz - from) / intervalLength)
		let x = sx
		let y = sy
		let z = sz
		if (hasTwist) {
			const angle = twistAngle * t
			const cos = Math.cos(angle)
			const sin = Math.sin(angle)
			const rx = sx * cos - sy * sin
			const ry = sx * sin + sy * cos
			x = rx
			y = ry
		}
		if (hasBend) {
			const effective = Math.min(Math.max(sz - from, 0), intervalLength)
			const theta = effective / bendRadius
			const cos = Math.cos(theta)
			const sin = Math.sin(theta)
			const centerY = bendRadius * (1 - cos)
			const centerZ = from + bendRadius * sin
			const extra = sz - (from + effective)
			const bx = x
			const by = centerY + y * cos + extra * sin
			const bz = centerZ - y * sin + extra * cos
			x = bx
			y = by
			z = bz
		}
		const bent: V3 = [x, y, z]
		if (!hasMap) return bent
		const mappedRaw = map!(new Vector3(x, y, z), pointContext(sourceForMap, bent, t))
		const mapped = mapResultToV3(mappedRaw)
		return mapped
	}

	const mappedLocal: V3[] = workVectors.map((source) => deformLocal(source, source))
	const nonFinite = new Set<number>()
	for (let index = 0; index < mappedLocal.length; index++) {
		const point = mappedLocal[index]
		if (!point.every(Number.isFinite)) nonFinite.add(index)
	}
	if (nonFinite.size > 0) {
		const failed = uniqueSortedInputFaces(
			workFaces
				.map((face, index) => (face.some((vertex) => nonFinite.has(vertex)) ? index : -1))
				.filter((index) => index >= 0)
				.map((index) => workSources[index])
		)
		return {
			report: {
				ok: false,
				status: 'invalid',
				...baseReport,
				vertices: workVectors.length,
				triangles: workFaces.length,
				refinedVertices: workVectors.length - localVectors.length,
				refinedFaces: workFaces.length - inputFaces.length,
				refinedEdges: splitEdges,
				collapsedFaces: [],
				failedFaces: failed,
				collisionPairs: [],
				selfIntersectingFaces: [],
				volume: 0,
				minFaceArea: 0,
				message: `deform: mapping produced ${nonFinite.size} non-finite vertex(es); affecting ${
					failed.length
				} input face(s), original preserved`,
			},
		}
	}

	const areaTolerance = Math.max(tolerance * tolerance, 1e-24)
	const collapsedRefinedFaces: number[] = []
	const faceAreas: number[] = []
	for (let index = 0; index < workFaces.length; index++) {
		const face = workFaces[index]
		const originalArea = faceArea(workVectors, face)
		const mappedArea = faceArea(mappedLocal, face)
		faceAreas.push(mappedArea)
		if (mappedArea <= Math.max(areaTolerance, originalArea * 1e-12))
			collapsedRefinedFaces.push(index)
	}
	if (collapsedRefinedFaces.length > 0) {
		const collapsedFaces = uniqueSortedInputFaces(
			collapsedRefinedFaces.map((index) => workSources[index])
		)
		const preview = collapsedFaces.slice(0, 8).join(', ')
		return {
			report: {
				ok: false,
				status: 'collapsed',
				...baseReport,
				vertices: workVectors.length,
				triangles: workFaces.length,
				refinedVertices: workVectors.length - localVectors.length,
				refinedFaces: workFaces.length - inputFaces.length,
				refinedEdges: splitEdges,
				collapsedFaces,
				failedFaces: collapsedFaces,
				collisionPairs: [],
				selfIntersectingFaces: [],
				volume: 0,
				minFaceArea: 0,
				message: `deform: mapping collapsed ${collapsedFaces.length} input face(s) to zero area (${preview}${
					collapsedFaces.length > 8 ? ', …' : ''
				}) in ${collapsedRefinedFaces.length} refined triangle(s); original preserved`,
			},
		}
	}

	// Convert the mapped local coordinates back through the chosen frame.
	const worldVectors: Vector3[] = mappedLocal.map((p) => frame.point(p))
	const resultFaces: Numbers3[] = flipWinding
		? workFaces.map((face) => [face[0], face[2], face[1]] as Numbers3)
		: workFaces
	const resultMesh = MeshBase.preservingTopology(resultFaces, worldVectors)
	const resultStats = analyzeGeometry(resultMesh, { diagnostics: 'silent' })
	// Local input faces were normalized to positive local orientation above, so
	// the deformed local volume is the world signed volume as well.
	const resultVolume = signedVolumeRelative(workFaces, mappedLocal)
	let minFaceArea = Number.POSITIVE_INFINITY
	for (const area of faceAreas) minFaceArea = Math.min(minFaceArea, area)
	if (!Number.isFinite(minFaceArea)) minFaceArea = 0

	const failureBase = {
		ok: false as const,
		...baseReport,
		vertices: workVectors.length,
		triangles: workFaces.length,
		refinedVertices: workVectors.length - localVectors.length,
		refinedFaces: workFaces.length - inputFaces.length,
		refinedEdges: splitEdges,
		collapsedFaces: [] as number[],
		volume: 0,
		minFaceArea,
	}
	if (
		!(resultVolume > 0) ||
		!resultStats.isConsistentOrientation ||
		!resultStats.isWatertight ||
		!resultStats.isManifold ||
		resultStats.degenerateFaces > 0 ||
		resultStats.boundaryEdges > 0 ||
		resultStats.nonManifoldEdges > 0
	) {
		return {
			report: {
				...failureBase,
				status: 'orientation',
				failedFaces: [],
				collisionPairs: [],
				selfIntersectingFaces: [],
				message: `deform: deformation inverted orientation or produced an invalid solid (${resultStats.printability}); original preserved`,
			},
		}
	}

	let collisionPairs: [number, number][] = []
	let selfIntersectingFaces: number[] = []
	if (validate) {
		const refinedPairs = collisionPairsFor(workFaces, mappedLocal, tolerance)
		const mappedPairs = new Set<string>()
		const selfSet = new Set<number>()
		const failed = new Set<number>()
		collisionPairs = []
		for (const [a, b] of refinedPairs) {
			const sourceA = workSources[a]
			const sourceB = workSources[b]
			failed.add(sourceA)
			failed.add(sourceB)
			if (sourceA === sourceB) {
				selfSet.add(sourceA)
				continue
			}
			const pair: [number, number] = sourceA < sourceB ? [sourceA, sourceB] : [sourceB, sourceA]
			const key = `${pair[0]}:${pair[1]}`
			if (mappedPairs.has(key)) continue
			mappedPairs.add(key)
			collisionPairs.push(pair)
		}
		collisionPairs.sort((a, b) => a[0] - b[0] || a[1] - b[1])
		selfIntersectingFaces = [...selfSet].sort((a, b) => a - b)
		if (refinedPairs.length > 0) {
			const failedFaces = [...failed].sort((a, b) => a - b)
			const preview = collisionPairs
				.slice(0, 8)
				.map(([a, b]) => `${a}/${b}`)
				.join(', ')
			const selfPreview = selfIntersectingFaces.slice(0, 8).join(', ')
			return {
				report: {
					...failureBase,
					status: 'collision',
					failedFaces,
					collisionPairs,
					selfIntersectingFaces,
					message:
						`deform: deformation produced ${collisionPairs.length} colliding input face pair(s)` +
						`${collisionPairs.length > 0 ? ` (${preview}${collisionPairs.length > 8 ? ', …' : ''})` : ''}` +
						` and ${selfIntersectingFaces.length} self-intersecting input face(s)` +
						`${selfIntersectingFaces.length > 0 ? ` (${selfPreview}${selfIntersectingFaces.length > 8 ? ', …' : ''})` : ''}` +
						` affecting ${failedFaces.length} input face(s); original preserved`,
				},
			}
		}
	}

	// Propagate persistent selections through the same point map once.
	const mapWorld = (point: readonly [number, number, number]): [number, number, number] => {
		const local = inverse.point(point as Vec3Input)
		const source: V3 = [local[0], local[1], local[2]]
		const mapped = deformLocal(source, source)
		const world = frame.point(mapped)
		return [world[0], world[1], world[2]]
	}
	copyMeshSelectionMetadata(
		mesh,
		resultMesh,
		{
			operation: 'deform',
			frame: baseReport.frame,
			from,
			to,
			bendRadius,
			twistAngle,
		},
		mapWorld,
		false
	)

	return {
		mesh: resultMesh,
		report: {
			ok: true,
			status: 'deformed',
			...baseReport,
			vertices: workVectors.length,
			triangles: workFaces.length,
			refinedVertices: workVectors.length - localVectors.length,
			refinedFaces: workFaces.length - inputFaces.length,
			refinedEdges: splitEdges,
			collapsedFaces: [],
			failedFaces: [],
			collisionPairs: [],
			selfIntersectingFaces: [],
			volume: resultVolume,
			minFaceArea,
			message:
				`deform: ${workFaces.length} triangles deformed over [${from.toFixed(3)}, ${to.toFixed(3)}]` +
				`${hasBend ? `, bend radius ${bendRadius}` : ''}` +
				`${hasTwist ? `, twist ${((twistAngle * 180) / Math.PI).toFixed(3)} deg` : ''}` +
				`${hasMap ? ', custom map' : ''}` +
				`${splitEdges > 0 ? `, ${splitEdges} refined edge(s)` : ''}`,
		},
	}
}

/** Alias for {@link deformSolidBase}. */
export const deformMesh = deformSolidBase
