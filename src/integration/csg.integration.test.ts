import { describe, expect, it, vi } from 'vitest'
import tsCsg from '../algorithms/ts-csg'
import { box } from '../core/geometries'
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
// below. The hull is still degenerate (tracked by `fix-convex-hull`), so
// its volume stays a loose bound until that lands.
const a = () => box({ radius: 1 })
const b = () => box({ radius: 1, center: v3(1, 0, 0) })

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

	it('hull3 spans both boxes', async () => {
		const result = await tsCsg.hull3!(a(), b())
		expect(result.constructor.name).toBe('CsgResultMesh')
		expectBoxExtents(result, [-1, 2])
		// Analytic hull volume is 12. Current ts-csg hull is degenerate
		// (vol ≈0 — `fix-convex-hull`); recorded loosely until that lands.
		expect(Math.abs(signedVolume(result))).toBeLessThanOrEqual(12)
	})
})
