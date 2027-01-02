import { afterEach, describe, expect, it } from 'vitest'
import { isComputed } from './computed/base'
import {
	bezier as bezierBase,
	bspline as bsplineBase,
	catmullRom as catmullRomBase,
} from './curves'
import { contour as contourExpr } from './expression/linear'
import { generation, setGenerationForTests } from './globals'
import { bezier, bspline, catmullRom, circle } from './public'
import { v2 } from './types/builders'
import type { Vector2 } from './types/bunches'
import { AContour } from './types/contour'

function polygonOf(c: any): Vector2[] {
	return c[0].polygon.array as Vector2[]
}
function closeToPt(v: Vector2, x: number, y: number) {
	expect(v.x).toBeCloseTo(x, 10)
	expect(v.y).toBeCloseTo(y, 10)
}

const cubic = [v2(0, 0), v2(0, 1), v2(1, 1), v2(1, 0)]

describe('bezier', () => {
	it('interpolates endpoints', () => {
		const p = polygonOf(bezierBase(cubic, { segments: 8 }))
		expect(p.length).toBe(9)
		closeToPt(p[0], 0, 0)
		closeToPt(p[p.length - 1], 1, 0)
	})
	it('fixed segments gives segments+1 vertices', () => {
		expect(polygonOf(bezierBase(cubic, { segments: 8 })).length).toBe(9)
		expect(polygonOf(bezierBase(cubic, { segments: 2 })).length).toBe(3)
	})
	it('throws on wrong point count', () => {
		expect(() => bezierBase(cubic.slice(0, 3))).toThrow(/exactly 4/)
		expect(() => bezierBase([...cubic, v2(2, 0)])).toThrow(/exactly 4/)
	})
	it('throws on invalid segments / non-finite', () => {
		expect(() => bezierBase(cubic, { segments: 0 })).toThrow(/positive integer/)
		expect(() => bezierBase(cubic, { segments: 1.5 })).toThrow(/positive integer/)
		expect(() => bezierBase([v2(Number.NaN, 0), ...cubic.slice(1)])).toThrow(/finite/)
	})
	describe('grain density', () => {
		const orig = generation.grain
		afterEach(() => {
			setGenerationForTests({ grain: orig })
		})
		it('smaller grain yields more vertices', () => {
			setGenerationForTests({ grain: 1 })
			const coarse = polygonOf(bezierBase(cubic)).length
			setGenerationForTests({ grain: 0.05 })
			const fine = polygonOf(bezierBase(cubic)).length
			expect(fine).toBeGreaterThan(coarse)
		})
	})
})

describe('catmullRom', () => {
	const pts = [v2(0, 0), v2(1, 1), v2(2, 1), v2(3, 0)]
	it('interpolates every supplied point, endpoints first/last', () => {
		const p = polygonOf(catmullRomBase(pts))
		closeToPt(p[0], 0, 0)
		closeToPt(p[p.length - 1], 3, 0)
		for (const q of pts) {
			expect(p.some((v) => Math.abs(v.x - q.x) < 1e-9 && Math.abs(v.y - q.y) < 1e-9)).toBe(true)
		}
	})
	it('segments:12 gives 12 total segments (13 vertices open)', () => {
		expect(polygonOf(catmullRomBase(pts, { segments: 12 })).length).toBe(13)
	})
	it('closed loop has no duplicated start/end vertex and wraps all points', () => {
		const p = polygonOf(catmullRomBase(pts, { closed: true, segments: 12 }))
		expect(p.length).toBe(12)
		const first = p[0]
		const last = p[p.length - 1]
		expect(first.x === last.x && first.y === last.y).toBe(false)
		for (const q of pts) {
			expect(p.some((v) => Math.abs(v.x - q.x) < 1e-9 && Math.abs(v.y - q.y) < 1e-9)).toBe(true)
		}
	})
	it('requires at least one segment per span for explicit counts', () => {
		// 4 control points: 3 open spans, 4 closed spans.
		expect(() => catmullRomBase(pts, { segments: 2 })).toThrow(/at least 3/)
		expect(() => catmullRomBase(pts, { closed: true, segments: 3 })).toThrow(/at least 4/)
		// The minimum itself is honored exactly: segments = vertices - 1 open.
		expect(polygonOf(catmullRomBase(pts, { segments: 3 })).length).toBe(4)
		expect(polygonOf(catmullRomBase(pts, { closed: true, segments: 4 })).length).toBe(4)
	})

	it('throws on too few / duplicate / non-finite / bad segments', () => {
		expect(() => catmullRomBase([v2(0, 0)])).toThrow(/at least 2/)
		expect(() => catmullRomBase(pts.slice(0, 2), { closed: true })).toThrow(/at least 3/)
		expect(() => catmullRomBase([v2(0, 0), v2(0, 0), v2(1, 1)])).toThrow(/distinct/)
		expect(() => catmullRomBase([v2(Number.POSITIVE_INFINITY, 0), v2(1, 1)])).toThrow(/finite/)
		expect(() => catmullRomBase(pts, { segments: -1 })).toThrow(/positive integer/)
	})
})

describe('bspline', () => {
	const pts = [v2(0, 0), v2(1, 2), v2(2, 0), v2(3, 2), v2(4, 0)]
	it('open clamped spline interpolates first/last control points', () => {
		const p = polygonOf(bsplineBase(pts))
		closeToPt(p[0], 0, 0)
		closeToPt(p[p.length - 1], 4, 0)
	})
	it('segments:12 gives 13 vertices open / 12 closed', () => {
		expect(polygonOf(bsplineBase(pts, { segments: 12 })).length).toBe(13)
		const closed = polygonOf(bsplineBase(pts, { closed: true, segments: 12 }))
		expect(closed.length).toBe(12)
		expect(
			closed[0].x === closed[closed.length - 1].x && closed[0].y === closed[closed.length - 1].y
		).toBe(false)
	})
	it('collinear control points stay collinear', () => {
		const line = [v2(0, 0), v2(1, 1), v2(2, 2), v2(3, 3), v2(4, 4)]
		for (const v of polygonOf(bsplineBase(line, { segments: 20 }))) {
			expect(v.y).toBeCloseTo(v.x, 9)
		}
	})
	it('honours explicit segment counts below the span count', () => {
		// 5 control points give 2 open spans, yet `segments` must be exact:
		// an open curve with `segments: 1` is a single segment (2 vertices).
		const one = polygonOf(bsplineBase(pts, { segments: 1 }))
		expect(one.length).toBe(2)
		closeToPt(one[0], 0, 0)
		closeToPt(one[1], 4, 0)
		expect(polygonOf(bsplineBase(pts, { segments: 2 })).length).toBe(3)
		expect(polygonOf(bsplineBase(pts, { segments: 3 })).length).toBe(4)
		// Closed curves have `segments` vertices (one per segment).
		expect(polygonOf(bsplineBase(pts, { closed: true, segments: 2 })).length).toBe(2)
	})

	it('throws on too few points / bad segments / non-finite', () => {
		expect(() => bsplineBase(pts.slice(0, 3))).toThrow(/at least 4/)
		expect(() => bsplineBase(pts.slice(0, 2), { closed: true })).toThrow(/at least 3/)
		expect(() => bsplineBase(pts, { segments: 0 })).toThrow(/positive integer/)
		expect(() => bsplineBase([v2(0, Number.NaN), ...pts.slice(1)])).toThrow(/finite/)
	})
})

describe('public computed surface', () => {
	it('bezier/catmullRom/bspline are computed and resolve to Contour vertices', async () => {
		for (const c of [
			bezier(cubic, { segments: 4 }),
			catmullRom([v2(0, 0), v2(1, 1), v2(2, 0)], { segments: 6 }),
			bspline([v2(0, 0), v2(1, 2), v2(2, 0), v2(3, 0)], { segments: 6 }),
		]) {
			expect(isComputed(c as any)).toBe(true)
			const resolved: any = await (c as any).compute()
			expect(resolved).toBeInstanceOf(AContour)
			expect(resolved[0].polygon.length).toBeGreaterThan(1)
		}
	})
	it('combines a curve with circle in a contour expression', async () => {
		const curve = bezier(cubic, { segments: 8 })
		const resolved = await contourExpr`${curve} | ${circle({ radius: 0.5 })}`.compute()
		expect(resolved).toBeInstanceOf(AContour)
	})
})
