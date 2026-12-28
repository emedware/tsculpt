import { isDegenerateTriangle } from '@tsculpt/geometry-utils'
import { mergeCoplanarFacesOriginal, mergeCoplanarFacesStitch } from './merge-coplanar'

/**
 * Deterministic post-boolean cleanup (fix-boolean-mesh-quality).
 *
 * BSP boolean results can contain near-duplicate seam vertices (intersection
 * points computed independently on each side of a seam differ by ~1e-6 of the
 * model diagonal), T-junctions (a vertex lying in the interior of a
 * neighbour's edge), coplanar fragmentation and flipped faces. This pass
 * repairs those defects on the raw WASM arrays before they become a mesh:
 *
 * 1. drop invalid / repeated-index / degenerate faces;
 * 2. weld coincident vertices with a scale-aware tolerance (leader
 *    clustering: a vertex joins the nearest earlier cluster leader within
 *    tolerance, so clusters never chain-drift, and the representative keeps
 *    its exact original coordinates — nothing is snapped);
 * 3. eliminate T-junctions / split edges by splitting faces at existing
 *    vertices that lie in the interior of a bad edge;
 * 4. merge coplanar fragments (guarded: the result is kept only when it
 *    does not worsen edge counts and preserves signed volume);
 * 5. repair inconsistent orientation by BFS face flipping (also guarded);
 * 6. report final closure counts so the caller can diagnose leftovers.
 */

export interface BooleanCleanupCounts {
	faceCount: number
	vertexCount: number
	/** Undirected edges used by exactly one face. */
	boundaryEdges: number
	/** Undirected edges used by more than two faces. */
	nonManifoldEdges: number
	/** Edges shared by exactly two faces traversed in the same direction. */
	inconsistentOrientationEdges: number
	degenerateFaces: number
}

export interface BooleanCleanupResult {
	vertices: Float32Array
	faces: Uint32Array
	counts: BooleanCleanupCounts
	droppedFaces: number
	weldedVertices: number
	splitFaces: number
	mergedFaces: number
}

const DEFAULT_WELD_FACTOR = 1e-5

function vertexCoord(vertices: Float32Array, i: number, axis: number): number {
	return vertices[i * 3 + axis]
}

function isDegenerate(vertices: Float32Array, a: number, b: number, c: number): boolean {
	return isDegenerateTriangle(
		vertexCoord(vertices, a, 0),
		vertexCoord(vertices, a, 1),
		vertexCoord(vertices, a, 2),
		vertexCoord(vertices, b, 0),
		vertexCoord(vertices, b, 1),
		vertexCoord(vertices, b, 2),
		vertexCoord(vertices, c, 0),
		vertexCoord(vertices, c, 1),
		vertexCoord(vertices, c, 2)
	)
}

/** Keep only well-formed, non-degenerate faces. */
function filterFaces(
	vertices: Float32Array,
	faces: Uint32Array
): { faces: Uint32Array; dropped: number } {
	const vc = Math.floor(vertices.length / 3)
	const fc = Math.floor(faces.length / 3)
	const kept: number[] = []
	let dropped = 0
	for (let i = 0; i < fc; i++) {
		const a = faces[i * 3]
		const b = faces[i * 3 + 1]
		const c = faces[i * 3 + 2]
		if (
			a >= vc ||
			b >= vc ||
			c >= vc ||
			a === b ||
			b === c ||
			a === c ||
			![a, b, c].every((v) =>
				[0, 1, 2].every((axis) => Number.isFinite(vertexCoord(vertices, v, axis)))
			) ||
			isDegenerate(vertices, a, b, c)
		) {
			dropped++
			continue
		}
		kept.push(a, b, c)
	}
	return { faces: dropped === 0 ? faces : new Uint32Array(kept), dropped }
}

/**
 * Drop near-collinear sliver faces that are incident to a bad edge. Seam
 * chords emitted by BSP splitting can leave paper-thin triangles whose long
 * chord overlaps the welded seam chain; splitting those slivers duplicates
 * seam edges as non-manifold instead of closing the loop.
 */
function dropBadEdgeSliverFaces(
	vertices: Float32Array,
	faces: Uint32Array,
	sin2Tol = 1e-7
): { faces: Uint32Array; dropped: number } {
	const vc = Math.floor(vertices.length / 3)
	const fc = Math.floor(faces.length / 3)
	const edgeCounts = new Map<number, number>()
	for (let i = 0; i < fc; i++) {
		const a = faces[i * 3]
		const b = faces[i * 3 + 1]
		const c = faces[i * 3 + 2]
		for (const [x, y] of [
			[a, b],
			[b, c],
			[c, a],
		] as const) {
			const k = x < y ? x * vc + y : y * vc + x
			edgeCounts.set(k, (edgeCounts.get(k) ?? 0) + 1)
		}
	}
	const kept: number[] = []
	let dropped = 0
	for (let i = 0; i < fc; i++) {
		const a = faces[i * 3]
		const b = faces[i * 3 + 1]
		const c = faces[i * 3 + 2]
		let bad = false
		for (const [x, y] of [
			[a, b],
			[b, c],
			[c, a],
		] as const) {
			const k = x < y ? x * vc + y : y * vc + x
			if ((edgeCounts.get(k) ?? 0) !== 2) {
				bad = true
				break
			}
		}
		if (bad) {
			const ux = vertexCoord(vertices, b, 0) - vertexCoord(vertices, a, 0)
			const uy = vertexCoord(vertices, b, 1) - vertexCoord(vertices, a, 1)
			const uz = vertexCoord(vertices, b, 2) - vertexCoord(vertices, a, 2)
			const vx = vertexCoord(vertices, c, 0) - vertexCoord(vertices, a, 0)
			const vy = vertexCoord(vertices, c, 1) - vertexCoord(vertices, a, 1)
			const vz = vertexCoord(vertices, c, 2) - vertexCoord(vertices, a, 2)
			const nx = uy * vz - uz * vy
			const ny = uz * vx - ux * vz
			const nz = ux * vy - uy * vx
			const cross2 = nx * nx + ny * ny + nz * nz
			const u2 = ux * ux + uy * uy + uz * uz
			const v2 = vx * vx + vy * vy + vz * vz
			if (cross2 <= u2 * v2 * sin2Tol) {
				dropped++
				continue
			}
		}
		kept.push(a, b, c)
	}
	return { faces: dropped === 0 ? faces : new Uint32Array(kept), dropped }
}

/**
 * Split chord edges of simple collinear boundary loops at the loop's own
 * vertices. A closed-solid boolean seam can leave a closed, zero-area boundary
 * loop consisting of one long chord edge opposite a subdivided chain of short
 * edges (all welded, all collinear). Splitting only the face(s) owning those
 * chord edges at the loop vertices pairs the subedges and closes the loop
 * without splitting unrelated sliver faces elsewhere in the mesh.
 */
function splitBoundaryLoopChords(
	vertices: Float32Array,
	faces: Uint32Array,
	diag: number
): { faces: Uint32Array; splits: number } | null {
	const vc = Math.floor(vertices.length / 3)
	const fc = Math.floor(faces.length / 3)
	if (fc === 0 || vc === 0) return null
	const tol = diag > 0 ? diag * 1e-4 : 1e-12
	const edgeCounts = new Map<number, number>()
	const edgeOwner = new Map<number, number>()
	for (let i = 0; i < fc; i++) {
		const a = faces[i * 3]
		const b = faces[i * 3 + 1]
		const c = faces[i * 3 + 2]
		for (const [x, y] of [
			[a, b],
			[b, c],
			[c, a],
		] as const) {
			const k = x < y ? x * vc + y : y * vc + x
			edgeCounts.set(k, (edgeCounts.get(k) ?? 0) + 1)
			edgeOwner.set(k, i)
		}
	}
	const boundaryKeys: number[] = []
	for (const [k, count] of edgeCounts) if (count === 1) boundaryKeys.push(k)
	if (boundaryKeys.length < 2) return null

	const adj = new Map<number, number[]>()
	for (const k of boundaryKeys) {
		const a = Math.floor(k / vc)
		const b = k % vc
		const la = adj.get(a)
		if (la) la.push(b)
		else adj.set(a, [b])
		const lb = adj.get(b)
		if (lb) lb.push(a)
		else adj.set(b, [a])
	}
	const visited = new Set<number>()
	const interiorByEdge = new Map<number, { a: number; b: number; interior: number[] }>()
	for (const start of adj.keys()) {
		if (visited.has(start)) continue
		const stack = [start]
		const comp: number[] = []
		while (stack.length > 0) {
			const v = stack.pop()!
			if (visited.has(v)) continue
			visited.add(v)
			comp.push(v)
			for (const nb of adj.get(v) ?? []) if (!visited.has(nb)) stack.push(nb)
		}
		if (comp.length < 3) continue
		if (comp.some((v) => (adj.get(v)?.length ?? 0) !== 2)) continue
		// Collinearity check: farthest vertex pair defines the loop's line.
		let p0 = comp[0]
		let p1 = comp[0]
		let maxD2 = -1
		for (const x of comp) {
			for (const y of comp) {
				if (x >= y) continue
				const dx = vertexCoord(vertices, x, 0) - vertexCoord(vertices, y, 0)
				const dy = vertexCoord(vertices, x, 1) - vertexCoord(vertices, y, 1)
				const dz = vertexCoord(vertices, x, 2) - vertexCoord(vertices, y, 2)
				const d2 = dx * dx + dy * dy + dz * dz
				if (d2 > maxD2) {
					maxD2 = d2
					p0 = x
					p1 = y
				}
			}
		}
		if (maxD2 === 0) continue
		const ax = vertexCoord(vertices, p0, 0)
		const ay = vertexCoord(vertices, p0, 1)
		const az = vertexCoord(vertices, p0, 2)
		const bx = vertexCoord(vertices, p1, 0)
		const by = vertexCoord(vertices, p1, 1)
		const bz = vertexCoord(vertices, p1, 2)
		const abx = bx - ax
		const aby = by - ay
		const abz = bz - az
		const len2 = abx * abx + aby * aby + abz * abz
		let collinear = true
		for (const x of comp) {
			const px = vertexCoord(vertices, x, 0)
			const py = vertexCoord(vertices, x, 1)
			const pz = vertexCoord(vertices, x, 2)
			const t = ((px - ax) * abx + (py - ay) * aby + (pz - az) * abz) / len2
			const qx = ax + abx * t
			const qy = ay + aby * t
			const qz = az + abz * t
			if (Math.hypot(px - qx, py - qy, pz - qz) > tol) {
				collinear = false
				break
			}
		}
		if (!collinear) continue
		const loopVertices = new Set(comp)
		for (const k of boundaryKeys) {
			const a = Math.floor(k / vc)
			const b = k % vc
			if (!loopVertices.has(a) || !loopVertices.has(b)) continue
			const eax = vertexCoord(vertices, a, 0)
			const eay = vertexCoord(vertices, a, 1)
			const eaz = vertexCoord(vertices, a, 2)
			const ebx = vertexCoord(vertices, b, 0)
			const eby = vertexCoord(vertices, b, 1)
			const ebz = vertexCoord(vertices, b, 2)
			const ex = ebx - eax
			const ey = eby - eay
			const ez = ebz - eaz
			const el2 = ex * ex + ey * ey + ez * ez
			if (el2 === 0) continue
			const elen = Math.sqrt(el2)
			const interior: { v: number; t: number }[] = []
			for (const w of comp) {
				if (w === a || w === b) continue
				const px = vertexCoord(vertices, w, 0)
				const py = vertexCoord(vertices, w, 1)
				const pz = vertexCoord(vertices, w, 2)
				const t = ((px - eax) * ex + (py - eay) * ey + (pz - eaz) * ez) / el2
				if (t <= 1e-9 || t >= 1 - 1e-9) continue
				if (t * elen <= tol || (1 - t) * elen <= tol) continue
				const qx = eax + ex * t
				const qy = eay + ey * t
				const qz = eaz + ez * t
				if (Math.hypot(px - qx, py - qy, pz - qz) > tol) continue
				interior.push({ v: w, t })
			}
			if (interior.length > 0 && interior.length <= 64) {
				interior.sort((p, q) => p.t - q.t)
				const minId = Math.min(a, b)
				const maxId = Math.max(a, b)
				interiorByEdge.set(minId * vc + maxId, {
					a: minId,
					b: maxId,
					interior: interior.map((p) => p.v),
				})
			}
		}
	}
	if (interiorByEdge.size === 0) return null

	const out: number[] = []
	let splits = 0
	for (let i = 0; i < fc; i++) {
		const face = [faces[i * 3], faces[i * 3 + 1], faces[i * 3 + 2]]
		const edgePoints: { from: number; to: number; points: number[] }[] = []
		for (let e = 0; e < 3; e++) {
			const from = face[e]
			const to = face[(e + 1) % 3]
			const k = from < to ? from * vc + to : to * vc + from
			const entry = interiorByEdge.get(k)
			if (!entry) continue
			const ordered = from === entry.a ? entry.interior : [...entry.interior].reverse()
			const points = ordered.filter((w) => w !== from && w !== to && !face.includes(w))
			if (points.length > 0) edgePoints.push({ from, to, points })
		}
		if (edgePoints.length === 0) {
			out.push(...face)
			continue
		}
		splits++
		const triangles: [number, number, number][] = [[face[0], face[1], face[2]]]
		for (const { from, to, points } of edgePoints) {
			for (const w of points) {
				let replaced = false
				for (let ti = 0; ti < triangles.length && !replaced; ti++) {
					const tri = triangles[ti]
					for (let e = 0; e < 3; e++) {
						const x = tri[e]
						const y = tri[(e + 1) % 3]
						const z = tri[(e + 2) % 3]
						if (w === x || w === y || w === z) continue
						// Only split an edge that actually lies on the boundary edge
						// being subdivided: on a collinear sliver face w lies on all
						// three edge lines, and splitting the wrong one duplicates edges.
						const fpx = vertexCoord(vertices, from, 0)
						const fpy = vertexCoord(vertices, from, 1)
						const fpz = vertexCoord(vertices, from, 2)
						const fdx = vertexCoord(vertices, to, 0) - fpx
						const fdy = vertexCoord(vertices, to, 1) - fpy
						const fdz = vertexCoord(vertices, to, 2) - fpz
						const fl2 = fdx * fdx + fdy * fdy + fdz * fdz
						if (fl2 === 0) continue
						let endpointsOnEdge = true
						for (const v of [x, y]) {
							const vx = vertexCoord(vertices, v, 0)
							const vy = vertexCoord(vertices, v, 1)
							const vz = vertexCoord(vertices, v, 2)
							const vt = ((vx - fpx) * fdx + (vy - fpy) * fdy + (vz - fpz) * fdz) / fl2
							if (vt < -1e-9 || vt > 1 + 1e-9) {
								endpointsOnEdge = false
								break
							}
							const qx = fpx + fdx * vt
							const qy = fpy + fdy * vt
							const qz = fpz + fdz * vt
							if (Math.hypot(vx - qx, vy - qy, vz - qz) > tol) {
								endpointsOnEdge = false
								break
							}
						}
						if (!endpointsOnEdge) continue
						const px0 = vertexCoord(vertices, x, 0)
						const py0 = vertexCoord(vertices, x, 1)
						const pz0 = vertexCoord(vertices, x, 2)
						const dx = vertexCoord(vertices, y, 0) - px0
						const dy = vertexCoord(vertices, y, 1) - py0
						const dz = vertexCoord(vertices, y, 2) - pz0
						const l2 = dx * dx + dy * dy + dz * dz
						if (l2 === 0) continue
						const px = vertexCoord(vertices, w, 0)
						const py = vertexCoord(vertices, w, 1)
						const pz = vertexCoord(vertices, w, 2)
						const t = ((px - px0) * dx + (py - py0) * dy + (pz - pz0) * dz) / l2
						if (t <= 1e-9 || t >= 1 - 1e-9) continue
						const qx = px0 + dx * t
						const qy = py0 + dy * t
						const qz = pz0 + dz * t
						if (Math.hypot(px - qx, py - qy, pz - qz) > tol) continue
						triangles.splice(ti, 1, [x, w, z], [w, y, z])
						replaced = true
						break
					}
				}
			}
		}
		for (const tri of triangles) out.push(...tri)
	}
	if (splits === 0) return null
	return { faces: filterFaces(vertices, new Uint32Array(out)).faces, splits }
}

/** Bounding-box diagonal over finite vertices (0 for empty/degenerate input). */
function diagonalOf(vertices: Float32Array): number {
	const vc = Math.floor(vertices.length / 3)
	if (vc === 0) return 0
	const min = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY]
	const max = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY]
	for (let i = 0; i < vc; i++) {
		for (let axis = 0; axis < 3; axis++) {
			const v = vertexCoord(vertices, i, axis)
			if (!Number.isFinite(v)) continue
			if (v < min[axis]) min[axis] = v
			if (v > max[axis]) max[axis] = v
		}
	}
	if (!min.every(Number.isFinite)) return 0
	return Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2])
}

/** Bounds over vertices actually referenced by faces. */
function referencedBounds(
	vertices: Float32Array,
	faces: Uint32Array
): { min: [number, number, number]; max: [number, number, number] } {
	const vc = Math.floor(vertices.length / 3)
	const min: [number, number, number] = [
		Number.POSITIVE_INFINITY,
		Number.POSITIVE_INFINITY,
		Number.POSITIVE_INFINITY,
	]
	const max: [number, number, number] = [
		Number.NEGATIVE_INFINITY,
		Number.NEGATIVE_INFINITY,
		Number.NEGATIVE_INFINITY,
	]
	const seen = new Set<number>()
	for (let i = 0; i < faces.length; i++) {
		const idx = faces[i]
		if (idx >= vc || seen.has(idx)) continue
		seen.add(idx)
		for (let axis = 0; axis < 3; axis++) {
			const v = vertexCoord(vertices, idx, axis)
			if (!Number.isFinite(v)) continue
			if (v < min[axis]) min[axis] = v
			if (v > max[axis]) max[axis] = v
		}
	}
	return { min, max }
}

function surfaceArea(vertices: Float32Array, faces: Uint32Array): number {
	let area = 0
	const fc = Math.floor(faces.length / 3)
	for (let i = 0; i < fc; i++) {
		const a = faces[i * 3]
		const b = faces[i * 3 + 1]
		const c = faces[i * 3 + 2]
		const ux = vertexCoord(vertices, b, 0) - vertexCoord(vertices, a, 0)
		const uy = vertexCoord(vertices, b, 1) - vertexCoord(vertices, a, 1)
		const uz = vertexCoord(vertices, b, 2) - vertexCoord(vertices, a, 2)
		const vx = vertexCoord(vertices, c, 0) - vertexCoord(vertices, a, 0)
		const vy = vertexCoord(vertices, c, 1) - vertexCoord(vertices, a, 1)
		const vz = vertexCoord(vertices, c, 2) - vertexCoord(vertices, a, 2)
		area += 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx)
	}
	return area
}

function signedVolume(vertices: Float32Array, faces: Uint32Array): number {
	let volume6 = 0
	const fc = Math.floor(faces.length / 3)
	for (let i = 0; i < fc; i++) {
		const a = faces[i * 3]
		const b = faces[i * 3 + 1]
		const c = faces[i * 3 + 2]
		volume6 +=
			vertexCoord(vertices, a, 0) *
				(vertexCoord(vertices, b, 1) * vertexCoord(vertices, c, 2) -
					vertexCoord(vertices, b, 2) * vertexCoord(vertices, c, 1)) +
			vertexCoord(vertices, a, 1) *
				(vertexCoord(vertices, b, 2) * vertexCoord(vertices, c, 0) -
					vertexCoord(vertices, b, 0) * vertexCoord(vertices, c, 2)) +
			vertexCoord(vertices, a, 2) *
				(vertexCoord(vertices, b, 0) * vertexCoord(vertices, c, 1) -
					vertexCoord(vertices, b, 1) * vertexCoord(vertices, c, 0))
	}
	return volume6 / 6
}

/** Edge-incidence counts over raw arrays (index space). */
export function analyzeBooleanCounts(
	vertices: Float32Array,
	faces: Uint32Array
): BooleanCleanupCounts {
	const vc = Math.floor(vertices.length / 3)
	const fc = Math.floor(faces.length / 3)
	const undirected = new Map<number, number>()
	const directed = new Map<number, number>()
	let degenerateFaces = 0
	for (let i = 0; i < fc; i++) {
		const a = faces[i * 3]
		const b = faces[i * 3 + 1]
		const c = faces[i * 3 + 2]
		if (
			a >= vc ||
			b >= vc ||
			c >= vc ||
			a === b ||
			b === c ||
			a === c ||
			isDegenerate(vertices, a, b, c)
		) {
			degenerateFaces++
			continue
		}
		for (let e = 0; e < 3; e++) {
			const from = [a, b, c][e]
			const to = [a, b, c][(e + 1) % 3]
			const ukey = from < to ? from * vc + to : to * vc + from
			undirected.set(ukey, (undirected.get(ukey) ?? 0) + 1)
			const dkey = from * vc + to
			directed.set(dkey, (directed.get(dkey) ?? 0) + 1)
		}
	}
	let boundaryEdges = 0
	let nonManifoldEdges = 0
	for (const count of undirected.values()) {
		if (count === 1) boundaryEdges++
		else if (count > 2) nonManifoldEdges++
	}
	let inconsistentOrientationEdges = 0
	for (const [dkey, count] of directed) {
		if (count < 2) continue
		const from = Math.floor(dkey / vc)
		const to = dkey % vc
		const opposite = directed.get(to * vc + from) ?? 0
		if (count + opposite === 2 && opposite < count) inconsistentOrientationEdges++
	}
	return {
		faceCount: fc - degenerateFaces,
		vertexCount: vc,
		boundaryEdges,
		nonManifoldEdges,
		inconsistentOrientationEdges,
		degenerateFaces,
	}
}

function badTotal(counts: BooleanCleanupCounts): number {
	return counts.boundaryEdges + counts.nonManifoldEdges + counts.inconsistentOrientationEdges
}

/**
 * Per-category non-worsening: every defect category must be no worse than
 * the reference. Prevents "improvements" that merely swap one defect kind
 * for another (e.g. boundary edges converted to non-manifold edges by a
 * weld, which a total-only comparison would accept).
 */
function notWorsePerCategory(
	candidate: BooleanCleanupCounts,
	reference: BooleanCleanupCounts
): boolean {
	return (
		candidate.boundaryEdges <= reference.boundaryEdges &&
		candidate.nonManifoldEdges <= reference.nonManifoldEdges &&
		candidate.inconsistentOrientationEdges <= reference.inconsistentOrientationEdges
	)
}

/**
 * Weld near-coincident vertices by leader clustering with a uniform grid.
 * Each vertex joins the nearest earlier leader within `tol` (ties: lowest
 * leader index); otherwise it becomes a new leader. Leaders keep their exact
 * coordinates. Returns compacted vertices (leaders in creation order), the
 * remapped faces, and how many vertices were welded away.
 */
function weldVertices(
	vertices: Float32Array,
	faces: Uint32Array,
	tol: number
): { vertices: Float32Array; faces: Uint32Array; welded: number } {
	const vc = Math.floor(vertices.length / 3)
	if (vc === 0 || tol <= 0) return { vertices, faces, welded: 0 }
	const cell = tol
	const grid = new Map<string, number[]>()
	const leaders: number[] = [] // original index per compact leader, in order
	const remap = new Int32Array(vc)
	const keyOf = (x: number, y: number, z: number): string =>
		`${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`
	let welded = 0
	for (let i = 0; i < vc; i++) {
		const x = vertexCoord(vertices, i, 0)
		const y = vertexCoord(vertices, i, 1)
		const z = vertexCoord(vertices, i, 2)
		if (![x, y, z].every(Number.isFinite)) {
			// Non-finite vertices cannot be leaders; keep them (faces using
			// them are filtered elsewhere) as their own cluster.
			remap[i] = leaders.length
			leaders.push(i)
			continue
		}
		const cx = Math.floor(x / cell)
		const cy = Math.floor(y / cell)
		const cz = Math.floor(z / cell)
		let best = -1
		let bestDist2 = tol * tol
		for (let dx = -1; dx <= 1; dx++)
			for (let dy = -1; dy <= 1; dy++)
				for (let dz = -1; dz <= 1; dz++) {
					const bucket = grid.get(`${cx + dx},${cy + dy},${cz + dz}`)
					if (!bucket) continue
					for (const compact of bucket) {
						const orig = leaders[compact]
						const lx = vertexCoord(vertices, orig, 0)
						const ly = vertexCoord(vertices, orig, 1)
						const lz = vertexCoord(vertices, orig, 2)
						const d2 = (x - lx) ** 2 + (y - ly) ** 2 + (z - lz) ** 2
						if (d2 <= tol * tol && (best < 0 || d2 < bestDist2)) {
							best = compact
							bestDist2 = d2
						}
					}
				}
		if (best >= 0) {
			remap[i] = best
			welded++
		} else {
			const compact = leaders.length
			leaders.push(i)
			remap[i] = compact
			const key = keyOf(x, y, z)
			const bucket = grid.get(key)
			if (bucket) bucket.push(compact)
			else grid.set(key, [compact])
		}
	}
	if (welded === 0) return { vertices, faces, welded: 0 }
	const outVertices = new Float32Array(leaders.length * 3)
	leaders.forEach((orig, compact) => {
		outVertices[compact * 3] = vertexCoord(vertices, orig, 0)
		outVertices[compact * 3 + 1] = vertexCoord(vertices, orig, 1)
		outVertices[compact * 3 + 2] = vertexCoord(vertices, orig, 2)
	})
	const fc = Math.floor(faces.length / 3)
	const outFaces = new Uint32Array(faces.length)
	for (let i = 0; i < faces.length; i++) outFaces[i] = remap[faces[i]]
	void fc
	return { vertices: outVertices, faces: outFaces, welded }
}

/**
 * Split faces at true T-junction vertices lying in the interior of a bad
 * (non-manifold-count) edge. A vertex qualifies only when it lies on an
 * a->b path, in the mesh edge graph, through vertices near the segment
 * (the two-subedge case (a,w),(w,b) is the shortest such path; seam chains
 * link through consecutive near vertices) — merely lying near a long edge
 * is not enough, and treating every near-collinear vertex as a T-junction
 * cascades: each split creates new edges that more vertices lie near,
 * exploding the face count on ordinary solids. Each vertex may be used as
 * a split point at most once across the whole call, and a pass may at most
 * double the face count.
 */
function splitTJunctions(
	vertices: Float32Array,
	faces: Uint32Array,
	tol: number,
	diag: number
): { faces: Uint32Array; splits: number } {
	const vc = Math.floor(vertices.length / 3)
	const initialFaceCount = Math.floor(faces.length / 3)
	const usedVertices = new Set<number>()
	let current = faces
	let totalSplits = 0
	for (let pass = 0; pass < 4; pass++) {
		const fc = Math.floor(current.length / 3)
		// Undirected edge counts; only bad edges need interior vertices.
		const counts = new Map<number, number>()
		for (let i = 0; i < fc; i++) {
			for (let e = 0; e < 3; e++) {
				const from = current[i * 3 + e]
				const to = current[i * 3 + ((e + 1) % 3)]
				const ukey = from < to ? from * vc + to : to * vc + from
				counts.set(ukey, (counts.get(ukey) ?? 0) + 1)
			}
		}
		const badEdges = new Map<number, [number, number]>()
		for (const [key, count] of counts) {
			if (count === 2) continue
			const a = Math.floor(key / vc)
			const b = key % vc
			badEdges.set(key, [a, b])
		}
		if (badEdges.size === 0) break
		// Vertex adjacency (undirected) for true-T chain validation.
		const adjacency = new Map<number, number[]>()
		for (const key of counts.keys()) {
			const x = Math.floor(key / vc)
			const y = key % vc
			const lx = adjacency.get(x)
			if (lx) lx.push(y)
			else adjacency.set(x, [y])
			const ly = adjacency.get(y)
			if (ly) ly.push(x)
			else adjacency.set(y, [x])
		}

		// Uniform grid over vertices for interior-point queries.
		const cellSize = Math.max(tol * 4, diag > 0 ? diag / 512 : tol * 4)
		const grid = new Map<string, number[]>()
		const cellKey = (x: number, y: number, z: number): string =>
			`${Math.floor(x / cellSize)},${Math.floor(y / cellSize)},${Math.floor(z / cellSize)}`
		for (let i = 0; i < vc; i++) {
			const x = vertexCoord(vertices, i, 0)
			const y = vertexCoord(vertices, i, 1)
			const z = vertexCoord(vertices, i, 2)
			if (![x, y, z].every(Number.isFinite)) continue
			const key = cellKey(x, y, z)
			const bucket = grid.get(key)
			if (bucket) bucket.push(i)
			else grid.set(key, [i])
		}

		// For each bad edge, the sorted interior vertices on it.
		const interiorByEdge = new Map<number, { vertex: number; t: number }[]>()
		for (const [key, [a, b]] of badEdges) {
			const ax = vertexCoord(vertices, a, 0)
			const ay = vertexCoord(vertices, a, 1)
			const az = vertexCoord(vertices, a, 2)
			const bx = vertexCoord(vertices, b, 0)
			const by = vertexCoord(vertices, b, 1)
			const bz = vertexCoord(vertices, b, 2)
			const abx = bx - ax
			const aby = by - ay
			const abz = bz - az
			const len2 = abx * abx + aby * aby + abz * abz
			if (len2 === 0) continue
			const len = Math.sqrt(len2)
			const samples = Math.max(1, Math.ceil(len / cellSize))
			const candidates = new Set<number>()
			for (let s = 0; s <= samples; s++) {
				const t = s / samples
				const px = ax + abx * t
				const py = ay + aby * t
				const pz = az + abz * t
				const cx = Math.floor(px / cellSize)
				const cy = Math.floor(py / cellSize)
				const cz = Math.floor(pz / cellSize)
				for (let dx = -1; dx <= 1; dx++)
					for (let dy = -1; dy <= 1; dy++)
						for (let dz = -1; dz <= 1; dz++) {
							const bucket = grid.get(`${cx + dx},${cy + dy},${cz + dz}`)
							if (bucket) for (const v of bucket) candidates.add(v)
						}
			}
			// Near-segment vertices, then true-T qualification: a vertex
			// qualifies only if it lies on an a->b path in the edge graph
			// restricted to near-segment vertices (the simple case is the
			// two subedges (a,v),(v,b) existing directly; seam chains where
			// consecutive near vertices link a to b also qualify). Vertices
			// merely near the segment — crossing facets, dense collinear
			// runs not chained to both endpoints — are ignored. Each vertex
			// may split at most once across the whole call.
			const near = new Map<number, number>() // vertex -> t along a->b
			for (const v of candidates) {
				if (v === a || v === b) continue
				if (usedVertices.has(v)) continue
				const px = vertexCoord(vertices, v, 0)
				const py = vertexCoord(vertices, v, 1)
				const pz = vertexCoord(vertices, v, 2)
				const t = ((px - ax) * abx + (py - ay) * aby + (pz - az) * abz) / len2
				if (t <= 1e-9 || t >= 1 - 1e-9) continue
				// Require the point to be meaningfully interior.
				if (t * len <= tol || (1 - t) * len <= tol) continue
				const qx = ax + abx * t
				const qy = ay + aby * t
				const qz = az + abz * t
				const d = Math.hypot(px - qx, py - qy, pz - qz)
				if (d <= tol) near.set(v, t)
			}
			const interior: { vertex: number; t: number }[] = []
			if (near.size > 0) {
				const nearSet = new Set<number>([a, b, ...near.keys()])
				const reach = (start: number): Set<number> => {
					const seen = new Set<number>([start])
					const stack = [start]
					while (stack.length > 0) {
						const cur = stack.pop()!
						for (const nb of adjacency.get(cur) ?? []) {
							if (nearSet.has(nb) && !seen.has(nb)) {
								seen.add(nb)
								stack.push(nb)
							}
						}
					}
					return seen
				}
				const fromA = reach(a)
				if (fromA.has(b)) {
					const fromB = reach(b)
					for (const [v, t] of near) {
						if (fromA.has(v) && fromB.has(v)) interior.push({ vertex: v, t })
					}
				}
			}
			// Cap pathological edges: a genuine T-junction has few interior
			// vertices; hundreds along one edge means the tolerance is
			// catching a dense collinear run, and fanning it would explode.
			if (interior.length > 0 && interior.length <= 32) {
				interior.sort((p, q) => p.t - q.t)
				interiorByEdge.set(key, interior)
			}
		}
		if (interiorByEdge.size === 0) break

		const out: number[] = []
		let splitsThisPass = 0
		const passStartFaces = current
		const outLimit = initialFaceCount * 2 * 3
		for (let i = 0; i < fc; i++) {
			const face = [current[i * 3], current[i * 3 + 1], current[i * 3 + 2]]
			// Interior points per directed edge of this face, in traversal order.
			const edgePoints: { from: number; to: number; points: number[] }[] = []
			for (let e = 0; e < 3; e++) {
				const from = face[e]
				const to = face[(e + 1) % 3]
				const ukey = from < to ? from * vc + to : to * vc + from
				const interior = interiorByEdge.get(ukey)
				if (!interior) continue
				const ordered = from < to ? interior : [...interior].reverse()
				const points = ordered
					.map(({ vertex }) => vertex)
					.filter((vertex) => vertex !== from && vertex !== to && !face.includes(vertex))
				if (points.length > 0) edgePoints.push({ from, to, points })
			}
			if (edgePoints.length === 0) {
				out.push(...face)
				continue
			}
			// Sequential splitting: insert one existing vertex at a time into
			// the sub-triangle whose edge contains it. (Fan triangulation from
			// a corner collinear with the inserted point would create a
			// degenerate ear that filtering then drops, undoing the split.)
			splitsThisPass++
			const triangles: [number, number, number][] = [[face[0], face[1], face[2]]]
			for (const { points } of edgePoints) {
				for (const w of points) {
					let replaced = false
					for (let ti = 0; ti < triangles.length && !replaced; ti++) {
						const tri = triangles[ti]
						for (let e = 0; e < 3; e++) {
							const x = tri[e]
							const y = tri[(e + 1) % 3]
							const z = tri[(e + 2) % 3]
							if (w === x || w === y || w === z) continue
							// w must lie in the interior of segment x->y, and that
							// segment must lie on this face edge's line (so we split
							// the sub-triangle actually carrying the edge).
							const ax = vertexCoord(vertices, x, 0)
							const ay = vertexCoord(vertices, x, 1)
							const az = vertexCoord(vertices, x, 2)
							const abx = vertexCoord(vertices, y, 0) - ax
							const aby = vertexCoord(vertices, y, 1) - ay
							const abz = vertexCoord(vertices, y, 2) - az
							const len2 = abx * abx + aby * aby + abz * abz
							if (len2 === 0) continue
							const px = vertexCoord(vertices, w, 0)
							const py = vertexCoord(vertices, w, 1)
							const pz = vertexCoord(vertices, w, 2)
							const tt = ((px - ax) * abx + (py - ay) * aby + (pz - az) * abz) / len2
							if (tt <= 1e-9 || tt >= 1 - 1e-9) continue
							const qx = ax + abx * tt
							const qy = ay + aby * tt
							const qz = az + abz * tt
							if (Math.hypot(px - qx, py - qy, pz - qz) > tol) continue
							triangles.splice(ti, 1, [x, w, z], [w, y, z])
							replaced = true
							usedVertices.add(w)
							break
						}
					}
				}
			}
			for (const tri of triangles) out.push(...tri)
			if (out.length > outLimit) {
				// Safety valve: this pass is exploding; keep the pre-pass mesh.
				return { faces: passStartFaces, splits: totalSplits }
			}
		}
		if (splitsThisPass === 0) break
		totalSplits += splitsThisPass
		const filtered = filterFaces(vertices, new Uint32Array(out))
		current = filtered.faces
	}
	return { faces: current, splits: totalSplits }
}

/**
 * Targeted seam welding: cluster only vertices incident to bad edges
 * (boundary or non-manifold) with their nearest bad-edge neighbours within
 * `seamTol`. Legitimate tiny fragment edges elsewhere are untouched.
 * Returns null when there are no bad edges or no unions to make.
 */
function weldBadEdgeVertices(
	vertices: Float32Array,
	faces: Uint32Array,
	seamTol: number
): { vertices: Float32Array; faces: Uint32Array; merged: number } | null {
	const vc = Math.floor(vertices.length / 3)
	const fc = Math.floor(faces.length / 3)
	if (vc === 0 || seamTol <= 0) return null
	const counts = new Map<number, number>()
	const edgeEnds = new Map<number, [number, number]>()
	for (let i = 0; i < fc; i++) {
		for (let e = 0; e < 3; e++) {
			const from = faces[i * 3 + e]
			const to = faces[i * 3 + ((e + 1) % 3)]
			const ukey = from < to ? from * vc + to : to * vc + from
			counts.set(ukey, (counts.get(ukey) ?? 0) + 1)
			if (!edgeEnds.has(ukey)) edgeEnds.set(ukey, [Math.min(from, to), Math.max(from, to)])
		}
	}
	const badVerts = new Set<number>()
	for (const [key, count] of counts) {
		if (count === 2) continue
		const [a, b] = edgeEnds.get(key)!
		badVerts.add(a)
		badVerts.add(b)
	}
	if (badVerts.size === 0) return null

	const cell = seamTol
	const grid = new Map<string, number[]>()
	const keyOf = (x: number, y: number, z: number): string =>
		`${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`
	for (const v of badVerts) {
		const x = vertexCoord(vertices, v, 0)
		const y = vertexCoord(vertices, v, 1)
		const z = vertexCoord(vertices, v, 2)
		if (![x, y, z].every(Number.isFinite)) continue
		const key = keyOf(x, y, z)
		const bucket = grid.get(key)
		if (bucket) bucket.push(v)
		else grid.set(key, [v])
	}
	const parent = new Map<number, number>()
	for (const v of badVerts) parent.set(v, v)
	const find = (x: number): number => {
		let root = x
		while (parent.get(root) !== root) root = parent.get(root)!
		let cur = x
		while (parent.get(cur) !== root) {
			const next = parent.get(cur)!
			parent.set(cur, root)
			cur = next
		}
		return root
	}
	let unions = 0
	for (const v of badVerts) {
		const x = vertexCoord(vertices, v, 0)
		const y = vertexCoord(vertices, v, 1)
		const z = vertexCoord(vertices, v, 2)
		if (![x, y, z].every(Number.isFinite)) continue
		const cx = Math.floor(x / cell)
		const cy = Math.floor(y / cell)
		const cz = Math.floor(z / cell)
		let best = -1
		let bestDist2 = seamTol * seamTol
		for (let dx = -1; dx <= 1; dx++)
			for (let dy = -1; dy <= 1; dy++)
				for (let dz = -1; dz <= 1; dz++) {
					const bucket = grid.get(`${cx + dx},${cy + dy},${cz + dz}`)
					if (!bucket) continue
					for (const u of bucket) {
						if (u === v) continue
						const d2 =
							(x - vertexCoord(vertices, u, 0)) ** 2 +
							(y - vertexCoord(vertices, u, 1)) ** 2 +
							(z - vertexCoord(vertices, u, 2)) ** 2
						if (d2 <= seamTol * seamTol && (best < 0 || d2 < bestDist2)) {
							best = u
							bestDist2 = d2
						}
					}
				}
		if (best >= 0) {
			const ra = find(v)
			const rb = find(best)
			if (ra !== rb) {
				parent.set(ra, rb)
				unions++
			}
		}
	}
	if (unions === 0) return null

	// Representative of each cluster is its lowest original index.
	const repOf = new Map<number, number>()
	for (const v of badVerts) {
		const root = find(v)
		const current = repOf.get(root)
		if (current === undefined || v < current) repOf.set(root, v)
	}
	const remap = new Int32Array(vc)
	for (let i = 0; i < vc; i++) remap[i] = i
	for (const v of badVerts) remap[v] = repOf.get(find(v))!

	const compactIndex = new Int32Array(vc).fill(-1)
	const outVerticesList: number[] = []
	for (let i = 0; i < vc; i++) {
		if (remap[i] !== i) continue
		compactIndex[i] = outVerticesList.length / 3
		outVerticesList.push(
			vertexCoord(vertices, i, 0),
			vertexCoord(vertices, i, 1),
			vertexCoord(vertices, i, 2)
		)
	}
	const outFaces = new Uint32Array(faces.length)
	for (let i = 0; i < faces.length; i++) outFaces[i] = compactIndex[remap[faces[i]]]
	return {
		vertices: new Float32Array(outVerticesList),
		faces: outFaces,
		merged: vc - outVerticesList.length / 3,
	}
}

/**
 * Greedy duplicate-face removal. BSP output can contain the same triangle
 * twice (often as an opposite-winding sliver pair along a seam), which
 * shows up as count-3/count-4 non-manifold edges that welding cannot fix
 * (the vertices are already shared). For each duplicate group incident to a
 * non-manifold edge, try removing all copies or all-but-first, accepting a
 * removal only when no defect category worsens and the total strictly
 * improves. Returns the improved faces, or null when no removal helps.
 */
function removeDuplicateFaces(
	vertices: Float32Array,
	faces: Uint32Array
): { faces: Uint32Array; removed: number } | null {
	const vc = Math.floor(vertices.length / 3)
	let current = faces
	let totalRemoved = 0
	for (let iteration = 0; iteration < 32; iteration++) {
		const fc = Math.floor(current.length / 3)
		// Undirected edge counts: duplicate groups count only when incident
		// to a non-manifold edge (the rest cannot be seam defects).
		const edgeCounts = new Map<number, number>()
		for (let i = 0; i < fc; i++) {
			for (let e = 0; e < 3; e++) {
				const from = current[i * 3 + e]
				const to = current[i * 3 + ((e + 1) % 3)]
				const ukey = from < to ? from * vc + to : to * vc + from
				edgeCounts.set(ukey, (edgeCounts.get(ukey) ?? 0) + 1)
			}
		}
		const groups = new Map<string, number[]>()
		for (let i = 0; i < fc; i++) {
			const tri = [current[i * 3], current[i * 3 + 1], current[i * 3 + 2]].sort((x, y) => x - y)
			const key = `${tri[0]},${tri[1]},${tri[2]}`
			const list = groups.get(key)
			if (list) list.push(i)
			else groups.set(key, [i])
		}
		const candidateGroups: number[][] = []
		for (const list of groups.values()) {
			if (list.length < 2) continue
			const [a, b, c] = [current[list[0] * 3], current[list[0] * 3 + 1], current[list[0] * 3 + 2]]
			const incidentToNonManifold = [a, b, c].some((_, e, arr) => {
				const from = arr[e]
				const to = arr[(e + 1) % 3]
				const ukey = from < to ? from * vc + to : to * vc + from
				return (edgeCounts.get(ukey) ?? 0) > 2
			})
			if (incidentToNonManifold) candidateGroups.push(list)
			if (candidateGroups.length >= 64) break
		}
		if (candidateGroups.length === 0) break

		const currentCounts = analyzeBooleanCounts(vertices, current)
		let bestTrial: Uint32Array | null = null
		let bestGain = 0
		let bestRemoved = 0
		for (const list of candidateGroups) {
			const variants: number[][] = [
				[...list], // remove all copies
				list.slice(1), // keep first copy only
			]
			for (const removeIdx of variants) {
				if (removeIdx.length === 0) continue
				const drop = new Set(removeIdx)
				const kept: number[] = []
				for (let i = 0; i < fc; i++) {
					if (drop.has(i)) continue
					kept.push(current[i * 3], current[i * 3 + 1], current[i * 3 + 2])
				}
				const trial = new Uint32Array(kept)
				const trialCounts = analyzeBooleanCounts(vertices, trial)
				if (!notWorsePerCategory(trialCounts, currentCounts)) continue
				// Never delete the surface to fix counts: legitimate seam
				// duplicates are a tiny fraction of faces.
				if (trialCounts.faceCount < currentCounts.faceCount * 0.9) continue
				const gain = badTotal(currentCounts) - badTotal(trialCounts)
				if (gain > bestGain) {
					bestGain = gain
					bestTrial = trial
					bestRemoved = removeIdx.length
				}
			}
		}
		if (!bestTrial) break
		current = bestTrial
		totalRemoved += bestRemoved
	}
	return totalRemoved > 0 ? { faces: current, removed: totalRemoved } : null
}

/**
 * Greedy removal of faces incident to bad edges. Overlapping coplanar
 * fragments from BSP seam splitting can leave a face whose removal strictly
 * improves every defect category (its edges are already covered by the
 * surrounding triangulation); no other stage removes such a face. Each
 * candidate removal is accepted only on per-category non-worsening plus a
 * strict total improvement, best gain first.
 */
function removeIncidentFaces(
	vertices: Float32Array,
	faces: Uint32Array
): { faces: Uint32Array; removed: number } | null {
	const vc = Math.floor(vertices.length / 3)
	let current = faces
	let totalRemoved = 0
	for (let iteration = 0; iteration < 16; iteration++) {
		const fc = Math.floor(current.length / 3)
		const edgeCounts = new Map<number, number>()
		for (let i = 0; i < fc; i++) {
			for (let e = 0; e < 3; e++) {
				const from = current[i * 3 + e]
				const to = current[i * 3 + ((e + 1) % 3)]
				const ukey = from < to ? from * vc + to : to * vc + from
				edgeCounts.set(ukey, (edgeCounts.get(ukey) ?? 0) + 1)
			}
		}
		// Candidates: only faces incident to a NON-MANIFOLD edge (count > 2).
		// Boundary-only faces are never removal candidates — deleting them
		// would "fix" counts by deleting open surfaces.
		const candidates = new Set<number>()
		for (let i = 0; i < fc; i++) {
			for (let e = 0; e < 3; e++) {
				const from = current[i * 3 + e]
				const to = current[i * 3 + ((e + 1) % 3)]
				const ukey = from < to ? from * vc + to : to * vc + from
				if ((edgeCounts.get(ukey) ?? 0) > 2) {
					candidates.add(i)
					break
				}
			}
			if (candidates.size >= 128) break
		}
		if (candidates.size === 0) break
		const currentCounts = analyzeBooleanCounts(vertices, current)
		if (badTotal(currentCounts) === 0) break
		let bestTrial: Uint32Array | null = null
		let bestGain = 0
		const currentVolume = signedVolume(vertices, current)
		const volTol = Math.max(Math.abs(currentVolume) * 1e-4, 1e-12)
		for (const dropIdx of candidates) {
			const kept: number[] = []
			for (let i = 0; i < fc; i++) {
				if (i === dropIdx) continue
				kept.push(current[i * 3], current[i * 3 + 1], current[i * 3 + 2])
			}
			const trial = new Uint32Array(kept)
			const trialCounts = analyzeBooleanCounts(vertices, trial)
			if (!notWorsePerCategory(trialCounts, currentCounts)) continue
			if (Math.abs(signedVolume(vertices, trial) - currentVolume) > volTol) continue
			const gain = badTotal(currentCounts) - badTotal(trialCounts)
			if (gain > bestGain) {
				bestGain = gain
				bestTrial = trial
			}
		}
		if (!bestTrial) break
		current = bestTrial
		totalRemoved++
	}
	return totalRemoved > 0 ? { faces: current, removed: totalRemoved } : null
}

/**
 * Collapse the closest edge of every "sliver" face — a triangle whose
 * doubled area is negligible relative to its edge lengths
 * (sin²θ ≤ 1e-12). Such faces pass the scale-independent degenerate test
 * (which only rejects sin²θ ≤ ~1e-24) but cannot survive float32 export:
 * their vertices round to collinear float32 coordinates and the STL checker
 * reports a degenerate triangle. Collapsing the short edge (like the
 * targeted seam weld, but driven by sliver faces rather than bad edges)
 * removes the sliver while keeping the surface closed. Returns null when
 * no slivers exist.
 */
function collapseSliverFaces(
	vertices: Float32Array,
	faces: Uint32Array
): { vertices: Float32Array; faces: Uint32Array } | null {
	const vc = Math.floor(vertices.length / 3)
	const fc = Math.floor(faces.length / 3)
	const parent = new Int32Array(vc)
	for (let i = 0; i < vc; i++) parent[i] = i
	const find = (x: number): number => {
		let root = x
		while (parent[root] !== root) root = parent[root]
		let cur = x
		while (parent[cur] !== root) {
			const next = parent[cur]
			parent[cur] = root
			cur = next
		}
		return root
	}
	let found = false
	for (let i = 0; i < fc; i++) {
		const a = faces[i * 3]
		const b = faces[i * 3 + 1]
		const c = faces[i * 3 + 2]
		if (a >= vc || b >= vc || c >= vc) continue
		const ux = vertexCoord(vertices, b, 0) - vertexCoord(vertices, a, 0)
		const uy = vertexCoord(vertices, b, 1) - vertexCoord(vertices, a, 1)
		const uz = vertexCoord(vertices, b, 2) - vertexCoord(vertices, a, 2)
		const vx = vertexCoord(vertices, c, 0) - vertexCoord(vertices, a, 0)
		const vy = vertexCoord(vertices, c, 1) - vertexCoord(vertices, a, 1)
		const vz = vertexCoord(vertices, c, 2) - vertexCoord(vertices, a, 2)
		const nx = uy * vz - uz * vy
		const ny = uz * vx - ux * vz
		const nz = ux * vy - uy * vx
		const cross2 = nx * nx + ny * ny + nz * nz
		const u2 = ux * ux + uy * uy + uz * uz
		const v2 = vx * vx + vy * vy + vz * vz
		if (!(cross2 <= u2 * v2 * 1e-12)) continue
		found = true
		// Union the closest pair of the sliver's vertices.
		const pairs: [number, number, number][] = [
			[a, b, u2],
			[
				b,
				c,
				(vertexCoord(vertices, c, 0) - vertexCoord(vertices, b, 0)) ** 2 +
					(vertexCoord(vertices, c, 1) - vertexCoord(vertices, b, 1)) ** 2 +
					(vertexCoord(vertices, c, 2) - vertexCoord(vertices, b, 2)) ** 2,
			],
			[c, a, v2],
		]
		pairs.sort((p, q) => p[2] - q[2])
		const [x, y] = pairs[0]
		const rx = find(x)
		const ry = find(y)
		if (rx !== ry) parent[Math.max(rx, ry)] = Math.min(rx, ry)
	}
	if (!found) return null
	const remap = new Int32Array(vc)
	for (let i = 0; i < vc; i++) remap[i] = find(i)
	const compactIndex = new Int32Array(vc).fill(-1)
	const outVerticesList: number[] = []
	for (let i = 0; i < vc; i++) {
		if (remap[i] !== i) continue
		compactIndex[i] = outVerticesList.length / 3
		outVerticesList.push(
			vertexCoord(vertices, i, 0),
			vertexCoord(vertices, i, 1),
			vertexCoord(vertices, i, 2)
		)
	}
	const outFaces = new Uint32Array(faces.length)
	for (let i = 0; i < faces.length; i++) outFaces[i] = compactIndex[remap[faces[i]]]
	return { vertices: new Float32Array(outVerticesList), faces: outFaces }
}

/** BFS orientation repair for faces sharing edges with exactly two faces. */
function repairOrientation(vertices: Float32Array, faces: Uint32Array): Uint32Array | null {
	const vc = Math.floor(vertices.length / 3)
	const fc = Math.floor(faces.length / 3)
	// Edge -> faces traversing it, with direction.
	const edgeFaces = new Map<number, { face: number; from: number; to: number }[]>()
	for (let i = 0; i < fc; i++) {
		for (let e = 0; e < 3; e++) {
			const from = faces[i * 3 + e]
			const to = faces[i * 3 + ((e + 1) % 3)]
			const ukey = from < to ? from * vc + to : to * vc + from
			const list = edgeFaces.get(ukey)
			if (list) list.push({ face: i, from, to })
			else edgeFaces.set(ukey, [{ face: i, from, to }])
		}
	}
	const adjacency: { neighbor: number; sameDirection: boolean }[][] = Array.from(
		{ length: fc },
		() => []
	)
	for (const list of edgeFaces.values()) {
		if (list.length !== 2) continue
		const [x, y] = list
		const same = x.from === y.from && x.to === y.to
		adjacency[x.face].push({ neighbor: y.face, sameDirection: same })
		adjacency[y.face].push({ neighbor: x.face, sameDirection: same })
	}
	const flip = new Int8Array(fc).fill(-1)
	const queue: number[] = []
	let queueHead = 0
	for (let start = 0; start < fc; start++) {
		if (flip[start] !== -1) continue
		const componentStart = queue.length
		let flipped = 0
		flip[start] = 0
		queue.push(start)
		while (queueHead < queue.length) {
			const f = queue[queueHead++]
			flipped += flip[f]
			for (const { neighbor, sameDirection } of adjacency[f]) {
				const required = sameDirection ? flip[f] ^ 1 : flip[f]
				if (flip[neighbor] === -1) {
					flip[neighbor] = required
					queue.push(neighbor)
				}
			}
		}
		// Preserve the winding of the majority of the original faces. In
		// particular, a cavity shell can legitimately have negative volume.
		if (flipped > (queue.length - componentStart) / 2) {
			for (let i = componentStart; i < queue.length; i++) flip[queue[i]] ^= 1
		}
	}
	if (!flip.some((f) => f === 1)) return null
	const out = new Uint32Array(faces)
	for (let i = 0; i < fc; i++) {
		if (flip[i] !== 1) continue
		const b = out[i * 3 + 1]
		out[i * 3 + 1] = out[i * 3 + 2]
		out[i * 3 + 2] = b
	}
	return out
}

export interface BooleanCleanupOptions {
	/** Weld tolerance as a fraction of the bounding-box diagonal. */
	weldFactor?: number
	/** Attempt guarded coplanar merging (default true). */
	mergeCoplanar?: boolean
}

/**
 * Run the full cleanup pass over a raw boolean result. Never throws on
 * malformed input: unfixable defects are left in place and reported via
 * `counts` (the caller logs them).
 */
export function cleanupBooleanMesh(
	inputVertices: Float32Array,
	inputFaces: Uint32Array,
	options: BooleanCleanupOptions = {}
): BooleanCleanupResult {
	let vertices = inputVertices
	let faces = inputFaces
	let droppedFaces = 0
	let mergedFaces = 0

	const first = filterFaces(vertices, faces)
	faces = first.faces
	droppedFaces += first.dropped

	// Pre-cleanup baseline (degenerate-filtered input). Every guarded stage
	// below is accepted only relative to this baseline: face count may grow
	// at most 2x or shrink below 1/2x, and the final result is never worse
	// (by bad-edge total) than doing nothing at all.
	const baselineVertices = vertices
	const baselineFaces = faces
	const baselineCounts = analyzeBooleanCounts(vertices, faces)
	const baselineFaceCount = baselineCounts.faceCount
	// Growth cap vs the pre-cleanup baseline (split explosion guard). Face
	// LOSS is guarded per call site against the current mesh, because the
	// coplanar merge legitimately reduces face counts far below baseline.
	const withinBaselineCaps = (candidate: BooleanCleanupCounts): boolean =>
		baselineFaceCount === 0 || candidate.faceCount <= baselineFaceCount * 2

	let bestCounts = analyzeBooleanCounts(vertices, faces)
	let bestVolume = signedVolume(vertices, faces)
	const acceptRound = (roundVertices: Float32Array, roundFaces: Uint32Array): boolean => {
		const dup = removeDuplicateFaces(roundVertices, roundFaces)
		if (dup) roundFaces = dup.faces
		let roundCounts = analyzeBooleanCounts(roundVertices, roundFaces)
		if (roundCounts.inconsistentOrientationEdges > 0) {
			const repaired = repairOrientation(roundVertices, roundFaces)
			if (repaired) {
				const repairedCounts = analyzeBooleanCounts(roundVertices, repaired)
				if (badTotal(repairedCounts) < badTotal(roundCounts)) {
					roundFaces = repaired
					roundCounts = repairedCounts
				}
			}
		}
		const roundVolume = signedVolume(roundVertices, roundFaces)
		const volTol = Math.max(Math.abs(bestVolume) * 1e-4, diag ** 3 * 1e-12)
		const faceCountOk =
			(roundCounts.faceCount >= bestCounts.faceCount * 0.9 || bestCounts.faceCount === 0) &&
			withinBaselineCaps(roundCounts)
		if (
			notWorsePerCategory(roundCounts, bestCounts) &&
			badTotal(roundCounts) < badTotal(bestCounts) &&
			Math.abs(roundVolume - bestVolume) <= volTol &&
			faceCountOk
		) {
			vertices = roundVertices
			faces = roundFaces
			if (dup) droppedFaces += dup.removed
			bestCounts = roundCounts
			bestVolume = roundVolume
			return true
		}
		return false
	}
	const diag = diagonalOf(vertices)
	const tol = diag > 0 ? diag * (options.weldFactor ?? DEFAULT_WELD_FACTOR) : 0

	const preWeldCounts = analyzeBooleanCounts(vertices, faces)
	let weldedVertices = 0
	const weldedResult = weldVertices(vertices, faces, tol)
	{
		const weldedVerticesCand = weldedResult.vertices
		let weldedFacesCand = weldedResult.faces
		if (weldedResult.welded > 0) {
			const refiltered = filterFaces(weldedVerticesCand, weldedFacesCand)
			weldedFacesCand = refiltered.faces
			const weldedCounts = analyzeBooleanCounts(weldedVerticesCand, weldedFacesCand)
			const closed =
				preWeldCounts.boundaryEdges === 0 &&
				preWeldCounts.nonManifoldEdges === 0 &&
				preWeldCounts.inconsistentOrientationEdges === 0
			const preservesVolume =
				!closed ||
				Math.abs(signedVolume(weldedVerticesCand, weldedFacesCand) - bestVolume) <=
					Math.abs(bestVolume) * 1e-4
			if (preservesVolume && notWorsePerCategory(weldedCounts, preWeldCounts)) {
				weldedVertices = weldedResult.welded
				vertices = weldedVerticesCand
				faces = weldedFacesCand
				droppedFaces += refiltered.dropped
			}
		} else {
			vertices = weldedVerticesCand
			faces = weldedFacesCand
		}
	}

	let splitFaces = 0
	// Targeted seam welding BEFORE splitting: near-duplicate seam twins
	// (incident to bad edges, a few 1e-4 of the diagonal apart) must be
	// unified first, otherwise chained splits insert one twin while the
	// opposite faces carry the other, trading boundary for non-manifold
	// subedges.
	if (diag > 0) {
		bestCounts = analyzeBooleanCounts(vertices, faces)
		bestVolume = signedVolume(vertices, faces)
		for (const factor of [1e-4, 3e-4, 1e-3]) {
			if (badTotal(bestCounts) === 0) break
			const seamTol = diag * factor
			const targeted = weldBadEdgeVertices(vertices, faces, seamTol)
			if (!targeted) continue
			let roundFaces = filterFaces(targeted.vertices, targeted.faces).faces
			const rs = splitTJunctions(targeted.vertices, roundFaces, seamTol, diag)
			roundFaces = rs.faces
			if (acceptRound(targeted.vertices, roundFaces)) splitFaces += rs.splits
		}
	}

	{
		const preSplitCounts = analyzeBooleanCounts(vertices, faces)
		const preSplitVertices = vertices
		const preSplitFaces = faces
		const split = splitTJunctions(vertices, faces, tol, diag)
		// Evaluate the combined candidate (split + duplicate removal +
		// orientation repair): splitting alone can trade boundary edges for
		// duplicate-sliver non-manifold edges and flipped faces, which the
		// following stages clean up — judge the combination per-category.
		let candidateFaces = split.faces
		let candidateRemoved = 0
		const dup = removeDuplicateFaces(vertices, candidateFaces)
		if (dup) {
			candidateFaces = dup.faces
			candidateRemoved = dup.removed
		}
		let splitCounts = analyzeBooleanCounts(vertices, candidateFaces)
		if (splitCounts.inconsistentOrientationEdges > 0) {
			const repaired = repairOrientation(vertices, candidateFaces)
			if (repaired) {
				const repairedCounts = analyzeBooleanCounts(vertices, repaired)
				if (badTotal(repairedCounts) < badTotal(splitCounts)) {
					candidateFaces = repaired
					splitCounts = repairedCounts
				}
			}
		}
		// Intermediate guard: total, boundary and inconsistent counts must
		// not worsen. Non-manifold may temporarily worsen here — splitting
		// at chain twins creates count-3 subedges that the later merge and
		// duplicate-removal stages resolve. The final guard below still
		// rejects any result that worsens ANY category vs the baseline.
		if (
			badTotal(splitCounts) <= badTotal(preSplitCounts) &&
			splitCounts.boundaryEdges <= preSplitCounts.boundaryEdges &&
			splitCounts.inconsistentOrientationEdges <= preSplitCounts.inconsistentOrientationEdges &&
			withinBaselineCaps(splitCounts)
		) {
			faces = candidateFaces
			splitFaces = split.splits
			droppedFaces += candidateRemoved
		} else {
			vertices = preSplitVertices
			faces = preSplitFaces
		}
	}

	// Duplicate-face removal (opposite-winding seam sliver pairs): internally
	// guarded by per-category improvement, applied here and again after merge.
	{
		const dup = removeDuplicateFaces(vertices, faces)
		if (dup && withinBaselineCaps(analyzeBooleanCounts(vertices, dup.faces))) {
			faces = dup.faces
			droppedFaces += dup.removed
		}
	}

	// Guarded weld-tolerance escalation, then targeted seam welding.
	// Some seams pair vertices slightly above the base tolerance (measured
	// ~1e-3..1e-2 absolute on a 37-unit model). A single larger global weld
	// also merges legitimately tiny BSP fragment edges and makes counts
	// worse, so: (a) one modest global round, accepted only on strict
	// improvement; then (b) targeted rounds that cluster only vertices
	// incident to bad edges with their nearest bad-edge neighbours,
	// likewise guarded by counts and volume.
	if (diag > 0) {
		// The base split and duplicate-face stages above may have changed the
		// current mesh without updating the accepted-round baseline; reset it
		// here so escalation never accepts a result that is worse per-category
		// than the current mesh merely because it beats a stale reference.
		bestCounts = analyzeBooleanCounts(vertices, faces)
		bestVolume = signedVolume(vertices, faces)
		// (a) Modest global round.
		if (badTotal(bestCounts) > 0) {
			const roundTol = diag * 3e-5
			if (roundTol > tol) {
				const roundWeld = weldVertices(vertices, faces, roundTol)
				let roundFaces = filterFaces(roundWeld.vertices, roundWeld.faces).faces
				const rs = splitTJunctions(roundWeld.vertices, roundFaces, roundTol, diag)
				roundFaces = rs.faces
				if (acceptRound(roundWeld.vertices, roundFaces)) {
					splitFaces += rs.splits
				}
			}
		}
		// (b) Targeted bad-edge seam welding at escalating tolerances.
		for (const factor of [1e-4, 3e-4, 1e-3]) {
			if (badTotal(bestCounts) === 0) break
			const seamTol = diag * factor
			const targeted = weldBadEdgeVertices(vertices, faces, seamTol)
			if (!targeted) continue
			let roundFaces = filterFaces(targeted.vertices, targeted.faces).faces
			const rs = splitTJunctions(targeted.vertices, roundFaces, seamTol, diag)
			roundFaces = rs.faces
			const accepted = acceptRound(targeted.vertices, roundFaces)
			if (accepted) splitFaces += rs.splits
		}
	}

	// Guarded coplanar merge: keep only if it does not worsen edge counts
	// per category and preserves signed volume, bounds and surface area.
	// Callable twice: a second pass after post-merge seam welding can
	// retriangulate patches whose boundary loops were previously broken by
	// seam defects.
	const attemptMerge = (): void => {
		if (options.mergeCoplanar === false || faces.length === 0) return
		try {
			const beforeCounts = analyzeBooleanCounts(vertices, faces)
			const beforeVolume = signedVolume(vertices, faces)
			const beforeBounds = referencedBounds(vertices, faces)
			const beforeArea = surfaceArea(vertices, faces)
			const volTol = Math.max(Math.abs(beforeVolume) * 1e-6, 1e-12)
			const boundsTol = Math.max(diag, 1) * 1e-9
			const areaTol = Math.max(beforeArea * 1e-6, diag * diag * 1e-12)
			type MergeCandidate = {
				vertices: Float32Array
				faces: Uint32Array
				dropped: number
				score: number
			}
			const evaluate = (merged: {
				vertices: Float32Array
				faces: Uint32Array
			}): MergeCandidate | null => {
				const afterRefilter = filterFaces(merged.vertices, merged.faces)
				const refilteredCounts = analyzeBooleanCounts(merged.vertices, afterRefilter.faces)
				const mergedVolume = signedVolume(merged.vertices, afterRefilter.faces)
				// Bounds and surface area must also be preserved: a misprojected
				// hole retriangulation can keep edge counts and even signed
				// volume plausible while silently changing the surface (e.g.
				// an annulus collapsing toward its inner area). Merged vertices
				// are a subset of the originals, so bounds must match tightly.
				const mergedBounds = referencedBounds(merged.vertices, afterRefilter.faces)
				const boundsOk =
					mergedBounds.min.every((v, axis) => Math.abs(v - beforeBounds.min[axis]) <= boundsTol) &&
					mergedBounds.max.every((v, axis) => Math.abs(v - beforeBounds.max[axis]) <= boundsTol)
				const mergedArea = surfaceArea(merged.vertices, afterRefilter.faces)
				if (
					!notWorsePerCategory(refilteredCounts, beforeCounts) ||
					refilteredCounts.degenerateFaces !== 0 ||
					Math.abs(mergedVolume - beforeVolume) > volTol ||
					!(diagonalOf(merged.vertices) > 0) ||
					!boundsOk ||
					Math.abs(mergedArea - beforeArea) > areaTol
				) {
					return null
				}
				return {
					vertices: merged.vertices,
					faces: afterRefilter.faces,
					dropped: afterRefilter.dropped,
					score: badTotal(refilteredCounts),
				}
			}
			// Prefer the established exact-edge merge when it passes the guard
			// and is already defect-free; otherwise also try the T-junction
			// stitching merge and keep the accepted candidate with fewer defects.
			let best = evaluate(mergeCoplanarFacesOriginal(vertices, faces))
			if (!best || best.score > 0) {
				const stitched = evaluate(mergeCoplanarFacesStitch(vertices, faces))
				if (stitched && (!best || stitched.score < best.score)) best = stitched
			}
			if (!best) return
			mergedFaces = Math.floor(faces.length / 3) - Math.floor(best.faces.length / 3)
			const chosenVertices = best.vertices
			const chosenFaces = best.faces
			// Preserve the pre-merge vertex set: merging drops interior
			// patch vertices (fan centres etc.) that downstream geometry
			// checks may reference by position. Re-append dropped originals
			// as unused vertices — faces/topology are unchanged.
			const mergedKeys = new Set<string>()
			for (let i = 0; i < chosenVertices.length; i += 3) {
				mergedKeys.add(`${chosenVertices[i]},${chosenVertices[i + 1]},${chosenVertices[i + 2]}`)
			}
			const extra: number[] = []
			for (let i = 0; i < vertices.length; i += 3) {
				const key = `${vertices[i]},${vertices[i + 1]},${vertices[i + 2]}`
				if (!mergedKeys.has(key)) extra.push(vertices[i], vertices[i + 1], vertices[i + 2])
			}
			if (extra.length > 0) {
				const grown = new Float32Array(chosenVertices.length + extra.length)
				grown.set(chosenVertices)
				grown.set(extra, chosenVertices.length)
				vertices = grown
			} else {
				vertices = chosenVertices
			}
			faces = chosenFaces
			droppedFaces += best.dropped
		} catch {
			// Coplanar merging is best-effort; keep the unmerged cleaned mesh.
		}
	}

	attemptMerge()

	// Post-merge seam repair: merging can expose near-duplicate seam pairs
	// and overlapping incident faces that targeted welding (bad-edge pairs)
	// and greedy incident-face removal can now close; a second merge then
	// retriangulates patches whose loops were broken by those defects.
	if (diag > 0) {
		bestCounts = analyzeBooleanCounts(vertices, faces)
		bestVolume = signedVolume(vertices, faces)
		for (const factor of [1e-4, 3e-4, 1e-3]) {
			if (badTotal(bestCounts) === 0) break
			const seamTol = diag * factor
			const targeted = weldBadEdgeVertices(vertices, faces, seamTol)
			if (!targeted) continue
			let roundFaces = filterFaces(targeted.vertices, targeted.faces).faces
			const rs = splitTJunctions(targeted.vertices, roundFaces, seamTol, diag)
			roundFaces = rs.faces
			const accepted = acceptRound(targeted.vertices, roundFaces)
			if (accepted) splitFaces += rs.splits
		}
	}
	{
		const rem = removeIncidentFaces(vertices, faces)
		if (rem && withinBaselineCaps(analyzeBooleanCounts(vertices, rem.faces))) {
			faces = rem.faces
			droppedFaces += rem.removed
		}
	}
	attemptMerge()

	// Duplicate faces can also be produced by merge retriangulation.
	{
		const dup = removeDuplicateFaces(vertices, faces)
		if (dup && withinBaselineCaps(analyzeBooleanCounts(vertices, dup.faces))) {
			faces = dup.faces
			droppedFaces += dup.removed
		}
	}

	// Guarded orientation repair.
	let counts = analyzeBooleanCounts(vertices, faces)
	if (counts.inconsistentOrientationEdges > 0) {
		const reoriented = repairOrientation(vertices, faces)
		if (reoriented) {
			const nextCounts = analyzeBooleanCounts(vertices, reoriented)
			if (notWorsePerCategory(nextCounts, counts) && badTotal(nextCounts) < badTotal(counts)) {
				faces = reoriented
				counts = nextCounts
			}
		}
	}

	// Guarded sliver collapse: faces too thin to survive float32 export are
	// collapsed at their closest edge when that does not worsen edge counts
	// and preserves volume (see collapseSliverFaces).
	for (let round = 0; round < 3; round++) {
		const collapsed = collapseSliverFaces(vertices, faces)
		if (!collapsed) break
		const filtered = filterFaces(collapsed.vertices, collapsed.faces)
		const nextCounts = analyzeBooleanCounts(collapsed.vertices, filtered.faces)
		const volTol = Math.max(Math.abs(signedVolume(vertices, faces)) * 1e-4, 1e-12)
		if (
			notWorsePerCategory(nextCounts, counts) &&
			nextCounts.faceCount >= counts.faceCount * 0.9 &&
			withinBaselineCaps(nextCounts) &&
			Math.abs(signedVolume(collapsed.vertices, filtered.faces) - signedVolume(vertices, faces)) <=
				volTol
		) {
			vertices = collapsed.vertices
			faces = filtered.faces
			droppedFaces += filtered.dropped
			counts = nextCounts
		} else {
			break
		}
	}

	// Closing seam repair after duplicate/incident removal: those stages can
	// eliminate count-3/4 non-manifold overlaps and expose open boundary loops
	// between already-welded vertices (e.g. a long chord edge opposite a
	// subdivided chain). Try both plain splitting and sliver-dropping splitting
	// (BSP emits paper-thin chord fragments that must sometimes be retriangulated
	// and sometimes dropped), with/without targeted seam welding, followed by
	// duplicate/incident cleanup. Intermediate trades may move defects between
	// categories as long as every category stays within the pre-cleanup baseline
	// and total defects strictly decrease; the final regression guard still
	// validates the result against that baseline.
	if (diag > 0) {
		bestCounts = analyzeBooleanCounts(vertices, faces)
		bestVolume = signedVolume(vertices, faces)
		type ClosingCandidate = {
			vertices: Float32Array
			faces: Uint32Array
			dropped: number
			splits: number
			counts: BooleanCleanupCounts
			volume: number
		}
		for (let pass = 0; pass < 4 && badTotal(bestCounts) > 0; pass++) {
			let progressed = false
			for (const factor of [1e-4, 3e-4, 1e-3]) {
				if (badTotal(bestCounts) === 0) break
				const seamTol = diag * factor
				const targeted = weldBadEdgeVertices(vertices, faces, seamTol)
				const bases: { vertices: Float32Array; faces: Uint32Array; dropped: number }[] = [
					{ vertices, faces, dropped: 0 },
				]
				if (targeted) {
					const filtered = filterFaces(targeted.vertices, targeted.faces)
					bases.push({
						vertices: targeted.vertices,
						faces: filtered.faces,
						dropped: filtered.dropped,
					})
				}
				const chosenBox: { value: ClosingCandidate | null } = { value: null }
				const consider = (
					baseVertices: Float32Array,
					baseFaces: Uint32Array,
					baseDropped: number,
					sliverTol: number
				): void => {
					let candFaces = baseFaces
					let dropped = baseDropped
					if (sliverTol > 0) {
						const sliv = dropBadEdgeSliverFaces(baseVertices, candFaces, sliverTol)
						candFaces = sliv.faces
						dropped += sliv.dropped
					}
					let splitCount = 0
					const loopSplit = splitBoundaryLoopChords(baseVertices, candFaces, diag)
					if (loopSplit) {
						candFaces = loopSplit.faces
						splitCount += loopSplit.splits
					}
					for (let round = 0; round < 2; round++) {
						const rs = splitTJunctions(baseVertices, candFaces, seamTol, diag)
						splitCount += rs.splits
						candFaces = rs.faces
						const dupAfter = removeDuplicateFaces(baseVertices, candFaces)
						if (dupAfter) {
							candFaces = dupAfter.faces
							dropped += dupAfter.removed
						}
						const incAfter = removeIncidentFaces(baseVertices, candFaces)
						if (incAfter) {
							candFaces = incAfter.faces
							dropped += incAfter.removed
						}
					}
					let counts = analyzeBooleanCounts(baseVertices, candFaces)
					if (counts.inconsistentOrientationEdges > 0) {
						const repaired = repairOrientation(baseVertices, candFaces)
						if (repaired) {
							const repairedCounts = analyzeBooleanCounts(baseVertices, repaired)
							if (badTotal(repairedCounts) < badTotal(counts)) {
								candFaces = repaired
								counts = repairedCounts
							}
						}
					}
					const volume = signedVolume(baseVertices, candFaces)
					const volTol = Math.max(Math.abs(bestVolume) * 1e-4, diag ** 3 * 1e-12)
					const faceCountOk =
						(candFaces.length / 3 >= bestCounts.faceCount * 0.9 || bestCounts.faceCount === 0) &&
						withinBaselineCaps(counts)
					if (
						!notWorsePerCategory(counts, baselineCounts) ||
						!(badTotal(counts) < badTotal(bestCounts)) ||
						!(Math.abs(volume - bestVolume) <= volTol) ||
						!faceCountOk
					) {
						return
					}
					const prev = chosenBox.value
					if (
						!prev ||
						badTotal(counts) < badTotal(prev.counts) ||
						(badTotal(counts) === badTotal(prev.counts) && counts.faceCount < prev.counts.faceCount)
					) {
						chosenBox.value = {
							vertices: baseVertices,
							faces: candFaces,
							dropped,
							splits: splitCount,
							counts,
							volume,
						}
					}
				}
				for (const base of bases) {
					for (const sliverTol of [0, 1e-7, 1e-5, 1e-3]) {
						consider(base.vertices, base.faces, base.dropped, sliverTol)
					}
				}
				const chosen = chosenBox.value
				if (!chosen) continue
				vertices = chosen.vertices
				faces = chosen.faces
				droppedFaces += chosen.dropped
				splitFaces += chosen.splits
				bestCounts = chosen.counts
				bestVolume = chosen.volume
				progressed = true
			}
			if (!progressed) break
		}
	}

	counts = analyzeBooleanCounts(vertices, faces)
	// Final regression guard: never return a mesh worse (by bad-edge total)
	// than the degenerate-filtered input. If every guarded stage somehow
	// regressed, fall back to that baseline mesh.
	if (!notWorsePerCategory(counts, baselineCounts) || badTotal(counts) > badTotal(baselineCounts)) {
		return {
			vertices: baselineVertices,
			faces: baselineFaces,
			counts: baselineCounts,
			droppedFaces: first.dropped,
			weldedVertices: 0,
			splitFaces: 0,
			mergedFaces: 0,
		}
	}

	return {
		vertices,
		faces,
		counts,
		droppedFaces,
		weldedVertices,
		splitFaces,
		mergedFaces: Math.max(0, mergedFaces),
	}
}
