/**
 * Post-CSG coplanar face merging.
 *
 * BSP-based CSG produces fragmented output: each triangle crossing a clip plane
 * is split into multiple smaller triangles.  Adjacent coplanar fragments
 * (e.g. all the tiny triangles on a box face after cutting a hole) are merged
 * back into larger polygons and re-triangulated cleanly with earcut.
 *
 * This reduces ~200+ fragmented triangles on a box face down to ~30 and
 * restores cylinder side-walls from ~192 post-clip fragments to ~64 triangles.
 */
import earcut from 'earcut'

const NORMAL_ROUND = 4 // decimal places for grouping normals
const VERT_ROUND = 5 // decimal places for vertex dedup

/**
 * Quantize a 3D normal for grouping. Returns a string key.
 */
function normalKey(nx: number, ny: number, nz: number): string {
	const r = 10 ** NORMAL_ROUND
	return `${(nx * r) | 0},${(ny * r) | 0},${(nz * r) | 0}`
}

/**
 * Quantize a 3D point for vertex dedup. Returns a string key.
 */
function vertexKey(x: number, y: number, z: number): string {
	const r = 10 ** VERT_ROUND
	return `${(x * r) | 0},${(y * r) | 0},${(z * r) | 0}`
}

/**
 * Compute the unit normal of face (i0,i1,i2) from the given vertex array.
 */
function faceNormal(
	vertices: Float32Array,
	i0: number,
	i1: number,
	i2: number
): [number, number, number] {
	const ax = vertices[i1 * 3] - vertices[i0 * 3]
	const ay = vertices[i1 * 3 + 1] - vertices[i0 * 3 + 1]
	const az = vertices[i1 * 3 + 2] - vertices[i0 * 3 + 2]
	const bx = vertices[i2 * 3] - vertices[i0 * 3]
	const by = vertices[i2 * 3 + 1] - vertices[i0 * 3 + 1]
	const bz = vertices[i2 * 3 + 2] - vertices[i0 * 3 + 2]
	const nx = ay * bz - az * by
	const ny = az * bx - ax * bz
	const nz = ax * by - ay * bx
	const len = Math.sqrt(nx * nx + ny * ny + nz * nz)
	if (len < 1e-12) return [0, 0, 0]
	return [nx / len, ny / len, nz / len]
}

/**
 * Given a plane normal, return two orthonormal basis vectors in that plane.
 */
function basisFromNormal(
	nx: number,
	ny: number,
	nz: number
): { u: [number, number, number]; v: [number, number, number] } {
	let ux: number
	let uy: number
	let uz: number
	if (Math.abs(nx) <= Math.abs(ny) && Math.abs(nx) <= Math.abs(nz)) {
		// Cross (1,0,0) with n → (0, nz, -ny) normalized
		const len = Math.sqrt(ny * ny + nz * nz)
		if (len < 1e-12) {
			ux = 0
			uy = 1
			uz = 0
		} else {
			ux = 0
			uy = nz / len
			uz = -ny / len
		}
	} else if (Math.abs(ny) <= Math.abs(nz)) {
		// Cross (0,1,0) with n → (nz, 0, -nx) normalized
		const len = Math.sqrt(nx * nx + nz * nz)
		if (len < 1e-12) {
			ux = 0
			uy = 0
			uz = 1
		} else {
			ux = nz / len
			uy = 0
			uz = -nx / len
		}
	} else {
		// Cross (0,0,1) with n → (ny, -nx, 0) normalized
		const len = Math.sqrt(nx * nx + ny * ny)
		if (len < 1e-12) {
			ux = 1
			uy = 0
			uz = 0
		} else {
			ux = ny / len
			uy = -nx / len
			uz = 0
		}
	}
	// v = n × u
	const vx = ny * uz - nz * uy
	const vy = nz * ux - nx * uz
	const vz = nx * uy - ny * ux
	return { u: [ux, uy, uz], v: [vx, vy, vz] }
}

/**
 * Project a 3D point to 2D using a plane defined by origin and basis u,v.
 */
function projectTo2D(
	px: number,
	py: number,
	pz: number,
	ox: number,
	oy: number,
	oz: number,
	u: [number, number, number],
	v: [number, number, number]
): [number, number] {
	const dx = px - ox
	const dy = py - oy
	const dz = pz - oz
	return [dx * u[0] + dy * u[1] + dz * u[2], dx * v[0] + dy * v[1] + dz * v[2]]
}

/**
 * Signed area of a 2D polygon using shoelace formula.
 * Positive = CCW, negative = CW.
 */
function signedArea2D(loop: [number, number][]): number {
	let area = 0
	for (let i = 0; i < loop.length; i++) {
		const j = (i + 1) % loop.length
		area += loop[i][0] * loop[j][1] - loop[j][0] * loop[i][1]
	}
	return area * 0.5
}

/**
 * Edge hash for dedup: (min(v1,v2), max(v1,v2)).
 */
function edgeHash(a: number, b: number): string {
	return a < b ? `${a},${b}` : `${b},${a}`
}

/**
 * Merge coplanar faces in the given mesh.
 *
 * Operates on raw typed arrays (typically the WASM CSG output).
 * Returns new vertex and face arrays with coplanar fragments merged.
 */
export function mergeCoplanarFacesOriginal(
	vertices: Float32Array,
	faces: Uint32Array
): { vertices: Float32Array; faces: Uint32Array } {
	const faceCount = Math.floor(faces.length / 3)
	if (faceCount < 2) return { vertices, faces } // nothing to merge

	// ── Step 1: Group faces by quantized normal ──
	const groups = new Map<string, number[]>()
	const normals: ([number, number, number] | null)[] = []

	// Scale-aware plane-offset tolerance: faces on distinct parallel planes
	// (e.g. opposite walls of a thin feature) must never share a group.
	let diag = 0
	{
		const min = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY]
		const max = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY]
		for (let i = 0; i < vertices.length; i += 3) {
			for (let axis = 0; axis < 3; axis++) {
				const v = vertices[i + axis]
				if (v < min[axis]) min[axis] = v
				if (v > max[axis]) max[axis] = v
			}
		}
		if (min.every(Number.isFinite))
			diag = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2])
	}
	const offsetTol = diag > 0 ? diag * 1e-5 : 1e-12

	for (let fi = 0; fi < faceCount; fi++) {
		const i0 = faces[fi * 3]
		const i1 = faces[fi * 3 + 1]
		const i2 = faces[fi * 3 + 2]
		const n = faceNormal(vertices, i0, i1, i2)
		normals.push(n[0] === 0 && n[1] === 0 && n[2] === 0 ? null : n)
		if (!normals[fi]) continue // skip degenerate
		const offset =
			n[0] * vertices[i0 * 3] + n[1] * vertices[i0 * 3 + 1] + n[2] * vertices[i0 * 3 + 2]
		const key = `${normalKey(n[0], n[1], n[2])}|${Math.round(offset / offsetTol)}`
		if (!groups.has(key)) groups.set(key, [])
		groups.get(key)!.push(fi)
	}

	// Split each normal/plane group into edge-connected components: disjoint
	// coplanar patches are independent surfaces (each traced/retriangulated
	// separately), never outer-loop-plus-holes of one another.
	const components: number[][] = []
	for (const faceList of groups.values()) {
		if (faceList.length < 2) {
			components.push(faceList)
			continue
		}
		const edgeOwner = new Map<string, number>()
		const parent = new Map<number, number>()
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
		for (const fi of faceList) parent.set(fi, fi)
		for (const fi of faceList) {
			for (let e = 0; e < 3; e++) {
				const a = faces[fi * 3 + e]
				const b = faces[fi * 3 + ((e + 1) % 3)]
				const ek = edgeHash(a, b)
				const owner = edgeOwner.get(ek)
				if (owner === undefined) edgeOwner.set(ek, fi)
				else {
					const ra = find(fi)
					const rb = find(owner)
					if (ra !== rb) parent.set(ra, rb)
				}
			}
		}
		const byRoot = new Map<number, number[]>()
		for (const fi of faceList) {
			const root = find(fi)
			const list = byRoot.get(root)
			if (list) list.push(fi)
			else byRoot.set(root, [fi])
		}
		components.push(...byRoot.values())
	}

	// ── Step 2: Build output ──
	const outVertices: number[] = []
	const outFaces: number[] = []
	const vertMap = new Map<string, number>() // vertexKey → output index

	function getOrAddVertex(x: number, y: number, z: number): number {
		const key = vertexKey(x, y, z)
		if (vertMap.has(key)) return vertMap.get(key)!
		const idx = outVertices.length / 3
		vertMap.set(key, idx)
		outVertices.push(x, y, z)
		return idx
	}

	// Track which faces have been merged (so we skip groups of 1)
	const merged = new Set<number>()

	for (const faceList of components) {
		if (faceList.length < 2) {
			// Single face group — copy directly
			for (const fi of faceList) {
				if (merged.has(fi)) continue
				const i0 = faces[fi * 3]
				const i1 = faces[fi * 3 + 1]
				const i2 = faces[fi * 3 + 2]
				const a = getOrAddVertex(vertices[i0 * 3], vertices[i0 * 3 + 1], vertices[i0 * 3 + 2])
				const b = getOrAddVertex(vertices[i1 * 3], vertices[i1 * 3 + 1], vertices[i1 * 3 + 2])
				const c = getOrAddVertex(vertices[i2 * 3], vertices[i2 * 3 + 1], vertices[i2 * 3 + 2])
				if (a !== b && b !== c && a !== c) outFaces.push(a, b, c)
				merged.add(fi)
			}
			continue
		}

		// Build edge → count of faces using it (within this group)
		const edgeCount = new Map<string, number>()
		for (const fi of faceList) {
			const i0 = faces[fi * 3]
			const i1 = faces[fi * 3 + 1]
			const i2 = faces[fi * 3 + 2]
			const e0 = edgeHash(i0, i1)
			const e1 = edgeHash(i1, i2)
			const e2 = edgeHash(i2, i0)
			edgeCount.set(e0, (edgeCount.get(e0) || 0) + 1)
			edgeCount.set(e1, (edgeCount.get(e1) || 0) + 1)
			edgeCount.set(e2, (edgeCount.get(e2) || 0) + 1)
		}

		// Boundary edges are used exactly once in this group
		const boundaryEdges: [number, number][] = []
		for (const [ekey, count] of edgeCount) {
			if (count !== 1) continue
			const [a, b] = ekey.split(',').map(Number)
			boundaryEdges.push([a, b])
		}

		if (boundaryEdges.length === 0) continue // closed surface, skip merging

		// ── Trace boundary loops ──
		const loops = traceLoops(boundaryEdges)
		const loopEdgeTotal = loops.reduce((sum, loop) => sum + loop.length, 0)
		if (loops.length === 0 || loopEdgeTotal !== boundaryEdges.length) {
			// Fallback: copy faces individually
			for (const fi of faceList) {
				if (merged.has(fi)) continue
				const i0 = faces[fi * 3]
				const i1 = faces[fi * 3 + 1]
				const i2 = faces[fi * 3 + 2]
				const a = getOrAddVertex(vertices[i0 * 3], vertices[i0 * 3 + 1], vertices[i0 * 3 + 2])
				const b = getOrAddVertex(vertices[i1 * 3], vertices[i1 * 3 + 1], vertices[i1 * 3 + 2])
				const c = getOrAddVertex(vertices[i2 * 3], vertices[i2 * 3 + 1], vertices[i2 * 3 + 2])
				if (a !== b && b !== c && a !== c) outFaces.push(a, b, c)
				merged.add(fi)
			}
			continue
		}

		// Get a representative normal for this group
		const repN = normals[faceList[0]]!
		const { u, v } = basisFromNormal(repN[0], repN[1], repN[2])

		// Project loops to 2D. Every loop MUST share one origin — projecting
		// each hole loop around its own first vertex shifts it relative to
		// the outer loop, so earcut triangulates a misplaced hole (wrong
		// area/topology while edge counts can stay plausible).
		const originLoop = loops[0]
		const ox = vertices[originLoop[0] * 3]
		const oy = vertices[originLoop[0] * 3 + 1]
		const oz = vertices[originLoop[0] * 3 + 2]
		const projected2D: [number, number][][] = []
		for (const loop of loops) {
			const proj: [number, number][] = []
			for (const vi of loop) {
				proj.push(
					projectTo2D(
						vertices[vi * 3],
						vertices[vi * 3 + 1],
						vertices[vi * 3 + 2],
						ox,
						oy,
						oz,
						u,
						v
					)
				)
			}
			projected2D.push(proj)
		}

		// Determine outer vs hole loops (largest absolute area is outer)
		const areas = projected2D.map((p) => signedArea2D(p))
		let outerIdx = 0
		let maxAbsArea = 0
		for (let i = 0; i < areas.length; i++) {
			if (Math.abs(areas[i]) > maxAbsArea) {
				maxAbsArea = Math.abs(areas[i])
				outerIdx = i
			}
		}
		const expectedArea =
			Math.abs(areas[outerIdx]) -
			areas.reduce((sum, a, i) => (i === outerIdx ? sum : sum + Math.abs(a)), 0)

		// Earcut requires the outer loop first, then holes. Order loops
		// outer-first and orient: outer CCW (positive area), holes CW.
		const loopOrder = [outerIdx, ...loops.map((_, i) => i).filter((i) => i !== outerIdx)]
		const orient2D: [number, number][][] = []
		const orient3D: number[][] = [] // corresponding 3D vertex indices
		for (const i of loopOrder) {
			const isOuter = i === outerIdx
			const needsFlip = isOuter ? areas[i] < 0 : areas[i] > 0
			const pts = needsFlip ? [...projected2D[i]].reverse() : projected2D[i]
			const idxs = needsFlip ? [...loops[i]].reverse() : loops[i]
			orient2D.push(pts)
			orient3D.push(idxs)
		}

		// Flatten for earcut
		const flatVerts: number[] = []
		const holeIndices: number[] = []
		for (let i = 0; i < orient2D.length; i++) {
			if (i > 0) holeIndices.push(flatVerts.length / 2)
			for (const [x, y] of orient2D[i]) {
				flatVerts.push(x, y)
			}
		}

		// Triangulate with earcut
		let triIndices: number[]
		try {
			triIndices = earcut(
				flatVerts,
				holeIndices.length > 0 ? holeIndices : undefined
			) as unknown as number[]
		} catch {
			// Earcut failed — fall back to copying faces individually
			for (const fi of faceList) {
				if (merged.has(fi)) continue
				const i0 = faces[fi * 3]
				const i1 = faces[fi * 3 + 1]
				const i2 = faces[fi * 3 + 2]
				const a = getOrAddVertex(vertices[i0 * 3], vertices[i0 * 3 + 1], vertices[i0 * 3 + 2])
				const b = getOrAddVertex(vertices[i1 * 3], vertices[i1 * 3 + 1], vertices[i1 * 3 + 2])
				const c = getOrAddVertex(vertices[i2 * 3], vertices[i2 * 3 + 1], vertices[i2 * 3 + 2])
				if (a !== b && b !== c && a !== c) outFaces.push(a, b, c)
				merged.add(fi)
			}
			continue
		}

		// Validate triangulation fidelity: the earcut output must cover the
		// outer-minus-holes area. A mismatch means the loops were projected
		// or ordered incorrectly — fall back to the unmerged fragments.
		let triangulatedArea = 0
		for (let i = 0; i + 2 < triIndices.length; i += 3) {
			const [x0, y0] = [flatVerts[triIndices[i] * 2], flatVerts[triIndices[i] * 2 + 1]]
			const [x1, y1] = [flatVerts[triIndices[i + 1] * 2], flatVerts[triIndices[i + 1] * 2 + 1]]
			const [x2, y2] = [flatVerts[triIndices[i + 2] * 2], flatVerts[triIndices[i + 2] * 2 + 1]]
			triangulatedArea += Math.abs((x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0)) / 2
		}
		const areaTol = Math.max(Math.abs(expectedArea) * 1e-6, 1e-12)
		if (Math.abs(triangulatedArea - Math.abs(expectedArea)) > areaTol) {
			for (const fi of faceList) {
				if (merged.has(fi)) continue
				const i0 = faces[fi * 3]
				const i1 = faces[fi * 3 + 1]
				const i2 = faces[fi * 3 + 2]
				const a = getOrAddVertex(vertices[i0 * 3], vertices[i0 * 3 + 1], vertices[i0 * 3 + 2])
				const b = getOrAddVertex(vertices[i1 * 3], vertices[i1 * 3 + 1], vertices[i1 * 3 + 2])
				const c = getOrAddVertex(vertices[i2 * 3], vertices[i2 * 3 + 1], vertices[i2 * 3 + 2])
				if (a !== b && b !== c && a !== c) outFaces.push(a, b, c)
				merged.add(fi)
			}
			continue
		}

		// Map earcut indices (which index into flatVerts) to 3D vertices
		// Build a flat map of 2D vertex index → 3D vertex index
		const flatTo3D: number[] = []
		for (let i = 0; i < orient3D.length; i++) {
			for (const vi of orient3D[i]) {
				flatTo3D.push(vi)
			}
		}

		// Create output faces
		for (let i = 0; i < triIndices.length; i += 3) {
			const fi0 = flatTo3D[triIndices[i]]
			const fi1 = flatTo3D[triIndices[i + 1]]
			const fi2 = flatTo3D[triIndices[i + 2]]
			const a = getOrAddVertex(vertices[fi0 * 3], vertices[fi0 * 3 + 1], vertices[fi0 * 3 + 2])
			const b = getOrAddVertex(vertices[fi1 * 3], vertices[fi1 * 3 + 1], vertices[fi1 * 3 + 2])
			const c = getOrAddVertex(vertices[fi2 * 3], vertices[fi2 * 3 + 1], vertices[fi2 * 3 + 2])
			if (a !== b && b !== c && a !== c) outFaces.push(a, b, c)
		}

		for (const fi of faceList) merged.add(fi)
	}

	// ── Step 3: Copy any unmerged faces ──
	for (let fi = 0; fi < faceCount; fi++) {
		if (merged.has(fi)) continue
		const i0 = faces[fi * 3]
		const i1 = faces[fi * 3 + 1]
		const i2 = faces[fi * 3 + 2]
		const a = getOrAddVertex(vertices[i0 * 3], vertices[i0 * 3 + 1], vertices[i0 * 3 + 2])
		const b = getOrAddVertex(vertices[i1 * 3], vertices[i1 * 3 + 1], vertices[i1 * 3 + 2])
		const c = getOrAddVertex(vertices[i2 * 3], vertices[i2 * 3 + 1], vertices[i2 * 3 + 2])
		if (a !== b && b !== c && a !== c) outFaces.push(a, b, c)
	}

	const resultVertices = new Float32Array(outVertices)
	const resultFaces = new Uint32Array(outFaces)

	if (faceCount > 0) {
		const reduction = faceCount - Math.floor(resultFaces.length / 3)
		if (reduction > 0) {
			console.debug(
				`[mergeCoplanar] merged away ${reduction}/${faceCount} faces (${faceCount}→${Math.floor(resultFaces.length / 3)})`
			)
		}
	}

	return { vertices: resultVertices, faces: resultFaces }
}


function mergeDefectScore(vertices: Float32Array, faces: Uint32Array): number {
	const vc = Math.floor(vertices.length / 3)
	const fc = Math.floor(faces.length / 3)
	const undirected = new Map<number, number>()
	const directed = new Map<number, number>()
	for (let i = 0; i < fc; i++) {
		const a = faces[i * 3]
		const b = faces[i * 3 + 1]
		const c = faces[i * 3 + 2]
		if (a >= vc || b >= vc || c >= vc || a === b || b === c || a === c) continue
		const tri = [a, b, c]
		for (let e = 0; e < 3; e++) {
			const from = tri[e]
			const to = tri[(e + 1) % 3]
			const ukey = from < to ? from * vc + to : to * vc + from
			undirected.set(ukey, (undirected.get(ukey) ?? 0) + 1)
			const dkey = from * vc + to
			directed.set(dkey, (directed.get(dkey) ?? 0) + 1)
		}
	}
	let score = 0
	for (const count of undirected.values()) {
		if (count !== 2) score++
	}
	for (const [dkey, count] of directed) {
		if (count < 2) continue
		const from = Math.floor(dkey / vc)
		const to = dkey % vc
		const opposite = directed.get(to * vc + from) ?? 0
		if (count + opposite === 2 && opposite < count) score++
	}
	return score
}

/**
 * Merge coplanar faces.
 *
 * The original exact-edge pass is tried first and returned immediately when it
 * yields a defect-free mesh (preserving established triangulations, e.g. on
 * curved booleans). If exact edge connectivity leaves seam defects, the
 * T-junction-aware stitching pass is tried and used only when it produces a
 * defect-free mesh; the caller's volume/area/bounds guard still governs
 * acceptance of whichever candidate is used.
 */
export function mergeCoplanarFaces(
	vertices: Float32Array,
	faces: Uint32Array
): { vertices: Float32Array; faces: Uint32Array } {
	const original = mergeCoplanarFacesOriginal(vertices, faces)
	const originalScore = mergeDefectScore(original.vertices, original.faces)
	if (originalScore === 0) return original
	const stitched = mergeCoplanarFacesStitch(vertices, faces)
	const stitchedScore = mergeDefectScore(stitched.vertices, stitched.faces)
	return stitchedScore === 0 ? stitched : original
}

export function mergeCoplanarFacesStitch(
	vertices: Float32Array,
	faces: Uint32Array
): { vertices: Float32Array; faces: Uint32Array } {
	const faceCount = Math.floor(faces.length / 3)
	if (faceCount < 2) return { vertices, faces } // nothing to merge

	// ── Step 1: Group faces by quantized normal ──
	const groups = new Map<string, number[]>()
	const normals: ([number, number, number] | null)[] = []
	const faceArea = new Float32Array(faceCount)

	// Scale-aware plane-offset tolerance: faces on distinct parallel planes
	// (e.g. opposite walls of a thin feature) must never share a group.
	let diag = 0
	{
		const min = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY]
		const max = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY]
		for (let i = 0; i < vertices.length; i += 3) {
			for (let axis = 0; axis < 3; axis++) {
				const v = vertices[i + axis]
				if (v < min[axis]) min[axis] = v
				if (v > max[axis]) max[axis] = v
			}
		}
		if (min.every(Number.isFinite))
			diag = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2])
	}
	const offsetTol = diag > 0 ? diag * 1e-5 : 1e-12
	const splitTol = diag > 0 ? diag * 1e-4 : 1e-12

	for (let fi = 0; fi < faceCount; fi++) {
		const i0 = faces[fi * 3]
		const i1 = faces[fi * 3 + 1]
		const i2 = faces[fi * 3 + 2]
		const n = faceNormal(vertices, i0, i1, i2)
		normals.push(n[0] === 0 && n[1] === 0 && n[2] === 0 ? null : n)
		if (!normals[fi]) continue
		// Store triangle area (cross/2 magnitude) for sliver-group folding.
		const ux = vertices[i1 * 3] - vertices[i0 * 3]
		const uy = vertices[i1 * 3 + 1] - vertices[i0 * 3 + 1]
		const uz = vertices[i1 * 3 + 2] - vertices[i0 * 3 + 2]
		const vx = vertices[i2 * 3] - vertices[i0 * 3]
		const vy = vertices[i2 * 3 + 1] - vertices[i0 * 3 + 1]
		const vz = vertices[i2 * 3 + 2] - vertices[i0 * 3 + 2]
		faceArea[fi] =
			0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx)
		const offset =
			n[0] * vertices[i0 * 3] + n[1] * vertices[i0 * 3 + 1] + n[2] * vertices[i0 * 3 + 2]
		const key = `${normalKey(n[0], n[1], n[2])}|${Math.round(offset / offsetTol)}`
		if (!groups.has(key)) groups.set(key, [])
		groups.get(key)!.push(fi)
	}

	// A paper-thin sliver on the same geometric plane can have its normal
	// flipped by numerical jitter and land in the opposite-orientation group,
	// splitting the coplanar patch it shares edges with. Fold such negligible
	// opposite-orientation groups into the dominant plane group, but never fold
	// two substantial opposite-facing surfaces (e.g. touching shells) together.
	const planeGroups: number[][] = []
	{
		const canonical = new Map<string, { area: number; faces: number[] }[]>()
		for (const list of groups.values()) {
			let area = 0
			for (const fi of list) area += faceArea[fi]
			const n = normals[list[0]]!
			const sign =
				n[0] < 0 || (n[0] === 0 && (n[1] < 0 || (n[1] === 0 && n[2] < 0))) ? -1 : 1
			const cnx = n[0] * sign
			const cny = n[1] * sign
			const cnz = n[2] * sign
			const i0 = faces[list[0] * 3]
			const offset =
				cnx * vertices[i0 * 3] + cny * vertices[i0 * 3 + 1] + cnz * vertices[i0 * 3 + 2]
			const ckey = `${normalKey(cnx, cny, cnz)}|${Math.round(offset / offsetTol)}`
			const bucket = canonical.get(ckey)
			if (bucket) bucket.push({ area, faces: list })
			else canonical.set(ckey, [{ area, faces: list }])
		}
		const tinyAbs = diag > 0 ? diag * diag * 1e-9 : 1e-30
		for (const bucket of canonical.values()) {
			bucket.sort((a, b) => b.area - a.area)
			const dominant = bucket[0]
			for (let i = 1; i < bucket.length; i++) {
				const other = bucket[i]
				if (other.area <= dominant.area * 1e-4 + tinyAbs) {
					dominant.faces.push(...other.faces)
				} else {
					planeGroups.push(other.faces)
				}
			}
			planeGroups.push(dominant.faces)
		}
	}

	// ── Step 2: Build output ──
	const outVertices: number[] = []
	const outFaces: number[] = []
	const vertMap = new Map<string, number>() // vertexKey → output index

	function getOrAddVertex(x: number, y: number, z: number): number {
		const key = vertexKey(x, y, z)
		if (vertMap.has(key)) return vertMap.get(key)!
		const idx = outVertices.length / 3
		vertMap.set(key, idx)
		outVertices.push(x, y, z)
		return idx
	}

	// Track which faces have been merged (so we skip groups of 1)
	const merged = new Set<number>()
	const copyFace = (fi: number): void => {
		if (merged.has(fi)) return
		const i0 = faces[fi * 3]
		const i1 = faces[fi * 3 + 1]
		const i2 = faces[fi * 3 + 2]
		const a = getOrAddVertex(vertices[i0 * 3], vertices[i0 * 3 + 1], vertices[i0 * 3 + 2])
		const b = getOrAddVertex(vertices[i1 * 3], vertices[i1 * 3 + 1], vertices[i1 * 3 + 2])
		const c = getOrAddVertex(vertices[i2 * 3], vertices[i2 * 3 + 1], vertices[i2 * 3 + 2])
		if (a !== b && b !== c && a !== c) outFaces.push(a, b, c)
		merged.add(fi)
	}

	for (const faceList of planeGroups) {
		const dbgM = (msg: string): void => {
			if ((globalThis as any).__MERGE_DEBUG) console.debug(`[stitch] ${msg}`)
		}
		if (faceList.length < 2) {
			for (const fi of faceList) copyFace(fi)
			continue
		}
		dbgM(`group faces=${faceList.length} firstNormal=${normals[faceList[0]]}`)

		// Geometric T-junction-aware boundary matching within this plane group:
		// coplanar patches split by BSP often have one side using a long edge
		// while the other side has a subdivided chain (or zero-area chord
		// slivers). Exact edge-index connectivity separates those pieces and
		// traceLoops then sees a non-loop boundary graph. Instead, count exact
		// edges to find boundary candidates, split each candidate edge at
		// coplanar group vertices lying in its interior, then rebuild face
		// adjacency and boundary edges on the split subedges.
		const edgeInfo = new Map<string, { a: number; b: number; count: number }>()
		for (const fi of faceList) {
			const ids = [faces[fi * 3], faces[fi * 3 + 1], faces[fi * 3 + 2]]
			for (let e = 0; e < 3; e++) {
				const from = ids[e]
				const to = ids[(e + 1) % 3]
				const key = edgeHash(from, to)
				const info = edgeInfo.get(key)
				if (info) info.count++
				else edgeInfo.set(key, { a: Math.min(from, to), b: Math.max(from, to), count: 1 })
			}
		}

		// Spatial grid over all vertices referenced by this plane group, used to
		// find vertices lying in the interior of a boundary edge.
		const groupVerts = new Set<number>()
		for (const fi of faceList) {
			groupVerts.add(faces[fi * 3])
			groupVerts.add(faces[fi * 3 + 1])
			groupVerts.add(faces[fi * 3 + 2])
		}
		const cellSize = Math.max(splitTol * 4, diag > 0 ? diag / 128 : splitTol * 4)
		const grid = new Map<string, number[]>()
		const gridKey = (x: number, y: number, z: number): string =>
			`${Math.floor(x / cellSize)},${Math.floor(y / cellSize)},${Math.floor(z / cellSize)}`
		for (const v of groupVerts) {
			const x = vertices[v * 3]
			const y = vertices[v * 3 + 1]
			const z = vertices[v * 3 + 2]
			if (![x, y, z].every(Number.isFinite)) continue
			const key = gridKey(x, y, z)
			const bucket = grid.get(key)
			if (bucket) bucket.push(v)
			else grid.set(key, [v])
		}

		const splitInterior = new Map<string, number[]>() // key → interior ids sorted from a→b
		for (const [key, info] of edgeInfo) {
			if (info.count !== 1) continue
			const a = info.a
			const b = info.b
			const ax = vertices[a * 3]
			const ay = vertices[a * 3 + 1]
			const az = vertices[a * 3 + 2]
			const bx = vertices[b * 3]
			const by = vertices[b * 3 + 1]
			const bz = vertices[b * 3 + 2]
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
			const interior: { v: number; t: number }[] = []
			for (const v of candidates) {
				if (v === a || v === b) continue
				const px = vertices[v * 3]
				const py = vertices[v * 3 + 1]
				const pz = vertices[v * 3 + 2]
				const t = ((px - ax) * abx + (py - ay) * aby + (pz - az) * abz) / len2
				if (t <= 1e-9 || t >= 1 - 1e-9) continue
				if (t * len <= splitTol || (1 - t) * len <= splitTol) continue
				const qx = ax + abx * t
				const qy = ay + aby * t
				const qz = az + abz * t
				if (Math.hypot(px - qx, py - qy, pz - qz) > splitTol) continue
				interior.push({ v, t })
			}
			if (interior.length > 0 && interior.length <= 256) {
				interior.sort((p, q) => p.t - q.t)
				splitInterior.set(
					key,
					interior.map((p) => p.v)
				)
			}
		}

		// Build split subedges per face and union faces sharing subedges.
		const subedgeFaces = new Map<string, number[]>()
		for (let li = 0; li < faceList.length; li++) {
			const fi = faceList[li]
			const ids = [faces[fi * 3], faces[fi * 3 + 1], faces[fi * 3 + 2]]
			for (let e = 0; e < 3; e++) {
				const from = ids[e]
				const to = ids[(e + 1) % 3]
				const key = edgeHash(from, to)
				const interior = splitInterior.get(key)
				let chain: number[]
				if (!interior || interior.length === 0) {
					chain = [from, to]
				} else {
					const info = edgeInfo.get(key)!
					const orderedFromA = from === info.a ? interior : [...interior].reverse()
					const points = orderedFromA.filter(
						(w) => w !== from && w !== to && !ids.includes(w)
					)
					chain = [from, ...points, to]
				}
				for (let k = 0; k + 1 < chain.length; k++) {
					const sfrom = chain[k]
					const sto = chain[k + 1]
					const skey = edgeHash(sfrom, sto)
					const list = subedgeFaces.get(skey)
					if (list) list.push(fi)
					else subedgeFaces.set(skey, [fi])
				}
			}
		}

		const parent = new Map<number, number>()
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
		for (const fi of faceList) parent.set(fi, fi)
		for (const owners of subedgeFaces.values()) {
			for (let i = 1; i < owners.length; i++) {
				const ra = find(owners[0])
				const rb = find(owners[i])
				if (ra !== rb) parent.set(ra, rb)
			}
		}
		const byRoot = new Map<number, number[]>()
		for (const fi of faceList) {
			const root = find(fi)
			const list = byRoot.get(root)
			if (list) list.push(fi)
			else byRoot.set(root, [fi])
		}
		const boundaryByRoot = new Map<number, [number, number][]>()
		for (const [skey, owners] of subedgeFaces) {
			if (owners.length !== 1) continue
			const [sa, sb] = skey.split(',').map(Number)
			const root = find(owners[0])
			const list = boundaryByRoot.get(root)
			if (list) list.push([sa, sb])
			else boundaryByRoot.set(root, [[sa, sb]])
		}

		for (const [root, faceComp] of byRoot) {
			if (faceComp.length < 2) {
				copyFace(faceComp[0])
				continue
			}
			let boundaryEdges = boundaryByRoot.get(root) ?? []
			if (boundaryEdges.length === 0) continue // closed surface, skip merging

			// Drop dangling zero-area seam cracks (paths ending at degree-1
			// vertices): after T-junction splitting a leftover chord edge can
			// end inside the patch and would make traceLoops reject the whole
			// component. Retriangulating from the remaining true boundary loops
			// removes the crack while preserving area/volume (caller guard).
			for (;;) {
				const degree = new Map<number, number>()
				for (const [a, b] of boundaryEdges) {
					degree.set(a, (degree.get(a) ?? 0) + 1)
					degree.set(b, (degree.get(b) ?? 0) + 1)
				}
				const pruned = boundaryEdges.filter(
					([a, b]) => (degree.get(a) ?? 0) > 1 && (degree.get(b) ?? 0) > 1
				)
				if (pruned.length === boundaryEdges.length) break
				boundaryEdges = pruned
			}
			if (boundaryEdges.length === 0) continue

			// ── Trace boundary loops ──
			const loops = traceLoops(boundaryEdges)
			const loopEdgeTotal = loops.reduce((sum, loop) => sum + loop.length, 0)
			if (loops.length === 0 || loopEdgeTotal !== boundaryEdges.length) {
				dbgM(`trace failed faces=${faceComp.length} boundary=${boundaryEdges.length} loops=${loops.length} edges=${loopEdgeTotal}`)
				for (const fi of faceComp) copyFace(fi)
				continue
			}
			dbgM(`comp faces=${faceComp.length} boundary=${boundaryEdges.length} loops=${loops.length} loopLens=${loops.map(l=>l.length).join(',')}`)

			// Get a representative normal for this component: area-weighted
			// cross-product sum picks the dominant winding, so flipped sliver
			// fragments cannot invert the retriangulated patch orientation.
			let snx = 0
			let sny = 0
			let snz = 0
			for (const fi of faceComp) {
				const a0 = faces[fi * 3]
				const a1 = faces[fi * 3 + 1]
				const a2 = faces[fi * 3 + 2]
				const ux = vertices[a1 * 3] - vertices[a0 * 3]
				const uy = vertices[a1 * 3 + 1] - vertices[a0 * 3 + 1]
				const uz = vertices[a1 * 3 + 2] - vertices[a0 * 3 + 2]
				const vx = vertices[a2 * 3] - vertices[a0 * 3]
				const vy = vertices[a2 * 3 + 1] - vertices[a0 * 3 + 1]
				const vz = vertices[a2 * 3 + 2] - vertices[a0 * 3 + 2]
				snx += uy * vz - uz * vy
				sny += uz * vx - ux * vz
				snz += ux * vy - uy * vx
			}
			const sLen = Math.hypot(snx, sny, snz)
			const repN: [number, number, number] =
				sLen > 0
					? [snx / sLen, sny / sLen, snz / sLen]
					: normals[faceComp[0]]!
			const { u, v } = basisFromNormal(repN[0], repN[1], repN[2])

			// Project loops to 2D. Every loop MUST share one origin — projecting
			// each hole loop around its own first vertex shifts it relative to
			// the outer loop, so earcut triangulates a misplaced hole (wrong
			// area/topology while edge counts can stay plausible).
			const originLoop = loops[0]
			const ox = vertices[originLoop[0] * 3]
			const oy = vertices[originLoop[0] * 3 + 1]
			const oz = vertices[originLoop[0] * 3 + 2]
			const projected2D: [number, number][][] = []
			for (const loop of loops) {
				const proj: [number, number][] = []
				for (const vi of loop) {
					proj.push(
						projectTo2D(
							vertices[vi * 3],
							vertices[vi * 3 + 1],
							vertices[vi * 3 + 2],
							ox,
							oy,
							oz,
							u,
							v
						)
					)
				}
				projected2D.push(proj)
			}

			// Determine outer vs hole loops (largest absolute area is outer)
			const areas = projected2D.map((p) => signedArea2D(p))
			let outerIdx = 0
			let maxAbsArea = 0
			for (let i = 0; i < areas.length; i++) {
				if (Math.abs(areas[i]) > maxAbsArea) {
					maxAbsArea = Math.abs(areas[i])
					outerIdx = i
				}
			}
			const expectedArea =
				Math.abs(areas[outerIdx]) -
				areas.reduce((sum, a, i) => (i === outerIdx ? sum : sum + Math.abs(a)), 0)
			dbgM(`areas=${areas.map(a=>a.toFixed(3)).join(',')} outerIdx=${outerIdx} expectedArea=${expectedArea.toFixed(3)}`)

			// Earcut requires the outer loop first, then holes. Order loops
			// outer-first and orient: outer CCW (positive area), holes CW.
			const loopOrder = [outerIdx, ...loops.map((_, i) => i).filter((i) => i !== outerIdx)]
			const orient2D: [number, number][][] = []
			const orient3D: number[][] = [] // corresponding 3D vertex indices
			for (const i of loopOrder) {
				const isOuter = i === outerIdx
				const needsFlip = isOuter ? areas[i] < 0 : areas[i] > 0
				const pts = needsFlip ? [...projected2D[i]].reverse() : projected2D[i]
				const idxs = needsFlip ? [...loops[i]].reverse() : loops[i]
				orient2D.push(pts)
				orient3D.push(idxs)
			}

			// Flatten for earcut
			const flatVerts: number[] = []
			const holeIndices: number[] = []
			for (let i = 0; i < orient2D.length; i++) {
				if (i > 0) holeIndices.push(flatVerts.length / 2)
				for (const [x, y] of orient2D[i]) {
					flatVerts.push(x, y)
				}
			}

			// Triangulate with earcut
			let triIndices: number[]
			try {
				triIndices = earcut(
					flatVerts,
					holeIndices.length > 0 ? holeIndices : undefined
				) as unknown as number[]
			} catch {
				for (const fi of faceComp) copyFace(fi)
				continue
			}

			// Validate triangulation fidelity: the earcut output must cover the
			// outer-minus-holes area. A mismatch means the loops were projected
			// or ordered incorrectly — fall back to the unmerged fragments.
			let triangulatedArea = 0
			for (let i = 0; i + 2 < triIndices.length; i += 3) {
				const [x0, y0] = [flatVerts[triIndices[i] * 2], flatVerts[triIndices[i] * 2 + 1]]
				const [x1, y1] = [
					flatVerts[triIndices[i + 1] * 2],
					flatVerts[triIndices[i + 1] * 2 + 1],
				]
				const [x2, y2] = [
					flatVerts[triIndices[i + 2] * 2],
					flatVerts[triIndices[i + 2] * 2 + 1],
				]
				triangulatedArea += Math.abs((x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0)) / 2
			}
			const areaTol = Math.max(Math.abs(expectedArea) * 1e-6, 1e-12)
			dbgM(`triArea=${triangulatedArea.toFixed(3)} areaDiff=${Math.abs(triangulatedArea - Math.abs(expectedArea)).toExponential(2)} areaTol=${areaTol.toExponential(2)}`)
			if (Math.abs(triangulatedArea - Math.abs(expectedArea)) > areaTol) {
				for (const fi of faceComp) copyFace(fi)
				continue
			}

			// Map earcut indices (which index into flatVerts) to 3D vertices
			const flatTo3D: number[] = []
			for (let i = 0; i < orient3D.length; i++) {
				for (const vi of orient3D[i]) {
					flatTo3D.push(vi)
				}
			}

			// Create output faces
			for (let i = 0; i < triIndices.length; i += 3) {
				const fi0 = flatTo3D[triIndices[i]]
				const fi1 = flatTo3D[triIndices[i + 1]]
				const fi2 = flatTo3D[triIndices[i + 2]]
				const a = getOrAddVertex(vertices[fi0 * 3], vertices[fi0 * 3 + 1], vertices[fi0 * 3 + 2])
				const b = getOrAddVertex(vertices[fi1 * 3], vertices[fi1 * 3 + 1], vertices[fi1 * 3 + 2])
				const c = getOrAddVertex(vertices[fi2 * 3], vertices[fi2 * 3 + 1], vertices[fi2 * 3 + 2])
				if (a !== b && b !== c && a !== c) outFaces.push(a, b, c)
			}

			for (const fi of faceComp) merged.add(fi)
		}
	}

	// ── Step 3: Copy any unmerged faces ──
	for (let fi = 0; fi < faceCount; fi++) {
		if (merged.has(fi)) continue
		copyFace(fi)
	}

	const resultVertices = new Float32Array(outVertices)
	const resultFaces = new Uint32Array(outFaces)

	if (faceCount > 0) {
		const reduction = faceCount - Math.floor(resultFaces.length / 3)
		if (reduction > 0) {
			console.debug(
				`[mergeCoplanar] merged away ${reduction}/${faceCount} faces (${faceCount}→${Math.floor(resultFaces.length / 3)})`
			)
		}
	}

	return { vertices: resultVertices, faces: resultFaces }
}


/**
 * Trace boundary edges into closed loops.
 */
function traceLoops(boundaryEdges: [number, number][]): number[][] {
	if (boundaryEdges.length === 0) return []

	// Build vertex → connected vertices adjacency
	const adj = new Map<number, number[]>()
	for (const [v1, v2] of boundaryEdges) {
		if (!adj.has(v1)) adj.set(v1, [])
		adj.get(v1)!.push(v2)
		if (!adj.has(v2)) adj.set(v2, [])
		adj.get(v2)!.push(v1)
	}

	// Edge usage tracker
	const used = new Set<string>()

	const loops: number[][] = []

	for (const [startA, startB] of boundaryEdges) {
		const key = edgeHash(startA, startB)
		if (used.has(key)) continue

		const loop: number[] = [startA, startB]
		used.add(key)

		let current = startB
		let prev = startA

		// Walk the loop
		let stuck = false
		while (current !== startA && !stuck) {
			const neighbors = adj.get(current) || []
			let next = -1
			for (const n of neighbors) {
				if (n === prev) continue
				const ek = edgeHash(current, n)
				if (used.has(ek)) continue
				next = n
				used.add(ek)
				break
			}
			if (next === -1) {
				stuck = true
				break
			}
			loop.push(next)
			prev = current
			current = next
		}

		// Remove the duplicate closing vertex if the loop closed
		if (!stuck && loop.length > 2 && loop[0] === loop[loop.length - 1]) {
			loop.pop()
		}

		if (loop.length >= 3) {
			loops.push(loop)
		}
	}

	return loops
}
