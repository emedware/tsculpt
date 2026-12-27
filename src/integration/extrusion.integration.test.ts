import { describe, expect, it, vi } from 'vitest'
import { extrudeParallelWasm, extrudeWasm } from '../algorithms/ts-extrude'
import { square } from '../core/shapes'
import { v2, v3 } from '../core/types/builders'
import { Contour, Polygon, Shape } from '../core/types/contour'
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

	it('preserves an inner ring through wall extrusion and cap triangulation', async () => {
		// 2×2 square with a 1×1 hole swept 1 unit: volume 3, genus 1 (Euler 0).
		const outer = new Polygon(v2(-1, -1), v2(1, -1), v2(1, 1), v2(-1, 1))
		const hole = new Polygon(v2(-0.5, -0.5), v2(-0.5, 0.5), v2(0.5, 0.5), v2(0.5, -0.5))
		const contour = new Contour(new Shape(outer, [hole]))
		const mesh = await extrudeWasm(frame, contour, 2, true)
		expect(mesh.constructor.name).toBe('ExtrusionMesh')
		// 2 rings × 4 points × 2 cap samples, and 16 wall + 8 + 8 cap triangles.
		expect(mesh.vectors).toHaveLength(16)
		expect(mesh.faces).toHaveLength(32)
		expect(signedVolume(mesh)).toBeCloseTo(3, 3)
		expect(mesh.vectors.length - mesh.faces.length / 2).toBe(0)

		// Adjacent segments must share both outer and inner seam indices.
		const segmented = await extrudeParallelWasm(frame, contour, 5, true, 3)
		expect(segmented.vectors).toHaveLength(5 * 8)
		expect(segmented.analyze().boundaryEdges).toBe(0)
		expect(signedVolume(segmented)).toBeCloseTo(3, 3)
	})

	it('extrudeParallelWasm agrees on the unit cube extents', async () => {
		const mesh = await extrudeParallelWasm(frame, square({ size: 1 }), 9, true, 3)
		expect(mesh.constructor.name).toBe('ExtrusionMesh')
		expect(mesh.vectors).toHaveLength(9 * 4)
		expect(mesh.faces).toHaveLength(8 * 8 + 4)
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
