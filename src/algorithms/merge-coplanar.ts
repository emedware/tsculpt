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
export function mergeCoplanarFaces(
	vertices: Float32Array,
	faces: Uint32Array
): { vertices: Float32Array; faces: Uint32Array } {
	const faceCount = Math.floor(faces.length / 3)
	if (faceCount < 2) return { vertices, faces } // nothing to merge

	// ── Step 1: Group faces by quantized normal ──
	const groups = new Map<string, number[]>()
	const normals: ([number, number, number] | null)[] = []

	for (let fi = 0; fi < faceCount; fi++) {
		const i0 = faces[fi * 3]
		const i1 = faces[fi * 3 + 1]
		const i2 = faces[fi * 3 + 2]
		const n = faceNormal(vertices, i0, i1, i2)
		normals.push(n[0] === 0 && n[1] === 0 && n[2] === 0 ? null : n)
		if (!normals[fi]) continue // skip degenerate
		const key = normalKey(n[0], n[1], n[2])
		if (!groups.has(key)) groups.set(key, [])
		groups.get(key)!.push(fi)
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

	for (const [, faceList] of groups) {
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
		if (loops.length === 0) {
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

		// Project loops to 2D
		const projected2D: [number, number][][] = []
		for (const loop of loops) {
			// Use first vertex as origin
			const ox = vertices[loop[0] * 3]
			const oy = vertices[loop[0] * 3 + 1]
			const oz = vertices[loop[0] * 3 + 2]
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

		// Ensure outer loop is CCW (positive area), holes are CW (negative area)
		const orient2D: [number, number][][] = []
		const orient3D: number[][] = [] // corresponding 3D vertex indices
		for (let i = 0; i < projected2D.length; i++) {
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
				holeIndices.length > 1 ? holeIndices : undefined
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
