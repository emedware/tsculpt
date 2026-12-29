import { computedRegistry, createDerivedComputation } from './computed'
import type { Computable, Computed } from './computed/types'
import type { Vec3Input } from './local-coordinate-frames'
import {
	addSelectionHandle,
	createSelectionSourceId,
	getMeshSelectionMetadata,
} from './selection-metadata'
import type { AMesh } from './types/mesh'

export type Vec3Tuple = [number, number, number]
export type SelectionKind = 'face' | 'edge' | 'vertex'
export type SelectionStatus = 'resolved' | 'ambiguous' | 'lost'

export interface SelectionLineageStep {
	readonly operation: string
	readonly [key: string]: unknown
}

export interface FaceSnapshot {
	readonly kind: 'face'
	readonly faces: readonly number[]
	readonly triangles: readonly (readonly [Vec3Tuple, Vec3Tuple, Vec3Tuple])[]
	readonly normals: readonly Vec3Tuple[]
	readonly centroids: readonly Vec3Tuple[]
	readonly areas: readonly number[]
}

export interface EdgeLoopSnapshot {
	readonly vertices: readonly number[]
	readonly points: readonly Vec3Tuple[]
	readonly edges: readonly (readonly [number, number])[]
	readonly closed: boolean
	readonly normal: Vec3Tuple
	readonly centroid: Vec3Tuple
	readonly perimeter: number
	readonly area: number
}

export interface EdgeSnapshot {
	readonly kind: 'edge'
	readonly edges: readonly (readonly [number, number])[]
	readonly segments: readonly (readonly [Vec3Tuple, Vec3Tuple])[]
	readonly loop?: EdgeLoopSnapshot
}

export interface VertexSnapshot {
	readonly kind: 'vertex'
	readonly vertices: readonly number[]
	readonly points: readonly Vec3Tuple[]
}

export type SelectionSnapshot = FaceSnapshot | EdgeSnapshot | VertexSnapshot

export interface SelectionHandle {
	readonly id: string
	readonly name: string
	readonly kind: SelectionKind
	readonly sourceId: string
	readonly lineage: readonly SelectionLineageStep[]
	readonly snapshot: SelectionSnapshot
	readonly tolerance: number
	readonly metadata?: Readonly<Record<string, unknown>>
}

export interface SelectionCandidate {
	readonly kind: SelectionKind
	readonly faces?: readonly number[]
	readonly edges?: readonly (readonly [number, number])[]
	readonly vertices?: readonly number[]
	readonly points?: readonly Vec3Tuple[]
	readonly loop?: boolean
	readonly closed?: boolean
	readonly normal?: Vec3Tuple
	readonly centroid?: Vec3Tuple
	readonly score?: number
	readonly distance?: number
	readonly sourceIndex?: number
}

export interface SelectionResult {
	readonly status: SelectionStatus
	readonly handle: SelectionHandle
	readonly name: string
	readonly kind: SelectionKind
	readonly tolerance: number
	readonly candidates: readonly SelectionCandidate[]
	readonly faces: readonly number[]
	readonly edges: readonly (readonly [number, number])[]
	readonly vertices: readonly number[]
	readonly points: readonly Vec3Tuple[]
	readonly loop?: boolean
	readonly closed?: boolean
	readonly lineage: readonly SelectionLineageStep[]
	readonly message: string
}

export type EdgeRef =
	| readonly [number, number]
	| { readonly a: number; readonly b: number }
	| { readonly endpoints: readonly [number, number] }

export interface FaceSelectionInfo {
	readonly index: number
	readonly indices: readonly [number, number, number]
	readonly points: readonly [Vec3Tuple, Vec3Tuple, Vec3Tuple]
	readonly normal: Vec3Tuple
	readonly centroid: Vec3Tuple
	readonly area: number
}

export interface EdgeSelectionInfo {
	readonly index: number
	readonly a: number
	readonly b: number
	readonly endpoints: readonly [number, number]
	readonly points: readonly [Vec3Tuple, Vec3Tuple]
	readonly midpoint: Vec3Tuple
	readonly length: number
	readonly faces: readonly number[]
}

export interface VertexSelectionInfo {
	readonly index: number
	readonly point: Vec3Tuple
}

export interface SelectionCriteriaBase {
	readonly tolerance?: number
}

export interface FaceSelectionCriteria extends SelectionCriteriaBase {
	readonly kind: 'face'
	readonly index?: number
	readonly indices?: readonly number[]
	readonly at?: Vec3Input
	readonly normal?: Vec3Input
	readonly predicate?: (face: FaceSelectionInfo) => boolean
}

export interface EdgeSelectionCriteria extends SelectionCriteriaBase {
	readonly kind: 'edge'
	readonly edges?: readonly EdgeRef[]
	readonly at?: Vec3Input
	readonly normal?: Vec3Input
	readonly loop?: boolean
	readonly predicate?: (edge: EdgeSelectionInfo) => boolean
}

export interface VertexSelectionCriteria extends SelectionCriteriaBase {
	readonly kind: 'vertex'
	readonly index?: number
	readonly indices?: readonly number[]
	readonly at?: Vec3Input
	readonly predicate?: (vertex: VertexSelectionInfo) => boolean
}

export type SelectionCriteria =
	| FaceSelectionCriteria
	| EdgeSelectionCriteria
	| VertexSelectionCriteria

export interface SelectionOptions {
	readonly tolerance?: number
	readonly metadata?: Readonly<Record<string, unknown>>
}

export interface ResolveSelectionOptions {
	readonly tolerance?: number
}

export const DEFAULT_SELECTION_TOLERANCE = 1e-6

interface MeshEdge {
	readonly index: number
	readonly a: number
	readonly b: number
	readonly key: string
	readonly faces: number[]
	readonly points: readonly [Vec3Tuple, Vec3Tuple]
	readonly midpoint: Vec3Tuple
	readonly length: number
}

interface LoopInfo {
	readonly vertices: number[]
	readonly points: Vec3Tuple[]
	readonly edges: [number, number][]
	readonly edgeKeys: string[]
	readonly closed: boolean
	readonly normal: Vec3Tuple
	readonly centroid: Vec3Tuple
	readonly perimeter: number
	readonly area: number
}

function toVec3(value: Vec3Input, label: string): Vec3Tuple {
	const raw = Array.isArray(value)
		? [value[0], value[1], value[2]]
		: [(value as { x?: number })?.x, (value as { y?: number })?.y, (value as { z?: number })?.z]
	if (
		!raw ||
		raw.length !== 3 ||
		!raw.every((component) => typeof component === 'number' && Number.isFinite(component))
	)
		throw new Error(`${label} must have finite components`)
	if (Array.isArray(value) && (value as readonly unknown[]).length !== 3)
		throw new Error(`${label} must have finite components`)
	return raw as Vec3Tuple
}

function sub(a: Vec3Tuple, b: Vec3Tuple): Vec3Tuple {
	return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

function add(a: Vec3Tuple, b: Vec3Tuple): Vec3Tuple {
	return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}

function scale(a: Vec3Tuple, factor: number): Vec3Tuple {
	return [a[0] * factor, a[1] * factor, a[2] * factor]
}

function dot(a: Vec3Tuple, b: Vec3Tuple): number {
	return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

function cross(a: Vec3Tuple, b: Vec3Tuple): Vec3Tuple {
	return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

function length(a: Vec3Tuple): number {
	return Math.hypot(a[0], a[1], a[2])
}

function normalize(a: Vec3Tuple): Vec3Tuple {
	const len = length(a)
	return len > 0 ? [a[0] / len, a[1] / len, a[2] / len] : [0, 0, 0]
}

function distance(a: Vec3Tuple, b: Vec3Tuple): number {
	return length(sub(a, b))
}

function average(points: readonly Vec3Tuple[]): Vec3Tuple {
	if (points.length === 0) return [0, 0, 0]
	const sum = points.reduce<Vec3Tuple>(
		(acc, point) => [acc[0] + point[0], acc[1] + point[1], acc[2] + point[2]],
		[0, 0, 0]
	)
	return [sum[0] / points.length, sum[1] / points.length, sum[2] / points.length]
}

function faceNormal(a: Vec3Tuple, b: Vec3Tuple, c: Vec3Tuple): Vec3Tuple {
	return normalize(cross(sub(b, a), sub(c, a)))
}

function faceCentroid(a: Vec3Tuple, b: Vec3Tuple, c: Vec3Tuple): Vec3Tuple {
	return [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3]
}

function faceArea(a: Vec3Tuple, b: Vec3Tuple, c: Vec3Tuple): number {
	return length(cross(sub(b, a), sub(c, a))) / 2
}

function newellVector(points: readonly Vec3Tuple[]): Vec3Tuple {
	let nx = 0
	let ny = 0
	let nz = 0
	for (let i = 0; i < points.length; i++) {
		const current = points[i]
		const next = points[(i + 1) % points.length]
		nx += (current[1] - next[1]) * (current[2] + next[2])
		ny += (current[2] - next[2]) * (current[0] + next[0])
		nz += (current[0] - next[0]) * (current[1] + next[1])
	}
	return [nx, ny, nz]
}

function newellNormal(points: readonly Vec3Tuple[]): Vec3Tuple {
	return normalize(newellVector(points))
}

function newellArea(points: readonly Vec3Tuple[]): number {
	return length(newellVector(points)) / 2
}

function loopPerimeter(points: readonly Vec3Tuple[], closed: boolean): number {
	let perimeter = 0
	for (let i = 0; i + 1 < points.length; i++) perimeter += distance(points[i + 1], points[i])
	if (closed && points.length > 1) perimeter += distance(points[0], points[points.length - 1])
	return perimeter
}

function pointSegmentDistance(point: Vec3Tuple, a: Vec3Tuple, b: Vec3Tuple): number {
	const ab = sub(b, a)
	const lenSq = dot(ab, ab)
	if (!(lenSq > 0)) return distance(point, a)
	const t = Math.max(0, Math.min(1, dot(sub(point, a), ab) / lenSq))
	return distance(point, add(a, scale(ab, t)))
}

function pointOnSegment(
	point: Vec3Tuple,
	a: Vec3Tuple,
	b: Vec3Tuple,
	tolerance: number
): { on: boolean; t: number } {
	const ab = sub(b, a)
	const lenSq = dot(ab, ab)
	if (!(lenSq > 0)) return { on: distance(point, a) <= tolerance, t: 0 }
	const t = dot(sub(point, a), ab) / lenSq
	const len = Math.sqrt(lenSq)
	const slack = tolerance / len
	if (t < -slack || t > 1 + slack) return { on: false, t }
	const projection = add(a, scale(ab, Math.max(0, Math.min(1, t))))
	return { on: distance(point, projection) <= tolerance, t }
}

function pointInTriangle(
	point: Vec3Tuple,
	a: Vec3Tuple,
	b: Vec3Tuple,
	c: Vec3Tuple,
	tolerance: number
): boolean {
	const v0 = sub(c, a)
	const v1 = sub(b, a)
	const v2 = sub(point, a)
	const dot00 = dot(v0, v0)
	const dot01 = dot(v0, v1)
	const dot02 = dot(v0, v2)
	const dot11 = dot(v1, v1)
	const dot12 = dot(v1, v2)
	const denom = dot00 * dot11 - dot01 * dot01
	if (!(Math.abs(denom) > 0)) return false
	const u = (dot11 * dot02 - dot01 * dot12) / denom
	const v = (dot00 * dot12 - dot01 * dot02) / denom
	const edgeScale = Math.max(Math.sqrt(dot00), Math.sqrt(dot11), distance(b, c), 1e-12)
	const baryTol = Math.max(1e-6, tolerance / edgeScale)
	return u >= -baryTol && v >= -baryTol && u + v <= 1 + baryTol
}

function edgeKey(a: number, b: number): string {
	return a < b ? `${a}:${b}` : `${b}:${a}`
}

function canonicalEdge(a: number, b: number): [number, number] {
	return a < b ? [a, b] : [b, a]
}

function meshPoint(mesh: AMesh, index: number): Vec3Tuple {
	const point = mesh.vectors[index]
	if (!point) throw new Error(`selection: vertex index ${index} is out of range`)
	return [point[0], point[1], point[2]]
}

function buildFaceInfos(mesh: AMesh): FaceSelectionInfo[] {
	return mesh.faces.map((face, index) => {
		const indices: [number, number, number] = [face[0], face[1], face[2]]
		const points: [Vec3Tuple, Vec3Tuple, Vec3Tuple] = [
			meshPoint(mesh, face[0]),
			meshPoint(mesh, face[1]),
			meshPoint(mesh, face[2]),
		]
		return {
			index,
			indices,
			points,
			normal: faceNormal(points[0], points[1], points[2]),
			centroid: faceCentroid(points[0], points[1], points[2]),
			area: faceArea(points[0], points[1], points[2]),
		}
	})
}

function buildVertexInfos(mesh: AMesh): VertexSelectionInfo[] {
	return mesh.vectors.map((point, index) => ({
		index,
		point: [point[0], point[1], point[2]],
	}))
}

function buildEdgeTable(mesh: AMesh): MeshEdge[] {
	const byKey = new Map<string, MeshEdge>()
	for (let faceIndex = 0; faceIndex < mesh.faces.length; faceIndex++) {
		const face = mesh.faces[faceIndex]
		for (let i = 0; i < 3; i++) {
			const a = face[i]
			const b = face[(i + 1) % 3]
			const key = edgeKey(a, b)
			let edge = byKey.get(key)
			if (!edge) {
				const pa = meshPoint(mesh, a)
				const pb = meshPoint(mesh, b)
				edge = {
					index: byKey.size,
					a,
					b,
					key,
					faces: [faceIndex],
					points: [pa, pb],
					midpoint: [(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2, (pa[2] + pb[2]) / 2],
					length: distance(pa, pb),
				}
				byKey.set(key, edge)
			} else if (!edge.faces.includes(faceIndex)) {
				edge.faces.push(faceIndex)
			}
		}
	}
	return [...byKey.values()]
}

function edgeInfo(edge: MeshEdge): EdgeSelectionInfo {
	return {
		index: edge.index,
		a: edge.a,
		b: edge.b,
		endpoints: [edge.a, edge.b],
		points: edge.points,
		midpoint: edge.midpoint,
		length: edge.length,
		faces: edge.faces,
	}
}

function normalizeEdgeRef(ref: EdgeRef): [number, number] {
	if (Array.isArray(ref)) {
		if (ref.length !== 2) throw new Error('selection: edge reference must have two endpoints')
		return [ref[0], ref[1]]
	}
	if (ref && typeof ref === 'object' && 'a' in ref && 'b' in ref) return [ref.a, ref.b]
	if (ref && typeof ref === 'object' && 'endpoints' in ref) {
		const endpoints = ref.endpoints
		if (!Array.isArray(endpoints) || endpoints.length !== 2)
			throw new Error('selection: edge reference must have two endpoints')
		return [endpoints[0], endpoints[1]]
	}
	throw new Error('selection: invalid edge reference')
}

function traceBoundaryLoops(
	mesh: AMesh,
	boundary: readonly { a: number; b: number; key: string }[],
	normalHint?: Vec3Tuple
): LoopInfo[] {
	const adjacency = new Map<number, number[]>()
	for (let i = 0; i < boundary.length; i++) {
		const edge = boundary[i]
		for (const vertex of [edge.a, edge.b]) {
			const list = adjacency.get(vertex)
			if (list) list.push(i)
			else adjacency.set(vertex, [i])
		}
	}
	const visited = new Set<number>()
	const loops: LoopInfo[] = []
	for (let startEdge = 0; startEdge < boundary.length; startEdge++) {
		if (visited.has(startEdge)) continue
		const first = boundary[startEdge]
		visited.add(startEdge)
		const start = first.a
		let current = first.b
		const vertices = [start, current]
		let closed = false
		while (true) {
			const candidates = (adjacency.get(current) ?? []).filter((index) => !visited.has(index))
			if (candidates.length === 0) break
			const nextIndex = candidates[0]
			visited.add(nextIndex)
			const nextEdge = boundary[nextIndex]
			const nextVertex = nextEdge.a === current ? nextEdge.b : nextEdge.a
			if (nextVertex === start) {
				closed = true
				break
			}
			vertices.push(nextVertex)
			current = nextVertex
		}
		if (vertices.length < 2) continue
		const points = vertices.map((index) => meshPoint(mesh, index))
		let normal = newellNormal(points)
		if (normalHint && length(normalHint) > 0) {
			if (length(normal) === 0 || dot(normal, normalHint) < 0) {
				vertices.reverse()
				points.reverse()
				normal = newellNormal(points)
			}
			if (length(normal) === 0 || dot(normal, normalHint) < 0) normal = normalHint
		} else if (length(normal) === 0) {
			normal = [0, 0, 0]
		}
		const edges: [number, number][] = []
		const edgeKeys: string[] = []
		const edgeCount = closed ? vertices.length : vertices.length - 1
		for (let i = 0; i < edgeCount; i++) {
			const a = vertices[i]
			const b = vertices[(i + 1) % vertices.length]
			edges.push([a, b])
			edgeKeys.push(edgeKey(a, b))
		}
		loops.push({
			vertices,
			points,
			edges,
			edgeKeys,
			closed,
			normal,
			centroid: average(points),
			perimeter: loopPerimeter(points, closed),
			area: closed ? newellArea(points) : 0,
		})
	}
	return loops
}

function enumerateLoops(mesh: AMesh): LoopInfo[] {
	const faceInfos = buildFaceInfos(mesh)
	const edges = buildEdgeTable(mesh)
	const parent = faceInfos.map((_, index) => index)
	const find = (index: number): number => {
		let root = index
		while (parent[root] !== root) root = parent[root]
		let node = index
		while (parent[node] !== root) {
			const next = parent[node]
			parent[node] = root
			node = next
		}
		return root
	}
	const union = (a: number, b: number) => {
		const ra = find(a)
		const rb = find(b)
		if (ra !== rb) parent[rb] = ra
	}
	for (const edge of edges) {
		if (edge.faces.length !== 2) continue
		const [f1, f2] = edge.faces
		const a = faceInfos[f1]
		const b = faceInfos[f2]
		// Group connected faces into smooth regions (30° normal cone). A
		// planar facet is a special case; a resampled or subdivided cap can
		// curve slightly while its rim loop stays the same feature.
		if (dot(a.normal, b.normal) < 0.8660254037844386) continue
		union(f1, f2)
	}
	const groups = new Map<number, number[]>()
	for (let index = 0; index < faceInfos.length; index++) {
		const root = find(index)
		const group = groups.get(root)
		if (group) group.push(index)
		else groups.set(root, [index])
	}

	const loops: LoopInfo[] = []
	const seen = new Set<string>()
	const addLoop = (loop: LoopInfo) => {
		const key = [...loop.edgeKeys].sort().join('|')
		if (seen.has(key)) return
		seen.add(key)
		loops.push(loop)
	}
	for (const group of groups.values()) {
		const counts = new Map<string, { a: number; b: number; count: number }>()
		for (const faceIndex of group) {
			const face = mesh.faces[faceIndex]
			for (let i = 0; i < 3; i++) {
				const a = face[i]
				const b = face[(i + 1) % 3]
				const key = edgeKey(a, b)
				const existing = counts.get(key)
				if (existing) existing.count++
				else counts.set(key, { a, b, count: 1 })
			}
		}
		const boundary = [...counts.entries()]
			.filter(([, value]) => value.count === 1)
			.map(([key, value]) => ({ a: value.a, b: value.b, key }))
		const facetNormal = normalize(
			group.reduce<Vec3Tuple>((acc, faceIndex) => add(acc, faceInfos[faceIndex].normal), [0, 0, 0])
		)
		for (const loop of traceBoundaryLoops(mesh, boundary, facetNormal)) addLoop(loop)
	}

	const meshBoundary = edges
		.filter((edge) => edge.faces.length === 1)
		.map((edge) => ({ a: edge.a, b: edge.b, key: edge.key }))
	if (meshBoundary.length > 0) {
		for (const loop of traceBoundaryLoops(mesh, meshBoundary)) addLoop(loop)
	}
	return loops
}

function selectFaces(
	mesh: AMesh,
	criteria: FaceSelectionCriteria,
	tolerance: number,
	name: string
): FaceSnapshot {
	const infos = buildFaceInfos(mesh)
	const explicit = new Set<number>()
	if (criteria.index !== undefined) explicit.add(criteria.index)
	for (const index of criteria.indices ?? []) explicit.add(index)
	for (const index of explicit) {
		if (!Number.isInteger(index) || index < 0 || index >= infos.length)
			throw new Error(`selection "${name}": face index ${index} is out of range`)
	}
	let candidates = explicit.size > 0 ? infos.filter((info) => explicit.has(info.index)) : infos
	if (criteria.at !== undefined) {
		const at = toVec3(criteria.at, `selection "${name}" at`)
		const matches = candidates.filter((info) => distance(info.centroid, at) <= tolerance)
		if (matches.length === 0)
			throw new Error(`selection "${name}": no face centroid within tolerance ${tolerance}`)
		if (matches.length > 1 && explicit.size === 0)
			throw new Error(
				`selection "${name}": face at ${JSON.stringify(at)} is ambiguous (faces ${matches
					.map((info) => info.index)
					.join(', ')})`
			)
		candidates = matches
	}
	if (criteria.normal !== undefined) {
		const normal = normalize(toVec3(criteria.normal, `selection "${name}" normal`))
		candidates = candidates.filter((info) => dot(info.normal, normal) >= 0.999)
	}
	if (criteria.predicate) candidates = candidates.filter(criteria.predicate)
	if (
		explicit.size === 0 &&
		criteria.at === undefined &&
		criteria.normal === undefined &&
		!criteria.predicate
	)
		throw new Error(`selection "${name}": face criteria must name a face`)
	if (candidates.length === 0) throw new Error(`selection "${name}": no face matches the criteria`)
	return {
		kind: 'face',
		faces: candidates.map((info) => info.index),
		triangles: candidates.map((info) => info.points),
		normals: candidates.map((info) => info.normal),
		centroids: candidates.map((info) => info.centroid),
		areas: candidates.map((info) => info.area),
	}
}

function selectVertices(
	mesh: AMesh,
	criteria: VertexSelectionCriteria,
	tolerance: number,
	name: string
): VertexSnapshot {
	const infos = buildVertexInfos(mesh)
	const explicit = new Set<number>()
	if (criteria.index !== undefined) explicit.add(criteria.index)
	for (const index of criteria.indices ?? []) explicit.add(index)
	for (const index of explicit) {
		if (!Number.isInteger(index) || index < 0 || index >= infos.length)
			throw new Error(`selection "${name}": vertex index ${index} is out of range`)
	}
	let candidates = explicit.size > 0 ? infos.filter((info) => explicit.has(info.index)) : infos
	if (criteria.at !== undefined) {
		const at = toVec3(criteria.at, `selection "${name}" at`)
		const matches = candidates.filter((info) => distance(info.point, at) <= tolerance)
		if (matches.length === 0)
			throw new Error(`selection "${name}": no vertex within tolerance ${tolerance}`)
		if (matches.length > 1 && explicit.size === 0)
			throw new Error(
				`selection "${name}": vertex at ${JSON.stringify(at)} is ambiguous (vertices ${matches
					.map((info) => info.index)
					.join(', ')})`
			)
		candidates = matches
	}
	if (criteria.predicate) candidates = candidates.filter(criteria.predicate)
	if (explicit.size === 0 && criteria.at === undefined && !criteria.predicate)
		throw new Error(`selection "${name}": vertex criteria must name a vertex`)
	if (candidates.length === 0)
		throw new Error(`selection "${name}": no vertex matches the criteria`)
	return {
		kind: 'vertex',
		vertices: candidates.map((info) => info.index),
		points: candidates.map((info) => info.point),
	}
}

function selectEdges(
	mesh: AMesh,
	criteria: EdgeSelectionCriteria,
	tolerance: number,
	name: string
): EdgeSnapshot {
	const edges = buildEdgeTable(mesh)
	const byKey = new Map(edges.map((edge) => [edge.key, edge]))
	const explicit = new Set<string>()
	for (const ref of criteria.edges ?? []) {
		const [a, b] = normalizeEdgeRef(ref)
		if (
			!Number.isInteger(a) ||
			!Number.isInteger(b) ||
			a < 0 ||
			b < 0 ||
			a >= mesh.vectors.length ||
			b >= mesh.vectors.length
		)
			throw new Error(`selection "${name}": edge (${a}, ${b}) has an out-of-range endpoint`)
		const key = edgeKey(a, b)
		if (!byKey.has(key))
			throw new Error(`selection "${name}": edge (${a}, ${b}) does not exist on the mesh`)
		explicit.add(key)
	}
	let candidates = explicit.size > 0 ? edges.filter((edge) => explicit.has(edge.key)) : edges
	if (criteria.at !== undefined) {
		const at = toVec3(criteria.at, `selection "${name}" at`)
		const matches = candidates.filter(
			(edge) => pointSegmentDistance(at, edge.points[0], edge.points[1]) <= tolerance
		)
		if (matches.length === 0)
			throw new Error(`selection "${name}": no edge within tolerance ${tolerance}`)
		if (matches.length > 1 && explicit.size === 0)
			throw new Error(
				`selection "${name}": edge at ${JSON.stringify(at)} is ambiguous (edges ${matches
					.map((edge) => edge.key)
					.join(', ')})`
			)
		candidates = matches
	}
	if (criteria.predicate)
		candidates = candidates.filter((edge) => criteria.predicate!(edgeInfo(edge)))
	if (explicit.size === 0 && criteria.at === undefined && !criteria.predicate)
		throw new Error(`selection "${name}": edge criteria must name an edge`)
	if (candidates.length === 0) throw new Error(`selection "${name}": no edge matches the criteria`)

	if (criteria.loop) {
		const loops = enumerateLoops(mesh)
		const seedKeys = new Set(candidates.map((edge) => edge.key))
		let matching = loops.filter((loop) => loop.edgeKeys.some((key) => seedKeys.has(key)))
		if (criteria.normal !== undefined) {
			const normal = normalize(toVec3(criteria.normal, `selection "${name}" normal`))
			matching = matching.filter((loop) => dot(loop.normal, normal) >= 0.5)
		}
		if (matching.length === 0)
			throw new Error(`selection "${name}": no closed or open loop contains the selected edge`)
		if (matching.length > 1) {
			const maxEdges = Math.max(...matching.map((loop) => loop.edges.length))
			const longest = matching.filter((loop) => loop.edges.length === maxEdges)
			if (longest.length === 1) matching = longest
			else
				throw new Error(
					`selection "${name}": loop expansion is ambiguous (${matching.length} loops contain the seed edge; pass normal to choose one)`
				)
		}
		const loop = matching[0]
		return {
			kind: 'edge',
			edges: loop.edges.map((edge) => [edge[0], edge[1]] as [number, number]),
			segments: loop.edges.map(
				(edge) => [meshPoint(mesh, edge[0]), meshPoint(mesh, edge[1])] as [Vec3Tuple, Vec3Tuple]
			),
			loop: {
				vertices: [...loop.vertices],
				points: loop.points.map((point) => [...point] as Vec3Tuple),
				edges: loop.edges.map((edge) => [edge[0], edge[1]] as [number, number]),
				closed: loop.closed,
				normal: [...loop.normal] as Vec3Tuple,
				centroid: [...loop.centroid] as Vec3Tuple,
				perimeter: loop.perimeter,
				area: loop.area,
			},
		}
	}

	return {
		kind: 'edge',
		edges: candidates.map((edge) => canonicalEdge(edge.a, edge.b)),
		segments: candidates.map((edge) => [edge.points[0], edge.points[1]] as [Vec3Tuple, Vec3Tuple]),
	}
}

export function nameSelectionBase(
	mesh: AMesh,
	name: string,
	criteria: SelectionCriteria,
	options?: SelectionOptions
): SelectionHandle {
	if (typeof name !== 'string' || name.trim().length === 0)
		throw new Error('selection name must be a non-empty string')
	if (!criteria || typeof criteria !== 'object')
		throw new Error(`selection "${name}": criteria must be an object`)
	const tolerance = options?.tolerance ?? criteria.tolerance ?? DEFAULT_SELECTION_TOLERANCE
	if (!Number.isFinite(tolerance) || tolerance < 0)
		throw new Error(`selection "${name}": tolerance must be a finite non-negative number`)
	const metadata = getMeshSelectionMetadata(mesh) ?? {
		sourceId: createSelectionSourceId(),
		lineage: [],
		handles: [],
	}
	let snapshot: SelectionSnapshot
	switch (criteria.kind) {
		case 'face':
			snapshot = selectFaces(mesh, criteria, tolerance, name)
			break
		case 'edge':
			snapshot = selectEdges(mesh, criteria, tolerance, name)
			break
		case 'vertex':
			snapshot = selectVertices(mesh, criteria, tolerance, name)
			break
		default:
			throw new Error(`selection "${name}": unknown selection kind`)
	}
	const handle: SelectionHandle = {
		id: `${metadata.sourceId}:${name}`,
		name,
		kind: criteria.kind,
		sourceId: metadata.sourceId,
		lineage: [...metadata.lineage],
		snapshot,
		tolerance,
		...(options?.metadata ? { metadata: options.metadata } : {}),
	}
	addSelectionHandle(mesh, handle)
	return handle
}

function resolveVertices(
	mesh: AMesh,
	snapshot: VertexSnapshot,
	tolerance: number
): {
	status: SelectionStatus
	candidates: SelectionCandidate[]
	resolved?: SelectionCandidate
	message: string
} {
	const target = buildVertexInfos(mesh)
	const candidates: SelectionCandidate[] = []
	let status: SelectionStatus = 'resolved'
	let message = ''
	for (let sourceIndex = 0; sourceIndex < snapshot.points.length; sourceIndex++) {
		const point = snapshot.points[sourceIndex]
		const matches = target.filter((info) => distance(info.point, point) <= tolerance)
		if (matches.length === 0) {
			status = 'lost'
			message = `no vertex within tolerance ${tolerance}`
			continue
		}
		if (matches.length > 1 && status !== 'lost') {
			status = 'ambiguous'
			message = `${matches.length} vertices match within tolerance ${tolerance}`
		}
		for (const match of matches) {
			candidates.push({
				kind: 'vertex',
				vertices: [match.index],
				points: [match.point],
				distance: distance(match.point, point),
				sourceIndex,
			})
		}
	}
	if (status === 'resolved') {
		const vertices = [...new Set(candidates.flatMap((candidate) => candidate.vertices ?? []))]
		const points = candidates.flatMap((candidate) => candidate.points ?? [])
		const resolved: SelectionCandidate = { kind: 'vertex', vertices, points }
		return { status, candidates: [resolved], resolved, message: 'resolved' }
	}
	return { status, candidates, message }
}

function resolveFaces(
	mesh: AMesh,
	snapshot: FaceSnapshot,
	tolerance: number
): {
	status: SelectionStatus
	candidates: SelectionCandidate[]
	resolved?: SelectionCandidate
	message: string
} {
	const target = buildFaceInfos(mesh)
	const candidates: SelectionCandidate[] = []
	let status: SelectionStatus = 'resolved'
	let message = ''
	const pushCandidate = (info: FaceSelectionInfo, sourceIndex: number, score?: number) => {
		candidates.push({
			kind: 'face',
			faces: [info.index],
			vertices: [...info.indices],
			points: [...info.points],
			normal: info.normal,
			centroid: info.centroid,
			score,
			sourceIndex,
		})
	}
	for (let sourceIndex = 0; sourceIndex < snapshot.triangles.length; sourceIndex++) {
		const triangle = snapshot.triangles[sourceIndex]
		const sourceNormal = snapshot.normals[sourceIndex]
		const sourceCentroid = snapshot.centroids[sourceIndex]
		const sourceArea = snapshot.areas[sourceIndex]
		const exact = target.filter(
			(info) =>
				dot(info.normal, sourceNormal) >= 0.999 &&
				distance(info.centroid, sourceCentroid) <= tolerance &&
				Math.abs(info.area - sourceArea) <= Math.max(tolerance, sourceArea * 1e-6)
		)
		if (exact.length > 0) {
			if (exact.length > 1 && status !== 'lost') {
				status = 'ambiguous'
				message = `${exact.length} faces match within tolerance ${tolerance}`
			}
			for (const info of exact) pushCandidate(info, sourceIndex, 0)
			continue
		}
		const descendants = target.filter((info) => {
			if (dot(info.normal, sourceNormal) < 0.999) return false
			if (
				!info.points.every(
					(point) => Math.abs(dot(sourceNormal, sub(point, triangle[0]))) <= tolerance
				)
			)
				return false
			return info.points.every((point) =>
				pointInTriangle(point, triangle[0], triangle[1], triangle[2], tolerance)
			)
		})
		const descendantArea = descendants.reduce((sum, info) => sum + info.area, 0)
		if (
			descendants.length > 0 &&
			Math.abs(descendantArea - sourceArea) <= Math.max(sourceArea * 0.05, tolerance)
		) {
			if (descendants.length > 1 && status !== 'lost') {
				status = 'ambiguous'
				message = `${descendants.length} descendant faces cover the source face`
			}
			for (const info of descendants) pushCandidate(info, sourceIndex, 0)
			continue
		}
		status = 'lost'
		message = `no face or full descendant set within tolerance ${tolerance}`
	}
	if (status === 'resolved') {
		const faces = [...new Set(candidates.flatMap((candidate) => candidate.faces ?? []))]
		const vertices = [...new Set(candidates.flatMap((candidate) => candidate.vertices ?? []))]
		const points = candidates.flatMap((candidate) => candidate.points ?? [])
		const resolved: SelectionCandidate = { kind: 'face', faces, vertices, points }
		return { status, candidates: [resolved], resolved, message: 'resolved' }
	}
	return { status, candidates, message }
}

function resolveEdgeLoop(
	mesh: AMesh,
	loop: EdgeLoopSnapshot,
	tolerance: number
): {
	status: SelectionStatus
	candidates: SelectionCandidate[]
	resolved?: SelectionCandidate
	message: string
} {
	const targetLoops = enumerateLoops(mesh)
	const sourceNormal = normalize(loop.normal)
	const candidates = targetLoops
		.filter((candidate) => candidate.closed === loop.closed)
		.filter((candidate) => {
			if (length(sourceNormal) === 0 || length(candidate.normal) === 0) return true
			return dot(candidate.normal, sourceNormal) >= 0.5
		})
		.map((candidate) => {
			const perimeterRel =
				Math.abs(candidate.perimeter - loop.perimeter) / Math.max(loop.perimeter, 1e-12)
			const areaRel = loop.area > 0 ? Math.abs(candidate.area - loop.area) / loop.area : 0
			return {
				loop: candidate,
				score: perimeterRel + areaRel,
				distance: distance(candidate.centroid, loop.centroid),
			}
		})
	if (candidates.length === 0)
		return {
			status: 'lost',
			candidates: [],
			message: `no loop within tolerance ${tolerance}`,
		}
	candidates.sort((a, b) => a.score - b.score)
	const bestScore = candidates[0].score
	const tied = candidates.filter((candidate) => candidate.score <= bestScore + 0.05)
	let chosen = tied[0]
	if (tied.length > 1) {
		const within = tied.filter((candidate) => candidate.distance <= tolerance)
		if (within.length === 1) chosen = within[0]
		else {
			const ambiguous = tied.map<SelectionCandidate>((candidate) => ({
				kind: 'edge',
				edges: candidate.loop.edges,
				vertices: candidate.loop.vertices,
				points: candidate.loop.points,
				loop: true,
				closed: candidate.loop.closed,
				normal: candidate.loop.normal,
				centroid: candidate.loop.centroid,
				score: candidate.score,
				distance: candidate.distance,
			}))
			return {
				status: 'ambiguous',
				candidates: ambiguous,
				message: `${ambiguous.length} loops match; position did not disambiguate within tolerance ${tolerance}`,
			}
		}
	}
	const resolved: SelectionCandidate = {
		kind: 'edge',
		edges: chosen.loop.edges,
		vertices: chosen.loop.vertices,
		points: chosen.loop.points,
		loop: true,
		closed: chosen.loop.closed,
		normal: chosen.loop.normal,
		centroid: chosen.loop.centroid,
		score: chosen.score,
		distance: chosen.distance,
	}
	return { status: 'resolved', candidates: [resolved], resolved, message: 'resolved' }
}

function connectedEdgeComponents(edges: readonly MeshEdge[]): MeshEdge[][] {
	const byKey = new Map(edges.map((edge) => [edge.key, edge]))
	const adjacency = new Map<number, MeshEdge[]>()
	for (const edge of edges) {
		for (const vertex of [edge.a, edge.b]) {
			const list = adjacency.get(vertex)
			if (list) list.push(edge)
			else adjacency.set(vertex, [edge])
		}
	}
	const visited = new Set<string>()
	const components: MeshEdge[][] = []
	for (const edge of edges) {
		if (visited.has(edge.key)) continue
		const component: MeshEdge[] = []
		const stack = [edge]
		visited.add(edge.key)
		while (stack.length > 0) {
			const current = stack.pop()!
			component.push(current)
			for (const vertex of [current.a, current.b]) {
				for (const next of adjacency.get(vertex) ?? []) {
					if (visited.has(next.key)) continue
					visited.add(next.key)
					stack.push(next)
				}
			}
		}
		components.push(component)
	}
	void byKey
	return components
}

function resolveEdges(
	mesh: AMesh,
	snapshot: EdgeSnapshot,
	tolerance: number
): {
	status: SelectionStatus
	candidates: SelectionCandidate[]
	resolved?: SelectionCandidate
	message: string
} {
	const targetEdges = buildEdgeTable(mesh)
	const candidates: SelectionCandidate[] = []
	let status: SelectionStatus = 'resolved'
	let message = ''
	for (let sourceIndex = 0; sourceIndex < snapshot.segments.length; sourceIndex++) {
		const [sourceA, sourceB] = snapshot.segments[sourceIndex]
		const exact = targetEdges.filter((edge) => {
			const [a, b] = edge.points
			return (
				(distance(a, sourceA) <= tolerance && distance(b, sourceB) <= tolerance) ||
				(distance(a, sourceB) <= tolerance && distance(b, sourceA) <= tolerance)
			)
		})
		if (exact.length > 0) {
			if (exact.length > 1 && status !== 'lost') {
				status = 'ambiguous'
				message = `${exact.length} edges match within tolerance ${tolerance}`
			}
			for (const edge of exact) {
				candidates.push({
					kind: 'edge',
					edges: [canonicalEdge(edge.a, edge.b)],
					vertices: [edge.a, edge.b],
					points: edge.points,
					distance: Math.min(distance(edge.points[0], sourceA), distance(edge.points[1], sourceB)),
					sourceIndex,
				})
			}
			continue
		}
		const descendants = targetEdges.filter((edge) =>
			edge.points.every((point) => pointOnSegment(point, sourceA, sourceB, tolerance).on)
		)
		if (descendants.length > 0) {
			const components = connectedEdgeComponents(descendants)
			if (components.length > 1 && status !== 'lost') {
				status = 'ambiguous'
				message = `${components.length} edge chains cover the source edge`
			}
			for (const component of components) {
				const vertices = [...new Set(component.flatMap((edge) => [edge.a, edge.b]))]
				candidates.push({
					kind: 'edge',
					edges: component.map((edge) => canonicalEdge(edge.a, edge.b)),
					vertices,
					points: vertices.map((index) => meshPoint(mesh, index)),
					sourceIndex,
				})
			}
			continue
		}
		status = 'lost'
		message = `no edge or descendant chain within tolerance ${tolerance}`
	}
	if (status === 'resolved') {
		const edges = candidates.flatMap((candidate) => candidate.edges ?? [])
		const vertices = [...new Set(candidates.flatMap((candidate) => candidate.vertices ?? []))]
		const points = candidates.flatMap((candidate) => candidate.points ?? [])
		const resolved: SelectionCandidate = { kind: 'edge', edges, vertices, points }
		return { status, candidates: [resolved], resolved, message: 'resolved' }
	}
	return { status, candidates, message }
}

export function resolveSelectionBase(
	mesh: AMesh,
	handle: SelectionHandle,
	options?: ResolveSelectionOptions
): SelectionResult {
	if (!handle || typeof handle !== 'object')
		throw new Error('resolveSelection: handle must be a selection handle')
	const metadata = getMeshSelectionMetadata(mesh)
	const effectiveHandle =
		metadata?.handles.find((candidate) => candidate.id === handle.id) ??
		metadata?.handles.find(
			(candidate) => candidate.name === handle.name && candidate.sourceId === handle.sourceId
		) ??
		handle
	const tolerance = options?.tolerance ?? effectiveHandle.tolerance
	if (!Number.isFinite(tolerance) || tolerance < 0)
		throw new Error(
			`selection "${effectiveHandle.name}": tolerance must be a finite non-negative number`
		)
	const lineage =
		metadata && metadata.sourceId === handle.sourceId ? metadata.lineage : effectiveHandle.lineage
	let outcome: {
		status: SelectionStatus
		candidates: SelectionCandidate[]
		resolved?: SelectionCandidate
		message: string
	}
	switch (effectiveHandle.snapshot.kind) {
		case 'face':
			outcome = resolveFaces(mesh, effectiveHandle.snapshot, tolerance)
			break
		case 'edge':
			outcome = effectiveHandle.snapshot.loop
				? resolveEdgeLoop(mesh, effectiveHandle.snapshot.loop, tolerance)
				: resolveEdges(mesh, effectiveHandle.snapshot, tolerance)
			break
		case 'vertex':
			outcome = resolveVertices(mesh, effectiveHandle.snapshot, tolerance)
			break
	}
	const resolved = outcome.status === 'resolved' ? outcome.resolved : undefined
	return {
		status: outcome.status,
		handle: effectiveHandle,
		name: effectiveHandle.name,
		kind: effectiveHandle.kind,
		tolerance,
		candidates: outcome.candidates,
		faces: resolved?.faces ?? [],
		edges: resolved?.edges ?? [],
		vertices: resolved?.vertices ?? [],
		points: resolved?.points ?? [],
		...(resolved?.loop !== undefined ? { loop: resolved.loop } : {}),
		...(resolved?.closed !== undefined ? { closed: resolved.closed } : {}),
		lineage,
		message: outcome.message,
	}
}

export function selectNamed(
	mesh: Computable<AMesh>,
	name: Computable<string>,
	criteria: Computable<SelectionCriteria>,
	options?: Computable<SelectionOptions>
): Computed<SelectionHandle> {
	return computedRegistry.wrap(
		createDerivedComputation(
			[mesh, name, criteria, options],
			(resolved) => {
				const [resolvedMesh, resolvedName, resolvedCriteria, resolvedOptions] = resolved as [
					AMesh,
					string,
					SelectionCriteria,
					SelectionOptions | undefined,
				]
				return nameSelectionBase(resolvedMesh, resolvedName, resolvedCriteria, resolvedOptions)
			},
			{ previewEligible: true }
		)
	) as Computed<SelectionHandle>
}

export const nameSelection = selectNamed

export function selectFace(
	mesh: Computable<AMesh>,
	name: Computable<string>,
	selector: Computable<number | FaceSelectionCriteria>,
	options?: Computable<SelectionOptions>
): Computed<SelectionHandle> {
	return computedRegistry.wrap(
		createDerivedComputation(
			[mesh, name, selector, options],
			(resolved) => {
				const [resolvedMesh, resolvedName, resolvedSelector, resolvedOptions] = resolved as [
					AMesh,
					string,
					number | FaceSelectionCriteria,
					SelectionOptions | undefined,
				]
				const criteria: FaceSelectionCriteria =
					typeof resolvedSelector === 'number'
						? { kind: 'face', index: resolvedSelector }
						: resolvedSelector
				return nameSelectionBase(resolvedMesh, resolvedName, criteria, resolvedOptions)
			},
			{ previewEligible: true }
		)
	) as Computed<SelectionHandle>
}

export function selectEdge(
	mesh: Computable<AMesh>,
	name: Computable<string>,
	selector: Computable<EdgeRef | EdgeSelectionCriteria>,
	options?: Computable<SelectionOptions>
): Computed<SelectionHandle> {
	return computedRegistry.wrap(
		createDerivedComputation(
			[mesh, name, selector, options],
			(resolved) => {
				const [resolvedMesh, resolvedName, resolvedSelector, resolvedOptions] = resolved as [
					AMesh,
					string,
					EdgeRef | EdgeSelectionCriteria,
					SelectionOptions | undefined,
				]
				const criteria: EdgeSelectionCriteria =
					resolvedSelector && typeof resolvedSelector === 'object' && 'kind' in resolvedSelector
						? resolvedSelector
						: { kind: 'edge', edges: [resolvedSelector as EdgeRef] }
				return nameSelectionBase(resolvedMesh, resolvedName, criteria, resolvedOptions)
			},
			{ previewEligible: true }
		)
	) as Computed<SelectionHandle>
}

export function selectVertex(
	mesh: Computable<AMesh>,
	name: Computable<string>,
	selector: Computable<number | VertexSelectionCriteria>,
	options?: Computable<SelectionOptions>
): Computed<SelectionHandle> {
	return computedRegistry.wrap(
		createDerivedComputation(
			[mesh, name, selector, options],
			(resolved) => {
				const [resolvedMesh, resolvedName, resolvedSelector, resolvedOptions] = resolved as [
					AMesh,
					string,
					number | VertexSelectionCriteria,
					SelectionOptions | undefined,
				]
				const criteria: VertexSelectionCriteria =
					typeof resolvedSelector === 'number'
						? { kind: 'vertex', index: resolvedSelector }
						: resolvedSelector
				return nameSelectionBase(resolvedMesh, resolvedName, criteria, resolvedOptions)
			},
			{ previewEligible: true }
		)
	) as Computed<SelectionHandle>
}

export function selectFaceBase(
	mesh: AMesh,
	name: string,
	selector: number | FaceSelectionCriteria,
	options?: SelectionOptions
): SelectionHandle {
	return nameSelectionBase(
		mesh,
		name,
		typeof selector === 'number' ? { kind: 'face', index: selector } : selector,
		options
	)
}

export function selectEdgeBase(
	mesh: AMesh,
	name: string,
	selector: EdgeRef | EdgeSelectionCriteria,
	options?: SelectionOptions
): SelectionHandle {
	const criteria: EdgeSelectionCriteria =
		selector && typeof selector === 'object' && 'kind' in selector
			? selector
			: { kind: 'edge', edges: [selector as EdgeRef] }
	return nameSelectionBase(mesh, name, criteria, options)
}

export function selectVertexBase(
	mesh: AMesh,
	name: string,
	selector: number | VertexSelectionCriteria,
	options?: SelectionOptions
): SelectionHandle {
	return nameSelectionBase(
		mesh,
		name,
		typeof selector === 'number' ? { kind: 'vertex', index: selector } : selector,
		options
	)
}

export function resolveSelection(
	mesh: Computable<AMesh>,
	handle: Computable<SelectionHandle>,
	options?: Computable<ResolveSelectionOptions>
): Computed<SelectionResult> {
	return computedRegistry.wrap(
		createDerivedComputation(
			[mesh, handle, options],
			(resolved) => {
				const [resolvedMesh, resolvedHandle, resolvedOptions] = resolved as [
					AMesh,
					SelectionHandle,
					ResolveSelectionOptions | undefined,
				]
				return resolveSelectionBase(resolvedMesh, resolvedHandle, resolvedOptions)
			},
			{ previewEligible: true }
		)
	) as Computed<SelectionResult>
}

export const resolveNamedSelection = resolveSelection
