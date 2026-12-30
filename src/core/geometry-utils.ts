import earcut from 'earcut'
import { Box3, Vector3 as ThreeVector3 } from 'three'
import {
	type DiagnosticMode,
	normalizeDiagnosticMode,
	recordAutomaticDiagnostic,
} from './diagnostics'
import { copyMeshSelectionMetadata } from './selection-metadata'
import { AMesh, MeshBase, Vector3 } from './types'
import { Vector2 } from './types/bunches'
import { Contour, Polygon, Shape } from './types/contour'

/**
 * Printability status of a mesh.
 * - 'printable': watertight, manifold, consistently oriented, positive volume — ready for 3D printing
 * - 'not-watertight': at least one edge is shared by ≠2 faces — has holes
 * - 'non-manifold': at least one edge shared by >2 faces — self-intersections or flaps
 * - 'inconsistent-orientation': at least one pair of faces sharing an edge
 *   traverse it in the same direction (e.g. one reversed triangle in an
 *   otherwise closed cube) — detected locally and given precedence over the
 *   signed-volume check for an otherwise closed, manifold mesh (translating
 *   such a cube can flip its signed volume without changing the winding
 *   conflicts). Reported only for otherwise manifold meshes.
 * - 'degenerate': zero or negative volume, empty, or a face with an invalid
 *   index, a non-finite vertex coordinate, or zero area — flat or inside-out.
 *   Zero-area is judged scale-independently (collinearity of the face edges),
 *   so valid small triangles are not discarded by an absolute-area cutoff, and
 *   near-zero volume is judged relative to the mesh's bounding-box scale, so
 *   valid tiny closed solids are not discarded by an absolute-volume cutoff.
 *
 * Individual invalid/non-finite/zero-area faces are skipped for the
 * area/volume/edge totals and counted in {@link GeometryStats.issues}
 * diagnostics instead of being silently dropped. Self-intersecting
 * geometry (folded-over triangles that share no edges) is not exhaustively
 * detected.
 */
export type Printability =
	| 'printable'
	| 'not-watertight'
	| 'non-manifold'
	| 'inconsistent-orientation'
	| 'degenerate'

/**
 * Geometry statistics and analysis
 */
export interface GeometryStats {
	vertexCount: number
	faceCount: number
	boundingBox: {
		min: [number, number, number]
		max: [number, number, number]
		size: [number, number, number]
		center: [number, number, number]
	}
	surfaceArea: number
	/** Signed volume before absolute-value display; negative means inside-out winding. */
	signedVolume: number
	volume: number
	hasNormals: boolean
	hasUVs: boolean
	isWatertight: boolean
	isManifold: boolean
	/** High-level printability assessment */
	printability: Printability
	/** Number of boundary edges (edges shared by only 1 face — holes) */
	boundaryEdges: number
	/** Number of non-manifold edges (edges shared by >2 faces) */
	nonManifoldEdges: number
	/**
	 * Local winding consistency: for every undirected edge shared by exactly
	 * two faces, the faces must traverse it in opposite directions. Boundary
	 * (single-face) edges cannot disagree, and edges shared by >2 faces are
	 * already reported as non-manifold, so neither affects this flag.
	 */
	isConsistentOrientation: boolean
	/** Number of edges shared by exactly two faces in the same direction. */
	inconsistentOrientationEdges: number
	/** Number of faces with zero area (collinear or repeated vertices). */
	degenerateFaces: number
	/** Number of faces referencing a vertex index outside `vectors`. */
	invalidIndices: number
	/** Number of vertices with a non-finite (NaN/Infinity) coordinate. */
	nonFiniteVertices: number
	/**
	 * Human-readable diagnostics for every failed check, most severe first.
	 * Empty for a printable mesh. Faces counted in `invalidIndices`,
	 * `nonFiniteVertices`, or `degenerateFaces` are excluded from the
	 * area/volume/edge totals above.
	 */
	issues: string[]
}
export interface AnalyzeOptions {
	/** Diagnostic mode for automatic findings. Default `'auto'`. */
	diagnostics?: DiagnosticMode
}

/**
 * Calculate comprehensive geometry statistics
 */
export function analyzeGeometry(mesh: AMesh, options: AnalyzeOptions = {}): GeometryStats {
	const diagnosticsMode = normalizeDiagnosticMode(options.diagnostics)
	// Capture both arrays once: a `TypedMesh` getter materializes the whole
	// vertex/face array on every access, so re-reading inside the face loop
	// would scale as faces × vertices.
	const faces = mesh.faces
	const vectors = mesh.vectors
	// Basic counts
	const vertexCount = vectors.length
	const faceCount = faces.length

	// Bounding box
	const bbox = new Box3()
	let nonFiniteVertices = 0
	for (const v of vectors) {
		if (![v[0], v[1], v[2]].every(Number.isFinite)) {
			nonFiniteVertices++
			continue
		}
		bbox.expandByPoint(new ThreeVector3(v[0], v[1], v[2]))
	}

	const min = bbox.min
	const max = bbox.max
	const size = bbox.getSize(new ThreeVector3())
	const center = bbox.getCenter(new ThreeVector3())

	// Vertex/index sanity: faces that cannot be trusted are counted and
	// excluded below instead of being silently skipped (previously only a
	// `>= vc` check, which let negative/non-integer indices and non-finite
	// coordinates through).
	const vc = vectors.length
	let invalidIndices = 0
	let degenerateFaces = 0
	const validFaces: (readonly number[])[] = []
	let surfaceArea = 0
	let volume = 0
	for (const face of faces) {
		const [a, b, c] = face
		if (![a, b, c].every((i) => Number.isInteger(i) && i >= 0 && i < vc)) {
			invalidIndices++
			continue
		}
		const [v1, v2, v3] = [vectors[a], vectors[b], vectors[c]]
		if (
			![v1, v2, v3].every(
				(v) => Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2])
			)
		)
			continue

		const edge1 = [v2[0] - v1[0], v2[1] - v1[1], v2[2] - v1[2]]
		const edge2 = [v3[0] - v1[0], v3[1] - v1[1], v3[2] - v1[2]]
		const cross = [
			edge1[1] * edge2[2] - edge1[2] * edge2[1],
			edge1[2] * edge2[0] - edge1[0] * edge2[2],
			edge1[0] * edge2[1] - edge1[1] * edge2[0],
		]
		const doubleArea = Math.hypot(cross[0], cross[1], cross[2])
		if (doubleArea === 0) {
			degenerateFaces++
			continue
		}
		validFaces.push(face)
		surfaceArea += doubleArea / 2

		// Signed volume of tetrahedron
		const det =
			v1[0] * (v2[1] * v3[2] - v2[2] * v3[1]) +
			v1[1] * (v2[2] * v3[0] - v2[0] * v3[2]) +
			v1[2] * (v2[0] * v3[1] - v2[1] * v3[0])
		volume += det / 6
	}

	// Edge counts (undirected) for watertight/manifold, plus directed
	// traversals so a shared edge seen twice in the same direction —
	// i.e. one face reversed relative to its neighbour — is caught even
	// when the total signed volume stays positive.
	const edgeMap = new Map<string, number>()
	const directedEdgeMap = new Map<string, number>()
	for (const face of validFaces) {
		for (let i = 0; i < 3; i++) {
			const from = face[i]
			const to = face[(i + 1) % 3]
			const edge = `${Math.min(from, to)}-${Math.max(from, to)}`
			edgeMap.set(edge, (edgeMap.get(edge) || 0) + 1)
			const directed = `${from}->${to}`
			directedEdgeMap.set(directed, (directedEdgeMap.get(directed) || 0) + 1)
		}
	}

	const edgeCounts = Array.from(edgeMap.values())
	const isWatertight = validFaces.length > 0 && edgeCounts.every((count) => count === 2)
	const isManifold = edgeCounts.every((count) => count <= 2)
	const boundaryEdges = edgeCounts.filter((count) => count === 1).length
	const nonManifoldEdges = edgeCounts.filter((count) => count > 2).length

	let inconsistentOrientationEdges = 0
	for (const [directed, count] of directedEdgeMap) {
		if (count < 2) continue
		const [from, to] = directed.split('->').map(Number)
		const opposite = directedEdgeMap.get(`${to}->${from}`) ?? 0
		// Only edges shared by exactly two faces can be winding conflicts.
		// Non-manifold edges (>2 traversals, e.g. twice forward + once
		// backward) are reported via `nonManifoldEdges` instead.
		if (count + opposite !== 2) continue
		// Both traversals in the same direction means the neighbouring
		// faces disagree on winding (one is reversed).
		if (opposite < count) inconsistentOrientationEdges++
	}
	const isConsistentOrientation = inconsistentOrientationEdges === 0

	// For a closed, consistently oriented mesh signed volume is
	// translation invariant, so recompute it relative to the first valid
	// vertex: the origin-relative sum above cancels catastrophically
	// when all coordinates are large (e.g. a small solid at 3e6), and
	// can report wrong magnitudes or even the wrong sign. Open meshes
	// keep the origin-relative convention.
	let signedVolume = volume
	if (isWatertight && isManifold && isConsistentOrientation && validFaces.length > 0) {
		const ref = vectors[validFaces[0][0]]
		let relativeVolume = 0
		for (const face of validFaces) {
			const v1 = vectors[face[0]]
			const v2 = vectors[face[1]]
			const v3 = vectors[face[2]]
			const a = [v1[0] - ref[0], v1[1] - ref[1], v1[2] - ref[2]]
			const b = [v2[0] - ref[0], v2[1] - ref[1], v2[2] - ref[2]]
			const c = [v3[0] - ref[0], v3[1] - ref[1], v3[2] - ref[2]]
			relativeVolume +=
				(a[0] * (b[1] * c[2] - b[2] * c[1]) +
					a[1] * (b[2] * c[0] - b[0] * c[2]) +
					a[2] * (b[0] * c[1] - b[1] * c[0])) /
				6
		}
		signedVolume = relativeVolume
	}
	const absVolume = Math.abs(signedVolume)
	// Near-zero volume is scale-relative: a solid's volume scales with its
	// extent cubed, so a tiny-but-valid closed solid (volume ≈ side³) must not
	// be rejected by an absolute cutoff (e.g. a 1e-7 cube has volume 1e-21).
	const extent = Math.max(size.x, size.y, size.z)
	const volumeTolerance = (extent > 0 ? extent ** 3 : 1) * 1e-12
	const nearZeroVolume = absVolume < volumeTolerance
	const hasInvalidData = invalidIndices > 0 || nonFiniteVertices > 0 || degenerateFaces > 0
	const issues: string[] = []
	if (invalidIndices > 0)
		issues.push(
			`invalid vertex indices: ${invalidIndices} face(s) reference an out-of-range vertex`
		)
	if (nonFiniteVertices > 0)
		issues.push(`non-finite vertex coordinates: ${nonFiniteVertices} vertex(es)`)
	if (degenerateFaces > 0) issues.push(`zero-area (degenerate) faces: ${degenerateFaces} face(s)`)
	const hasWindingConflict = isManifold && isWatertight && !isConsistentOrientation
	const invalidTotals = !Number.isFinite(signedVolume) || !Number.isFinite(surfaceArea)
	if (invalidTotals) issues.push('surface area or signed volume exceeds numeric range')
	if (!validFaces.length) issues.push('mesh contains no valid faces')
	else if (!hasWindingConflict && nearZeroVolume) issues.push('zero or near-zero volume')
	if (!hasInvalidData && isWatertight && isConsistentOrientation && signedVolume < 0)
		issues.push('negative signed volume (mesh appears inside-out)')
	else if (!hasWindingConflict && signedVolume < 0) issues.push('negative signed volume')
	if (!isManifold)
		issues.push(`non-manifold edges: ${nonManifoldEdges} edge(s) shared by more than 2 faces`)
	if (!isConsistentOrientation)
		issues.push(
			`inconsistent orientation: ${inconsistentOrientationEdges} edge(s) traversed in the same direction by neighbouring faces`
		)
	if (boundaryEdges > 0) issues.push(`not watertight: ${boundaryEdges} boundary edge(s)`)

	let printability: Printability
	// Local winding conflicts take precedence over the (origin-dependent)
	// signed-volume check for an otherwise closed, manifold mesh:
	// translating the same reversed-face cube can flip its signed volume
	// negative, but the diagnosis must stay "inconsistent orientation",
	// not "inside-out". A consistently wound mesh with negative volume
	// (fully inside-out) still reports 'degenerate' below.
	if (hasInvalidData || invalidTotals || validFaces.length === 0) {
		printability = 'degenerate'
	} else if (hasWindingConflict) {
		printability = 'inconsistent-orientation'
	} else if (signedVolume < 0 || nearZeroVolume) {
		printability = 'degenerate'
	} else if (!isManifold) {
		printability = 'non-manifold'
	} else if (!isWatertight) {
		printability = 'not-watertight'
	} else {
		printability = 'printable'
	}

	const stats: GeometryStats = {
		vertexCount,
		faceCount,
		boundingBox: {
			min: [min.x, min.y, min.z],
			max: [max.x, max.y, max.z],
			size: [size.x, size.y, size.z],
			center: [center.x, center.y, center.z],
		},
		surfaceArea,
		signedVolume,
		volume: absVolume,
		hasNormals: false, // Your mesh format doesn't store normals
		hasUVs: false, // Your mesh format doesn't store UVs
		isWatertight,
		isManifold,
		printability,
		boundaryEdges,
		nonManifoldEdges,
		isConsistentOrientation,
		inconsistentOrientationEdges,
		degenerateFaces,
		invalidIndices,
		nonFiniteVertices,
		issues,
	}
	if (printability !== 'printable' || issues.length > 0) {
		recordAutomaticDiagnostic(diagnosticsMode, {
			severity: 'error',
			code: 'mesh-invalid',
			source: 'mesh-validation',
			message: `mesh validation: ${printability}${issues.length ? ` (${issues.join('; ')})` : ''}`,
			details: {
				printability,
				issues: [...issues],
				boundaryEdges,
				nonManifoldEdges,
				inconsistentOrientationEdges,
				degenerateFaces,
				invalidIndices,
				nonFiniteVertices,
			},
		})
	}
	return stats
}

// ---------------------------------------------------------------------------
// Mesh normals (on-demand; not stored on the mesh)
// ---------------------------------------------------------------------------

/**
 * Un-normalized cross product `(v1 − v0) × (v2 − v0)` for one face, whose
 * magnitude is twice the face area and whose direction follows the winding.
 * Returns `null` for faces that cannot yield a reliable normal: an invalid
 * (non-integer / out-of-range) index, a missing or non-finite vertex, or a
 * non-finite cross product (coordinate overflow).
 */
function faceCross(
	face: readonly number[],
	vectors: readonly Vector3[]
): [number, number, number] | null {
	const [a, b, c] = face
	if (![a, b, c].every((i) => Number.isInteger(i) && i >= 0 && i < vectors.length)) return null
	const v0 = vectors[a]
	const v1 = vectors[b]
	const v2 = vectors[c]
	if (
		![v0, v1, v2].every(
			(v) => v && Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2])
		)
	)
		return null
	const e1x = v1[0] - v0[0]
	const e1y = v1[1] - v0[1]
	const e1z = v1[2] - v0[2]
	const e2x = v2[0] - v0[0]
	const e2y = v2[1] - v0[1]
	const e2z = v2[2] - v0[2]
	const cross: [number, number, number] = [
		e1y * e2z - e1z * e2y,
		e1z * e2x - e1x * e2z,
		e1x * e2y - e1y * e2x,
	]
	return cross.every(Number.isFinite) ? cross : null
}

/**
 * Normalize by first scaling out the largest component, so very small or
 * very large (but finite) crosses still produce a unit vector instead of
 * under-/overflowing. Zero or non-finite input yields the zero vector.
 */
function normalizedNormal(cross: readonly [number, number, number]): Vector3 {
	const scale = Math.max(Math.abs(cross[0]), Math.abs(cross[1]), Math.abs(cross[2]))
	if (!(scale > 0) || !Number.isFinite(scale)) return new Vector3(0, 0, 0)
	const sx = cross[0] / scale
	const sy = cross[1] / scale
	const sz = cross[2] / scale
	const length = Math.hypot(sx, sy, sz)
	if (!(length > 0) || !Number.isFinite(length)) return new Vector3(0, 0, 0)
	// `-0` → `0` so exact-equality consumers see plain zeros.
	const nz = (v: number) => (v === 0 ? 0 : v)
	return new Vector3(nz(sx / length), nz(sy / length), nz(sz / length))
}

/**
 * One unit normal per face, aligned with face order and oriented by the
 * winding (right-hand rule): `normalize((v1 − v0) × (v2 − v0))`. Degenerate
 * (zero-area) faces, faces with invalid indices, and faces referencing
 * non-finite coordinates yield the zero vector instead of throwing or
 * producing NaN.
 */
export function faceNormals(mesh: AMesh): Vector3[] {
	// Capture once: a `TypedMesh` getter rebuilds its vertex array per access.
	const faces = mesh.faces
	const vectors = mesh.vectors
	return faces.map((face) => {
		const cross = faceCross(face, vectors)
		return cross ? normalizedNormal(cross) : new Vector3(0, 0, 0)
	})
}

/**
 * One unit normal per vertex: the normalized area-weighted sum of the
 * un-normalized crosses of incident faces (magnitude = 2×area, so larger
 * faces weigh more without an extra area division), accumulated per face.
 * Vertices with no incident valid faces, or whose incident crosses cancel
 * to zero, yield the zero vector. Invalid/non-finite faces are skipped, so
 * the result never contains NaN. Sharp edges are averaged across — crease
 * splitting is out of scope.
 */
export function vertexNormals(mesh: AMesh): Vector3[] {
	// Capture once: a `TypedMesh` getter rebuilds its vertex array per access.
	const faces = mesh.faces
	const vectors = mesh.vectors
	const accumulated: [number, number, number][] = vectors.map(() => [0, 0, 0])
	for (const face of faces) {
		const cross = faceCross(face, vectors)
		if (!cross) continue
		for (const index of face) {
			const sum = accumulated[index]
			if (!sum) continue
			sum[0] += cross[0]
			sum[1] += cross[1]
			sum[2] += cross[2]
		}
	}
	return accumulated.map((sum) => normalizedNormal(sum))
}

// ---------------------------------------------------------------------------
// Laplacian mesh smoothing
// ---------------------------------------------------------------------------

export type MeshSmoothBoundary = 'fixed' | 'smooth'

export interface MeshSmoothOptions {
	/** Blend toward the neighbour average: finite number in `[0, 1]` (default `0.5`). */
	factor?: number
	/** Number of smoothing passes: non-negative integer (default `1`). */
	iterations?: number
	/**
	 * Boundary vertices are incident to an edge shared by exactly one face.
	 * `'fixed'` (default) leaves them untouched; `'smooth'` moves them using
	 * their existing neighbours.
	 */
	boundary?: MeshSmoothBoundary
}

/**
 * Laplacian smoothing: each iteration moves every (non-fixed) vertex toward
 * the average of its edge-connected neighbours,
 * `p' = p + factor · (avg(neighbours) − p)`, computed simultaneously from
 * the previous iteration. Vertices with no neighbours are unchanged.
 *
 * Face topology is preserved unconditionally — the returned mesh has the
 * same vertex count/order and the same face index list as the input, for
 * any `factor`/`iterations`, even when smoothed vertices collapse onto
 * each other (they become geometrically degenerate but stay distinct
 * indices; the result is built without `MeshBase` epsilon deduplication).
 * The input mesh is never mutated. On closed solids Laplacian smoothing
 * shrinks the mesh — every vertex is interior — which
 * `factor`/`iterations` control; volume-preserving
 * Taubin smoothing is out of scope. Non-manifold input is smoothed over its
 * existing neighbours without repairing topology; malformed faces with
 * invalid or repeated vertex indices are ignored for adjacency/boundary
 * detection and passed through unchanged.
 */
export function smoothMesh(mesh: AMesh, options: MeshSmoothOptions = {}): MeshBase {
	const factor = options.factor ?? 0.5
	const iterations = options.iterations ?? 1
	const boundary = options.boundary ?? 'fixed'
	if (!Number.isFinite(factor) || factor < 0 || factor > 1)
		throw new Error(`smooth factor must be a finite number in [0, 1] (got ${factor})`)
	if (!Number.isInteger(iterations) || iterations < 0)
		throw new Error(`smooth iterations must be a non-negative integer (got ${iterations})`)
	if (boundary !== 'fixed' && boundary !== 'smooth')
		throw new Error(`smooth boundary must be 'fixed' or 'smooth' (got ${String(boundary)})`)

	const faces = mesh.faces.map((f) => [...f] as Numbers3)
	let positions: [number, number, number][] = mesh.vectors.map(
		(v) => [v[0], v[1], v[2]] as [number, number, number]
	)
	if (iterations === 0 || factor === 0)
		return MeshBase.preservingTopology(
			faces,
			positions.map((p) => new Vector3(p[0], p[1], p[2]))
		)

	// Vertex adjacency and boundary detection from edge-connected faces.
	// Faces with invalid indices or repeated indices (malformed/degenerate)
	// are ignored for adjacency and boundary detection (topology is still
	// passed through unchanged to the result).
	const neighbours: Set<number>[] = positions.map(() => new Set<number>())
	const wellFormedFaces = faces.filter(
		(face) =>
			face.every((i) => Number.isInteger(i) && i >= 0 && i < positions.length) &&
			face[0] !== face[1] &&
			face[1] !== face[2] &&
			face[0] !== face[2]
	)
	const edgeCounts = buildEdgeMap(wellFormedFaces)
	const boundaryVertices = new Set<number>()
	for (const [edge, count] of edgeCounts) {
		if (count !== 1) continue
		const [a, b] = edge.split('-').map(Number)
		boundaryVertices.add(a)
		boundaryVertices.add(b)
	}
	for (const face of wellFormedFaces) {
		for (let i = 0; i < 3; i++) {
			const a = face[i]
			const b = face[(i + 1) % 3]
			neighbours[a]?.add(b)
			neighbours[b]?.add(a)
		}
	}

	for (let iteration = 0; iteration < iterations; iteration++) {
		const next = positions.map((p, i) => {
			const neighboursOf = neighbours[i]
			if (!neighboursOf || neighboursOf.size === 0) return p
			if (boundary === 'fixed' && boundaryVertices.has(i)) return p
			let ax = 0
			let ay = 0
			let az = 0
			for (const n of neighboursOf) {
				ax += positions[n][0]
				ay += positions[n][1]
				az += positions[n][2]
			}
			const count = neighboursOf.size
			return [
				p[0] + factor * (ax / count - p[0]),
				p[1] + factor * (ay / count - p[1]),
				p[2] + factor * (az / count - p[2]),
			] as [number, number, number]
		})
		positions = next
	}

	return MeshBase.preservingTopology(
		faces,
		positions.map((p) => new Vector3(p[0], p[1], p[2]))
	)
}

// ---------------------------------------------------------------------------
// Mesh section (plane cross-section)
// ---------------------------------------------------------------------------

function polygonSignedArea2D(points: readonly (readonly [number, number])[]): number {
	let twice = 0
	for (let i = 0; i < points.length; i++) {
		const [x1, y1] = points[i]
		const [x2, y2] = points[(i + 1) % points.length]
		twice += x1 * y2 - x2 * y1
	}
	return twice / 2
}

function pointSegmentDistance2D(
	point: readonly [number, number],
	a: readonly [number, number],
	b: readonly [number, number]
): number {
	const dx = b[0] - a[0]
	const dy = b[1] - a[1]
	const lengthSq = dx * dx + dy * dy
	if (lengthSq === 0) return Math.hypot(point[0] - a[0], point[1] - a[1])
	const t = Math.min(1, Math.max(0, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / lengthSq))
	return Math.hypot(point[0] - (a[0] + t * dx), point[1] - (a[1] + t * dy))
}

/**
 * Locate `point` relative to a closed polygon: `'boundary'` when it lies
 * within `tolerance` of any edge (checked first, so a vertex shared by two
 * touching loops is never classified as inside), otherwise `'inside'` or
 * `'outside'` by the even-odd ray cast.
 */
function locatePointInPolygon2D(
	point: readonly [number, number],
	polygon: readonly (readonly [number, number])[],
	tolerance: number
): 'inside' | 'outside' | 'boundary' {
	for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
		if (pointSegmentDistance2D(point, polygon[j], polygon[i]) <= tolerance) return 'boundary'
	}
	let inside = false
	for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
		const [xi, yi] = polygon[i]
		const [xj, yj] = polygon[j]
		if (
			yi > point[1] !== yj > point[1] &&
			point[0] < ((xj - xi) * (point[1] - yi)) / (yj - yi) + xi
		)
			inside = !inside
	}
	return inside ? 'inside' : 'outside'
}

/**
 * Whether `candidate` is nested inside `container` (so it will become a hole
 * or an island). Tests every vertex and edge midpoint of `candidate` against
 * `container` with a boundary-aware classifier: any sample strictly outside
 * means the loops are disjoint, and at least one sample must be strictly
 * inside (a loop lying wholly on the container's boundary is not nested).
 * Testing every boundary sample avoids the single-shared-point
 * misclassification where two loops touching at one point (e.g. two cubes
 * sharing an edge, sectioned by a plane) were treated as one containing the
 * other and collapsed into one shape with an equal-area hole.
 */
function loopInsideLoop2D(
	candidate: readonly (readonly [number, number])[],
	container: readonly (readonly [number, number])[],
	tolerance: number
): boolean {
	let strictlyInside = false
	const classify = (point: readonly [number, number]) => {
		const location = locatePointInPolygon2D(point, container, tolerance)
		if (location === 'outside') return false
		if (location === 'inside') strictlyInside = true
		return true
	}
	for (let i = 0; i < candidate.length; i++) {
		const a = candidate[i]
		const b = candidate[(i + 1) % candidate.length]
		if (!classify(a)) return false
		if (!classify([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2])) return false
	}
	return strictlyInside
}

/** Remove points lying on the straight segment between their neighbours. */
function removeCollinear2D(points: [number, number][], tolerance: number): [number, number][] {
	let result = points
	let changed = true
	while (changed && result.length > 3) {
		changed = false
		const kept: [number, number][] = []
		for (let i = 0; i < result.length; i++) {
			const prev = result[(i - 1 + result.length) % result.length]
			const cur = result[i]
			const next = result[(i + 1) % result.length]
			const ax = cur[0] - prev[0]
			const ay = cur[1] - prev[1]
			const bx = next[0] - cur[0]
			const by = next[1] - cur[1]
			const cross = ax * by - ay * bx
			const dot = ax * bx + ay * by
			const scale = Math.max(Math.hypot(ax, ay), Math.hypot(bx, by))
			if (dot > 0 && Math.abs(cross) <= tolerance * scale) {
				changed = true
				continue
			}
			kept.push(cur)
		}
		if (kept.length >= 3) result = kept
		else break
	}
	return result
}

/**
 * Intersect a mesh with the plane through `origin` (default origin) with the
 * given `normal`, returning the closed cross-section loops as a 2D `Contour`
 * in a deterministic plane frame: `u` is the axis least parallel to the
 * (normalized) normal projected into the plane, `v = n × u`, and a 3D point
 * `p` maps to `((p − origin)·u, (p − origin)·v)`. Loops contained in another
 * loop become holes (outer CCW, holes CW); disjoint loops become separate
 * shapes, and loops touching only at shared points are treated as separate
 * shapes rather than holes. Coplanar faces emit no degenerate segments, and
 * open chains from non-watertight meshes are silently omitted, so the result
 * may be an empty contour. A zero or non-finite normal (or origin) throws.
 * The result never contains NaN vertices, and every loop has at least 3
 * vertices.
 */
export function sectionMesh(
	mesh: AMesh,
	normal: Vector3,
	origin: Vector3 = new Vector3(0, 0, 0)
): Contour {
	if (![...normal].every(Number.isFinite))
		throw new Error('section normal must have finite components')
	if (![...origin].every(Number.isFinite))
		throw new Error('section origin must have finite components')
	const normalScale = Math.max(Math.abs(normal[0]), Math.abs(normal[1]), Math.abs(normal[2]))
	if (normalScale === 0) throw new Error('section normal must be a non-zero vector')
	const scaledNormal = [normal[0] / normalScale, normal[1] / normalScale, normal[2] / normalScale]
	const normalLength = Math.hypot(...scaledNormal)
	const n: [number, number, number] = scaledNormal.map((c) => c / normalLength) as [
		number,
		number,
		number,
	]

	// Deterministic 2D frame: reference axis least parallel to the normal
	// (smallest |dot| with x/y/z, ties resolved x → y → z).
	const axes: [number, number, number][] = [
		[1, 0, 0],
		[0, 1, 0],
		[0, 0, 1],
	]
	let ref = axes[0]
	let refDot = Math.abs(n[0])
	for (let i = 1; i < 3; i++) {
		const dot = Math.abs(n[i])
		if (dot < refDot) {
			refDot = dot
			ref = axes[i]
		}
	}
	const refAlongNormal = ref[0] * n[0] + ref[1] * n[1] + ref[2] * n[2]
	const uRaw: [number, number, number] = [
		ref[0] - refAlongNormal * n[0],
		ref[1] - refAlongNormal * n[1],
		ref[2] - refAlongNormal * n[2],
	]
	const uLength = Math.hypot(...uRaw)
	const u: [number, number, number] = uRaw.map((c) => c / uLength) as [number, number, number]
	const v: [number, number, number] = [
		n[1] * u[2] - n[2] * u[1],
		n[2] * u[0] - n[0] * u[2],
		n[0] * u[1] - n[1] * u[0],
	]
	const to2D = (p: readonly number[]): [number, number] => {
		const dx = p[0] - origin[0]
		const dy = p[1] - origin[1]
		const dz = p[2] - origin[2]
		return [dx * u[0] + dy * u[1] + dz * u[2], dx * v[0] + dy * v[1] + dz * v[2]]
	}

	// Capture both arrays once: a `TypedMesh` getter rebuilds its vertex
	// array on every access, which would make sectioning scale as
	// faces × vertices.
	const faces = mesh.faces
	const vectors = mesh.vectors
	// Scale-relative tolerances from the finite-vertex bounding-box diagonal.
	let minX = Number.POSITIVE_INFINITY
	let minY = Number.POSITIVE_INFINITY
	let minZ = Number.POSITIVE_INFINITY
	let maxX = Number.NEGATIVE_INFINITY
	let maxY = Number.NEGATIVE_INFINITY
	let maxZ = Number.NEGATIVE_INFINITY
	for (const p of vectors) {
		if (!Number.isFinite(p[0]) || !Number.isFinite(p[1]) || !Number.isFinite(p[2])) continue
		minX = Math.min(minX, p[0])
		minY = Math.min(minY, p[1])
		minZ = Math.min(minZ, p[2])
		maxX = Math.max(maxX, p[0])
		maxY = Math.max(maxY, p[1])
		maxZ = Math.max(maxZ, p[2])
	}
	if (!Number.isFinite(minX)) return new Contour()
	const diagonal = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ)
	if (!(diagonal > 0)) return new Contour()
	const eps = diagonal * 1e-9
	const weldTol = diagonal * 1e-7

	// Welded 2D endpoints, indexed through a tolerance grid (neighbouring
	// cells are searched so points near a cell boundary still merge).
	//
	// Cell indices are computed in coordinates local to the first welded
	// point, and the neighbour scan iterates a fixed offset list. A distant
	// plane origin (e.g. x = 1e20) otherwise yields a cell index beyond the
	// exact-integer range, where `cx + 1 === cx` and the scan never ends.
	const nodes: [number, number][] = []
	const grid = new Map<string, number[]>()
	let localOriginX = 0
	let localOriginY = 0
	let hasLocalOrigin = false
	const neighbourOffsets: readonly [number, number][] = [
		[-1, -1],
		[-1, 0],
		[-1, 1],
		[0, -1],
		[0, 0],
		[0, 1],
		[1, -1],
		[1, 0],
		[1, 1],
	]
	const weld = (point: [number, number]): number => {
		if (!hasLocalOrigin) {
			localOriginX = point[0]
			localOriginY = point[1]
			hasLocalOrigin = true
		}
		const cx = Math.floor((point[0] - localOriginX) / weldTol)
		const cy = Math.floor((point[1] - localOriginY) / weldTol)
		for (const [ox, oy] of neighbourOffsets) {
			for (const id of grid.get(`${cx + ox}:${cy + oy}`) ?? []) {
				const existing = nodes[id]
				if (Math.hypot(existing[0] - point[0], existing[1] - point[1]) <= weldTol) return id
			}
		}
		const id = nodes.length
		nodes.push(point)
		const key = `${cx}:${cy}`
		const cell = grid.get(key)
		if (cell) cell.push(id)
		else grid.set(key, [id])
		return id
	}

	const segmentKey = (a: number, b: number) => (a < b ? `${a}:${b}` : `${b}:${a}`)
	const segments = new Map<string, [number, number]>()
	// Winding-following direction per segment (see addSegment call site).
	const directedSegments = new Map<string, [number, number]>()
	const addSegment = (a: number, b: number, from: number, to: number) => {
		if (a === b) return
		const key = segmentKey(a, b)
		if (!segments.has(key)) {
			segments.set(key, a < b ? [a, b] : [b, a])
			directedSegments.set(key, [from, to])
		}
	}

	for (const face of faces) {
		const indices = [face[0], face[1], face[2]]
		if (!indices.every((i) => Number.isInteger(i) && i >= 0 && i < vectors.length)) continue
		const verts = indices.map((i) => vectors[i])
		if (
			!verts.every(
				(p) => p && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(p[2])
			)
		)
			continue
		const distances = verts.map((p) => {
			const d = (p[0] - origin[0]) * n[0] + (p[1] - origin[1]) * n[1] + (p[2] - origin[2]) * n[2]
			return Math.abs(d) <= eps ? 0 : d
		})
		const signs = distances.map((d) => (d > 0 ? 1 : d < 0 ? -1 : 0))
		// Entirely on one side, or entirely coplanar: no segment. A single
		// on-plane vertex touching from one side yields only one candidate
		// point below and likewise emits nothing.
		if (signs.every((s) => s >= 0) && !signs.some((s) => s > 0)) continue
		if (signs.every((s) => s <= 0) && !signs.some((s) => s < 0)) continue
		if (signs.every((s) => s > 0) || signs.every((s) => s < 0)) continue

		const candidates: [number, number, number][] = []
		for (let i = 0; i < 3; i++) {
			if (distances[i] === 0) candidates.push([verts[i][0], verts[i][1], verts[i][2]])
		}
		for (let i = 0; i < 3; i++) {
			const j = (i + 1) % 3
			if (signs[i] * signs[j] < 0) {
				const t = distances[i] / (distances[i] - distances[j])
				candidates.push([
					verts[i][0] + t * (verts[j][0] - verts[i][0]),
					verts[i][1] + t * (verts[j][1] - verts[i][1]),
					verts[i][2] + t * (verts[j][2] - verts[i][2]),
				])
			}
		}
		const ids: number[] = []
		for (const candidate of candidates) {
			const point2 = to2D(candidate)
			if (!Number.isFinite(point2[0]) || !Number.isFinite(point2[1])) continue
			const id = weld(point2)
			if (!ids.includes(id)) ids.push(id)
		}
		if (ids.length >= 2) {
			// Direction from triangle winding: the intersection line runs
			// along n × m (m = triangle normal), so order the endpoints
			// to follow that direction (consistent CCW for an outward-
			// wound solid w.r.t. n, CW for a reversed/inner solid).
			const e1: [number, number, number] = [
				verts[1][0] - verts[0][0],
				verts[1][1] - verts[0][1],
				verts[1][2] - verts[0][2],
			]
			const e2: [number, number, number] = [
				verts[2][0] - verts[0][0],
				verts[2][1] - verts[0][1],
				verts[2][2] - verts[0][2],
			]
			const m: [number, number, number] = [
				e1[1] * e2[2] - e1[2] * e2[1],
				e1[2] * e2[0] - e1[0] * e2[2],
				e1[0] * e2[1] - e1[1] * e2[0],
			]
			const d: [number, number, number] = [
				n[1] * m[2] - n[2] * m[1],
				n[2] * m[0] - n[0] * m[2],
				n[0] * m[1] - n[1] * m[0],
			]
			const d2: [number, number] = [
				d[0] * u[0] + d[1] * u[1] + d[2] * u[2],
				d[0] * v[0] + d[1] * v[1] + d[2] * v[2],
			]
			const nodeA = nodes[ids[0]]
			const nodeB = nodes[ids[1]]
			const along = (nodeB[0] - nodeA[0]) * d2[0] + (nodeB[1] - nodeA[1]) * d2[1]
			if (along < 0) addSegment(ids[0], ids[1], ids[1], ids[0])
			else addSegment(ids[0], ids[1], ids[0], ids[1])
		}
	}

	// Chain segments into loops; open chains are dropped.
	//
	// Greedy first-neighbour chaining is unsafe at degree > 2 nodes: an open
	// chain sharing a node with a closed loop can be followed off the loop and
	// cause the loop to be discarded. Instead, first isolate open chains by
	// iteratively pruning degree-1 endpoints (a dangling flap attached to a
	// loop prunes away, restoring the loop node to degree 2), then extract
	// each remaining simple cycle with a backtracking search that follows
	// the winding-directed continuation first and backtracks out of dead
	// branches without consuming their edges.
	const adjacency = new Map<number, Set<number>>()
	for (const [a, b] of segments.values()) {
		const fromA = adjacency.get(a)
		if (fromA) fromA.add(b)
		else adjacency.set(a, new Set([b]))
		const fromB = adjacency.get(b)
		if (fromB) fromB.add(a)
		else adjacency.set(b, new Set([a]))
	}
	// Leaf pruning: repeatedly remove degree-1 nodes and their incident
	// segment. Chains ending in a degree-1 node are open; removing them can
	// expose new degree-1 nodes further along the same chain.
	const pruned = new Set<string>()
	const pruneQueue: number[] = []
	for (const [node, neighbours] of adjacency) {
		if (neighbours.size <= 1) pruneQueue.push(node)
	}
	for (let qi = 0; qi < pruneQueue.length; qi++) {
		const node = pruneQueue[qi]
		const neighbours = adjacency.get(node)
		if (!neighbours || neighbours.size !== 1) continue
		const neighbour = [...neighbours][0]
		pruned.add(segmentKey(node, neighbour))
		adjacency.delete(node)
		const neighbourSet = adjacency.get(neighbour)
		if (neighbourSet) {
			neighbourSet.delete(node)
			if (neighbourSet.size === 1) pruneQueue.push(neighbour)
			else if (neighbourSet.size === 0) adjacency.delete(neighbour)
		}
	}
	const remainingSegments = [...segments.entries()]
		.filter(([key]) => !pruned.has(key))
		.map(([, segment]) => segment)

	// Neighbours of `node` (in the pruned graph, excluding edges already
	// used by an extracted loop), ordered by preference: the winding-
	// directed continuation of the incoming segment first, then the
	// straightest geometric continuation.
	const orderedNeighbours = (node: number, prev: number, usedEdges: Set<string>): number[] => {
		const incomingDirected = directedSegments.get(segmentKey(prev, node))
		const prevPoint = nodes[prev]
		const point = nodes[node]
		const inX = point[0] - prevPoint[0]
		const inY = point[1] - prevPoint[1]
		const inLength = Math.hypot(inX, inY)
		return [...(adjacency.get(node) ?? [])]
			.filter((neighbour) => !usedEdges.has(segmentKey(node, neighbour)))
			.map((neighbour) => {
				const directed = directedSegments.get(segmentKey(node, neighbour))
				const followsWinding =
					incomingDirected?.[0] === prev &&
					incomingDirected?.[1] === node &&
					directed?.[0] === node &&
					directed?.[1] === neighbour
				const outPoint = nodes[neighbour]
				const outX = outPoint[0] - point[0]
				const outY = outPoint[1] - point[1]
				const outLength = Math.hypot(outX, outY)
				const straightness =
					inLength > 0 && outLength > 0 ? (inX * outX + inY * outY) / (inLength * outLength) : 0
				return { neighbour, score: (followsWinding ? 2 : 0) + straightness }
			})
			.sort((x, y) => y.score - x.score)
			.map(({ neighbour }) => neighbour)
	}

	// Backtracking search (explicit stack, so long loops cannot overflow the
	// call stack) for a simple cycle containing the directed start edge
	// startA -> startB. Returns the cycle nodes in traversal order, or null.
	const findCycle = (startA: number, startB: number, usedEdges: Set<string>): number[] | null => {
		const path = [startA, startB]
		const onPath = new Set(path)
		interface Frame {
			node: number
			neighbours: number[]
			index: number
		}
		const stack: Frame[] = [
			{ node: startB, neighbours: orderedNeighbours(startB, startA, usedEdges), index: 0 },
		]
		while (stack.length > 0) {
			const frame = stack[stack.length - 1]
			if (frame.index >= frame.neighbours.length) {
				stack.pop()
				path.pop()
				onPath.delete(frame.node)
				continue
			}
			const neighbour = frame.neighbours[frame.index++]
			if (neighbour === startA) {
				if (path.length >= 3) return [...path]
				continue
			}
			if (onPath.has(neighbour)) continue
			path.push(neighbour)
			onPath.add(neighbour)
			stack.push({
				node: neighbour,
				neighbours: orderedNeighbours(neighbour, frame.node, usedEdges),
				index: 0,
			})
		}
		return null
	}

	const usedEdges = new Set<string>()
	const loops: [number, number][][] = []
	for (const [a, b] of remainingSegments) {
		if (usedEdges.has(segmentKey(a, b))) continue
		// Try the cycle in winding direction first, then reversed (meshes
		// with inconsistently wound triangles still form undirected loops).
		const cycle = findCycle(a, b, usedEdges) ?? findCycle(b, a, usedEdges)
		if (!cycle || cycle.length < 3) continue
		for (let i = 0; i < cycle.length; i++) {
			usedEdges.add(segmentKey(cycle[i], cycle[(i + 1) % cycle.length]))
		}
		loops.push(cycle.map((id) => nodes[id]))
	}

	interface SectionLoop {
		points: [number, number][]
		area: number
		depth: number
	}
	const cleaned: SectionLoop[] = []
	for (const rawLoop of loops) {
		const points = removeCollinear2D(
			rawLoop.filter((p, i) => i === 0 || p[0] !== rawLoop[i - 1][0] || p[1] !== rawLoop[i - 1][1]),
			weldTol
		).filter((p, i, all) => !(i === all.length - 1 && p[0] === all[0][0] && p[1] === all[0][1]))
		if (points.length < 3) continue
		const area = polygonSignedArea2D(points)
		if (!(Math.abs(area) > eps * eps)) continue
		if (!points.every((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]))) continue
		cleaned.push({ points, area, depth: 0 })
	}
	for (const loop of cleaned) {
		loop.depth = cleaned.filter(
			(other) => other !== loop && loopInsideLoop2D(loop.points, other.points, weldTol)
		).length
	}

	const toPolygon = (points: [number, number][], wantCcw: boolean): Polygon => {
		const oriented = polygonSignedArea2D(points) > 0 === wantCcw ? points : [...points].reverse()
		return new Polygon(...oriented.map(([x, y]) => new Vector2(x, y)))
	}
	const bboxMin = (points: readonly (readonly [number, number])[]): [number, number] => [
		Math.min(...points.map((p) => p[0])),
		Math.min(...points.map((p) => p[1])),
	]

	const outers = cleaned.filter((loop) => loop.depth % 2 === 0)
	const shapes: { shape: Shape; sortKey: [number, number, number, number] }[] = []
	const holesByOuter = new Map<SectionLoop, SectionLoop[]>()
	for (const loop of cleaned) {
		if (loop.depth % 2 === 0) continue
		const parent = outers
			.filter(
				(outer) =>
					outer.depth === loop.depth - 1 && loopInsideLoop2D(loop.points, outer.points, weldTol)
			)
			.sort((a, b) => Math.abs(a.area) - Math.abs(b.area))[0]
		if (!parent) {
			outers.push(loop)
			continue
		}
		const holes = holesByOuter.get(parent)
		if (holes) holes.push(loop)
		else holesByOuter.set(parent, [loop])
	}
	for (const outer of outers) {
		const holes = (holesByOuter.get(outer) ?? []).map((hole) => toPolygon(hole.points, false))
		const [minX2, minY2] = bboxMin(outer.points)
		shapes.push({
			shape: new Shape(toPolygon(outer.points, true), holes),
			sortKey: [minX2, minY2, Math.abs(outer.area), holes.length],
		})
	}
	shapes.sort(
		(a, b) =>
			a.sortKey[0] - b.sortKey[0] ||
			a.sortKey[1] - b.sortKey[1] ||
			a.sortKey[2] - b.sortKey[2] ||
			a.sortKey[3] - b.sortKey[3]
	)
	return new Contour(...shapes.map(({ shape }) => shape))
}

// ---------------------------------------------------------------------------
// Mesh plane clipping (capped cut)
// ---------------------------------------------------------------------------

/** Deterministic plane frame shared with `sectionMesh`: u least-parallel axis projected, v = n × u. */
export function planeFrame(n: readonly [number, number, number]): {
	u: [number, number, number]
	v: [number, number, number]
} {
	const axes: [number, number, number][] = [
		[1, 0, 0],
		[0, 1, 0],
		[0, 0, 1],
	]
	let ref = axes[0]
	let refDot = Math.abs(n[0])
	for (let i = 1; i < 3; i++) {
		const dot = Math.abs(n[i])
		if (dot < refDot) {
			refDot = dot
			ref = axes[i]
		}
	}
	const along = ref[0] * n[0] + ref[1] * n[1] + ref[2] * n[2]
	const uRaw: [number, number, number] = [
		ref[0] - along * n[0],
		ref[1] - along * n[1],
		ref[2] - along * n[2],
	]
	const len = Math.hypot(...uRaw)
	const u: [number, number, number] = uRaw.map((c) => c / len) as [number, number, number]
	const v: [number, number, number] = [
		n[1] * u[2] - n[2] * u[1],
		n[2] * u[0] - n[0] * u[2],
		n[0] * u[1] - n[1] * u[0],
	]
	return { u, v }
}

/**
 * Clip a mesh to the closed positive half-space of the plane through
 * `origin` (default origin) with the given `normal`, retaining the side
 * the normal points into (signed distance ≥ 0, boundary included) and
 * capping the cut with faces oriented toward the negative normal.
 * Triangle clipping is indexed: intersections are cached per undirected
 * edge so neighbouring faces share seam vertices, and cap loops are
 * chained from the clipped boundary edges (preserving collinear seam
 * vertices) and triangulated with the section nesting rules (even-depth
 * loops are outers, odd-depth loops are holes). A zero or non-finite
 * normal, or a non-finite origin, throws. When the mesh lies strictly on
 * the negative side the result is empty; when it lies entirely on the
 * positive side (boundary included) it is returned unchanged; when no
 * vertex is strictly positive only the coplanar faces are retained.
 */
export function cutMeshByPlane(
	mesh: AMesh,
	normal: Vector3,
	origin: Vector3 = new Vector3(0, 0, 0)
): MeshBase {
	if (![...normal].every(Number.isFinite))
		throw new Error('cutByPlane normal must have finite components')
	if (![...origin].every(Number.isFinite))
		throw new Error('cutByPlane origin must have finite components')
	const normalScale = Math.max(Math.abs(normal[0]), Math.abs(normal[1]), Math.abs(normal[2]))
	if (normalScale === 0) throw new Error('cutByPlane normal must be a non-zero vector')
	const scaledNormal = [normal[0] / normalScale, normal[1] / normalScale, normal[2] / normalScale]
	const normalLength = Math.hypot(...scaledNormal)
	const n: [number, number, number] = scaledNormal.map((c) => c / normalLength) as [
		number,
		number,
		number,
	]
	const finish = (result: MeshBase): MeshBase => {
		copyMeshSelectionMetadata(mesh, result, {
			operation: 'cutByPlane',
			normal: [n[0], n[1], n[2]],
			origin: [origin[0], origin[1], origin[2]],
		})
		return result
	}

	const faces = mesh.faces
	const vectors = mesh.vectors
	if (faces.length === 0 || vectors.length === 0) return finish(MeshBase.preservingTopology([], []))

	let minX = Number.POSITIVE_INFINITY
	let minY = Number.POSITIVE_INFINITY
	let minZ = Number.POSITIVE_INFINITY
	let maxX = Number.NEGATIVE_INFINITY
	let maxY = Number.NEGATIVE_INFINITY
	let maxZ = Number.NEGATIVE_INFINITY
	for (const p of vectors) {
		if (!Number.isFinite(p[0]) || !Number.isFinite(p[1]) || !Number.isFinite(p[2])) continue
		minX = Math.min(minX, p[0])
		minY = Math.min(minY, p[1])
		minZ = Math.min(minZ, p[2])
		maxX = Math.max(maxX, p[0])
		maxY = Math.max(maxY, p[1])
		maxZ = Math.max(maxZ, p[2])
	}
	if (!Number.isFinite(minX)) return finish(MeshBase.preservingTopology([], []))
	const diagonal = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ)
	const eps = (diagonal > 0 ? diagonal : 1) * 1e-9
	const weldTol = (diagonal > 0 ? diagonal : 1) * 1e-7

	// Local plane reference: project the bounding-box centre onto the plane.
	// All signed distances and 2D frame coordinates are computed from this
	// mesh-local point instead of the caller's origin, so a far-away finite
	// origin (e.g. x = 1e20) cannot collapse mesh-scale separations through
	// cancellation in `(p - origin) · n` / `(p - origin) · u`.
	const centre: [number, number, number] = [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2]
	const centreDistance =
		(centre[0] - origin[0]) * n[0] + (centre[1] - origin[1]) * n[1] + (centre[2] - origin[2]) * n[2]
	const localOrigin: [number, number, number] = [
		centre[0] - centreDistance * n[0],
		centre[1] - centreDistance * n[1],
		centre[2] - centreDistance * n[2],
	]

	const rawDistances = vectors.map((p) => {
		if (!Number.isFinite(p[0]) || !Number.isFinite(p[1]) || !Number.isFinite(p[2]))
			return Number.NaN
		return (
			(p[0] - localOrigin[0]) * n[0] +
			(p[1] - localOrigin[1]) * n[1] +
			(p[2] - localOrigin[2]) * n[2]
		)
	})
	const distances = rawDistances.map((d) => (Number.isFinite(d) && Math.abs(d) <= eps ? 0 : d))
	const validVertex = distances.map((d) => Number.isFinite(d))

	if (distances.every((d) => !Number.isFinite(d) || d >= 0)) {
		// Entirely in the retained half-space (boundary included).
		return finish(
			MeshBase.preservingTopology(
				faces.map((f) => [f[0], f[1], f[2]] as Numbers3),
				vectors.map((p) => new Vector3(p[0], p[1], p[2]))
			)
		)
	}
	if (distances.every((d) => !Number.isFinite(d) || d < 0)) {
		return finish(MeshBase.preservingTopology([], []))
	}
	if (distances.every((d) => !Number.isFinite(d) || d <= 0)) {
		// No strictly-positive vertex: only coplanar faces survive, uncapped.
		const kept: Numbers3[] = []
		for (const face of faces) {
			if (!face.every((i) => Number.isInteger(i) && i >= 0 && i < vectors.length)) continue
			if (face.every((i) => validVertex[i] && distances[i] === 0))
				kept.push([face[0], face[1], face[2]])
		}
		return finish(
			MeshBase.preservingTopology(
				kept,
				vectors.map((p) => new Vector3(p[0], p[1], p[2]))
			)
		)
	}

	const outVectors: Vector3[] = vectors.map((p) => new Vector3(p[0], p[1], p[2]))
	const intersectionCache = new Map<string, number>()
	const intersectionIndex = (a: number, b: number): number => {
		const key = a < b ? `${a}:${b}` : `${b}:${a}`
		const cached = intersectionCache.get(key)
		if (cached !== undefined) return cached
		const da = rawDistances[a]
		const db = rawDistances[b]
		let index: number
		if (Math.abs(da) <= eps) index = a
		else if (Math.abs(db) <= eps) index = b
		else {
			const t = da / (da - db)
			const pa = vectors[a]
			const pb = vectors[b]
			index = outVectors.length
			outVectors.push(
				new Vector3(
					pa[0] + t * (pb[0] - pa[0]),
					pa[1] + t * (pb[1] - pa[1]),
					pa[2] + t * (pb[2] - pa[2])
				)
			)
		}
		intersectionCache.set(key, index)
		return index
	}

	const isDegenerate3D = (a: number, b: number, c: number): boolean => {
		const pa = outVectors[a]
		const pb = outVectors[b]
		const pc = outVectors[c]
		const e1: [number, number, number] = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]]
		const e2: [number, number, number] = [pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]]
		const cross: [number, number, number] = [
			e1[1] * e2[2] - e1[2] * e2[1],
			e1[2] * e2[0] - e1[0] * e2[2],
			e1[0] * e2[1] - e1[1] * e2[0],
		]
		return !(Math.hypot(...cross) > 0)
	}

	const clippedFaces: Numbers3[] = []
	const retainedCoplanarFaces: Numbers3[] = []
	for (const face of faces) {
		const indices = [face[0], face[1], face[2]]
		if (!indices.every((i) => Number.isInteger(i) && i >= 0 && i < vectors.length)) continue
		if (!indices.every((i) => validVertex[i])) continue
		// Entirely coplanar faces need care when the plane coincides with
		// an existing face while cutting elsewhere (e.g. a prism step face
		// in the cut plane): they must not sit alongside a full section
		// cap, which would double-cover that region with a mirrored
		// membrane. Retain a coplanar face only when it bounds retained
		// material — its outward (winding) normal points toward the
		// negative side, opposite the retained half-space normal. The cap
		// then fills exactly the clipped boundary loops, which exclude
		// areas already covered by retained coplanar faces and exclude
		// step faces belonging to the discarded side.
		if (indices.every((i) => distances[i] === 0)) {
			const [pa, pb, pc] = indices.map((i) => vectors[i])
			const e1: [number, number, number] = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]]
			const e2: [number, number, number] = [pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]]
			const faceNormal: [number, number, number] = [
				e1[1] * e2[2] - e1[2] * e2[1],
				e1[2] * e2[0] - e1[0] * e2[2],
				e1[0] * e2[1] - e1[1] * e2[0],
			]
			const dot = faceNormal[0] * n[0] + faceNormal[1] * n[1] + faceNormal[2] * n[2]
			if (dot < 0 && !isDegenerate3D(indices[0], indices[1], indices[2])) {
				clippedFaces.push([indices[0], indices[1], indices[2]])
				retainedCoplanarFaces.push([indices[0], indices[1], indices[2]])
			}
			continue
		}
		// Sutherland–Hodgman against the positive half-space, in index space.
		let polygon: number[] = [...indices]
		for (let edge = 0; edge < 1; edge++) {
			const input = polygon
			polygon = []
			for (let i = 0; i < input.length; i++) {
				const prev = input[(i + input.length - 1) % input.length]
				const curr = input[i]
				const prevIn = distances[prev] >= 0
				const currIn = distances[curr] >= 0
				const prevOrig = prev < vectors.length ? prev : -1
				const currOrig = curr < vectors.length ? curr : -1
				if (currIn) {
					if (!prevIn) polygon.push(intersectionIndex(prevOrig, currOrig))
					polygon.push(curr)
				} else if (prevIn) {
					polygon.push(intersectionIndex(prevOrig, currOrig))
				}
			}
		}
		// Drop consecutive duplicates (including the wrap-around pair).
		const deduped: number[] = []
		for (const idx of polygon) {
			if (deduped[deduped.length - 1] !== idx) deduped.push(idx)
		}
		if (deduped.length > 1 && deduped[0] === deduped[deduped.length - 1]) deduped.pop()
		if (deduped.length < 3) continue
		for (let i = 1; i + 1 < deduped.length; i++) {
			const tri: Numbers3 = [deduped[0], deduped[i], deduped[i + 1]]
			if (tri[0] === tri[1] || tri[1] === tri[2] || tri[0] === tri[2]) continue
			if (isDegenerate3D(tri[0], tri[1], tri[2])) continue
			clippedFaces.push(tri)
		}
	}

	// Seam vertices are the endpoints of the clipped surface's directed
	// boundary edges (edges occurring once); they index the cap loops and
	// are re-inserted below where earcut drops collinear points.
	const { u, v } = planeFrame(n)
	const to2D = (idx: number): [number, number] => {
		const p = outVectors[idx]
		const dx = p[0] - localOrigin[0]
		const dy = p[1] - localOrigin[1]
		const dz = p[2] - localOrigin[2]
		return [dx * u[0] + dy * u[1] + dz * u[2], dx * v[0] + dy * v[1] + dz * v[2]]
	}
	const points2D: [number, number][] = outVectors.map((_, idx) => to2D(idx))
	const undirectedCounts = new Map<string, number>()
	const directedEdges: [number, number][] = []
	for (const face of clippedFaces) {
		for (let i = 0; i < 3; i++) {
			const a = face[i]
			const b = face[(i + 1) % 3]
			directedEdges.push([a, b])
			const key = a < b ? `${a}:${b}` : `${b}:${a}`
			undirectedCounts.set(key, (undirectedCounts.get(key) ?? 0) + 1)
		}
	}
	const seamVertexSet = new Set<number>()
	for (const [a, b] of directedEdges) {
		const key = a < b ? `${a}:${b}` : `${b}:${a}`
		if (undirectedCounts.get(key) === 1) {
			seamVertexSet.add(a)
			seamVertexSet.add(b)
		}
	}
	const patchCrossingPoints: number[] = []
	const capFaces: Numbers3[] = []
	{
		interface CapLoop {
			indices: number[]
			points: [number, number][]
			area: number
		}
		// Cap regions from the section of the *clipped* mesh at the plane:
		// loops disentangle touching loops, and areas already covered by
		// retained coplanar faces are removed from the cap triangulation
		// below (patch-constraint insertion), so no double membrane forms.
		const grid = new Map<string, number[]>()
		const cellOf = (c: number) => Math.floor(c / weldTol)
		// Grid over every on-plane vertex (not only boundary seam vertices):
		// section loops of the clipped mesh can pass through retained
		// coplanar corners that are interior to the clipped surface.
		const onPlaneVertices: number[] = []
		for (let idx = 0; idx < outVectors.length; idx++) {
			const p = outVectors[idx]
			const d =
				(p[0] - localOrigin[0]) * n[0] +
				(p[1] - localOrigin[1]) * n[1] +
				(p[2] - localOrigin[2]) * n[2]
			if (Math.abs(d) <= weldTol) onPlaneVertices.push(idx)
		}
		for (const idx of onPlaneVertices) {
			const [x, y] = points2D[idx]
			const key = `${cellOf(x)}:${cellOf(y)}`
			const cell = grid.get(key)
			if (cell) cell.push(idx)
			else grid.set(key, [idx])
		}
		const findSeamIndex = (point: readonly [number, number]): number => {
			const cx = cellOf(point[0])
			const cy = cellOf(point[1])
			let best = -1
			let bestDist = weldTol
			for (let ox = -1; ox <= 1; ox++)
				for (let oy = -1; oy <= 1; oy++)
					for (const idx of grid.get(`${cx + ox}:${cy + oy}`) ?? []) {
						const [x, y] = points2D[idx]
						const d = Math.hypot(x - point[0], y - point[1])
						if (d <= bestDist) {
							bestDist = d
							best = idx
						}
					}
			return best
		}
		const toCapLoop = (polygon: Iterable<{ x: number; y: number }>): CapLoop | null => {
			const indices: number[] = []
			for (const pt of polygon) {
				const idx = findSeamIndex([pt.x, pt.y])
				if (idx >= 0 && indices[indices.length - 1] !== idx) indices.push(idx)
			}
			if (indices.length > 1 && indices[0] === indices[indices.length - 1]) indices.pop()
			if (indices.length < 3 || new Set(indices).size !== indices.length) return null
			const points = indices.map((idx) => points2D[idx])
			const area = polygonSignedArea2D(points)
			if (!(Math.abs(area) > eps * eps)) return null
			return { indices, points, area }
		}
		const regions: [CapLoop, CapLoop[]][] = []
		let section: ReturnType<typeof sectionMesh> | null = null
		try {
			const clippedMesh = MeshBase.preservingTopology(clippedFaces, outVectors)
			section = sectionMesh(
				clippedMesh,
				new Vector3(n[0], n[1], n[2]),
				new Vector3(localOrigin[0], localOrigin[1], localOrigin[2])
			)
		} catch {
			section = null
		}
		if (section) {
			for (let si = 0; si < section.length; si++) {
				const shape = section[si]
				const outer = toCapLoop(shape.polygon)
				if (!outer) continue
				const holes: CapLoop[] = []
				for (const hole of shape.holes) {
					const mapped = toCapLoop(hole)
					if (mapped) holes.push(mapped)
				}
				regions.push([outer, holes])
			}
		}

		const crossDotN = (a: number, b: number, c: number): number => {
			const pa = outVectors[a]
			const pb = outVectors[b]
			const pc = outVectors[c]
			const e1: [number, number, number] = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]]
			const e2: [number, number, number] = [pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]]
			return (
				(e1[1] * e2[2] - e1[2] * e2[1]) * n[0] +
				(e1[2] * e2[0] - e1[0] * e2[2]) * n[1] +
				(e1[0] * e2[1] - e1[1] * e2[0]) * n[2]
			)
		}
		for (const [outer, holes] of regions) {
			// Cap faces point toward −n: ((u,v) CCW) is +n, so outers are
			// wound CW and holes CCW before earcut; each triangle is then
			// forced to −n explicitly below.
			const orient = (l: CapLoop, wantCcw: boolean): CapLoop =>
				l.area > 0 === wantCcw
					? l
					: {
							...l,
							indices: [...l.indices].reverse(),
							points: [...l.points].reverse(),
							area: -l.area,
						}
			const capOuter = orient(outer, false)
			const capHoles = holes.map((h) => orient(h, true))
			const combined: number[] = [...capOuter.indices]
			const flat: number[] = []
			for (const l of [capOuter, ...capHoles]) for (const p of l.points) flat.push(p[0], p[1])
			const holeStarts: number[] = []
			let offset = capOuter.indices.length
			for (const h of capHoles) {
				holeStarts.push(offset)
				combined.push(...h.indices)
				offset += h.indices.length
			}
			let triangulated: number[]
			try {
				triangulated = earcut(flat, holeStarts)
			} catch {
				continue
			}
			let regionTris: Numbers3[] = []
			for (let t = 0; t + 2 < triangulated.length; t += 3) {
				const a = combined[triangulated[t]]
				const b = combined[triangulated[t + 1]]
				const c = combined[triangulated[t + 2]]
				if (a === b || b === c || a === c) continue
				if (isDegenerate3D(a, b, c)) continue
				regionTris.push(crossDotN(a, b, c) > 0 ? [a, c, b] : [a, b, c])
			}
			// Subtract retained-coplanar coverage: insert patch vertices
			// and patch-edge/cap-edge crossings into the triangulation
			// (splitting triangles on edges or interiors), then drop
			// triangles whose centroid lies in a retained coplanar face.
			// The remaining boundary follows patch edges exactly.
			if (retainedCoplanarFaces.length > 0 && regionTris.length > 0) {
				const patchEdges: [number, number][] = []
				const patchEdgeKeys = new Set<string>()
				const patchVertexSet = new Set<number>()
				for (const tri of retainedCoplanarFaces) {
					for (const idx of tri) patchVertexSet.add(idx)
					for (let e = 0; e < 3; e++) {
						const a = tri[e]
						const b = tri[(e + 1) % 3]
						const key = a < b ? `${a}:${b}` : `${b}:${a}`
						if (!patchEdgeKeys.has(key)) {
							patchEdgeKeys.add(key)
							patchEdges.push([a, b])
						}
					}
				}
				const cross2 = (
					o: readonly [number, number],
					a: readonly [number, number],
					b: readonly [number, number]
				) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
				const insertPool: number[] = [...patchVertexSet]
				const processedCapEdges = new Set<string>()
				const addCrossings = (): boolean => {
					let added = false
					const capEdgeKeys = new Set<string>()
					for (const tri of regionTris)
						for (let e = 0; e < 3; e++) {
							const a = tri[e]
							const b = tri[(e + 1) % 3]
							capEdgeKeys.add(a < b ? `${a}:${b}` : `${b}:${a}`)
						}
					for (const key of capEdgeKeys) {
						if (processedCapEdges.has(key)) continue
						processedCapEdges.add(key)
						const [a, b] = key.split(':').map(Number)
						const pa = points2D[a]
						const pb = points2D[b]
						const d1x = pb[0] - pa[0]
						const d1y = pb[1] - pa[1]
						for (const [c, d] of patchEdges) {
							const pc = points2D[c]
							const pd = points2D[d]
							const d2x = pd[0] - pc[0]
							const d2y = pd[1] - pc[1]
							const denom = d1x * d2y - d1y * d2x
							if (denom === 0) continue
							const t = ((pc[0] - pa[0]) * d2y - (pc[1] - pa[1]) * d2x) / denom
							const s = ((pc[0] - pa[0]) * d1y - (pc[1] - pa[1]) * d1x) / denom
							if (!(t > 1e-9 && t < 1 - 1e-9 && s > 1e-9 && s < 1 - 1e-9)) continue
							const va = outVectors[a]
							const vb = outVectors[b]
							const idx = outVectors.length
							outVectors.push(
								new Vector3(
									va[0] + t * (vb[0] - va[0]),
									va[1] + t * (vb[1] - va[1]),
									va[2] + t * (vb[2] - va[2])
								)
							)
							points2D.push(to2D(idx))
							insertPool.push(idx)
							patchCrossingPoints.push(idx)
							added = true
						}
					}
					return added
				}
				const onSegmentT = (p: number, a: number, b: number): boolean => {
					const [px, py] = points2D[p]
					const [ax, ay] = points2D[a]
					const [bx, by] = points2D[b]
					const dx = bx - ax
					const dy = by - ay
					const lenSq = dx * dx + dy * dy
					if (!(lenSq > 0)) return false
					const t = ((px - ax) * dx + (py - ay) * dy) / lenSq
					if (!(t > 1e-9 && t < 1 - 1e-9)) return false
					return Math.abs((px - ax) * dy - (py - ay) * dx) / Math.sqrt(lenSq) <= weldTol
				}
				const strictlyInsideTri = (p: number, tri: Numbers3): boolean => {
					const pp = points2D[p]
					const pts = tri.map((idx) => points2D[idx])
					const orient = Math.sign(cross2(pts[0], pts[1], pts[2])) || 1
					for (let e = 0; e < 3; e++) {
						const a = pts[e]
						const b = pts[(e + 1) % 3]
						const len = Math.hypot(b[0] - a[0], b[1] - a[1])
						if (!(len > 0)) return false
						if ((orient * cross2(a, b, pp)) / len <= weldTol) return false
					}
					return true
				}
				let insertGuard = 10000
				let progressed = true
				while (progressed && insertGuard-- > 0) {
					progressed = addCrossings()
					outerInsert: for (let ti = 0; ti < regionTris.length; ti++) {
						const tri = regionTris[ti]
						for (const p of insertPool) {
							if (tri.includes(p)) continue
							let handled = false
							for (let e = 0; e < 3; e++) {
								const a = tri[e]
								const b = tri[(e + 1) % 3]
								const c = tri[(e + 2) % 3]
								if (onSegmentT(p, a, b)) {
									regionTris.splice(ti, 1, [a, p, c], [p, b, c])
									handled = true
									break
								}
							}
							if (!handled && strictlyInsideTri(p, tri)) {
								regionTris.splice(
									ti,
									1,
									[tri[0], tri[1], p],
									[tri[1], tri[2], p],
									[tri[2], tri[0], p]
								)
								handled = true
							}
							if (handled) {
								progressed = true
								break outerInsert
							}
						}
					}
				}
				const centroidInPatch = (tri: Numbers3): boolean => {
					const pts = tri.map((idx) => points2D[idx])
					const centroid: [number, number] = [
						(pts[0][0] + pts[1][0] + pts[2][0]) / 3,
						(pts[0][1] + pts[1][1] + pts[2][1]) / 3,
					]
					for (const patch of retainedCoplanarFaces) {
						const pp = patch.map((idx) => points2D[idx])
						const orient = Math.sign(cross2(pp[0], pp[1], pp[2]))
						if (orient === 0) continue
						let inside = true
						for (let e = 0; e < 3; e++) {
							const a = pp[e]
							const b = pp[(e + 1) % 3]
							const len = Math.hypot(b[0] - a[0], b[1] - a[1])
							if ((orient * cross2(a, b, centroid)) / Math.max(len, 1e-300) < -weldTol) {
								inside = false
								break
							}
						}
						if (inside) return true
					}
					return false
				}
				regionTris = regionTris.filter((tri) => !centroidInPatch(tri))
			}
			// Earcut may skip collinear seam vertices, leaving a long cap
			// edge where the clipped faces have two short edges. Split any
			// triangle at a seam point lying on its edge so every seam
			// vertex is preserved and cap edges match clipped edges exactly.
			const seamPoints = [...seamVertexSet]
			const pointOnSegment2D = (p: number, a: number, b: number): boolean => {
				if (p === a || p === b) return false
				const [px, py] = points2D[p]
				const [ax, ay] = points2D[a]
				const [bx, by] = points2D[b]
				const dx = bx - ax
				const dy = by - ay
				const lenSq = dx * dx + dy * dy
				if (!(lenSq > 0)) return false
				const t = ((px - ax) * dx + (py - ay) * dy) / lenSq
				if (!(t > 1e-9 && t < 1 - 1e-9)) return false
				const dist = Math.abs((px - ax) * dy - (py - ay) * dx) / Math.sqrt(lenSq)
				return dist <= weldTol
			}
			let guard = seamPoints.length * 4 + regionTris.length * 4
			let splitDone = true
			while (splitDone && guard-- > 0) {
				splitDone = false
				splitLoop: for (let ti = 0; ti < regionTris.length; ti++) {
					const tri = regionTris[ti]
					for (let e = 0; e < 3; e++) {
						const a = tri[e]
						const b = tri[(e + 1) % 3]
						const c = tri[(e + 2) % 3]
						// Only boundary-chain segments can carry collinear seam
						// points that clipped faces reference; splitting at
						// any seam point on an edge is still topology-safe.
						const p = seamPoints.find(
							(candidate) => candidate !== c && pointOnSegment2D(candidate, a, b)
						)
						if (p !== undefined) {
							regionTris.splice(ti, 1, [a, p, c], [p, b, c])
							splitDone = true
							break splitLoop
						}
					}
				}
			}
			for (const tri of regionTris) {
				if (!isDegenerate3D(tri[0], tri[1], tri[2])) capFaces.push(tri)
			}
		}
	}

	// Subdivide clipped faces at patch-crossing points lying on their
	// edges (e.g. a retained coplanar face whose long edge the cap
	// triangulation subdivides): every such point splits its face so
	// cap and clipped edges match exactly.
	if (patchCrossingPoints.length > 0) {
		let guard = patchCrossingPoints.length * clippedFaces.length * 2 + 100
		let splitAny = true
		while (splitAny && guard-- > 0) {
			splitAny = false
			splitFaceLoop: for (let fi = 0; fi < clippedFaces.length; fi++) {
				const face = clippedFaces[fi]
				for (const pnt of patchCrossingPoints) {
					if (face.includes(pnt)) continue
					const pp = outVectors[pnt]
					for (let e = 0; e < 3; e++) {
						const a = face[e]
						const b = face[(e + 1) % 3]
						const c = face[(e + 2) % 3]
						const pa = outVectors[a]
						const pb = outVectors[b]
						const dx = pb[0] - pa[0]
						const dy = pb[1] - pa[1]
						const dz = pb[2] - pa[2]
						const lenSq = dx * dx + dy * dy + dz * dz
						if (!(lenSq > 0)) continue
						const t = ((pp[0] - pa[0]) * dx + (pp[1] - pa[1]) * dy + (pp[2] - pa[2]) * dz) / lenSq
						if (!(t > 1e-9 && t < 1 - 1e-9)) continue
						const qx = pa[0] + t * dx - pp[0]
						const qy = pa[1] + t * dy - pp[1]
						const qz = pa[2] + t * dz - pp[2]
						if (Math.hypot(qx, qy, qz) > weldTol) continue
						clippedFaces.splice(fi, 1, [a, pnt, c], [pnt, b, c])
						splitAny = true
						break splitFaceLoop
					}
				}
			}
		}
	}

	const allFaces = [...clippedFaces, ...capFaces]
	// Compact to used vertices only, preserving shared seam indices.
	const remap = new Map<number, number>()
	const compactVectors: Vector3[] = []
	for (const face of allFaces) {
		for (const idx of face) {
			if (!remap.has(idx)) {
				remap.set(idx, compactVectors.length)
				compactVectors.push(outVectors[idx])
			}
		}
	}
	const compactFaces = allFaces.map(
		(f) => [remap.get(f[0])!, remap.get(f[1])!, remap.get(f[2])!] as Numbers3
	)
	return finish(MeshBase.preservingTopology(compactFaces, compactVectors))
}

// ---------------------------------------------------------------------------
// Mesh repair functions
// ---------------------------------------------------------------------------

type Numbers3 = readonly [number, number, number]

/**
 * Opt-in repairs beyond the default pipeline. All default to `false`, so
 * `repairMesh(mesh)` / `mesh.repair()` keep their historical behavior
 * exactly: non-planar loops are skipped with a diagnostic and non-manifold
 * vertex fans / shared edges are reported but left in place.
 */
export interface RepairOptions {
	/**
	 * Cap simple non-planar boundary loops whose projection onto the
	 * dominant Newell plane is a simple polygon and whose lifted cap does
	 * not collide with the existing surface or itself. Ambiguous,
	 * self-intersecting, or colliding loops are still skipped and reported.
	 */
	fillNonPlanarHoles?: boolean
	/**
	 * Separate independently manifold shells that touch at a single indexed
	 * vertex (by duplicating the vertex per fan) or share an indexed edge
	 * (by duplicating the edge per shell) when the incident faces partition
	 * unambiguously. Unresolved configurations are reported and left alone.
	 * Keep this enabled on repeat repairs of an already-separated mesh:
	 * the splits are coincident vertices, which the default result
	 * construction would weld back together; with the option enabled the
	 * result is built preserving topology exactly, so repair is idempotent.
	 */
	separateNonManifoldFans?: boolean
}

/** Report of what repair actions were taken */
export interface RepairReport {
	normalsFlipped: boolean
	/** Faces re-wound by adjacency propagation (locally reversed triangles) */
	reoriented: number
	degenerateRemoved: number
	holesFilled: number
	/** Subset of `holesFilled` capped via the opt-in non-planar path. */
	nonPlanarHolesFilled?: number
	/** Vertices duplicated to separate touching vertex fans (opt-in). */
	vertexFansSeparated?: number
	/** Shared edges duplicated to separate shells (opt-in). */
	edgesDuplicated?: number
	/**
	 * Diagnostics for repairs that were skipped (non-planar, self-intersecting,
	 * ambiguous, or untraceable boundary loops; non-orientable components;
	 * non-manifold edges) or input that was dropped (faces with invalid indices
	 * or non-finite vertices). Empty when every repair succeeded on clean input.
	 */
	issues: string[]
	totalActions: number
}

function edgeKey(a: number, b: number): string {
	return `${Math.min(a, b)}-${Math.max(a, b)}`
}

/**
 * Build undirected edge→count map from face index triples.
 *
 * Malformed faces with repeated vertex indices (including degenerate
 * self-edges `a === b`) are ignored: they are zero-area degenerates that do
 * not define real triangle edges, so counting their self-edges or repeated
 * traversals would misclassify boundary edges/vertices.
 */
function buildEdgeMap(faces: readonly Numbers3[]): Map<string, number> {
	const edgeMap = new Map<string, number>()
	for (const face of faces) {
		const [a, b, c] = face
		if (a === b || b === c || a === c) continue
		for (let i = 0; i < 3; i++) {
			const edge = edgeKey(face[i], face[(i + 1) % 3])
			edgeMap.set(edge, (edgeMap.get(edge) || 0) + 1)
		}
	}
	return edgeMap
}

interface BoundaryLoopResult {
	loops: number[][]
	/** Diagnostics for boundary components that cannot be traced unambiguously */
	issues: string[]
}

/**
 * Trace boundary loops following the direction in which existing faces
 * traverse their boundary edges. A vertex incident to other than exactly two
 * boundary edges makes its whole boundary component ambiguous (e.g. two
 * cones sharing a vertex), and a directed boundary cycle also needs exactly
 * one incoming and one outgoing boundary edge per vertex. Either case is
 * reported and left unfilled instead of pairing boundary edges arbitrarily.
 */
function buildBoundaryLoops(faces: readonly Numbers3[]): BoundaryLoopResult {
	const edgeMap = buildEdgeMap(faces)
	const boundaryEdges: [number, number][] = []
	const issues: string[] = []
	let malformedFaces = 0

	for (const face of faces) {
		const [a, b, c] = face
		if (a === b || b === c || a === c) {
			malformedFaces++
			continue
		}
		for (let i = 0; i < 3; i++) {
			const from = face[i]
			const to = face[(i + 1) % 3]
			if (edgeMap.get(edgeKey(from, to)) === 1) {
				boundaryEdges.push([from, to])
			}
		}
	}
	if (malformedFaces > 0)
		issues.push(
			`malformed faces ignored for hole tracing: ${malformedFaces} face(s) with repeated vertex indices`
		)
	if (boundaryEdges.length === 0) return { loops: [], issues }

	const neighbors = new Map<number, number[]>()
	for (const [a, b] of boundaryEdges) {
		for (const [from, to] of [
			[a, b],
			[b, a],
		] as const) {
			const list = neighbors.get(from)
			if (list) list.push(to)
			else neighbors.set(from, [to])
		}
	}

	// Connected components of the boundary graph (undirected).
	const components: number[][] = []
	const seenVertex = new Set<number>()
	for (const vertex of neighbors.keys()) {
		if (seenVertex.has(vertex)) continue
		const component: number[] = []
		const stack = [vertex]
		seenVertex.add(vertex)
		while (stack.length > 0) {
			const v = stack.pop() as number
			component.push(v)
			for (const n of neighbors.get(v) ?? []) {
				if (!seenVertex.has(n)) {
					seenVertex.add(n)
					stack.push(n)
				}
			}
		}
		components.push(component)
	}

	const loops: number[][] = []
	const outgoing = new Map<number, number>()
	for (const [a, b] of boundaryEdges) outgoing.set(a, b)

	const inDegree = new Map<number, number>()
	const outDegree = new Map<number, number>()
	for (const [a, b] of boundaryEdges) {
		outDegree.set(a, (outDegree.get(a) ?? 0) + 1)
		inDegree.set(b, (inDegree.get(b) ?? 0) + 1)
	}

	for (const component of components) {
		// A directed boundary cycle needs exactly one incoming and one
		// outgoing boundary edge at every vertex. Anything else (branching,
		// degree-1 endpoints, or an in/out imbalance from a reversed face)
		// makes the loop ambiguous: report it instead of dropping it silently.
		const degreeAt = component.find((v) => (neighbors.get(v)?.length ?? 0) !== 2)
		if (degreeAt !== undefined) {
			issues.push(
				`hole skipped: ambiguous boundary at vertex ${degreeAt} ` +
					`(incident to ${neighbors.get(degreeAt)?.length ?? 0} boundary edges, expected 2)`
			)
			continue
		}
		const directionAt = component.find(
			(v) => (inDegree.get(v) ?? 0) !== 1 || (outDegree.get(v) ?? 0) !== 1
		)
		if (directionAt !== undefined) {
			issues.push(
				`hole skipped: ambiguous boundary direction at vertex ${directionAt} ` +
					`(${inDegree.get(directionAt) ?? 0} incoming, ${outDegree.get(directionAt) ?? 0} outgoing boundary edge(s), expected 1 each)`
			)
			continue
		}
		const start = component[0]
		const loop: number[] = [start]
		let current = start
		let closed = false
		for (let steps = 0; steps <= component.length; steps++) {
			const next = outgoing.get(current)
			if (next === undefined) break
			if (next === start) {
				closed = true
				break
			}
			loop.push(next)
			current = next
		}
		if (closed && loop.length === component.length) {
			loops.push(loop)
		} else {
			issues.push(
				`hole skipped: boundary component (${component.length} vertices) does not trace as a single cycle`
			)
		}
	}

	return { loops, issues }
}

/** Newell normal of a polygon: direction follows the loop winding, magnitude = 2·area. */
function newellNormal(
	loop: readonly number[],
	vectors: readonly Vector3[]
): [number, number, number] {
	let nx = 0
	let ny = 0
	let nz = 0
	for (let i = 0; i < loop.length; i++) {
		const a = vectors[loop[i]]
		const b = vectors[loop[(i + 1) % loop.length]]
		nx += (a[1] - b[1]) * (a[2] + b[2])
		ny += (a[2] - b[2]) * (a[0] + b[0])
		nz += (a[0] - b[0]) * (a[1] + b[1])
	}
	return [nx, ny, nz]
}

/** Signed 2D triangle area (positive ⇒ CCW in the projection plane). */
function signedArea2(
	ax: number,
	ay: number,
	bx: number,
	by: number,
	cx: number,
	cy: number
): number {
	return ((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)) / 2
}

function segmentsIntersect(
	p1: readonly [number, number],
	p2: readonly [number, number],
	p3: readonly [number, number],
	p4: readonly [number, number]
): boolean {
	const d1 = signedArea2(p3[0], p3[1], p4[0], p4[1], p1[0], p1[1])
	const d2 = signedArea2(p3[0], p3[1], p4[0], p4[1], p2[0], p2[1])
	const d3 = signedArea2(p1[0], p1[1], p2[0], p2[1], p3[0], p3[1])
	const d4 = signedArea2(p1[0], p1[1], p2[0], p2[1], p4[0], p4[1])
	if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0)))
		return true
	const onSegment = (
		p: readonly [number, number],
		a: readonly [number, number],
		b: readonly [number, number]
	) =>
		signedArea2(a[0], a[1], b[0], b[1], p[0], p[1]) === 0 &&
		p[0] >= Math.min(a[0], b[0]) &&
		p[0] <= Math.max(a[0], b[0]) &&
		p[1] >= Math.min(a[1], b[1]) &&
		p[1] <= Math.max(a[1], b[1])
	return (
		onSegment(p1, p3, p4) || onSegment(p2, p3, p4) || onSegment(p3, p1, p2) || onSegment(p4, p1, p2)
	)
}

type Pt3 = readonly [number, number, number]

function pointOnSegment3(p: Pt3, a: Pt3, b: Pt3, tol: number): boolean {
	const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as Pt3
	const ap = [p[0] - a[0], p[1] - a[1], p[2] - a[2]] as Pt3
	const lenSq = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2
	if (!(lenSq > 0)) return Math.hypot(...ap) <= tol
	const t = (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / lenSq
	if (t < -1e-9 || t > 1 + 1e-9) return false
	const q = [a[0] + t * ab[0], a[1] + t * ab[1], a[2] + t * ab[2]] as Pt3
	return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) <= tol
}

/** Proper segment/triangle hit (interior of segment and triangle), via Möller–Trumbore. */
function segmentPiercesTriangle(
	p0: Pt3,
	p1: Pt3,
	t0: Pt3,
	t1: Pt3,
	t2: Pt3
): { point: Pt3 } | null {
	const dir = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]] as Pt3
	const e1 = [t1[0] - t0[0], t1[1] - t0[1], t1[2] - t0[2]] as Pt3
	const e2 = [t2[0] - t0[0], t2[1] - t0[1], t2[2] - t0[2]] as Pt3
	const pv = [
		dir[1] * e2[2] - dir[2] * e2[1],
		dir[2] * e2[0] - dir[0] * e2[2],
		dir[0] * e2[1] - dir[1] * e2[0],
	] as Pt3
	const det = e1[0] * pv[0] + e1[1] * pv[1] + e1[2] * pv[2]
	if (Math.abs(det) < 1e-300) return null
	const inv = 1 / det
	const tv = [p0[0] - t0[0], p0[1] - t0[1], p0[2] - t0[2]] as Pt3
	const u = (tv[0] * pv[0] + tv[1] * pv[1] + tv[2] * pv[2]) * inv
	if (u <= 1e-9 || u >= 1 - 1e-9) return null
	const qv = [
		tv[1] * e1[2] - tv[2] * e1[1],
		tv[2] * e1[0] - tv[0] * e1[2],
		tv[0] * e1[1] - tv[1] * e1[0],
	] as Pt3
	const v = (dir[0] * qv[0] + dir[1] * qv[1] + dir[2] * qv[2]) * inv
	if (v <= 1e-9 || u + v >= 1 - 1e-9) return null
	const t = (e2[0] * qv[0] + e2[1] * qv[1] + e2[2] * qv[2]) * inv
	if (t <= 1e-9 || t >= 1 - 1e-9) return null
	return {
		point: [p0[0] + t * dir[0], p0[1] + t * dir[1], p0[2] + t * dir[2]] as Pt3,
	}
}

/**
 * Whether two triangles improperly collide: an edge of one pierces the
 * other, or they are coplanar with overlapping area. Contacts along a
 * shared vertex/edge (same indices) are allowed.
 *
 * @internal Exported for direct regression tests only; not re-exported
 * from the package index.
 */
export function trianglesCollide(
	aIdx: Numbers3,
	bIdx: Numbers3,
	vectors: readonly Vector3[],
	tol: number
): boolean {
	const A = aIdx.map((i) => vectors[i] as unknown as Pt3)
	const B = bIdx.map((i) => vectors[i] as unknown as Pt3)
	if (A.some((p) => !p) || B.some((p) => !p)) return false
	const shared = aIdx.filter((i) => bIdx.includes(i))
	const onShared = (p: Pt3) =>
		shared.some((i) => {
			const s = vectors[i] as unknown as Pt3
			return Math.hypot(p[0] - s[0], p[1] - s[1], p[2] - s[2]) <= tol
		}) ||
		(shared.length >= 2 &&
			pointOnSegment3(
				p,
				vectors[shared[0]] as unknown as Pt3,
				vectors[shared[1]] as unknown as Pt3,
				tol
			))
	const pierces = (pts: Pt3[], tri: Pt3[]) =>
		pts.some((_, i) => {
			const hit = segmentPiercesTriangle(pts[i], pts[(i + 1) % 3], tri[0], tri[1], tri[2])
			return hit !== null && !onShared(hit.point)
		})
	if (pierces(A, B) || pierces(B, A)) return true
	// Coplanar overlap with positive area (shared-edge neighbours only touch).
	const nA = [
		(A[1][1] - A[0][1]) * (A[2][2] - A[0][2]) - (A[1][2] - A[0][2]) * (A[2][1] - A[0][1]),
		(A[1][2] - A[0][2]) * (A[2][0] - A[0][0]) - (A[1][0] - A[0][0]) * (A[2][2] - A[0][2]),
		(A[1][0] - A[0][0]) * (A[2][1] - A[0][1]) - (A[1][1] - A[0][1]) * (A[2][0] - A[0][0]),
	]
	const nLen = Math.hypot(nA[0], nA[1], nA[2])
	if (
		nLen > 0 &&
		B.every(
			(p) =>
				Math.abs((p[0] - A[0][0]) * nA[0] + (p[1] - A[0][1]) * nA[1] + (p[2] - A[0][2]) * nA[2]) /
					nLen <=
				tol
		)
	) {
		const abs = [Math.abs(nA[0]), Math.abs(nA[1]), Math.abs(nA[2])]
		const drop = abs[0] >= abs[1] && abs[0] >= abs[2] ? 0 : abs[1] >= abs[2] ? 1 : 2
		const ax = ([0, 1, 2] as const).filter((x) => x !== drop) as [number, number]
		const P = (pts: Pt3[]) => pts.map((p) => [p[ax[0]], p[ax[1]]] as readonly [number, number])
		const pa = P(A)
		const pb = P(B)
		// Winding-independent positive-area overlap: Sutherland–Hodgman-clip
		// A by the (CCW-normalized) triangle B and measure the result.
		// Neighbours sharing only a vertex/edge clip to a point/segment of
		// zero area; any genuine overlap has positive area regardless of
		// either triangle's winding or which endpoints segments start at.
		const clipTri =
			signedArea2(pb[0][0], pb[0][1], pb[1][0], pb[1][1], pb[2][0], pb[2][1]) < 0
				? [pb[0], pb[2], pb[1]]
				: pb
		let clipped: [number, number][] = pa.map((p) => [p[0], p[1]] as [number, number])
		for (let e = 0; e < 3 && clipped.length > 0; e++) {
			const c0 = clipTri[e]
			const c1 = clipTri[(e + 1) % 3]
			const inside = (p: readonly [number, number]) =>
				signedArea2(c0[0], c0[1], c1[0], c1[1], p[0], p[1]) >= -1e-12
			const crossing = (p: readonly [number, number], q: readonly [number, number]) => {
				const cp = signedArea2(c0[0], c0[1], c1[0], c1[1], p[0], p[1])
				const cq = signedArea2(c0[0], c0[1], c1[0], c1[1], q[0], q[1])
				const t = cp / (cp - cq)
				return [p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])] as [number, number]
			}
			const next: [number, number][] = []
			for (let i = 0; i < clipped.length; i++) {
				const cur = clipped[i]
				const prev = clipped[(i + clipped.length - 1) % clipped.length]
				const curIn = inside(cur)
				const prevIn = inside(prev)
				if (curIn) {
					if (!prevIn) next.push(crossing(prev, cur))
					next.push(cur)
				} else if (prevIn) next.push(crossing(prev, cur))
			}
			clipped = next
		}
		let overlapArea = 0
		for (let i = 0; i < clipped.length; i++) {
			const a = clipped[i]
			const b = clipped[(i + 1) % clipped.length]
			overlapArea += a[0] * b[1] - b[0] * a[1]
		}
		if (Math.abs(overlapArea) / 2 > tol * tol) return true
	}
	return false
}

/**
 * Triangulate a simple planar hole loop and return cap faces wound
 * consistently with the adjacent surface (each boundary edge is traversed
 * opposite to the existing face), or a diagnostic when the loop is
 * unsuitable. The loop follows the boundary direction of the existing
 * faces, so cap triangles use the reversed loop order.
 */
function triangulateHoleCap(
	loop: readonly number[],
	vectors: readonly Vector3[],
	options: { allowNonPlanar?: boolean; existingFaces?: readonly Numbers3[] } = {}
): { faces: Numbers3[]; nonPlanar: boolean } | { issue: string } {
	const n = loop.length
	if (n < 3) return { issue: 'hole skipped: boundary loop has fewer than 3 vertices' }
	if (new Set(loop).size !== n)
		return { issue: 'hole skipped: boundary loop revisits a vertex (not a simple loop)' }
	const points = loop.map((i) => vectors[i])
	if (
		!points.every(
			(v) => v && Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2])
		)
	)
		return { issue: 'hole skipped: boundary loop references a non-finite vertex' }

	let diagonalSquared = 0
	for (let i = 0; i < n; i++) {
		const a = points[i]
		const b = points[(i + 1) % n]
		diagonalSquared = Math.max(
			diagonalSquared,
			(b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2 + (b[2] - a[2]) ** 2
		)
	}
	const edgeLength = Math.sqrt(diagonalSquared)
	if (!(edgeLength > 0)) return { issue: 'hole skipped: boundary loop has zero extent' }

	const normal = newellNormal(loop, vectors)
	const normalLength = Math.hypot(normal[0], normal[1], normal[2])

	// Planarity: every vertex must lie (within a scale-relative tolerance)
	// in the plane through the first vertex with the Newell normal. Skipped
	// when the loop has no net normal (zero area), which also lets the
	// simple-polygon check below name a bowtie self-intersecting rather than
	// zero-area.
	let nonPlanar = false
	if (normalLength > 0) {
		const origin = points[0]
		for (const p of points) {
			const distance =
				Math.abs(
					(p[0] - origin[0]) * normal[0] +
						(p[1] - origin[1]) * normal[1] +
						(p[2] - origin[2]) * normal[2]
				) / normalLength
			if (distance > edgeLength * 1e-6) {
				if (!options.allowNonPlanar) return { issue: 'hole skipped: non-planar boundary loop' }
				nonPlanar = true
				break
			}
		}
	}

	// Simple-polygon check (on the least-extent projection), after the
	// planarity check above. It still runs before the zero-area rejection
	// below, so a bowtie (zero net Newell area) is named self-intersecting.
	const extents = [0, 1, 2].map((axis) => {
		const values = points.map((p) => p[axis])
		return Math.max(...values) - Math.min(...values)
	})
	const extentDropAxis =
		extents[0] <= extents[1] && extents[0] <= extents[2] ? 0 : extents[1] <= extents[2] ? 1 : 2
	const extentAxes = ([0, 1, 2] as const).filter((a) => a !== extentDropAxis) as [number, number]
	// For the opt-in non-planar path the relevant projection is the dominant
	// Newell plane (the one the cap is triangulated in): the cap is lifted
	// from there, so simplicity there is what guarantees a graph surface.
	let simpleAxes: [number, number] = extentAxes
	if (nonPlanar) {
		const a3 = [Math.abs(normal[0]), Math.abs(normal[1]), Math.abs(normal[2])]
		const drop3 = a3[0] >= a3[1] && a3[0] >= a3[2] ? 0 : a3[1] >= a3[2] ? 1 : 2
		simpleAxes = ([0, 1, 2] as const).filter((a) => a !== drop3) as [number, number]
	}
	const extentProjected = points.map(
		(p) => [p[simpleAxes[0]], p[simpleAxes[1]]] as readonly [number, number]
	)
	for (let i = 0; i < n; i++) {
		for (let j = i + 1; j < n; j++) {
			if (j === i + 1 || (i === 0 && j === n - 1)) continue
			if (
				segmentsIntersect(
					extentProjected[i],
					extentProjected[(i + 1) % n],
					extentProjected[j],
					extentProjected[(j + 1) % n]
				)
			)
				return { issue: 'hole skipped: self-intersecting boundary loop' }
		}
	}

	if (!(normalLength > 0)) return { issue: 'hole skipped: boundary loop has zero area' }

	// Project onto the plane's dominant axis pair and triangulate with the
	// existing earcut triangulator (same one as src/algorithms/earcut.ts).
	const abs = [Math.abs(normal[0]), Math.abs(normal[1]), Math.abs(normal[2])]
	const dropAxis = abs[0] >= abs[1] && abs[0] >= abs[2] ? 0 : abs[1] >= abs[2] ? 1 : 2
	const axes = ([0, 1, 2] as const).filter((a) => a !== dropAxis) as [number, number]

	// Cap triangles must traverse boundary edges opposite to the existing
	// faces, i.e. the reverse of `loop`.
	const capLoop = [...loop].reverse()
	const flat = capLoop.flatMap((vi) => {
		const p = vectors[vi]
		return [p[axes[0]], p[axes[1]]]
	})
	const indices = earcut(flat)
	if (indices.length !== (n - 2) * 3)
		return { issue: 'hole skipped: triangulator could not fill boundary loop' }

	const faces: Numbers3[] = []
	let capArea = 0
	// Desired winding in the projection plane: that of the reversed cap
	// loop. Earcut normalizes its output internally, so normalize each
	// triangle by its projected signed area. (The 3D Newell dot would
	// mis-wind steep lifted triangles of a non-planar cap.)
	let capLoopSigned = 0
	const projPt = (vi: number) => [vectors[vi][axes[0]], vectors[vi][axes[1]]] as const
	for (let i = 0; i < n; i++) {
		const a = projPt(capLoop[i])
		const b = projPt(capLoop[(i + 1) % n])
		capLoopSigned += a[0] * b[1] - b[0] * a[1]
	}
	for (let t = 0; t < indices.length; t += 3) {
		let tri = [capLoop[indices[t]], capLoop[indices[t + 1]], capLoop[indices[t + 2]]] as Numbers3
		const [pa, pb, pc] = tri.map(projPt)
		const sa = signedArea2(pa[0], pa[1], pb[0], pb[1], pc[0], pc[1])
		if (sa !== 0 && Math.sign(sa) !== Math.sign(capLoopSigned)) tri = [tri[0], tri[2], tri[1]]
		faces.push(tri)
		capArea += triangleArea(tri, vectors)
	}

	if (nonPlanar) {
		// Validate in the projection plane: the lifted cap is a graph over
		// it, so projected areas must tile the projected loop exactly, every
		// projected triangle must wind with the reversed loop, no lifted
		// triangle may be degenerate, and the cap must not collide with
		// itself or the existing surface.
		const proj = (vi: number) => [vectors[vi][axes[0]], vectors[vi][axes[1]]] as const
		let loopSigned = 0
		const capProj = [...loop].reverse().map(proj)
		for (let i = 0; i < n; i++) {
			const a = capProj[i]
			const b = capProj[(i + 1) % n]
			loopSigned += a[0] * b[1] - b[0] * a[1]
		}
		const loopAreaP = Math.abs(loopSigned) / 2
		if (!(loopAreaP > 0)) return { issue: 'hole skipped: boundary loop has zero area' }
		let capAreaP = 0
		for (const tri of faces) {
			const [pa, pb, pc] = tri.map((vi) => vectors[vi])
			if (isDegenerateTriangle(pa[0], pa[1], pa[2], pb[0], pb[1], pb[2], pc[0], pc[1], pc[2]))
				return { issue: 'hole skipped: non-planar boundary loop' }
			const [a, b, c] = tri.map(proj)
			const sa = signedArea2(a[0], a[1], b[0], b[1], c[0], c[1])
			capAreaP += Math.abs(sa)
			if (sa === 0 || Math.sign(sa) !== Math.sign(loopSigned))
				return { issue: 'hole skipped: cap winding is inconsistent with the boundary' }
		}
		if (Math.abs(capAreaP - loopAreaP) > loopAreaP * 1e-6)
			return { issue: 'hole skipped: cap area does not match boundary loop area' }
		const tol = edgeLength * 1e-7
		for (let i = 0; i < faces.length; i++) {
			for (let j = i + 1; j < faces.length; j++)
				if (trianglesCollide(faces[i], faces[j], vectors, tol))
					return { issue: 'hole skipped: non-planar cap would intersect itself' }
			for (const existing of options.existingFaces ?? [])
				if (
					existing.every((vi) => Number.isInteger(vi) && vi >= 0 && vi < vectors.length) &&
					trianglesCollide(faces[i], existing as Numbers3, vectors, tol)
				)
					return {
						issue: 'hole skipped: non-planar cap would intersect the existing surface',
					}
		}
		return { faces, nonPlanar: true }
	}

	// Validate: cap area must equal the loop area (½·|Newell|); a mismatch
	// means triangles overlap or leave gaps outside the loop.
	const loopArea = normalLength / 2
	if (Math.abs(capArea - loopArea) > loopArea * 1e-6)
		return { issue: 'hole skipped: cap area does not match boundary loop area' }

	// Validate winding: every cap triangle's normal must agree with the
	// desired cap plane normal (opposite the loop's Newell normal, since
	// the cap loop is reversed).
	for (const tri of faces) {
		const [va, vb, vc] = tri.map((vi) => vectors[vi])
		const ux = vb[0] - va[0]
		const uy = vb[1] - va[1]
		const uz = vb[2] - va[2]
		const vx = vc[0] - va[0]
		const vy = vc[1] - va[1]
		const vz = vc[2] - va[2]
		const cx = uy * vz - uz * vy
		const cy = uz * vx - ux * vz
		const cz = ux * vy - uy * vx
		if (cx * -normal[0] + cy * -normal[1] + cz * -normal[2] <= 0)
			return { issue: 'hole skipped: cap winding is inconsistent with the boundary' }
	}

	return { faces, nonPlanar: false }
}

function triangleArea(face: Numbers3, vectors: readonly Vector3[]): number {
	const [a, b, c] = face.map((i) => vectors[i])
	const ux = b[0] - a[0]
	const uy = b[1] - a[1]
	const uz = b[2] - a[2]
	const vx = c[0] - a[0]
	const vy = c[1] - a[1]
	const vz = c[2] - a[2]
	return Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2
}

function signedVolumeOfFaces(
	faces: readonly Numbers3[],
	vectors: readonly Vector3[],
	indices?: readonly number[]
): number {
	let volume = 0
	const list = indices ?? faces.map((_, i) => i)
	for (const i of list) {
		const face = faces[i]
		const v1 = vectors[face[0]]
		const v2 = vectors[face[1]]
		const v3 = vectors[face[2]]
		const det =
			v1[0] * (v2[1] * v3[2] - v2[2] * v3[1]) +
			v1[1] * (v2[2] * v3[0] - v2[0] * v3[2]) +
			v1[2] * (v2[0] * v3[1] - v2[1] * v3[0])
		volume += det / 6
	}
	return volume
}

/**
 * Separate independently manifold shells that touch at a vertex or share
 * an edge (opt-in repair; see {@link RepairOptions}). Faces are copies —
 * the input arrays are never mutated — and duplicated vertices are
 * returned in `newVectors` (in append order) for the caller to append.
 *
 * @internal Not part of the public API (not re-exported from the package
 * index): the supported entry point is {@link repairMesh} with
 * `{ separateNonManifoldFans: true }`, which builds the result correctly.
 * The raw return value is easy to misuse — the duplicated vertices are
 * coincident copies, and feeding `faces` + appended `newVectors` to the
 * ordinary `Mesh`/`MeshBase` constructor welds them straight back
 * together (VectorMap dedup), silently losing the separation. If this
 * helper is used directly, the result mesh MUST be built with
 * `MeshBase.preservingTopology(faces, [...vectors, ...newVectors])`.
 *
 * A shared edge is split only when the incident faces partition, through
 * connections across manifold edges other than the shared edge, into
 * components each incident to the edge exactly twice. A vertex is split
 * only when its incident faces fall into disconnected fans (connected
 * around the vertex through two-face spokes) that are each closed
 * (0 boundary spokes) or a single open chain (2 boundary spokes). Every
 * other configuration is reported in `issues` and left untouched.
 */
export function separateNonManifoldFans(
	faces: readonly Numbers3[],
	vectors: readonly Vector3[]
): {
	faces: Numbers3[]
	newVectors: Vector3[]
	vertexFansSeparated: number
	edgesDuplicated: number
	issues: string[]
} {
	const result: Numbers3[] = faces.map((f) => [...f] as Numbers3)
	const verts: Vector3[] = [...vectors]
	const newVectors: Vector3[] = []
	const issues: string[] = []
	let vertexFansSeparated = 0
	let edgesDuplicated = 0
	const valid = (fi: number) =>
		result[fi].every((i) => Number.isInteger(i) && i >= 0 && i < verts.length) &&
		new Set(result[fi]).size === 3

	const buildEdgeFaces = () => {
		const map = new Map<string, number[]>()
		for (let fi = 0; fi < result.length; fi++) {
			if (!valid(fi)) continue
			const face = result[fi]
			for (let i = 0; i < 3; i++) {
				const key = edgeKey(face[i], face[(i + 1) % 3])
				const list = map.get(key)
				if (list) list.push(fi)
				else map.set(key, [fi])
			}
		}
		return map
	}
	const duplicateVertex = (v: number): number => {
		const copy = [...verts[v]] as Vector3
		verts.push(copy)
		newVectors.push(copy)
		return verts.length - 1
	}

	// --- Shared-edge separation (first: it re-homes both endpoints) ---
	const unresolvedEdges = new Set<string>()
	for (let guard = result.length + vectors.length + 10; guard > 0; guard--) {
		const edgeFaces = buildEdgeFaces()
		const target = [...edgeFaces.entries()].find(
			([key, list]) => list.length > 2 && !unresolvedEdges.has(key)
		)
		if (!target) break
		const [key, incident] = target
		const [a, b] = key.split('-').map(Number)
		// Face components through manifold edges other than the shared edge.
		const adjacent = (fi: number): number[] => {
			const out: number[] = []
			const face = result[fi]
			for (let i = 0; i < 3; i++) {
				const k = edgeKey(face[i], face[(i + 1) % 3])
				if (k === key) continue
				const list = edgeFaces.get(k) ?? []
				if (list.length !== 2) continue
				for (const other of list) if (other !== fi) out.push(other)
			}
			return out
		}
		const seen = new Set<number>()
		const components: number[][] = []
		for (const seed of incident) {
			if (seen.has(seed)) continue
			const comp: number[] = []
			const stack = [seed]
			seen.add(seed)
			while (stack.length > 0) {
				const cur = stack.pop() as number
				comp.push(cur)
				for (const nb of adjacent(cur)) {
					if (!seen.has(nb)) {
						seen.add(nb)
						stack.push(nb)
					}
				}
			}
			components.push(comp)
		}
		const perComponent = components.map((comp) => comp.filter((fi) => incident.includes(fi)).length)
		if (components.length >= 2 && perComponent.every((c) => c === 2)) {
			for (const comp of components.slice(1)) {
				const aCopy = duplicateVertex(a)
				const bCopy = duplicateVertex(b)
				for (const fi of comp)
					result[fi] = result[fi].map((v) =>
						v === a ? aCopy : v === b ? bCopy : v
					) as unknown as Numbers3
				edgesDuplicated++
			}
		} else {
			unresolvedEdges.add(key)
			issues.push(
				`non-manifold edge ${a}-${b}: ${incident.length} incident face(s) do not partition into manifold shells; left as-is`
			)
		}
	}

	// --- Vertex-fan separation ---
	const originalVertexCount = vectors.length
	for (let v = 0; v < originalVertexCount; v++) {
		const incident: number[] = []
		for (let fi = 0; fi < result.length; fi++)
			if (valid(fi) && result[fi].includes(v)) incident.push(fi)
		if (incident.length < 2) continue
		const spokes = new Map<number, number[]>()
		for (const fi of incident)
			for (const other of result[fi]) {
				if (other === v) continue
				const list = spokes.get(other)
				if (list) list.push(fi)
				else spokes.set(other, [fi])
			}
		if ([...spokes.values()].some((list) => list.length > 2)) continue // shared-edge case above
		// Fans: faces connected around v through exactly-two-face spokes.
		const seen = new Set<number>()
		const components: number[][] = []
		for (const seed of incident) {
			if (seen.has(seed)) continue
			const comp: number[] = []
			const stack = [seed]
			seen.add(seed)
			while (stack.length > 0) {
				const cur = stack.pop() as number
				comp.push(cur)
				for (const other of result[cur]) {
					if (other === v) continue
					const list = spokes.get(other) ?? []
					if (list.length !== 2) continue
					for (const nb of list) {
						if (nb !== cur && !seen.has(nb)) {
							seen.add(nb)
							stack.push(nb)
						}
					}
				}
			}
			components.push(comp)
		}
		if (components.length < 2) continue
		const boundarySpokes = (comp: number[]) =>
			[...spokes.entries()].filter(([, list]) => list.length === 1 && comp.includes(list[0])).length
		if (!components.every((c) => boundarySpokes(c) === 0 || boundarySpokes(c) === 2)) {
			issues.push(
				`non-manifold vertex ${v}: incident fans are not independently manifold; left as-is`
			)
			continue
		}
		for (const comp of components.slice(1)) {
			const copy = duplicateVertex(v)
			for (const fi of comp)
				result[fi] = result[fi].map((x) => (x === v ? copy : x)) as unknown as Numbers3
			vertexFansSeparated++
		}
	}

	return { faces: result, newVectors, vertexFansSeparated, edgesDuplicated, issues }
}

/**
 * Orient connected triangles consistently through adjacency, then flip each
 * connected component whose signed volume is negative.
 *
 * A global volume-sign flip alone cannot repair a single locally reversed
 * triangle in an otherwise outward mesh: the total volume stays positive
 * while neighbouring faces conflict. BFS propagation re-winds each face
 * that disagrees with its already-oriented neighbour across their shared
 * edge. A component that cannot be oriented consistently (non-orientable,
 * e.g. a Möbius strip) is left as-is and reported in `issues`.
 *
 * Returns a new face array; never mutates input.
 */
export function repairNormals(
	faces: Numbers3[],
	vectors: readonly Vector3[]
): { faces: Numbers3[]; flipped: boolean; reoriented: number; issues: string[] } {
	const result: Numbers3[] = faces.map((f) => [...f] as Numbers3)
	const issues: string[] = []
	let reoriented = 0
	let flipped = false
	if (result.length === 0) return { faces: result, flipped, reoriented, issues }

	const edgeFaces = new Map<string, number[]>()
	for (let fi = 0; fi < result.length; fi++) {
		const face = result[fi]
		for (let i = 0; i < 3; i++) {
			const key = edgeKey(face[i], face[(i + 1) % 3])
			const list = edgeFaces.get(key)
			if (list) list.push(fi)
			else edgeFaces.set(key, [fi])
		}
	}

	const nonManifoldEdges = [...edgeFaces.values()].filter((list) => list.length > 2).length
	if (nonManifoldEdges > 0)
		issues.push(
			`non-manifold edges: ${nonManifoldEdges} edge(s) shared by more than 2 faces (orientation not propagated across them)`
		)

	const visited = new Array<boolean>(result.length).fill(false)
	const flipResultFace = (fi: number) => {
		const f = result[fi]
		result[fi] = [f[0], f[2], f[1]]
	}
	// Does `face` traverse the undirected edge {a,b} in direction a->b,
	// once a buffered flip parity is applied to it?
	const traverses = (face: Numbers3, a: number, b: number, flippedParity = false) => {
		const from = flippedParity ? b : a
		const to = flippedParity ? a : b
		for (let i = 0; i < 3; i++) if (face[i] === from && face[(i + 1) % 3] === to) return true
		return false
	}

	for (let seed = 0; seed < result.length; seed++) {
		if (visited[seed]) continue
		// Connected component via edges shared by exactly two faces only:
		// propagating through a non-manifold edge would misdiagnose an
		// orientable-but-non-manifold mesh as non-orientable.
		const component: number[] = []
		const stack = [seed]
		visited[seed] = true
		while (stack.length > 0) {
			const current = stack.pop() as number
			component.push(current)
			const face = result[current]
			for (let i = 0; i < 3; i++) {
				const neighbours = edgeFaces.get(edgeKey(face[i], face[(i + 1) % 3])) ?? []
				if (neighbours.length !== 2) continue
				for (const other of neighbours) {
					if (other === current || visited[other]) continue
					visited[other] = true
					stack.push(other)
				}
			}
		}

		// Buffer this component's flips by parity and commit them only if
		// the component proves orientable; otherwise its faces are returned
		// exactly as input, as the diagnostic below states.
		const parity = new Map<number, boolean>()
		parity.set(component[0], false)
		const queue = [component[0]]
		let orientable = true
		while (queue.length > 0 && orientable) {
			const current = queue.shift() as number
			const face = result[current]
			const currentFlipped = parity.get(current) ?? false
			for (let i = 0; i < 3; i++) {
				const a = face[i]
				const b = face[(i + 1) % 3]
				const neighbours = edgeFaces.get(edgeKey(a, b)) ?? []
				if (neighbours.length !== 2) continue
				const other = neighbours[0] === current ? neighbours[1] : neighbours[0]
				// `other` must traverse a->b exactly when `current` (with its
				// parity applied) does not, so they agree across the edge.
				const otherFlipped =
					traverses(result[other], a, b, false) === traverses(face, a, b, currentFlipped)
				if (!parity.has(other)) {
					parity.set(other, otherFlipped)
					queue.push(other)
				} else if (parity.get(other) !== otherFlipped) {
					// Already assigned, but consistency demands the opposite
					// parity: the component cannot be oriented consistently.
					orientable = false
					break
				}
			}
		}
		if (!orientable) {
			issues.push(`non-orientable component (${component.length} faces) left as-is`)
			continue
		}
		for (const fi of component) {
			if (parity.get(fi)) {
				flipResultFace(fi)
				reoriented++
			}
		}
		if (signedVolumeOfFaces(result, vectors, component) < 0) {
			for (const fi of component) flipResultFace(fi)
			flipped = true
		}
	}

	return { faces: result, flipped, reoriented, issues }
}

/**
 * One-line human-readable summary of a {@link RepairReport}, shared by the
 * viewer toast and the parameters panel so the two cannot drift apart.
 */
export function repairReportText(report: RepairReport): string {
	const parts: string[] = []
	if (report.normalsFlipped) parts.push('normals flipped')
	if (report.reoriented > 0) parts.push(`${report.reoriented} faces re-oriented`)
	if (report.degenerateRemoved > 0)
		parts.push(`${report.degenerateRemoved} degenerate faces removed`)
	if (report.holesFilled > 0) parts.push(`${report.holesFilled} holes filled`)
	if (report.nonPlanarHolesFilled)
		parts.push(`${report.nonPlanarHolesFilled} non-planar holes filled`)
	if (report.vertexFansSeparated)
		parts.push(`${report.vertexFansSeparated} vertex fan(s) separated`)
	if (report.edgesDuplicated) parts.push(`${report.edgesDuplicated} shared edge(s) duplicated`)
	if (report.issues.length > 0) parts.push(`${report.issues.length} issue(s) skipped`)
	return parts.length > 0 ? parts.join(', ') : 'no changes needed'
}

/**
 * Scale-independent collinearity test shared by degenerate-face removal and
 * boolean cleanup: a triangle is degenerate when its (doubled) area is zero
 * or negligible next to the squared lengths of its own edges, so valid small
 * triangles survive. Non-finite coordinates (including NaN) are reported as
 * degenerate.
 */
export function isDegenerateTriangle(
	ax: number,
	ay: number,
	az: number,
	bx: number,
	by: number,
	bz: number,
	cx: number,
	cy: number,
	cz: number
): boolean {
	const e1x = bx - ax
	const e1y = by - ay
	const e1z = bz - az
	const e2x = cx - ax
	const e2y = cy - ay
	const e2z = cz - az
	const nx = e1y * e2z - e1z * e2y
	const ny = e1z * e2x - e1x * e2z
	const nz = e1x * e2y - e1y * e2x
	const doubleAreaSquared = nx * nx + ny * ny + nz * nz
	const e1Squared = e1x * e1x + e1y * e1y + e1z * e1z
	const e2Squared = e2x * e2x + e2y * e2y + e2z * e2z
	// Scale-relative collinearity: |e1 x e2|^2 negligible vs |e1|^2|e2|^2.
	return !(doubleAreaSquared > 0 && doubleAreaSquared > e1Squared * e2Squared * 1e-24)
}

/**
 * Remove zero-area (collinear) faces. Zero-area is judged scale-
 * independently — a face is degenerate only when its (doubled) area is
 * negligible next to the squared lengths of its own edges — mirroring
 * `analyzeGeometry`, so valid small triangles are never discarded by an
 * absolute cutoff. Faces with invalid indices or non-finite vertices are
 * skipped and counted in `invalid` rather than throwing.
 */
export function removeDegenerateFaces(
	faces: Numbers3[],
	vectors: readonly Vector3[]
): { faces: Numbers3[]; removed: number; invalid: number } {
	const result: Numbers3[] = []
	let invalid = 0
	for (const face of faces) {
		const [a, b, c] = face
		if (![a, b, c].every((i) => Number.isInteger(i) && i >= 0 && i < vectors.length)) {
			invalid++
			continue
		}
		const v1 = vectors[a]
		const v2 = vectors[b]
		const v3 = vectors[c]
		if (
			![v1, v2, v3].every(
				(v) => Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2])
			)
		) {
			invalid++
			continue
		}
		if (!isDegenerateTriangle(v1[0], v1[1], v1[2], v2[0], v2[1], v2[2], v3[0], v3[1], v3[2])) {
			result.push(face)
		}
	}
	return { faces: result, removed: faces.length - result.length - invalid, invalid }
}

/**
 * Detect boundary edge loops and fill each simple planar loop by projecting
 * it onto its dominant plane and triangulating with earcut. Cap faces reuse
 * the existing ring vertices (no centroid vertex is added) and are wound
 * consistently with the adjacent surface. Ambiguous, self-intersecting, or
 * non-planar loops are skipped and reported in `skipped` instead of being
 * filled with an invented cap.
 *
 * (`newVectors` is retained for API compatibility and is always empty.)
 *
 * Returns a new face array (the input array is not mutated) plus any new
 * vectors to append (always empty: caps reuse existing vertices).
 */
export function fillHoles(
	faces: Numbers3[],
	vectors: readonly Vector3[],
	options: boolean | RepairOptions = false
): {
	faces: Numbers3[]
	newVectors: Vector3[]
	holesFilled: number
	nonPlanarHolesFilled: number
	skipped: string[]
} {
	const allowNonPlanar =
		typeof options === 'boolean' ? options : options.fillNonPlanarHoles === true
	const { loops, issues } = buildBoundaryLoops(faces)
	const skipped: string[] = [...issues]
	const newFaces: Numbers3[] = faces.map((f) => [...f] as Numbers3)
	let holesFilled = 0
	let nonPlanarHolesFilled = 0

	for (const loop of loops) {
		const cap = triangulateHoleCap(loop, vectors, {
			allowNonPlanar,
			existingFaces: newFaces,
		})
		if ('issue' in cap) {
			skipped.push(cap.issue)
			continue
		}
		newFaces.push(...cap.faces)
		holesFilled++
		if (cap.nonPlanar) nonPlanarHolesFilled++
	}

	return { faces: newFaces, newVectors: [], holesFilled, nonPlanarHolesFilled, skipped }
}

/**
 * Run all available repair operations on a mesh.
 * Returns a brand-new Mesh (never mutates the original) and a report of actions taken.
 */
export function repairMesh(
	mesh: AMesh,
	options: RepairOptions = {}
): { repaired: MeshBase; report: RepairReport } {
	let faces: Numbers3[] = mesh.faces.map((f) => [...f] as Numbers3)
	const vectors: Vector3[] = mesh.vectors.map((v) => [...v] as Vector3)

	const report: RepairReport = {
		normalsFlipped: false,
		reoriented: 0,
		degenerateRemoved: 0,
		holesFilled: 0,
		nonPlanarHolesFilled: 0,
		vertexFansSeparated: 0,
		edgesDuplicated: 0,
		issues: [],
		totalActions: 0,
	}

	// 1. Remove degenerate (zero-area) faces first so they cannot block
	// orientation propagation or boundary tracing. Faces with invalid
	// indices or non-finite vertices are dropped and reported (as
	// `analyzeGeometry` flags them) instead of throwing.
	const dr = removeDegenerateFaces(faces, vectors)
	faces = dr.faces
	report.degenerateRemoved = dr.removed
	if (dr.invalid > 0)
		report.issues.push(`${dr.invalid} face(s) with invalid indices or non-finite vertices removed`)

	// 2. Opt-in: separate touching vertex fans / shared edges before
	// orientation, so each resulting shell is oriented independently.
	// Runs only when requested; unresolved topology is reported.
	if (options.separateNonManifoldFans) {
		const sep = separateNonManifoldFans(faces, vectors)
		faces = sep.faces
		vectors.push(...sep.newVectors)
		report.vertexFansSeparated = sep.vertexFansSeparated
		report.edgesDuplicated = sep.edgesDuplicated
		report.issues.push(...sep.issues)
	}

	// 3. Orient faces consistently through adjacency (this also flips each
	// component whose signed volume is negative).
	const nr = repairNormals(faces, vectors)
	faces = nr.faces
	report.normalsFlipped = nr.flipped
	report.reoriented = nr.reoriented
	report.issues.push(...nr.issues)

	// 4. Fill boundary holes (simple planar loops by default; non-planar
	// loops only with the opt-in, others are reported).
	const hr = fillHoles(faces, vectors, options)
	faces = hr.faces
	report.holesFilled = hr.holesFilled
	report.nonPlanarHolesFilled = hr.nonPlanarHolesFilled
	report.issues.push(...hr.skipped)

	report.totalActions =
		(report.normalsFlipped ? 1 : 0) +
		report.reoriented +
		report.degenerateRemoved +
		report.holesFilled +
		(report.vertexFansSeparated ?? 0) +
		(report.edgesDuplicated ?? 0)

	// Split vertices/edges are coincident copies by design; the ordinary
	// MeshBase constructor welds coincident vertices (VectorMap dedup),
	// silently undoing the separation — and on a *repeat* repair, where no
	// new split ran, it would re-weld a previously separated mesh back
	// into a non-manifold one with no issue reported. So whenever fan
	// separation is enabled, preserve topology exactly (even when this
	// call split nothing, e.g. re-repairing an already-separated mesh).
	// Default repair keeps the constructor's welding behavior.
	const preserve = options.separateNonManifoldFans === true
	return {
		repaired: preserve ? MeshBase.preservingTopology(faces, vectors) : new MeshBase(faces, vectors),
		report,
	}
}
