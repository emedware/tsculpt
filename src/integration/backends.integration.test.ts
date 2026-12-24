import { describe, expect, it, vi } from 'vitest'
import { box } from '../core/geometries'
import { RUNTIME_ALGORITHMS, TEST_ALGORITHMS } from '../core/ts/algorithmPolicy'
import { v3 } from '../core/types/builders'
import { bounds, runtimeAlgorithms } from './helpers'

describe('real backend identity (add-geometry-integration-tests)', () => {
	it('the static registry provides exactly the runtime order', () => {
		expect(Object.keys(runtimeAlgorithms).sort()).toEqual([...RUNTIME_ALGORITHMS].sort())
	})

	it('keeps the fake tester services out of the runtime order', () => {
		for (const fake of TEST_ALGORITHMS) expect(RUNTIME_ALGORITHMS).not.toContain(fake)
	})

	it('a public-API union is served by the ts-csg WASM backend through DI', async () => {
		// Exercise the actual selection path: box().union() → di().union3,
		// wired by the Vite DI plugin from RUNTIME_ALGORITHMS. If the plugin
		// registered JSCAD (or the fake tester) first for union3, this
		// returns a JscadMesh/FakeMesh instead of the WASM CsgResultMesh —
		// recomputing the winner from the policy list cannot detect that.
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
		try {
			const result = await box({ radius: 1 }).union(box({ radius: 1, center: v3(1, 0, 0) }))
			expect(result.constructor.name).toBe('CsgResultMesh')
			expect(warn.mock.calls.flat().join(' ')).not.toContain('falling back to JSCAD')
			// Analytic union extents: x∈[-1,2], y/z∈[-1,1].
			const b = bounds(result)
			expect(b.minX).toBeCloseTo(-1, 3)
			expect(b.maxX).toBeCloseTo(2, 3)
			expect(b.minY).toBeCloseTo(-1, 3)
			expect(b.maxY).toBeCloseTo(1, 3)
			expect(b.minZ).toBeCloseTo(-1, 3)
			expect(b.maxZ).toBeCloseTo(1, 3)
		} finally {
			warn.mockRestore()
		}
	})
})
