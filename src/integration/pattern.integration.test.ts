import { describe, expect, it } from 'vitest'
import { box } from '../core/geometries'
import { square } from '../core/shapes'
import { v2, v3 } from '../core/types/builders'
describe('geometry patterns (real backends)', () => {
	it('mesh linear union real', async () => {
		const r: any = await box({}).linearArray(3, v3(5, 0, 0))
		expect(r.analyze().volume).toBeCloseTo(24, 2)
		expect(r.bbox().max[0]).toBeCloseTo(11, 2)
	})
	it('mesh circular union real', async () => {
		const b = box({ center: v3(3, 0, 0), radius: v3(0.5, 0.5, 0.5) })
		const r: any = await b.circularArray(4)
		expect(r.analyze().volume).toBeCloseTo(4, 2)
	})
	it('contour linear union real', async () => {
		const r: any = await square({ size: 1 }).linearArray(2, v2(2, 0))
		const tris = await r.triangulate()
		const area = tris.reduce(
			(s: any, [a, b, d]: any) =>
				s + Math.abs((b.x - a.x) * (d.y - a.y) - (d.x - a.x) * (b.y - a.y)) / 2,
			0
		)
		expect(area).toBeCloseTo(2, 2)
	})
	it('contour circular union real', async () => {
		const r: any = await square({ size: 1, center: v2(3, 0) }).circularArray(3, {
			angle: Math.PI / 2,
		})
		const tris = await r.triangulate()
		const area = tris.reduce(
			(s: any, [a, b, d]: any) =>
				s + Math.abs((b.x - a.x) * (d.y - a.y) - (d.x - a.x) * (b.y - a.y)) / 2,
			0
		)
		expect(area).toBeCloseTo(3, 2)
	})

	it('mesh grid union real', async () => {
		const r: any = await box({}).gridArray(v3(2, 2, 1), v3(5, 5, 0))
		expect(r.analyze().volume).toBeCloseTo(32, 2)
	})
	it('mesh union merges touching copies', async () => {
		const r: any = await box({}).linearArray(2, v3(2, 0, 0))
		// touching at a face: single solid spanning x=-1..3, volume 16
		expect(r.bbox().max[0]).toBeCloseTo(3, 2)
		expect(r.analyze().volume).toBeCloseTo(16, 2)
	})
	it('contour grid union real', async () => {
		const r: any = await square({ size: 1 }).gridArray(v2(2, 2), v2(3, 3))
		const tris = await r.triangulate()
		const area = tris.reduce(
			(s: any, [a, b, d]: any) =>
				s + Math.abs((b.x - a.x) * (d.y - a.y) - (d.x - a.x) * (b.y - a.y)) / 2,
			0
		)
		expect(area).toBeCloseTo(4, 2)
	})
})
