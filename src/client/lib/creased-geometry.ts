/**
 * Crease-aware preview shading preparation.
 *
 * An indexed BufferGeometry can carry only one normal per index, so a vertex
 * shared by a flat cap and a vertical wall gets a single averaged normal and
 * the cap shows radial shading patches. This module prepares *render-only*
 * geometry (positions may gain duplicated vertices, indices are remapped)
 * whose normals:
 *  - are angle-weighted averages of unit face normals within each group,
 *  - smooth across shared indexed edges whose face normals differ by less
 *    than {@link CREASE_CUTOFF_DEGREES},
 *  - break (split the vertex) at sharp edges of CREASE_CUTOFF_DEGREES or more.
 *
 * Grouping is per indexed vertex and per shared indexed edge — never by
 * position — so disconnected surfaces that merely coincide in space are not
 * blended. Corners on opposite sides of any crease (>= cutoff) shared edge
 * are never unified, even when a third face bridges them through smooth
 * edges at the same vertex; such a bridged component is dissolved into
 * per-corner groups at that vertex (the bridging smooth edges then also
 * split there). Source arrays are never mutated; when no vertex needs
 * splitting the original position/index buffers are reused by reference.
 */

export const CREASE_CUTOFF_DEGREES = 30

/** Finite normal used where no valid face contributes (isolated / degenerate-only vertices). */
const FALLBACK_NORMAL: readonly [number, number, number] = [0, 0, 1]

export interface PreparedCreasedGeometry {
	/** Render positions; identical to the input array when no splits were needed. */
	positions: Float32Array
	/** Render indices (private copy when splits occurred, otherwise the input array). */
	indices: Uint16Array | Uint32Array
	/** One unit normal per prepared vertex. */
	normals: Float32Array
	/** Prepared vertex count (source count plus duplicated crease vertices). */
	vertexCount: number
	/** How many extra vertices were created by splitting. */
	splitCount: number
}

type IndexArray = Uint16Array | Uint32Array

/**
 * Prepare crease-split, angle-weighted normals for an indexed mesh.
 * Triangle order, positions and winding are preserved.
 */
export function prepareCreasedGeometry(
	positions: Float32Array,
	indices: IndexArray,
	cutoffDegrees: number = CREASE_CUTOFF_DEGREES
): PreparedCreasedGeometry {
	const vertexCount = Math.floor(positions.length / 3)
	const faceCount = Math.floor(indices.length / 3)
	const cornerCount = faceCount * 3

	// --- Unit face normals; zero-area / out-of-bounds faces are invalid. ---
	const faceNormals = new Float64Array(faceCount * 3)
	const faceValid = new Uint8Array(faceCount)
	for (let face = 0; face < faceCount; face++) {
		const a = indices[face * 3]
		const b = indices[face * 3 + 1]
		const c = indices[face * 3 + 2]
		if (a >= vertexCount || b >= vertexCount || c >= vertexCount) continue
		const ax = positions[a * 3]
		const ay = positions[a * 3 + 1]
		const az = positions[a * 3 + 2]
		const ux = positions[b * 3] - ax
		const uy = positions[b * 3 + 1] - ay
		const uz = positions[b * 3 + 2] - az
		const vx = positions[c * 3] - ax
		const vy = positions[c * 3 + 1] - ay
		const vz = positions[c * 3 + 2] - az
		const nx = uy * vz - uz * vy
		const ny = uz * vx - ux * vz
		const nz = ux * vy - uy * vx
		const len = Math.hypot(nx, ny, nz)
		if (!Number.isFinite(len) || len === 0) continue
		faceValid[face] = 1
		faceNormals[face * 3] = nx / len
		faceNormals[face * 3 + 1] = ny / len
		faceNormals[face * 3 + 2] = nz / len
	}

	// --- Shared-edge map over valid faces: undirected edge -> incident faces. ---
	// Boundary edges (1 face) and non-manifold edges (>2 faces) are breaks.
	const edgeFaces = new Map<number, number[]>()
	const addEdge = (u: number, v: number, face: number) => {
		// Numeric key: exact while vertexCount^2 < 2^53 (vastly above any preview).
		const key = u < v ? u * vertexCount + v : v * vertexCount + u
		const list = edgeFaces.get(key)
		if (list) list.push(face)
		else edgeFaces.set(key, [face])
	}
	for (let face = 0; face < faceCount; face++) {
		if (!faceValid[face]) continue
		addEdge(indices[face * 3], indices[face * 3 + 1], face)
		addEdge(indices[face * 3 + 1], indices[face * 3 + 2], face)
		addEdge(indices[face * 3 + 2], indices[face * 3], face)
	}

	// --- Union-find over corners (face*3+slot). Two corners join when their
	// faces share an edge incident to their common vertex, that edge has
	// exactly two valid faces, and the face-normal angle is below the cutoff.
	const cosCutoff = Math.cos((cutoffDegrees * Math.PI) / 180)
	// Small epsilon so a mathematically exact cutoff still counts as a break
	// despite float32 coordinate rounding.
	const smoothDotThreshold = cosCutoff + 1e-6
	const parent = new Int32Array(Math.max(cornerCount, 1))
	for (let i = 0; i < cornerCount; i++) parent[i] = i
	const find = (x: number): number => {
		let root = x
		while (parent[root] !== root) root = parent[root]
		while (parent[x] !== root) {
			const next = parent[x]
			parent[x] = root
			x = next
		}
		return root
	}
	const union = (x: number, y: number) => {
		const rx = find(x)
		const ry = find(y)
		if (rx !== ry) parent[Math.max(rx, ry)] = Math.min(rx, ry)
	}
	const slotOf = (face: number, vertex: number): number => {
		for (let slot = 0; slot < 3; slot++) {
			if (indices[face * 3 + slot] === vertex) return slot
		}
		return -1
	}
	const sharedVertices = (f1: number, f2: number): number[] => {
		const out: number[] = []
		for (let s = 0; s < 3; s++) {
			const vert = indices[f1 * 3 + s]
			if (slotOf(f2, vert) >= 0 && !out.includes(vert)) out.push(vert)
		}
		return out
	}
	// Corner pairs separated by a crease / break edge that must never end up
	// in the same group: transitive smoothing through a third face at a
	// vertex could otherwise unify them (e.g. face normals stepping
	// 0° -> 12° -> 36° around a vertex: A-B and B-C are smooth, but the
	// A-C edge at 36° is a crease). Any smooth component containing such a
	// pair is dissolved into singletons below.
	const forbiddenPairs: [number, number][] = []
	for (const faces of edgeFaces.values()) {
		if (faces.length < 2) continue
		const isSmoothPair = (f1: number, f2: number): boolean => {
			if (faces.length !== 2) return false
			const dot =
				faceNormals[f1 * 3] * faceNormals[f2 * 3] +
				faceNormals[f1 * 3 + 1] * faceNormals[f2 * 3 + 1] +
				faceNormals[f1 * 3 + 2] * faceNormals[f2 * 3 + 2]
			return dot > smoothDotThreshold
		}
		for (let i = 0; i < faces.length; i++) {
			for (let j = i + 1; j < faces.length; j++) {
				const [f1, f2] = [faces[i], faces[j]]
				for (const vertex of sharedVertices(f1, f2)) {
					const s1 = slotOf(f1, vertex)
					const s2 = slotOf(f2, vertex)
					if (s1 < 0 || s2 < 0) continue
					if (isSmoothPair(f1, f2)) {
						union(f1 * 3 + s1, f2 * 3 + s2)
					} else {
						forbiddenPairs.push([f1 * 3 + s1, f2 * 3 + s2])
					}
				}
			}
		}
	}
	// Dissolve every smooth component that contains a forbidden pair.
	const dissolvedRoots = new Set<number>()
	for (const [a, b] of forbiddenPairs) {
		const ra = find(a)
		if (ra === find(b)) dissolvedRoots.add(ra)
	}
	// Group key per corner: the union-find root, or a unique negative key
	// for corners in a dissolved component (each stands alone at its vertex).
	const groupKeyOf = (corner: number): number => {
		const root = find(corner)
		return dissolvedRoots.has(root) ? -(corner + 1) : root
	}

	// --- Assign a prepared vertex id per (source vertex, group root), and
	// accumulate the angle-weighted normal sum per group. ---
	const cornerVertex = new Int32Array(cornerCount).fill(-1)
	const firstGroupSeen = new Set<number>() // source vertices whose first group claimed the original id
	const groupSum = new Map<number, [number, number, number]>() // root -> weighted sum
	const groupPreparedId = new Map<number, number>()
	let nextVertexId = vertexCount

	const cornerAngleAt = (face: number, slot: number): number => {
		const vertex = indices[face * 3 + slot]
		const px = positions[vertex * 3]
		const py = positions[vertex * 3 + 1]
		const pz = positions[vertex * 3 + 2]
		const o1 = indices[face * 3 + ((slot + 1) % 3)]
		const o2 = indices[face * 3 + ((slot + 2) % 3)]
		const ax = positions[o1 * 3] - px
		const ay = positions[o1 * 3 + 1] - py
		const az = positions[o1 * 3 + 2] - pz
		const bx = positions[o2 * 3] - px
		const by = positions[o2 * 3 + 1] - py
		const bz = positions[o2 * 3 + 2] - pz
		const la = Math.hypot(ax, ay, az)
		const lb = Math.hypot(bx, by, bz)
		if (la === 0 || lb === 0) return 0
		const dot = Math.min(1, Math.max(-1, (ax * bx + ay * by + az * bz) / (la * lb)))
		return Math.acos(dot)
	}

	for (let corner = 0; corner < cornerCount; corner++) {
		const face = Math.floor(corner / 3)
		const slot = corner - face * 3
		const sourceVertex = indices[corner]
		if (!faceValid[face] || sourceVertex >= vertexCount) {
			// Degenerate / invalid faces keep their original index; they
			// contribute no shading (they are invisible or out of range).
			cornerVertex[corner] = sourceVertex
			continue
		}
		const root = groupKeyOf(corner)
		let preparedId = groupPreparedId.get(root)
		if (preparedId === undefined) {
			if (!firstGroupSeen.has(sourceVertex)) {
				firstGroupSeen.add(sourceVertex)
				preparedId = sourceVertex
			} else {
				preparedId = nextVertexId++
			}
			groupPreparedId.set(root, preparedId)
			groupSum.set(root, [0, 0, 0])
		}
		cornerVertex[corner] = preparedId
		const angle = cornerAngleAt(face, slot)
		const sum = groupSum.get(root)!
		sum[0] += faceNormals[face * 3] * angle
		sum[1] += faceNormals[face * 3 + 1] * angle
		sum[2] += faceNormals[face * 3 + 2] * angle
	}
	const preparedVertexCount = nextVertexId
	const splitCount = preparedVertexCount - vertexCount

	// --- Normals per prepared vertex. ---
	const normals = new Float32Array(preparedVertexCount * 3)
	for (let i = 0; i < vertexCount; i++) {
		normals[i * 3] = FALLBACK_NORMAL[0]
		normals[i * 3 + 1] = FALLBACK_NORMAL[1]
		normals[i * 3 + 2] = FALLBACK_NORMAL[2]
	}
	for (let i = vertexCount; i < preparedVertexCount; i++) {
		normals[i * 3] = FALLBACK_NORMAL[0]
		normals[i * 3 + 1] = FALLBACK_NORMAL[1]
		normals[i * 3 + 2] = FALLBACK_NORMAL[2]
	}
	for (const [root, sum] of groupSum) {
		const preparedId = groupPreparedId.get(root)!
		const len = Math.hypot(sum[0], sum[1], sum[2])
		if (!(len > 1e-12) || !Number.isFinite(len)) continue // keep finite fallback
		normals[preparedId * 3] = sum[0] / len
		normals[preparedId * 3 + 1] = sum[1] / len
		normals[preparedId * 3 + 2] = sum[2] / len
	}

	// --- Positions / indices: reuse source buffers when nothing split. ---
	if (splitCount === 0) {
		return { positions, indices, normals, vertexCount: preparedVertexCount, splitCount }
	}
	const newPositions = new Float32Array(preparedVertexCount * 3)
	newPositions.set(positions.subarray(0, vertexCount * 3))
	// Fill duplicated positions via the corner that uses each new id.
	for (let corner = 0; corner < cornerCount; corner++) {
		const preparedId = cornerVertex[corner]
		if (preparedId >= vertexCount) {
			const sourceVertex = indices[corner]
			if (sourceVertex < vertexCount) {
				newPositions[preparedId * 3] = positions[sourceVertex * 3]
				newPositions[preparedId * 3 + 1] = positions[sourceVertex * 3 + 1]
				newPositions[preparedId * 3 + 2] = positions[sourceVertex * 3 + 2]
			}
		}
	}
	const widened = preparedVertexCount > 0xffff
	const newIndices: IndexArray = widened
		? new Uint32Array(indices.length)
		: indices instanceof Uint16Array
			? new Uint16Array(indices.length)
			: new Uint32Array(indices.length)
	for (let i = 0; i < indices.length; i++) {
		newIndices[i] = cornerVertex[i]
	}
	return {
		positions: newPositions,
		indices: newIndices,
		normals,
		vertexCount: preparedVertexCount,
		splitCount,
	}
}
