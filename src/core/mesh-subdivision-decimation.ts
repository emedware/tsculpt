import { copyMeshSelectionMetadata } from './selection-metadata'
import { AMesh, MeshBase, Vector3 } from './types'

export interface MeshSubdivisionOptions {
	/** Number of Loop subdivision iterations: non-negative integer (default `1`). Each iteration quadruples the triangle count. */
	iterations?: number
}

export interface MeshDecimationOptions {
	/** Requested triangle count: positive integer. Decimation stops at or below it, or earlier when no topology-preserving collapse remains. */
	targetTriangles?: number
	/** Alias for {@link MeshDecimationOptions.targetTriangles}. */
	target?: number
}

export interface MeshDecimationResult {
	/** Decimated mesh (compacted: unused vertices removed, faces renumbered). */
	mesh: MeshBase
	sourceTriangles: number
	targetTriangles: number
	/** Triangle count actually achieved; exposed because topology preservation can stop decimation early. */
	achievedTriangles: number
	/** Whether `achievedTriangles <= targetTriangles`. */
	reachedTarget: boolean
	/** Why decimation stopped: `'target'` when the target was reached, otherwise `'topology'` — every remaining collapse would break the link condition, duplicate a face, or touch the boundary. */
	stoppedReason: 'target' | 'topology'
	collapses: number
}

type Face = readonly [number, number, number]
type Pos = readonly [number, number, number]

const edgeKey = (a: number, b: number) => (a < b ? `${a}-${b}` : `${b}-${a}`)

/**
 * Validate the manifold domain both operations support: well-formed faces
 * with no duplicated vertex set (either winding), every undirected edge
 * shared by at most two faces traversed in opposite directions, every
 * vertex's incident faces forming a single fan, and every boundary vertex
 * incident to exactly two boundary edges. Throws naming the unmet condition.
 */
function validateManifold(faces: readonly Face[], vertexCount: number): void {
	const directed = new Map<string, number>()
	const undirected = new Map<string, number>()
	const seenFaces = new Set<string>()
	const boundaryDegree = new Array<number>(vertexCount).fill(0)
	const vertexFaces = new Map<number, Face[]>()
	for (const face of faces) {
		for (const i of face) {
			if (!Number.isInteger(i) || i < 0 || i >= vertexCount)
				throw new Error(`mesh-subdivision/decimation: face index ${i} out of range`)
		}
		if (face[0] === face[1] || face[1] === face[2] || face[0] === face[2])
			throw new Error('mesh-subdivision/decimation: degenerate face with a repeated vertex index')
		// A reversed-winding duplicate (a two-face "pillow" over one vertex
		// set) passes every edge-count check below yet is not a manifold
		// surface — subdividing it yields a non-manifold result and
		// collapsing it could empty the mesh. Reject any repeated sorted
		// vertex triple, whatever the winding.
		const sortedKey = [...face].sort((a, b) => a - b).join('-')
		if (seenFaces.has(sortedKey))
			throw new Error(
				`mesh-subdivision/decimation: duplicate face over vertices ${sortedKey} (same vertex set, possibly reversed winding)`
			)
		seenFaces.add(sortedKey)
		for (const i of face) {
			const list = vertexFaces.get(i) ?? []
			list.push(face)
			vertexFaces.set(i, list)
		}
		for (let k = 0; k < 3; k++) {
			const a = face[k]
			const b = face[(k + 1) % 3]
			directed.set(`${a}-${b}`, (directed.get(`${a}-${b}`) ?? 0) + 1)
			undirected.set(edgeKey(a, b), (undirected.get(edgeKey(a, b)) ?? 0) + 1)
		}
	}
	for (const [key, count] of undirected) {
		if (count > 2)
			throw new Error(
				`mesh-subdivision/decimation: non-manifold edge ${key} shared by ${count} faces`
			)
		if (count === 2) {
			const [a, b] = key.split('-').map(Number)
			if (directed.get(`${a}-${b}`) !== 1 || directed.get(`${b}-${a}`) !== 1)
				throw new Error(`mesh-subdivision/decimation: inconsistent orientation on edge ${key}`)
		} else {
			const [a, b] = key.split('-').map(Number)
			boundaryDegree[a]++
			boundaryDegree[b]++
		}
	}
	for (let v = 0; v < vertexCount; v++) {
		if (boundaryDegree[v] !== 0 && boundaryDegree[v] !== 2)
			throw new Error(
				`mesh-subdivision/decimation: boundary vertex ${v} is incident to ${boundaryDegree[v]} boundary edges (expected 0 or 2)`
			)
		const incident = vertexFaces.get(v)
		if (!incident || incident.length <= 1) continue
		// Link graph: neighbours of v joined by each incident face's opposite edge.
		const link = new Map<number, Set<number>>()
		for (const face of incident) {
			const others = face.filter((i) => i !== v)
			for (const o of others) if (!link.has(o)) link.set(o, new Set())
			link.get(others[0])?.add(others[1])
			link.get(others[1])?.add(others[0])
		}
		const [first] = [...link.keys()]
		const seen = new Set([first])
		const stack = [first]
		while (stack.length) {
			const cur = stack.pop() as number
			for (const n of link.get(cur) ?? [])
				if (!seen.has(n)) {
					seen.add(n)
					stack.push(n)
				}
		}
		if (seen.size !== link.size)
			throw new Error(
				`mesh-subdivision/decimation: vertex ${v} joins disconnected fans (non-manifold vertex)`
			)
	}
}

function snapshot(mesh: AMesh): { faces: Face[]; positions: Pos[] } {
	const vectors = mesh.vectors
	for (const v of vectors)
		if (!Number.isFinite(v[0]) || !Number.isFinite(v[1]) || !Number.isFinite(v[2]))
			throw new Error('mesh-subdivision/decimation: vertex with a non-finite coordinate')
	const faces = mesh.faces.map((f) => [f[0], f[1], f[2]] as Face)
	return { faces, positions: vectors.map((v) => [v[0], v[1], v[2]] as Pos) }
}

function buildMesh(faces: readonly Face[], positions: readonly Pos[]): MeshBase {
	return MeshBase.preservingTopology(
		faces.map((f) => [f[0], f[1], f[2]] as Face),
		positions.map((p) => new Vector3(p[0], p[1], p[2]))
	)
}

/** One Loop subdivision pass. */
function loopOnce(
	faces: readonly Face[],
	positions: readonly Pos[]
): { faces: Face[]; positions: Pos[] } {
	const edgeFaces = new Map<string, { a: number; b: number; opposites: number[] }>()
	const neighbours = positions.map(() => new Set<number>())
	const boundaryNeighbours = positions.map(() => new Set<number>())
	for (const face of faces) {
		for (let k = 0; k < 3; k++) {
			const a = face[k]
			const b = face[(k + 1) % 3]
			const opposite = face[(k + 2) % 3]
			neighbours[a].add(b)
			neighbours[b].add(a)
			const key = edgeKey(a, b)
			const entry = edgeFaces.get(key) ?? { a: Math.min(a, b), b: Math.max(a, b), opposites: [] }
			entry.opposites.push(opposite)
			edgeFaces.set(key, entry)
		}
	}
	for (const entry of edgeFaces.values()) {
		if (entry.opposites.length !== 1) continue
		boundaryNeighbours[entry.a].add(entry.b)
		boundaryNeighbours[entry.b].add(entry.a)
	}

	const out: Pos[] = positions.map((p, i) => {
		const boundary = boundaryNeighbours[i]
		if (boundary.size === 2) {
			const [n1, n2] = [...boundary].map((n) => positions[n])
			return [
				0.75 * p[0] + 0.125 * (n1[0] + n2[0]),
				0.75 * p[1] + 0.125 * (n1[1] + n2[1]),
				0.75 * p[2] + 0.125 * (n1[2] + n2[2]),
			]
		}
		const ns = [...neighbours[i]]
		if (ns.length === 0) return p
		const n = ns.length
		const beta = (1 / n) * (5 / 8 - (3 / 8 + 0.25 * Math.cos((2 * Math.PI) / n)) ** 2)
		let x = 0
		let y = 0
		let z = 0
		for (const idx of ns) {
			x += positions[idx][0]
			y += positions[idx][1]
			z += positions[idx][2]
		}
		const w = 1 - n * beta
		return [w * p[0] + beta * x, w * p[1] + beta * y, w * p[2] + beta * z]
	})

	const edgePoint = new Map<string, number>()
	for (const [key, entry] of edgeFaces) {
		const pa = positions[entry.a]
		const pb = positions[entry.b]
		let point: Pos
		if (entry.opposites.length === 1) {
			point = [(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2, (pa[2] + pb[2]) / 2]
		} else {
			const [o1, o2] = entry.opposites.map((o) => positions[o])
			point = [
				0.375 * (pa[0] + pb[0]) + 0.125 * (o1[0] + o2[0]),
				0.375 * (pa[1] + pb[1]) + 0.125 * (o1[1] + o2[1]),
				0.375 * (pa[2] + pb[2]) + 0.125 * (o1[2] + o2[2]),
			]
		}
		edgePoint.set(key, out.length)
		out.push(point)
	}
	const ep = (a: number, b: number) => edgePoint.get(edgeKey(a, b)) as number
	const refined: Face[] = []
	for (const [a, b, c] of faces) {
		const ab = ep(a, b)
		const bc = ep(b, c)
		const ca = ep(c, a)
		refined.push([a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca])
	}
	return { faces: refined, positions: out }
}

/**
 * Loop subdivision of a triangle mesh: each iteration quadruples the face
 * count (sizing: `faces × 4^iterations`). Interior edge points use the
 * 3/8–1/8 rule, original interior vertices the Warren β rule; boundary edge
 * points are midpoints and boundary vertices use the 3/4–1/8 boundary rule,
 * so boundary loops stay on the boundary (with twice as many edges per
 * iteration). Closed meshes stay closed. Non-manifold, inconsistently
 * oriented, or otherwise unsupported input throws. `iterations` defaults to
 * 1; 0 returns an unchanged copy. The input is never mutated.
 */
export function subdivideMesh(
	mesh: AMesh,
	options: number | MeshSubdivisionOptions = {}
): MeshBase {
	const iterations = typeof options === 'number' ? options : (options.iterations ?? 1)
	if (!Number.isInteger(iterations) || iterations < 0)
		throw new Error(`subdivide iterations must be a non-negative integer (got ${iterations})`)
	let { faces, positions } = snapshot(mesh)
	validateManifold(faces, positions.length)
	for (let i = 0; i < iterations; i++) {
		const next = loopOnce(faces, positions)
		faces = next.faces
		positions = next.positions
	}
	const result = buildMesh(faces, positions)
	copyMeshSelectionMetadata(mesh, result, { operation: 'subdivide', iterations })
	return result
}

function resolveTarget(options: number | MeshDecimationOptions): number {
	const target = typeof options === 'number' ? options : (options.targetTriangles ?? options.target)
	if (!Number.isInteger(target) || (target as number) < 1)
		throw new Error(`decimate targetTriangles must be a positive integer (got ${target})`)
	return target as number
}

function compact(
	faces: readonly Face[],
	positions: readonly Pos[]
): { faces: Face[]; positions: Pos[] } {
	const used = new Map<number, number>()
	const outP: Pos[] = []
	const remap = faces.map((face) => {
		const mapped = face.map((i) => {
			let n = used.get(i)
			if (n === undefined) {
				n = outP.length
				used.set(i, n)
				outP.push(positions[i])
			}
			return n
		})
		return [mapped[0], mapped[1], mapped[2]] as Face
	})
	return { faces: remap, positions: outP }
}

/** Sorted vertex triple of a face, as a Map key for duplicate detection. */
function faceKeyOf(face: Face): string {
	const [x, y, z] = face
	const a = Math.min(x, y, z)
	const c = Math.max(x, y, z)
	return `${a}-${x + y + z - a - c}-${c}`
}

interface EdgeHeapEntry {
	a: number
	b: number
	d2: number
}

/**
 * Deterministic topology-preserving decimation by greedy edge collapse:
 * the shortest edge (ties broken by endpoint indices) whose collapse passes
 * the link condition — common neighbours exactly the vertices opposite the
 * edge — and yields a manifold mesh with no duplicated face is collapsed to
 * its midpoint, repeatedly, until `targetTriangles` is reached or no such
 * edge remains. Edges incident to a boundary vertex are never collapsed, so
 * boundary loops (their vertex positions and edge count) are preserved
 * exactly. Closed meshes stay closed; genus/fan structure is preserved by
 * the link condition and the duplicate-face check. Use
 * {@link decimateMeshDetailed} for the achieved count and stopping reason;
 * this returns only the mesh. Inputs at or below the target return an
 * unchanged (compacted) copy. Non-manifold/inconsistently oriented input
 * throws. Never mutates input.
 *
 * One manifold pass validates the input. Decimation then keeps face,
 * vertex-face and edge-face adjacency incrementally and holds candidate
 * edges in a lazy min-heap ordered by (squared length, min endpoint, max
 * endpoint): a pop is used only while its edge still exists and its stored
 * squared length matches the current positions, and an accepted collapse
 * re-pushes the edges whose endpoints moved. Each candidate is checked
 * locally — boundary endpoints, the link condition, and duplicated faces —
 * instead of rebuilding and revalidating the whole mesh per attempt, and an
 * edge rejected on its neighbourhood is retried only once a collapse
 * changes that neighbourhood.
 */
export function decimateMeshDetailed(
	mesh: AMesh,
	options: number | MeshDecimationOptions
): MeshDecimationResult {
	const targetTriangles = resolveTarget(options)
	const snapshotData = snapshot(mesh)
	validateManifold(snapshotData.faces, snapshotData.positions.length)
	const start = compact(snapshotData.faces, snapshotData.positions)
	const positions: Pos[] = start.positions.slice()
	const faces: (Face | null)[] = start.faces.slice()
	const sourceTriangles = faces.length
	let aliveFaces = sourceTriangles
	let collapses = 0

	const stride = positions.length
	const edgeId = (a: number, b: number) => (a < b ? a * stride + b : b * stride + a)
	const dist2 = (a: number, b: number): number => {
		const pa = positions[a]
		const pb = positions[b]
		return (pa[0] - pb[0]) ** 2 + (pa[1] - pb[1]) ** 2 + (pa[2] - pb[2]) ** 2
	}

	const faceKeys = new Map<string, number>()
	const vertexFaces: Set<number>[] = positions.map(() => new Set<number>())
	const edgeFaces = new Map<number, number[]>()
	/** Number of boundary (single-face) edges incident to each vertex. */
	const boundaryEdges = new Array<number>(stride).fill(0)

	const addFace = (fid: number, face: Face): void => {
		faces[fid] = face
		faceKeys.set(faceKeyOf(face), fid)
		for (const v of face) vertexFaces[v].add(fid)
		for (let k = 0; k < 3; k++) {
			const a = face[k]
			const b = face[(k + 1) % 3]
			const key = edgeId(a, b)
			const list = edgeFaces.get(key)
			if (list) {
				list.push(fid)
				// Second face: the edge stops being a boundary edge.
				boundaryEdges[a]--
				boundaryEdges[b]--
			} else {
				edgeFaces.set(key, [fid])
				boundaryEdges[a]++
				boundaryEdges[b]++
			}
		}
	}
	const removeFace = (fid: number): void => {
		const face = faces[fid] as Face
		faces[fid] = null
		faceKeys.delete(faceKeyOf(face))
		for (const v of face) vertexFaces[v].delete(fid)
		for (let k = 0; k < 3; k++) {
			const a = face[k]
			const b = face[(k + 1) % 3]
			const key = edgeId(a, b)
			const list = edgeFaces.get(key) as number[]
			if (list.length === 2) {
				// The remaining face makes it a boundary edge.
				boundaryEdges[a]++
				boundaryEdges[b]++
				list.splice(list.indexOf(fid), 1)
			} else {
				edgeFaces.delete(key)
				boundaryEdges[a]--
				boundaryEdges[b]--
			}
		}
	}
	for (let fid = 0; fid < start.faces.length; fid++) addFace(fid, start.faces[fid])
	// Min-heap by (squared length, min endpoint, max endpoint). Entries are
	// lazy: a pop is used only while the edge exists and its stored length is
	// still current, so moved endpoints simply push a fresh entry.
	const heap: EdgeHeapEntry[] = []
	const before = (x: EdgeHeapEntry, y: EdgeHeapEntry): boolean =>
		x.d2 < y.d2 || (x.d2 === y.d2 && (x.a < y.a || (x.a === y.a && x.b < y.b)))
	const heapPush = (a: number, b: number, d2: number): void => {
		const entry: EdgeHeapEntry = { a, b, d2 }
		let i = heap.length
		heap.push(entry)
		while (i > 0) {
			const parent = (i - 1) >> 1
			if (!before(entry, heap[parent])) break
			heap[i] = heap[parent]
			i = parent
		}
		heap[i] = entry
	}
	const heapPop = (): EdgeHeapEntry | undefined => {
		const top = heap[0]
		const last = heap.pop() as EdgeHeapEntry | undefined
		if (last && heap.length > 0) {
			let i = 0
			for (;;) {
				const left = 2 * i + 1
				if (left >= heap.length) break
				const right = left + 1
				const child = right < heap.length && before(heap[right], heap[left]) ? right : left
				if (!before(heap[child], last)) break
				heap[i] = heap[child]
				i = child
			}
			heap[i] = last
		}
		return top
	}
	for (const key of edgeFaces.keys()) {
		const a = Math.floor(key / stride)
		const b = key - a * stride
		heapPush(a, b, dist2(a, b))
	}

	/** Vertices sharing a face with `v`. */
	const neighboursOf = (v: number): Set<number> => {
		const out = new Set<number>()
		for (const fid of vertexFaces[v]) {
			const face = faces[fid] as Face
			for (let k = 0; k < 3; k++) if (face[k] !== v) out.add(face[k])
		}
		return out
	}

	/**
	 * Local collapse check: the common neighbours of `a` and `b` must be
	 * exactly the vertices opposite their shared edge (the link condition),
	 * and no face moved onto `a` may duplicate an existing face or another
	 * moved face. Boundary endpoints and a collapse that would empty the mesh
	 * are rejected before this.
	 */
	const canCollapse = (a: number, b: number): boolean => {
		if (aliveFaces <= 2) return false // a collapse never empties the mesh
		const onEdge = edgeFaces.get(edgeId(a, b)) as number[]
		const opposite = new Set<number>()
		for (const fid of onEdge) {
			const face = faces[fid] as Face
			for (const i of face) if (i !== a && i !== b) opposite.add(i)
		}
		// Exactly one distinct opposite vertex per edge face (two for an
		// interior edge): a duplicated reverse-wound face would shrink the
		// Set below the face count and must not pass.
		if (opposite.size !== onEdge.length) return false
		const nearA = neighboursOf(a)
		const nearB = neighboursOf(b)
		let common = 0
		for (const n of nearA)
			if (nearB.has(n)) {
				if (!opposite.has(n)) return false
				common++
			}
		if (common !== opposite.size) return false
		const created = new Set<string>()
		for (const fid of vertexFaces[b]) {
			const face = faces[fid] as Face
			if (face.includes(a)) continue // faces on the collapsed edge vanish
			const key = faceKeyOf(face.map((i) => (i === b ? a : i)) as unknown as Face)
			if (faceKeys.has(key) || created.has(key)) return false
			created.add(key)
		}
		return true
	}

	// Edges rejected on their current neighbourhood. A collapse retries the
	// ones touching a vertex whose incident faces changed; the rest keep the
	// same rejection. Boundary-blocked edges are never retried: collapses
	// touch no boundary edge and never create one, so boundary vertices and
	// boundary edges are invariant.
	const deferred = new Map<number, { a: number; b: number }>()
	const changed = new Set<number>()
	for (;;) {
		if (aliveFaces <= targetTriangles) break
		const entry = heapPop()
		if (!entry) break
		const { a, b, d2 } = entry
		const key = edgeId(a, b)
		if (!edgeFaces.has(key)) continue // the edge is gone
		if (dist2(a, b) !== d2) continue // stale entry; the fresh one is queued
		if (boundaryEdges[a] > 0 || boundaryEdges[b] > 0) continue
		if (!canCollapse(a, b)) {
			deferred.set(key, { a, b })
			continue
		}

		// Apply: faces on the edge vanish, faces of b move onto a, and a
		// becomes the midpoint. Only faces touching a or b change.
		changed.clear()
		const moved: { fid: number; face: Face }[] = []
		const gone: number[] = []
		for (const fid of new Set([...vertexFaces[a], ...vertexFaces[b]])) {
			const face = faces[fid] as Face
			for (const i of face) changed.add(i)
			if (face.includes(a)) {
				if (face.includes(b)) gone.push(fid)
				continue
			}
			if (face.includes(b))
				moved.push({ fid, face: face.map((i) => (i === b ? a : i)) as unknown as Face })
		}
		for (const { fid } of moved) removeFace(fid)
		for (const fid of gone) {
			removeFace(fid)
			aliveFaces--
		}
		for (const { fid, face } of moved) addFace(fid, face)
		const pa = positions[a]
		const pb = positions[b]
		positions[a] = [(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2, (pa[2] + pb[2]) / 2]
		collapses++

		// Edges incident to `a` changed length (or appeared) with the midpoint.
		const repushed = new Set<number>()
		for (const fid of vertexFaces[a]) {
			const face = faces[fid] as Face
			for (let k = 0; k < 3; k++) {
				const u = face[k]
				const v = face[(k + 1) % 3]
				if (u !== a && v !== a) continue
				const other = u === a ? v : u
				const ekey = edgeId(a, other)
				if (repushed.has(ekey)) continue
				repushed.add(ekey)
				heapPush(Math.min(a, other), Math.max(a, other), dist2(a, other))
			}
		}
		// Retry rejected edges whose neighbourhood this collapse changed.
		for (const [ekey, edge] of deferred) {
			if (!changed.has(edge.a) && !changed.has(edge.b)) continue
			deferred.delete(ekey)
			if (edgeFaces.has(ekey)) heapPush(edge.a, edge.b, dist2(edge.a, edge.b))
		}
	}

	const remaining: Face[] = []
	for (const face of faces) if (face) remaining.push(face)
	const result = compact(remaining, positions)
	const resultMesh = buildMesh(result.faces, result.positions)
	copyMeshSelectionMetadata(mesh, resultMesh, {
		operation: 'decimate',
		targetTriangles,
		achievedTriangles: remaining.length,
	})
	return {
		mesh: resultMesh,
		sourceTriangles,
		targetTriangles,
		achievedTriangles: remaining.length,
		reachedTarget: remaining.length <= targetTriangles,
		stoppedReason: remaining.length <= targetTriangles ? 'target' : 'topology',
		collapses,
	}
}

/** Mesh-only form of {@link decimateMeshDetailed}; see it for sizing/stopping rules. */
export function decimateMesh(mesh: AMesh, options: number | MeshDecimationOptions): MeshBase {
	return decimateMeshDetailed(mesh, options).mesh
}
