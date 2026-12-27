import { planeFrame } from './geometry-utils'
import { MaybePromise, maybeAwait } from './ts/async'
import di from './ts/di'
import { Vector2, Vector3 } from './types/bunches'
import { Contour, Polygon, Shape } from './types/contour'
import { AMesh, MeshBase } from './types/mesh'

const { union2 } = di()

type V3 = [number, number, number]
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: V3, b: V3): V3 => [
	a[1] * b[2] - a[2] * b[1],
	a[2] * b[0] - a[0] * b[2],
	a[0] * b[1] - a[1] * b[0],
]
const len = (a: V3): number => Math.hypot(a[0], a[1], a[2])
const toV3 = (v: readonly number[]): V3 => [v[0], v[1], v[2]]

function normalizedNormal(normal: Vector3, label: string): V3 {
	if (![...normal].every(Number.isFinite)) throw new Error(`${label} must have finite components`)
	const scale = Math.max(Math.abs(normal[0]), Math.abs(normal[1]), Math.abs(normal[2]))
	if (scale === 0) throw new Error(`${label} must be a non-zero vector`)
	const scaled = [normal[0] / scale, normal[1] / scale, normal[2] / scale]
	const l = Math.hypot(...scaled)
	return scaled.map((c) => c / l) as V3
}

/**
 * Orthographically project a mesh onto the plane through `origin`
 * (default origin) with the given `normal`, returning the union of the
 * projected triangles as a 2D contour in the deterministic section plane
 * frame (`planeFrame`): `u` is the axis least parallel to the normalized
 * normal projected into the plane, `v = n × u`, and a 3D point `p` maps
 * to `((p − origin)·u, (p − origin)·v)`. Overlapping projected triangles
 * are unioned (no duplicate regions); triangles that collapse to a line
 * or point in projection, faces with invalid indices, and faces touching
 * non-finite vertices are skipped. A zero/non-finite normal or a
 * non-finite origin throws. Returns a `MaybePromise` because contour
 * union goes through the active 2D backend (like contour booleans).
 */
export function projectMesh(
	mesh: AMesh,
	normal: Vector3,
	origin: Vector3 = new Vector3(0, 0, 0)
): MaybePromise<Contour> {
	const n = normalizedNormal(normal, 'projection normal')
	if (![...origin].every(Number.isFinite))
		throw new Error('projection origin must have finite components')
	const { u, v } = planeFrame(n)
	const faces = mesh.faces
	const vectors = mesh.vectors

	// Collapse tolerance is per-triangle (relative to that triangle's own
	// 2D edge lengths, below), never a whole-mesh bounding box: an
	// unreferenced stray vertex far away must not empty a unit mesh, and
	// a tiny valid triangle in a huge mesh must not be discarded.
	const to2D = (p: readonly number[]): Vector2 => {
		const dx = p[0] - origin[0]
		const dy = p[1] - origin[1]
		const dz = p[2] - origin[2]
		return new Vector2(dx * u[0] + dy * u[1] + dz * u[2], dx * v[0] + dy * v[1] + dz * v[2])
	}

	const triangles: Contour[] = []
	for (const face of faces) {
		if (!face || face.length !== 3) continue
		const indices = [face[0], face[1], face[2]]
		if (!indices.every((i) => Number.isInteger(i) && i >= 0 && i < vectors.length)) continue
		const verts = indices.map((i) => vectors[i])
		if (
			!verts.every(
				(p) => p && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(p[2])
			)
		)
			continue
		const pts = verts.map(to2D)
		const twiceArea =
			(pts[1].x - pts[0].x) * (pts[2].y - pts[0].y) - (pts[2].x - pts[0].x) * (pts[1].y - pts[0].y)
		// Scale-independent collinearity test: |sin(angle)| at the first
		// vertex below ~1e-12 (or a zero-length edge) is a collapsed view.
		const e1 = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)
		const e2 = Math.hypot(pts[2].x - pts[0].x, pts[2].y - pts[0].y)
		if (!(Math.abs(twiceArea) > 1e-12 * e1 * e2)) continue
		// Orient CCW so every triangle contributes positive area to the union,
		// regardless of whether its 3D face points toward or away from `normal`.
		const oriented = twiceArea > 0 ? pts : [pts[0], pts[2], pts[1]]
		triangles.push(new Contour(new Shape(new Polygon(...oriented))))
	}
	if (triangles.length === 0) return new Contour()
	if (triangles.length === 1) return triangles[0]
	return unionTrianglesChunked(triangles)
}

/**
 * Union many triangle contours without spreading them into a single call
 * (argument-count limits throw `RangeError` on ~150k faces). Triangles
 * are unioned in bounded chunks, then chunk results are pairwise
 * combined level by level. `MaybePromise` is preserved: a synchronous
 * backend stays synchronous, an async one chains via `maybeAwait`.
 */
function unionTrianglesChunked(triangles: Contour[]): MaybePromise<Contour> {
	const CHUNK = 512
	let level: MaybePromise<Contour>[] = []
	for (let i = 0; i < triangles.length; i += CHUNK) {
		const chunk = triangles.slice(i, i + CHUNK)
		level.push(union2(chunk[0], ...chunk.slice(1)) as MaybePromise<Contour>)
	}
	while (level.length > 1) {
		const next: MaybePromise<Contour>[] = []
		for (let i = 0; i < level.length; i += 2) {
			if (i + 1 >= level.length) next.push(level[i])
			else
				next.push(
					maybeAwait([level[i], level[i + 1]], ([a, b]) => union2(a, b)) as MaybePromise<Contour>
				)
		}
		level = next
	}
	return level[0]
}

/**
 * Give a planar, orientable open patch a thickness (see
 * `openspec/changes/add-mesh-projection-and-thickening/design.md`).
 *
 * The patch is offset by half the thickness along its plane normal on
 * each side: the positive side keeps the input winding, the negative
 * side is reversed, and every boundary edge (outer loops and hole rims
 * alike) is stitched with a two-triangle rim wall, producing one closed,
 * consistently oriented solid whose two sides are exactly `thickness`
 * apart along the normal. Only vertices used by faces appear in the
 * output (positive offsets first, then negative), and the input is
 * never mutated.
 *
 * Throws when `thickness` is non-positive/non-finite or below the
 * floating-point resolution at the patch's coordinate magnitude, when
 * the patch is empty, non-planar, non-manifold (edge or vertex), or
 * inconsistently oriented, when any connected component is closed or
 * wound opposite to the others, or when any referenced vertex is
 * non-finite or a face is degenerate. Curved patches are rejected —
 * build the planar patch (e.g. from a contour extrusion) and thicken that.
 */
export function thickenMesh(mesh: AMesh, thickness: number): MeshBase {
	if (!Number.isFinite(thickness) || thickness <= 0)
		throw new Error(`thicken thickness must be a finite positive number (got ${thickness})`)

	const faces = mesh.faces
	const vectors = mesh.vectors
	if (!faces || faces.length === 0)
		throw new Error('thicken requires a non-empty open planar patch (got an empty mesh)')

	// Validate faces/vertices and remap used vertices (input order).
	const remap = new Map<number, number>()
	const used: V3[] = []
	const localFaces: [number, number, number][] = []
	for (const face of faces) {
		if (!face || face.length !== 3)
			throw new Error('thicken requires a planar open patch: every face must have three indices')
		const idx = [face[0], face[1], face[2]]
		if (!idx.every((i) => Number.isInteger(i) && i >= 0 && i < vectors.length))
			throw new Error('thicken requires a planar open patch: face index out of range')
		if (idx[0] === idx[1] || idx[1] === idx[2] || idx[2] === idx[0])
			throw new Error('thicken requires a planar open patch: degenerate face')
		const local = idx.map((i) => {
			let li = remap.get(i)
			if (li === undefined) {
				const p = vectors[i]
				if (!p || !Number.isFinite(p[0]) || !Number.isFinite(p[1]) || !Number.isFinite(p[2]))
					throw new Error('thicken requires a planar open patch: non-finite vertex')
				li = used.length
				remap.set(i, li)
				used.push(toV3(p))
			}
			return li
		}) as [number, number, number]
		localFaces.push(local)
	}

	// Bounding-box diagonal for scale-relative tolerances. Loop (never
	// spread into Math.min/max): argument spreading throws RangeError
	// on very large inputs.
	let lo0 = Number.POSITIVE_INFINITY
	let lo1 = Number.POSITIVE_INFINITY
	let lo2 = Number.POSITIVE_INFINITY
	let hi0 = Number.NEGATIVE_INFINITY
	let hi1 = Number.NEGATIVE_INFINITY
	let hi2 = Number.NEGATIVE_INFINITY
	for (const p of used) {
		lo0 = Math.min(lo0, p[0])
		lo1 = Math.min(lo1, p[1])
		lo2 = Math.min(lo2, p[2])
		hi0 = Math.max(hi0, p[0])
		hi1 = Math.max(hi1, p[1])
		hi2 = Math.max(hi2, p[2])
	}
	const diag = Math.max(hi0 - lo0, hi1 - lo1, hi2 - lo2)
	if (!(diag > 0)) throw new Error('thicken requires a planar open patch: degenerate patch')
	const planeTol = diag * 1e-7

	// Face normals; reject degenerate faces, then check planarity.
	const unitNormals: V3[] = []
	for (const face of localFaces) {
		const [a, b, c] = face.map((i) => used[i]) as [V3, V3, V3]
		const cr = cross(sub(b, a), sub(c, a))
		const l = len(cr)
		if (!(l > 0) || !Number.isFinite(l))
			throw new Error('thicken requires a planar open patch: degenerate face')
		// Collinearity (relative) rather than an absolute area cutoff.
		const e1 = len(sub(b, a))
		const e2 = len(sub(c, a))
		if (l <= 1e-12 * e1 * e2)
			throw new Error('thicken requires a planar open patch: degenerate face')
		unitNormals.push([cr[0] / l, cr[1] / l, cr[2] / l])
	}
	// Edge manifold/orientation checks; collect directed boundary edges.
	// This runs before the normal-direction check so a closed component
	// mixed with an open one is reported as closed, not as non-planar.
	interface EdgeUse {
		from: number
		to: number
		face: number
	}
	const edgeUses = new Map<string, EdgeUse[]>()
	const keyOf = (a: number, b: number) => (a < b ? `${a}:${b}` : `${b}:${a}`)
	localFaces.forEach((face, fi) => {
		for (let e = 0; e < 3; e++) {
			const a = face[e]
			const b = face[(e + 1) % 3]
			const key = keyOf(a, b)
			const uses = edgeUses.get(key)
			if (uses) uses.push({ from: a, to: b, face: fi })
			else edgeUses.set(key, [{ from: a, to: b, face: fi }])
		}
	})
	const boundary: EdgeUse[] = []
	// Face adjacency through shared edges, for connected components.
	const faceNeighbours: Set<number>[] = localFaces.map(() => new Set<number>())
	for (const uses of edgeUses.values()) {
		if (uses.length > 2)
			throw new Error(
				'thicken requires a manifold open patch: an edge is shared by more than two faces'
			)
		if (uses.length === 2) {
			if (uses[0].from === uses[1].from)
				throw new Error('thicken requires an orientable patch: inconsistently oriented faces')
			faceNeighbours[uses[0].face].add(uses[1].face)
			faceNeighbours[uses[1].face].add(uses[0].face)
		} else {
			boundary.push(uses[0])
		}
	}
	// Every connected component must be open: a closed component beside
	// an open one would otherwise be doubled into coincident shells
	// whose volumes cancel (degenerate, not a solid).
	const componentOfFace = new Array<number>(localFaces.length).fill(-1)
	const componentBoundary = new Array<number>(localFaces.length).fill(0)
	for (const use of boundary) componentBoundary[use.face]++
	let componentCount = 0
	for (let fi = 0; fi < localFaces.length; fi++) {
		if (componentOfFace[fi] !== -1) continue
		const id = componentCount++
		let boundaryInComponent = 0
		const stack = [fi]
		componentOfFace[fi] = id
		while (stack.length) {
			const cur = stack.pop()!
			boundaryInComponent += componentBoundary[cur]
			for (const nb of faceNeighbours[cur]) {
				if (componentOfFace[nb] === -1) {
					componentOfFace[nb] = id
					stack.push(nb)
				}
			}
		}
		if (boundaryInComponent === 0)
			throw new Error(
				'thicken requires an open patch: a connected component is closed and has no boundary to stitch'
			)
	}

	// All faces must face the same way: an opposite-wound component is
	// rejected by signed dot, not absolute value (abs would thicken a
	// reversed patch into cancelling shells with degenerate volume).
	const n0 = unitNormals[0]
	for (const fn of unitNormals) {
		if (dot(fn, n0) < 1 - 1e-9)
			throw new Error(
				'thicken requires a planar orientable patch: face normals are not all parallel in the same direction (curved, bent, or opposite-wound patch)'
			)
	}
	const refPoint = used[localFaces[0][0]]
	for (const p of used) {
		if (Math.abs(dot(sub(p, refPoint), n0)) > planeTol)
			throw new Error('thicken requires a planar patch: vertices do not lie in one plane')
	}
	const n = n0

	// Vertex-manifold check: the faces around each vertex must form one fan.
	const incident = used.map(() => [] as number[])
	localFaces.forEach((face, fi) => {
		for (const i of face) incident[i].push(fi)
	})
	for (let vi = 0; vi < used.length; vi++) {
		const fis = incident[vi]
		if (fis.length <= 1) continue
		// Link graph over the other two vertices of each incident face.
		const link = new Map<number, Set<number>>()
		const neighbours = new Set<number>()
		for (const fi of fis) {
			const others = localFaces[fi].filter((i) => i !== vi)
			for (const o of others) neighbours.add(o)
			const a = link.get(others[0]) ?? new Set<number>()
			a.add(others[1])
			link.set(others[0], a)
			const b = link.get(others[1]) ?? new Set<number>()
			b.add(others[0])
			link.set(others[1], b)
		}
		const start = neighbours.values().next().value as number
		const seen = new Set([start])
		const stack = [start]
		while (stack.length) {
			const cur = stack.pop()!
			for (const nb of link.get(cur) ?? []) {
				if (!seen.has(nb)) {
					seen.add(nb)
					stack.push(nb)
				}
			}
		}
		if (seen.size !== neighbours.size)
			throw new Error('thicken requires a manifold open patch: a vertex joins disconnected fans')
	}

	// Offset both sides by half the thickness along the patch normal.
	const half = thickness / 2
	const topRaw: V3[] = used.map(
		(p) => [p[0] + n[0] * half, p[1] + n[1] * half, p[2] + n[2] * half] as V3
	)
	const bottomRaw: V3[] = used.map(
		(p) => [p[0] - n[0] * half, p[1] - n[1] * half, p[2] - n[2] * half] as V3
	)
	// Floating-point resolution check: at large coordinate magnitudes a
	// tiny thickness can round away entirely (±half lands on the same
	// double), silently producing a degenerate zero-volume solid. The
	// realised top/bottom separation along the normal must be a
	// plausible fraction of the requested thickness for every vertex.
	for (let vi = 0; vi < used.length; vi++) {
		const separation = dot(sub(topRaw[vi], bottomRaw[vi]), n)
		if (!(separation >= thickness * 0.5)) {
			const magnitude = Math.max(
				Math.abs(used[vi][0]),
				Math.abs(used[vi][1]),
				Math.abs(used[vi][2])
			)
			throw new Error(
				`thicken thickness ${thickness} is below the floating-point resolution at coordinate magnitude ${magnitude}: offset sides collapse (separation ${separation}); use a larger thickness or move the patch closer to the origin`
			)
		}
	}
	const top = topRaw.map((p) => new Vector3(p[0], p[1], p[2]))
	const bottom = bottomRaw.map((p) => new Vector3(p[0], p[1], p[2]))
	const offset = used.length
	const outFaces: [number, number, number][] = []
	for (const face of localFaces) {
		outFaces.push(face)
		outFaces.push([face[0] + offset, face[2] + offset, face[1] + offset])
	}
	// Rim walls: the boundary edge a->b (as directed in the positive side)
	// is traversed b->a by the rim so shared edges oppose, and the rim
	// normal points away from the patch interior (including into holes).
	for (const { from, to } of boundary) {
		outFaces.push([to, from, from + offset])
		outFaces.push([to, from + offset, to + offset])
	}
	return MeshBase.preservingTopology(outFaces, [...top, ...bottom])
}
