import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { linearExtrude } from '../core/extrusions'
import { winding } from '../core/math'
import { glyphShapes, textContourBase, unionGlyphShapes } from '../core/text'
import type { AContour } from '../core/types/contour'

const fontBytes = readFileSync(
	fileURLToPath(new URL('../core/fixtures/LiberationSansNarrow-subset.ttf', import.meta.url))
)
const font = fontBytes.buffer.slice(
	fontBytes.byteOffset,
	fontBytes.byteOffset + fontBytes.byteLength
) as ArrayBuffer

function ringArea(polygon: Iterable<{ x: number; y: number }>): number {
	const points = [...polygon]
	let sum = 0
	for (let i = 0; i < points.length; i++) {
		const p = points[i]
		const q = points[(i + 1) % points.length]
		sum += p.x * q.y - q.x * p.y
	}
	return sum / 2
}

function contourBounds(contour: AContour) {
	let minX = Number.POSITIVE_INFINITY
	let maxX = Number.NEGATIVE_INFINITY
	let minY = Number.POSITIVE_INFINITY
	let maxY = Number.NEGATIVE_INFINITY
	for (const polygon of contour.flatPolygons) {
		for (const p of polygon) {
			minX = Math.min(minX, p.x)
			maxX = Math.max(maxX, p.x)
			minY = Math.min(minY, p.y)
			maxY = Math.max(maxY, p.y)
		}
	}
	return { minX, maxX, minY, maxY }
}

function shapeBounds(shape: AContour[number]) {
	const pts = [...shape.polygon]
	return {
		minX: Math.min(...pts.map((p) => p.x)),
		maxX: Math.max(...pts.map((p) => p.x)),
		minY: Math.min(...pts.map((p) => p.y)),
		maxY: Math.max(...pts.map((p) => p.y)),
	}
}

describe('textContour on the real Clipper2 backend', () => {
	it("produces one CCW outer shape for 'A' above the baseline within the em", async () => {
		const contour = await textContourBase('A', { font, size: 10 })
		expect(contour.length).toBeGreaterThanOrEqual(1)
		for (const shape of contour) expect(winding([...shape.polygon])).toBeGreaterThan(0)
		const bounds = contourBounds(contour)
		expect(bounds.minY).toBeGreaterThanOrEqual(-1e-6)
		expect(bounds.maxY - bounds.minY).toBeLessThanOrEqual(10)
		expect((await contour.triangulate()).length).toBeGreaterThan(0)
	})

	it("turns the counter of 'o' into a CW hole and triangulates the net area", async () => {
		const contour = await textContourBase('o', { font, size: 10 })
		expect(contour.length).toBe(1)
		expect(contour[0].holes).toHaveLength(1)
		expect(winding([...contour[0].polygon])).toBeGreaterThan(0)
		expect(winding([...contour[0].holes[0]])).toBeLessThan(0)
		const expectedArea = ringArea(contour[0].polygon) + ringArea(contour[0].holes[0])
		const surface = await contour.triangulate()
		const triangleArea = surface.reduce(
			(sum, [a, b, d]) => sum + Math.abs((b.x - a.x) * (d.y - a.y) - (d.x - a.x) * (b.y - a.y)) / 2,
			0
		)
		expect(triangleArea).toBeCloseTo(expectedArea, 3)
	})

	it("turns both counters of 'B' into holes", async () => {
		const contour = await textContourBase('B', { font, size: 10 })
		expect(contour.length).toBe(1)
		expect(contour[0].holes).toHaveLength(2)
		for (const hole of contour[0].holes) expect(winding([...hole])).toBeLessThan(0)
		expect((await contour.triangulate()).length).toBeGreaterThan(0)
	})

	it("lays out 'AB' left to right with one shape per glyph", async () => {
		const contour = await textContourBase('AB', { font, size: 10 })
		expect(contour.length).toBe(2)
		const shapes = [...contour].sort((a, b) => shapeBounds(a).minX - shapeBounds(b).minX)
		expect(shapeBounds(shapes[1]).minX).toBeGreaterThan(shapeBounds(shapes[0]).maxX)
	})

	// Synthetic ring fixtures exercising the same classification +
	// normalisation path textContour uses per glyph, with independently
	// known union areas (real glyphs such as 'AV' may not actually overlap).
	const pt = (x: number, y: number) => ({ x, y })
	const squareRing = (x0: number, y0: number, x1: number, y1: number) => [
		pt(x0, y0),
		pt(x1, y0),
		pt(x1, y1),
		pt(x0, y1),
	]

	function netArea(contour: AContour): number {
		let area = 0
		for (const polygon of contour.flatPolygons) area += ringArea(polygon)
		return area
	}

	function strictlyInside(
		p: { x: number; y: number },
		polygon: { x: number; y: number }[]
	): boolean {
		const pts = [...polygon]
		for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
			const a = pts[j]
			const b = pts[i]
			const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)
			if (
				cross === 0 &&
				p.x >= Math.min(a.x, b.x) &&
				p.x <= Math.max(a.x, b.x) &&
				p.y >= Math.min(a.y, b.y) &&
				p.y <= Math.max(a.y, b.y)
			)
				return false
		}
		let inside = false
		for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
			const a = pts[i]
			const b = pts[j]
			if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x)
				inside = !inside
		}
		return inside
	}

	function hasSelfIntersection(polygon: { x: number; y: number }[]): boolean {
		const pts = [...polygon]
		const cross = (
			a: { x: number; y: number },
			b: { x: number; y: number },
			c: { x: number; y: number }
		) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
		for (let i = 0; i < pts.length; i++) {
			for (let j = i + 2; j < pts.length; j++) {
				if (i === 0 && j === pts.length - 1) continue
				const a = pts[i]
				const b = pts[(i + 1) % pts.length]
				const c = pts[j]
				const d = pts[(j + 1) % pts.length]
				const d1 = cross(c, d, a)
				const d2 = cross(c, d, b)
				const d3 = cross(a, b, c)
				const d4 = cross(a, b, d)
				if (
					((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) &&
					((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))
				)
					return true
			}
		}
		return false
	}

	it('normalises two overlapping rings to their union area', async () => {
		const shapes = glyphShapes([squareRing(0, 0, 2, 2), squareRing(1, 0, 3, 2)])
		// Misclassification guard: overlapping rings are both outers before union.
		expect(shapes).toHaveLength(2)
		for (const shape of shapes) expect(shape.holes).toHaveLength(0)
		const contour = await unionGlyphShapes(shapes)
		// Union of [0,2]x[0,2] and [1,3]x[0,2] is [0,3]x[0,2], area 6.
		expect(netArea(contour)).toBeCloseTo(6, 3)
		for (const shape of contour) expect(hasSelfIntersection([...shape.polygon])).toBe(false)
		const surface = await contour.triangulate()
		const triangleArea = surface.reduce(
			(sum, [a, b, d]) => sum + Math.abs((b.x - a.x) * (d.y - a.y) - (d.x - a.x) * (b.y - a.y)) / 2,
			0
		)
		expect(triangleArea).toBeCloseTo(6, 3)
	})

	it('normalises a self-intersecting bowtie ring to its two lobes', async () => {
		const shapes = glyphShapes([[pt(0, 0), pt(2, 2), pt(2, 0), pt(0, 2)]])
		expect(shapes).toHaveLength(1)
		const contour = await unionGlyphShapes(shapes)
		// Two unit-area triangular lobes.
		expect(netArea(contour)).toBeCloseTo(2, 3)
		for (const shape of contour) expect(hasSelfIntersection([...shape.polygon])).toBe(false)
		const surface = await contour.triangulate()
		const triangleArea = surface.reduce(
			(sum, [a, b, d]) => sum + Math.abs((b.x - a.x) * (d.y - a.y) - (d.x - a.x) * (b.y - a.y)) / 2,
			0
		)
		expect(triangleArea).toBeCloseTo(2, 3)
	})

	it('keeps a strictly contained ring as a hole strictly inside its outer polygon', async () => {
		const shapes = glyphShapes([squareRing(0, 0, 4, 4), squareRing(1, 1, 2, 2)])
		expect(shapes).toHaveLength(1)
		expect(shapes[0].holes).toHaveLength(1)
		const contour = await unionGlyphShapes(shapes)
		expect(contour).toHaveLength(1)
		expect(contour[0].holes).toHaveLength(1)
		expect(netArea(contour)).toBeCloseTo(15, 3)
		const outer = [...contour[0].polygon]
		const hole = [...contour[0].holes[0]]
		for (const p of hole) expect(strictlyInside(p, outer)).toBe(true)
		for (let i = 0; i < hole.length; i++) {
			const a = hole[i]
			const b = hole[(i + 1) % hole.length]
			expect(strictlyInside(pt((a.x + b.x) / 2, (a.y + b.y) / 2), outer)).toBe(true)
		}
		expect(hasSelfIntersection(outer)).toBe(false)
		expect(hasSelfIntersection(hole)).toBe(false)
	})

	it('keeps a self-touching counter as a hole (outer 16 - triangle 2 = 14)', async () => {
		// Triangle apex (2,4) touches the middle of the outer square's top edge.
		const shapes = glyphShapes([squareRing(0, 0, 4, 4), [pt(1, 2), pt(3, 2), pt(2, 4)]])
		expect(shapes).toHaveLength(1)
		expect(shapes[0].holes).toHaveLength(1)
		const contour = await unionGlyphShapes(shapes)
		expect(contour).toHaveLength(1)
		expect(netArea(contour)).toBeCloseTo(14, 3)
		const surface = await contour.triangulate()
		const triangleArea = surface.reduce(
			(sum, [a, b, d]) => sum + Math.abs((b.x - a.x) * (d.y - a.y) - (d.x - a.x) * (b.y - a.y)) / 2,
			0
		)
		expect(triangleArea).toBeCloseTo(14, 3)
	})

	it('drops a zero-area collinear ring instead of returning it', async () => {
		const shapes = glyphShapes([[pt(0, 0), pt(1, 0), pt(2, 0)]])
		expect(shapes).toHaveLength(1)
		const contour = await unionGlyphShapes(shapes)
		expect(contour).toHaveLength(0)
	})

	it('fills a same-winding double-traced square instead of cancelling it', async () => {
		const once = squareRing(0, 0, 2, 2)
		const shapes = glyphShapes([[...once, ...once]])
		expect(shapes).toHaveLength(1)
		expect(ringArea(shapes[0].polygon)).toBeCloseTo(4, 9)
		expect(ringArea(shapes[0].polygon)).toBeGreaterThan(0)
		const contour = await unionGlyphShapes(shapes)
		// EvenOdd self-union of the unsplit ring would erase it (area 0);
		// splitting at repeated vertices + duplicate suppression fills the square.
		expect(netArea(contour)).toBeCloseTo(4, 3)
		expect((await contour.triangulate()).length).toBeGreaterThan(0)
	})

	it('keeps a counter inside a duplicated outer as one hole (outer 16 - hole 1 = 15)', async () => {
		const outer = squareRing(0, 0, 4, 4)
		const counter = squareRing(1, 1, 2, 2)
		const shapes = glyphShapes([[...outer, ...outer], counter])
		expect(shapes).toHaveLength(1)
		expect(shapes[0].holes).toHaveLength(1)
		expect(ringArea(shapes[0].polygon)).toBeCloseTo(16, 9)
		expect(ringArea(shapes[0].polygon)).toBeGreaterThan(0)
		expect(ringArea(shapes[0].holes[0])).toBeCloseTo(-1, 9)
		const contour = await unionGlyphShapes(shapes)
		expect(contour).toHaveLength(1)
		expect(contour[0].holes).toHaveLength(1)
		expect(netArea(contour)).toBeCloseTo(15, 3)
		const surface = await contour.triangulate()
		const triangleArea = surface.reduce(
			(sum, [a, b, d]) => sum + Math.abs((b.x - a.x) * (d.y - a.y) - (d.x - a.x) * (b.y - a.y)) / 2,
			0
		)
		expect(triangleArea).toBeCloseTo(15, 3)
	})

	it("builds two large glyphs at size 100000 without spread overflow ('oo')", async () => {
		const contour = await textContourBase('oo', { font, size: 100000 })
		expect(contour).toHaveLength(2)
		for (const shape of contour) expect(shape.holes).toHaveLength(1)
		const shapes = [...contour].sort((a, b) => shapeBounds(a).minX - shapeBounds(b).minX)
		// First glyph consumed the segment budget with finely flattened rings;
		// the second degrades to endpoint chords but keeps its topology.
		expect(shapes[0].polygon.length).toBeGreaterThan(1000)
		expect(shapes[1].polygon.length).toBeGreaterThanOrEqual(6)
		expect(shapeBounds(shapes[1]).minX).toBeGreaterThan(shapeBounds(shapes[0]).minX)
		expect(netArea(contour)).toBeGreaterThan(0)
	})

	it("extrudes 'A' to a closed printable solid", async () => {
		const contour = await textContourBase('A', { font, size: 10 })
		const mesh = await linearExtrude(contour, { height: 3 }).compute()
		const stats = mesh.analyze()
		expect(stats.isWatertight).toBe(true)
		expect(stats.printability).toBe('printable')
		expect(stats.volume).toBeGreaterThan(0)
	})
})
