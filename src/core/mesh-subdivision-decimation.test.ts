import { describe, expect, it } from 'vitest'
import { isComputed } from './computed'
import { analyzeGeometry } from './geometry-utils'
import { decimateMesh, decimateMeshDetailed, subdivideMesh } from './mesh-subdivision-decimation'
import { box } from './public'
import { v3 } from './types'
import type { AMesh } from './types/mesh'
import { Mesh } from './types/mesh'

// Raw mesh bypassing the Mesh constructor's filtering, for malformed input.
const rawMesh = (
	faces: readonly (readonly number[])[],
	vectors: readonly ReturnType<typeof v3>[]
) => ({ faces, vectors }) as unknown as AMesh
const coords = (mesh: AMesh) => mesh.vectors.map((v) => [v[0], v[1], v[2]] as const)
const hasVertex = (mesh: AMesh, point: readonly [number, number, number]) =>
	coords(mesh).some((v) => v[0] === point[0] && v[1] === point[1] && v[2] === point[2])

// Closed unit cube (side 2), wound CCW from outside.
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
const cube = () => new Mesh(cubeFaces, cubeVectors)

// Closed octahedron.
const octaVectors = [
	v3(1, 0, 0),
	v3(-1, 0, 0),
	v3(0, 1, 0),
	v3(0, -1, 0),
	v3(0, 0, 1),
	v3(0, 0, -1),
]
const octaFaces: [number, number, number][] = [
	[2, 0, 4],
	[2, 4, 1],
	[2, 1, 5],
	[2, 5, 0],
	[3, 4, 0],
	[3, 1, 4],
	[3, 5, 1],
	[3, 0, 5],
]
const octa = () => new Mesh(octaFaces, octaVectors)

// Open 4x4 grid patch in z=0 (3x3 cells, 18 triangles, 12 boundary edges).
function grid() {
	const vectors: ReturnType<typeof v3>[] = []
	for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) vectors.push(v3(x, y, 0))
	const faces: [number, number, number][] = []
	const at = (x: number, y: number) => y * 4 + x
	for (let y = 0; y < 3; y++)
		for (let x = 0; x < 3; x++) {
			faces.push([at(x, y), at(x + 1, y), at(x + 1, y + 1)])
			faces.push([at(x, y), at(x + 1, y + 1), at(x, y + 1)])
		}
	return new Mesh(faces, vectors)
}

function boundaryEdges(mesh: Mesh): string[] {
	const counts = new Map<string, number>()
	for (const f of mesh.faces)
		for (let k = 0; k < 3; k++) {
			const a = f[k]
			const b = f[(k + 1) % 3]
			const key = a < b ? `${a}-${b}` : `${b}-${a}`
			counts.set(key, (counts.get(key) ?? 0) + 1)
		}
	return [...counts.entries()].filter(([, n]) => n === 1).map(([key]) => key)
}

describe('Loop subdivision', () => {
	it('subdividing a closed mesh once quadruples faces and stays closed', () => {
		const result = subdivideMesh(octa())
		expect(result.faces).toHaveLength(32)
		const stats = analyzeGeometry(result)
		expect(stats.isWatertight).toBe(true)
		expect(stats.isManifold).toBe(true)
		expect(stats.isConsistentOrientation).toBe(true)
		expect(boundaryEdges(result)).toHaveLength(0)
	})

	it('two iterations multiply the face count by sixteen', () => {
		expect(subdivideMesh(cube(), 2).faces).toHaveLength(12 * 16)
	})

	it('iterations 0 returns an unchanged copy and invalid counts throw', () => {
		const source = cube()
		const result = subdivideMesh(source, 0)
		expect(result).not.toBe(source)
		expect(result.faces).toEqual(source.faces)
		expect(result.vectors.map((v) => [v[0], v[1], v[2]])).toEqual(
			source.vectors.map((v) => [v[0], v[1], v[2]])
		)
		expect(() => subdivideMesh(source, -1)).toThrow(/iterations/)
		expect(() => subdivideMesh(source, 1.5)).toThrow(/iterations/)
	})

	it('preserves the boundary loop of an open mesh (edges split; loop vertices stay in the original plane/square)', () => {
		const result = grid().subdivide()
		expect(result.faces).toHaveLength(18 * 4)
		expect(boundaryEdges(result)).toHaveLength(24) // 12 boundary edges, each split in two
		// Loop's boundary rule moves corners slightly inward along the loop;
		// every boundary vertex stays in the plane within the original square.
		const boundaryVertices = new Set(boundaryEdges(result).flatMap((e) => e.split('-').map(Number)))
		for (const i of boundaryVertices) {
			const [x, y, z] = result.vectors[i]
			expect(z).toBe(0)
			expect(x).toBeGreaterThanOrEqual(0)
			expect(x).toBeLessThanOrEqual(3)
			expect(y).toBeGreaterThanOrEqual(0)
			expect(y).toBeLessThanOrEqual(3)
		}
	})

	it('does not mutate the input', () => {
		const source = octa()
		const before = source.faces.length
		subdivideMesh(source, 2)
		expect(source.faces).toHaveLength(before)
	})

	it('rejects non-manifold input', () => {
		const dup = new Mesh([...cubeFaces, cubeFaces[0]], cubeVectors)
		expect(() => subdivideMesh(dup)).toThrow(/duplicate face|non-manifold|inconsistent/)
		const flipped = new Mesh(
			cubeFaces.map((f, i) => (i === 0 ? [f[0], f[2], f[1]] : f) as [number, number, number]),
			cubeVectors
		)
		expect(() => subdivideMesh(flipped)).toThrow(/inconsistent|non-manifold/)
	})

	it('pins the interior Warren β mask exactly (valence-4 octahedron vertex)', () => {
		// Vertex 0 = (1,0,0), neighbours sum to 0, valence n=4:
		// β = ¼·(⅝ − (⅜ + ¼cos(π/2))²) = ¼·(⅝ − 9/64) = 31/256, w = 1 − 4β = 33/64.
		const result = subdivideMesh(octa())
		expect(coords(result)[0]).toEqual([33 / 64, 0, 0])
	})

	it('pins the interior edge-point 3/8–1/8 mask exactly', () => {
		// Edge (1,0,0)–(0,1,0) with opposites (0,0,±1) cancelling:
		// ⅜·((1,0,0)+(0,1,0)) + ⅛·0 = (⅜, ⅜, 0). All dyadic, so exact.
		const result = subdivideMesh(octa())
		expect(hasVertex(result, [0.375, 0.375, 0])).toBe(true)
	})

	it('pins the boundary 3/4–1/8 vertex mask, boundary edge midpoints, and boundary adjacency exactly', () => {
		// Single triangle: every vertex is a boundary vertex with the other
		// two as boundary neighbours.
		// v0: ¾(0,0,0) + ⅛((2,0,0)+(0,2,0)) = (¼,¼,0)
		// v1: ¾(2,0,0) + ⅛((0,0,0)+(0,2,0)) = (3/2,¼,0); edge v1–v2 midpoint (1,1,0).
		const tri = new Mesh([[0, 1, 2]], [v3(0, 0, 0), v3(2, 0, 0), v3(0, 2, 0)])
		const result = subdivideMesh(tri)
		expect(coords(result)[0]).toEqual([0.25, 0.25, 0])
		expect(coords(result)[1]).toEqual([1.5, 0.25, 0])
		expect(coords(result)[2]).toEqual([0.25, 1.5, 0])
		expect(hasVertex(result, [1, 1, 0])).toBe(true) // boundary edge midpoint, not 3/8–1/8
		expect(hasVertex(result, [1, 0, 0])).toBe(true)
		// Boundary loop preserved topologically: 3 boundary edges split into 6.
		expect(boundaryEdges(result)).toHaveLength(6)
	})

	it('rejects a reversed-winding duplicate-face pillow on both paths', () => {
		const pillow = new Mesh(
			[
				[0, 1, 2],
				[2, 1, 0],
			],
			[v3(0, 0, 0), v3(1, 0, 0), v3(0, 1, 0)]
		)
		expect(() => subdivideMesh(pillow)).toThrow(/duplicate face/)
		expect(() => decimateMesh(pillow, 1)).toThrow(/duplicate face/)
		expect(() => decimateMeshDetailed(pillow, 1)).toThrow(/duplicate face/)
	})

	it('names each validation failure: edge>2, disconnected fans, boundary degree, bad index, non-finite', () => {
		const vs = [v3(0, 0, 0), v3(1, 0, 0), v3(0, 1, 0), v3(0, 0, 1), v3(1, 1, 1)]
		// Edge 0–1 shared by three faces.
		const edgeShared = rawMesh(
			[
				[0, 1, 2],
				[1, 0, 3],
				[0, 1, 4],
			],
			vs
		)
		expect(() => subdivideMesh(edgeShared)).toThrow(/non-manifold edge 0-1 shared by 3 faces/)
		expect(() => decimateMesh(edgeShared, 2)).toThrow(/non-manifold edge 0-1 shared by 3 faces/)

		// Two tetrahedra sharing only vertex 0: disconnected fans.
		const twoTetras = rawMesh(
			[
				[0, 2, 1],
				[0, 1, 3],
				[1, 2, 3],
				[2, 0, 3],
				[0, 5, 4],
				[0, 4, 6],
				[4, 5, 6],
				[5, 0, 6],
			],
			[...vs, v3(2, 0, 0), v3(2, 1, 0), v3(2, 0, 1)]
		)
		expect(() => subdivideMesh(twoTetras)).toThrow(/disconnected fans/)
		expect(() => decimateMesh(twoTetras, 4)).toThrow(/disconnected fans/)

		// Two triangles sharing only vertex 2: boundary degree 4 there.
		const boundaryDegree = rawMesh(
			[
				[0, 1, 2],
				[2, 3, 4],
			],
			vs
		)
		expect(() => subdivideMesh(boundaryDegree)).toThrow(
			/boundary vertex 2 is incident to 4 boundary edges/
		)
		expect(() => decimateMesh(boundaryDegree, 1)).toThrow(
			/boundary vertex 2 is incident to 4 boundary edges/
		)

		// Out-of-range and non-integer indices; non-finite coordinate.
		const badIndex = rawMesh([[0, 1, 99]], vs)
		expect(() => subdivideMesh(badIndex)).toThrow(/face index 99 out of range/)
		expect(() => decimateMesh(badIndex, 1)).toThrow(/face index 99 out of range/)
		const fractionalIndex = rawMesh([[0, 1, 1.5]], vs)
		expect(() => subdivideMesh(fractionalIndex)).toThrow(/face index 1.5 out of range/)
		const nonFinite = rawMesh([[0, 1, 2]], [v3(Number.NaN, 0, 0), v3(1, 0, 0), v3(0, 1, 0)])
		expect(() => subdivideMesh(nonFinite)).toThrow(/non-finite coordinate/)
		expect(() => decimateMesh(nonFinite, 1)).toThrow(/non-finite coordinate/)
	})
})

describe('edge-collapse decimation', () => {
	it('reduces a subdivided closed mesh toward the target and stays closed/manifold', () => {
		const source = subdivideMesh(octa(), 2) // 128 triangles
		const detailed = decimateMeshDetailed(source, { targetTriangles: 32 })
		expect(detailed.sourceTriangles).toBe(128)
		expect(detailed.achievedTriangles).toBeLessThan(128)
		expect(detailed.mesh.faces).toHaveLength(detailed.achievedTriangles)
		expect(detailed.reachedTarget).toBe(detailed.achievedTriangles <= 32)
		const stats = analyzeGeometry(detailed.mesh)
		expect(stats.isWatertight).toBe(true)
		expect(stats.isManifold).toBe(true)
		expect(stats.isConsistentOrientation).toBe(true)
		if (!detailed.reachedTarget) expect(detailed.stoppedReason).toBe('topology')
	})

	it('mesh method returns just the decimated mesh; detailed form reports the target stop', () => {
		const source = subdivideMesh(cube(), 1) // 48 triangles
		const detailed = decimateMeshDetailed(source, 12)
		expect(decimateMesh(source, 12).faces).toHaveLength(detailed.achievedTriangles)
		expect(source.decimate(12).faces).toHaveLength(detailed.achievedTriangles)
		if (detailed.reachedTarget) expect(detailed.stoppedReason).toBe('target')
	})

	it('preserves boundary loops of an open mesh exactly', () => {
		const source = grid()
		const result = source.decimate(10)
		expect(result.faces.length).toBeLessThan(18)
		expect(boundaryEdges(result)).toHaveLength(12)
		// Boundary vertex positions are untouched original perimeter points.
		const original = new Set(source.vectors.map((v) => `${v[0]},${v[1]},${v[2]}`))
		for (const key of boundaryEdges(result))
			for (const token of key.split('-')) {
				const v = result.vectors[Number(token)]
				expect(original.has(`${v[0]},${v[1]},${v[2]}`)).toBe(true)
			}
	})

	it('reports topology stop instead of breaking topology on a tetrahedron', () => {
		const tetra = new Mesh(
			[
				[0, 2, 1],
				[0, 1, 3],
				[1, 2, 3],
				[2, 0, 3],
			],
			[v3(0, 0, 0), v3(1, 0, 0), v3(0, 1, 0), v3(0, 0, 1)]
		)
		const detailed = decimateMeshDetailed(tetra, 2)
		expect(detailed.reachedTarget).toBe(false)
		expect(detailed.stoppedReason).toBe('topology')
		expect(detailed.achievedTriangles).toBe(4)
		expect(analyzeGeometry(detailed.mesh).isWatertight).toBe(true)
	})

	it('resolves as computed operations through the Mesh facade', async () => {
		const subdivided = box({}).subdivide(1)
		expect(isComputed(subdivided)).toBe(true)
		const resolved = await subdivided.compute()
		const base = await box({}).compute()
		expect(resolved.faces).toHaveLength(base.faces.length * 4)

		const decimated = subdivided.decimate(24)
		expect(isComputed(decimated)).toBe(true)
		const resolvedDecimated = await decimated.compute()
		expect(resolvedDecimated.faces.length).toBeLessThan(resolved.faces.length)
		expect(analyzeGeometry(resolvedDecimated).isWatertight).toBe(true)
	})

	it('does not mutate the input and rejects non-manifold input', () => {
		const source = subdivideMesh(octa(), 1)
		const facesBefore = source.faces.map((f) => [...f])
		const vectorsBefore = coords(source)
		decimateMesh(source, 8)
		expect(source.faces.map((f) => [...f])).toEqual(facesBefore)
		expect(coords(source)).toEqual(vectorsBefore)

		const dup = new Mesh([...cubeFaces, cubeFaces[0]], cubeVectors)
		expect(() => decimateMesh(dup, 6)).toThrow(/duplicate face|non-manifold|inconsistent/)
		const flipped = new Mesh(
			cubeFaces.map((f, i) => (i === 0 ? [f[0], f[2], f[1]] : f) as [number, number, number]),
			cubeVectors
		)
		expect(() => decimateMesh(flipped, 6)).toThrow(/inconsistent|non-manifold/)
	})

	it('at-or-below target returns an unchanged copy; invalid targets throw', () => {
		const source = cube()
		const detailed = decimateMeshDetailed(source, 12)
		expect(detailed.reachedTarget).toBe(true)
		expect(detailed.collapses).toBe(0)
		expect(detailed.achievedTriangles).toBe(12)
		expect(() => decimateMesh(source, 0)).toThrow(/targetTriangles/)
		expect(() => decimateMesh(source, 2.5)).toThrow(/targetTriangles/)
		expect(() => decimateMesh(source, {})).toThrow(/targetTriangles/)
	})
})
