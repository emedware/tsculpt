import { analyzeGeometry } from './geometry-utils'
import { generation } from './globals'
import { epsilon } from './math'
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
	const stats = analyzeGeometry(mesh)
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
		const stats = analyzeGeometry(mesh)
		if (stats.printability !== 'printable')
			throw new Error(
				`${op} result failed validation (${stats.printability}: ${stats.issues.join('; ')})`
			)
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

/** Uniform chamfer: planar bands on edges, corner triangles at vertices. */
export function chamferMesh(mesh: AMesh, distance: number): MeshBase {
	assertSize(distance, 'chamfer distance')
	const analysis = analyzeSolidFacets(mesh)
	qualify(mesh, analysis)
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

/** Uniform fillet: tangent arc strips on edges, spherical patches at vertices. */
export function filletMesh(
	mesh: AMesh,
	radius: number,
	segments?: number | { segments?: number }
): MeshBase {
	assertSize(radius, 'fillet radius')
	const segCount = assertSegments(segments)
	const analysis = analyzeSolidFacets(mesh)
	qualify(mesh, analysis)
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
