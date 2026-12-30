import { analyzeGeometry } from './geometry-utils'
import { copyMeshSelectionMetadata } from './selection-metadata'
import { Vector3 } from './types/bunches'
import { AMesh, MeshBase } from './types/mesh'

type V3 = [number, number, number]
type Numbers3 = readonly [number, number, number]

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: V3, b: V3): V3 => [
	a[1] * b[2] - a[2] * b[1],
	a[2] * b[0] - a[0] * b[2],
	a[0] * b[1] - a[1] * b[0],
]
const len = (a: V3): number => Math.hypot(a[0], a[1], a[2])
const norm = (a: V3): V3 => {
	const l = len(a)
	return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]
}
const toV3 = (v: readonly number[]): V3 => [v[0], v[1], v[2]]

interface Plane {
	normal: V3
	offset: number // normal · p
}

/** Solve n_i · x = rhs_i for three planes via the dual basis; null when (near-)singular. */
function solvePlanes(planes: [Plane, Plane, Plane], rhs: [number, number, number]): V3 | null {
	const [a, b, c] = planes.map((p) => p.normal)
	const det = dot(a, cross(b, c))
	if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null
	// Dual vectors m1=(b×c)/det etc. satisfy a·m1=1, b·m1=c·m1=0, so
	// x = rhs0·m1 + rhs1·m2 + rhs2·m3 solves the system.
	const m1 = cross(b, c)
	const m2 = cross(c, a)
	const m3 = cross(a, b)
	const sol: V3 = [
		(rhs[0] * m1[0] + rhs[1] * m2[0] + rhs[2] * m3[0]) / det,
		(rhs[0] * m1[1] + rhs[1] * m2[1] + rhs[2] * m3[1]) / det,
		(rhs[0] * m1[2] + rhs[1] * m2[2] + rhs[2] * m3[2]) / det,
	]
	return sol.every(Number.isFinite) ? sol : null
}

/**
 * Signed volume of a (closed) face list, summed relative to
 * `positions[refIndex]` so large absolute coordinates do not cancel
 * catastrophically. For a closed mesh the result is translation
 * invariant; subtracting the reference first keeps every tetrahedron
 * determinant at the scale of the solid itself.
 */
function signedVolumeRelative(
	faces: readonly Numbers3[],
	positions: readonly V3[],
	refIndex = 0
): number {
	const ref = positions[refIndex] ?? [0, 0, 0]
	if (!ref.every(Number.isFinite)) return Number.NaN
	let volume = 0
	for (const face of faces) {
		// Malformed faces (short, negative, non-integer or out-of-range
		// indices, missing/non-finite positions) yield NaN rather than a
		// TypeError from blind indexing: callers reject NaN volumes.
		if (!face || face.length !== 3) return Number.NaN
		const pts = face.map((i) => positions[i])
		if (!pts.every((p) => p?.every(Number.isFinite))) return Number.NaN
		const [a, b, c] = pts.map((p) => sub(p, ref)) as [V3, V3, V3]
		volume += dot(a, cross(b, c)) / 6
	}
	return volume
}

function exceedsError(thickness: number): Error {
	return new Error(
		`shell thickness ${thickness} exceeds the solid's feature size: the inward offset collapses or inverts a face; use a smaller thickness`
	)
}

/**
 * Hollow a closed solid to a uniform wall `thickness` (see
 * `openspec/changes/add-shell-hollow/design.md`).
 *
 * The outer surface is kept bitwise unchanged and an inward-offset,
 * reversed cavity shell (no shared vertices) is appended, so the result
 * is one closed, consistently oriented two-shell mesh whose signed
 * volume is outer minus cavity. Each outer face plane is offset inward
 * by `thickness`; an inner vertex is the intersection of its incident
 * offset planes when those are consistent (exact thickness at planar
 * corners and, via the 2x2 Gram solve orthogonal to the edge direction,
 * at edge-interior vertices), otherwise it is displaced along the area-weighted vertex
 * normal by `thickness / min(vertexNormal·faceNormal)`, keeping the
 * perpendicular distance to every incident face at least `thickness`.
 * On curved (tessellated) walls thickness is facet-wise: it holds per
 * triangle, with error shrinking as sampling density grows.
 *
 * Throws when `thickness` is non-positive/non-finite, when the primary
 * mesh is not a closed, manifold, consistently oriented solid, or when
 * the offset collapses/inverts a cavity face. The input is not mutated.
 */
export function shellMesh(mesh: AMesh, thickness: number): MeshBase {
	if (!Number.isFinite(thickness) || thickness <= 0)
		throw new Error(`shell thickness must be a finite positive number (got ${thickness})`)

	const faces: Numbers3[] = mesh.faces.map((f) => [f[0], f[1], f[2]] as Numbers3)
	const vectors: V3[] = mesh.vectors.map(toV3)

	// Topology/validity from analyzeGeometry, but the volume sign from a
	// reference-relative sum: at large absolute coordinates the
	// origin-relative tetrahedron sum in analyzeGeometry can cancel to
	// the wrong sign/magnitude for a perfectly valid solid.
	const stats = analyzeGeometry(mesh, { diagnostics: 'silent' })
	const outerVolume = signedVolumeRelative(faces, vectors)
	if (
		!stats.isWatertight ||
		!stats.isManifold ||
		!stats.isConsistentOrientation ||
		stats.degenerateFaces > 0 ||
		stats.invalidIndices > 0 ||
		stats.nonFiniteVertices > 0 ||
		!(outerVolume > 0) ||
		faces.length === 0
	)
		throw new Error(
			`shell requires a closed manifold solid with consistent orientation and positive volume (printability: ${stats.printability})`
		)

	// Unit face normals and planes.
	const facePlanes: Plane[] = faces.map((face) => {
		const [p, q, r] = face.map((i) => vectors[i]) as [V3, V3, V3]
		const normal = norm(cross(sub(q, p), sub(r, p)))
		return { normal, offset: dot(normal, p) }
	})

	// Incident faces per vertex, and area-weighted vertex normals.
	const incident: number[][] = vectors.map(() => [])
	faces.forEach((face, fi) => {
		for (const i of face) incident[i]?.push(fi)
	})
	const vertexNormals: V3[] = vectors.map((_, vi) => {
		const sum: V3 = [0, 0, 0]
		for (const fi of incident[vi] ?? []) {
			const face = faces[fi]
			const [p, q, r] = face.map((i) => vectors[i]) as [V3, V3, V3]
			const c = cross(sub(q, p), sub(r, p))
			sum[0] += c[0]
			sum[1] += c[1]
			sum[2] += c[2]
		}
		return norm(sum)
	})

	const inner: V3[] = vectors.map((p, vi) => {
		const faceIdx = incident[vi] ?? []
		if (faceIdx.length === 0) return [...p] as V3

		// Distinct incident planes.
		const planes: Plane[] = []
		for (const fi of faceIdx) {
			const pl = facePlanes[fi]
			if (
				!planes.some(
					(q) =>
						dot(q.normal, pl.normal) > 1 - 1e-9 &&
						Math.abs(q.offset - pl.offset) <= 1e-9 * Math.max(1, Math.abs(pl.offset))
				)
			)
				planes.push(pl)
		}

		// One distinct plane (face-interior vertex): step straight inward.
		if (planes.length === 1) {
			const n = planes[0].normal
			return [p[0] - n[0] * thickness, p[1] - n[1] * thickness, p[2] - n[2] * thickness]
		}

		// Two distinct planes (edge-interior vertex): solve the 2x2 Gram
		// system G·α = (-thickness, -thickness) for δ = α1·n1 + α2·n2.
		// δ lies in span{n1, n2}, hence is orthogonal to the edge direction
		// n1×n2: the along-edge coordinate is preserved and the wall is
		// exactly `thickness` from both faces (not merely at least).
		if (planes.length === 2) {
			const [n1, n2] = planes.map((pl) => pl.normal)
			const c = dot(n1, n2)
			const det = 1 - c * c
			let alpha: [number, number] | null = null
			if (Math.abs(det) > 1e-12) {
				// G = [[1, c], [c, 1]]; G⁻¹·(-t, -t) with equal right-hand sides.
				const a1 = (-thickness + c * thickness) / det
				const a2 = (c * thickness - thickness) / det
				alpha = [a1, a2]
			} else if (c > 0) {
				// Near-parallel same-direction normals: α1 = α2 = -t / (1 + c).
				const a = -thickness / (1 + c)
				alpha = [a, a]
			}
			if (!alpha) throw exceedsError(thickness)
			return [
				p[0] + alpha[0] * n1[0] + alpha[1] * n2[0],
				p[1] + alpha[0] * n1[1] + alpha[1] * n2[1],
				p[2] + alpha[0] * n1[2] + alpha[1] * n2[2],
			]
		}

		// Exact offset-plane intersection when a consistent triple exists
		// (the common planar-solid corner). Triples are tried best-conditioned first.
		if (planes.length >= 3) {
			const triples: [Plane, Plane, Plane][] = []
			for (let i = 0; i < planes.length; i++)
				for (let j = i + 1; j < planes.length; j++)
					for (let k = j + 1; k < planes.length; k++)
						triples.push([planes[i], planes[j], planes[k]])
			triples.sort(
				(t1, t2) =>
					Math.abs(dot(t2[0].normal, cross(t2[1].normal, t2[2].normal))) -
					Math.abs(dot(t1[0].normal, cross(t1[1].normal, t1[2].normal)))
			)
			for (const triple of triples) {
				const sol = solvePlanes(
					triple,
					triple.map((pl) => pl.offset - thickness) as [number, number, number]
				)
				if (!sol) continue
				const tol = 1e-6 * Math.max(1, thickness, Math.abs(dot(triple[0].normal, p)))
				if (planes.every((pl) => Math.abs(dot(pl.normal, sol) - (pl.offset - thickness)) <= tol))
					return sol
			}
		}

		// Fallback (only for vertices with >3 distinct planes whose offset
		// planes are unsatisfiable, e.g. smooth tessellation vertices):
		// along the vertex normal, far enough that the perpendicular
		// distance to every incident face is >= thickness.
		const vn = vertexNormals[vi]
		let minDot = Number.POSITIVE_INFINITY
		for (const fi of faceIdx) minDot = Math.min(minDot, dot(vn, facePlanes[fi].normal))
		if (!(minDot > 1e-9)) throw exceedsError(thickness)
		const step = thickness / minDot
		return [p[0] - vn[0] * step, p[1] - vn[1] * step, p[2] - vn[2] * step]
	})

	// Post-offset validation, per face first: positive area and
	// non-reversed normals. A locally-too-thin feature (a thin arm, a
	// small facet) flips or collapses its own offset faces here, while
	// the cavity as a whole may still have positive volume.
	for (let fi = 0; fi < faces.length; fi++) {
		const face = faces[fi]
		const [a, b, c] = face.map((i) => inner[i]) as [V3, V3, V3]
		const [p, q, r] = face.map((i) => vectors[i]) as [V3, V3, V3]
		const offsetCross = cross(sub(b, a), sub(c, a))
		const sourceCross = cross(sub(q, p), sub(r, p))
		if (!(len(offsetCross) > 0) || dot(offsetCross, sourceCross) <= 0) throw exceedsError(thickness)
	}

	const offset = vectors.length
	const outFaces: Numbers3[] = [
		...faces,
		...faces.map((f) => [f[0] + offset, f[2] + offset, f[1] + offset] as Numbers3),
	]
	const outVectors = [...vectors, ...inner].map((p) => new Vector3(p[0], p[1], p[2]))
	const result = MeshBase.preservingTopology(outFaces, outVectors)

	// Combined check, with reference-relative volumes (the cavity volume
	// in original winding is outerVolume - combinedVolume). Requiring
	// 0 < combined < outer also rejects thickness equal to the feature
	// size, where the offset reflects onto the opposite walls: every
	// offset face keeps its normal there, but the inside-out cavity has
	// negative signed volume, so the combined volume exceeds the outer.
	const combined = analyzeGeometry(result, { diagnostics: 'silent' })
	const innerVolume = signedVolumeRelative(faces, inner)
	const combinedVolume = outerVolume - innerVolume
	if (
		!combined.isWatertight ||
		!combined.isManifold ||
		!combined.isConsistentOrientation ||
		!(combinedVolume > 0) ||
		combinedVolume >= outerVolume
	)
		throw exceedsError(thickness)
	copyMeshSelectionMetadata(mesh, result, { operation: 'shell', thickness })
	return result
}
