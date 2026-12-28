import { describe, expect, it } from 'vitest'
import { cylinder } from './geometries'

// CI-only regression: the 96-segment coat-rack pad takes ~4s locally for the
// chamfer + 4-segment fillet pair. The smoke tier skips `*.ci.test.ts` files;
// the CI tier and plain `npm test` run it.
describe('coat-rack pad rims without manual triangle loops (CI-only)', () => {
	it('rounds both rims of a Ø50 pad by default selection', () => {
		const pad = cylinder({ radius: 25, height: 5, segments: 96 })
		const sourceVolume = pad.analyze().volume
		for (const out of [pad.chamfer(3), pad.fillet(3, { segments: 4 })]) {
			const stats = out.analyze()
			expect(stats.printability).toBe('printable')
			expect(stats.volume).toBeLessThan(sourceVolume)
			expect(stats.boundingBox.max[2]).toBeCloseTo(2.5, 6)
			expect(stats.boundingBox.min[2]).toBeCloseTo(-2.5, 6)
		}
	}, 30000)
})
