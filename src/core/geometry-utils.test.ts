import { describe, expect, it } from 'vitest'
import { analyzeGeometry } from './geometry-utils'
import { v3, type Vector3 } from './types'
import type { AMesh } from './types/mesh'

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
	vectors: readonly Vector3[] = cubeVectors,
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

	it.each([[-10, -20 / 3], [-5, 0]])('preserves local winding diagnosis at Z offset %s', (offset, volume) => {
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
		const stats = analyzeGeometry(
			meshWith([...tetraFaces, tetraFaces[3]], tetraVectors),
		)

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
})
