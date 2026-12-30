import { type GeometryStats, analyzeGeometry } from './geometry-utils'
import {
	type FaceSelectionInfo,
	type SelectionHandle,
	resolveSelectionBase,
} from './persistent-selection'
import { copyMeshSelectionMetadata, getMeshSelectionMetadata } from './selection-metadata'
import { Vector3 } from './types/bunches'
import { type AMesh, MeshBase } from './types/mesh'

type V3 = [number, number, number]

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const scale = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s]
const cross = (a: V3, b: V3): V3 => [
	a[1] * b[2] - a[2] * b[1],
	a[2] * b[0] - a[0] * b[2],
	a[0] * b[1] - a[1] * b[0],
]
const len = (a: V3): number => Math.hypot(a[0], a[1], a[2])
const dist = (a: V3, b: V3): number => len(sub(a, b))

export const DEFAULT_LOCAL_EDIT_TOLERANCE = 1e-6

/** Face dependencies that seed a local edit region. */
export type LocalMeshEditDependencies =
	| readonly (number | SelectionHandle)[]
	| SelectionHandle
	| {
			readonly faces?: readonly number[]
			readonly selection?: SelectionHandle | readonly SelectionHandle[]
			readonly predicate?: (face: FaceSelectionInfo) => boolean
	  }

export interface LocalBoundarySample {
	/** Local vertex index inside `patch`. */
	readonly index: number
	/** Host vertex index of the locked sample. */
	readonly originalIndex: number
	readonly point: V3
}

export interface LocalBoundaryEdge {
	/** Local vertex indices inside `patch`. */
	readonly edge: readonly [number, number]
	/** Host vertex indices of the locked edge endpoints. */
	readonly original: readonly [number, number]
	readonly points: readonly [V3, V3]
}

export interface LocalMeshEditContext {
	readonly host: AMesh
	/** Mesh containing only the current dirty region's faces, reindexed locally. */
	readonly patch: MeshBase
	readonly localFaces: readonly number[]
	/** Original host face indices replaced by this attempt, in order. */
	readonly faces: readonly number[]
	/** Local vertex index -> original host vertex index. */
	readonly localToHostVertex: readonly number[]
	/** Locked boundary vertices present in `patch`. */
	readonly boundary: readonly LocalBoundarySample[]
	/** Boundary edges between the dirty region and untouched faces. */
	readonly boundaryEdges: readonly LocalBoundaryEdge[]
	readonly dependencyFaces: readonly number[]
	readonly expansions: number
	readonly scope: 'local' | 'expanded' | 'full-mesh'
	readonly tolerance: number
}

export interface LocalMeshEditOutput {
	readonly mesh: AMesh
}

export type LocalMeshEditFeatureResult = AMesh | LocalMeshEditOutput
export type LocalMeshEditCallback = (
	context: LocalMeshEditContext
) => LocalMeshEditFeatureResult | Promise<LocalMeshEditFeatureResult>

export interface LocalMeshEditRebuildContext {
	readonly host: AMesh
	readonly dependencies: LocalMeshEditDependencies
	readonly reason: string
	readonly tolerance: number
}

export type LocalMeshEditRebuildCallback = (
	context: LocalMeshEditRebuildContext
) => AMesh | Promise<AMesh>

export interface LocalMeshEditOptions {
	readonly host: AMesh
	readonly dependencies: LocalMeshEditDependencies
	readonly edit: LocalMeshEditCallback
	/**
	 * Coordinate matching tolerance for locked boundary samples and output
	 * stitching. Defaults to `max(1e-6, bounding diagonal × 1e-7)`.
	 */
	readonly tolerance?: number
	/**
	 * Maximum adjacency-ring expansions when an edit crosses the original dirty
	 * boundary. Defaults to unlimited expansion up to the whole mesh; exceeding
	 * the limit explicitly falls back to a full validated rebuild.
	 */
	readonly maxExpansion?: number
	/** Explicit validated full rebuild used when dependencies cannot prove locality. */
	readonly rebuild?: LocalMeshEditRebuildCallback
	/** Validate the merged result topology (default true). */
	readonly validate?: boolean
}

export interface LocalMeshEditFallback {
	readonly scope: 'full-mesh' | 'validated-rebuild'
	readonly reason: string
}

export interface LocalMeshEditReport {
	readonly ok: boolean
	readonly status: 'applied' | 'rebuilt' | 'invalid' | 'unresolved'
	readonly scope: 'local' | 'expanded' | 'full-mesh'
	readonly fallback: LocalMeshEditFallback | null
	readonly dirtyFaces: readonly number[]
	readonly dirtyFaceCount: number
	readonly replacedFaces: number
	readonly preservedFaces: number
	readonly preservedVertices: number
	readonly boundaryVertices: number
	readonly preservedSelections: number
	readonly expanded: boolean
	readonly expansions: number
	readonly tolerance: number
	readonly message: string
}

export interface LocalMeshEditResult {
	readonly mesh?: MeshBase
	readonly report: LocalMeshEditReport
}

interface PatchInfo {
	readonly patch: MeshBase
	readonly localFaces: number[]
	readonly faces: number[]
	readonly localToHostVertex: number[]
	readonly boundary: LocalBoundarySample[]
	readonly boundaryEdges: LocalBoundaryEdge[]
}

interface DependencyResolution {
	readonly ok: boolean
	readonly faces: number[]
	readonly reason?: string
}

interface CachedHandleResolution {
	readonly faceCount: number
	readonly vertexCount: number
	readonly faces: number[]
	readonly kind: string
	readonly failure?: string
}

const handleResolutionCache = new WeakMap<object, Map<SelectionHandle, CachedHandleResolution>>()

const isSelectionHandle = (value: unknown): value is SelectionHandle =>
	!!value &&
	typeof value === 'object' &&
	'kind' in (value as object) &&
	'snapshot' in (value as object) &&
	'lineage' in (value as object)

const isMeshLike = (value: unknown): value is AMesh =>
	!!value &&
	typeof value === 'object' &&
	Array.isArray((value as AMesh).faces) &&
	Array.isArray((value as AMesh).vectors)

function diagonal(mesh: AMesh): number {
	const vectors = mesh.vectors
	if (vectors.length === 0) return 0
	const min: V3 = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY]
	const max: V3 = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY]
	for (const v of vectors)
		for (let i = 0; i < 3; i++) {
			min[i] = Math.min(min[i], v[i])
			max[i] = Math.max(max[i], v[i])
		}
	return len(sub(max, min))
}

function resolveTolerance(mesh: AMesh, raw: number | undefined): number {
	if (raw === undefined) return Math.max(DEFAULT_LOCAL_EDIT_TOLERANCE, diagonal(mesh) * 1e-7)
	if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0)
		throw new Error(
			`localMeshEdit: tolerance must be a finite positive number (got ${String(raw)})`
		)
	return raw
}

function validateMaxExpansion(raw: number | undefined): number {
	if (raw === undefined) return Number.POSITIVE_INFINITY
	if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 0)
		throw new Error(
			`localMeshEdit: maxExpansion must be a non-negative integer (got ${String(raw)})`
		)
	return raw
}

function faceInfo(
	mesh: AMesh,
	vectors: readonly (readonly number[])[],
	index: number
): FaceSelectionInfo {
	const face = mesh.faces[index]
	const [va, vb, vc] = [vectors[face[0]], vectors[face[1]], vectors[face[2]]]
	const a: V3 = [va[0], va[1], va[2]]
	const b: V3 = [vb[0], vb[1], vb[2]]
	const c: V3 = [vc[0], vc[1], vc[2]]
	const points: [V3, V3, V3] = [a, b, c]
	const rawNormal = cross(sub(b, a), sub(c, a))
	const doubleArea = len(rawNormal)
	const normal = doubleArea > 0 ? scale(rawNormal, 1 / doubleArea) : ([0, 0, 0] as V3)
	return {
		index,
		indices: [face[0], face[1], face[2]],
		points,
		normal,
		centroid: scale(add(add(a, b), c), 1 / 3),
		area: doubleArea / 2,
	}
}

function resolveDependencies(
	host: AMesh,
	dependencies: LocalMeshEditDependencies
): DependencyResolution {
	const vectors = host.vectors
	const faces = new Set<number>()
	const addFace = (index: number, label: string): string | null => {
		if (
			typeof index !== 'number' ||
			!Number.isInteger(index) ||
			index < 0 ||
			index >= host.faces.length
		)
			return `${label} face index ${String(index)} is out of range`
		faces.add(index)
		return null
	}
	const addHandle = (handle: SelectionHandle, label: string): string | null => {
		let cache = handleResolutionCache.get(host)
		if (!cache) {
			cache = new Map()
			handleResolutionCache.set(host, cache)
		}
		let entry = cache.get(handle)
		if (
			!entry ||
			entry.faceCount !== host.faces.length ||
			entry.vertexCount !== host.vectors.length
		) {
			const resolved = resolveSelectionBase(host, handle)
			entry = {
				faceCount: host.faces.length,
				vertexCount: host.vectors.length,
				faces: resolved.status === 'resolved' ? [...resolved.faces] : [],
				kind: resolved.kind,
				failure:
					resolved.status !== 'resolved'
						? `selection "${resolved.name}" is ${resolved.status}: ${resolved.message}`
						: resolved.kind !== 'face'
							? `selection "${resolved.name}" must resolve to faces (got ${resolved.kind})`
							: resolved.faces.length === 0
								? `selection "${resolved.name}" resolved to no faces`
								: undefined,
			}
			cache.set(handle, entry)
		}
		if (entry.failure) return `${label} ${entry.failure}`
		for (const face of entry.faces) faces.add(face)
		return null
	}

	if (Array.isArray(dependencies)) {
		for (const [index, entry] of dependencies.entries()) {
			const error = isSelectionHandle(entry)
				? addHandle(entry, `dependencies[${index}]`)
				: addFace(entry, `dependencies[${index}]`)
			if (error) return { ok: false, faces: [], reason: error }
		}
	} else if (isSelectionHandle(dependencies)) {
		const error = addHandle(dependencies, 'dependency')
		if (error) return { ok: false, faces: [], reason: error }
	} else if (dependencies && typeof dependencies === 'object') {
		const spec = dependencies as {
			readonly faces?: readonly number[]
			readonly selection?: SelectionHandle | readonly SelectionHandle[]
			readonly predicate?: (face: FaceSelectionInfo) => boolean
		}
		if (spec.faces !== undefined) {
			if (!Array.isArray(spec.faces))
				return {
					ok: false,
					faces: [],
					reason: 'dependencies.faces must be an array of face indices',
				}
			for (const [index, face] of spec.faces.entries()) {
				const error = addFace(face, `dependencies.faces[${index}]`)
				if (error) return { ok: false, faces: [], reason: error }
			}
		}
		if (spec.selection !== undefined) {
			const handles = Array.isArray(spec.selection) ? spec.selection : [spec.selection]
			for (const [index, handle] of handles.entries()) {
				if (!isSelectionHandle(handle))
					return {
						ok: false,
						faces: [],
						reason: `dependencies.selection[${index}] must be a selection handle`,
					}
				const error = addHandle(handle, `dependencies.selection[${index}]`)
				if (error) return { ok: false, faces: [], reason: error }
			}
		}
		if (spec.predicate !== undefined) {
			if (typeof spec.predicate !== 'function')
				return { ok: false, faces: [], reason: 'dependencies.predicate must be a function' }
			for (let index = 0; index < host.faces.length; index++) {
				let matched = false
				try {
					matched = spec.predicate(faceInfo(host, vectors, index))
				} catch (error) {
					return {
						ok: false,
						faces: [],
						reason: `dependencies.predicate failed on face ${index}: ${
							error instanceof Error ? error.message : String(error)
						}`,
					}
				}
				if (matched) faces.add(index)
			}
		}
	} else {
		return {
			ok: false,
			faces: [],
			reason: 'dependencies must name face indices or a selection handle',
		}
	}

	if (faces.size === 0) return { ok: false, faces: [], reason: 'dependencies resolved to no faces' }
	return { ok: true, faces: [...faces].sort((a, b) => a - b) }
}

interface Adjacency {
	readonly edgeToFaces: Map<string, number[]>
	readonly faceEdges: string[]
}

function buildAdjacency(host: AMesh): Adjacency {
	const vectorCount = host.vectors.length
	const edgeToFaces = new Map<string, number[]>()
	const faceEdges: string[] = []
	for (let faceIndex = 0; faceIndex < host.faces.length; faceIndex++) {
		const face = host.faces[faceIndex]
		if (
			!face ||
			face.length !== 3 ||
			!face.every((i) => Number.isInteger(i) && i >= 0 && i < vectorCount)
		)
			throw new Error(`localMeshEdit: host face ${faceIndex} has an invalid vertex index`)
		for (let i = 0; i < 3; i++) {
			const a = face[i]
			const b = face[(i + 1) % 3]
			const key = a < b ? `${a}-${b}` : `${b}-${a}`
			const list = edgeToFaces.get(key)
			if (list) list.push(faceIndex)
			else edgeToFaces.set(key, [faceIndex])
			faceEdges.push(key)
		}
	}
	return { edgeToFaces, faceEdges }
}

function expandRegion(region: Set<number>, adjacency: Adjacency): Set<number> {
	const expanded = new Set(region)
	for (const faceIndex of region) {
		const base = faceIndex * 3
		for (let i = 0; i < 3; i++) {
			for (const neighbor of adjacency.edgeToFaces.get(adjacency.faceEdges[base + i]) ?? [])
				expanded.add(neighbor)
		}
	}
	return expanded
}

function buildPatchInfo(host: AMesh, region: Set<number>): PatchInfo {
	const faces = [...region].sort((a, b) => a - b)
	const hostVecs = host.vectors
	const localIndex = new Map<number, number>()
	const localToHostVertex: number[] = []
	const patchFaces: [number, number, number][] = []
	for (const faceIndex of faces) {
		const face = host.faces[faceIndex]
		const mapped = face.map((hostIndex) => {
			const existing = localIndex.get(hostIndex)
			if (existing !== undefined) return existing
			const next = localToHostVertex.length
			localIndex.set(hostIndex, next)
			localToHostVertex.push(hostIndex)
			return next
		}) as [number, number, number]
		patchFaces.push(mapped)
	}
	const patchVectors = localToHostVertex.map((hostIndex) => {
		const v = hostVecs[hostIndex]
		return new Vector3(v[0], v[1], v[2])
	})
	const patch = MeshBase.preservingTopology(patchFaces, patchVectors)

	// A patch boundary is any edge used by exactly one face inside the dirty
	// region: it is either shared with an untouched host face or is an open
	// host boundary. Both must be locked; no whole-host edge map is needed.
	const edgeCounts = new Map<string, { count: number; a: number; b: number }>()
	for (const faceIndex of faces) {
		const face = host.faces[faceIndex]
		for (let i = 0; i < 3; i++) {
			const a = face[i]
			const b = face[(i + 1) % 3]
			const key = a < b ? `${a}-${b}` : `${b}-${a}`
			const entry = edgeCounts.get(key)
			if (entry) entry.count++
			else edgeCounts.set(key, { count: 1, a, b })
		}
	}
	const boundaryEdges: LocalBoundaryEdge[] = []
	const boundaryVertices = new Map<number, LocalBoundarySample>()
	for (const edge of edgeCounts.values()) {
		if (edge.count !== 1) continue
		const localA = localIndex.get(edge.a)
		const localB = localIndex.get(edge.b)
		if (localA === undefined || localB === undefined) continue
		const va = hostVecs[edge.a]
		const vb = hostVecs[edge.b]
		const pA: V3 = [va[0], va[1], va[2]]
		const pB: V3 = [vb[0], vb[1], vb[2]]
		boundaryEdges.push({
			edge: [localA, localB],
			original: [edge.a, edge.b],
			points: [pA, pB],
		})
		if (!boundaryVertices.has(edge.a))
			boundaryVertices.set(edge.a, {
				index: localA,
				originalIndex: edge.a,
				point: pA,
			})
		if (!boundaryVertices.has(edge.b))
			boundaryVertices.set(edge.b, {
				index: localB,
				originalIndex: edge.b,
				point: pB,
			})
	}
	return {
		patch,
		localFaces: faces.map((_, index) => index),
		faces,
		localToHostVertex,
		boundary: [...boundaryVertices.values()].sort((a, b) => a.index - b.index),
		boundaryEdges,
	}
}

function collectBoundaryEdges(mesh: AMesh): { points: [V3, V3]; indices: [number, number] }[] {
	const vectors = mesh.vectors
	const counts = new Map<string, { count: number; a: number; b: number }>()
	for (let faceIndex = 0; faceIndex < mesh.faces.length; faceIndex++) {
		const face = mesh.faces[faceIndex]
		for (let i = 0; i < 3; i++) {
			const a = face[i]
			const b = face[(i + 1) % 3]
			const key = a < b ? `${a}-${b}` : `${b}-${a}`
			const entry = counts.get(key)
			if (entry) entry.count++
			else counts.set(key, { count: 1, a, b })
		}
	}
	const edges: { points: [V3, V3]; indices: [number, number] }[] = []
	for (const entry of counts.values()) {
		if (entry.count !== 1) continue
		const va = vectors[entry.a]
		const vb = vectors[entry.b]
		edges.push({
			points: [
				[va[0], va[1], va[2]],
				[vb[0], vb[1], vb[2]],
			],
			indices: [entry.a, entry.b],
		})
	}
	return edges
}

function boundaryMatches(
	expected: readonly LocalBoundaryEdge[],
	output: AMesh,
	tolerance: number
): boolean {
	const actual = collectBoundaryEdges(output)
	if (actual.length !== expected.length) return false
	const used = new Array<boolean>(actual.length).fill(false)
	for (const expectedEdge of expected) {
		const [a, b] = expectedEdge.points
		let matched = false
		for (let index = 0; index < actual.length; index++) {
			if (used[index]) continue
			const [c, d] = actual[index].points
			// Boundary edges must keep both endpoints and their direction: the
			// replacement patch traverses a seam in the same direction as the
			// replaced faces so untouched neighbours stay consistently wound.
			if (dist(a, c) <= tolerance && dist(b, d) <= tolerance) {
				used[index] = true
				matched = true
				break
			}
		}
		if (!matched) return false
	}
	return true
}

function validateOutputBasic(output: AMesh, label: string): string | null {
	if (!isMeshLike(output)) return `${label} must return a mesh with vectors and faces (or { mesh })`
	const vectorCount = output.vectors.length
	for (let index = 0; index < vectorCount; index++) {
		const v = output.vectors[index]
		if (!v || ![v[0], v[1], v[2]].every(Number.isFinite))
			return `${label} output vertex ${index} is not finite`
	}
	for (let index = 0; index < output.faces.length; index++) {
		const face = output.faces[index]
		if (
			!face ||
			face.length !== 3 ||
			!face.every((i) => Number.isInteger(i) && i >= 0 && i < vectorCount)
		)
			return `${label} output face ${index} has an invalid vertex index`
	}
	return null
}

interface ComponentSummary {
	readonly signedVolume: number
	readonly touchesBoundary: boolean
}

/**
 * Connected closed shells of `mesh` via shared edges, each with a
 * translation-invariant signed volume (relative to that component's first
 * vertex) and whether any face owns a boundary edge of `mesh`.
 */
function componentSummaries(mesh: AMesh): ComponentSummary[] {
	const faces = mesh.faces
	const vectors = mesh.vectors
	if (faces.length === 0) return []
	const edgeFaces = new Map<string, number[]>()
	for (let faceIndex = 0; faceIndex < faces.length; faceIndex++) {
		const face = faces[faceIndex]
		for (let i = 0; i < 3; i++) {
			const a = face[i]
			const b = face[(i + 1) % 3]
			const key = a < b ? `${a}-${b}` : `${b}-${a}`
			const list = edgeFaces.get(key)
			if (list) list.push(faceIndex)
			else edgeFaces.set(key, [faceIndex])
		}
	}
	const boundaryFaces = new Set<number>()
	for (const list of edgeFaces.values()) if (list.length === 1) boundaryFaces.add(list[0])
	const visited = new Uint8Array(faces.length)
	const summaries: ComponentSummary[] = []
	for (let seed = 0; seed < faces.length; seed++) {
		if (visited[seed]) continue
		const component: number[] = []
		const stack = [seed]
		visited[seed] = 1
		while (stack.length > 0) {
			const current = stack.pop() as number
			component.push(current)
			const face = faces[current]
			for (let i = 0; i < 3; i++) {
				const a = face[i]
				const b = face[(i + 1) % 3]
				const key = a < b ? `${a}-${b}` : `${b}-${a}`
				for (const other of edgeFaces.get(key) ?? []) {
					if (visited[other]) continue
					visited[other] = 1
					stack.push(other)
				}
			}
		}
		const first = faces[component[0]]
		const refRaw = vectors[first[0]]
		const ref: V3 = [refRaw[0], refRaw[1], refRaw[2]]
		let signedVolume = 0
		let touchesBoundary = false
		for (const faceIndex of component) {
			if (boundaryFaces.has(faceIndex)) touchesBoundary = true
			const face = faces[faceIndex]
			const v1 = vectors[face[0]]
			const v2 = vectors[face[1]]
			const v3 = vectors[face[2]]
			const a: V3 = [v1[0] - ref[0], v1[1] - ref[1], v1[2] - ref[2]]
			const b: V3 = [v2[0] - ref[0], v2[1] - ref[1], v2[2] - ref[2]]
			const c: V3 = [v3[0] - ref[0], v3[1] - ref[1], v3[2] - ref[2]]
			signedVolume +=
				(a[0] * (b[1] * c[2] - b[2] * c[1]) +
					a[1] * (b[2] * c[0] - b[0] * c[2]) +
					a[2] * (b[0] * c[1] - b[1] * c[0])) /
				6
		}
		summaries.push({ signedVolume, touchesBoundary })
	}
	return summaries
}

interface HostSummary {
	readonly faceCount: number
	readonly vertexCount: number
	readonly stats: GeometryStats
	readonly componentVolumes: number[]
	readonly closedConsistent: boolean
}

const hostSummaryCache = new WeakMap<object, HostSummary>()

function getHostSummary(host: AMesh): HostSummary {
	const cached = hostSummaryCache.get(host)
	if (
		cached &&
		cached.faceCount === host.faces.length &&
		cached.vertexCount === host.vectors.length
	)
		return cached
	const stats = analyzeGeometry(host, { diagnostics: 'silent' })
	const closedConsistent =
		stats.isWatertight &&
		stats.isManifold &&
		stats.isConsistentOrientation &&
		stats.invalidIndices === 0 &&
		stats.nonFiniteVertices === 0 &&
		stats.degenerateFaces === 0 &&
		host.faces.length > 0
	const componentVolumes = closedConsistent
		? componentSummaries(host).map((component) => component.signedVolume)
		: []
	const summary: HostSummary = {
		faceCount: host.faces.length,
		vertexCount: host.vectors.length,
		stats,
		componentVolumes,
		closedConsistent,
	}
	hostSummaryCache.set(host, summary)
	return summary
}

function validateFullResult(hostSummary: HostSummary, result: AMesh): string | null {
	const stats = analyzeGeometry(result, { diagnostics: 'silent' })
	const hostStats = hostSummary.stats
	if (stats.invalidIndices > 0)
		return `result has ${stats.invalidIndices} face(s) with invalid indices`
	if (stats.nonFiniteVertices > 0)
		return `result has ${stats.nonFiniteVertices} non-finite vertex(es)`
	if (hostStats.degenerateFaces === 0 && stats.degenerateFaces > 0)
		return `result has ${stats.degenerateFaces} degenerate face(s)`
	if (hostStats.isWatertight && !stats.isWatertight)
		return `result is not watertight (${stats.boundaryEdges} boundary edge(s))`
	if (hostStats.isManifold && !stats.isManifold)
		return `result is not manifold (${stats.nonManifoldEdges} non-manifold edge(s))`
	if (hostStats.isConsistentOrientation && !stats.isConsistentOrientation)
		return 'result has inconsistent face orientation'
	if (hostSummary.closedConsistent) {
		if (!(stats.signedVolume > 0))
			return `result has non-positive signed volume (${stats.signedVolume})`
		const components = componentSummaries(result)
		if (components.length === 0) return 'result has no connected components'
		const hostAllPositive =
			hostSummary.componentVolumes.length > 0 &&
			hostSummary.componentVolumes.every((volume) => volume > 0)
		if (hostAllPositive) {
			const inverted = components.find((component) => !(component.signedVolume > 0))
			if (inverted)
				return `result has a component with non-positive signed volume (${inverted.signedVolume})`
		} else {
			const expectedSigns = hostSummary.componentVolumes
				.map((volume) => Math.sign(volume))
				.sort()
				.join(',')
			const actualSigns = components
				.map((component) => Math.sign(component.signedVolume))
				.sort()
				.join(',')
			if (actualSigns !== expectedSigns)
				return `result component orientation signs (${actualSigns}) do not match host (${expectedSigns})`
		}
	}
	return null
}

function validateLocalResult(output: AMesh): string | null {
	// The untouched host surface was already valid and the locked seam keeps
	// its winding: validate only the replacement patch. Directed boundary
	// matching (checked before merge) ties the patch to the host orientation,
	// so local manifold/orientation and detached-component volume checks cover
	// the merged result without rescanning distant geometry.
	const stats = analyzeGeometry(output, { diagnostics: 'silent' })
	if (stats.invalidIndices > 0)
		return `result has ${stats.invalidIndices} face(s) with invalid indices`
	if (stats.nonFiniteVertices > 0)
		return `result has ${stats.nonFiniteVertices} non-finite vertex(es)`
	if (stats.degenerateFaces > 0) return `result has ${stats.degenerateFaces} degenerate face(s)`
	if (!stats.isManifold)
		return `result is not manifold (${stats.nonManifoldEdges} non-manifold edge(s))`
	if (!stats.isConsistentOrientation) return 'result has inconsistent face orientation'
	for (const component of componentSummaries(output)) {
		if (component.touchesBoundary) continue
		if (!(component.signedVolume > 0))
			return `result has a disconnected component with non-positive signed volume (${component.signedVolume})`
	}
	return null
}

interface MergeResult {
	readonly mesh: MeshBase
	readonly preservedFaces: number
	readonly preservedVertices: number
}

function mergeOutput(
	host: AMesh,
	region: Set<number>,
	info: PatchInfo,
	output: AMesh,
	tolerance: number
): MergeResult {
	const hostVecs = host.vectors
	const keptFaces: [number, number, number][] = []
	const keptHostVertices = new Set<number>()
	for (let faceIndex = 0; faceIndex < host.faces.length; faceIndex++) {
		if (region.has(faceIndex)) continue
		const face = host.faces[faceIndex]
		keptFaces.push([face[0], face[1], face[2]])
		for (const index of face) keptHostVertices.add(index)
	}
	const preservedVertices = keptHostVertices.size
	for (const sample of info.boundary) keptHostVertices.add(sample.originalIndex)

	const oldToNew = new Map<number, number>()
	const resultVectors: Vector3[] = []
	const addOldVertex = (hostIndex: number): number => {
		const existing = oldToNew.get(hostIndex)
		if (existing !== undefined) return existing
		const next = resultVectors.length
		const v = hostVecs[hostIndex]
		resultVectors.push(new Vector3(v[0], v[1], v[2]))
		oldToNew.set(hostIndex, next)
		return next
	}
	for (const hostIndex of [...keptHostVertices].sort((a, b) => a - b)) addOldVertex(hostIndex)

	const resultFaces: [number, number, number][] = []
	for (const face of keptFaces)
		resultFaces.push([
			oldToNew.get(face[0]) as number,
			oldToNew.get(face[1]) as number,
			oldToNew.get(face[2]) as number,
		])

	const outputVecs = output.vectors
	const outputToNew = new Map<number, number>()
	const mapOutputVertex = (outputIndex: number): number => {
		const existing = outputToNew.get(outputIndex)
		if (existing !== undefined) return existing
		const rawPoint = outputVecs[outputIndex]
		const point: V3 = [rawPoint[0], rawPoint[1], rawPoint[2]]
		for (const sample of info.boundary) {
			if (dist(point, sample.point) <= tolerance) {
				const mapped = oldToNew.get(sample.originalIndex) as number
				outputToNew.set(outputIndex, mapped)
				return mapped
			}
		}
		const next = resultVectors.length
		resultVectors.push(new Vector3(point[0], point[1], point[2]))
		outputToNew.set(outputIndex, next)
		return next
	}
	for (const face of output.faces)
		resultFaces.push([mapOutputVertex(face[0]), mapOutputVertex(face[1]), mapOutputVertex(face[2])])
	return {
		mesh: MeshBase.preservingTopology(resultFaces, resultVectors),
		preservedFaces: keptFaces.length,
		preservedVertices,
	}
}

/**
 * Lazy merged mesh for a local edit: the compute path validates the patch and
 * builds the report from region-sized work only. Full host faces/vectors are
 * assembled on first access (and cached), keeping local compute independent of
 * distant geometry while still returning the complete result mesh.
 */
interface LocalEditedMeshHandle {
	readonly mesh: MeshBase
	materialize(): MergeResult
}

function createLocalEditedMesh(
	host: AMesh,
	region: Set<number>,
	info: PatchInfo,
	output: AMesh,
	tolerance: number
): LocalEditedMeshHandle {
	let merged: MergeResult | undefined
	const materialize = (): MergeResult => {
		if (merged === undefined) merged = mergeOutput(host, region, info, output, tolerance)
		return merged
	}
	const mesh = Object.create(MeshBase.prototype) as MeshBase
	Object.defineProperty(mesh, 'faces', {
		enumerable: true,
		configurable: true,
		get: () => materialize().mesh.faces,
	})
	Object.defineProperty(mesh, 'vectors', {
		enumerable: true,
		configurable: true,
		get: () => materialize().mesh.vectors,
	})
	return { mesh, materialize }
}

function selectionCount(mesh: AMesh): number {
	return getMeshSelectionMetadata(mesh)?.handles.length ?? 0
}

function copySelections(host: AMesh, result: MeshBase, step: Record<string, unknown>): void {
	copyMeshSelectionMetadata(host, result, { operation: 'localMeshEdit', ...step })
}

function baseReport(
	host: AMesh,
	region: readonly number[],
	tolerance: number,
	boundaryVertices: number,
	selections: number,
	metrics?: { readonly preservedFaces: number; readonly preservedVertices: number }
): Omit<
	LocalMeshEditReport,
	'ok' | 'status' | 'scope' | 'fallback' | 'expansions' | 'expanded' | 'message'
> {
	const dirty = [...region].sort((a, b) => a - b)
	let preservedFaces = host.faces.length - dirty.length
	let preservedVertices = 0
	if (metrics) {
		preservedFaces = metrics.preservedFaces
		preservedVertices = metrics.preservedVertices
	} else if (dirty.length < host.faces.length) {
		const dirtySet = new Set(dirty)
		const keptVertices = new Set<number>()
		for (let index = 0; index < host.faces.length; index++) {
			if (dirtySet.has(index)) continue
			for (const vertex of host.faces[index]) keptVertices.add(vertex)
		}
		preservedVertices = keptVertices.size
	}
	return {
		dirtyFaces: dirty,
		dirtyFaceCount: dirty.length,
		replacedFaces: dirty.length,
		preservedFaces,
		preservedVertices,
		boundaryVertices,
		preservedSelections: selections,
		tolerance,
	}
}

function failureResult(
	host: AMesh,
	region: readonly number[],
	tolerance: number,
	boundaryVertices: number,
	selections: number,
	status: 'invalid' | 'unresolved',
	message: string,
	expansions: number,
	fallback: LocalMeshEditFallback | null = null
): LocalMeshEditResult {
	const fullRegion = region.length === host.faces.length
	return {
		report: {
			ok: false,
			status,
			scope: fallback || fullRegion ? 'full-mesh' : expansions > 0 ? 'expanded' : 'local',
			fallback,
			...baseReport(host, region, tolerance, boundaryVertices, selections),
			expansions,
			expanded: expansions > 0,
			message,
		},
	}
}

function normalizeOutput(value: LocalMeshEditFeatureResult): AMesh | null {
	if (isMeshLike(value)) return value
	if (value && typeof value === 'object' && 'mesh' in (value as LocalMeshEditOutput))
		return (value as LocalMeshEditOutput).mesh
	return null
}

/**
 * Rebuild only the region affected by a feature edit. Dependencies seed the
 * dirty face set; the region expands through face adjacency until the returned
 * replacement patch preserves every locked boundary edge, then the patch is
 * stitched into the original mesh so untouched faces, vertex coordinates and
 * persistent selections survive. If dependencies cannot prove locality or the
 * boundary must change beyond the whole mesh, the operation explicitly falls
 * back to a validated full rebuild and reports that fallback scope.
 */
export async function localMeshEditBase(
	inputOptions: LocalMeshEditOptions
): Promise<LocalMeshEditResult> {
	if (!inputOptions || typeof inputOptions !== 'object' || Array.isArray(inputOptions))
		throw new Error('localMeshEdit: options must be an object { host, dependencies, edit }')
	const host = inputOptions.host
	if (!isMeshLike(host))
		throw new Error('localMeshEdit: host must be a mesh with vectors and faces')
	if (inputOptions.dependencies === undefined)
		throw new Error('localMeshEdit: dependencies are required (faces, selection or predicate)')
	if (typeof inputOptions.edit !== 'function')
		throw new Error('localMeshEdit: edit must be a callback returning a replacement patch mesh')
	if (inputOptions.rebuild !== undefined && typeof inputOptions.rebuild !== 'function')
		throw new Error('localMeshEdit: rebuild must be a callback returning a full mesh')
	const tolerance = resolveTolerance(host, inputOptions.tolerance)
	const maxExpansion = validateMaxExpansion(inputOptions.maxExpansion)
	const validate = inputOptions.validate ?? true
	const selections = selectionCount(host)
	let lazyAdjacency: Adjacency | undefined
	const getAdjacency = (): Adjacency => {
		if (lazyAdjacency === undefined) lazyAdjacency = buildAdjacency(host)
		return lazyAdjacency
	}
	let hostSummary: HostSummary | undefined
	const getSummary = (): HostSummary => {
		if (hostSummary === undefined) hostSummary = getHostSummary(host)
		return hostSummary
	}

	const attemptFull = async (
		reason: string,
		initialExpansions: number,
		dependencyFaces: readonly number[]
	): Promise<LocalMeshEditResult> => {
		const fullRegion = new Set<number>(host.faces.map((_, index) => index))
		if (inputOptions.rebuild) {
			let rebuilt: AMesh
			try {
				rebuilt = await inputOptions.rebuild({
					host,
					dependencies: inputOptions.dependencies,
					reason,
					tolerance,
				})
			} catch (error) {
				return failureResult(
					host,
					[...fullRegion],
					tolerance,
					0,
					selections,
					'unresolved',
					`localMeshEdit: rebuild failed: ${error instanceof Error ? error.message : String(error)}`,
					initialExpansions,
					{ scope: 'validated-rebuild', reason }
				)
			}
			const basic = validateOutputBasic(rebuilt, 'localMeshEdit: rebuild')
			if (basic)
				return failureResult(
					host,
					[...fullRegion],
					tolerance,
					0,
					selections,
					'invalid',
					basic,
					initialExpansions,
					{ scope: 'validated-rebuild', reason }
				)
			const merged = MeshBase.preservingTopology(
				rebuilt.faces.map((face) => [face[0], face[1], face[2]] as [number, number, number]),
				rebuilt.vectors.map((v) => new Vector3(v[0], v[1], v[2]))
			)
			if (validate) {
				const validation = validateFullResult(getSummary(), merged)
				if (validation)
					return failureResult(
						host,
						[...fullRegion],
						tolerance,
						fullRegion.size > 0 ? collectBoundaryEdges(host).length * 2 : 0,
						selections,
						'invalid',
						`localMeshEdit: rebuilt mesh failed validation: ${validation}`,
						initialExpansions,
						{ scope: 'validated-rebuild', reason }
					)
			}
			copySelections(host, merged, { scope: 'full-mesh', fallback: 'validated-rebuild' })
			return {
				mesh: merged,
				report: {
					ok: true,
					status: 'rebuilt',
					scope: 'full-mesh',
					fallback: { scope: 'validated-rebuild', reason },
					...baseReport(host, [...fullRegion], tolerance, 0, selections, {
						preservedFaces: 0,
						preservedVertices: 0,
					}),
					expansions: initialExpansions,
					expanded: initialExpansions > 0,
					message: `rebuilt whole mesh (${reason})`,
				},
			}
		}
		const info = buildPatchInfo(host, fullRegion)
		let output: AMesh | null
		try {
			output = normalizeOutput(
				await inputOptions.edit({
					host,
					patch: info.patch,
					localFaces: info.localFaces,
					faces: info.faces,
					localToHostVertex: info.localToHostVertex,
					boundary: info.boundary,
					boundaryEdges: info.boundaryEdges,
					dependencyFaces,
					expansions: initialExpansions,
					scope: 'full-mesh',
					tolerance,
				})
			)
		} catch (error) {
			return failureResult(
				host,
				info.faces,
				tolerance,
				info.boundary.length,
				selections,
				'unresolved',
				`localMeshEdit: full fallback failed: ${error instanceof Error ? error.message : String(error)}`,
				initialExpansions,
				{ scope: 'full-mesh', reason }
			)
		}
		if (!output)
			return failureResult(
				host,
				info.faces,
				tolerance,
				info.boundary.length,
				selections,
				'invalid',
				'localMeshEdit: edit must return a mesh with vectors and faces (or { mesh })',
				initialExpansions,
				{ scope: 'full-mesh', reason }
			)
		const basic = validateOutputBasic(output, 'localMeshEdit: edit')
		if (basic)
			return failureResult(
				host,
				info.faces,
				tolerance,
				info.boundary.length,
				selections,
				'invalid',
				basic,
				initialExpansions,
				{ scope: 'full-mesh', reason }
			)
		if (!boundaryMatches(info.boundaryEdges, output, tolerance))
			return failureResult(
				host,
				info.faces,
				tolerance,
				info.boundary.length,
				selections,
				'invalid',
				'localMeshEdit: full fallback crossed the locked mesh boundary',
				initialExpansions,
				{ scope: 'full-mesh', reason }
			)
		const mergedResult = mergeOutput(host, fullRegion, info, output, tolerance)
		const merged = mergedResult.mesh
		if (validate) {
			const validation = validateFullResult(getSummary(), merged)
			if (validation)
				return failureResult(
					host,
					info.faces,
					tolerance,
					info.boundary.length,
					selections,
					'invalid',
					`localMeshEdit: rebuilt mesh failed validation: ${validation}`,
					initialExpansions,
					{ scope: 'full-mesh', reason }
				)
		}
		copySelections(host, merged, { scope: 'full-mesh', fallback: 'full-mesh' })
		return {
			mesh: merged,
			report: {
				ok: true,
				status: 'rebuilt',
				scope: 'full-mesh',
				fallback: { scope: 'full-mesh', reason },
				...baseReport(host, info.faces, tolerance, info.boundary.length, selections, {
					preservedFaces: mergedResult.preservedFaces,
					preservedVertices: mergedResult.preservedVertices,
				}),
				expansions: initialExpansions,
				expanded: initialExpansions > 0,
				message: `rebuilt whole mesh (${reason})`,
			},
		}
	}

	const resolved = resolveDependencies(host, inputOptions.dependencies)
	if (!resolved.ok) {
		const reason = `dependencies could not prove locality: ${resolved.reason}`
		return attemptFull(reason, 0, [])
	}

	const dependencyFaces = resolved.faces
	let region = new Set<number>(dependencyFaces)
	let expansions = 0

	while (true) {
		const info = buildPatchInfo(host, region)
		const scope: LocalMeshEditContext['scope'] =
			region.size === host.faces.length ? 'full-mesh' : expansions > 0 ? 'expanded' : 'local'
		let output: AMesh | null
		try {
			output = normalizeOutput(
				await inputOptions.edit({
					host,
					patch: info.patch,
					localFaces: info.localFaces,
					faces: info.faces,
					localToHostVertex: info.localToHostVertex,
					boundary: info.boundary,
					boundaryEdges: info.boundaryEdges,
					dependencyFaces,
					expansions,
					scope,
					tolerance,
				})
			)
		} catch (error) {
			return failureResult(
				host,
				info.faces,
				tolerance,
				info.boundary.length,
				selections,
				'unresolved',
				`localMeshEdit: edit failed: ${error instanceof Error ? error.message : String(error)}`,
				expansions
			)
		}
		if (!output)
			return failureResult(
				host,
				info.faces,
				tolerance,
				info.boundary.length,
				selections,
				'invalid',
				'localMeshEdit: edit must return a mesh with vectors and faces (or { mesh })',
				expansions
			)
		const basic = validateOutputBasic(output, 'localMeshEdit: edit')
		if (basic)
			return failureResult(
				host,
				info.faces,
				tolerance,
				info.boundary.length,
				selections,
				'invalid',
				basic,
				expansions
			)
		if (!boundaryMatches(info.boundaryEdges, output, tolerance)) {
			const canExpand =
				expansions < maxExpansion && (region.size < host.faces.length || host.faces.length === 0)
			if (canExpand) {
				const next = expandRegion(region, getAdjacency())
				if (next.size > region.size) {
					region = next
					expansions++
					continue
				}
			}
			return attemptFull(
				`edit crossed the original dirty boundary after ${expansions} expansion(s)`,
				expansions,
				dependencyFaces
			)
		}
		if (region.size < host.faces.length) {
			if (validate) {
				const validation = validateLocalResult(output)
				if (validation)
					return attemptFull(
						`local result failed validation (${validation})`,
						expansions,
						dependencyFaces
					)
			}
			const lazy = createLocalEditedMesh(host, region, info, output, tolerance)
			copySelections(host, lazy.mesh, { scope, expansions })
			const base = baseReport(host, info.faces, tolerance, info.boundary.length, selections, {
				preservedFaces: host.faces.length - region.size,
				preservedVertices: 0,
			})
			const report = {
				ok: true,
				status: 'applied',
				scope,
				fallback: null,
				...base,
				expansions,
				expanded: expansions > 0,
				message: `rebuilt ${info.faces.length} face(s) in the ${scope === 'expanded' ? `expanded ${expansions}-ring` : 'local'} region`,
			} as LocalMeshEditReport
			Object.defineProperty(report, 'preservedVertices', {
				enumerable: true,
				configurable: true,
				get: () => lazy.materialize().preservedVertices,
			})
			return { mesh: lazy.mesh, report }
		}
		const mergedResult = mergeOutput(host, region, info, output, tolerance)
		const merged = mergedResult.mesh
		if (validate) {
			const validation = validateFullResult(getSummary(), merged)
			if (validation)
				return failureResult(
					host,
					info.faces,
					tolerance,
					info.boundary.length,
					selections,
					'invalid',
					`localMeshEdit: result failed validation: ${validation}`,
					expansions
				)
		}
		copySelections(host, merged, {
			scope,
			expansions,
		})
		return {
			mesh: merged,
			report: {
				ok: true,
				status: 'applied',
				scope,
				fallback: null,
				...baseReport(host, info.faces, tolerance, info.boundary.length, selections, {
					preservedFaces: mergedResult.preservedFaces,
					preservedVertices: mergedResult.preservedVertices,
				}),
				expansions,
				expanded: expansions > 0,
				message: `rebuilt ${info.faces.length} face(s) in the full-mesh region`,
			},
		}
	}
}
