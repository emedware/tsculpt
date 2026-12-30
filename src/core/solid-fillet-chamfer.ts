import earcut from 'earcut'
import { analyzeGeometry } from './geometry-utils'
import { generation } from './globals'
import { epsilon } from './math'
import { type NamedOrAnonymousCollection, normalizeNamedCollection } from './named-collections'
import { copyMeshSelectionMetadata } from './selection-metadata'
import { Vector3 } from './types/bunches'
import { AMesh, MeshBase } from './types/mesh'

type V3 = [number, number, number]
type Numbers3 = readonly [number, number, number]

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
const norm = (a: V3): V3 => {
	const l = len(a)
	return l > 0 ? scale(a, 1 / l) : [0, 0, 0]
}
const toV3 = (v: readonly number[]): V3 => [v[0], v[1], v[2]]

export interface SolidFacet {
	normal: V3
	offset: number
	loop: number[]
	faces: number[]
}

export interface SolidFacetEdge {
	facets: [number, number]
	endpoints: [number, number]
	length: number
}

export interface SolidFacetAnalysis {
	facets: SolidFacet[]
	edges: SolidFacetEdge[]
	vertexFacetCounts: number[]
	concaveEdges: SolidFacetEdge[]
	shortestEdge: number
	interior: V3
	/** Vertices on facet boundaries that are neither corners (3 facets) nor straight (2 facets, collinear) */
	irregularVertices: number[]
	/** Macro facet edges (corner-to-corner) not shared by exactly two facets */
	boundaryFacetEdges: number
}

interface FaceInfo {
	normal: V3
	offset: number
}

function assertSize(value: number, label: string): void {
	if (!Number.isFinite(value) || value < 0)
		throw new Error(`${label} must be a finite non-negative number (got ${value})`)
}

function assertSegments(value: number | { segments?: number } | undefined): number | undefined {
	const v = value !== null && typeof value === 'object' ? value.segments : value
	if (v === undefined) return undefined
	if (!Number.isInteger(v) || v < 1)
		throw new Error(`fillet segments must be a positive integer (got ${v})`)
	return v
}

const edgeKey = (a: number, b: number) => (a < b ? `${a}:${b}` : `${b}:${a}`)

/** A mesh edge identified by its endpoint vertex indices. */
export type SolidEdgeRef =
	| readonly [number, number]
	| { a: number; b: number }
	| { endpoints: readonly [number, number] }

export interface SolidEdgeInfo {
	a: number
	b: number
	endpoints: [number, number]
	/** Facet ids on either side of the edge. */
	facets: [number, number]
	/** Angle between facet normals in degrees (the facet turn). */
	angleDegrees: number
	turnDegrees: number
	midpoint: V3
	length: number
	concave: boolean
}

export type SolidEdgeSelectionPredicate = (edge: SolidEdgeInfo) => boolean

/**
 * Selection for {@link chamferMesh}/{@link filletMesh} (and the `AMesh`
 * methods). Criteria present in one object are unioned. With no criteria,
 * every feature edge (facet turn at least `creaseAngleDegrees`, default
 * 30°) is selected and smooth/coplanar seams are excluded.
 */
export interface SolidEdgeSelectionOptions {
	/** Explicit edge sets, by endpoint vertex indices. Unknown edges throw. */
	edges?: Iterable<SolidEdgeRef>
	/** Position selection: edges whose midpoint is within tolerance of `at`. */
	at?: readonly [number, number, number]
	position?: readonly [number, number, number]
	tolerance?: number
	nearTolerance?: number
	/** Select edges whose facet turn is at least this many degrees. */
	minAngleDegrees?: number
	minTurnDegrees?: number
	angleDegrees?: number
	/** Feature threshold for default selection / chain expansion (default 30). */
	creaseAngleDegrees?: number
	creaseThresholdDegrees?: number
	/** Seed edges; selection expands to their connected component of feature edges sharing endpoints (chains and closed loops). */
	connectedTo?: Iterable<SolidEdgeRef>
	chainFrom?: Iterable<SolidEdgeRef>
	seedEdges?: Iterable<SolidEdgeRef>
	/** Expand the selection to the connected component of its edges (chains and loops). */
	connected?: boolean
	loop?: boolean
	/** Predicate over candidate facet-boundary edges. */
	predicate?: SolidEdgeSelectionPredicate
	where?: SolidEdgeSelectionPredicate
}

/** Station payload without identity, used by keyed station records. */
export interface RadiusStationPayload {
	/** Distance along the selected chain arc length from its start. */
	at: number
	/** Non-negative fillet radius at this station. */
	radius: number
}

export interface RadiusStation extends RadiusStationPayload {
	/** Stable station identifier used in diagnostics. Defaults to `station[<index>]`. */
	id?: string
}

export interface FilletOptions extends SolidEdgeSelectionOptions {
	segments?: number
	/** Radius profile stations interpolated by selected-chain arc length. */
	radiusStations?: NamedOrAnonymousCollection<RadiusStationPayload>
	/** Alias for `radiusStations`. */
	stations?: NamedOrAnonymousCollection<RadiusStationPayload>
}

export interface VariableFilletOptions extends SolidEdgeSelectionOptions {
	segments?: number
	radiusStations?: NamedOrAnonymousCollection<RadiusStationPayload>
	/** Alias for `radiusStations`. */
	stations?: NamedOrAnonymousCollection<RadiusStationPayload>
	/** Uniform fallback radius when stations are empty or omitted. */
	radius?: number
}

export type SolidChamferOptions =
	| SolidEdgeSelectionOptions
	| readonly SolidEdgeRef[]
	| SolidEdgeSelectionPredicate

export type SolidFilletOptions =
	| number
	| FilletOptions
	| readonly SolidEdgeRef[]
	| SolidEdgeSelectionPredicate
	| { segments?: number }

export type SolidFilletRadiusInput = number | readonly RadiusStation[] | VariableFilletOptions

function edgeRefPair(ref: SolidEdgeRef): [number, number] {
	if (Array.isArray(ref)) return [ref[0], ref[1]]
	const r = ref as { a?: number; b?: number; endpoints?: readonly [number, number] }
	if (r.endpoints) return [r.endpoints[0], r.endpoints[1]]
	return [r.a!, r.b!]
}

interface NormalizedSelection {
	edges: SolidEdgeRef[] | undefined
	at: readonly [number, number, number] | undefined
	tolerance: number | undefined
	minAngle: number | undefined
	crease: number
	seeds: SolidEdgeRef[] | undefined
	predicate: SolidEdgeSelectionPredicate | undefined
	connected: boolean
	hasCriteria: boolean
}

function normalizeSelection(
	input: SolidChamferOptions | SolidFilletOptions | undefined,
	extra?: { segments?: number }
): NormalizedSelection {
	let o: SolidEdgeSelectionOptions = {}
	if (Array.isArray(input)) o = { edges: input as readonly SolidEdgeRef[] }
	else if (typeof input === 'function') o = { predicate: input as SolidEdgeSelectionPredicate }
	else if (input && typeof input === 'object') o = input as SolidEdgeSelectionOptions
	const edges = o.edges ? [...o.edges] : undefined
	const seeds = o.connectedTo
		? [...o.connectedTo]
		: o.chainFrom
			? [...o.chainFrom]
			: o.seedEdges
				? [...o.seedEdges]
				: undefined
	const at = o.at ?? o.position
	const tolerance = o.tolerance ?? o.nearTolerance
	const minAngle = o.minAngleDegrees ?? o.minTurnDegrees ?? o.angleDegrees
	const crease = o.creaseAngleDegrees ?? o.creaseThresholdDegrees ?? 30
	if (!Number.isFinite(crease) || crease < 0 || crease > 180)
		throw new Error(`crease angle must be a finite number in [0, 180] (got ${crease})`)
	if (minAngle !== undefined && (!Number.isFinite(minAngle) || minAngle < 0 || minAngle > 180))
		throw new Error(`minimum angle must be a finite number in [0, 180] (got ${minAngle})`)
	if (tolerance !== undefined && (!Number.isFinite(tolerance) || tolerance < 0))
		throw new Error(`selection tolerance must be a finite non-negative number (got ${tolerance})`)
	if (at !== undefined && (at.length !== 3 || !at.every(Number.isFinite)))
		throw new Error('selection position must be a finite [x, y, z] point')
	const predicate = o.predicate ?? o.where
	void extra
	return {
		connected: o.connected ?? o.loop ?? false,
		edges,
		at,
		tolerance,
		minAngle,
		crease,
		seeds,
		predicate,
		hasCriteria:
			edges !== undefined ||
			at !== undefined ||
			minAngle !== undefined ||
			seeds !== undefined ||
			predicate !== undefined,
	}
}

/**
 * Group coplanar connected triangles into planar facets and build
 * facet adjacency (edge→facets, vertex→facets) with dihedral convexity.
 * Assumes a consistently oriented mesh; qualification is separate.
 */
export function analyzeSolidFacets(mesh: AMesh): SolidFacetAnalysis {
	const faces = mesh.faces
	const vectors = mesh.vectors.map((v) => toV3(v) as V3)
	// Guard before any indexing below: malformed meshes get the same
	// descriptive error as the qualification check, not a raw TypeError.
	for (let i = 0; i < vectors.length; i++)
		if (!vectors[i].every(Number.isFinite))
			throw new Error(
				'chamfer/fillet rejected: a closed manifold solid is required (non-finite vertex coordinates)'
			)
	for (let fi = 0; fi < faces.length; fi++) {
		const face = faces[fi]
		if (
			face.length !== 3 ||
			face.some((idx) => !Number.isInteger(idx) || idx < 0 || idx >= vectors.length) ||
			new Set(face).size !== 3
		)
			throw new Error(
				`chamfer/fillet rejected: a closed manifold solid is required (face ${fi} references an invalid vertex)`
			)
	}
	let diag = 0
	const min: V3 = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY]
	const max: V3 = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY]
	for (const v of vectors)
		for (let i = 0; i < 3; i++) {
			min[i] = Math.min(min[i], v[i])
			max[i] = Math.max(max[i], v[i])
		}
	diag = len(sub(max, min)) || 1
	const planeTol = diag * 1e-7

	const faceInfos: FaceInfo[] = faces.map((face) => {
		const [a, b, c] = face.map((i) => vectors[i]) as [V3, V3, V3]
		const n = norm(cross(sub(b, a), sub(c, a)))
		return { normal: n, offset: dot(n, a) }
	})

	// undirected edge -> incident faces (directed traversal kept for loops)
	const edgeFaces = new Map<string, number[]>()
	faces.forEach((face, fi) => {
		for (let i = 0; i < 3; i++) {
			const k = edgeKey(face[i], face[(i + 1) % 3])
			const arr = edgeFaces.get(k)
			if (arr) arr.push(fi)
			else edgeFaces.set(k, [fi])
		}
	})

	const coplanar = (f1: number, f2: number): boolean => {
		const a = faceInfos[f1]
		const b = faceInfos[f2]
		return dot(a.normal, b.normal) > 1 - 1e-9 && Math.abs(a.offset - b.offset) <= planeTol
	}

	const facetOfFace: number[] = faces.map(() => -1)
	const facets: SolidFacet[] = []
	for (let start = 0; start < faces.length; start++) {
		if (facetOfFace[start] >= 0) continue
		const id = facets.length
		const members: number[] = []
		const queue = [start]
		facetOfFace[start] = id
		while (queue.length) {
			const f = queue.pop()!
			members.push(f)
			const face = faces[f]
			for (let i = 0; i < 3; i++) {
				const k = edgeKey(face[i], face[(i + 1) % 3])
				for (const nb of edgeFaces.get(k) ?? []) {
					if (nb !== f && facetOfFace[nb] < 0 && coplanar(f, nb)) {
						facetOfFace[nb] = id
						queue.push(nb)
					}
				}
			}
		}
		// facet normal/offset from first member (all coplanar)
		const n = faceInfos[members[0]].normal
		facets.push({ normal: n, offset: faceInfos[members[0]].offset, loop: [], faces: members })
	}

	const vertexFacetCounts: number[] = vectors.map(() => 0)
	const vertexFacets: Set<number>[] = vectors.map(() => new Set<number>())
	faces.forEach((face, fi) => {
		for (const v of face) vertexFacets[v]?.add(facetOfFace[fi])
	})
	vertexFacets.forEach((s, i) => {
		vertexFacetCounts[i] = s.size
	})

	// Directed boundary edges per facet -> ordered loop over its corner
	// vertices (those joining exactly three facets). Interior vertices
	// (1 facet, e.g. a fan centre inside a cap) never appear on the loop;
	// straight vertices (2 facets, collinear on a boundary edge) are
	// dropped from the loop so facet edges are corner-to-corner macro
	// edges. A dropped boundary vertex that is not collinear is irregular.
	const irregular = new Set<number>()
	for (const facet of facets) {
		const next = new Map<number, number>()
		for (const fi of facet.faces) {
			const face = faces[fi]
			for (let i = 0; i < 3; i++) {
				const a = face[i]
				const b = face[(i + 1) % 3]
				const neighbours = edgeFaces.get(edgeKey(a, b)) ?? []
				const other = neighbours.find((x) => x !== fi)
				if (other === undefined || facetOfFace[other] !== facetOfFace[fi]) next.set(a, b)
			}
		}
		const rawLoop: number[] = []
		if (next.size) {
			let cur = [...next.keys()][0]
			for (let guard = 0; guard <= next.size; guard++) {
				rawLoop.push(cur)
				const nxt = next.get(cur)
				if (nxt === undefined || nxt === rawLoop[0]) break
				cur = nxt
			}
		}
		const loop: number[] = []
		for (let i = 0; i < rawLoop.length; i++) {
			const v = rawLoop[i]
			if (vertexFacetCounts[v] === 3) {
				loop.push(v)
				continue
			}
			const prev = vectors[rawLoop[(i - 1 + rawLoop.length) % rawLoop.length]]
			const nextV = vectors[rawLoop[(i + 1) % rawLoop.length]]
			const collinear =
				vertexFacetCounts[v] === 2 &&
				len(cross(sub(nextV, vectors[v]), sub(prev, vectors[v]))) <=
					planeTol * Math.max(1, len(sub(nextV, vectors[v]))) &&
				dot(sub(prev, vectors[v]), sub(nextV, vectors[v])) < 0
			if (!collinear) irregular.add(v)
		}
		facet.loop = loop
	}

	// Macro facet edges: consecutive corner pairs in facet loops, grouped
	// by endpoint pair. Each must be shared by exactly two facets.
	const pairFacets = new Map<string, number[]>()
	for (let fi = 0; fi < facets.length; fi++) {
		const loop = facets[fi].loop
		for (let i = 0; i < loop.length; i++) {
			const k = edgeKey(loop[i], loop[(i + 1) % loop.length])
			const arr = pairFacets.get(k)
			if (arr) arr.push(fi)
			else pairFacets.set(k, [fi])
		}
	}
	const edges: SolidFacetEdge[] = []
	let boundaryFacetEdges = 0
	for (const [k, fl] of pairFacets) {
		if (fl.length !== 2) {
			boundaryFacetEdges++
			continue
		}
		const [a, b] = k.split(':').map(Number) as [number, number]
		edges.push({
			facets: [fl[0], fl[1]],
			endpoints: [a, b],
			length: len(sub(vectors[b], vectors[a])),
		})
	}

	// Convexity: sample a point of facet A just inside the edge (toward
	// the facet's loop centroid); it must lie inside plane B. A local
	// sample avoids false positives from far parts of a non-convex facet
	// (e.g. an L-shaped cap) crossing a side plane's extension.
	const concaveEdges: SolidFacetEdge[] = []
	for (const e of edges) {
		let concave = false
		for (const [selfId, otherId] of [
			[e.facets[0], e.facets[1]],
			[e.facets[1], e.facets[0]],
		] as [number, number][]) {
			const loopPts = facets[selfId].loop.map((v) => vectors[v])
			if (!loopPts.length) continue
			const centroid = scale(
				loopPts.reduce((s, p) => add(s, p), [0, 0, 0] as V3),
				1 / loopPts.length
			)
			const pa = vectors[e.endpoints[0]]
			const pb = vectors[e.endpoints[1]]
			const mid = scale(add(pa, pb), 0.5)
			const dir = norm(sub(pb, pa))
			const inwardRaw = sub(centroid, mid)
			const inward = norm(sub(inwardRaw, scale(dir, dot(inwardRaw, dir))))
			const sample = add(mid, scale(inward, e.length * 1e-3))
			const plane = facets[otherId]
			if (dot(plane.normal, sample) - plane.offset > planeTol) concave = true
		}
		if (concave) concaveEdges.push(e)
	}

	const interior: V3 = vectors.length
		? scale(
				vectors.reduce((s, v) => add(s, v), [0, 0, 0] as V3),
				1 / vectors.length
			)
		: [0, 0, 0]
	const shortestEdge = edges.length
		? Math.min(...edges.map((e) => e.length))
		: Number.POSITIVE_INFINITY
	return {
		facets,
		edges,
		vertexFacetCounts,
		concaveEdges,
		shortestEdge,
		interior,
		irregularVertices: [...irregular],
		boundaryFacetEdges,
	}
}

/** Shallowest facet-normal turn treated as a genuine edge (degrees). */
const MIN_FACET_TURN_DEGREES = 30

function qualify(mesh: AMesh, analysis: SolidFacetAnalysis): void {
	const stats = analyzeGeometry(mesh, { diagnostics: 'silent' })
	if (stats.printability !== 'printable')
		throw new Error(
			`chamfer/fillet rejected: a closed manifold solid is required (mesh is ${stats.printability}: ${stats.issues.join('; ') || 'invalid'})`
		)
	if (analysis.boundaryFacetEdges)
		throw new Error(
			'chamfer/fillet rejected: a closed manifold solid is required (a facet edge is not shared by exactly two facets)'
		)
	// Corners join exactly three facets. Interior vertices (1 facet, e.g.
	// a prism cap fan centre) and straight vertices (2 facets, collinear
	// on a facet edge) are ignored; anything else is unsupported.
	for (let i = 0; i < analysis.vertexFacetCounts.length; i++) {
		const count = analysis.vertexFacetCounts[i]
		if (count === 0 || count > 3)
			throw new Error(
				`every vertex must join exactly three planar facets (vertex ${i} joins ${count})`
			)
	}
	if (analysis.irregularVertices.length)
		throw new Error(
			`every vertex must join exactly three planar facets (vertex ${analysis.irregularVertices[0]} is a non-straight boundary vertex joining ${analysis.vertexFacetCounts[analysis.irregularVertices[0]]})`
		)
	for (const facet of analysis.facets)
		if (facet.loop.length < 3)
			throw new Error(
				'every vertex must join exactly three planar facets (a facet has fewer than three corner vertices)'
			)
	if (analysis.concaveEdges.length)
		throw new Error(
			`concave edges are not supported (${analysis.concaveEdges.length} concave edge(s) found)`
		)
	// Curvature: adjacent facets meeting at a very shallow angle are a
	// tessellated curved surface (cylinder/sphere-style sampling), not
	// genuine planar-facet edges.
	// A turn of the threshold (e.g. a 12-sided prism) qualifies. Mesh
	// coordinates are quantized to the `epsilon` grid, which perturbs a
	// facet normal by O(epsilon / shortest edge) — up to several
	// micro-radians — so the threshold needs a scale-aware tolerance for
	// both floating-point noise and coordinate precision.
	let shortestMeshEdge = Number.POSITIVE_INFINITY
	for (const face of mesh.faces) {
		for (let i = 0; i < 3; i++) {
			const a = toV3(mesh.vectors[face[i]])
			const b = toV3(mesh.vectors[face[(i + 1) % 3]])
			const l = len(sub(a, b))
			if (l > 0) shortestMeshEdge = Math.min(shortestMeshEdge, l)
		}
	}
	const cosTurnTolerance = Number.isFinite(shortestMeshEdge)
		? Math.max(1e-12, (8 * epsilon) / shortestMeshEdge)
		: 1e-12
	const cosMinTurn = Math.cos((MIN_FACET_TURN_DEGREES * Math.PI) / 180) + cosTurnTolerance
	for (const e of analysis.edges) {
		const [fa, fb] = e.facets
		if (dot(analysis.facets[fa].normal, analysis.facets[fb].normal) > cosMinTurn)
			throw new Error(
				`curved surfaces are not supported: every vertex must join exactly three planar facets (facet edge between vertices ${e.endpoints[0]} and ${e.endpoints[1]} meets at a shallow angle, indicating a curved tessellation)`
			)
	}
	if (!analysis.edges.length || !Number.isFinite(analysis.shortestEdge))
		throw new Error('chamfer/fillet require a closed manifold solid with facet edges')
}

/** Intersection of three planes n_i·p = rhs_i. */
function intersectPlanes(
	p1: SolidFacet,
	r1: number,
	p2: SolidFacet,
	r2: number,
	p3: SolidFacet,
	r3: number
): V3 {
	const n1 = p1.normal
	const n2 = p2.normal
	const n3 = p3.normal
	const c23 = cross(n2, n3)
	const c31 = cross(n3, n1)
	const c12 = cross(n1, n2)
	const det = dot(n1, c23)
	if (Math.abs(det) < 1e-12) throw new Error('chamfer/fillet: degenerate facet planes at a vertex')
	return scale(add(add(scale(c23, r1), scale(c31, r2)), scale(c12, r3)), 1 / det)
}

function copyMesh(mesh: AMesh): MeshBase {
	return MeshBase.preservingTopology(
		mesh.faces.map((f) => [f[0], f[1], f[2]] as Numbers3),
		mesh.vectors.map((v) => new Vector3(v[0], v[1], v[2]))
	)
}

class Builder {
	verts: Vector3[] = []
	faces: Numbers3[] = []
	interior: V3
	constructor(interior: V3) {
		this.interior = interior
	}
	push(p: V3): number {
		this.verts.push(new Vector3(p[0], p[1], p[2]))
		return this.verts.length - 1
	}
	tri(a: number, b: number, c: number): void {
		const pa = toV3(this.verts[a])
		const pb = toV3(this.verts[b])
		const pc = toV3(this.verts[c])
		const n = cross(sub(pb, pa), sub(pc, pa))
		const cen = scale(add(add(pa, pb), pc), 1 / 3)
		if (dot(n, sub(cen, this.interior)) < 0) this.faces.push([a, c, b])
		else this.faces.push([a, b, c])
	}
	quad(a: number, b: number, c: number, d: number): void {
		this.tri(a, b, c)
		this.tri(a, c, d)
	}
	finish(op: string): MeshBase {
		// Weld coincident vertices (inset corners coincide when the clamped
		// size reaches half an edge and a facet shrinks to a segment/point)
		// and drop faces that degenerate under welding.
		const min: V3 = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY]
		const max: V3 = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY]
		for (const v of this.verts)
			for (let i = 0; i < 3; i++) {
				min[i] = Math.min(min[i], v[i])
				max[i] = Math.max(max[i], v[i])
			}
		const tol = (len(sub(max, min)) || 1) * 1e-9
		// Spatial hash on tol-sized cells; lookup scans the 26 neighbouring
		// cells so coincident points near a bucket boundary still weld.
		const buckets = new Map<string, number[]>()
		const verts: Vector3[] = []
		const cellOf = (v: Vector3) => [
			Math.floor(v[0] / tol),
			Math.floor(v[1] / tol),
			Math.floor(v[2] / tol),
		]
		const indexOf = (v: Vector3): number => {
			const [cx, cy, cz] = cellOf(v)
			for (let dx = -1; dx <= 1; dx++)
				for (let dy = -1; dy <= 1; dy++)
					for (let dz = -1; dz <= 1; dz++) {
						for (const idx of buckets.get(`${cx + dx}:${cy + dy}:${cz + dz}`) ?? []) {
							const o = verts[idx]
							const ddx = v[0] - o[0]
							const ddy = v[1] - o[1]
							const ddz = v[2] - o[2]
							if (ddx * ddx + ddy * ddy + ddz * ddz <= tol * tol) return idx
						}
					}
			const idx = verts.length
			verts.push(v)
			const k = `${cx}:${cy}:${cz}`
			const bucket = buckets.get(k)
			if (bucket) bucket.push(idx)
			else buckets.set(k, [idx])
			return idx
		}
		const faces: Numbers3[] = []
		for (const f of this.faces) {
			const a = indexOf(this.verts[f[0]])
			const bI = indexOf(this.verts[f[1]])
			const c = indexOf(this.verts[f[2]])
			if (a === bI || bI === c || a === c) continue
			const pa = toV3(verts[a])
			const pb = toV3(verts[bI])
			const pc = toV3(verts[c])
			if (len(cross(sub(pb, pa), sub(pc, pa))) <= tol * tol) continue
			faces.push([a, bI, c])
		}
		this.verts = verts
		this.faces = faces
		// Split faces at collinear vertices lying on their edges (trimmed
		// facets share edge lines without sharing the split point), and
		// drop duplicate triangles (a junction patch may coincide with a
		// facet ear). Repeat until stable.
		{
			const seen = new Set<string>()
			this.faces = this.faces.filter((f) => {
				const k = [...f].sort((x, y) => x - y).join(':')
				if (seen.has(k)) return false
				seen.add(k)
				return true
			})
			// Spatial grid over welded vertices so collinear-point searches
			// only visit nearby candidates.
			const weldPts = this.verts.map((v) => toV3(v) as V3)
			const gridCell = Math.max((len(sub(max, min)) || 1) / 25, tol * 10)
			const grid = new Map<string, number[]>()
			weldPts.forEach((pt, vi) => {
				const k = `${Math.floor(pt[0] / gridCell)}:${Math.floor(pt[1] / gridCell)}:${Math.floor(pt[2] / gridCell)}`
				const arr = grid.get(k)
				if (arr) arr.push(vi)
				else grid.set(k, [vi])
			})
			const nearEdge = (pa: V3, pb: V3): number[] => {
				const outIdx: number[] = []
				const x0 = Math.floor((Math.min(pa[0], pb[0]) - tol) / gridCell)
				const x1 = Math.floor((Math.max(pa[0], pb[0]) + tol) / gridCell)
				const y0 = Math.floor((Math.min(pa[1], pb[1]) - tol) / gridCell)
				const y1 = Math.floor((Math.max(pa[1], pb[1]) + tol) / gridCell)
				const z0 = Math.floor((Math.min(pa[2], pb[2]) - tol) / gridCell)
				const z1 = Math.floor((Math.max(pa[2], pb[2]) + tol) / gridCell)
				for (let cx = x0; cx <= x1; cx++)
					for (let cy = y0; cy <= y1; cy++)
						for (let cz = z0; cz <= z1; cz++)
							for (const vi of grid.get(`${cx}:${cy}:${cz}`) ?? []) outIdx.push(vi)
				return outIdx
			}
			for (let iter = 0; iter < 16; iter++) {
				let changed = false
				const out: Numbers3[] = []
				for (const f of this.faces) {
					let splitPts: { pts: number[]; ei: number } | undefined
					for (let ei = 0; ei < 3; ei++) {
						const a = f[ei]
						const b = f[(ei + 1) % 3]
						const pa = toV3(this.verts[a])
						const pb = toV3(this.verts[b])
						const ab = sub(pb, pa)
						const lab = len(ab)
						if (lab <= tol) continue
						const found: { c: number; t: number }[] = []
						for (const c of nearEdge(pa, pb)) {
							if (f.includes(c)) continue
							const pc = weldPts[c]
							const ac = sub(pc, pa)
							if (len(cross(ab, ac)) > tol * lab) continue
							const t = dot(ac, ab) / (lab * lab)
							if (t > 1e-7 && t < 1 - 1e-7) found.push({ c, t })
						}
						if (found.length) {
							found.sort((x, y) => x.t - y.t)
							splitPts = { pts: found.map((x) => x.c), ei }
							break
						}
					}
					if (splitPts) {
						changed = true
						const { pts, ei } = splitPts
						const chain = [f[ei], ...pts, f[(ei + 1) % 3]]
						const x = f[(ei + 2) % 3]
						for (let k = 0; k + 1 < chain.length; k++) out.push([chain[k], chain[k + 1], x])
					} else out.push(f)
				}
				const seen2 = new Set<string>()
				this.faces = out.filter((f) => {
					const k = [...f].sort((x, y) => x - y).join(':')
					if (seen2.has(k)) return false
					seen2.add(k)
					return true
				})
				if (!changed) break
			}
		}
		// Enforce consistent orientation by propagation across shared
		// edges (per-face centroid heuristics can misjudge acute corners),
		// then flip globally if the signed volume is negative.
		{
			const edgeFaces = new Map<string, number[]>()
			this.faces.forEach((face, fi) => {
				for (let i = 0; i < 3; i++) {
					const k = edgeKey(face[i], face[(i + 1) % 3])
					const arr = edgeFaces.get(k)
					if (arr) arr.push(fi)
					else edgeFaces.set(k, [fi])
				}
			})
			const directionOf = (fi: number, a: number, b: number): boolean => {
				const face = this.faces[fi]
				return face.includes(a) && face[(face.indexOf(a) + 1) % 3] === b
			}
			const visited = new Set<number>()
			for (let seed = 0; seed < this.faces.length; seed++) {
				if (visited.has(seed)) continue
				visited.add(seed)
				const queue = [seed]
				while (queue.length) {
					const fi = queue.pop()!
					const face = this.faces[fi]
					for (let i = 0; i < 3; i++) {
						const from = face[i]
						const to = face[(i + 1) % 3]
						for (const nb of edgeFaces.get(edgeKey(from, to)) ?? []) {
							if (nb === fi || visited.has(nb)) continue
							if (directionOf(nb, from, to)) {
								const nf = this.faces[nb]
								this.faces[nb] = [nf[0], nf[2], nf[1]]
							}
							visited.add(nb)
							queue.push(nb)
						}
					}
				}
			}
			let volume6 = 0
			for (const face of this.faces) {
				const [pa, pb, pc] = face.map((i) => toV3(verts[i])) as [V3, V3, V3]
				volume6 += dot(pa, cross(pb, pc))
			}
			if (volume6 < 0) this.faces = this.faces.map((f) => [f[0], f[2], f[1]] as Numbers3)
		}
		const mesh = MeshBase.preservingTopology(this.faces, this.verts)
		const stats = analyzeGeometry(mesh, { diagnostics: 'silent' })
		if (stats.printability !== 'printable') {
			throw new Error(
				`${op} result failed validation (${stats.printability}: ${stats.issues.join('; ')})`
			)
		}
		return mesh
	}
}

function buildVertexFacets(analysis: SolidFacetAnalysis, mesh: AMesh): number[][] {
	const faceFacet: number[] = []
	for (let fid = 0; fid < analysis.facets.length; fid++)
		for (const fi of analysis.facets[fid].faces) faceFacet[fi] = fid
	const sets = mesh.vectors.map(() => new Set<number>())
	mesh.faces.forEach((face, fi) => {
		for (const v of face) sets[v]?.add(faceFacet[fi])
	})
	return sets.map((s) => [...s])
}

function cornerVertices(analysis: SolidFacetAnalysis): number[] {
	const out: number[] = []
	analysis.vertexFacetCounts.forEach((c, i) => {
		if (c === 3) out.push(i)
	})
	return out
}

const sinBetween = (a: V3, b: V3): number => len(cross(a, b))

/**
 * Largest size whose inset/tangent segment on every facet edge still has
 * non-negative length: for unit size, a corner offset projected along an
 * edge endpoint consumes part of that edge; the bound is
 * edgeLength / (projection from both facet-edge endpoints), minimised
 * over every (facet, macro-edge) pair.
 */
function edgeRoomBound(
	mesh: AMesh,
	analysis: SolidFacetAnalysis,
	unitOffset: (facetId: number, v: number) => V3
): number {
	let bound = Number.POSITIVE_INFINITY
	for (let fi = 0; fi < analysis.facets.length; fi++) {
		const loop = analysis.facets[fi].loop
		for (let i = 0; i < loop.length; i++) {
			const u = loop[i]
			const w = loop[(i + 1) % loop.length]
			const pu = mesh.vectors[u]
			const pw = mesh.vectors[w]
			const dir = norm(sub(toV3(pw), toV3(pu)))
			const projU = dot(unitOffset(fi, u), dir)
			const projW = dot(unitOffset(fi, w), scale(dir, -1))
			const denom = projU + projW
			if (denom > 1e-12) bound = Math.min(bound, len(sub(toV3(pw), toV3(pu))) / denom)
		}
	}
	return bound
}

/** Legacy uniform chamfer (all edges, convex trihedral solids only). */
function chamferMeshLegacy(
	mesh: AMesh,
	distance: number,
	precomputed?: SolidFacetAnalysis
): MeshBase {
	assertSize(distance, 'chamfer distance')
	const analysis = precomputed ?? analyzeSolidFacets(mesh)
	if (!precomputed) qualify(mesh, analysis)
	if (distance === 0) return copyMesh(mesh)
	const { facets, edges, interior } = analysis
	const b = new Builder(interior)
	const vFacets = buildVertexFacets(analysis, mesh)
	const pos = mesh.vectors.map((v) => toV3(v))

	// Inset corner geometry per (facet, corner vertex) at a given size:
	// facet plane F, and the other two facet planes offset inward so the
	// in-plane perpendicular distance from each edge line of F is `size`
	// (a plane offset of size·sinα, α = angle between the normals).
	const insetGeom = (facetId: number, v: number, size: number): V3 => {
		const others = vFacets[v].filter((f) => f !== facetId)
		return intersectPlanes(
			facets[facetId],
			facets[facetId].offset,
			facets[others[0]],
			facets[others[0]].offset -
				size * sinBetween(facets[facetId].normal, facets[others[0]].normal),
			facets[others[1]],
			facets[others[1]].offset - size * sinBetween(facets[facetId].normal, facets[others[1]].normal)
		)
	}
	const room = edgeRoomBound(mesh, analysis, (fi, v) => sub(insetGeom(fi, v, 1), pos[v]))
	const size = Math.min(distance, analysis.shortestEdge / 2, room)
	if (!(size > 0)) throw new Error('chamfer distance degenerates the solid')

	const insetIdx = new Map<string, number>()
	const insetPoint = (facetId: number, v: number): number => {
		const key = `${facetId}:${v}`
		const hit = insetIdx.get(key)
		if (hit !== undefined) return hit
		const idx = b.push(insetGeom(facetId, v, size))
		insetIdx.set(key, idx)
		return idx
	}

	// Inset facets (fan over convex loop)
	for (let fi = 0; fi < facets.length; fi++) {
		const loop = facets[fi].loop
		if (loop.length < 3) throw new Error('chamfer/fillet: facet with degenerate inset polygon')
		const ids = loop.map((v) => insetPoint(fi, v))
		for (let i = 1; i + 1 < ids.length; i++) b.tri(ids[0], ids[i], ids[i + 1])
	}
	// Edge bands
	for (const e of edges) {
		const [fa, fb] = e.facets
		const [u, v] = e.endpoints
		b.quad(insetPoint(fa, u), insetPoint(fa, v), insetPoint(fb, v), insetPoint(fb, u))
	}
	// Corner triangles
	for (const v of cornerVertices(analysis)) {
		const [f1, f2, f3] = vFacets[v]
		b.tri(insetPoint(f1, v), insetPoint(f2, v), insetPoint(f3, v))
	}
	return b.finish('chamfer')
}

/** Legacy uniform fillet (all edges, convex trihedral solids only). */
function filletMeshLegacy(
	mesh: AMesh,
	radius: number,
	segments?: number | { segments?: number },
	precomputed?: SolidFacetAnalysis
): MeshBase {
	assertSize(radius, 'fillet radius')
	const segCount = assertSegments(segments)
	const analysis = precomputed ?? analyzeSolidFacets(mesh)
	if (!precomputed) qualify(mesh, analysis)
	if (radius === 0) return copyMesh(mesh)
	const { facets, edges, interior } = analysis
	const vFacets = buildVertexFacets(analysis, mesh)

	// Spherical centres: intersection of three inward-offset facet planes.
	const centreOf = (v: number, rr: number): V3 => {
		const [f1, f2, f3] = vFacets[v]
		return intersectPlanes(
			facets[f1],
			facets[f1].offset - rr,
			facets[f2],
			facets[f2].offset - rr,
			facets[f3],
			facets[f3].offset - rr
		)
	}
	const pos = mesh.vectors.map((v) => toV3(v))
	// Unit tangent offset: tangent point of the unit sphere with facet F
	// is centre + n_F. Its projection along each facet edge gives the
	// tangent length consumed from that corner (r·cot(α/2)-style), which
	// bounds the radius so tangent segments keep non-negative length.
	const room = edgeRoomBound(mesh, analysis, (fi, v) =>
		add(sub(centreOf(v, 1), pos[v]), facets[fi].normal)
	)
	const r = Math.min(radius, analysis.shortestEdge / 2, room)
	if (!(r > 0)) throw new Error('fillet radius degenerates the solid')
	const centres = pos.map((p, v) => (analysis.vertexFacetCounts[v] === 3 ? centreOf(v, r) : p))

	let arcSegments = segCount
	if (arcSegments === undefined) {
		const grain = generation.grain
		if (typeof grain !== 'number' || !Number.isFinite(grain) || grain <= 0)
			throw new Error('fillet: generation.grain must be a positive finite number')
		let maxArc = 0
		for (const e of edges) {
			const [fa, fb] = e.facets
			const cosA = Math.min(1, Math.max(-1, dot(facets[fa].normal, facets[fb].normal)))
			maxArc = Math.max(maxArc, r * Math.acos(cosA))
		}
		arcSegments = Math.max(1, Math.ceil(maxArc / grain))
	}
	const S = arcSegments
	const b = new Builder(interior)

	// Tangent point per (facet, corner vertex): foot of the spherical
	// centre on the facet plane, centre + r·n_F.
	const tangentIdx = new Map<string, number>()
	const tangentPoint = (facetId: number, v: number): number => {
		const key = `${facetId}:${v}`
		const hit = tangentIdx.get(key)
		if (hit !== undefined) return hit
		const idx = b.push(add(centres[v], scale(facets[facetId].normal, r)))
		tangentIdx.set(key, idx)
		return idx
	}

	// Strip vertex for edge `ei`, at original endpoint `side` (0=u,1=v endpoints), column s (0..S from facets[0] side)
	const edgeByPair = new Map<string, number>()
	edges.forEach((e, i) => edgeByPair.set(`${Math.min(...e.facets)}:${Math.max(...e.facets)}`, i))
	const stripIdx = new Map<string, number>()
	const stripVertex = (ei: number, side: number, s: number): number => {
		const key = `${ei}:${side}:${s}`
		const hit = stripIdx.get(key)
		if (hit !== undefined) return hit
		const e = edges[ei]
		const v = e.endpoints[side]
		const [fa, fb] = e.facets
		let idx: number
		if (s === 0) idx = tangentPoint(fa, v)
		else if (s === S) idx = tangentPoint(fb, v)
		else {
			const t = s / S
			const dir = norm(add(scale(facets[fa].normal, 1 - t), scale(facets[fb].normal, t)))
			idx = b.push(add(centres[v], scale(dir, r)))
		}
		stripIdx.set(key, idx)
		return idx
	}
	// Strip vertex at original vertex v along edge between facets X,Y, `sFromX` steps from X.
	const stripAtVertex = (v: number, x: number, y: number, sFromX: number): number => {
		const ei = edgeByPair.get(`${Math.min(x, y)}:${Math.max(x, y)}`)!
		const e = edges[ei]
		const side = e.endpoints[0] === v ? 0 : 1
		const s = e.facets[0] === x ? sFromX : S - sFromX
		return stripVertex(ei, side, s)
	}

	// Inset facets
	for (let fi = 0; fi < facets.length; fi++) {
		const loop = facets[fi].loop
		if (loop.length < 3) throw new Error('chamfer/fillet: facet with degenerate inset polygon')
		const ids = loop.map((v) => tangentPoint(fi, v))
		for (let i = 1; i + 1 < ids.length; i++) b.tri(ids[0], ids[i], ids[i + 1])
	}
	// Arc strips
	edges.forEach((_e, ei) => {
		for (let s = 0; s < S; s++) {
			b.quad(
				stripVertex(ei, 0, s),
				stripVertex(ei, 0, s + 1),
				stripVertex(ei, 1, s + 1),
				stripVertex(ei, 1, s)
			)
		}
	})
	// Spherical corner patches (barycentric lattice)
	for (const v of cornerVertices(analysis)) {
		const [f1, f2, f3] = vFacets[v]
		const ns = [facets[f1].normal, facets[f2].normal, facets[f3].normal]
		const lattice = new Map<string, number>()
		const latticeVertex = (ib: number, ic: number): number => {
			const ia = S - ib - ic
			const key = `${ib}:${ic}`
			const hit = lattice.get(key)
			if (hit !== undefined) return hit
			let idx: number
			if (ia === 0)
				idx = stripAtVertex(v, f2, f3, ic) // ic steps from f2, S-ic from f3
			else if (ic === 0) idx = stripAtVertex(v, f1, f2, ib)
			else if (ib === 0) idx = stripAtVertex(v, f1, f3, ic)
			else {
				const dir = norm(add(add(scale(ns[0], ia), scale(ns[1], ib)), scale(ns[2], ic)))
				idx = b.push(add(centres[v], scale(dir, r)))
			}
			lattice.set(key, idx)
			return idx
		}
		for (let ib = 0; ib <= S; ib++)
			for (let ic = 0; ib + ic <= S; ic++) {
				if (ib + ic < S)
					b.tri(latticeVertex(ib, ic), latticeVertex(ib + 1, ic), latticeVertex(ib, ic + 1))
				if (ib + ic + 2 <= S)
					b.tri(latticeVertex(ib + 1, ic), latticeVertex(ib, ic + 1), latticeVertex(ib + 1, ic + 1))
			}
	}
	return b.finish('fillet')
}

// ---------------------------------------------------------------------------
// General selected-edge kernel
// ---------------------------------------------------------------------------

interface GFacet {
	normal: V3
	offset: number
	loops: number[][]
	origin: V3
	u: V3
	v: V3
	clipped: ClipPoint[][]
	cornerPts: Map<number, V3[]>
}

interface ClipPoint {
	p2: [number, number]
	p3: V3
	v?: number
}

interface GCandidate extends SolidEdgeInfo {
	key: string
}

interface GeneralBuild {
	facets: GFacet[]
	candidates: GCandidate[]
	candidateByKey: Map<string, GCandidate>
	vertexFacets: number[][]
	pos: V3[]
	interior: V3
	diag: number
	planeTol: number
	shortestMeshEdge: number
}

function buildGeneral(mesh: AMesh): GeneralBuild {
	const vectors = mesh.vectors.map((v) => toV3(v) as V3)
	for (let i = 0; i < vectors.length; i++)
		if (!vectors[i].every(Number.isFinite))
			throw new Error(
				'chamfer/fillet rejected: a closed manifold solid is required (non-finite vertex coordinates)'
			)
	const faces = mesh.faces
	for (let fi = 0; fi < faces.length; fi++) {
		const face = faces[fi]
		if (
			face.length !== 3 ||
			face.some((idx) => !Number.isInteger(idx) || idx < 0 || idx >= vectors.length) ||
			new Set(face).size !== 3
		)
			throw new Error(
				`chamfer/fillet rejected: a closed manifold solid is required (face ${fi} references an invalid vertex)`
			)
	}
	const stats = analyzeGeometry(mesh, { diagnostics: 'silent' })
	if (stats.printability !== 'printable')
		throw new Error(
			`chamfer/fillet rejected: a closed manifold solid is required (mesh is ${stats.printability}: ${stats.issues.join('; ') || 'invalid'})`
		)
	const min: V3 = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY]
	const max: V3 = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY]
	for (const v of vectors)
		for (let i = 0; i < 3; i++) {
			min[i] = Math.min(min[i], v[i])
			max[i] = Math.max(max[i], v[i])
		}
	const diag = len(sub(max, min)) || 1
	const planeTol = diag * 1e-7

	interface FaceInfo {
		normal: V3
		offset: number
	}
	const faceInfos: FaceInfo[] = faces.map((face) => {
		const [a, b, c] = face.map((i) => vectors[i]) as [V3, V3, V3]
		const n = norm(cross(sub(b, a), sub(c, a)))
		return { normal: n, offset: dot(n, a) }
	})
	// Half-edge adjacency: every undirected edge exactly two faces, opposite.
	const edgeDirs = new Map<string, { face: number; from: number; to: number }[]>()
	let shortestMeshEdge = Number.POSITIVE_INFINITY
	faces.forEach((face, fi) => {
		for (let i = 0; i < 3; i++) {
			const a = face[i]
			const b = face[(i + 1) % 3]
			shortestMeshEdge = Math.min(shortestMeshEdge, len(sub(vectors[b], vectors[a])))
			const k = edgeKey(a, b)
			const arr = edgeDirs.get(k)
			if (arr) arr.push({ face: fi, from: a, to: b })
			else edgeDirs.set(k, [{ face: fi, from: a, to: b }])
		}
	})
	for (const [k, arr] of edgeDirs) {
		if (arr.length !== 2 || !(arr[0].from === arr[1].to && arr[0].to === arr[1].from))
			throw new Error(
				`chamfer/fillet rejected: a closed manifold solid is required (edge ${k} is not shared by exactly two consistently oriented faces)`
			)
	}
	const neighbourFace = (fi: number, a: number, b: number): number => {
		const arr = edgeDirs.get(edgeKey(a, b))!
		return arr[0].face === fi ? arr[1].face : arr[0].face
	}
	const coplanar = (f1: number, f2: number): boolean => {
		const a = faceInfos[f1]
		const b = faceInfos[f2]
		return dot(a.normal, b.normal) > 1 - 1e-9 && Math.abs(a.offset - b.offset) <= planeTol
	}
	const facetOfFace: number[] = faces.map(() => -1)
	const facetMembers: number[][] = []
	for (let start = 0; start < faces.length; start++) {
		if (facetOfFace[start] >= 0) continue
		const id = facetMembers.length
		const members: number[] = []
		const queue = [start]
		facetOfFace[start] = id
		while (queue.length) {
			const f = queue.pop()!
			members.push(f)
			const face = faces[f]
			for (let i = 0; i < 3; i++) {
				const nb = neighbourFace(f, face[i], face[(i + 1) % 3])
				if (facetOfFace[nb] < 0 && coplanar(f, nb)) {
					facetOfFace[nb] = id
					queue.push(nb)
				}
			}
		}
		facetMembers.push(members)
	}

	const facets: GFacet[] = facetMembers.map((members) => {
		const normal = faceInfos[members[0]].normal
		const offset = faceInfos[members[0]].offset
		const memberSet = new Set(members)
		// Facet plane basis.
		const ref: V3 = Math.abs(normal[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]
		const u = norm(cross(normal, ref))
		const v = cross(normal, u)
		const origin = vectors[faces[members[0]][0]]
		const to2 = (p: V3): [number, number] => [dot(sub(p, origin), u), dot(sub(p, origin), v)]
		// Directed boundary edges of this facet.
		interface BE {
			a: number
			b: number
			used: boolean
		}
		const bedges: BE[] = []
		for (const fi of members) {
			const face = faces[fi]
			for (let i = 0; i < 3; i++) {
				const a = face[i]
				const b = face[(i + 1) % 3]
				if (!memberSet.has(neighbourFace(fi, a, b))) bedges.push({ a, b, used: false })
			}
		}
		const byStart = new Map<number, BE[]>()
		for (const e of bedges) {
			const arr = byStart.get(e.a)
			if (arr) arr.push(e)
			else byStart.set(e.a, [e])
		}
		const loops: number[][] = []
		for (const first of bedges) {
			if (first.used) continue
			first.used = true
			const loop: number[] = [first.a]
			let cur = first
			for (let guard = 0; guard <= bedges.length + 2; guard++) {
				loop.push(cur.b)
				if (cur.b === first.a) break
				const cands = (byStart.get(cur.b) ?? []).filter((e) => !e.used)
				if (!cands.length) break
				const pPrev = to2(vectors[cur.a])
				const pCur = to2(vectors[cur.b])
				const rev = Math.atan2(-(pCur[1] - pPrev[1]), -(pCur[0] - pPrev[0]))
				let best = cands[0]
				let bestDelta = Number.NEGATIVE_INFINITY
				for (const cand of cands) {
					const pc = to2(vectors[cand.b])
					const ang = Math.atan2(pc[1] - pCur[1], pc[0] - pCur[0])
					let delta = ang - rev
					while (delta < 0) delta += 2 * Math.PI
					while (delta >= 2 * Math.PI) delta -= 2 * Math.PI
					if (delta > bestDelta) {
						bestDelta = delta
						best = cand
					}
				}
				best.used = true
				cur = best
			}
			if (loop.length >= 3 && loop[loop.length - 1] === loop[0]) loop.pop()
			if (loop.length >= 3) loops.push(loop)
		}
		return { normal, offset, loops, origin, u, v, clipped: [], cornerPts: new Map() }
	})

	const vertexFacetSets = vectors.map(() => new Set<number>())
	faces.forEach((face, fi) => {
		for (const vIdx of face) vertexFacetSets[vIdx]?.add(facetOfFace[fi])
	})
	const vertexFacets = vertexFacetSets.map((s) => [...s])

	const cosTol = Number.isFinite(shortestMeshEdge)
		? Math.max(1e-12, (8 * epsilon) / shortestMeshEdge)
		: 1e-12
	void cosTol
	const candidates: GCandidate[] = []
	const candidateByKey = new Map<string, GCandidate>()
	for (const [k, arr] of edgeDirs) {
		const fa = facetOfFace[arr[0].face]
		const fb = facetOfFace[arr[1].face]
		if (fa === fb) continue
		const [a, b] = k.split(':').map(Number) as [number, number]
		const turnCos = Math.min(1, Math.max(-1, dot(facets[fa].normal, facets[fb].normal)))
		const turnDeg = (Math.acos(turnCos) * 180) / Math.PI
		// Concavity: sample just inside this facet at the edge midpoint,
		// on the facet-interior side of the directed boundary edge (left
		// of loop traversal in the facet plane). This is local, so hole
		// loops and non-convex facets (whose loop centroid may lie
		// outside the material) are classified correctly.
		let concave = false
		for (const [selfId, otherId] of [
			[fa, fb],
			[fb, fa],
		] as [number, number][]) {
			const facet = facets[selfId]
			let loopDir: V3 | undefined
			for (const loop of facet.loops) {
				for (let i = 0; i < loop.length; i++) {
					const x = loop[i]
					const y = loop[(i + 1) % loop.length]
					if (x === a && y === b) loopDir = sub(vectors[b], vectors[a])
					else if (x === b && y === a) loopDir = sub(vectors[a], vectors[b])
					if (loopDir) break
				}
				if (loopDir) break
			}
			if (!loopDir) continue
			const mid = scale(add(vectors[a], vectors[b]), 0.5)
			const inwardDir = norm(cross(facet.normal, norm(loopDir)))
			const sample = add(mid, scale(inwardDir, len(sub(vectors[b], vectors[a])) * 1e-3))
			if (dot(facets[otherId].normal, sample) - facets[otherId].offset > planeTol) concave = true
		}
		const cand: GCandidate = {
			key: k,
			a,
			b,
			endpoints: [a, b],
			facets: [fa, fb],
			angleDegrees: turnDeg,
			turnDegrees: turnDeg,
			midpoint: scale(add(vectors[a], vectors[b]), 0.5),
			length: len(sub(vectors[b], vectors[a])),
			concave,
		}
		candidates.push(cand)
		candidateByKey.set(k, cand)
	}

	const interior: V3 = vectors.length
		? scale(
				vectors.reduce((s, vIdx) => add(s, vIdx), [0, 0, 0] as V3),
				1 / vectors.length
			)
		: [0, 0, 0]
	return {
		facets,
		candidates,
		candidateByKey,
		vertexFacets,
		pos: vectors,
		interior,
		diag,
		planeTol,
		shortestMeshEdge,
	}
}

function turnThresholdDegrees(build: GeneralBuild, degrees: number): number {
	const cosTol = Number.isFinite(build.shortestMeshEdge)
		? Math.max(1e-12, (8 * epsilon) / build.shortestMeshEdge)
		: 1e-12
	const c = Math.min(1, Math.cos((degrees * Math.PI) / 180) + cosTol)
	return (Math.acos(c) * 180) / Math.PI
}

function resolveSelection(build: GeneralBuild, sel: NormalizedSelection): Set<string> {
	const selected = new Set<string>()
	const candOf = (ref: SolidEdgeRef): GCandidate => {
		const [a, b] = edgeRefPair(ref)
		if (
			!Number.isInteger(a) ||
			!Number.isInteger(b) ||
			a < 0 ||
			b < 0 ||
			a >= build.pos.length ||
			b >= build.pos.length ||
			a === b
		)
			throw new Error(
				`chamfer/fillet rejected: unknown edge (${a}, ${b}) (not an edge of the solid)`
			)
		const cand = build.candidateByKey.get(edgeKey(a, b))
		if (!cand)
			throw new Error(
				`chamfer/fillet rejected: unknown edge (${a}, ${b}) (not a feature edge of the solid)`
			)
		return cand
	}
	if (!sel.hasCriteria) {
		const thr = turnThresholdDegrees(build, sel.crease)
		for (const c of build.candidates) if (c.turnDegrees >= thr) selected.add(c.key)
		return selected
	}
	if (sel.edges) for (const ref of sel.edges) selected.add(candOf(ref).key)
	if (sel.seeds) {
		const thr = turnThresholdDegrees(build, sel.minAngle ?? sel.crease)
		const queue: GCandidate[] = []
		for (const ref of sel.seeds) {
			const c = candOf(ref)
			if (!selected.has(c.key)) {
				selected.add(c.key)
				queue.push(c)
			}
		}
		const incident = new Map<number, GCandidate[]>()
		for (const c of build.candidates) {
			for (const vIdx of c.endpoints) {
				const arr = incident.get(vIdx)
				if (arr) arr.push(c)
				else incident.set(vIdx, [c])
			}
		}
		while (queue.length) {
			const c = queue.pop()!
			for (const vIdx of c.endpoints)
				for (const nb of incident.get(vIdx) ?? []) {
					if (!selected.has(nb.key) && nb.turnDegrees >= thr) {
						selected.add(nb.key)
						queue.push(nb)
					}
				}
		}
	}
	if (sel.at) {
		const tol = sel.tolerance ?? build.diag * 0.1
		for (const c of build.candidates)
			if (len(sub(c.midpoint, toV3(sel.at))) <= tol) selected.add(c.key)
	}
	if (sel.minAngle !== undefined) {
		const thr = turnThresholdDegrees(build, sel.minAngle)
		for (const c of build.candidates) if (c.turnDegrees >= thr) selected.add(c.key)
	}
	if (sel.connected && selected.size) {
		const thr = turnThresholdDegrees(build, sel.minAngle ?? sel.crease)
		const incident = new Map<number, GCandidate[]>()
		for (const c of build.candidates) {
			for (const vIdx of c.endpoints) {
				const arr = incident.get(vIdx)
				if (arr) arr.push(c)
				else incident.set(vIdx, [c])
			}
		}
		const queue = [...selected].map((k) => build.candidateByKey.get(k)!).filter(Boolean)
		while (queue.length) {
			const c = queue.pop()!
			for (const vIdx of c.endpoints)
				for (const nb of incident.get(vIdx) ?? []) {
					if (!selected.has(nb.key) && nb.turnDegrees >= thr) {
						selected.add(nb.key)
						queue.push(nb)
					}
				}
		}
	}
	if (sel.predicate) {
		for (const c of build.candidates) {
			const info: SolidEdgeInfo = { ...c }
			if (sel.predicate(info)) selected.add(c.key)
		}
	}
	return selected
}

/** Feature edges of a mesh under the given selection (public helper). */
export function selectSolidEdges(mesh: AMesh, options?: SolidChamferOptions): SolidEdgeInfo[] {
	const build = buildGeneral(mesh)
	const sel = normalizeSelection(options)
	const keys = resolveSelection(build, sel)
	return build.candidates.filter((c) => keys.has(c.key)).map((c) => ({ ...c }))
}

function polygonArea2(pts: [number, number][]): number {
	let area = 0
	for (let i = 0; i < pts.length; i++) {
		const p = pts[i]
		const q = pts[(i + 1) % pts.length]
		area += p[0] * q[1] - q[0] * p[1]
	}
	return area / 2
}

function solve3(rows: [V3, V3, V3], rhs: [number, number, number]): V3 {
	const [r1, r2, r3] = rows
	const c23 = cross(r2, r3)
	const c31 = cross(r3, r1)
	const c12 = cross(r1, r2)
	const det = dot(r1, c23)
	if (Math.abs(det) < 1e-12) throw new Error('chamfer/fillet: degenerate facet planes at an edge')
	return scale(add(add(scale(c23, rhs[0]), scale(c31, rhs[1])), scale(c12, rhs[2])), 1 / det)
}

interface NormalizedRadiusStation {
	id: string
	at: number
	radius: number
}

interface ChainRadiusProfile {
	readonly closed: boolean
	readonly length?: number
	readonly stations: readonly NormalizedRadiusStation[]
	readonly maxRadius: number
	radiusAt(distance: number): number
	splitDistances(): readonly number[]
}

interface EdgeRadiusInfo {
	readonly meetingAt?: number
	readonly a: number
	readonly b: number
	readonly profile: ChainRadiusProfile
}

interface VertexRadiusInfo {
	readonly coord: number
	readonly profile: ChainRadiusProfile
}

interface PreparedVariableFillet {
	readonly mesh: AMesh
	readonly build: GeneralBuild
	readonly selectedKeys: Set<string>
	readonly edgeInfo: Map<string, EdgeRadiusInfo>
	readonly vertexInfo: Map<number, VertexRadiusInfo>
	readonly stationIds: string[]
	readonly maxStationRadius: number
	readonly constantProfile: boolean
}

interface RadiusModel {
	readonly maxRadius: number
	readonly variable: boolean
	readonly trimRails: boolean
	radiusAt(c: GCandidate, t: number): number
	radiusAtVertex(vIdx: number): number
	collisionDetail(): string
}

function uniformRadiusModel(size: number, scale: number): RadiusModel {
	const value = size * scale
	return {
		maxRadius: value,
		variable: false,
		trimRails: false,
		radiusAt: () => value,
		radiusAtVertex: () => value,
		collisionDetail: () => `size ${size}`,
	}
}

function normalizeRadiusStations(input: readonly RadiusStation[]): NormalizedRadiusStation[] {
	if (!Array.isArray(input))
		throw new Error('fillet rejected: radiusStations must be an array of radius stations')
	const normalized: NormalizedRadiusStation[] = input.map((raw, index) => {
		const id =
			raw && typeof raw === 'object' && typeof raw.id === 'string' && raw.id.length > 0
				? raw.id
				: `station[${index}]`
		if (!raw || typeof raw !== 'object')
			throw new Error(`fillet rejected: radius station ${id} must be an object`)
		const at = raw.at
		const radius = raw.radius
		if (typeof at !== 'number' || !Number.isFinite(at) || at < 0)
			throw new Error(
				`fillet rejected: radius station ${id} distance must be a finite non-negative number (got ${String(at)})`
			)
		if (typeof radius !== 'number' || !Number.isFinite(radius) || radius < 0)
			throw new Error(
				`fillet rejected: radius station ${id} radius must be a finite non-negative number (got ${String(radius)})`
			)
		return { id, at, radius }
	})
	normalized.sort((a, b) => a.at - b.at)
	const unique: NormalizedRadiusStation[] = []
	for (const station of normalized) {
		const prev = unique[unique.length - 1]
		const tol = 1e-9 * Math.max(1, Math.abs(station.at), prev ? Math.abs(prev.at) : 0)
		if (prev && Math.abs(station.at - prev.at) <= tol) {
			if (Math.abs(station.radius - prev.radius) > 1e-12 * Math.max(1, station.radius, prev.radius))
				throw new Error(
					`fillet rejected: conflicting radius stations "${prev.id}" and "${station.id}" at distance ${prev.at} (${prev.radius} vs ${station.radius})`
				)
			continue
		}
		unique.push(station)
	}
	return unique
}

function openRadiusProfile(stations: readonly NormalizedRadiusStation[]): ChainRadiusProfile {
	const ordered = [...stations].sort((a, b) => a.at - b.at)
	const radiusAt = (distance: number): number => {
		if (!ordered.length) return 0
		if (distance <= ordered[0].at) return ordered[0].radius
		const last = ordered[ordered.length - 1]
		if (distance >= last.at) return last.radius
		for (let i = 0; i + 1 < ordered.length; i++) {
			const lo = ordered[i]
			const hi = ordered[i + 1]
			if (distance <= hi.at) {
				const span = hi.at - lo.at
				const t = span > 0 ? (distance - lo.at) / span : 0
				return lo.radius + (hi.radius - lo.radius) * t
			}
		}
		return last.radius
	}
	return {
		closed: false,
		stations: ordered,
		maxRadius: ordered.reduce((max, s) => Math.max(max, s.radius), 0),
		radiusAt,
		splitDistances: () => ordered.map((s) => s.at),
	}
}

function closedRadiusProfile(
	stations: readonly NormalizedRadiusStation[],
	length: number
): ChainRadiusProfile {
	const L = length > 0 ? length : 1
	const wrap = (distance: number): number => {
		const r = distance % L
		return r < 0 ? r + L : r
	}
	const normalized: NormalizedRadiusStation[] = []
	for (const station of stations) {
		const at = wrap(station.at)
		const existing = normalized.find(
			(candidate) =>
				Math.abs(candidate.at - at) <= 1e-9 * Math.max(1, Math.abs(candidate.at), Math.abs(at))
		)
		if (existing) {
			if (
				Math.abs(existing.radius - station.radius) >
				1e-12 * Math.max(1, existing.radius, station.radius)
			)
				throw new Error(
					`fillet rejected: conflicting radius stations "${existing.id}" and "${station.id}" at distance ${at} on closed chain (${existing.radius} vs ${station.radius})`
				)
			continue
		}
		normalized.push({ ...station, at })
	}
	normalized.sort((a, b) => a.at - b.at)
	const radiusAt = (distance: number): number => {
		if (!normalized.length) return 0
		if (normalized.length === 1) return normalized[0].radius
		const s = wrap(distance)
		const first = normalized[0]
		const last = normalized[normalized.length - 1]
		let lo: NormalizedRadiusStation
		let hi: NormalizedRadiusStation
		let loAt: number
		let hiAt: number
		if (s < first.at || s >= last.at) {
			lo = last
			hi = first
			loAt = last.at
			hiAt = first.at + L
			if (s < first.at) {
				loAt = last.at - L
				hiAt = first.at
			}
		} else {
			let index = 0
			for (let i = 0; i + 1 < normalized.length; i++) {
				if (s >= normalized[i].at && s < normalized[i + 1].at) {
					index = i
					break
				}
			}
			lo = normalized[index]
			hi = normalized[index + 1]
			loAt = lo.at
			hiAt = hi.at
		}
		const span = hiAt - loAt
		const t = span > 0 ? Math.max(0, Math.min(1, (s - loAt) / span)) : 0
		return lo.radius + (hi.radius - lo.radius) * t
	}
	return {
		closed: true,
		length: L,
		stations: normalized,
		maxRadius: normalized.reduce((max, s) => Math.max(max, s.radius), 0),
		radiusAt,
		splitDistances: () => normalized.map((s) => s.at),
	}
}

function lexComparePoints(a: V3, b: V3): number {
	for (let i = 0; i < 3; i++) {
		const diff = a[i] - b[i]
		if (Math.abs(diff) > 1e-12) return diff
	}
	return 0
}

function lexMinVertex(pos: readonly V3[], vertices: readonly number[]): number {
	let best = vertices[0]
	for (let i = 1; i < vertices.length; i++) {
		const candidate = vertices[i]
		if (lexComparePoints(pos[candidate], pos[best]) < 0) best = candidate
	}
	return best
}

function assignVariableChainCoords(
	build: GeneralBuild,
	selectedCands: readonly GCandidate[],
	rawStations: readonly NormalizedRadiusStation[]
): {
	edgeInfo: Map<string, EdgeRadiusInfo>
	vertexInfo: Map<number, VertexRadiusInfo>
} {
	const incident = new Map<number, GCandidate[]>()
	for (const c of selectedCands) {
		for (const v of [c.a, c.b]) {
			const list = incident.get(v)
			if (list) list.push(c)
			else incident.set(v, [c])
		}
	}
	const seenEdges = new Set<string>()
	const edgeInfo = new Map<string, EdgeRadiusInfo>()
	const vertexInfo = new Map<number, VertexRadiusInfo>()
	for (const seed of selectedCands) {
		if (seenEdges.has(seed.key)) continue
		const compCands: GCandidate[] = []
		const compEdges = new Set<string>()
		const compVerts = new Set<number>()
		const queue: GCandidate[] = [seed]
		seenEdges.add(seed.key)
		while (queue.length) {
			const c = queue.pop()!
			compCands.push(c)
			compEdges.add(c.key)
			compVerts.add(c.a)
			compVerts.add(c.b)
			for (const v of [c.a, c.b])
				for (const next of incident.get(v) ?? []) {
					if (seenEdges.has(next.key)) continue
					seenEdges.add(next.key)
					queue.push(next)
				}
		}
		const degree = new Map<number, number>()
		for (const c of compCands) {
			degree.set(c.a, (degree.get(c.a) ?? 0) + 1)
			degree.set(c.b, (degree.get(c.b) ?? 0) + 1)
		}
		const vertices = [...compVerts]
		const isCycle =
			compEdges.size === vertices.length && vertices.every((v) => (degree.get(v) ?? 0) === 2)
		const endpoints = vertices.filter((v) => (degree.get(v) ?? 0) === 1)
		const isPath =
			!isCycle && endpoints.length === 2 && vertices.every((v) => (degree.get(v) ?? 0) <= 2)
		let root: number
		if (isCycle) root = lexMinVertex(build.pos, vertices)
		else if (isPath) root = lexMinVertex(build.pos, endpoints)
		else {
			const branch = vertices.filter((v) => (degree.get(v) ?? 0) !== 2)
			root = lexMinVertex(build.pos, branch.length ? branch : vertices)
		}
		if (isCycle) {
			const orderVerts: number[] = []
			const orderEdges: GCandidate[] = []
			let current = root
			let prevKey: string | undefined
			for (let guard = 0; guard <= compCands.length + 1; guard++) {
				orderVerts.push(current)
				const options = (incident.get(current) ?? []).filter(
					(c) => compEdges.has(c.key) && c.key !== prevKey
				)
				if (!options.length) break
				let next: GCandidate
				if (current === root && orderVerts.length === 1) {
					options.sort((x, y) => {
						const xo = x.a === current ? x.b : x.a
						const yo = y.a === current ? y.b : y.a
						return lexComparePoints(build.pos[xo], build.pos[yo]) || x.key.localeCompare(y.key)
					})
					next = options[0]
				} else next = options[0]
				orderEdges.push(next)
				const nextVertex = next.a === current ? next.b : next.a
				prevKey = next.key
				current = nextVertex
				if (current === root) break
			}
			const coords: { c: GCandidate; a: number; b: number }[] = []
			const vertexCoords = new Map<number, number>()
			vertexCoords.set(root, 0)
			let s = 0
			for (let i = 0; i < orderEdges.length; i++) {
				const c = orderEdges[i]
				const u = orderVerts[i]
				const v = orderVerts[(i + 1) % orderVerts.length]
				const nextS = s + c.length
				coords.push({
					c,
					a: c.a === u ? s : nextS,
					b: c.a === u ? nextS : s,
				})
				if (v !== root && !vertexCoords.has(v)) vertexCoords.set(v, nextS)
				s = nextS
			}
			const profile = closedRadiusProfile(rawStations, s)
			for (const entry of coords) edgeInfo.set(entry.c.key, { a: entry.a, b: entry.b, profile })
			for (const v of vertices) vertexInfo.set(v, { coord: vertexCoords.get(v) ?? 0, profile })
			continue
		}
		// Open chains (paths, branched trees and graphs): shortest arc distance
		// from the deterministic root along selected feature edges. Every
		// vertex gets one distance, so all incident trims at a junction share
		// the same radius.
		const dist = new Map<number, number>()
		const heap: { d: number; v: number }[] = [{ d: 0, v: root }]
		while (heap.length) {
			let best = 0
			for (let i = 1; i < heap.length; i++) if (heap[i].d < heap[best].d) best = i
			const { d, v } = heap.splice(best, 1)[0]
			if (dist.has(v)) continue
			dist.set(v, d)
			for (const c of incident.get(v) ?? []) {
				if (!compEdges.has(c.key)) continue
				const to = c.a === v ? c.b : c.a
				if (!dist.has(to)) heap.push({ d: d + c.length, v: to })
			}
		}
		const profile = openRadiusProfile(rawStations)
		for (const c of compCands) {
			const a = dist.get(c.a) ?? 0
			const b = dist.get(c.b) ?? 0
			// Routes from opposite endpoints can meet inside a non-tree edge.
			// Until they meet, distance grows at unit speed from either end.
			const meetingAt = (c.length + b - a) / (2 * c.length)
			edgeInfo.set(c.key, {
				a,
				b,
				profile,
				meetingAt: meetingAt > 1e-7 && meetingAt < 1 - 1e-7 ? meetingAt : undefined,
			})
		}
		for (const v of vertices) vertexInfo.set(v, { coord: dist.get(v) ?? 0, profile })
	}
	return { edgeInfo, vertexInfo }
}

function collectVariableSplits(
	selectedCands: readonly GCandidate[],
	edgeInfo: ReadonlyMap<string, EdgeRadiusInfo>
): Map<string, number[]> {
	const splits = new Map<string, number[]>()
	for (const c of selectedCands) {
		const info = edgeInfo.get(c.key)
		if (!info) continue
		const ts: number[] = []
		const { a, b, meetingAt, profile } = info
		if (meetingAt !== undefined) ts.push(meetingAt)
		for (const s of profile.splitDistances()) {
			if (meetingAt !== undefined) {
				const left = (s - a) / c.length
				const right = 1 - (s - b) / c.length
				if (left > 1e-7 && left < meetingAt) ts.push(left)
				if (right < 1 - 1e-7 && right > meetingAt) ts.push(right)
			} else if (a !== b) {
				const t = (s - a) / (b - a)
				if (t > 1e-7 && t < 1 - 1e-7) ts.push(t)
			}
		}
		ts.sort((a, b) => a - b)
		const unique: number[] = []
		for (const t of ts)
			if (!unique.length || Math.abs(t - unique[unique.length - 1]) > 1e-9) unique.push(t)
		if (unique.length) splits.set(c.key, unique)
	}
	return splits
}

function subdivideSelectedMeshEdges(
	mesh: AMesh,
	splits: ReadonlyMap<string, readonly number[]>
): {
	mesh: MeshBase
	verticesByEdge: Map<string, { t: number; idx: number }[]>
} {
	const vectors = mesh.vectors.map((v) => new Vector3(v[0], v[1], v[2]))
	const verticesByEdge = new Map<string, { t: number; idx: number }[]>()
	for (const [key, rawTs] of splits) {
		const [a, b] = key.split(':').map(Number) as [number, number]
		const pa = toV3(mesh.vectors[a])
		const pb = toV3(mesh.vectors[b])
		const ts = [...rawTs].sort((x, y) => x - y)
		const entries: { t: number; idx: number }[] = []
		for (const t of ts) {
			if (!(t > 1e-7 && t < 1 - 1e-7)) continue
			if (entries.length && Math.abs(t - entries[entries.length - 1].t) <= 1e-9) continue
			const p = add(scale(pa, 1 - t), scale(pb, t))
			const idx = vectors.length
			vectors.push(new Vector3(p[0], p[1], p[2]))
			entries.push({ t, idx })
		}
		if (entries.length) verticesByEdge.set(key, entries)
	}
	const faces: Numbers3[] = []
	for (const face of mesh.faces) {
		let split = false
		for (let i = 0; i < 3; i++) {
			if (verticesByEdge.has(edgeKey(face[i], face[(i + 1) % 3]))) {
				split = true
				break
			}
		}
		if (!split) {
			faces.push([face[0], face[1], face[2]])
			continue
		}
		const poly: number[] = []
		for (let i = 0; i < 3; i++) {
			const u = face[i]
			const v = face[(i + 1) % 3]
			poly.push(u)
			const entries = verticesByEdge.get(edgeKey(u, v))
			if (!entries) continue
			if (u < v) for (const entry of entries) poly.push(entry.idx)
			else for (let j = entries.length - 1; j >= 0; j--) poly.push(entries[j].idx)
		}
		const origP0 = toV3(vectors[face[0]])
		const origP1 = toV3(vectors[face[1]])
		const origP2 = toV3(vectors[face[2]])
		const normal = norm(cross(sub(origP1, origP0), sub(origP2, origP0)))
		const centre = scale(add(add(origP0, origP1), origP2), 1 / 3)
		const centreIdx = vectors.length
		vectors.push(new Vector3(centre[0], centre[1], centre[2]))
		// Fan from the original triangle centroid to every split boundary
		// edge. This preserves all inserted boundary vertices without
		// creating zero-area ears when split points are collinear on an
		// edge (earcut can emit degenerate triangles in that case).
		for (let i = 0; i < poly.length; i++) {
			let a = poly[i]
			let b = poly[(i + 1) % poly.length]
			const pa = toV3(vectors[a])
			const pb = toV3(vectors[b])
			const pc = toV3(vectors[centreIdx])
			const triNormal = cross(sub(pb, pa), sub(pc, pa))
			if (len(triNormal) <= 1e-18) continue
			if (dot(triNormal, normal) < 0) {
				const tmp = a
				a = b
				b = tmp
			}
			faces.push([a, b, centreIdx])
		}
	}
	return { mesh: MeshBase.preservingTopology(faces, vectors), verticesByEdge }
}

function prepareVariableFillet(
	mesh: AMesh,
	sel: NormalizedSelection,
	rawStations: readonly RadiusStation[]
): PreparedVariableFillet {
	const stations = normalizeRadiusStations(rawStations)
	const stationIds = stations.map((s) => s.id)
	const maxStationRadius = stations.reduce((max, s) => Math.max(max, s.radius), 0)
	const build0 = buildGeneral(mesh)
	const selectedKeys0 = resolveSelection(build0, sel)
	const selectedCands = build0.candidates.filter((c) => selectedKeys0.has(c.key))
	const emptyResult: PreparedVariableFillet = {
		mesh,
		build: build0,
		selectedKeys: new Set(),
		edgeInfo: new Map(),
		vertexInfo: new Map(),
		stationIds,
		maxStationRadius,
		constantProfile: false,
	}
	if (!selectedCands.length || maxStationRadius === 0) return emptyResult
	const { edgeInfo, vertexInfo } = assignVariableChainCoords(build0, selectedCands, stations)
	const constantProfile = stations.every(
		(s) =>
			Math.abs(s.radius - stations[0].radius) <= 1e-12 * Math.max(1, stations[0].radius, s.radius)
	)
	// A constant profile is geometrically a uniform fillet; skipping the
	// adaptive split work both preserves the uniform result exactly and
	// avoids inserting interior vertices that the corner trims would
	// discard.
	const splits = constantProfile
		? new Map<string, number[]>()
		: collectVariableSplits(selectedCands, edgeInfo)
	if (!splits.size)
		return {
			mesh,
			build: build0,
			selectedKeys: selectedKeys0,
			edgeInfo,
			vertexInfo,
			stationIds,
			maxStationRadius,
			constantProfile,
		}
	const subdivided = subdivideSelectedMeshEdges(mesh, splits)
	const build = buildGeneral(subdivided.mesh)
	const newSelected = new Set<string>()
	const newEdgeInfo = new Map<string, EdgeRadiusInfo>()
	const newVertexInfo = new Map<number, VertexRadiusInfo>(vertexInfo)
	for (const c of selectedCands) {
		const info = edgeInfo.get(c.key)!
		const entries = subdivided.verticesByEdge.get(c.key) ?? []
		const chainVerts = [c.a, ...entries.map((e) => e.idx), c.b]
		const chainCoords = [
			info.a,
			...entries.map(({ t }) =>
				info.meetingAt === undefined
					? info.a + t * (info.b - info.a)
					: Math.min(info.a + t * c.length, info.b + (1 - t) * c.length)
			),
			info.b,
		]
		for (let i = 1; i + 1 < chainVerts.length; i++)
			newVertexInfo.set(chainVerts[i], { coord: chainCoords[i], profile: info.profile })
		for (let i = 0; i + 1 < chainVerts.length; i++) {
			const u = chainVerts[i]
			const v = chainVerts[i + 1]
			const key = edgeKey(u, v)
			if (!build.candidateByKey.has(key))
				throw new Error(
					`fillet rejected: variable-radius subdivision produced unknown edge (${u}, ${v})`
				)
			newSelected.add(key)
			const a = Math.min(u, v)
			newEdgeInfo.set(key, {
				a: a === u ? chainCoords[i] : chainCoords[i + 1],
				b: a === u ? chainCoords[i + 1] : chainCoords[i],
				profile: info.profile,
			})
		}
	}
	return {
		mesh: subdivided.mesh,
		build,
		selectedKeys: newSelected,
		edgeInfo: newEdgeInfo,
		vertexInfo: newVertexInfo,
		stationIds,
		maxStationRadius,
		constantProfile: false,
	}
}

function variableRadiusModel(
	prep: PreparedVariableFillet,
	scale: number,
	trimRails: boolean
): RadiusModel {
	const ids = prep.stationIds.join(', ')
	return {
		maxRadius: prep.maxStationRadius * scale,
		variable: !prep.constantProfile,
		trimRails: trimRails && !prep.constantProfile,
		radiusAt: (c, t) => {
			const info = prep.edgeInfo.get(c.key)
			if (!info) return 0
			return info.profile.radiusAt(info.a + t * (info.b - info.a)) * scale
		},
		radiusAtVertex: (vIdx) => {
			const info = prep.vertexInfo.get(vIdx)
			if (!info)
				throw new Error(
					`fillet rejected: variable-radius vertex ${vIdx} is not on a selected chain`
				)
			return info.profile.radiusAt(info.coord) * scale
		},
		collisionDetail: () =>
			`variable radius stations [${ids}] (max radius ${prep.maxStationRadius * scale})`,
	}
}

function generalOperationOnce(
	mesh: AMesh,
	model: RadiusModel,
	kind: 'chamfer' | 'fillet',
	sel: NormalizedSelection,
	segCount: number | undefined,
	prepared?: { build: GeneralBuild; selectedKeys: Set<string> }
): MeshBase {
	const build = prepared?.build ?? buildGeneral(mesh)
	const selectedKeys = prepared?.selectedKeys ?? resolveSelection(build, sel)
	if (model.maxRadius === 0 || selectedKeys.size === 0) return copyMesh(mesh)
	const { facets, pos, diag } = build
	const tolP = diag * 1e-7

	const setbackOf = (c: GCandidate, t: number): number => {
		const radius = model.radiusAt(c, t)
		if (kind === 'chamfer') return radius
		const rad = (c.turnDegrees * Math.PI) / 180
		if (rad >= Math.PI - 1e-6)
			throw new Error(
				`fillet rejected: colliding trims at edge (${c.a}, ${c.b}) (degenerate dihedral angle)`
			)
		return radius * Math.tan(rad / 2)
	}

	const to2Of = (fid: number) => {
		const f = facets[fid]
		return (p: V3): [number, number] => [dot(sub(p, f.origin), f.u), dot(sub(p, f.origin), f.v)]
	}

	// Trim every facet locally: each selected loop segment is replaced by
	// its inward offset segment, and each loop corner becomes the
	// intersection of the adjacent segment/offset lines. (Global
	// half-plane clipping would be wrong for concave facets.) Corners
	// whose own edges are unselected may still be cut by a neighbouring
	// facet's trim point on a shared edge (corner-cut propagation), so
	// neighbouring facets share the cut segment instead of leaving a
	// T-junction slit.
	type Line2 = { p: [number, number]; d: [number, number] }
	const lineIntersect = (l1: Line2, l2: Line2): [number, number] | undefined => {
		const det = l1.d[0] * l2.d[1] - l1.d[1] * l2.d[0]
		if (Math.abs(det) < 1e-12) return undefined
		const dx = l2.p[0] - l1.p[0]
		const dy = l2.p[1] - l1.p[1]
		const t = (dx * l2.d[1] - dy * l2.d[0]) / det
		return [l1.p[0] + l1.d[0] * t, l1.p[1] + l1.d[1] * t]
	}
	interface GSeg {
		selected: boolean
		cand?: GCandidate
		line?: Line2
		segLine: Line2
		inward: [number, number]
		a: number
		b: number
	}
	// Pass 1: per-facet loop segments and single corner points.
	const facetSegs: GSeg[][][] = []
	const facetCorners: ClipPoint[][][] = []
	const cornerPointOf = new Map<string, V3>()
	for (let fid = 0; fid < facets.length; fid++) {
		const facet = facets[fid]
		const to2 = to2Of(fid)
		const from2 = (p2: [number, number]): V3 =>
			add(facet.origin, add(scale(facet.u, p2[0]), scale(facet.v, p2[1])))
		const perLoopSegs: GSeg[][] = []
		const perLoopCorners: ClipPoint[][] = []
		for (let li = 0; li < facet.loops.length; li++) {
			const loopVerts = facet.loops[li]
			const n = loopVerts.length
			// Directed boundary edges come from face winding, so facet
			// interior is always left of traversal (outer and hole loops).
			const loopSign = 1
			const segs: GSeg[] = []
			for (let i = 0; i < n; i++) {
				const a = loopVerts[i]
				const bIdx = loopVerts[(i + 1) % n]
				const pa2 = to2(pos[a])
				const pb2 = to2(pos[bIdx])
				const dRaw: [number, number] = [pb2[0] - pa2[0], pb2[1] - pa2[1]]
				const dl = Math.hypot(dRaw[0], dRaw[1]) || 1
				const dir: [number, number] = [dRaw[0] / dl, dRaw[1] / dl]
				const inward: [number, number] = [-dir[1] * loopSign, dir[0] * loopSign]
				const cand = build.candidateByKey.get(edgeKey(a, bIdx))
				const selected = !!cand && selectedKeys.has(cand.key)
				const segLine: Line2 = { p: pa2, d: dir }
				let line: Line2 | undefined
				if (selected && cand) {
					const tAtA = a === cand.a ? 0 : 1
					const tAtB = bIdx === cand.a ? 0 : 1
					const sA = setbackOf(cand, tAtA)
					const sB = setbackOf(cand, tAtB)
					const oa: [number, number] = [pa2[0] + inward[0] * sA, pa2[1] + inward[1] * sA]
					const ob: [number, number] = [pb2[0] + inward[0] * sB, pb2[1] + inward[1] * sB]
					const odx = ob[0] - oa[0]
					const ody = ob[1] - oa[1]
					const odl = Math.hypot(odx, ody) || 1
					line = { p: oa, d: [odx / odl, ody / odl] }
				}
				segs.push({ selected, cand, line, segLine, inward, a, b: bIdx })
			}
			const corners: ClipPoint[] = loopVerts.map((vtx, i) => {
				const prev = segs[(i - 1 + n) % n]
				const next = segs[i]
				let p2: [number, number] | undefined
				if (prev.selected && next.selected && prev.line && next.line)
					p2 = lineIntersect(prev.line, next.line)
				else if (prev.selected && prev.line) p2 = lineIntersect(prev.line, next.segLine)
				else if (next.selected && next.line) p2 = lineIntersect(prev.segLine, next.line)
				if (!p2) {
					const off =
						prev.selected && prev.line ? prev : next.selected && next.line ? next : undefined
					if (off?.line) {
						const vp = to2(pos[vtx])
						const t =
							(vp[0] - off.line.p[0]) * off.line.d[0] + (vp[1] - off.line.p[1]) * off.line.d[1]
						p2 = [off.line.p[0] + off.line.d[0] * t, off.line.p[1] + off.line.d[1] * t]
					} else p2 = to2(pos[vtx])
				}
				return { p2, p3: from2(p2), v: vtx }
			})
			if (model.variable && n >= 3) {
				const sameSurfaceCollinear = (s1: GSeg, s2: GSeg): boolean => {
					if (!s1.selected || !s2.selected || !s1.cand || !s2.cand) return false
					if (s1.cand.facets[0] !== s2.cand.facets[0] || s1.cand.facets[1] !== s2.cand.facets[1])
						return false
					return s1.segLine.d[0] * s2.segLine.d[0] + s1.segLine.d[1] * s2.segLine.d[1] > 1 - 1e-9
				}
				const offsetPointAt = (seg: GSeg, vtx: number): [number, number] | undefined => {
					if (!seg.selected || !seg.cand || !seg.line) return undefined
					const base = to2(pos[vtx])
					const t = vtx === seg.cand.a ? 0 : 1
					const s = setbackOf(seg.cand, t)
					return [base[0] + seg.inward[0] * s, base[1] + seg.inward[1] * s]
				}
				const isSplit = loopVerts.map((_vtx, i) => {
					const prev = segs[(i - 1 + n) % n]
					const next = segs[i]
					return sameSurfaceCollinear(prev, next)
				})
				const hasNonSplit = isSplit.some((x) => !x)
				if (hasNonSplit && isSplit.some((x) => x)) {
					const base = isSplit.findIndex((x) => !x)
					let cursor = 0
					while (cursor < n) {
						const vi = (base + cursor) % n
						if (!isSplit[vi]) {
							cursor++
							continue
						}
						const startV = (base + cursor - 1) % n
						const run: number[] = []
						while (cursor < n && isSplit[(base + cursor) % n]) {
							run.push((base + cursor) % n)
							cursor++
						}
						const endV = (base + cursor) % n
						const runVerts = [startV, ...run, endV]
						const runSegCount = runVerts.length - 1
						const chainPts: [number, number][] = runVerts.map((vtx, idx) => {
							const seg = idx < runSegCount ? segs[vtx] : segs[runVerts[idx - 1]]
							return offsetPointAt(seg, loopVerts[vtx]) ?? to2(pos[loopVerts[vtx]])
						})
						const d = segs[startV].segLine.d
						const startPos = to2(pos[loopVerts[startV]])
						const tau = (q: [number, number]): number =>
							(q[0] - startPos[0]) * d[0] + (q[1] - startPos[1]) * d[1]
						const buildNeighbourPolyline = (fromStart: boolean): [number, number][] | undefined => {
							const firstIdx = fromStart ? (startV - 1 + n) % n : endV
							let idx = firstIdx
							let seg = segs[idx]
							if (!seg.selected || !seg.cand || !seg.line) return undefined
							const pts: [number, number][] = []
							const atVertex = fromStart ? loopVerts[startV] : loopVerts[endV]
							const p0 = offsetPointAt(seg, atVertex)
							if (!p0) return undefined
							pts.push(p0)
							for (let guard = 0; guard < n; guard++) {
								const farV = fromStart ? seg.a : seg.b
								const pf = offsetPointAt(seg, farV)
								if (!pf) break
								pts.push(pf)
								const nextIdx = fromStart ? (idx - 1 + n) % n : (idx + 1) % n
								const next = segs[nextIdx]
								if (!sameSurfaceCollinear(seg, next)) break
								idx = nextIdx
								seg = next
							}
							return pts.length >= 2 ? pts : undefined
						}
						const hitAgainstNeighbour = (fromStart: boolean): [number, number] | undefined => {
							const poly = buildNeighbourPolyline(fromStart)
							const lineOrder = Array.from({ length: chainPts.length - 1 }, (_, i) =>
								fromStart ? i : chainPts.length - 2 - i
							)
							let best: [number, number] | undefined
							let bestTau = fromStart ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY
							const consider = (hit: [number, number], uChain: number, uOther: number): void => {
								const ok = (u: number): boolean => u >= -1e-6 && u <= 1 + 1e-6
								if (!ok(uChain) || !ok(uOther)) return
								const t = tau(hit)
								if (fromStart ? t < bestTau : t > bestTau) {
									bestTau = t
									best = hit
								}
							}
							if (poly) {
								for (const k of lineOrder) {
									const a = chainPts[k]
									const b = chainPts[k + 1]
									const adx = b[0] - a[0]
									const ady = b[1] - a[1]
									const al2 = adx * adx + ady * ady
									if (al2 <= 1e-24) continue
									const al = Math.sqrt(al2)
									const chainLine: Line2 = { p: a, d: [adx / al, ady / al] }
									for (let m = 0; m + 1 < poly.length; m++) {
										const c = poly[m]
										const e = poly[m + 1]
										const bdx = e[0] - c[0]
										const bdy = e[1] - c[1]
										const bl2 = bdx * bdx + bdy * bdy
										if (bl2 <= 1e-24) continue
										const bl = Math.sqrt(bl2)
										const otherLine: Line2 = { p: c, d: [bdx / bl, bdy / bl] }
										const hit = lineIntersect(chainLine, otherLine)
										if (!hit) continue
										const uA = ((hit[0] - a[0]) * adx + (hit[1] - a[1]) * ady) / al2
										const uB = ((hit[0] - c[0]) * bdx + (hit[1] - c[1]) * bdy) / bl2
										consider(hit, uA, uB)
									}
								}
							}
							if (best) return best
							const trimSeg = segs[fromStart ? (startV - 1 + n) % n : endV]
							const trimLine: Line2 =
								trimSeg.selected && trimSeg.line ? trimSeg.line : trimSeg.segLine
							for (const k of lineOrder) {
								const a = chainPts[k]
								const b = chainPts[k + 1]
								const dx = b[0] - a[0]
								const dy = b[1] - a[1]
								const dl = Math.hypot(dx, dy)
								if (dl <= 1e-12) continue
								const segLine: Line2 = { p: a, d: [dx / dl, dy / dl] }
								const hit = lineIntersect(trimLine, segLine)
								if (!hit) continue
								const u = ((hit[0] - a[0]) * dx + (hit[1] - a[1]) * dy) / (dl * dl)
								if (u >= -1e-7 && u <= 1 + 1e-7) return hit
							}
							return undefined
						}
						const hitS = hitAgainstNeighbour(true)
						const hitE = hitAgainstNeighbour(false)
						const startPt = hitS ?? corners[startV].p2
						const endPt = hitE ?? corners[endV].p2
						const tauS = tau(startPt)
						const tauE = tau(endPt)
						corners[startV].p2 = [startPt[0], startPt[1]]
						corners[startV].p3 = from2(startPt)
						corners[endV].p2 = [endPt[0], endPt[1]]
						corners[endV].p3 = from2(endPt)
						if (tauE > tauS + 1e-9) {
							for (let ri = 0; ri < run.length; ri++) {
								const vtx = run[ri]
								const q = chainPts[ri + 1]
								const t = tau(q)
								if (t <= tauS + 1e-9) {
									corners[vtx].p2 = [startPt[0], startPt[1]]
									corners[vtx].p3 = corners[startV].p3
								} else if (t >= tauE - 1e-9) {
									corners[vtx].p2 = [endPt[0], endPt[1]]
									corners[vtx].p3 = corners[endV].p3
								} else {
									corners[vtx].p2 = [q[0], q[1]]
									corners[vtx].p3 = from2(q)
								}
							}
						}
					}
				}
			}
			for (let i = 0; i < n; i++) {
				const key = `${fid}:${loopVerts[i]}`
				if (!cornerPointOf.has(key)) cornerPointOf.set(key, corners[i].p3)
			}
			perLoopSegs.push(segs)
			perLoopCorners.push(corners)
		}
		facetSegs.push(perLoopSegs)
		facetCorners.push(perLoopCorners)
	}
	// Pass 2: emit loop points per corner (single point, or a corner-cut
	// pair propagated from neighbouring facets), with collision checks.
	const railEnds = new Map<string, [V3, V3]>()
	const neighbourPointOnEdge = (fid: number, seg: GSeg, vIdx: number): V3 => {
		const cand = seg.cand
		if (!cand) return pos[vIdx]
		const other = cand.facets[0] === fid ? cand.facets[1] : cand.facets[0]
		const cp = cornerPointOf.get(`${other}:${vIdx}`)
		if (!cp) return pos[vIdx]
		const uIdx = seg.a === vIdx ? seg.b : seg.a
		const dirE = sub(pos[uIdx], pos[vIdx])
		const lenE = len(dirE)
		if (lenE <= 0) return pos[vIdx]
		const rel = sub(cp, pos[vIdx])
		const t = dot(rel, dirE) / lenE
		if (t < -tolP || t > lenE + tolP) return pos[vIdx]
		const perp = sub(rel, scale(dirE, t / lenE))
		if (len(perp) > Math.max(tolP * 10, diag * 1e-9)) return pos[vIdx]
		return cp
	}
	for (let fid = 0; fid < facets.length; fid++) {
		const facet = facets[fid]
		const areas0 = facet.loops.map((loop) => polygonArea2(loop.map((vi) => to2Of(fid)(pos[vi]))))
		const outerIdx = areas0.indexOf(Math.max(...areas0.map(Math.abs), 0))
		const clipped: ClipPoint[][] = []
		for (let li = 0; li < facet.loops.length; li++) {
			const loopVerts = facet.loops[li]
			const n = loopVerts.length
			const segs = facetSegs[fid][li]
			const corners = facetCorners[fid][li]
			const emitted: ClipPoint[][] = loopVerts.map((vIdx, i) => {
				const prev = segs[(i - 1 + n) % n]
				const next = segs[i]
				if (prev.selected || next.selected) {
					const pts = [corners[i]]
					facet.cornerPts.set(vIdx, [...(facet.cornerPts.get(vIdx) ?? []), corners[i].p3])
					return pts
				}
				const toCp = (p3: V3): ClipPoint => {
					const p2 = to2Of(fid)(p3)
					return { p2, p3, v: vIdx }
				}
				const aPt = neighbourPointOnEdge(fid, prev, vIdx)
				const bPt = neighbourPointOnEdge(fid, next, vIdx)
				const pts = [toCp(aPt), toCp(bPt)]
				facet.cornerPts.set(vIdx, [...(facet.cornerPts.get(vIdx) ?? []), aPt, bPt])
				return pts
			})
			// Record the exact clipped interval belonging to each selected
			// segment (its corner-to-corner span in this facet), so rails
			// cannot steal endpoints from a disjoint collinear segment.
			for (let i = 0; i < n; i++) {
				const seg = segs[i]
				if (!seg.selected || !seg.cand) continue
				const startP = emitted[i][emitted[i].length - 1].p3
				const endP = emitted[(i + 1) % n][0].p3
				railEnds.set(
					`${fid}:${seg.cand.key}`,
					seg.a === seg.cand.a ? [startP, endP] : [endP, startP]
				)
			}
			// Collision: each trimmed segment keeps the original direction.
			for (let i = 0; i < n; i++) {
				const startPt = emitted[i][emitted[i].length - 1]
				const endPt = emitted[(i + 1) % n][0]
				const orig = segs[i].segLine
				const dotDir =
					(endPt.p2[0] - startPt.p2[0]) * orig.d[0] + (endPt.p2[1] - startPt.p2[1]) * orig.d[1]
				if (dotDir < -tolP) {
					const cand = segs[i].cand
					const ea = cand ? cand.a : loopVerts[i]
					const eb = cand ? cand.b : loopVerts[(i + 1) % n]
					throw new Error(
						`chamfer/fillet rejected: colliding trims at edge (${ea}, ${eb}) (${model.collisionDetail()} does not fit facet ${fid})`
					)
				}
			}
			const flatLoop: ClipPoint[] = []
			for (const pts of emitted)
				for (const pt of pts) {
					const last = flatLoop[flatLoop.length - 1]
					if (last && len(sub(pt.p3, last.p3)) <= tolP) continue
					flatLoop.push(pt)
				}
			if (flatLoop.length > 1 && len(sub(flatLoop[0].p3, flatLoop[flatLoop.length - 1].p3)) <= tolP)
				flatLoop.pop()
			if (li === outerIdx) {
				if (
					flatLoop.length < 3 ||
					Math.abs(polygonArea2(flatLoop.map((pt) => pt.p2))) <= diag * diag * 1e-14
				) {
					const cand = segs.find((sg) => sg.cand)?.cand
					throw new Error(
						`chamfer/fillet rejected: colliding trims at edge (${cand ? cand.a : loopVerts[0]}, ${cand ? cand.b : loopVerts[1]}) (${model.collisionDetail()} does not fit facet ${fid})`
					)
				}
				clipped.push(flatLoop)
			} else if (
				flatLoop.length >= 3 &&
				Math.abs(polygonArea2(flatLoop.map((pt) => pt.p2))) > diag * diag * 1e-14
			) {
				clipped.push(flatLoop)
			}
		}
		facet.clipped = clipped
		if (!facet.clipped.length)
			throw new Error(`chamfer/fillet rejected: colliding trims (facet ${fid} is consumed)`)
	}

	// Variable-radius rails can be clipped to different edge-parameter
	// intervals on the two facets sharing a selected edge (tilted offset
	// lines intersect neighbouring rails at different locations). Trim
	// each strip to the overlap of its two facet rail intervals so both
	// cross-section endpoints share one edge parameter and radius. The
	// removed rail pieces remain on the facet boundary and are closed by
	// the junction patch through extraRailEdges.
	const effectiveRailEnds = new Map<string, [V3, V3]>(railEnds)
	const extraRailEdges = new Map<number, [V3, V3][]>()
	const paramOnCandidate = (c: GCandidate, p: V3): number => {
		const d = sub(pos[c.b], pos[c.a])
		const l2 = dot(d, d)
		return l2 > 0 ? dot(sub(p, pos[c.a]), d) / l2 : 0
	}
	if (model.variable && model.trimRails) {
		const addExtraRailEdge = (vIdx: number, a: V3, b: V3): void => {
			if (len(sub(a, b)) <= tolP) return
			const list = extraRailEdges.get(vIdx)
			if (list) list.push([a, b])
			else extraRailEdges.set(vIdx, [[a, b]])
		}
		for (const c of selectedKeys) {
			const cand = build.candidateByKey.get(c)
			if (!cand) continue
			const [fa, fb] = cand.facets
			const railA = railEnds.get(`${fa}:${cand.key}`)
			const railB = railEnds.get(`${fb}:${cand.key}`)
			if (!railA || !railB) continue
			const facetsRails = [
				{ fid: fa, rail: railA },
				{ fid: fb, rail: railB },
			].map(({ fid, rail }) => {
				const t0 = paramOnCandidate(cand, rail[0])
				const t1 = paramOnCandidate(cand, rail[1])
				return t0 <= t1
					? { fid, p0: rail[0], p1: rail[1], t0, t1 }
					: { fid, p0: rail[1], p1: rail[0], t0: t1, t1: t0 }
			})
			const tS = Math.max(facetsRails[0].t0, facetsRails[1].t0)
			const tE = Math.min(facetsRails[0].t1, facetsRails[1].t1)
			if (!(tE > tS + 1e-7)) continue
			const minStart = Math.min(facetsRails[0].t0, facetsRails[1].t0)
			const maxEnd = Math.max(facetsRails[0].t1, facetsRails[1].t1)
			if (tS <= minStart + 1e-7 && tE >= maxEnd - 1e-7) continue
			const makePointAt =
				(entry: (typeof facetsRails)[number]) =>
				(t: number): V3 => {
					const span = entry.t1 - entry.t0
					const frac = span > 0 ? Math.max(0, Math.min(1, (t - entry.t0) / span)) : 0
					return add(scale(entry.p0, 1 - frac), scale(entry.p1, frac))
				}
			for (const entry of facetsRails) {
				const pointAt = makePointAt(entry)
				const pS = pointAt(tS)
				const pE = pointAt(tE)
				effectiveRailEnds.set(`${entry.fid}:${cand.key}`, [pS, pE])
				if (tS > entry.t0 + 1e-7) addExtraRailEdge(cand.a, entry.p0, pS)
				if (tE < entry.t1 - 1e-7) addExtraRailEdge(cand.b, pE, entry.p1)
			}
		}
	}

	const b = new Builder(build.interior)
	// Coincident-point cache (spatial hash) so facets, rails and junction
	// patches share vertices.
	const buckets = new Map<string, number[]>()
	const cellOf = (p: V3): [number, number, number] => [
		Math.floor(p[0] / tolP),
		Math.floor(p[1] / tolP),
		Math.floor(p[2] / tolP),
	]
	const getOrPush = (p: V3): number => {
		const [cx, cy, cz] = cellOf(p)
		for (let dx = -1; dx <= 1; dx++)
			for (let dy = -1; dy <= 1; dy++)
				for (let dz = -1; dz <= 1; dz++)
					for (const idx of buckets.get(`${cx + dx}:${cy + dy}:${cz + dz}`) ?? []) {
						const o = toV3(b.verts[idx])
						if (len(sub(p, o)) <= tolP) return idx
					}
		const idx = b.push(p)
		const k = `${cx}:${cy}:${cz}`
		const arr = buckets.get(k)
		if (arr) arr.push(idx)
		else buckets.set(k, [idx])
		return idx
	}

	// Triangulate clipped facets (earcut in the facet plane).
	for (const facet of facets) {
		const fid = facets.indexOf(facet)
		const loops = facet.clipped
		if (!loops.length)
			throw new Error(
				`chamfer/fillet rejected: colliding trims (facet ${fid} has no trimmed loops)`
			)
		const areas = loops.map((l) => polygonArea2(l.map((p) => p.p2)))
		const outerIdx = areas.indexOf(Math.max(...areas.map(Math.abs), 0))
		if (outerIdx < 0 || !loops[outerIdx])
			throw new Error(
				`chamfer/fillet rejected: colliding trims (facet ${fid} has no outer trimmed loop)`
			)
		const idsOf = loops.map((l) => l.map((p) => getOrPush(p.p3)))
		const seq: number[][] = [idsOf[outerIdx]]
		const seqFlat: number[] = []
		for (const p of loops[outerIdx]) seqFlat.push(p.p2[0], p.p2[1])
		const holes: number[] = []
		for (let li = 0; li < loops.length; li++) {
			if (li === outerIdx || areas[li] >= 0) continue
			holes.push(seqFlat.length / 2)
			seq.push(idsOf[li])
			for (const p of loops[li]) seqFlat.push(p.p2[0], p.p2[1])
		}
		const tris = earcut(seqFlat, holes.length ? holes : undefined)
		if (!tris.length)
			throw new Error(
				'chamfer/fillet rejected: colliding trims (failed to triangulate a trimmed facet)'
			)
		const all = seq.flat()
		for (let t = 0; t + 2 < tris.length; t += 3) {
			const ia = tris[t]
			const ib = tris[t + 1]
			const ic = tris[t + 2]
			const ax = seqFlat[ia * 2]
			const ay = seqFlat[ia * 2 + 1]
			const bx = seqFlat[ib * 2]
			const by = seqFlat[ib * 2 + 1]
			const cx = seqFlat[ic * 2]
			const cy = seqFlat[ic * 2 + 1]
			const area2 = Math.abs((bx - ax) * (cy - ay) - (by - ay) * (cx - ax))
			const maxLen2 = Math.max(
				(bx - ax) * (bx - ax) + (by - ay) * (by - ay),
				(cx - bx) * (cx - bx) + (cy - by) * (cy - by),
				(ax - cx) * (ax - cx) + (ay - cy) * (ay - cy)
			)
			if (area2 <= maxLen2 * 1e-12) continue
			b.tri(all[ia], all[ib], all[ic])
		}
	}

	const railFor = (c: GCandidate, fid: number): [number, number] => {
		const exact = effectiveRailEnds.get(`${fid}:${c.key}`)
		if (exact) {
			// Zero-length rails are allowed (room-bound collapse): the band
			// degenerates to a triangle and the junction patch closes it.
			return [getOrPush(exact[0]), getOrPush(exact[1])]
		}
		const facet = facets[fid]
		const to2 = to2Of(fid)
		const pa2 = to2(pos[c.a])
		const pb2 = to2(pos[c.b])
		const dRaw: [number, number] = [pb2[0] - pa2[0], pb2[1] - pa2[1]]
		const dl = Math.hypot(dRaw[0], dRaw[1]) || 1
		const dir: [number, number] = [dRaw[0] / dl, dRaw[1] / dl]
		const leftN: [number, number] = [-dir[1], dir[0]]
		// Interior side from loop traversal: the facet loop containing
		// this segment, its signed area, and its direction along the segment.
		let inwardSign = 1
		outer: for (const loop of facet.loops) {
			for (let i = 0; i < loop.length; i++) {
				const a = loop[i]
				const bIdx = loop[(i + 1) % loop.length]
				if ((a === c.a && bIdx === c.b) || (a === c.b && bIdx === c.a)) {
					// Interior is left of loop traversal; convert to the
					// candidate direction (a0->b0 as stored):
					const traversalIsCandidateDir = a === c.a
					inwardSign = traversalIsCandidateDir ? 1 : -1
					break outer
				}
			}
		}
		const inward: [number, number] = [leftN[0] * inwardSign, leftN[1] * inwardSign]
		const sA = setbackOf(c, 0)
		const sB = setbackOf(c, 1)
		const lineStart: [number, number] = [pa2[0] + inward[0] * sA, pa2[1] + inward[1] * sA]
		const lineEnd: [number, number] = [pb2[0] + inward[0] * sB, pb2[1] + inward[1] * sB]
		const odx = lineEnd[0] - lineStart[0]
		const ody = lineEnd[1] - lineStart[1]
		const odl = Math.hypot(odx, ody) || 1
		const railDir: [number, number] = [odx / odl, ody / odl]
		const railNormal: [number, number] = [-railDir[1], railDir[0]]
		const lineP = lineStart
		const signed = (p: [number, number]): number =>
			(p[0] - lineP[0]) * railNormal[0] + (p[1] - lineP[1]) * railNormal[1]
		// Prefer endpoints of clipped-polygon segments lying on the offset
		// line (the true rail); crossing points elsewhere on a concave
		// facet are interior intersections, not rail ends.
		const onLine: { t: number; idx: number }[] = []
		for (const loop of facet.clipped) {
			for (let i = 0; i < loop.length; i++) {
				const cur = loop[i]
				const nxt = loop[(i + 1) % loop.length]
				if (Math.abs(signed(cur.p2)) <= tolP && Math.abs(signed(nxt.p2)) <= tolP) {
					for (const pt of [cur, nxt])
						onLine.push({
							t: (pt.p2[0] - lineP[0]) * railDir[0] + (pt.p2[1] - lineP[1]) * railDir[1],
							idx: getOrPush(pt.p3),
						})
				}
			}
		}
		if (onLine.length) {
			onLine.sort((x, y) => x.t - y.t)
			const dedupOn: typeof onLine = []
			for (const cc of onLine)
				if (!dedupOn.length || Math.abs(cc.t - dedupOn[dedupOn.length - 1].t) > tolP)
					dedupOn.push(cc)
			if (dedupOn.length >= 2 && dedupOn[dedupOn.length - 1].t - dedupOn[0].t > tolP)
				return [dedupOn[0].idx, dedupOn[dedupOn.length - 1].idx]
		}
		const cand: { t: number; idx: number }[] = []
		for (const loop of facet.clipped) {
			for (let i = 0; i < loop.length; i++) {
				const cur = loop[i]
				const nxt = loop[(i + 1) % loop.length]
				const sc = signed(cur.p2)
				const sn = signed(nxt.p2)
				if (Math.abs(sc) <= tolP)
					cand.push({
						t: (cur.p2[0] - lineP[0]) * railDir[0] + (cur.p2[1] - lineP[1]) * railDir[1],
						idx: getOrPush(cur.p3),
					})
				if ((sc < -tolP && sn > tolP) || (sc > tolP && sn < -tolP)) {
					const t = sc / (sc - sn)
					const p3: V3 = [
						cur.p3[0] + (nxt.p3[0] - cur.p3[0]) * t,
						cur.p3[1] + (nxt.p3[1] - cur.p3[1]) * t,
						cur.p3[2] + (nxt.p3[2] - cur.p3[2]) * t,
					]
					const p2: [number, number] = [
						cur.p2[0] + (nxt.p2[0] - cur.p2[0]) * t,
						cur.p2[1] + (nxt.p2[1] - cur.p2[1]) * t,
					]
					cand.push({
						t: (p2[0] - lineP[0]) * railDir[0] + (p2[1] - lineP[1]) * railDir[1],
						idx: getOrPush(p3),
					})
				}
			}
		}
		cand.sort((x, y) => x.t - y.t)
		const dedup: typeof cand = []
		for (const cc of cand)
			if (!dedup.length || Math.abs(cc.t - dedup[dedup.length - 1].t) > tolP) dedup.push(cc)
		if (dedup.length < 2 || dedup[dedup.length - 1].t - dedup[0].t <= tolP)
			throw new Error(
				`chamfer/fillet rejected: colliding trims at edge (${c.a}, ${c.b}) (trimmed rail has no length in facet ${fid})`
			)
		return [dedup[0].idx, dedup[dedup.length - 1].idx]
	}

	const selected = build.candidates.filter((c) => selectedKeys.has(c.key))
	let arcS = 1
	if (kind === 'fillet') {
		if (segCount !== undefined) arcS = segCount
		else {
			const grain = generation.grain
			if (typeof grain !== 'number' || !Number.isFinite(grain) || grain <= 0)
				throw new Error('fillet: generation.grain must be a positive finite number')
			let maxArc = 0
			for (const c of selected) {
				const radA = model.radiusAt(c, 0)
				const radB = model.radiusAt(c, 1)
				const rad = Math.max(radA, radB)
				maxArc = Math.max(maxArc, (rad * c.turnDegrees * Math.PI) / 180)
			}
			arcS = Math.max(1, Math.ceil(maxArc / grain))
		}
	}

	// Two uniform fillets around a cap perpendicular to both walls
	// intersect along a shared arc in the walls' bisector plane.
	const rimCaps = new Map<number, number>()
	if (kind === 'fillet' && !model.variable) {
		const incident = new Map<number, GCandidate[]>()
		for (const edge of selected)
			for (const vertex of [edge.a, edge.b]) {
				const edges = incident.get(vertex) ?? []
				edges.push(edge)
				incident.set(vertex, edges)
			}
		for (const [vertex, edges] of incident) {
			if (edges.length !== 2 || build.vertexFacets[vertex].length !== 3) continue
			if (edges.some((edge) => edge.concave || Math.abs(edge.turnDegrees - 90) > 1e-7)) continue
			const cap = edges[0].facets.find((fid) => edges[1].facets.includes(fid))
			if (cap !== undefined) rimCaps.set(vertex, cap)
		}
	}
	const endRadii = new Map<string, number>()
	const stripEnds = new Map<string, Map<number, number[]>>()
	for (const c of selected) {
		const [fa, fb] = c.facets
		const railA = railFor(c, fa)
		const railB = railFor(c, fb)
		if (kind === 'chamfer') {
			b.quad(railA[0], railA[1], railB[1], railB[0])
		} else {
			const edgeDir = norm(sub(pos[c.b], pos[c.a]))
			const pA0 = toV3(b.verts[railA[0]])
			const pA1 = toV3(b.verts[railA[1]])
			const pB0 = toV3(b.verts[railB[0]])
			const pB1 = toV3(b.verts[railB[1]])
			const sign = c.concave ? 1 : -1
			const dirA = scale(facets[fa].normal, -sign)
			const dirB = scale(facets[fb].normal, -sign)
			// Clipped rail endpoints are intersections with neighbouring
			// trims, not necessarily the original edge endpoints. Recover
			// their edge parameters so each cross-section uses the radius at
			// its own plane position (matching the tilted rails).
			const edgeVec = sub(pos[c.b], pos[c.a])
			const edgeLen2 = dot(edgeVec, edgeVec)
			const edgeParam = (p: V3): number =>
				edgeLen2 > 0 ? dot(sub(p, pos[c.a]), edgeVec) / edgeLen2 : 0
			const tA0 = edgeParam(pA0)
			const tA1 = edgeParam(pA1)
			const tB0 = edgeParam(pB0)
			const tB1 = edgeParam(pB1)
			// Interpolate between corresponding points on the two end
			// sections. At a miter the wall-normal component of the arc
			// determines the lateral fraction along the cap-to-wall chord.
			const axial = (vertex: number, a: V3, b: V3, md: V3): number => {
				const cap = rimCaps.get(vertex)
				const weight = cap === fa ? dot(md, dirB) : cap === fb ? 1 - dot(md, dirA) : 0.5
				return dot(edgeDir, a) * (1 - weight) + dot(edgeDir, b) * weight
			}
			const grid: number[][] = []
			for (let si = 0; si <= arcS; si++) {
				const frac = si / arcS
				const tMid = 0.5 * (tA0 + (tA1 - tA0) * frac + tB0 + (tB1 - tB0) * frac)
				const radius = model.radiusAt(c, tMid)
				if (model.variable && (si === 0 || si === arcS))
					endRadii.set(`${c.key}:${si === 0 ? c.a : c.b}`, radius)
				const pA = add(scale(pA0, 1 - frac), scale(pA1, frac))
				const pB = add(scale(pB0, 1 - frac), scale(pB1, frac))
				const row: number[] = []
				for (let sj = 0; sj <= arcS; sj++) {
					const tf = sj / arcS
					if (sj === 0) {
						row.push(getOrPush(pA))
						continue
					}
					if (sj === arcS) {
						row.push(getOrPush(pB))
						continue
					}
					if (!model.variable) {
						const md = norm(add(scale(dirA, 1 - tf), scale(dirB, tf)))
						const along = axial(c.a, pA0, pB0, md) * (1 - frac) + axial(c.b, pA1, pB1, md) * frac
						const centre = solve3(
							[facets[fa].normal, facets[fb].normal, edgeDir],
							[facets[fa].offset + sign * radius, facets[fb].offset + sign * radius, along]
						)
						row.push(getOrPush(add(centre, scale(md, radius))))
						continue
					}
					// Subtract the unit arc's chord and add the resulting bulge
					// to the actual rail chord. For aligned rails this is the
					// circular section. For unequal trims the correction vanishes
					// at both ends, so refinement never introduces a boundary jump.
					const chord = add(scale(pA, 1 - tf), scale(pB, tf))
					const d = add(scale(dirA, 1 - tf), scale(dirB, tf))
					row.push(getOrPush(add(chord, scale(sub(norm(d), d), radius))))
				}
				grid.push(row)
			}
			// A strip advances along the edge and turns from facet A to B.
			// Check the projected winding before Builder reorients triangles.
			const outward = add(facets[fa].normal, facets[fb].normal)
			const orientation = Math.sign(dot(cross(edgeDir, sub(dirB, dirA)), outward))
			const stripTri = (i: number, j: number, k: number): void => {
				if (model.variable) {
					const p = toV3(b.verts[i])
					const n = cross(sub(toV3(b.verts[j]), p), sub(toV3(b.verts[k]), p))
					if (orientation * dot(n, outward) < -tolP * tolP)
						throw new Error(
							`fillet rejected: inverted triangle at edge (${c.a}, ${c.b}) (${model.collisionDetail()})`
						)
				}
				b.tri(i, j, k)
			}
			for (let si = 0; si < arcS; si++)
				for (let sj = 0; sj < arcS; sj++) {
					stripTri(grid[si][sj], grid[si + 1][sj], grid[si + 1][sj + 1])
					stripTri(grid[si][sj], grid[si + 1][sj + 1], grid[si][sj + 1])
				}
			for (const endIdx of [c.a, c.b]) {
				const row = endIdx === c.a ? grid[0] : grid[arcS]
				const byVertex = stripEnds.get(c.key) ?? new Map<number, number[]>()
				byVertex.set(endIdx, [...row])
				stripEnds.set(c.key, byVertex)
			}
		}
	}

	// Junction patches at touched vertices. The patch loop is built
	// topologically: points are facet corner points, strip-end arc points
	// (fillet) and corner-cut points, connected by facet corner chains,
	// strip ends (selected edges) and shared-edge segments (unselected
	// edges). Traversing that cycle and fanning from its centroid closes
	// the junction without angular-sort folding.
	const touched = new Set<number>()
	for (const c of selected) {
		touched.add(c.a)
		touched.add(c.b)
	}
	for (const vIdx of touched) {
		const ptsMap = new Map<number, V3>()
		const idxOf = (p3: V3): number => {
			const idx = getOrPush(p3)
			if (!ptsMap.has(idx)) ptsMap.set(idx, toV3(b.verts[idx]))
			return idx
		}
		const adj = new Map<number, Set<number>>()
		const addAdj = (x: number, y: number) => {
			if (x === y) return
			if (!adj.has(x)) adj.set(x, new Set())
			if (!adj.has(y)) adj.set(y, new Set())
			adj.get(x)!.add(y)
			adj.get(y)!.add(x)
		}
		const facetCornerIdx = new Map<number, number[]>()
		for (const fid of build.vertexFacets[vIdx]) {
			const list = facets[fid].cornerPts.get(vIdx) ?? []
			const idxs: number[] = []
			for (const p3 of list) {
				const idx = idxOf(p3)
				if (!idxs.includes(idx)) idxs.push(idx)
			}
			if (idxs.length) facetCornerIdx.set(fid, idxs)
			for (let i = 0; i + 1 < idxs.length; i++) addAdj(idxs[i], idxs[i + 1])
		}
		const pointOnEdgeIdx = (fid: number, e: GCandidate): number | undefined => {
			const uIdx = e.a === vIdx ? e.b : e.a
			const dirE = sub(pos[uIdx], pos[vIdx])
			const lenE = len(dirE)
			for (const idx of facetCornerIdx.get(fid) ?? []) {
				const p3 = ptsMap.get(idx)!
				const rel = sub(p3, pos[vIdx])
				const t = lenE > 0 ? dot(rel, dirE) / lenE : 0
				if (t < -tolP || t > lenE + tolP) continue
				if (len(sub(rel, scale(dirE, t / lenE))) <= Math.max(tolP * 10, diag * 1e-9)) return idx
			}
			return undefined
		}
		for (const e of build.candidates) {
			if (e.a !== vIdx && e.b !== vIdx) continue
			const [fa, fb] = e.facets
			if (selectedKeys.has(e.key)) {
				const row = stripEnds.get(e.key)?.get(vIdx)
				if (row && row.length >= 2) {
					const chain: number[] = []
					for (const idx of row) {
						if (!ptsMap.has(idx)) ptsMap.set(idx, toV3(b.verts[idx]))
						if (chain[chain.length - 1] !== idx) chain.push(idx)
					}
					for (let i = 0; i + 1 < chain.length; i++) addAdj(chain[i], chain[i + 1])
				} else {
					const ca = facetCornerIdx.get(fa)?.[0]
					const cb = facetCornerIdx.get(fb)?.[0]
					if (ca !== undefined && cb !== undefined) addAdj(ca, cb)
				}
			} else {
				const pa = pointOnEdgeIdx(fa, e)
				const pb = pointOnEdgeIdx(fb, e)
				if (pa !== undefined && pb !== undefined) addAdj(pa, pb)
			}
		}
		for (const [pA, pB] of extraRailEdges.get(vIdx) ?? []) {
			const ia = idxOf(pA)
			const ib = idxOf(pB)
			addAdj(ia, ib)
		}
		if (ptsMap.size < 3) continue
		const nodes = [...ptsMap.keys()]
		const degrees = nodes.map((idx) => adj.get(idx)?.size ?? 0)
		// Adjacency can be a simple path when a selected edge ends at a
		// reflex corner: e.g. a fillet strip-end arc plus an unmatched
		// corner-cut point. It still bounds a junction hole; close the
		// loop along the path (fan wrap-around edge) instead of sorting
		// those non-planar points angularly.
		const isSimplePath = degrees.every((d) => d <= 2) && degrees.filter((d) => d === 1).length === 2
		// Straight chains and mitered rims need no patch when both strips
		// already share the entire end row. A lone strip still needs a cap.
		{
			let sharedRow = false
			if (
				isSimplePath &&
				kind === 'fillet' &&
				(build.vertexFacets[vIdx].length === 2 || rimCaps.has(vIdx))
			) {
				const incident = build.candidates.filter(
					(e) => (e.a === vIdx || e.b === vIdx) && selectedKeys.has(e.key)
				)
				if (incident.length === 2) {
					const [e1, e2] = incident
					const samePair =
						e1.facets[0] !== e1.facets[1] && e1.facets.every((f) => e2.facets.includes(f))
					const o1 = e1.a === vIdx ? e1.b : e1.a
					const o2 = e2.a === vIdx ? e2.b : e2.a
					const straight =
						dot(norm(sub(pos[o1], pos[vIdx])), norm(sub(pos[o2], pos[vIdx]))) < -0.999
					const r1 = stripEnds.get(e1.key)?.get(vIdx)
					const r2 = stripEnds.get(e2.key)?.get(vIdx)
					const rowsEqual =
						!!r1 &&
						!!r2 &&
						r1.length === r2.length &&
						(r1.every((x, i) => x === r2[i]) || r1.every((x, i) => x === r2[r2.length - 1 - i]))
					sharedRow = rowsEqual && (rimCaps.has(vIdx) || (samePair && straight))
				}
			}
			if (sharedRow) continue
		}
		// Traverse the cycle if the adjacency graph is a simple cycle.
		let ordered: { idx: number; p3: V3 }[] | undefined
		if (nodes.every((idx) => adj.get(idx)?.size === 2)) {
			const orderIdx: number[] = [nodes[0]]
			let prev = -1
			let cur = nodes[0]
			for (let guard = 0; guard < nodes.length; guard++) {
				const nexts = [...adj.get(cur)!].filter((x) => x !== prev)
				if (!nexts.length) break
				const nxt = nexts[0]
				if (nxt === nodes[0]) break
				orderIdx.push(nxt)
				prev = cur
				cur = nxt
			}
			if (orderIdx.length === nodes.length)
				ordered = orderIdx.map((idx) => ({ idx, p3: ptsMap.get(idx)! }))
		}
		if (!ordered && isSimplePath) {
			// Walk the simple path from one degree-1 endpoint to the other;
			// the junction fan closes the loop with the wrap-around edge.
			const start = nodes.find((idx) => adj.get(idx)?.size === 1)
			if (start !== undefined) {
				const orderIdx: number[] = [start]
				const seen = new Set<number>([start])
				let prev = -1
				let cur = start
				for (let guard = 0; guard < nodes.length; guard++) {
					const nexts = [...(adj.get(cur) ?? [])].filter((x) => x !== prev)
					if (!nexts.length) break
					const nxt = nexts[0]
					if (seen.has(nxt)) break
					seen.add(nxt)
					orderIdx.push(nxt)
					prev = cur
					cur = nxt
				}
				if (orderIdx.length === nodes.length)
					ordered = orderIdx.map((idx) => ({ idx, p3: ptsMap.get(idx)! }))
			}
		}
		if (!ordered) {
			// Fallback: angular sort around the vertex normal.
			let axis: V3 = [0, 0, 0]
			for (const fid of build.vertexFacets[vIdx]) axis = add(axis, facets[fid].normal)
			if (len(axis) < 1e-9) axis = [0, 0, 1]
			axis = norm(axis)
			const ref: V3 = Math.abs(axis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]
			const ju = norm(cross(axis, ref))
			const jv = cross(axis, ju)
			const cen2: [number, number] = [0, 0]
			for (const p3 of ptsMap.values()) {
				cen2[0] += dot(p3, ju)
				cen2[1] += dot(p3, jv)
			}
			cen2[0] /= ptsMap.size
			cen2[1] /= ptsMap.size
			ordered = [...ptsMap.entries()]
				.map(([idx, p3]) => ({ idx, p3 }))
				.sort((x, y) => {
					const ax = Math.atan2(dot(x.p3, jv) - cen2[1], dot(x.p3, ju) - cen2[0])
					const ay = Math.atan2(dot(y.p3, jv) - cen2[1], dot(y.p3, ju) - cen2[0])
					return ax - ay
				})
		}
		if (ordered.length < 3) continue
		// Trihedral fillet junction: use a barycentric spherical lattice
		// (as in the legacy patch) instead of a centroid fan, which dents
		// the corner. Boundary vertices reuse the strip-end arc points.
		if (
			kind === 'fillet' &&
			build.vertexFacets[vIdx].length === 3 &&
			!extraRailEdges.get(vIdx)?.length
		) {
			const fids = build.vertexFacets[vIdx]
			const incidentSelected = build.candidates.filter(
				(e) => (e.a === vIdx || e.b === vIdx) && selectedKeys.has(e.key)
			)
			const concaveFlags = new Set(incidentSelected.map((e) => e.concave))
			if (incidentSelected.length === 3 && concaveFlags.size === 1) {
				const sign = incidentSelected[0].concave ? 1 : -1
				const radius = model.radiusAtVertex(vIdx)
				const normals = fids.map((fid) => facets[fid].normal)
				const centre = solve3(
					[normals[0], normals[1], normals[2]] as [V3, V3, V3],
					fids.map((fid) => facets[fid].offset + sign * radius) as [number, number, number]
				)
				const dirs = normals.map((n) => scale(n, -sign))
				const tangentPts = dirs.map((d) => add(centre, scale(d, radius)))
				const cornerIdxOf = fids.map((fid) => facetCornerIdx.get(fid)?.[0])
				const chainsOk =
					cornerIdxOf.every((idx) => idx !== undefined) &&
					incidentSelected.every((e) => (stripEnds.get(e.key)?.get(vIdx)?.length ?? 0) === arcS + 1)
				const tangentsOk =
					chainsOk &&
					fids.every((_fid, i) => {
						const cp = ptsMap.get(cornerIdxOf[i]!)
						return (
							cp !== undefined && len(sub(cp, tangentPts[i])) <= Math.max(tolP * 10, diag * 1e-9)
						)
					})
				if (tangentsOk) {
					const chainFor = (fa: number, fb: number): number[] | undefined => {
						const e = incidentSelected.find(
							(c) =>
								(c.facets[0] === fa && c.facets[1] === fb) ||
								(c.facets[0] === fb && c.facets[1] === fa)
						)
						if (!e) return undefined
						const row = stripEnds.get(e.key)!.get(vIdx)!
						return e.facets[0] === fa ? row : [...row].reverse()
					}
					const S = arcS
					const lattice = new Map<string, number>()
					const latticeVertex = (ib: number, ic: number): number => {
						const ia = S - ib - ic
						const key = `${ib}:${ic}`
						const hit = lattice.get(key)
						if (hit !== undefined) return hit
						let idx: number
						if (ia === 0) {
							// Edge f2-f3: ic steps from f2 toward f3.
							idx = chainFor(fids[1], fids[2])![ic]
						} else if (ib === 0) {
							// Edge f1-f3: ic steps from f1 toward f3.
							idx = chainFor(fids[0], fids[2])![ic]
						} else if (ic === 0) {
							// Edge f1-f2: ib steps from f1 toward f2.
							idx = chainFor(fids[0], fids[1])![ib]
						} else {
							const dir = norm(add(add(scale(dirs[0], ia), scale(dirs[1], ib)), scale(dirs[2], ic)))
							idx = getOrPush(add(centre, scale(dir, radius)))
						}
						lattice.set(key, idx)
						return idx
					}
					for (let ib = 0; ib <= S; ib++)
						for (let ic = 0; ib + ic <= S; ic++) {
							if (ib + ic < S)
								b.tri(latticeVertex(ib, ic), latticeVertex(ib + 1, ic), latticeVertex(ib, ic + 1))
							if (ib + ic + 2 <= S)
								b.tri(
									latticeVertex(ib + 1, ic),
									latticeVertex(ib, ic + 1),
									latticeVertex(ib + 1, ic + 1)
								)
						}
					continue
				}
				if (model.variable && chainsOk) {
					const chainFor = (fa: number, fb: number): number[] | undefined => {
						const e = incidentSelected.find(
							(c) =>
								(c.facets[0] === fa && c.facets[1] === fb) ||
								(c.facets[0] === fb && c.facets[1] === fa)
						)
						if (!e) return undefined
						const row = stripEnds.get(e.key)!.get(vIdx)!
						return e.facets[0] === fa ? row : [...row].reverse()
					}
					const S = arcS
					const keyOf = (ib: number, ic: number): string => `${ib}:${ic}`
					const coords = new Map<string, V3>()
					const boundaryIdx = new Map<string, number>()
					const interiorKeys: string[] = []
					for (let ib = 0; ib <= S; ib++)
						for (let ic = 0; ib + ic <= S; ic++) {
							const ia = S - ib - ic
							const key = keyOf(ib, ic)
							let idx: number | undefined
							if (ia === 0) idx = chainFor(fids[1], fids[2])![ic]
							else if (ib === 0) idx = chainFor(fids[0], fids[2])![ic]
							else if (ic === 0) idx = chainFor(fids[0], fids[1])![ib]
							if (idx !== undefined) {
								boundaryIdx.set(key, idx)
								coords.set(key, toV3(b.verts[idx]))
							} else interiorKeys.push(key)
						}
					const c0 = coords.get(keyOf(0, 0))!
					const c1 = coords.get(keyOf(S, 0))!
					const c2 = coords.get(keyOf(0, S))!
					// Extend each strip's circular displacement from its chord
					// across the spherical triangle. Pair weights reduce to the
					// matching strip radius along each boundary.
					const radiusFor = (fa: number, fb: number): number => {
						const edge = incidentSelected.find(
							(e) => e.facets.includes(fa) && e.facets.includes(fb)
						)!
						return endRadii.get(`${edge.key}:${vIdx}`)!
					}
					const ab = radiusFor(fids[0], fids[1])
					const bc = radiusFor(fids[1], fids[2])
					const ca = radiusFor(fids[2], fids[0])
					for (const key of interiorKeys) {
						const [ib, ic] = key.split(':').map(Number) as [number, number]
						const ia = S - ib - ic
						const u = ia / S
						const v = ib / S
						const w = ic / S
						const linear = add(add(scale(c0, u), scale(c1, v)), scale(c2, w))
						const d = add(add(scale(dirs[0], u), scale(dirs[1], v)), scale(dirs[2], w))
						const r = (u * v * ab + v * w * bc + w * u * ca) / (u * v + v * w + w * u)
						coords.set(key, add(linear, scale(sub(norm(d), d), r)))
					}
					const idxOf = new Map<string, number>(boundaryIdx)
					for (const key of interiorKeys) idxOf.set(key, getOrPush(coords.get(key)!))
					const vertexAt = (ib: number, ic: number): number => idxOf.get(keyOf(ib, ic))!
					// Traverse both halves of each lattice cell in the same order.
					// A reversal in the corner projection signals a folded patch.
					const ref = cross(sub(c1, c0), sub(c2, c0))
					const patchTri = (i: number, j: number, k: number): void => {
						const p = toV3(b.verts[i])
						const n = cross(sub(toV3(b.verts[j]), p), sub(toV3(b.verts[k]), p))
						if (dot(n, ref) < -tolP * tolP * len(ref))
							throw new Error(
								`fillet rejected: inverted triangle at junction ${vIdx} (${model.collisionDetail()})`
							)
						b.tri(i, j, k)
					}
					for (let ib = 0; ib <= S; ib++)
						for (let ic = 0; ib + ic <= S; ic++) {
							if (ib + ic < S)
								patchTri(vertexAt(ib, ic), vertexAt(ib + 1, ic), vertexAt(ib, ic + 1))
							if (ib + ic + 2 <= S)
								patchTri(vertexAt(ib + 1, ic), vertexAt(ib + 1, ic + 1), vertexAt(ib, ic + 1))
						}
					continue
				}
			}
		}
		const centroid: V3 = scale(
			ordered.reduce((acc, pt) => add(acc, pt.p3), [0, 0, 0] as V3),
			1 / ordered.length
		)
		const centreIdx = getOrPush(centroid)
		if (ordered.some((pt) => pt.idx === centreIdx)) {
			for (let i = 1; i + 1 < ordered.length; i++)
				b.tri(ordered[0].idx, ordered[i].idx, ordered[i + 1].idx)
		} else {
			for (let i = 0; i < ordered.length; i++)
				b.tri(centreIdx, ordered[i].idx, ordered[(i + 1) % ordered.length].idx)
		}
	}

	return b.finish(kind)
}

function generalOperation(
	mesh: AMesh,
	size: number,
	kind: 'chamfer' | 'fillet',
	sel: NormalizedSelection,
	segCount: number | undefined
): MeshBase {
	// Room clamp by binary search for the largest fitting size. Only
	// capacity failures (colliding trims) are size-induced and may shrink
	// the size: try the requested size unchanged, and if its trims collide
	// search (0, size] for the largest size that builds cleanly.
	// Zero-length rail collapse at the bound counts as fitting. A size
	// that never fits rethrows the original error, which names the
	// offending edge. Post-validation failures throw immediately: they
	// are never masked by clamping to a near-zero sliver.
	const makeModel = (scale: number): RadiusModel => uniformRadiusModel(size, scale)
	const isSizeFailure = (err: unknown): boolean => {
		const msg = err instanceof Error ? err.message : String(err)
		return msg.includes('colliding trims')
	}
	const diagOf = (): number => {
		const vs = mesh.vectors
		if (!vs.length) return 1
		const mn = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY]
		const mx = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY]
		for (const v of vs)
			for (let i = 0; i < 3; i++) {
				mn[i] = Math.min(mn[i], v[i])
				mx[i] = Math.max(mx[i], v[i])
			}
		return Math.hypot(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]) || 1
	}
	try {
		return generalOperationOnce(mesh, makeModel(1), kind, sel, segCount)
	} catch (firstErr) {
		if (!isSizeFailure(firstErr)) throw firstErr
		// Phase A: exponentially bracket a fitting size.
		let lo = 0
		let hi = size
		let best: MeshBase | undefined
		let probe = size
		for (let i = 0; i < 128; i++) {
			probe /= 2
			if (!(probe > 0)) break
			try {
				best = generalOperationOnce(mesh, makeModel(probe / size), kind, sel, segCount)
				lo = probe
				hi = probe * 2
				break
			} catch (err) {
				if (!isSizeFailure(err)) throw err
				hi = probe
			}
		}
		if (!best || lo <= diagOf() * 1e-12) throw firstErr
		// Phase B: bisect [lo, hi] for the largest fitting size.
		for (let i = 0; i < 40 && hi - lo > lo * 1e-6; i++) {
			const mid = (lo + hi) / 2
			try {
				best = generalOperationOnce(mesh, makeModel(mid / size), kind, sel, segCount)
				lo = mid
			} catch (err) {
				if (!isSizeFailure(err)) throw err
				hi = mid
			}
		}
		return best
	}
}

function variableOperation(
	prep: PreparedVariableFillet,
	sel: NormalizedSelection,
	segCount: number | undefined,
	trimRails: boolean
): MeshBase {
	const result = generalOperationOnce(
		prep.mesh,
		variableRadiusModel(prep, 1, trimRails),
		'fillet',
		sel,
		segCount,
		{
			build: prep.build,
			selectedKeys: prep.selectedKeys,
		}
	)
	// Validate the welded, consistently oriented mesh on *each* attempt.
	// Only use a radial test for fully rounded convex solids. A concavity
	// or a partial selection can legitimately turn back toward the centre.
	const { candidates, facets, interior, diag } = prep.build
	if (
		!prep.constantProfile &&
		prep.selectedKeys.size === candidates.length &&
		candidates.every((edge) => !edge.concave) &&
		facets.every((f) => dot(f.normal, interior) < f.offset)
	) {
		const tolerance = diag ** 3 * 1e-13
		for (const [i, j, k] of result.faces) {
			const a = toV3(result.vectors[i])
			const ab = sub(toV3(result.vectors[j]), a)
			const ac = sub(toV3(result.vectors[k]), a)
			if (dot(cross(ab, ac), sub(a, interior)) < -tolerance)
				throw new Error(
					`fillet rejected: inverted triangle (${i}, ${j}, ${k}) for radius stations [${prep.stationIds.join(', ')}]`
				)
		}
	}
	return result
}

function legacyAnalysis(mesh: AMesh): SolidFacetAnalysis | undefined {
	try {
		const analysis = analyzeSolidFacets(mesh)
		qualify(mesh, analysis)
		return analysis
	} catch {
		return undefined
	}
}

/** Chamfer selected feature edges of a solid (general selected-edge form). */
export function chamferMesh(
	mesh: AMesh,
	distance: number,
	options?: SolidChamferOptions
): MeshBase {
	assertSize(distance, 'chamfer distance')
	const sel = normalizeSelection(options)
	if (!sel.hasCriteria && sel.crease === 30) {
		const analysis = legacyAnalysis(mesh)
		if (analysis) {
			const result = chamferMeshLegacy(mesh, distance, analysis)
			copyMeshSelectionMetadata(mesh, result, { operation: 'chamfer', distance })
			return result
		}
	}
	const result = generalOperation(mesh, distance, 'chamfer', sel, undefined)
	copyMeshSelectionMetadata(mesh, result, { operation: 'chamfer', distance })
	return result
}

/** Fillet selected feature edges of a solid (general selected-edge form). */
export function filletMesh(
	mesh: AMesh,
	radiusInput: SolidFilletRadiusInput,
	segments?: SolidFilletOptions
): MeshBase {
	let baseRadius: number | undefined
	let stations: NamedOrAnonymousCollection<RadiusStationPayload> | undefined
	let optionsInput: unknown = segments
	if (typeof radiusInput === 'number') {
		baseRadius = radiusInput
	} else if (Array.isArray(radiusInput)) {
		stations = radiusInput as readonly RadiusStation[]
	} else if (radiusInput && typeof radiusInput === 'object') {
		const opts = radiusInput as VariableFilletOptions & {
			radius?: number
			stations?: NamedOrAnonymousCollection<RadiusStationPayload>
		}
		if (opts.radiusStations !== undefined) stations = opts.radiusStations
		else if (opts.stations !== undefined) stations = opts.stations
		if (typeof opts.radius === 'number') baseRadius = opts.radius
		if (segments !== undefined) {
			if (typeof segments === 'number') optionsInput = { ...opts, segments }
			else if (segments && typeof segments === 'object' && !Array.isArray(segments))
				optionsInput = { ...opts, ...(segments as object) }
			else optionsInput = opts
		} else optionsInput = opts
	} else {
		throw new Error('fillet radius must be a finite non-negative number or radius stations')
	}
	const optObj =
		optionsInput !== null &&
		typeof optionsInput === 'object' &&
		!Array.isArray(optionsInput) &&
		typeof optionsInput !== 'function'
			? (optionsInput as {
					radius?: unknown
					radiusStations?: unknown
					stations?: unknown
					segments?: unknown
				})
			: undefined
	if (optObj?.radiusStations !== undefined)
		stations = optObj.radiusStations as NamedOrAnonymousCollection<RadiusStationPayload>
	else if (optObj?.stations !== undefined)
		stations = optObj.stations as NamedOrAnonymousCollection<RadiusStationPayload>
	if (baseRadius === undefined && typeof optObj?.radius === 'number') baseRadius = optObj.radius
	const normalizedStations =
		stations === undefined
			? undefined
			: (normalizeNamedCollection<RadiusStationPayload>(
					stations,
					'fillet radius stations'
				) as readonly RadiusStation[])
	const segValue =
		typeof optionsInput === 'number'
			? optionsInput
			: typeof segments === 'number'
				? segments
				: optObj?.segments
	const segCount = assertSegments(segValue as number | { segments?: number } | undefined)
	const sel = normalizeSelection(optionsInput as SolidFilletOptions | undefined)
	if (normalizedStations !== undefined && normalizedStations.length > 0) {
		if (baseRadius !== undefined) assertSize(baseRadius, 'fillet radius')
		const prep = prepareVariableFillet(mesh, sel, normalizedStations)
		const inwardCount = (candidate: MeshBase): number => {
			let volume = 0
			const centre: V3 = [0, 0, 0]
			const af: V3 = [0, 0, 0]
			for (const f of candidate.faces) {
				const a = candidate.vectors[f[0]]
				const b = candidate.vectors[f[1]]
				const c = candidate.vectors[f[2]]
				af[0] = a[0]
				af[1] = a[1]
				af[2] = a[2]
				const v =
					(af[0] * (b[1] * c[2] - b[2] * c[1]) -
						af[1] * (b[0] * c[2] - b[2] * c[0]) +
						af[2] * (b[0] * c[1] - b[1] * c[0])) /
					6
				volume += v
				centre[0] += (v * (a[0] + b[0] + c[0])) / 4
				centre[1] += (v * (a[1] + b[1] + c[1])) / 4
				centre[2] += (v * (a[2] + b[2] + c[2])) / 4
			}
			const reference: V3 =
				Math.abs(volume) > 1e-18
					? [centre[0] / volume, centre[1] / volume, centre[2] / volume]
					: prep.build.interior
			let count = 0
			for (const f of candidate.faces) {
				const a = candidate.vectors[f[0]]
				const b = candidate.vectors[f[1]]
				const c = candidate.vectors[f[2]]
				const u: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
				const w: V3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]
				const n = cross(u, w)
				const cen: V3 = [
					(a[0] + b[0] + c[0]) / 3 - reference[0],
					(a[1] + b[1] + c[1]) / 3 - reference[1],
					(a[2] + b[2] + c[2]) / 3 - reference[2],
				]
				if (dot(n, cen) < -1e-9) count++
			}
			return count
		}
		let result: MeshBase | undefined
		// Keep both rails up to the facet corners so the three strip ends
		// bound a curved patch. Clipping to their overlap adds short edges
		// that force a centroid fan, so reserve that for fallback.
		let fullError: unknown
		let fullRails: MeshBase | undefined
		try {
			fullRails = variableOperation(prep, sel, segCount, false)
		} catch (err) {
			fullError = err
		}
		if (fullRails) {
			const fullCount = inwardCount(fullRails)
			if (fullCount === 0) result = fullRails
			else {
				try {
					const fallback = variableOperation(prep, sel, segCount, true)
					result = inwardCount(fallback) < fullCount ? fallback : fullRails
				} catch {
					result = fullRails
				}
			}
		} else {
			try {
				result = variableOperation(prep, sel, segCount, true)
			} catch {
				throw fullError
			}
		}
		if (!result) throw fullError ?? new Error('fillet rejected: no variable-radius result')
		copyMeshSelectionMetadata(mesh, result, {
			operation: 'fillet',
			radiusStations: normalizedStations,
			segments: segCount,
		})
		return result
	}
	if (baseRadius === undefined)
		throw new Error('fillet radius must be a finite non-negative number or radius stations')
	assertSize(baseRadius, 'fillet radius')
	if (!sel.hasCriteria && sel.crease === 30) {
		const analysis = legacyAnalysis(mesh)
		if (analysis) {
			const result = filletMeshLegacy(mesh, baseRadius, segCount, analysis)
			copyMeshSelectionMetadata(mesh, result, {
				operation: 'fillet',
				radius: baseRadius,
				segments: segCount,
			})
			return result
		}
	}
	const result = generalOperation(mesh, baseRadius, 'fillet', sel, segCount)
	copyMeshSelectionMetadata(mesh, result, {
		operation: 'fillet',
		radius: baseRadius,
		segments: segCount,
	})
	return result
}
