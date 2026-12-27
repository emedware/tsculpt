import { describe, expect, it } from 'vitest'
import { box } from './geometries'
import { projectMesh, thickenMesh } from './mesh-projection-thickening'
import { box as computedBox } from './public'
import { v3 } from './types/builders'
import type { APolygon } from './types/contour'
import { Mesh } from './types/mesh'

function signedArea(polygon: APolygon): number {
	let twice = 0
	for (let i = 0; i < polygon.length; i++) {
		const a = polygon[i]
		const b = polygon[(i + 1) % polygon.length]
		twice += a.x * b.y - b.x * a.y
	}
	return twice / 2
}

function netArea(contour: { flatPolygons: APolygon[] }): number {
	// Outer rings CCW (+), holes CW (−) after union normalization.
	return contour.flatPolygons.reduce((sum, p) => sum + signedArea(p), 0)
}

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
function cube(offset = v3(0, 0, 0)): Mesh {
	return new Mesh(
		cubeFaces,
		cubeVectors.map((p) => v3(p.x + offset.x, p.y + offset.y, p.z + offset.z))
	)
}
/** Single square patch 4×4 in z=0, two CCW triangles. */
function squarePatch(): Mesh {
	return new Mesh([
		[v3(-2, -2, 0), v3(2, -2, 0), v3(2, 2, 0)],
		[v3(-2, -2, 0), v3(2, 2, 0), v3(-2, 2, 0)],
	])
}

/** Square frame patch: outer 4×4, square hole 2×2, in z=0 (4 trapezoids). */
function framePatch(): Mesh {
	const outer = [v3(-2, -2, 0), v3(2, -2, 0), v3(2, 2, 0), v3(-2, 2, 0)]
	const inner = [v3(-1, -1, 0), v3(1, -1, 0), v3(1, 1, 0), v3(-1, 1, 0)]
	const tris: [(typeof outer)[0], (typeof outer)[0], (typeof outer)[0]][] = []
	// Each side strip: outer[i] -> outer[j] -> inner[j] -> inner[i], CCW seen from +z.
	for (let i = 0; i < 4; i++) {
		const j = (i + 1) % 4
		tris.push([outer[i], outer[j], inner[j]])
		tris.push([outer[i], inner[j], inner[i]])
	}
	return new Mesh(tris)
}

function combinedPreserving(...meshes: Mesh[]): Mesh {
	const vectors = meshes.flatMap((m) => [...m.vectors])
	const faces: [number, number, number][] = []
	let off = 0
	for (const m of meshes) {
		for (const f of m.faces) faces.push([f[0] + off, f[1] + off, f[2] + off])
		off += m.vectors.length
	}
	return Mesh.preservingTopology(faces, vectors)
}

/** 4x4 square patch in z=0 translated by dx; optionally wound CW (normal -z). */
function squareAt(dx: number, reversed = false): Mesh {
	const q = [v3(dx - 2, -2, 0), v3(dx + 2, -2, 0), v3(dx + 2, 2, 0), v3(dx - 2, 2, 0)]
	return reversed
		? new Mesh([
				[q[0], q[2], q[1]],
				[q[0], q[3], q[2]],
			])
		: new Mesh([
				[q[0], q[1], q[2]],
				[q[0], q[2], q[3]],
			])
}

describe('mesh projection (unit: validation and single-triangle path)', () => {
	// Multi-triangle union area/overlap/hole geometry is covered against the
	// real 2D backend in src/integration/mesh-projection-thickening.integration.test.ts;
	// the unit suite's contour-union backend is a fake.
	it('projects a single triangle without the union backend', async () => {
		const single = new Mesh([[v3(0, 0, 0), v3(2, 0, 0), v3(0, 2, 0)]])
		const result = await single.project(v3(0, 0, 1))
		expect(result.length).toBe(1)
		expect(netArea(result)).toBeCloseTo(2, 9)
	})

	it('ignores an unreferenced stray far-away vertex (per-triangle tolerance)', async () => {
		const withStray = Mesh.preservingTopology(
			[[0, 1, 2]],
			[v3(0, 0, 0), v3(2, 0, 0), v3(0, 2, 0), v3(1e15, 1e15, 1e15)]
		)
		const result = await withStray.project(v3(0, 0, 1))
		expect(result.length).toBe(1)
		expect(netArea(result)).toBeCloseTo(2, 9)
	})

	it('handles >150k projected triangles without spreading into one call', async () => {
		const faces = Array.from({ length: 200_000 }, () => [0, 1, 2] as [number, number, number])
		const many = Mesh.preservingTopology(faces, [v3(0, 0, 0), v3(2, 0, 0), v3(0, 2, 0)])
		const result = await many.project(v3(0, 0, 1))
		expect(result).toBeDefined()
		expect(result.length).toBe(1)
	})

	it('returns an empty contour for an empty mesh and skips collapsed views', async () => {
		const empty = await new Mesh([]).project(v3(0, 0, 1))
		expect(empty.length).toBe(0)
		const edgeOn = await squarePatch().project(v3(1, 0, 0))
		expect(edgeOn.length).toBe(0)
	})

	it('throws for zero/non-finite normal or origin', () => {
		expect(() => cube().project(v3(0, 0, 0))).toThrow(/projection normal/)
		expect(() => cube().project(v3(Number.NaN, 0, 1))).toThrow(/projection normal/)
		expect(() => cube().project(v3(0, 0, 1), v3(Number.POSITIVE_INFINITY, 0, 0))).toThrow(
			/projection origin/
		)
	})

	it('computed facade wraps project as a computation', () => {
		const computed = computedBox({ radius: 1 }).project(v3(0, 0, 1))
		expect(computed).toBeDefined()
	})
})

describe('planar patch thickening', () => {
	it('thickens a square patch into a closed printable solid of the requested thickness', () => {
		const out = squarePatch().thicken(2)
		const stats = out.analyze()
		expect(stats.printability).toBe('printable')
		expect(stats.isWatertight && stats.isManifold && stats.isConsistentOrientation).toBe(true)
		expect(stats.volume).toBeCloseTo(16 * 2, 6)
		const zs = out.vectors.map((p) => p[2])
		expect(Math.max(...zs) - Math.min(...zs)).toBeCloseTo(2, 9)
		expect(Math.min(...zs)).toBeCloseTo(-1, 9)
	})

	it('thickens a patch with a hole: sides separated and hole rims stitched shut', () => {
		const out = framePatch().thicken(2)
		const stats = out.analyze()
		expect(stats.printability).toBe('printable')
		expect(stats.boundaryEdges).toBe(0)
		// (16 − 4) × 2, and the hole stays open through the solid.
		expect(stats.volume).toBeCloseTo(24, 6)
		const section = out.section(v3(0, 0, 1))
		expect(section.length).toBe(1)
		expect(section[0].holes).toHaveLength(1)
		// Rim walls exist around both the outer boundary and the hole:
		// vertical faces (normal in the patch plane) around the hole.
		const rimFaces = out.faces.filter((f) => {
			const pts = f.map((i) => out.vectors[i])
			const z = pts.map((p) => p[2])
			return Math.max(...z) - Math.min(...z) > 1.9
		})
		expect(rimFaces.length).toBeGreaterThan(0)
	})

	it('offsets along the patch normal for a tilted patch and does not mutate the source', () => {
		// Patch in the plane x=z passed through the origin-ish frame:
		// rotate the square patch 45° about Y.
		const src = squarePatch().rotateY(Math.PI / 4)
		const before = src.vectors.map((p) => [...p])
		const out = thickenMesh(src, 2)
		expect(out.analyze().printability).toBe('printable')
		expect(out.analyze().volume).toBeCloseTo(32, 4)
		expect(src.vectors.map((p) => [...p])).toEqual(before)
	})

	it('rejects non-positive/non-finite thickness', () => {
		for (const t of [0, -1, Number.NaN, Number.POSITIVE_INFINITY])
			expect(() => squarePatch().thicken(t)).toThrow(/thicken thickness/)
	})

	it('rejects empty, closed, bent, flipped, and non-manifold patches', () => {
		expect(() => new Mesh([]).thicken(1)).toThrow(/open planar patch/)
		expect(() => cube().thicken(1)).toThrow(/planar|open patch/)
		// Bent patch: second square folded up along a shared edge (non-planar).
		const bent = new Mesh([
			[v3(0, 0, 0), v3(1, 0, 0), v3(1, 1, 0)],
			[v3(0, 0, 0), v3(1, 1, 0), v3(0, 1, 0)],
			[v3(0, 0, 0), v3(0, 1, -1), v3(0, 0, -1)],
		])
		expect(() => bent.thicken(1)).toThrow(/planar/)
		// Inconsistently oriented: flip one triangle of the square.
		const flipped = new Mesh([
			[v3(-2, -2, 0), v3(2, 2, 0), v3(2, -2, 0)],
			[v3(-2, -2, 0), v3(2, 2, 0), v3(-2, 2, 0)],
		])
		expect(() => flipped.thicken(1)).toThrow(/orientable/)
		// Non-manifold edge: three triangles sharing one edge.
		const fan = new Mesh([
			[v3(0, 0, 0), v3(1, 0, 0), v3(0, 1, 0)],
			[v3(0, 0, 0), v3(1, 0, 0), v3(0, -1, 0)],
			[v3(1, 0, 0), v3(0, 0, 0), v3(1, -1, 0)],
		])
		expect(() => fan.thicken(1)).toThrow(/manifold/)
	})

	it('rejects a disconnected opposite-wound component', () => {
		const mixed = combinedPreserving(squareAt(0), squareAt(10, true))
		expect(() => mixed.thicken(1)).toThrow(/planar orientable patch/)
	})

	it('rejects a closed component mixed with an open patch', () => {
		const mixed = combinedPreserving(cube(), squareAt(10))
		expect(() => mixed.thicken(1)).toThrow(/component is closed/)
	})

	it('rejects thickness below floating-point resolution at large coordinates', () => {
		// Patch in the plane x = 1e9 (normal +x): half of 1e-9 rounds away.
		const far = new Mesh([
			[v3(1e9, 0, 0), v3(1e9, 2, 0), v3(1e9, 2, 2)],
			[v3(1e9, 0, 0), v3(1e9, 2, 2), v3(1e9, 0, 2)],
		])
		expect(() => far.thicken(1e-9)).toThrow(/thickness .*floating-point resolution/)
		// A resolvable thickness at the same location still works.
		const ok = far.thicken(1)
		expect(ok.analyze().volume).toBeCloseTo(4, 4)
	})

	it('thickens a >150k-vertex grid patch without spreading into Math.max', () => {
		const N = 400
		const vectors: ReturnType<typeof v3>[] = []
		for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) vectors.push(v3(i, j, 0))
		const faces: [number, number, number][] = []
		const at = (i: number, j: number) => j * (N + 1) + i
		for (let j = 0; j < N; j++)
			for (let i = 0; i < N; i++) {
				faces.push([at(i, j), at(i + 1, j), at(i + 1, j + 1)])
				faces.push([at(i, j), at(i + 1, j + 1), at(i, j + 1)])
			}
		const grid = Mesh.preservingTopology(faces, vectors)
		const out = grid.thicken(0.5)
		expect(out.analyze().isWatertight).toBe(true)
		expect(out.analyze().volume).toBeCloseTo(N * N * 0.5, 3)
	}, 120_000)

	it('helper is exported from the core barrel and matches the method', async () => {
		const core = await import('./index')
		expect(core.projectMesh).toBe(projectMesh)
		expect(core.thickenMesh).toBe(thickenMesh)
		expect(thickenMesh(squarePatch(), 1).analyze().volume).toBeCloseTo(
			squarePatch().thicken(1).analyze().volume,
			9
		)
		// geometries box stays a valid closed input sanity check elsewhere;
		// here just confirm box() is not accidentally thickenable.
		expect(() => box({ radius: 1 }).thicken(1)).toThrow(/planar|open patch/)
	})
})
