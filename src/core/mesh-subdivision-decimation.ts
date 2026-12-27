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
	return buildMesh(faces, positions)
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

function tryCollapse(
	faces: readonly Face[],
	positions: readonly Pos[],
	survivor: number,
	removed: number
): { faces: Face[]; positions: Pos[] } | null {
	const trials: Face[] = []
	for (const face of faces) {
		if (face.includes(survivor) && face.includes(removed)) continue // faces on the edge vanish
		const mapped = face.map((i) => (i === removed ? survivor : i))
		const next = [mapped[0], mapped[1], mapped[2]] as Face
		if (next[0] === next[1] || next[1] === next[2] || next[0] === next[2]) return null
		trials.push(next)
	}
	if (trials.length === 0) return null // a collapse never empties the mesh
	// No duplicated faces and the result stays manifold with single fans.
	const seen = new Set<string>()
	for (const f of trials) {
		const key = [...f].sort((a, b) => a - b).join('-')
		if (seen.has(key)) return null
		seen.add(key)
	}
	try {
		validateManifold(trials, positions.length)
	} catch {
		return null
	}
	const sp = positions[survivor]
	const rp = positions[removed]
	const nextPositions = positions.map((p, i) =>
		i === survivor ? ([(sp[0] + rp[0]) / 2, (sp[1] + rp[1]) / 2, (sp[2] + rp[2]) / 2] as Pos) : p
	)
	return compact(trials, nextPositions)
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
 * the link-condition + manifold revalidation. Use {@link decimateMeshDetailed}
 * for the achieved count and stopping reason; this returns only the mesh.
 * Inputs at or below the target return an unchanged (compacted) copy.
 * Non-manifold/inconsistently oriented input throws. Never mutates input.
 *
 * Known complexity debt: adjacency, edge sorting and (per candidate
 * attempt) a full copy + `validateManifold` pass are rebuilt from scratch
 * after every accepted collapse, so a collapse round costs O(F log F) plus
 * O(F) per rejected candidate and O(F) faces overall can mean O(F^3) work
 * on large meshes. Incremental adjacency with a lazy edge heap and local
 * link-condition checks would fix this; it is deferred until large-mesh
 * decimation is a measured need.
 */
export function decimateMeshDetailed(
	mesh: AMesh,
	options: number | MeshDecimationOptions
): MeshDecimationResult {
	const targetTriangles = resolveTarget(options)
	const snapshotData = snapshot(mesh)
	validateManifold(snapshotData.faces, snapshotData.positions.length)
	let { faces, positions } = compact(snapshotData.faces, snapshotData.positions)
	const sourceTriangles = faces.length
	let collapses = 0

	while (faces.length > targetTriangles) {
		const edgeCount = new Map<string, number>()
		const neighbours = positions.map(() => new Set<number>())
		const boundary = new Set<number>()
		for (const face of faces) {
			for (let k = 0; k < 3; k++) {
				const a = face[k]
				const b = face[(k + 1) % 3]
				edgeCount.set(edgeKey(a, b), (edgeCount.get(edgeKey(a, b)) ?? 0) + 1)
				neighbours[a].add(b)
				neighbours[b].add(a)
			}
		}
		for (const [key, count] of edgeCount)
			if (count === 1) {
				const [a, b] = key.split('-').map(Number)
				boundary.add(a)
				boundary.add(b)
			}

		const candidates: [number, number][] = []
		for (const key of edgeCount.keys())
			candidates.push(key.split('-').map(Number) as [number, number])
		const dist2 = (a: number, b: number) => {
			const pa = positions[a]
			const pb = positions[b]
			return (pa[0] - pb[0]) ** 2 + (pa[1] - pb[1]) ** 2 + (pa[2] - pb[2]) ** 2
		}
		candidates.sort((x, y) => dist2(x[0], x[1]) - dist2(y[0], y[1]) || x[0] - y[0] || x[1] - y[1])

		let applied: ReturnType<typeof tryCollapse> = null
		for (const [a, b] of candidates) {
			if (boundary.has(a) || boundary.has(b)) continue
			const common = [...neighbours[a]].filter((n) => neighbours[b].has(n))
			const opposite = new Set<number>()
			let incidentFaces = 0
			for (const face of faces)
				if (face.includes(a) && face.includes(b)) {
					incidentFaces++
					for (const i of face) if (i !== a && i !== b) opposite.add(i)
				}
			// Exactly one distinct opposite vertex per incident face (two
			// for an interior edge): a duplicated reverse-wound face would
			// collapse the Set below the incident count and must not pass.
			if (opposite.size !== incidentFaces) continue
			if (common.length !== opposite.size || common.some((c) => !opposite.has(c))) continue
			applied = tryCollapse(faces, positions, a, b)
			if (applied) break
		}
		if (!applied) break
		faces = applied.faces
		positions = applied.positions
		collapses++
	}

	return {
		mesh: buildMesh(faces, positions),
		sourceTriangles,
		targetTriangles,
		achievedTriangles: faces.length,
		reachedTarget: faces.length <= targetTriangles,
		stoppedReason: faces.length <= targetTriangles ? 'target' : 'topology',
		collapses,
	}
}

/** Mesh-only form of {@link decimateMeshDetailed}; see it for sizing/stopping rules. */
export function decimateMesh(mesh: AMesh, options: number | MeshDecimationOptions): MeshBase {
	return decimateMeshDetailed(mesh, options).mesh
}
