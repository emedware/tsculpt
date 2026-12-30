import { describe, expect, it } from 'vitest'
import {
	type MeshSmoothBoundary,
	analyzeGeometry,
	faceNormals,
	fillHoles,
	isDegenerateTriangle,
	repairMesh,
	repairNormals,
	repairReportText,
	separateNonManifoldFans,
	smoothMesh,
	trianglesCollide,
	vertexNormals,
} from './geometry-utils'
import { VectorMap } from './optimizations'
import { type Vector3, v3 } from './types'
import type { AMesh } from './types/mesh'
import { Mesh } from './types/mesh'

// Closed unit cube (side 2, centred at origin), faces wound CCW from outside.
// Kept independent of `geometries.box()` so a fixture change cannot silently
// mask a validation regression.
const cubeVectors = [
	v3(-1, -1, -1),
	v3(1, -1, -1),
	v3(1, 1, -1),
	v3(-1, 1, -1),
	v3(-1, -1, 1),
	v3(1, -1, 1),
	v3(1, 1, 1),
	v3(-1, 1, 1),
]
const cubeFaces: [number, number, number][] = [
	[0, 2, 1],
	[0, 3, 2],
	[5, 6, 4],
	[6, 7, 4],
	[1, 2, 6],
	[1, 6, 5],
	[4, 7, 3],
	[4, 3, 0],
	[3, 7, 6],
	[3, 6, 2],
	[1, 5, 4],
	[1, 4, 0],
]

function meshWith(
	faces: readonly (readonly number[])[],
	vectors: readonly Vector3[] = cubeVectors
): AMesh {
	return { faces, vectors } as unknown as AMesh
}

function reverseFace(face: readonly number[]): [number, number, number] {
	return [face[0], face[2], face[1]]
}

describe('mesh validation (fix-mesh-validation)', () => {
	it('classifies a closed, consistently oriented cube as printable', () => {
		const stats = analyzeGeometry(meshWith(cubeFaces))

		expect(stats.printability).toBe('printable')
		expect(stats.isWatertight).toBe(true)
		expect(stats.isManifold).toBe(true)
		expect(stats.isConsistentOrientation).toBe(true)
		expect(stats.inconsistentOrientationEdges).toBe(0)
		expect(stats.degenerateFaces).toBe(0)
		expect(stats.invalidIndices).toBe(0)
		expect(stats.nonFiniteVertices).toBe(0)
		expect(stats.issues).toEqual([])
		expect(stats.signedVolume).toBeCloseTo(8, 6)
	})

	it('rejects printable status for a closed cube with one reversed triangle', () => {
		const faces = cubeFaces.map((face, i) => (i === 0 ? reverseFace(face) : face))
		const stats = analyzeGeometry(meshWith(faces))

		// Local orientation is validated independently of total signed volume:
		// the volume is still positive, yet the mesh must not be printable.
		expect(stats.signedVolume).toBeGreaterThan(0)
		expect(stats.isWatertight).toBe(true)
		expect(stats.isManifold).toBe(true)
		expect(stats.printability).not.toBe('printable')
		expect(stats.printability).toBe('inconsistent-orientation')
		expect(stats.isConsistentOrientation).toBe(false)
		// The reversed face disagrees with its neighbour across each of its
		// three edges, including the shared diagonal of its quad.
		expect(stats.inconsistentOrientationEdges).toBe(3)
		expect(stats.issues.join('\n')).toMatch(/inconsistent orientation/i)
	})

	it.each([
		[-10, -20 / 3],
		[-5, 0],
	])('preserves local winding diagnosis at Z offset %s', (offset, volume) => {
		const faces = cubeFaces.map((face, i) => (i === 0 ? reverseFace(face) : face))
		const vectors = cubeVectors.map((v) => v3(v.x, v.y, v.z + offset))
		const stats = analyzeGeometry(meshWith(faces, vectors))

		// Signed volume of an inconsistently wound mesh depends on the
		// origin, so it must not mask the local diagnosis.
		expect(stats.signedVolume).toBeCloseTo(volume, 5)
		expect(stats.isWatertight).toBe(true)
		expect(stats.isManifold).toBe(true)
		expect(stats.isConsistentOrientation).toBe(false)
		expect(stats.inconsistentOrientationEdges).toBe(3)
		expect(stats.printability).toBe('inconsistent-orientation')
		expect(stats.issues.join('\n')).toMatch(/inconsistent orientation/i)
		expect(stats.issues.join('\n')).not.toMatch(/inside-out/i)
	})

	it('classifies a small closed cube as printable', () => {
		// Side 0.0005: each triangle has area 1.25e-7 (below the former
		// absolute 5e-7 cutoff), yet the cube is a valid printable solid.
		const vectors = cubeVectors.map((v) => v3(v.x * 0.00025, v.y * 0.00025, v.z * 0.00025))
		const stats = analyzeGeometry(meshWith(cubeFaces, vectors))

		expect(stats.degenerateFaces).toBe(0)
		expect(stats.printability).toBe('printable')
		expect(stats.signedVolume / 1.25e-10).toBeCloseTo(1, 9)
	})

	it('classifies a tiny closed cube as printable (scale-relative volume)', () => {
		// Side 1e-7: volume 1e-21, far below the former absolute 1e-12 cutoff,
		// but large relative to the cube's own scale cubed, so it is printable.
		const vectors = cubeVectors.map((v) => v3(v.x * 5e-8, v.y * 5e-8, v.z * 5e-8))
		const stats = analyzeGeometry(meshWith(cubeFaces, vectors))

		expect(stats.degenerateFaces).toBe(0)
		expect(stats.boundaryEdges).toBe(0)
		expect(stats.issues).toEqual([])
		expect(stats.printability).toBe('printable')
	})

	it('reports a closed solid with negligible volume relative to its scale', () => {
		// Flattened cube: volume 8e-15 is below extent³ × 1e-12 = 8e-12.
		const vectors = cubeVectors.map((v) => v3(v.x, v.y * 1e-15, v.z))
		const stats = analyzeGeometry(meshWith(cubeFaces, vectors))

		expect(stats.printability).toBe('degenerate')
		expect(stats.issues.join('\n')).toMatch(/zero or near-zero volume/)
	})

	it('preserves narrow triangles with nonzero area', () => {
		const vectors = cubeVectors.map((v) => v3(v.x, v.y * 1e-8, v.z))
		const stats = analyzeGeometry(meshWith(cubeFaces, vectors))
		expect(stats.printability).toBe('printable')
		expect(stats.degenerateFaces).toBe(0)
	})

	it('does not count non-manifold edges as winding conflicts', () => {
		const tetraVectors = [v3(0, 0, 0), v3(1, 0, 0), v3(0, 1, 0), v3(0, 0, 1)]
		const tetraFaces: [number, number, number][] = [
			[0, 2, 1],
			[0, 1, 3],
			[0, 3, 2],
			[1, 2, 3],
		]
		// Duplicating the last face makes its three edges non-manifold:
		// each is traversed twice in one direction and once in the other.
		const stats = analyzeGeometry(meshWith([...tetraFaces, tetraFaces[3]], tetraVectors))

		expect(stats.printability).toBe('non-manifold')
		expect(stats.nonManifoldEdges).toBe(3)
		expect(stats.inconsistentOrientationEdges).toBe(0)
		expect(stats.isConsistentOrientation).toBe(true)
	})

	it('treats a fully inside-out cube as consistently oriented but degenerate', () => {
		const faces = cubeFaces.map(reverseFace)
		const stats = analyzeGeometry(meshWith(faces))

		expect(stats.isConsistentOrientation).toBe(true)
		expect(stats.inconsistentOrientationEdges).toBe(0)
		expect(stats.signedVolume).toBeLessThan(0)
		expect(stats.printability).toBe('degenerate')
	})

	it('does not flag boundary edges of an open mesh as inconsistent orientation', () => {
		const stats = analyzeGeometry(meshWith(cubeFaces.slice(1)))

		expect(stats.isWatertight).toBe(false)
		expect(stats.isConsistentOrientation).toBe(true)
		expect(stats.printability).toBe('not-watertight')
	})

	it('reports out-of-range face indices instead of classifying the mesh printable', () => {
		const faces = cubeFaces.map((face, i) => (i === 0 ? [99, face[1], face[2]] : face))
		const stats = analyzeGeometry(meshWith(faces))

		expect(stats.invalidIndices).toBe(1)
		expect(stats.printability).toBe('degenerate')
		expect(stats.issues.join('\n')).toMatch(/invalid vertex indices: 1/)
	})

	it('reports non-finite vertex coordinates', () => {
		const vectors = cubeVectors.map((v, i) => (i === 0 ? v3(Number.NaN, v.y, v.z) : v))
		const stats = analyzeGeometry(meshWith(cubeFaces, vectors))

		expect(stats.boundingBox.size).toEqual([2, 2, 2])
		expect(stats.nonFiniteVertices).toBe(1)
		expect(stats.printability).toBe('degenerate')
		expect(stats.issues.join('\n')).toMatch(/non-finite vertex coordinates: 1/)
	})

	it('reports zero-area faces as degenerate', () => {
		const vectors = [...cubeVectors, v3(3, -1, -1)]
		// Vertices 0 and 1 lie on the line y=-1, z=-1, so [0, 1, 8] is collinear.
		const faces: [number, number, number][] = [...cubeFaces, [0, 1, 8]]
		const stats = analyzeGeometry(meshWith(faces, vectors))

		expect(stats.degenerateFaces).toBe(1)
		expect(stats.printability).toBe('degenerate')
		expect(stats.issues.join('\n')).toMatch(/zero-area \(degenerate\) faces: 1/)
	})

	it('reads mesh.vectors and mesh.faces once per analyze', () => {
		let vectorReads = 0
		let faceReads = 0
		const vectors = cubeVectors.map((v) => v3(v.x, v.y, v.z))
		const mesh = {
			get faces() {
				faceReads++
				return cubeFaces
			},
			get vectors() {
				vectorReads++
				return vectors
			},
		} as unknown as AMesh
		const stats = analyzeGeometry(mesh)
		expect(stats.printability).toBe('printable')
		expect(vectorReads).toBe(1)
		expect(faceReads).toBe(1)
	})
})

// --- Mesh repair (improve-mesh-repair) -------------------------------------
// Concave L-shaped prism (top face missing = concave planar hole) with one
// locally reversed side triangle. The hole's centroid coincides with the
// concave vertex, so a centroid fan degenerates and crosses the notch;
// a global volume-sign flip cannot fix the single reversed triangle.
const ring = [
	[0, 0],
	[2, 0],
	[2, 1],
	[1, 1],
	[1, 2],
	[0, 2],
] as const
// ring vertices at z=0 (0..5), then at z=1 (6..11)
const prismVectors = [...ring.map(([x, y]) => v3(x, y, 0)), ...ring.map(([x, y]) => v3(x, y, 1))]
const prismFaces: [number, number, number][] = [
	// bottom (normal -z)
	[0, 2, 1],
	[0, 3, 2],
	[0, 4, 3],
	[0, 5, 4],
	// sides
	[0, 1, 7],
	[0, 7, 6],
	[1, 2, 8],
	[1, 8, 7],
	[2, 3, 9],
	[2, 9, 8],
	[3, 4, 10],
	[3, 10, 9],
	[4, 5, 11],
	[4, 11, 10],
	[5, 0, 6],
	[5, 6, 11],
]
const prismArea = 3 // L area: 2x2 square minus the 1x1 notch

function capAreaOf(repaired: {
	faces: readonly (readonly number[])[]
	vectors: readonly Vector3[]
}) {
	const before = new Set(prismFaces.map((f) => f.join(',')))
	// The reversed input triangle is flipped in the output, so count the
	// faces that are not part of the (possibly re-wound) prism surface.
	let area = 0
	let count = 0
	for (const face of repaired.faces) {
		if (before.has(face.join(','))) continue
		const key = [...face].sort((a, b) => a - b).join(',')
		const isOriginalSide = prismFaces.some((f) => [...f].sort((a, b) => a - b).join(',') === key)
		if (isOriginalSide) continue
		count++
		const [a, b, c] = face.map((i) => repaired.vectors[i])
		const ux = b.x - a.x
		const uy = b.y - a.y
		const uz = b.z - a.z
		const vx = c.x - a.x
		const vy = c.y - a.y
		const vz = c.z - a.z
		area += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2
	}
	return { area, count }
}

describe('mesh repair (improve-mesh-repair)', () => {
	it('caps a concave planar hole and fixes a locally reversed triangle', () => {
		const faces = prismFaces.map((f, i) => (i === 4 ? reverseFace(f) : f))
		const mesh = meshWith(faces, prismVectors)
		const facesBefore = JSON.stringify(mesh.faces)
		const vectorsBefore = JSON.stringify(mesh.vectors)

		const pre = analyzeGeometry(mesh)
		expect(pre.isConsistentOrientation).toBe(false)
		expect(pre.boundaryEdges).toBe(6)

		const { repaired, report } = repairMesh(mesh)
		const stats = analyzeGeometry(repaired as unknown as AMesh)

		expect(analyzeGeometry(mesh).isConsistentOrientation).toBe(false) // input untouched by repair
		expect(JSON.stringify(mesh.faces)).toBe(facesBefore)
		expect(JSON.stringify(mesh.vectors)).toBe(vectorsBefore)

		expect(report.holesFilled).toBe(1)
		expect(report.issues).toEqual([])
		expect(stats.printability).toBe('printable')
		expect(stats.isWatertight).toBe(true)
		expect(stats.isConsistentOrientation).toBe(true)
		expect(stats.signedVolume).toBeCloseTo(prismArea, 9) // height 1

		// No new vertices: the cap reuses the existing ring vertices.
		expect(repaired.vectors.length).toBe(prismVectors.length)
		const cap = capAreaOf(repaired)
		expect(cap.count).toBe(4) // hexagon triangulates to 4 triangles
		expect(cap.area).toBeCloseTo(prismArea, 9) // exact, non-overlapping
	})

	it('leaves a fully inside-out open solid outward after repair', () => {
		// fix-mesh-validation coordination: an open solid whose triangles are
		// all reversed has consistent local winding but negative volume once
		// capped; adjacency orientation alone would keep it inside-out.
		const faces = prismFaces.map(reverseFace)
		const { repaired, report } = repairMesh(meshWith(faces, prismVectors))
		const stats = analyzeGeometry(repaired as unknown as AMesh)

		expect(report.holesFilled).toBe(1)
		expect(stats.printability).toBe('printable')
		expect(stats.signedVolume).toBeCloseTo(prismArea, 9)
	})

	it('skips a non-planar hole with a diagnostic instead of inventing a cap', () => {
		const vectors = prismVectors.map((v, i) => (i === 6 ? v3(v.x, v.y, v.z + 0.5) : v))
		const { faces, holesFilled, skipped } = fillHoles([...prismFaces], vectors)

		expect(holesFilled).toBe(0)
		expect(faces.length).toBe(prismFaces.length)
		expect(skipped).toHaveLength(1)
		expect(skipped[0]).toMatch(/non-planar/i)
	})

	it('skips a self-intersecting boundary loop with a diagnostic', () => {
		// Bowtie loop in the z=1 plane: opposite edges cross.
		const vectors = [v3(0, 0, 1), v3(2, 2, 1), v3(2, 0, 1), v3(0, 2, 1)]
		const { faces, holesFilled, skipped } = fillHoles(
			[
				[0, 1, 4],
				[1, 2, 4],
				[2, 3, 4],
				[3, 0, 4],
			] as [number, number, number][],
			[...vectors, v3(1, 1, 0)]
		)

		expect(holesFilled).toBe(0)
		expect(faces.length).toBe(4)
		expect(skipped.join('\n')).toMatch(/self-intersecting/i)
	})

	it('skips an ambiguous boundary with a diagnostic', () => {
		// Figure-eight: two triangles sharing only the apex vertex 0. The
		// shared vertex has four incident boundary edges, so the boundary
		// cannot be traced as one cycle and must be skipped with a diagnostic.
		const vectors = [v3(0, 0, 1), v3(1, 0, 1), v3(0, 1, 1), v3(-1, 0, 1)]
		const { holesFilled, skipped } = fillHoles(
			[
				[0, 1, 2],
				[2, 0, 3],
			] as [number, number, number][],
			vectors
		)

		expect(holesFilled).toBe(0)
		expect(skipped.join('\n')).toMatch(/ambiguous/i)
	})
	it('reports malformed repeated-index faces instead of misclassifying hole boundaries', () => {
		const malformed: [number, number, number] = [6, 6, 7]
		const { faces, holesFilled, skipped } = fillHoles([...prismFaces, malformed], prismVectors)

		// The malformed face must be ignored by boundary tracing (not break the
		// top rim loop): the missing cap is still filled, and the malformed face
		// is reported rather than surfacing as an ambiguous boundary.
		expect(holesFilled).toBe(1)
		expect(skipped.join('\n')).toMatch(/malformed/i)
		expect(skipped.join('\n')).not.toMatch(/ambiguous/i)
		expect(analyzeGeometry(meshWith(faces, prismVectors)).boundaryEdges).toBe(0)
	})

	it('still fills a simple triangular hole', () => {
		// Closed prism (top cap added) with one bottom triangle removed.
		const closed = [...prismFaces, [6, 7, 8], [6, 8, 9], [6, 9, 10], [6, 10, 11]] as [
			number,
			number,
			number,
		][]
		const faces = closed.filter((_, i) => i !== 0)
		const vectors = prismVectors
		const { faces: filled, holesFilled, skipped } = fillHoles([...faces], vectors)
		const stats = analyzeGeometry(meshWith(filled, vectors))

		expect(holesFilled).toBe(1)
		expect(skipped).toEqual([])
		expect(stats.boundaryEdges).toBe(0)
		expect(stats.isConsistentOrientation).toBe(true)
	})

	it('diagnoses a boundary left untraceable by a reversed hole-edge face', () => {
		// Reversing the side triangle that owns a top-rim edge breaks the
		// directed cycle of the hole boundary (in/out imbalance). Repair
		// must re-orient it first, and fillHoles alone must diagnose the
		// skipped hole rather than dropping it silently.
		const faces = prismFaces.map((f, i) => (i === 5 ? reverseFace(f) : f))
		const direct = fillHoles([...faces], prismVectors)
		expect(direct.holesFilled).toBe(0)
		expect(direct.skipped.join('\n')).toMatch(/ambiguous boundary direction/i)

		const { repaired, report } = repairMesh(meshWith(faces, prismVectors))
		const stats = analyzeGeometry(repaired as unknown as AMesh)
		expect(report.holesFilled).toBe(1)
		expect(stats.printability).toBe('printable')
	})

	it('preserves a valid small cube through repair (scale-relative degenerate check)', () => {
		// Same side-0.0005 cube analyzeGeometry calls printable: repair must
		// not delete every face via an absolute-area cutoff.
		const vectors = cubeVectors.map((v) => v3(v.x * 0.00025, v.y * 0.00025, v.z * 0.00025))
		const { repaired, report } = repairMesh(meshWith(cubeFaces, vectors))
		const stats = analyzeGeometry(repaired as unknown as AMesh)
		expect(report.degenerateRemoved).toBe(0)
		expect(repaired.faces.length).toBe(cubeFaces.length)
		expect(stats.printability).toBe('printable')
	})

	it('leaves a non-orientable Möbius component unchanged and reports it', () => {
		// 6-station twisted strip (12 faces); verified non-orientable by
		// parity propagation over its 2-face edges.
		const mobiusVectors = [
			v3(2.5, 0, 0),
			v3(1.5, 0, 0),
			v3(1.21650635094611, 0.25, 2.107050807568877),
			v3(0.7834936490538905, -0.25, 1.3570508075688772),
			v3(-1.1249999999999996, 0.4330127018922193, 1.9485571585149872),
			v3(-0.8749999999999996, -0.4330127018922193, 1.5155444566227676),
			v3(-2, 0.5, 0),
			v3(-2, -0.5, 0),
			v3(-0.8750000000000009, 0.43301270189221935, -1.5155444566227672),
			v3(-1.1250000000000009, -0.43301270189221935, -1.9485571585149863),
			v3(0.7834936490538905, 0.25, -1.3570508075688772),
			v3(1.21650635094611, -0.25, -2.107050807568877),
		]
		const mobiusFaces: [number, number, number][] = [
			[0, 2, 3],
			[0, 3, 1],
			[2, 4, 5],
			[2, 5, 3],
			[4, 6, 7],
			[4, 7, 5],
			[6, 8, 9],
			[6, 9, 7],
			[8, 10, 11],
			[8, 11, 9],
			[10, 1, 0],
			[10, 0, 11],
		]
		const before = JSON.stringify(mobiusFaces)
		const { faces, reoriented, flipped, issues } = repairNormals([...mobiusFaces], mobiusVectors)
		expect(JSON.stringify(faces)).toBe(before)
		expect(reoriented).toBe(0)
		expect(flipped).toBe(false)
		expect(issues.join('\n')).toMatch(/non-orientable/i)
	})

	it('reports non-manifold edges instead of misdiagnosing them as non-orientable', () => {
		// Duplicate one tetra face: its edges become non-manifold (>2 faces).
		// Orientation must not propagate across them, the component must not
		// be called non-orientable, and the volume flip must still apply to a
		// fully reversed duplicate.
		const tetraVectors = [v3(0, 0, 0), v3(1, 0, 0), v3(0, 1, 0), v3(0, 0, 1)]
		const tetraFaces: [number, number, number][] = [
			[0, 2, 1],
			[0, 1, 3],
			[0, 3, 2],
			[1, 2, 3],
		]
		const dup = [...tetraFaces, tetraFaces[3]]
		const r1 = repairNormals([...dup], tetraVectors)
		expect(r1.issues.join('\n')).toMatch(/non-manifold/i)
		expect(r1.issues.join('\n')).not.toMatch(/non-orientable/i)

		const reversedDup = dup.map(reverseFace)
		const r2 = repairNormals([...reversedDup], tetraVectors)
		expect(r2.flipped).toBe(true)
		expect(r2.issues.join('\n')).not.toMatch(/non-orientable/i)
	})

	it('does not throw on invalid or non-finite faces; it drops and reports them', () => {
		const faces: [number, number, number][] = [...cubeFaces, [0, 1, 99]]
		const { repaired, report } = repairMesh(meshWith(faces))
		expect(repaired.faces.length).toBe(cubeFaces.length)
		expect(report.issues.join('\n')).toMatch(/invalid/i)
		expect(analyzeGeometry(repaired as unknown as AMesh).printability).toBe('printable')

		// A face referencing a non-finite vertex cannot be repaired either.
		const vectors = cubeVectors.map((v, i) => (i === 0 ? v3(Number.NaN, v.y, v.z) : v))
		const nonFinite = repairMesh(meshWith(cubeFaces, vectors))
		expect(nonFinite.report.issues.join('\n')).toMatch(/invalid|non-finite/i)
		expect(nonFinite.repaired.faces.length).toBeLessThan(cubeFaces.length)
	})

	it('summarizes actions and skipped issues in a shared report string', () => {
		const base = {
			normalsFlipped: false,
			reoriented: 0,
			degenerateRemoved: 0,
			holesFilled: 0,
			issues: [],
			totalActions: 0,
		}
		expect(repairReportText(base)).toBe('no changes needed')
		expect(
			repairReportText({
				...base,
				normalsFlipped: true,
				reoriented: 2,
				degenerateRemoved: 1,
				holesFilled: 1,
				issues: ['hole skipped: non-planar boundary loop'],
			})
		).toBe(
			'normals flipped, 2 faces re-oriented, 1 degenerate faces removed, 1 holes filled, 1 issue(s) skipped'
		)
	})
})

describe('opt-in mesh repair topology (extend-mesh-repair-topology)', () => {
	const raisedVectors = prismVectors.map((v, i) => (i === 6 ? v3(v.x, v.y, v.z + 0.5) : v))

	it('fills a simple non-planar loop only when opted in', () => {
		const mesh = meshWith(prismFaces, raisedVectors)
		const before = JSON.stringify(mesh.faces)

		const def = repairMesh(mesh)
		expect(def.report.holesFilled).toBe(0)
		expect(def.report.nonPlanarHolesFilled).toBe(0)
		expect(def.report.issues.join('\n')).toMatch(/non-planar/i)

		const { repaired, report } = repairMesh(mesh, { fillNonPlanarHoles: true })
		const stats = analyzeGeometry(repaired as unknown as AMesh)
		expect(report.holesFilled).toBe(1)
		expect(report.nonPlanarHolesFilled).toBe(1)
		expect(stats.isWatertight).toBe(true)
		expect(stats.isConsistentOrientation).toBe(true)
		expect(stats.printability).toBe('printable')
		expect(repaired.vectors.length).toBe(raisedVectors.length)
		expect(JSON.stringify(mesh.faces)).toBe(before) // source untouched
		expect(repairReportText(report)).toMatch(/non-planar holes filled/)

		const direct = fillHoles([...prismFaces], raisedVectors, { fillNonPlanarHoles: true })
		expect(direct.holesFilled).toBe(1)
		expect(direct.nonPlanarHolesFilled).toBe(1)
	})

	it('skips a self-intersecting non-planar loop even when opted in', () => {
		const vectors = [v3(0, 0, 0), v3(2, 2, 1), v3(2, 0, 0), v3(0, 2, 1), v3(1, 1, -1)]
		const { holesFilled, skipped } = fillHoles(
			[
				[0, 1, 4],
				[1, 2, 4],
				[2, 3, 4],
				[3, 0, 4],
			] as [number, number, number][],
			vectors,
			{ fillNonPlanarHoles: true }
		)
		expect(holesFilled).toBe(0)
		expect(skipped.join('\n')).toMatch(/self-intersecting/i)
	})

	it('skips a non-planar cap that would intersect the existing surface', () => {
		// A fin in the x=1 plane slices the would-be cap over the raised rim.
		const vectors = [...raisedVectors, v3(1, -1, 0), v3(1, 2, 0), v3(1, 0.5, 3)]
		const { holesFilled, nonPlanarHolesFilled, skipped } = fillHoles(
			[...prismFaces, [12, 13, 14] as [number, number, number]] as [number, number, number][],
			vectors,
			{ fillNonPlanarHoles: true }
		)
		expect(nonPlanarHolesFilled).toBe(0)
		expect(holesFilled).toBe(1) // the fin's own triangular loop is planar
		expect(skipped.join('\n')).toMatch(/intersect the existing surface/)
	})

	it('skips an ambiguous boundary even when non-planar filling is opted in', () => {
		const vectors = [v3(0, 0, 0), v3(1, 0, 1), v3(0, 1, 1), v3(-1, 0, 0)]
		const { holesFilled, skipped } = fillHoles(
			[
				[0, 1, 2],
				[2, 0, 3],
			] as [number, number, number][],
			vectors,
			true
		)
		expect(holesFilled).toBe(0)
		expect(skipped.join('\n')).toMatch(/ambiguous/i)
	})

	const tetraA: [number, number, number][] = [
		[0, 2, 1],
		[0, 1, 3],
		[0, 3, 2],
		[1, 2, 3],
	]
	const tetraVectors = [v3(0, 0, 0), v3(1, 0, 0), v3(0, 1, 0), v3(0, 0, 1)]

	it('separates two closed shells touching at a single vertex when opted in', () => {
		const vectors = [...tetraVectors, v3(-1, 0, 0), v3(0, -1, 0), v3(0, 0, -1)]
		const faces: [number, number, number][] = [
			...tetraA,
			[0, 5, 4],
			[0, 4, 6],
			[0, 6, 5],
			[4, 5, 6],
		]
		const mesh = meshWith(faces, vectors)
		const before = JSON.stringify(mesh.faces)

		const def = repairMesh(mesh)
		expect(def.report.vertexFansSeparated).toBe(0)
		expect(def.repaired.vectors.length).toBe(vectors.length)

		const { repaired, report } = repairMesh(mesh, { separateNonManifoldFans: true })
		expect(report.vertexFansSeparated).toBe(1)
		expect(report.edgesDuplicated).toBe(0)
		expect(repaired.vectors.length).toBe(vectors.length + 1)
		// The duplicated vertex copies the shared apex; second-shell faces use it.
		const copy = repaired.vectors[repaired.vectors.length - 1]
		expect([copy.x, copy.y, copy.z]).toEqual([0, 0, 0])
		const copyIndex = repaired.vectors.length - 1
		expect(repaired.faces.some((f) => f.includes(copyIndex) && f.some((i) => i >= 4))).toBe(true)
		expect(repaired.faces.some((f) => f.includes(0) && f.some((i) => i >= 4))).toBe(false)
		expect(JSON.stringify(mesh.faces)).toBe(before)
	})

	it('separates two closed shells sharing an edge when opted in', () => {
		const vectors = [...tetraVectors, v3(0, 0, -1), v3(0, 1, -1)]
		const faces: [number, number, number][] = [
			...tetraA,
			[0, 4, 1],
			[0, 1, 5],
			[0, 5, 4],
			[1, 4, 5],
		]
		const mesh = meshWith(faces, vectors)

		const def = repairMesh(mesh)
		expect(def.report.edgesDuplicated).toBe(0)
		expect(analyzeGeometry(def.repaired as unknown as AMesh).nonManifoldEdges).toBe(1)

		const { repaired, report } = repairMesh(mesh, { separateNonManifoldFans: true })
		const stats = analyzeGeometry(repaired as unknown as AMesh)
		expect(report.edgesDuplicated).toBe(1)
		expect(repaired.vectors.length).toBe(vectors.length + 2)
		expect(stats.nonManifoldEdges).toBe(0)
		expect(stats.isWatertight).toBe(true)
		expect(stats.isConsistentOrientation).toBe(true)
	})

	it('reports unresolved non-manifold edges and leaves them as-is', () => {
		const dup = [...tetraA, tetraA[3]]
		const { faces, edgesDuplicated, vertexFansSeparated, issues } = separateNonManifoldFans(
			dup,
			tetraVectors
		)
		expect(faces).toEqual(dup.map((f) => [...f]))
		expect(edgesDuplicated).toBe(0)
		expect(vertexFansSeparated).toBe(0)
		expect(issues.join('\n')).toMatch(/non-manifold edge.*left as-is/)

		const { repaired, report } = repairMesh(meshWith(dup, tetraVectors), {
			separateNonManifoldFans: true,
		})
		expect(report.edgesDuplicated).toBe(0)
		expect(report.issues.join('\n')).toMatch(/left as-is/)
		expect(repaired.faces.length).toBe(dup.length)
	})

	it('is idempotent: re-repairing a separated mesh does not re-weld it', () => {
		// Vertex-touching shells.
		const vVectors = [...tetraVectors, v3(-1, 0, 0), v3(0, -1, 0), v3(0, 0, -1)]
		const vFaces: [number, number, number][] = [
			...tetraA,
			[0, 5, 4],
			[0, 4, 6],
			[0, 6, 5],
			[4, 5, 6],
		]
		const v1 = repairMesh(meshWith(vFaces, vVectors), { separateNonManifoldFans: true })
		const v2 = repairMesh(v1.repaired, { separateNonManifoldFans: true })
		expect(v2.report.vertexFansSeparated).toBe(0)
		expect(v2.report.issues).toEqual([])
		expect(v2.repaired.vectors.length).toBe(v1.repaired.vectors.length)
		expect(v2.repaired.faces).toEqual(v1.repaired.faces)
		const copyIndex = v1.repaired.vectors.length - 1
		expect(v2.repaired.faces.some((f) => f.includes(copyIndex))).toBe(true)

		// Edge-sharing shells.
		const eVectors = [...tetraVectors, v3(0, 0, -1), v3(0, 1, -1)]
		const eFaces: [number, number, number][] = [
			...tetraA,
			[0, 4, 1],
			[0, 1, 5],
			[0, 5, 4],
			[1, 4, 5],
		]
		const e1 = repairMesh(meshWith(eFaces, eVectors), { separateNonManifoldFans: true })
		const e2 = repairMesh(e1.repaired, { separateNonManifoldFans: true })
		expect(e2.report.edgesDuplicated).toBe(0)
		expect(e2.report.issues).toEqual([])
		expect(e2.repaired.vectors.length).toBe(e1.repaired.vectors.length)
		expect(e2.repaired.faces).toEqual(e1.repaired.faces)
		expect(analyzeGeometry(e2.repaired as unknown as AMesh).nonManifoldEdges).toBe(0)
	})

	it('detects coplanar overlap sharing an edge regardless of winding', () => {
		// u=(0,0) v=(2,0) w=(2,2) x=(3,1), all in z=0. Triangles uvw and uvx
		// share edge uv and overlap near v (edge ux crosses edge vw at an
		// interior point); neither third vertex lies in the other triangle.
		const vectors = [v3(0, 0, 0), v3(2, 0, 0), v3(2, 2, 0), v3(3, 1, 0), v3(1, -1, 0)]
		const tol = 1e-7
		expect(trianglesCollide([0, 1, 2], [0, 1, 3], vectors, tol)).toBe(true)
		expect(trianglesCollide([0, 1, 2], [0, 3, 1], vectors, tol)).toBe(true)
		expect(trianglesCollide([0, 2, 1], [0, 1, 3], vectors, tol)).toBe(true)
		expect(trianglesCollide([0, 2, 1], [0, 3, 1], vectors, tol)).toBe(true)
		// Sharing only the edge uv (third vertex on the opposite side): no overlap.
		expect(trianglesCollide([0, 1, 2], [0, 1, 4], vectors, tol)).toBe(false)
		expect(trianglesCollide([0, 1, 2], [0, 4, 1], vectors, tol)).toBe(false)
		// Disjoint coplanar triangles: no overlap.
		const far = [...vectors, v3(10, 10, 0), v3(12, 10, 0), v3(10, 12, 0)]
		expect(trianglesCollide([0, 1, 2], [5, 6, 7], far, tol)).toBe(false)
	})
})

describe('isDegenerateTriangle (shared by repair and boolean cleanup)', () => {
	it('flags collinear and repeated-vertex triangles', () => {
		// Collinear points on the X axis: zero area.
		expect(isDegenerateTriangle(0, 0, 0, 1, 0, 0, 2, 0, 0)).toBe(true)
		// Two identical vertices: zero area.
		expect(isDegenerateTriangle(0, 0, 0, 1, 0, 0, 1, 0, 0)).toBe(true)
	})

	it('keeps a valid triangle, even a very small one', () => {
		expect(isDegenerateTriangle(0, 0, 0, 1, 0, 0, 0, 1, 0)).toBe(false)
		// Scale-independent: a 1e-6-scale right triangle is still valid.
		const s = 1e-6
		expect(isDegenerateTriangle(0, 0, 0, s, 0, 0, 0, s, 0)).toBe(false)
	})

	it('treats non-finite coordinates as degenerate', () => {
		expect(isDegenerateTriangle(Number.NaN, 0, 0, 1, 0, 0, 0, 1, 0)).toBe(true)
		expect(isDegenerateTriangle(0, 0, 0, Number.POSITIVE_INFINITY, 0, 0, 0, 1, 0)).toBe(true)
	})
})

// --- Mesh normals (06-add-mesh-normals) -------------------------------------

function expectFiniteUnitOrZero(normals: readonly Vector3[]) {
	for (const n of normals) {
		expect([...n].every(Number.isFinite)).toBe(true)
		const length = Math.hypot(n[0], n[1], n[2])
		expect(length === 0 || Math.abs(length - 1) < 1e-9).toBe(true)
	}
}

describe('mesh normals (06-add-mesh-normals)', () => {
	it('computes the six axis directions for a cube, aligned with face order', () => {
		const normals = faceNormals(meshWith(cubeFaces))

		expect(normals).toHaveLength(cubeFaces.length)
		expectFiniteUnitOrZero(normals)
		// Face order: bottom triangles first, then top, +x, −x, +y, −y.
		expect([...normals[0]]).toEqual([0, 0, -1])
		expect([...normals[2]]).toEqual([0, 0, 1])
		expect([...normals[4]]).toEqual([1, 0, 0])
		expect([...normals[6]]).toEqual([-1, 0, 0])
		expect([...normals[8]]).toEqual([0, 1, 0])
		expect([...normals[10]]).toEqual([0, -1, 0])
		const directions = new Set(normals.map((n) => [...n].join(',')))
		expect(directions).toEqual(new Set(['0,0,-1', '0,0,1', '1,0,0', '-1,0,0', '0,1,0', '0,-1,0']))
	})

	it('negates a face normal when its winding is reversed', () => {
		const original = faceNormals(meshWith(cubeFaces))
		const reversedFaces = cubeFaces.map((face, i) => (i === 0 ? reverseFace(face) : face))
		const reversed = faceNormals(meshWith(reversedFaces))

		expect([...reversed[0]]).toEqual(original[0].map((c) => (c === 0 ? 0 : -c)))
		expect([...reversed[1]]).toEqual([...original[1]])
	})

	it('returns zero vectors for degenerate and invalid faces without throwing or NaN', () => {
		const vectors = [...cubeVectors, v3(3, -1, -1)]
		const faces: [number, number, number][] = [...cubeFaces, [0, 1, 8], [0, 1, 99], [0, 1, -1]]
		const normals = faceNormals(meshWith(faces, vectors))

		expect(normals).toHaveLength(faces.length)
		expectFiniteUnitOrZero(normals)
		expect([...normals[12]]).toEqual([0, 0, 0]) // collinear / zero-area
		expect([...normals[13]]).toEqual([0, 0, 0]) // out-of-range index
		expect([...normals[14]]).toEqual([0, 0, 0]) // negative index
	})

	it('computes cube corner vertex normals: unit, outward, diagonal where symmetric', () => {
		const normals = vertexNormals(meshWith(cubeFaces))

		expect(normals).toHaveLength(cubeVectors.length)
		expectFiniteUnitOrZero(normals)
		cubeVectors.forEach((v, i) => {
			const n = normals[i]
			// Outward: each component shares the sign of the corner coordinate.
			expect(Math.sign(n[0])).toBe(Math.sign(v[0]))
			expect(Math.sign(n[1])).toBe(Math.sign(v[1]))
			expect(Math.sign(n[2])).toBe(Math.sign(v[2]))
		})
		// Vertex 6 is incident to two triangles of equal area on each of the
		// three faces meeting there, so its area-weighted normal is the
		// exact corner diagonal.
		const inv = 1 / Math.sqrt(3)
		expect([...normals[6]]).toEqual([
			expect.closeTo(inv, 9),
			expect.closeTo(inv, 9),
			expect.closeTo(inv, 9),
		])
	})

	it('gives every vertex of a flat plane the plane normal, and zero for an isolated vertex', () => {
		const vectors = [v3(0, 0, 0), v3(1, 0, 0), v3(1, 1, 0), v3(0, 1, 0), v3(5, 5, 5)]
		const faces: [number, number, number][] = [
			[0, 1, 2],
			[0, 2, 3],
		]
		const normals = vertexNormals(meshWith(faces, vectors))

		expect(normals).toHaveLength(vectors.length)
		for (const n of normals.slice(0, 4)) expect([...n]).toEqual([0, 0, 1])
		expect([...normals[4]]).toEqual([0, 0, 0])
	})

	it('weights vertex normals by face area', () => {
		// Vertex 0 is shared by a large +z triangle (legs 4×4) and a small
		// +x triangle (legs 1×1); the +z area must dominate.
		const vectors = [v3(0, 0, 0), v3(4, 0, 0), v3(0, 4, 0), v3(0, 1, 0), v3(0, 0, 1)]
		const faces: [number, number, number][] = [
			[0, 1, 2], // +z, cross magnitude 16
			[0, 4, 3], // −x: (0,0,1)×(0,1,0) = (−1,0,0), magnitude 1
		]
		const [n] = vertexNormals(meshWith(faces, vectors))
		expect(n[2]).toBeGreaterThan(Math.abs(n[0]))
		expect(Math.abs(Math.hypot(...n) - 1)).toBeLessThan(1e-9)
	})

	it('produces no NaN for invalid indices or non-finite coordinates', () => {
		const vectors = cubeVectors.map((v, i) => (i === 0 ? v3(Number.NaN, v.y, v.z) : v))
		const faces: [number, number, number][] = [...cubeFaces, [0, 1, 99], [1, 2, 0.5]]

		const vertex = vertexNormals(meshWith(faces, vectors))
		const face = faceNormals(meshWith(faces, vectors))

		expectFiniteUnitOrZero(vertex)
		expectFiniteUnitOrZero(face)
		expect([...face[12]]).toEqual([0, 0, 0])
		expect([...face[13]]).toEqual([0, 0, 0])
		// Faces incident to the NaN vertex (vertex 0) contribute nothing.
		expect([...face[0]]).toEqual([0, 0, 0])
	})

	it('reads mesh.vectors and mesh.faces once per normal computation', () => {
		let vectorReads = 0
		let faceReads = 0
		const vectors = cubeVectors.map((v) => v3(v.x, v.y, v.z))
		const mesh = {
			get faces() {
				faceReads++
				return cubeFaces
			},
			get vectors() {
				vectorReads++
				return vectors
			},
		} as unknown as AMesh
		expect(faceNormals(mesh)).toHaveLength(cubeFaces.length)
		expect(vectorReads).toBe(1)
		expect(faceReads).toBe(1)
		vectorReads = 0
		faceReads = 0
		expect(vertexNormals(mesh)).toHaveLength(vectors.length)
		expect(vectorReads).toBe(1)
		expect(faceReads).toBe(1)
	})
})

describe('Laplacian mesh smoothing', () => {
	// 3×3 subdivided planar patch (z = 0) with the centre vertex raised to z = 1.
	// Vertex 4 is interior; every other vertex is on the open boundary.
	const patchVectors = [
		v3(0, 0, 0),
		v3(1, 0, 0),
		v3(2, 0, 0),
		v3(0, 1, 0),
		v3(1, 1, 1),
		v3(2, 1, 0),
		v3(0, 2, 0),
		v3(1, 2, 0),
		v3(2, 2, 0),
	]
	const patchFaces: [number, number, number][] = [
		[0, 1, 4],
		[0, 4, 3],
		[1, 2, 5],
		[1, 5, 4],
		[3, 4, 7],
		[3, 7, 6],
		[4, 5, 8],
		[4, 8, 7],
	]

	it('moves an interior vertex toward its neighbours and keeps the boundary fixed by default', () => {
		const result = new Mesh(patchFaces, patchVectors).smooth()

		// All neighbours of vertex 4 lie at z = 0, so the default factor 0.5 halves its height.
		expect([...result.vectors[4]]).toEqual([1, 1, 0.5])
		for (const i of [0, 1, 2, 3, 5, 6, 7, 8])
			expect([...result.vectors[i]]).toEqual([...patchVectors[i]])
	})

	it('moves boundary vertices with boundary: "smooth"', () => {
		const result = smoothMesh(new Mesh(patchFaces, patchVectors), { boundary: 'smooth' })

		expect(result.vectors[4][2]).toBeLessThan(1)
		// Edge-midpoint boundary vertices are neighbours of the raised centre.
		expect(result.vectors[1][2]).toBeGreaterThan(0)
		expect(result.faces).toHaveLength(patchFaces.length)
	})

	it('leaves coordinates unchanged for zero factor and zero iterations', () => {
		const mesh = new Mesh(patchFaces, patchVectors)

		for (const options of [{ factor: 0 }, { iterations: 0 }]) {
			const result = mesh.smooth(options)
			expect(result.vectors.map((v) => [...v])).toEqual(patchVectors.map((v) => [...v]))
			expect(result.faces).toEqual(patchFaces)
		}
	})

	it('preserves topology and never mutates the input mesh', () => {
		const mesh = new Mesh(patchFaces, patchVectors)
		const facesBefore = mesh.faces.map((f) => [...f])
		const vectorsBefore = mesh.vectors.map((v) => [...v])

		const result = mesh.smooth({ factor: 0.25, iterations: 3 })

		expect(result.faces).toEqual(facesBefore)
		expect(result.vectors).toHaveLength(patchVectors.length)
		expect(mesh.faces.map((f) => [...f])).toEqual(facesBefore)
		expect(mesh.vectors.map((v) => [...v])).toEqual(vectorsBefore)
	})

	it('preserves topology under aggressive multi-iteration smoothing (regression)', () => {
		const cube = new Mesh(cubeFaces, cubeVectors)

		// Many iterations collapse the cube far below the Mesh epsilon grid;
		// via MeshBase's constructor this used to deduplicate vertices and
		// filter faces (iterations: 30 → 4 vertices/8 faces, 35 → 0 faces).
		for (const iterations of [30, 35]) {
			const result = cube.smooth({ iterations })
			expect(result.faces).toEqual(cubeFaces)
			expect(result.vectors).toHaveLength(cubeVectors.length)
		}
		for (const options of [
			{ factor: 1, iterations: 10 },
			{ factor: 0.5, iterations: 100 },
		]) {
			const result = smoothMesh(cube, options)
			expect(result.faces).toEqual(cubeFaces)
			expect(result.vectors).toHaveLength(cubeVectors.length)
		}
		// Input untouched.
		expect(cube.faces).toEqual(cubeFaces)
		expect(cube.vectors.map((v) => [...v])).toEqual(cubeVectors.map((v) => [...v]))
	})

	it('shrinks a closed cube, keeps it watertight and preserves face count', () => {
		const cube = new Mesh(cubeFaces, cubeVectors)
		const result = cube.smooth({ iterations: 1 })

		expect(result.faces).toHaveLength(cubeFaces.length)
		expect(result.vectors).toHaveLength(cubeVectors.length)
		for (const v of result.vectors) for (const c of v) expect(Math.abs(c)).toBeLessThan(1)
		const stats = analyzeGeometry(result)
		expect(stats.isWatertight).toBe(true)
		expect(stats.volume).toBeGreaterThan(0)
		expect(stats.volume).toBeLessThan(8)
	})

	it('keeps the face count of a closed cube with boundary: "smooth"', () => {
		const result = smoothMesh(new Mesh(cubeFaces, cubeVectors), { boundary: 'smooth' })

		expect(result.faces).toHaveLength(cubeFaces.length)
		expect(analyzeGeometry(result).isWatertight).toBe(true)
	})

	it('ignores malformed repeated-index faces when classifying boundary vertices', () => {
		for (const malformed of [
			[0, 0, 1],
			[0, 1, 1],
			[0, 1, 0],
		] as [number, number, number][]) {
			const faces: [number, number, number][] = [...cubeFaces, malformed]
			const result = smoothMesh(meshWith(faces))

			// The malformed face must not create phantom boundary vertices
			// (which would stay pinned with boundary: 'fixed'): every cube
			// vertex still moves inward, while the face list is preserved.
			for (const v of result.vectors)
				for (const coordinate of v) expect(Math.abs(coordinate)).toBeLessThan(1)
			expect(result.faces).toEqual(faces)
		}
	})

	it('keeps the internal VectorMap index consistent with smoothed vectors', () => {
		const result = new Mesh(cubeFaces, cubeVectors).smooth({ iterations: 1 })
		const set = (result as unknown as { set: VectorMap<Vector3> }).set

		expect(set.size()).toBe(result.vectors.length)
		expect(set.index(result.vectors[0])).toBe(0)
		expect(result.vectors).toHaveLength(cubeVectors.length)
	})

	it.each([
		[{ factor: 1.5 }, /factor/],
		[{ factor: -0.1 }, /factor/],
		[{ factor: Number.NaN }, /factor/],
		[{ factor: Number.POSITIVE_INFINITY }, /factor/],
		[{ iterations: -1 }, /iterations/],
		[{ iterations: 1.5 }, /iterations/],
		[{ iterations: Number.NaN }, /iterations/],
		[{ boundary: 'bogus' as MeshSmoothBoundary }, /boundary/],
	])('throws a descriptive error for invalid options %o', (options, pattern) => {
		expect(() => new Mesh(cubeFaces, cubeVectors).smooth(options)).toThrow(pattern as RegExp)
	})
})
