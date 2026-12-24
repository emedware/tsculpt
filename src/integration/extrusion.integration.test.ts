import { describe, expect, it, vi } from 'vitest'
import { extrudeParallelWasm, extrudeWasm } from '../algorithms/ts-extrude'
import { square } from '../core/shapes'
import { v3 } from '../core/types/builders'
import { extrude } from '../core/types/extrusion'
import { bounds, signedVolume } from './helpers'

// A 1×1 square swept along +Z for 1 unit is a unit cube (volume 1,
// extents [-.5,.5]² × [0,1]) — exact analytic fixture for the WASM sweeper.

const frame = (t: number) => ({ o: v3(0, 0, t), x: v3(1, 0, 0), y: v3(0, 1, 0) })

describe('real ts-extrude WASM extrusion (no silent JS fallback)', () => {
	it('extrudeWasm produces the unit cube through the WASM backend', async () => {
		const mesh = await extrudeWasm(frame, square({ size: 1 }), 2, true)
		// Backend identity: the WASM service's ExtrusionMesh, not a JS fallback.
		expect(mesh.constructor.name).toBe('ExtrusionMesh')
		expect(mesh.vectors).toHaveLength(8)
		expect(mesh.faces).toHaveLength(12)
		expect(signedVolume(mesh)).toBeCloseTo(1, 3)
		const b = bounds(mesh)
		expect(b.minX).toBeCloseTo(-0.5, 3)
		expect(b.maxX).toBeCloseTo(0.5, 3)
		expect(b.minY).toBeCloseTo(-0.5, 3)
		expect(b.maxY).toBeCloseTo(0.5, 3)
		expect(b.minZ).toBeCloseTo(0, 3)
		expect(b.maxZ).toBeCloseTo(1, 3)
	})

	it('extrudeWasm respects caps=false (side walls only)', async () => {
		const mesh = await extrudeWasm(frame, square({ size: 1 }), 2, false)
		expect(mesh.constructor.name).toBe('ExtrusionMesh')
		// 8 side triangles, no cap triangles.
		expect(mesh.faces).toHaveLength(8)
	})

	it('extrudeParallelWasm agrees on the unit cube extents', async () => {
		// 9 samples / 3 workers → 3 segments of 3 samples each, so every
		// segment has interior sample pairs (segment splitting needs >1
		// pair per segment; a 2-sample sweep yields no faces — see README).
		const mesh = await extrudeParallelWasm(frame, square({ size: 1 }), 9, true, 3)
		expect(mesh.constructor.name).toBe('ExtrusionMesh')
		expect(mesh.faces.length).toBeGreaterThan(0)
		const b = bounds(mesh)
		expect(b.minX).toBeCloseTo(-0.5, 3)
		expect(b.maxX).toBeCloseTo(0.5, 3)
		expect(b.minY).toBeCloseTo(-0.5, 3)
		expect(b.maxY).toBeCloseTo(0.5, 3)
		expect(b.minZ).toBeCloseTo(0, 3)
		expect(b.maxZ).toBeCloseTo(1, 3)
	})

	it('core extrude() uses WASM without falling back to JS', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
		try {
			const mesh = await extrude({
				path: frame,
				contour: square({ size: 1 }),
				sampling: { type: 'count', samples: 2 },
				caps: true,
			})
			expect(warn.mock.calls.flat().join(' ')).not.toContain('falling back to JS')
			expect(mesh.vectors).toHaveLength(8)
			expect(mesh.faces).toHaveLength(12)
			expect(signedVolume(mesh)).toBeCloseTo(1, 3)
			const b = bounds(mesh)
			expect(b.minZ).toBeCloseTo(0, 3)
			expect(b.maxZ).toBeCloseTo(1, 3)
		} finally {
			warn.mockRestore()
		}
	})
})
