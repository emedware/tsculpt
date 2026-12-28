import { describe, expect, it } from 'vitest'
import { type PreparedCreasedGeometry, prepareCreasedGeometry } from './creased-geometry'

function normalAt(prepared: PreparedCreasedGeometry, id: number): [number, number, number] {
	return [prepared.normals[id * 3], prepared.normals[id * 3 + 1], prepared.normals[id * 3 + 2]]
}
function dot3(a: readonly number[], b: readonly number[]): number {
	return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

/**
 * Indexed prism ("stud"): 48-sided cylindrical wall, planar triangulated caps.
 * Axis is +Y. Vertices: bottom ring 0..47, top ring 48..95, bottom centre 96,
 * top centre 97. Returns also the top rim ids for assertions.
 */
function stud48() {
	const N = 48
	const R = 5
	const H = 6
	const positions: number[] = []
	for (let i = 0; i < N; i++) {
		const t = (i / N) * Math.PI * 2
		positions.push(Math.cos(t) * R, 0, Math.sin(t) * R)
	}
	for (let i = 0; i < N; i++) {
		const t = (i / N) * Math.PI * 2
		positions.push(Math.cos(t) * R, H, Math.sin(t) * R)
	}
	positions.push(0, 0, 0, 0, H, 0)
	const bottomCentre = 2 * N
	const topCentre = 2 * N + 1
	const indices: number[] = []
	for (let i = 0; i < N; i++) {
		const j = (i + 1) % N
		const b0 = i
		const b1 = j
		const t0 = N + i
		const t1 = N + j
		// wall quad (outward winding)
		indices.push(b0, t0, t1, b0, t1, b1)
		// top cap fan (+Y), bottom cap fan (-Y)
		indices.push(topCentre, t1, t0)
		indices.push(bottomCentre, b0, b1)
	}
	return {
		positions: new Float32Array(positions),
		indices: new Uint32Array(indices),
		N,
		topRim: Array.from({ length: N }, (_, i) => N + i),
	}
}

/** Two triangles sharing the x-axis edge (0,0)-(1,0); second face rotated `deg` about that edge. */
function twoFaces(deg: number) {
	const rad = (deg * Math.PI) / 180
	// Face A normal +Z (third point +Y). Face B third point rotated about X by -deg,
	// giving normal (0, sin? ) with angle `deg` from +Z.
	const positions = new Float32Array([
		0,
		0,
		0, // 0 shared
		1,
		0,
		0, // 1 shared
		0,
		1,
		0, // 2 face A
		0,
		Math.cos(rad),
		Math.sin(rad), // 3 face B (normal tilted `deg` from +Z)
	])
	const indices = new Uint32Array([0, 1, 2, 0, 1, 3])
	return { positions, indices }
}

describe('48-segment stud (cap/wall crease regression)', () => {
	it('gives axial normals at every cap corner and radial normals around the wall', () => {
		const { positions, indices, N, topRim } = stud48()
		const prepared = prepareCreasedGeometry(positions, indices)

		// Every top-cap triangle corner must use an axial (+Y) normal: find
		// triangles whose prepared positions are all at y=H and are not wall
		// triangles? Instead: for each rim vertex, some incident prepared
		// vertex has normal exactly axial, and the wall copy is radial-ish.
		const axial = [0, 1, 0]
		for (const rim of topRim) {
			// prepared ids whose position equals this rim position
			const ids: number[] = []
			for (let v = 0; v < prepared.vertexCount; v++) {
				if (
					prepared.positions[v * 3] === positions[rim * 3] &&
					prepared.positions[v * 3 + 1] === positions[rim * 3 + 1] &&
					prepared.positions[v * 3 + 2] === positions[rim * 3 + 2]
				)
					ids.push(v)
			}
			expect(ids.length).toBeGreaterThanOrEqual(2) // cap copy + wall copy
			// At least one copy is axial within tolerance (every cap corner).
			const hasAxial = ids.some((id) => dot3(normalAt(prepared, id), axial) > 0.9999)
			expect(hasAxial, `rim ${rim} has axial cap normal`).toBe(true)
			// No cap-facing prepared normal is tilted like the old averaged one
			// (previously up to 48.37° off axial, i.e. dot ~= 0.66).
			for (const id of ids) {
				const n = normalAt(prepared, id)
				const dAxial = dot3(n, axial)
				const radial = [positions[rim * 3], 0, positions[rim * 3 + 2]]
				const rl = Math.hypot(...radial)
				const dRadial = dot3(n, [radial[0] / rl, 0, radial[2] / rl])
				// Each copy is either cap-axial or wall-radial, never a blend.
				expect(Math.max(dAxial, dRadial), `rim ${rim} id ${id} unblended`).toBeGreaterThan(0.99)
			}
		}

		// Wall continuity: wall normals (the non-axial copy per rim vertex)
		// vary smoothly around the circumference (< 8° between neighbours,
		// since segments step by 7.5°).
		const wallNormals: [number, number, number][] = []
		for (const rim of topRim) {
			let best: [number, number, number] | null = null
			let bestRadial = Number.NEGATIVE_INFINITY
			for (let v = 0; v < prepared.vertexCount; v++) {
				if (
					prepared.positions[v * 3] !== positions[rim * 3] ||
					prepared.positions[v * 3 + 2] !== positions[rim * 3 + 2] ||
					prepared.positions[v * 3 + 1] !== positions[rim * 3 + 1]
				)
					continue
				const n = normalAt(prepared, v)
				const radial = [positions[rim * 3], 0, positions[rim * 3 + 2]]
				const rl = Math.hypot(...radial)
				const d = dot3(n, [radial[0] / rl, 0, radial[2] / rl])
				if (d > bestRadial) {
					bestRadial = d
					best = n
				}
			}
			expect(best).not.toBeNull()
			expect(bestRadial).toBeGreaterThan(0.99) // radial, not axial-tilted
			wallNormals.push(best!)
		}
		for (let i = 0; i < N; i++) {
			const a = wallNormals[i]
			const b = wallNormals[(i + 1) % N]
			const angle = (Math.acos(Math.min(1, dot3(a, b))) * 180) / Math.PI
			expect(angle, `wall step ${i}->${i + 1}`).toBeLessThan(10)
		}
	})
})

describe('30° cutoff', () => {
	it('smooths below the cutoff (29°): shared vertices are not split', () => {
		const { positions, indices } = twoFaces(29)
		const prepared = prepareCreasedGeometry(positions, indices)
		expect(prepared.splitCount).toBe(0)
		expect(prepared.positions).toBe(positions)
		expect(prepared.indices).toBe(indices)
		// Shared vertex 0 normal is between the two face normals.
		const n = normalAt(prepared, 0)
		expect(dot3(n, [0, 0, 1])).toBeGreaterThan(0.9)
	})

	it('breaks at exactly 30°: shared vertices split, each copy keeps its face normal', () => {
		const { positions, indices } = twoFaces(30)
		const prepared = prepareCreasedGeometry(positions, indices)
		expect(prepared.splitCount).toBeGreaterThan(0)
		// Corner of face A at vertex 0 keeps +Z.
		const idxA = prepared.indices[0]
		expect(dot3(normalAt(prepared, idxA), [0, 0, 1])).toBeGreaterThan(0.9999)
		// Corner of face B at vertex 0 keeps the tilted normal.
		const rad = (30 * Math.PI) / 180
		const tilted = [0, -Math.sin(rad), Math.cos(rad)]
		const idxB = prepared.indices[3]
		expect(idxB).not.toBe(prepared.indices[0])
		expect(dot3(normalAt(prepared, idxB), tilted)).toBeGreaterThan(0.9999)
	})

	it('breaks above the cutoff (60°)', () => {
		const { positions, indices } = twoFaces(60)
		const prepared = prepareCreasedGeometry(positions, indices)
		expect(prepared.splitCount).toBe(2) // both shared vertices split
	})
})

describe('grouping rules', () => {
	it('does not blend disconnected surfaces that only coincide in position', () => {
		// Two triangles in different planes sharing the same coordinates but
		// distinct vertices (a soup): grouping is by indexed vertex, so each
		// keeps its own normal even though positions coincide.
		const positions = new Float32Array([
			0,
			0,
			0,
			1,
			0,
			0,
			0,
			1,
			0, // tri A (+Z), verts 0,1,2
			0,
			0,
			0,
			1,
			0,
			0,
			0,
			0,
			1, // tri B (-Y-ish normal), verts 3,4,5 same coords for 0,1
		])
		const indices = new Uint32Array([0, 1, 2, 3, 4, 5])
		const prepared = prepareCreasedGeometry(positions, indices)
		expect(prepared.splitCount).toBe(0)
		expect(dot3(normalAt(prepared, 0), [0, 0, 1])).toBeGreaterThan(0.9999)
		expect(Math.abs(dot3(normalAt(prepared, 3), [0, 0, 1]))).toBeLessThan(0.001)
	})

	it('treats non-manifold edges as breaks', () => {
		// Three faces around shared edge 0-1, all pairwise < 30° apart, but the
		// edge has 3 incident faces => no smoothing across it.
		const positions = new Float32Array([
			0,
			0,
			0,
			1,
			0,
			0,
			0,
			1,
			0,
			0,
			Math.cos(0.1),
			Math.sin(0.1),
			0,
			Math.cos(0.2),
			Math.sin(0.2),
		])
		const indices = new Uint32Array([0, 1, 2, 1, 0, 3, 0, 1, 4])
		const prepared = prepareCreasedGeometry(positions, indices)
		// Vertex 0 ends up with separate copies per face.
		const at0 = [0, 1, 2].map((f) => prepared.indices[f * 3])
		expect(new Set(at0).size).toBe(3)
	})

	it('ignores degenerate triangles and still yields finite normals', () => {
		const positions = new Float32Array([
			0,
			0,
			0,
			1,
			0,
			0,
			2,
			0,
			0, // collinear tri (degenerate), verts 0,1,2
			5,
			5,
			5, // isolated vertex 3
		])
		const indices = new Uint32Array([0, 1, 2])
		const prepared = prepareCreasedGeometry(positions, indices)
		for (const v of [0, 1, 2, 3]) {
			const n = normalAt(prepared, v)
			expect(n.every(Number.isFinite)).toBe(true)
			expect(Math.hypot(...n)).toBeGreaterThan(0)
		}
		// Original arrays untouched.
		expect(prepared.indices).toBe(indices)
	})

	it('does not mutate input arrays and preserves triangle order/positions/winding', () => {
		const { positions, indices } = stud48()
		const posCopy = positions.slice()
		const idxCopy = indices.slice()
		const prepared = prepareCreasedGeometry(positions, indices)
		expect(positions).toEqual(posCopy)
		expect(indices).toEqual(idxCopy)
		expect(prepared.indices.length).toBe(indices.length)
		// Every prepared triangle has the same geometric positions, in order.
		for (let t = 0; t < indices.length; t++) {
			const src = indices[t]
			const dst = prepared.indices[t]
			expect(prepared.positions.subarray(dst * 3, dst * 3 + 3)).toEqual(
				positions.subarray(src * 3, src * 3 + 3)
			)
		}
	})

	it('reuses source buffers when no splits are needed', () => {
		// Flat grid in one plane: all smooth.
		const positions = new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0])
		const indices = new Uint32Array([0, 1, 2, 0, 2, 3])
		const prepared = prepareCreasedGeometry(positions, indices)
		expect(prepared.splitCount).toBe(0)
		expect(prepared.positions).toBe(positions)
		expect(prepared.indices).toBe(indices)
		expect(prepared.normals.length).toBe(12)
	})

	it('angle-weights uneven triangulation (a sliver face does not dominate)', () => {
		// Vertex 0 shared by a big triangle and a tiny sliver, same plane normal
		// direction differing by 20° (< cutoff): the tiny corner angle gives the
		// sliver little weight, so the normal stays close to the big face's.
		const positions = new Float32Array([
			0,
			0,
			0, // 0 apex
			10,
			0,
			0, // 1
			0,
			10,
			0, // 2 big face (+Z)
			0.01,
			1,
			0.364, // 3 sliver: tilted ~20° plane
		])
		const indices = new Uint32Array([0, 1, 2, 0, 3, 1])
		const prepared = prepareCreasedGeometry(positions, indices)
		const n = normalAt(prepared, prepared.indices[0])
		// Big face normal +Z dominates: z-component close to 1.
		expect(n[2]).toBeGreaterThan(0.99)
	})
})

describe('index widening', () => {
	it('widens Uint16 indices to Uint32 when splits push the count past 65535', () => {
		// 65536 source vertices arranged as many disjoint right-angle pairs:
		// each pair shares an edge at 90°, forcing splits beyond 65536 total.
		// Simpler: build 22000 disjoint "two-face" units (3 shared verts each
		// would exceed) — instead use disjoint cubes sharing no vertices?
		// Cheapest deterministic trigger: a fan of sharp faces around the
		// 65536 rings is heavy; use repeated disjoint 90° pairs.
		const pairs = 22000 // 4 verts each = 88000 verts
		const positions = new Float32Array(pairs * 4 * 3)
		const indices16 = new Uint16Array(pairs * 6)
		for (let p = 0; p < pairs; p++) {
			const base = p * 4
			const off = p * 10
			positions.set([off, 0, 0, off + 1, 0, 0, off, 1, 0, off, 0, 1], base * 3)
			indices16.set([base, base + 1, base + 2, base + 1, base, base + 3], p * 6)
		}
		const prepared = prepareCreasedGeometry(positions, indices16)
		expect(prepared.splitCount).toBeGreaterThan(0)
		expect(prepared.indices).toBeInstanceOf(Uint32Array)
		expect(prepared.vertexCount).toBeGreaterThan(65535)
	})

	it('keeps Uint16 indices when splits fit within range', () => {
		const { positions } = twoFaces(60)
		const indices = new Uint16Array([0, 1, 2, 0, 1, 3])
		const prepared = prepareCreasedGeometry(positions, indices)
		expect(prepared.splitCount).toBeGreaterThan(0)
		expect(prepared.indices).toBeInstanceOf(Uint16Array)
	})
})
