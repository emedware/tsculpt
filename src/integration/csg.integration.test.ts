import { describe, expect, it, vi } from 'vitest'
import jscad from '../algorithms/jscad'
import tsCsg from '../algorithms/ts-csg'
import { box, cylinder } from '../core/geometries'
import type { AMesh } from '../core/types'
import { v3 } from '../core/types/builders'
import { bounds, signedVolume } from './helpers'

// Analytic fixtures: two unit boxes (half-extent 1) offset by 1 along X.
// A=[-1,1]³, B=[0,2]×[-1,1]². Union x∈[-1,2] (vol 12), intersect x∈[0,1]
// (vol 4), A−B x∈[-1,0] (vol 4). Extents are exact regardless of backend
// triangulation, so they are asserted strictly.
//
// The coplanar-boolean defects formerly tracked by `fix-csg-intersection`
// are fixed in the native backend: union/intersect/subtract on these
// fixtures now return the analytic volumes (12/4/4), asserted strictly
// below. The hull defect tracked by `fix-convex-hull` is fixed as well:
// the complete incremental hull asserts the analytic volume 12, closed
// topology, and containment below.
const a = () => box({ radius: 1 })
const b = () => box({ radius: 1, center: v3(1, 0, 0) })

/** Closed topology: every directed edge occurs exactly once, with its
 * opposite directed edge also present exactly once. */
function expectClosedHull(mesh: AMesh) {
	const directed = new Map<string, number>()
	for (const f of mesh.faces) {
		for (let i = 0; i < 3; i++) {
			const key = `${f[i]}>${f[(i + 1) % 3]}`
			directed.set(key, (directed.get(key) ?? 0) + 1)
		}
	}
	expect(directed.size).toBeGreaterThan(0)
	for (const [key, count] of directed) {
		const [a, b] = key.split('>').map(Number)
		expect(count, `directed edge ${key}`).toBe(1)
		expect(directed.get(`${b}>${a}`), `opposite of ${key}`).toBe(1)
	}
}

/** Every source vertex lies inside or on every hull face plane. */
function expectHullContains(hull: AMesh, sources: AMesh[]) {
	const hb = bounds(hull)
	const tol = 1e-4 * Math.max(hb.maxX - hb.minX, hb.maxY - hb.minY, hb.maxZ - hb.minZ)
	for (const f of hull.faces) {
		const [a, b, c] = [f[0], f[1], f[2]].map((i) => hull.vectors[i])
		const ab = [b.x - a.x, b.y - a.y, b.z - a.z]
		const ac = [c.x - a.x, c.y - a.y, c.z - a.z]
		const n = [
			ab[1] * ac[2] - ab[2] * ac[1],
			ab[2] * ac[0] - ab[0] * ac[2],
			ab[0] * ac[1] - ab[1] * ac[0],
		]
		const len = Math.hypot(...n)
		expect(len).toBeGreaterThan(0)
		const u = n.map((v) => v / len)
		for (const src of sources) {
			for (const p of src.vectors) {
				const d = u[0] * (p.x - a.x) + u[1] * (p.y - a.y) + u[2] * (p.z - a.z)
				expect(d, `source vertex outside hull face ${f}`).toBeLessThanOrEqual(tol)
			}
		}
	}
}

function expectBoxExtents(mesh: AMesh, x: [number, number]) {
	const bnd = bounds(mesh)
	expect(bnd.minX).toBeCloseTo(x[0], 3)
	expect(bnd.maxX).toBeCloseTo(x[1], 3)
	expect(bnd.minY).toBeCloseTo(-1, 3)
	expect(bnd.maxY).toBeCloseTo(1, 3)
	expect(bnd.minZ).toBeCloseTo(-1, 3)
	expect(bnd.maxZ).toBeCloseTo(1, 3)
	expect(mesh.faces.length).toBeGreaterThan(0)
	expect(mesh.vectors.length).toBeGreaterThan(0)
}

describe('real ts-csg WASM booleans (fake op3.tester must not serve)', () => {
	it('union3 produces the analytic union extents via the WASM backend', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
		try {
			const result = await tsCsg.union3!(a(), b())
			// Backend identity: real WASM result, not the fake tester mesh and
			// not a silent JSCAD fallback.
			expect(result.constructor.name).toBe('CsgResultMesh')
			expect(warn.mock.calls.flat().join(' ')).not.toContain('falling back to JSCAD')
			expectBoxExtents(result, [-1, 2])
			// Analytic volume 12 (regression-fixed; see header).
			expect(Math.abs(signedVolume(result))).toBeCloseTo(12, 3)
		} finally {
			warn.mockRestore()
		}
	})

	it('intersect3 produces the analytic intersection extents', async () => {
		const result = await tsCsg.intersect3!(a(), b())
		expect(result.constructor.name).toBe('CsgResultMesh')
		expectBoxExtents(result, [0, 1])
		// Analytic volume 4 (coplanar faces formerly lost — regression got 1.33).
		expect(Math.abs(signedVolume(result))).toBeCloseTo(4, 3)
	})

	it('subtract3 produces the analytic half-slab via the WASM backend', async () => {
		const result = await tsCsg.subtract3!(a(), b())
		expect(result.constructor.name).toBe('CsgResultMesh')
		// Analytic difference is the x∈[-1,0] slab, volume 4. Formerly the
		// backend spanned [-1,1] with vol ≈6.67 (removed block retained);
		// the native regression is bsp.rs
		// `subtract_x_offset_cube_leaves_half_slab`.
		expectBoxExtents(result, [-1, 0])
		expect(Math.abs(signedVolume(result))).toBeCloseTo(4, 3)
	})

	it('hull3 of a single cube is the cube itself (WASM)', async () => {
		const src = a()
		const result = await tsCsg.hull3!(src)
		expect(result.constructor.name).toBe('CsgResultMesh')
		expectBoxExtents(result, [-1, 1])
		// Analytic cube volume 8, outward winding (positive signed volume).
		expect(signedVolume(result)).toBeCloseTo(8, 2)
		expectClosedHull(result)
		expectHullContains(result, [src])
	})

	it('hull3 spans both boxes with the analytic convex volume', async () => {
		const srcA = a()
		const srcB = b()
		const result = await tsCsg.hull3!(srcA, srcB)
		expect(result.constructor.name).toBe('CsgResultMesh')
		expectBoxExtents(result, [-1, 2])
		// The convex hull of A∪B is the box [-1,2]×[-1,1]², volume 12.
		expect(signedVolume(result)).toBeCloseTo(12, 2)
		expectClosedHull(result)
		expectHullContains(result, [srcA, srcB])
	})

	it('hull3 of transformed cylinders encloses sources and matches JSCAD bounds/volume', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
		const log = vi.spyOn(console, 'log').mockImplementation(() => {})
		try {
			const cylA = cylinder({ radius: 2, height: 6, segments: 24 }).translate(v3(-4, 0, 0))
			const cylB = cylinder({ radius: 1.5, height: 5, segments: 24 })
				.rotateZ(Math.PI / 3)
				.translate(v3(4, 1, 0.5))
			const inputVertices = cylA.vectors.length + cylB.vectors.length

			const started = performance.now()
			const result = await tsCsg.hull3!(cylA, cylB)
			const elapsedMs = performance.now() - started
			// Record representative size/runtime to catch pathological behavior
			// (task 3.2); the assertion guards against runaway blowups only.
			console.info(
				`[fix-convex-hull] cylinder hull: ${inputVertices} source vertices, ${result.faces.length} faces, ${elapsedMs.toFixed(1)}ms`
			)
			expect(elapsedMs).toBeLessThan(5000)
			expect(result.constructor.name).toBe('CsgResultMesh')
			expect(warn.mock.calls.flat().join(' ')).not.toContain('falling back to JSCAD')
			expect(signedVolume(result)).toBeGreaterThan(0)
			expectClosedHull(result)
			expectHullContains(result, [cylA, cylB])

			// JSCAD comparison (bounds + volume only; triangulation may differ).
			const jscadResult = await jscad.hull3!(cylA, cylB)
			const wb = bounds(result)
			const jb = bounds(jscadResult)
			for (const key of ['minX', 'maxX', 'minY', 'maxY', 'minZ', 'maxZ'] as const) {
				expect(wb[key], `bounds ${key} vs JSCAD`).toBeCloseTo(jb[key], 2)
			}
			expect(signedVolume(result)).toBeCloseTo(Math.abs(signedVolume(jscadResult)), 1)
		} finally {
			warn.mockRestore()
			log.mockRestore()
		}
	})

	it('hull3 leaves the envelope unchanged when a mesh is contained', async () => {
		const outer = a()
		const inner = box({ radius: 0.25, center: v3(0.25, -0.25, 0.25) })
		const plain = await tsCsg.hull3!(outer)
		const withInner = await tsCsg.hull3!(outer, inner)
		expect(withInner.constructor.name).toBe('CsgResultMesh')
		expectBoxExtents(withInner, [-1, 1])
		expect(Math.abs(signedVolume(withInner))).toBeCloseTo(Math.abs(signedVolume(plain)), 3)
		const ob = bounds(withInner)
		const pb = bounds(plain)
		for (const key of ['minX', 'maxX', 'minY', 'maxY', 'minZ', 'maxZ'] as const) {
			expect(ob[key], `contained hull bounds ${key}`).toBeCloseTo(pb[key], 3)
		}
	})
})
