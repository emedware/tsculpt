import { describe, expect, it, vi } from 'vitest'

// Force the preferred CSG WASM backend to fail initialization; JSCAD is real.
vi.mock('../../public/ts-csg-wasm/ts_csg.js', () => ({
	default: async () => {
		throw new Error('wasm unavailable')
	},
	csg_reduce: () => {
		throw new Error('wasm unavailable')
	},
	csg_union: () => {
		throw new Error('wasm unavailable')
	},
	csg_intersect: () => {
		throw new Error('wasm unavailable')
	},
	csg_subtract: () => {
		throw new Error('wasm unavailable')
	},
	csg_hull: () => {
		throw new Error('wasm unavailable')
	},
	debug_csg_union: () => {
		throw new Error('wasm unavailable')
	},
	debug_csg_subtract: () => {
		throw new Error('wasm unavailable')
	},
}))

describe('ts-csg JSCAD fallback with the real JSCAD backend', () => {
	it('unions two boxes through real JSCAD when ts-csg WASM cannot initialize', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
		try {
			const [{ default: tsCsg }, { box }, { v3 }] = await Promise.all([
				import('./ts-csg'),
				import('../core/geometries'),
				import('../core/types'),
			])
			// Let module-load pre-initialization fail and latch the fallback.
			await new Promise((resolve) => setTimeout(resolve, 0))

			const a = box({ radius: 2 })
			const b = box({ radius: 2, center: v3(1, 0, 0) })
			const result = await tsCsg.union3!(a, b)

			// Actual backend execution: real JSCAD produced a non-empty mesh
			// spanning both boxes (union, not either input alone). Each x
			// extremum is unique to one input: -2 comes only from the first
			// box (centred at 0, radius 2) and 3 only from the second
			// (centred at 1, radius 2), so returning either box unchanged
			// (the second alone spans -1 to 3) fails one of these bounds.
			expect(result.faces.length).toBeGreaterThan(0)
			expect(result.vectors.length).toBeGreaterThan(0)
			const xs = result.vectors.map((v: { readonly x: number }) => v.x)
			expect(Math.min(...xs)).toBeCloseTo(-2)
			expect(Math.max(...xs)).toBeCloseTo(3)

			const fallbackWarnings = warn.mock.calls.filter(([msg]) =>
				String(msg).includes('falling back to JSCAD')
			)
			expect(fallbackWarnings).toHaveLength(1)
		} finally {
			warn.mockRestore()
		}
	})
})
