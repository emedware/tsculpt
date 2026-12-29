import { Vector3 } from './types/bunches'
import { MeshBase } from './types/mesh'

type V3 = [number, number, number]

export interface SurfaceSewingOptions {
	/**
	 * Maximum distance between coincident boundary edges. Defaults to 1e-6 when
	 * omitted (`undefined`). Must be a finite non-negative number. Intentional
	 * gaps larger than this are preserved and reported.
	 */
	tolerance?: number
	/**
	 * Explicit surface-index pairs used to resolve ambiguous seams. When three
	 * or more surfaces claim one seam, naming the intended pair selects it and
	 * leaves the remaining panels intact and reported as gaps.
	 */
	pairs?: readonly (readonly [number, number])[]
	/**
	 * Surface-index pairs whose facing seams must not be sewn, even when they
	 * lie within `tolerance`. The requested gap and separate components survive.
	 */
	separate?: readonly (readonly [number, number])[]
}

export interface SurfaceBoundaryEdgeInfo {
	id: string
	surface: number
	edge: number
	from: [number, number, number]
	to: [number, number, number]
	face: number
}

export interface SurfaceSeamIssue {
	surfaces: number[]
	edgeIds: string[]
}

export interface SurfaceSeamInfo extends SurfaceSeamIssue {
	closed: boolean
	length: number
	vertices: [number, number, number][]
}

export interface SurfaceSewingReport {
	ok: boolean
	tolerance: number
	boundaryEdges: SurfaceBoundaryEdgeInfo[]
	seams: SurfaceSeamInfo[]
	gaps: SurfaceSeamIssue[]
	overlaps: SurfaceSeamIssue[]
	ambiguous: SurfaceSeamIssue[]
	separated: SurfaceSeamIssue[]
	/** Boundary edges left at least partly unsewn. Zero means every seam closed. */
	unmatchedEdges: number
	/** Boundary edges completely sewn onto another surface. */
	sewnEdges: number
}

export interface SurfaceSewingResult {
	mesh: MeshBase
	report: SurfaceSewingReport
}

type Relation = 'opposite' | 'same'

interface RawStation {
	edge: BoundaryEdge
	t: number
	point: V3
	cluster: number
}

interface AtomicPiece {
	edge: BoundaryEdge
	t0: number
	t1: number
	p0: V3
	p1: V3
	dir: V3
	mid: V3
	length: number
	startStation: RawStation
	endStation: RawStation
}

interface BoundaryEdge {
	id: string
	surface: number
	edge: number
	face: number
	faceEdge: number
	from: number
	to: number
	p0: V3
	p1: V3
	dir: V3
	length: number
	breaks: number[]
	pieces: AtomicPiece[]
	/** Boundary edges of other surfaces proven coincident within tolerance. */
	coincident: Set<BoundaryEdge>
	fullySewn: boolean
	sawUnsewn: boolean
}

interface SeamPiece {
	// `a` follows the canonical seam direction; `b` runs opposite to it.
	a: AtomicPiece
	b: AtomicPiece
	surfaces: [number, number]
	edgeIds: [string, string]
	startCluster: number
	endCluster: number
}

interface SurfaceData {
	faces: readonly (readonly number[])[]
	vectors: readonly (readonly number[])[]
}

interface SeamChain {
	surfaces: number[]
	edgeIds: string[]
	closed: boolean
	length: number
	clusterIds: number[]
}

const DEFAULT_TOLERANCE = 1e-6

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const scale = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s]
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: V3, b: V3): V3 => [
	a[1] * b[2] - a[2] * b[1],
	a[2] * b[0] - a[0] * b[2],
	a[0] * b[1] - a[1] * b[0],
]
const len = (a: V3): number => Math.hypot(a[0], a[1], a[2])
const dist = (a: V3, b: V3): number => len(sub(a, b))
const pointAt = (p0: V3, dir: V3, t: number): V3 => add(p0, scale(dir, t))

function pointSegmentDistance(p: V3, a: V3, b: V3): number {
	const ab = sub(b, a)
	const l2 = dot(ab, ab)
	if (l2 === 0) return dist(p, a)
	const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2))
	return dist(p, add(a, scale(ab, t)))
}

function validateSurfaces(surfaces: readonly MeshBase[]): SurfaceData[] {
	return surfaces.map((mesh, surfaceIndex) => {
		if (
			!mesh ||
			typeof mesh !== 'object' ||
			!Array.isArray(mesh.faces) ||
			!Array.isArray(mesh.vectors)
		)
			throw new Error(`sewSurfaces: surface ${surfaceIndex} must be a mesh with faces and vectors`)
		const faces = mesh.faces
		const vectors = mesh.vectors
		for (const [i, v] of vectors.entries()) {
			if (!v || ![v[0], v[1], v[2]].every(Number.isFinite))
				throw new Error(`sewSurfaces: surface ${surfaceIndex} vertex ${i} is not finite`)
		}
		for (const [fi, face] of faces.entries()) {
			if (!face || face.length !== 3)
				throw new Error(`sewSurfaces: surface ${surfaceIndex} face ${fi} is not a triangle`)
			for (const index of face) {
				if (!Number.isInteger(index) || index < 0 || index >= vectors.length)
					throw new Error(
						`sewSurfaces: surface ${surfaceIndex} face ${fi} has an invalid vertex index`
					)
			}
			const [a, b, c] = face
			if (a === b || b === c || a === c)
				throw new Error(`sewSurfaces: surface ${surfaceIndex} face ${fi} is degenerate`)
			const p0 = vectors[a] as unknown as V3
			const p1 = vectors[b] as unknown as V3
			const p2 = vectors[c] as unknown as V3
			if (len(cross(sub(p1, p0), sub(p2, p0))) === 0)
				throw new Error(`sewSurfaces: surface ${surfaceIndex} face ${fi} is degenerate`)
		}
		return { faces, vectors }
	})
}

function validateOptions(
	count: number,
	options: SurfaceSewingOptions | undefined
): { tolerance: number; pairs: Set<string>; separate: Set<string> } {
	if (options !== undefined && (!options || typeof options !== 'object' || Array.isArray(options)))
		throw new Error('sewSurfaces: options must be an object')
	const tolerance = options?.tolerance === undefined ? DEFAULT_TOLERANCE : options.tolerance
	if (!Number.isFinite(tolerance) || tolerance < 0)
		throw new Error(
			`sewSurfaces: tolerance must be a finite non-negative number (got ${tolerance})`
		)
	const pairKey = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`)
	const normalize = (label: string, values: readonly (readonly [number, number])[] | undefined) => {
		const result = new Set<string>()
		if (values === undefined) return result
		if (!Array.isArray(values))
			throw new Error(`sewSurfaces: ${label} must be an array of surface-index pairs`)
		for (const [index, pair] of values.entries()) {
			if (!Array.isArray(pair) || pair.length !== 2)
				throw new Error(`sewSurfaces: ${label} entry ${index} must be a [surfaceA, surfaceB] pair`)
			const [a, b] = pair
			if (
				!Number.isInteger(a) ||
				!Number.isInteger(b) ||
				a < 0 ||
				b < 0 ||
				a >= count ||
				b >= count
			)
				throw new Error(
					`sewSurfaces: ${label} entry ${index} refers to an unknown surface (${String(a)}, ${String(b)})`
				)
			if (a === b)
				throw new Error(`sewSurfaces: ${label} entry ${index} must name two distinct surfaces`)
			result.add(pairKey(a, b))
		}
		return result
	}
	const pairs = normalize('pairs', options?.pairs)
	const separate = normalize('separate', options?.separate)
	for (const key of pairs) {
		if (separate.has(key))
			throw new Error(`sewSurfaces: surface pair [${key}] cannot be both paired and separate`)
	}
	return { tolerance, pairs, separate }
}

function extractBoundaryEdges(surfaces: readonly SurfaceData[]): BoundaryEdge[] {
	const edges: BoundaryEdge[] = []
	for (const [surfaceIndex, data] of surfaces.entries()) {
		const { faces, vectors } = data
		interface Use {
			from: number
			to: number
		}
		const uses = new Map<string, Use[]>()
		const keyOf = (a: number, b: number) => (a < b ? `${a}_${b}` : `${b}_${a}`)
		for (const face of faces) {
			for (let k = 0; k < 3; k++) {
				const from = face[k]
				const to = face[(k + 1) % 3]
				const key = keyOf(from, to)
				const list = uses.get(key)
				if (list) list.push({ from, to })
				else uses.set(key, [{ from, to }])
			}
		}
		for (const [key, list] of uses) {
			if (list.length > 2)
				throw new Error(
					`sewSurfaces: surface ${surfaceIndex} is non-manifold at edge ${key} (${list.length} incident faces)`
				)
			if (list.length === 2 && list[0].from === list[1].from)
				throw new Error(
					`sewSurfaces: surface ${surfaceIndex} has inconsistent face winding at edge ${key}`
				)
		}
		let edgeIndex = 0
		for (const [fi, face] of faces.entries()) {
			for (let k = 0; k < 3; k++) {
				const from = face[k]
				const to = face[(k + 1) % 3]
				const usesForKey = uses.get(keyOf(from, to))!
				if (usesForKey.length !== 1) continue
				const p0 = vectors[from] as unknown as V3
				const p1 = vectors[to] as unknown as V3
				const delta = sub(p1, p0)
				const length = len(delta)
				if (!(length > 0))
					throw new Error(
						`sewSurfaces: surface ${surfaceIndex} face ${fi} has a zero-length boundary edge`
					)
				edges.push({
					id: `${surfaceIndex}:e${edgeIndex}`,
					surface: surfaceIndex,
					edge: edgeIndex,
					face: fi,
					faceEdge: k,
					from,
					to,
					p0: [p0[0], p0[1], p0[2]],
					p1: [p1[0], p1[1], p1[2]],
					dir: scale(delta, 1 / length),
					length,
					breaks: [0, length],
					pieces: [],
					coincident: new Set(),
					fullySewn: false,
					sawUnsewn: false,
				})
				edgeIndex++
			}
		}
	}
	return edges
}

function spatialCellKey(x: number, y: number, z: number, cell: number): string {
	return `${Math.floor(x / cell)}:${Math.floor(y / cell)}:${Math.floor(z / cell)}`
}

function forNeighborCells(
	x: number,
	y: number,
	z: number,
	cell: number,
	visit: (key: string) => void
): void {
	const cx = Math.floor(x / cell)
	const cy = Math.floor(y / cell)
	const cz = Math.floor(z / cell)
	for (let dx = -1; dx <= 1; dx++)
		for (let dy = -1; dy <= 1; dy++)
			for (let dz = -1; dz <= 1; dz++) visit(`${cx + dx}:${cy + dy}:${cz + dz}`)
}

function addBreak(edge: BoundaryEdge, t: number): void {
	if (t > 0 && t < edge.length) edge.breaks.push(t)
}

function coincide(
	a: BoundaryEdge,
	b: BoundaryEdge,
	tolerance: number
): { relation: Relation; tA: [number, number]; tB: [number, number] } | null {
	const sinAngle = len(cross(a.dir, b.dir))
	const minLen = Math.min(a.length, b.length)
	const sinTolerance = Math.max(1e-10, (tolerance * 4) / Math.max(minLen, 1e-9))
	if (sinAngle > Math.min(1, sinTolerance)) return null
	const relation: Relation = dot(a.dir, b.dir) < 0 ? 'opposite' : 'same'
	const b0OnA = dot(sub(b.p0, a.p0), a.dir)
	const b1OnA = dot(sub(b.p1, a.p0), a.dir)
	const loA = Math.max(0, Math.min(b0OnA, b1OnA))
	const hiA = Math.min(a.length, Math.max(b0OnA, b1OnA))
	const minOverlap = Math.max(tolerance * 0.25, 1e-12)
	if (hiA - loA <= minOverlap) return null
	const a0OnB = dot(sub(a.p0, b.p0), b.dir)
	const a1OnB = dot(sub(a.p1, b.p0), b.dir)
	const loB = Math.max(0, Math.min(a0OnB, a1OnB))
	const hiB = Math.min(b.length, Math.max(a0OnB, a1OnB))
	if (hiB - loB <= minOverlap) return null
	const distanceTolerance = tolerance + 1e-12
	const aLo = pointAt(a.p0, a.dir, loA)
	const aHi = pointAt(a.p0, a.dir, hiA)
	const bLo = pointAt(b.p0, b.dir, loB)
	const bHi = pointAt(b.p0, b.dir, hiB)
	if (
		pointSegmentDistance(aLo, b.p0, b.p1) > distanceTolerance ||
		pointSegmentDistance(aHi, b.p0, b.p1) > distanceTolerance ||
		pointSegmentDistance(bLo, a.p0, a.p1) > distanceTolerance ||
		pointSegmentDistance(bHi, a.p0, a.p1) > distanceTolerance
	)
		return null
	// Full endpoints within the snap zone of the opposite overlap must also be
	// within tolerance. Otherwise an endpoint break that buildAtomicPieces merges
	// away can turn a diagonal overhang into one falsely coincident seam.
	const inExtent = (t: number, length: number) =>
		t >= -distanceTolerance && t <= length + distanceTolerance
	if (
		(inExtent(a0OnB, b.length) && pointSegmentDistance(a.p0, b.p0, b.p1) > distanceTolerance) ||
		(inExtent(a1OnB, b.length) && pointSegmentDistance(a.p1, b.p0, b.p1) > distanceTolerance) ||
		(inExtent(b0OnA, a.length) && pointSegmentDistance(b.p0, a.p0, a.p1) > distanceTolerance) ||
		(inExtent(b1OnA, a.length) && pointSegmentDistance(b.p1, a.p0, a.p1) > distanceTolerance)
	)
		return null
	return { relation, tA: [loA, hiA], tB: [loB, hiB] }
}

function findCoincidences(edges: BoundaryEdge[], tolerance: number): void {
	if (edges.length < 2) return
	let minX = Number.POSITIVE_INFINITY
	let minY = Number.POSITIVE_INFINITY
	let minZ = Number.POSITIVE_INFINITY
	let maxX = Number.NEGATIVE_INFINITY
	let maxY = Number.NEGATIVE_INFINITY
	let maxZ = Number.NEGATIVE_INFINITY
	for (const edge of edges) {
		for (const point of [edge.p0, edge.p1]) {
			minX = Math.min(minX, point[0])
			minY = Math.min(minY, point[1])
			minZ = Math.min(minZ, point[2])
			maxX = Math.max(maxX, point[0])
			maxY = Math.max(maxY, point[1])
			maxZ = Math.max(maxZ, point[2])
		}
	}
	const diag = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ)
	const cell = Math.max(diag / 64, tolerance * 4, 1e-9)
	const grid = new Map<string, number[]>()
	const allEdges: number[] = []
	for (const [index, edge] of edges.entries()) {
		const pad = tolerance
		const x0 = Math.floor((Math.min(edge.p0[0], edge.p1[0]) - pad) / cell)
		const x1 = Math.floor((Math.max(edge.p0[0], edge.p1[0]) + pad) / cell)
		const y0 = Math.floor((Math.min(edge.p0[1], edge.p1[1]) - pad) / cell)
		const y1 = Math.floor((Math.max(edge.p0[1], edge.p1[1]) + pad) / cell)
		const z0 = Math.floor((Math.min(edge.p0[2], edge.p1[2]) - pad) / cell)
		const z1 = Math.floor((Math.max(edge.p0[2], edge.p1[2]) + pad) / cell)
		const span = (x1 - x0 + 1) * (y1 - y0 + 1) * (z1 - z0 + 1)
		if (!Number.isFinite(span) || span > 4096) {
			allEdges.push(index)
			continue
		}
		for (let cx = x0; cx <= x1; cx++)
			for (let cy = y0; cy <= y1; cy++)
				for (let cz = z0; cz <= z1; cz++) {
					const key = `${cx}:${cy}:${cz}`
					const bucket = grid.get(key)
					if (bucket) bucket.push(index)
					else grid.set(key, [index])
				}
	}
	const candidatesFor = (index: number): number[] => {
		const edge = edges[index]
		const candidates = new Set<number>(allEdges.filter((j) => j !== index))
		const pad = tolerance
		const x0 = Math.floor((Math.min(edge.p0[0], edge.p1[0]) - pad) / cell)
		const x1 = Math.floor((Math.max(edge.p0[0], edge.p1[0]) + pad) / cell)
		const y0 = Math.floor((Math.min(edge.p0[1], edge.p1[1]) - pad) / cell)
		const y1 = Math.floor((Math.max(edge.p0[1], edge.p1[1]) + pad) / cell)
		const z0 = Math.floor((Math.min(edge.p0[2], edge.p1[2]) - pad) / cell)
		const z1 = Math.floor((Math.max(edge.p0[2], edge.p1[2]) + pad) / cell)
		const span = (x1 - x0 + 1) * (y1 - y0 + 1) * (z1 - z0 + 1)
		if (!Number.isFinite(span) || span > 4096) {
			for (let j = 0; j < edges.length; j++) if (j !== index) candidates.add(j)
		} else {
			for (let cx = x0; cx <= x1; cx++)
				for (let cy = y0; cy <= y1; cy++)
					for (let cz = z0; cz <= z1; cz++) {
						const bucket = grid.get(`${cx}:${cy}:${cz}`)
						if (bucket) for (const j of bucket) if (j !== index) candidates.add(j)
					}
		}
		return [...candidates].sort((a, b) => a - b)
	}
	for (let i = 0; i < edges.length; i++) {
		const a = edges[i]
		for (const j of candidatesFor(i)) {
			if (j <= i) continue
			const b = edges[j]
			if (a.surface === b.surface) continue
			const match = coincide(a, b, tolerance)
			if (!match) continue
			a.coincident.add(b)
			b.coincident.add(a)
			addBreak(a, match.tA[0])
			addBreak(a, match.tA[1])
			addBreak(b, match.tB[0])
			addBreak(b, match.tB[1])
		}
	}
}

function buildAtomicPieces(edges: BoundaryEdge[], tolerance: number): AtomicPiece[] {
	const pieces: AtomicPiece[] = []
	for (const edge of edges) {
		edge.breaks.sort((a, b) => a - b)
		const merged: number[] = [edge.breaks[0]]
		for (let i = 1; i < edge.breaks.length; i++) {
			const point = edge.breaks[i]
			const last = merged[merged.length - 1]
			if (point - last <= tolerance) {
				if (i === edge.breaks.length - 1) merged[merged.length - 1] = point
				continue
			}
			merged.push(point)
		}
		for (let i = 0; i + 1 < merged.length; i++) {
			const t0 = merged[i]
			const t1 = merged[i + 1]
			if (!(t1 > t0)) continue
			const p0 = pointAt(edge.p0, edge.dir, t0)
			const p1 = pointAt(edge.p0, edge.dir, t1)
			const delta = sub(p1, p0)
			const length = len(delta)
			if (!(length > 0)) continue
			const piece: AtomicPiece = {
				edge,
				t0,
				t1,
				p0,
				p1,
				dir: scale(delta, 1 / length),
				mid: scale(add(p0, p1), 0.5),
				length,
				startStation: { edge, t: t0, point: p0, cluster: -1 },
				endStation: { edge, t: t1, point: p1, cluster: -1 },
			}
			edge.pieces.push(piece)
			pieces.push(piece)
		}
	}
	return pieces
}

function piecesCoincide(a: AtomicPiece, b: AtomicPiece, tolerance: number): boolean {
	const sinAngle = len(cross(a.dir, b.dir))
	const sinTolerance = Math.max(
		1e-10,
		(tolerance * 4) / Math.max(Math.min(a.length, b.length), 1e-9)
	)
	if (sinAngle > Math.min(1, sinTolerance)) return false
	// Match with the same threshold `clusterStations` uses so every reported
	// seam's corresponding endpoints are guaranteed to share a station cluster.
	const matchTolerance = tolerance + 1e-12
	const forward = dist(a.p0, b.p0) <= matchTolerance && dist(a.p1, b.p1) <= matchTolerance
	const reverse = dist(a.p0, b.p1) <= matchTolerance && dist(a.p1, b.p0) <= matchTolerance
	return forward || reverse
}

function groupPieces(pieces: AtomicPiece[], tolerance: number): number[][] {
	const parent = pieces.map((_, i) => i)
	const find = (i: number): number => {
		let root = i
		while (parent[root] !== root) root = parent[root]
		let node = i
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
	const cell = Math.max(tolerance * 4, 1e-9)
	const grid = new Map<string, number[]>()
	for (const [index, piece] of pieces.entries()) {
		const key = spatialCellKey(piece.mid[0], piece.mid[1], piece.mid[2], cell)
		const bucket = grid.get(key)
		if (bucket) bucket.push(index)
		else grid.set(key, [index])
	}
	for (const [index, piece] of pieces.entries()) {
		forNeighborCells(piece.mid[0], piece.mid[1], piece.mid[2], cell, (key) => {
			const bucket = grid.get(key)
			if (!bucket) return
			for (const otherIndex of bucket) {
				if (otherIndex <= index) continue
				const other = pieces[otherIndex]
				if (piece.edge.surface === other.edge.surface) continue
				if (find(index) === find(otherIndex)) continue
				if (!piece.edge.coincident.has(other.edge)) continue
				if (piecesCoincide(piece, other, tolerance)) union(index, otherIndex)
			}
		})
	}
	const groups = new Map<number, number[]>()
	for (let i = 0; i < pieces.length; i++) {
		const root = find(i)
		const list = groups.get(root)
		if (list) list.push(i)
		else groups.set(root, [i])
	}
	return [...groups.values()]
}

interface IssueAccumulator {
	issues: SurfaceSeamIssue[]
	seen: Set<string>
	edgeIds: Set<BoundaryEdge>
}

function createIssues(): IssueAccumulator {
	return { issues: [], seen: new Set(), edgeIds: new Set() }
}

function addIssue(acc: IssueAccumulator, surfaces: number[], edgeIds: string[]): void {
	const sortedSurfaces = [...new Set(surfaces)].sort((a, b) => a - b)
	const sortedEdges = [...new Set(edgeIds)].sort()
	const key = `${sortedSurfaces.join(',')}|${sortedEdges.join(',')}`
	if (!acc.seen.has(key)) {
		acc.seen.add(key)
		acc.issues.push({ surfaces: sortedSurfaces, edgeIds: sortedEdges })
	}
}

interface ClassifyResult {
	seamPieces: SeamPiece[]
	gaps: IssueAccumulator
	overlaps: IssueAccumulator
	ambiguous: IssueAccumulator
	separated: IssueAccumulator
}

function classifyPieces(
	pieces: AtomicPiece[],
	groups: number[][],
	options: { tolerance: number; pairs: Set<string>; separate: Set<string> }
): ClassifyResult {
	const seamPieces: SeamPiece[] = []
	const gaps = createIssues()
	const overlaps = createIssues()
	const ambiguous = createIssues()
	const separated = createIssues()
	const pairKey = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`)

	const markUnsewn = (piece: AtomicPiece) => {
		piece.edge.sawUnsewn = true
	}

	for (const group of groups) {
		const groupPieces = group
			.map((index) => pieces[index])
			.sort((a, b) => a.edge.surface - b.edge.surface || a.edge.edge - b.edge.edge || a.t0 - b.t0)
		const bySurface = new Map<number, AtomicPiece[]>()
		for (const piece of groupPieces) {
			const list = bySurface.get(piece.edge.surface)
			if (list) list.push(piece)
			else bySurface.set(piece.edge.surface, [piece])
		}
		const surfaces = [...bySurface.keys()].sort((a, b) => a - b)
		if ([...bySurface.values()].some((list) => list.length > 1)) {
			for (const piece of groupPieces) {
				markUnsewn(piece)
				overlaps.edgeIds.add(piece.edge)
			}
			addIssue(
				overlaps,
				surfaces,
				groupPieces.map((piece) => piece.edge.id)
			)
			continue
		}
		const claims = surfaces.map((surface) => bySurface.get(surface)![0])
		const reference = claims[0]
		const signs = claims.map((piece) => (dot(piece.dir, reference.dir) >= 0 ? 1 : -1))
		const sewPair = (first: AtomicPiece, second: AtomicPiece) => {
			const firstSign = dot(first.dir, reference.dir) >= 0 ? 1 : -1
			const a = firstSign > 0 ? first : second
			const b = a === first ? second : first
			seamPieces.push({
				a,
				b,
				surfaces: [a.edge.surface, b.edge.surface],
				edgeIds: [a.edge.id, b.edge.id],
				startCluster: -1,
				endCluster: -1,
			})
		}
		if (claims.length === 1) {
			markUnsewn(claims[0])
			addIssue(gaps, [claims[0].edge.surface], [claims[0].edge.id])
			continue
		}
		if (claims.length === 2) {
			const [first, second] = claims
			const pair = pairKey(first.edge.surface, second.edge.surface)
			if (options.separate.has(pair)) {
				markUnsewn(first)
				markUnsewn(second)
				addIssue(
					separated,
					[first.edge.surface, second.edge.surface],
					[first.edge.id, second.edge.id]
				)
				continue
			}
			if (signs[0] === signs[1]) {
				markUnsewn(first)
				markUnsewn(second)
				addIssue(
					overlaps,
					[first.edge.surface, second.edge.surface],
					[first.edge.id, second.edge.id]
				)
				continue
			}
			sewPair(first, second)
			continue
		}
		const explicitPairs: [number, number][] = []
		for (let i = 0; i < surfaces.length; i++) {
			for (let j = i + 1; j < surfaces.length; j++) {
				if (options.pairs.has(pairKey(surfaces[i], surfaces[j])))
					explicitPairs.push([surfaces[i], surfaces[j]])
			}
		}
		if (explicitPairs.length === 1) {
			const [surfaceA, surfaceB] = explicitPairs[0]
			const first = bySurface.get(surfaceA)![0]
			const second = bySurface.get(surfaceB)![0]
			for (const piece of claims) {
				if (piece === first || piece === second) continue
				markUnsewn(piece)
				addIssue(gaps, [piece.edge.surface], [piece.edge.id])
			}
			if (dot(first.dir, reference.dir) * dot(second.dir, reference.dir) > 0) {
				markUnsewn(first)
				markUnsewn(second)
				addIssue(
					overlaps,
					[first.edge.surface, second.edge.surface],
					[first.edge.id, second.edge.id]
				)
				continue
			}
			sewPair(first, second)
			continue
		}
		for (const piece of claims) markUnsewn(piece)
		addIssue(
			ambiguous,
			surfaces,
			claims.map((piece) => piece.edge.id)
		)
	}
	return { seamPieces, gaps, overlaps, ambiguous, separated }
}

function clusterStations(
	seamPieces: SeamPiece[],
	tolerance: number
): { stations: RawStation[]; clusters: { point: V3 }[] } {
	const stationSet = new Set<RawStation>()
	for (const seam of seamPieces) {
		stationSet.add(seam.a.startStation)
		stationSet.add(seam.a.endStation)
		stationSet.add(seam.b.startStation)
		stationSet.add(seam.b.endStation)
	}
	const stations = [...stationSet]
	const parent = stations.map((_, i) => i)
	const find = (i: number): number => {
		let root = i
		while (parent[root] !== root) root = parent[root]
		let node = i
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
	const cell = Math.max(tolerance * 4, 1e-9)
	const grid = new Map<string, number[]>()
	for (const [index, station] of stations.entries()) {
		const key = spatialCellKey(station.point[0], station.point[1], station.point[2], cell)
		const bucket = grid.get(key)
		if (bucket) bucket.push(index)
		else grid.set(key, [index])
	}
	for (const [index, station] of stations.entries()) {
		forNeighborCells(station.point[0], station.point[1], station.point[2], cell, (key) => {
			const bucket = grid.get(key)
			if (!bucket) return
			for (const otherIndex of bucket) {
				if (otherIndex <= index) continue
				const other = stations[otherIndex]
				if (dist(station.point, other.point) <= tolerance + 1e-12) union(index, otherIndex)
			}
		})
	}
	const clusterByRoot = new Map<number, number>()
	const sumByCluster: { point: V3; count: number }[] = []
	for (const [index, station] of stations.entries()) {
		const root = find(index)
		let cluster = clusterByRoot.get(root)
		if (cluster === undefined) {
			cluster = sumByCluster.length
			clusterByRoot.set(root, cluster)
			sumByCluster.push({ point: [0, 0, 0], count: 0 })
		}
		const sum = sumByCluster[cluster]
		sum.point[0] += station.point[0]
		sum.point[1] += station.point[1]
		sum.point[2] += station.point[2]
		sum.count++
		station.cluster = cluster
	}
	const clusters = sumByCluster.map(({ point, count }) => ({
		point: [point[0] / count, point[1] / count, point[2] / count] as V3,
	}))
	for (const seam of seamPieces) {
		seam.startCluster = seam.a.startStation.cluster
		seam.endCluster = seam.a.endStation.cluster
	}
	return { stations, clusters }
}

function buildSeamChains(seamPieces: SeamPiece[], clusters: readonly { point: V3 }[]): SeamChain[] {
	const chains: SeamChain[] = []
	const used = new Set<number>()
	const byPair = new Map<string, number[]>()
	for (const [index, seam] of seamPieces.entries()) {
		const [s0, s1] =
			seam.surfaces[0] < seam.surfaces[1] ? seam.surfaces : [seam.surfaces[1], seam.surfaces[0]]
		const key = `${s0},${s1}`
		const list = byPair.get(key)
		if (list) list.push(index)
		else byPair.set(key, [index])
	}
	for (const pairKey of [...byPair.keys()].sort()) {
		const pieceIndices = byPair.get(pairKey)!
		const adjacency = new Map<number, { piece: number; other: number }[]>()
		const addAdjacency = (from: number, entry: { piece: number; other: number }) => {
			const list = adjacency.get(from)
			if (list) list.push(entry)
			else adjacency.set(from, [entry])
		}
		for (const pieceIndex of pieceIndices) {
			const seam = seamPieces[pieceIndex]
			addAdjacency(seam.startCluster, { piece: pieceIndex, other: seam.endCluster })
			addAdjacency(seam.endCluster, { piece: pieceIndex, other: seam.startCluster })
		}
		for (const list of adjacency.values()) list.sort((a, b) => a.piece - b.piece)
		for (const startIndex of pieceIndices) {
			if (used.has(startIndex)) continue
			const startSeam = seamPieces[startIndex]
			const startDegree = adjacency.get(startSeam.startCluster)?.length ?? 0
			const endDegree = adjacency.get(startSeam.endCluster)?.length ?? 0
			let currentCluster =
				startDegree <= 1
					? startSeam.startCluster
					: endDegree <= 1
						? startSeam.endCluster
						: startSeam.startCluster
			const chainClusters: number[] = [currentCluster]
			const chainPieces: number[] = []
			let closed = false
			while (true) {
				const candidates = (adjacency.get(currentCluster) ?? []).filter(
					(entry) => !used.has(entry.piece)
				)
				if (!candidates.length) break
				const next = candidates[0]
				used.add(next.piece)
				chainPieces.push(next.piece)
				if (next.other === chainClusters[0]) {
					closed = true
					break
				}
				currentCluster = next.other
				chainClusters.push(currentCluster)
			}
			if (!chainPieces.length) continue
			const verticesClusters = chainClusters
			let length = 0
			for (let i = 0; i + 1 < chainClusters.length; i++)
				length += dist(clusters[chainClusters[i]].point, clusters[chainClusters[i + 1]].point)
			if (closed && verticesClusters.length > 1)
				length += dist(
					clusters[verticesClusters[verticesClusters.length - 1]].point,
					clusters[verticesClusters[0]].point
				)
			const surfaces = new Set<number>()
			const edgeIds = new Set<string>()
			for (const pieceIndex of chainPieces) {
				const seam = seamPieces[pieceIndex]
				surfaces.add(seam.surfaces[0])
				surfaces.add(seam.surfaces[1])
				edgeIds.add(seam.edgeIds[0])
				edgeIds.add(seam.edgeIds[1])
			}
			chains.push({
				surfaces: [...surfaces].sort((a, b) => a - b),
				edgeIds: [...edgeIds].sort(),
				closed,
				length,
				clusterIds: verticesClusters,
			})
		}
	}
	// Ensure every cluster that belongs to a sewn seam is represented even in
	// unusual branching configurations.
	const represented = new Set(chains.flatMap((chain) => chain.clusterIds))
	for (const seam of seamPieces) {
		for (const cluster of [seam.startCluster, seam.endCluster]) {
			if (represented.has(cluster)) continue
			represented.add(cluster)
			chains.push({
				surfaces: [...seam.surfaces].sort((a, b) => a - b),
				edgeIds: [...seam.edgeIds].sort(),
				closed: false,
				length: 0,
				clusterIds: [cluster],
			})
		}
	}
	return chains
}

function combineUntouched(surfaces: readonly SurfaceData[]): MeshBase {
	const vectors: Vector3[] = []
	const faces: [number, number, number][] = []
	for (const surface of surfaces) {
		const offset = vectors.length
		for (const v of surface.vectors) vectors.push(new Vector3(v[0], v[1], v[2]))
		for (const face of surface.faces) {
			faces.push([face[0] + offset, face[1] + offset, face[2] + offset] as [number, number, number])
		}
	}
	return MeshBase.preservingTopology(faces, vectors)
}

function reportCounts(edges: BoundaryEdge[]): { unmatchedEdges: number; sewnEdges: number } {
	let unmatchedEdges = 0
	let sewnEdges = 0
	for (const edge of edges) {
		if (edge.sawUnsewn || !edge.fullySewn) unmatchedEdges++
		else sewnEdges++
	}
	return { unmatchedEdges, sewnEdges }
}

/**
 * Sew independent open surfaces into a solid without Boolean operations.
 *
 * Coincident boundary edges from different surfaces are matched only within
 * `tolerance` (default `1e-6`), with longer edges split at samples from the
 * opposing sides. Each matched run is reused as one ordered seam. Same-facing
 * coincident edges are reported as overlaps; seams with more than two claiming
 * surfaces are reported as ambiguous with every competing edge ID, unless an
 * explicit `pairs` entry selects one pair. If any overlap or ambiguity remains,
 * the inputs are returned combined and untouched. `separate` preserves facing
 * seams as intentional gaps with independent components. Boundary edges shorter
 * than `tolerance` cannot be reconciled and are reported as gaps.
 */
export function sewSurfacesBase(
	surfaces: readonly MeshBase[],
	options?: SurfaceSewingOptions
): SurfaceSewingResult {
	if (!Array.isArray(surfaces) || surfaces.length === 0)
		throw new Error('sewSurfaces: surfaces must be a non-empty array of meshes')
	const surfaceData = validateSurfaces(surfaces)
	const normalized = validateOptions(surfaceData.length, options)
	const tolerance = normalized.tolerance
	const edges = extractBoundaryEdges(surfaceData)
	const boundaryEdges: SurfaceBoundaryEdgeInfo[] = edges.map((edge) => ({
		id: edge.id,
		surface: edge.surface,
		edge: edge.edge,
		from: [...edge.p0] as [number, number, number],
		to: [...edge.p1] as [number, number, number],
		face: edge.face,
	}))
	findCoincidences(edges, tolerance)
	const pieces = buildAtomicPieces(edges, tolerance)
	const groups = groupPieces(pieces, tolerance)
	const classified = classifyPieces(pieces, groups, normalized)
	// Edges shorter than tolerance collapse to no atomic pieces; keep them
	// reported as unmatched gaps instead of silently dropping them.
	for (const edge of edges) {
		if (edge.pieces.length === 0) {
			edge.sawUnsewn = true
			addIssue(classified.gaps, [edge.surface], [edge.id])
		}
	}

	const failResult = (): SurfaceSewingResult => {
		const counts = reportCounts(edges)
		return {
			mesh: combineUntouched(surfaceData),
			report: {
				ok: false,
				tolerance,
				boundaryEdges,
				seams: [],
				gaps: classified.gaps.issues,
				overlaps: classified.overlaps.issues,
				ambiguous: classified.ambiguous.issues,
				separated: classified.separated.issues,
				unmatchedEdges: counts.unmatchedEdges,
				sewnEdges: 0,
			},
		}
	}
	if (classified.ambiguous.issues.length > 0 || classified.overlaps.issues.length > 0)
		return failResult()

	const { stations, clusters } = clusterStations(classified.seamPieces, tolerance)
	const chains = buildSeamChains(classified.seamPieces, clusters)

	const outputVectors: Vector3[] = []
	const clusterOutputIndex = new Map<number, number>()
	const allocateCluster = (cluster: number): number => {
		const existing = clusterOutputIndex.get(cluster)
		if (existing !== undefined) return existing
		const point = clusters[cluster].point
		const index = outputVectors.length
		outputVectors.push(new Vector3(point[0], point[1], point[2]))
		clusterOutputIndex.set(cluster, index)
		return index
	}
	for (const chain of chains) for (const cluster of chain.clusterIds) allocateCluster(cluster)
	for (let cluster = 0; cluster < clusters.length; cluster++) allocateCluster(cluster)

	const sewnPieces = new Set<AtomicPiece>()
	for (const seam of classified.seamPieces) {
		sewnPieces.add(seam.a)
		sewnPieces.add(seam.b)
	}
	for (const edge of edges) {
		edge.fullySewn =
			edge.pieces.length > 0 &&
			edge.pieces.every((piece) => sewnPieces.has(piece)) &&
			!edge.sawUnsewn
	}

	const splitByEdge = new Map<BoundaryEdge, { t: number; cluster: number }[]>()
	const endpointTol = tolerance + 1e-12
	for (const seam of classified.seamPieces) {
		for (const piece of [seam.a, seam.b]) {
			const list = splitByEdge.get(piece.edge) ?? []
			for (const station of [piece.startStation, piece.endStation]) {
				if (station.t <= endpointTol || station.t >= piece.edge.length - endpointTol) continue
				if (
					list.some(
						(entry) => entry.cluster === station.cluster || Math.abs(entry.t - station.t) <= 1e-12
					)
				)
					continue
				list.push({ t: station.t, cluster: station.cluster })
			}
			list.sort((a, b) => a.t - b.t)
			splitByEdge.set(piece.edge, list)
		}
	}

	const originalVertexCluster = surfaceData.map(() => new Map<number, number>())
	for (const seam of classified.seamPieces) {
		for (const piece of [seam.a, seam.b]) {
			for (const station of [piece.startStation, piece.endStation]) {
				const map = originalVertexCluster[piece.edge.surface]
				if (station.t <= endpointTol) {
					const existing = map.get(piece.edge.from)
					if (existing === undefined || station.cluster < existing)
						map.set(piece.edge.from, station.cluster)
				} else if (station.t >= piece.edge.length - endpointTol) {
					const existing = map.get(piece.edge.to)
					if (existing === undefined || station.cluster < existing)
						map.set(piece.edge.to, station.cluster)
				}
			}
		}
	}

	const edgeByFaceEdge = surfaceData.map(() => new Map<string, BoundaryEdge>())
	for (const edge of edges) edgeByFaceEdge[edge.surface].set(`${edge.face}:${edge.faceEdge}`, edge)

	const outputFaces: [number, number, number][] = []
	for (const [surfaceIndex, surface] of surfaceData.entries()) {
		const localVertexIndex = new Map<number, number>()
		const mapOriginalVertex = (vertexIndex: number): number => {
			const cluster = originalVertexCluster[surfaceIndex].get(vertexIndex)
			if (cluster !== undefined) return allocateCluster(cluster)
			const existing = localVertexIndex.get(vertexIndex)
			if (existing !== undefined) return existing
			const v = surface.vectors[vertexIndex]
			const index = outputVectors.length
			outputVectors.push(new Vector3(v[0], v[1], v[2]))
			localVertexIndex.set(vertexIndex, index)
			return index
		}
		for (const [fi, face] of surface.faces.entries()) {
			const mapped = face.map(mapOriginalVertex) as [number, number, number]
			const edgeSplits: (number[] | undefined)[] = []
			for (let k = 0; k < 3; k++) {
				const edge = edgeByFaceEdge[surfaceIndex].get(`${fi}:${k}`)
				if (!edge) {
					edgeSplits.push(undefined)
					continue
				}
				const splitStations = splitByEdge.get(edge) ?? []
				if (!splitStations.length) {
					edgeSplits.push(undefined)
					continue
				}
				edgeSplits.push(splitStations.map((station) => allocateCluster(station.cluster)))
			}
			if (edgeSplits.every((splits) => splits === undefined)) {
				outputFaces.push(mapped)
				continue
			}
			let triangles: [number, number, number][] = [mapped]
			for (let k = 0; k < 3; k++) {
				const splits = edgeSplits[k]
				if (!splits || !splits.length) continue
				const from = mapped[k]
				const to = mapped[(k + 1) % 3]
				const triangleIndex = triangles.findIndex((tri) => {
					for (let j = 0; j < 3; j++) {
						if (tri[j] === from && tri[(j + 1) % 3] === to) return true
					}
					return false
				})
				if (triangleIndex === -1)
					throw new Error(
						`sewSurfaces: surface ${surfaceIndex} face ${fi} could not split edge ${from}->${to}`
					)
				const triangle = triangles[triangleIndex]
				let j = 0
				for (; j < 3; j++) {
					if (triangle[j] === from && triangle[(j + 1) % 3] === to) break
				}
				const third = triangle[(j + 2) % 3]
				const sequence = [from, ...splits, to]
				const replacement: [number, number, number][] = []
				for (let s = 0; s + 1 < sequence.length; s++)
					replacement.push([sequence[s], sequence[s + 1], third])
				triangles = [
					...triangles.slice(0, triangleIndex),
					...replacement,
					...triangles.slice(triangleIndex + 1),
				]
			}
			outputFaces.push(...triangles)
		}
	}
	const counts = reportCounts(edges)
	const seamReport: SurfaceSeamInfo[] = chains.map((chain) => ({
		surfaces: chain.surfaces,
		edgeIds: chain.edgeIds,
		closed: chain.closed,
		length: chain.length,
		vertices: chain.clusterIds.map(
			(cluster) => [...clusters[cluster].point] as [number, number, number]
		),
	}))
	void stations
	return {
		mesh: MeshBase.preservingTopology(outputFaces, outputVectors),
		report: {
			ok: true,
			tolerance,
			boundaryEdges,
			seams: seamReport,
			gaps: classified.gaps.issues,
			overlaps: classified.overlaps.issues,
			ambiguous: classified.ambiguous.issues,
			separated: classified.separated.issues,
			unmatchedEdges: counts.unmatchedEdges,
			sewnEdges: counts.sewnEdges,
		},
	}
}
