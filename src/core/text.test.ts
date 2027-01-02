import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as opentype from 'opentype.js'
import { describe, expect, it } from 'vitest'
import { FakeContour } from '../algorithms/op2.tester'
import { isComputed } from './computed/base'
import { MAX_CURVE_SEGMENTS } from './curves'
import { generation, setGenerationForTests } from './globals'
import { textContour } from './public'
import { glyphShapes, textContourBase } from './text'
import { Polygon } from './types/contour'

const fontBytes = readFileSync(
	fileURLToPath(new URL('./fixtures/LiberationSansNarrow-subset.ttf', import.meta.url))
)
const fontBuffer = fontBytes.buffer.slice(
	fontBytes.byteOffset,
	fontBytes.byteOffset + fontBytes.byteLength
) as ArrayBuffer
const parsedFont = opentype.parse(fontBuffer.slice(0))
const scaleFor = (size: number) => size / parsedFont.unitsPerEm

// Unit tests use the fake union2 backend, which records the contours handed
// to it (per glyph, then across glyphs); geometry assertions are made on the
// flattened rings of the leaf contours passed to it. The real Clipper2
// normalisation is covered by the integration suite.
function leafContours(result: unknown, seen = new Set<unknown>()): FakeContour[] {
	const contour = result as FakeContour
	if (seen.has(contour)) return []
	seen.add(contour)
	if (contour instanceof FakeContour && contour.inputs.length > 0)
		return contour.inputs.flatMap((input) => leafContours(input, seen))
	return [contour]
}

function ringsOf(result: unknown) {
	return leafContours(result).flatMap((contour) =>
		contour.flatPolygons.map((polygon) => [...polygon.array].map((p) => ({ x: p.x, y: p.y })))
	)
}

function boundsOf(ring: { x: number; y: number }[]) {
	return {
		minX: Math.min(...ring.map((p) => p.x)),
		maxX: Math.max(...ring.map((p) => p.x)),
		minY: Math.min(...ring.map((p) => p.y)),
		maxY: Math.max(...ring.map((p) => p.y)),
	}
}

function signedArea(ring: { x: number; y: number }[]) {
	let twice = 0
	for (let i = 0; i < ring.length; i++) {
		const a = ring[i]
		const b = ring[(i + 1) % ring.length]
		twice += a.x * b.y - b.x * a.y
	}
	return twice / 2
}

async function withGrain<T>(grain: number, fn: () => Promise<T>): Promise<T> {
	const original = generation.grain
	setGenerationForTests({ grain })
	try {
		return await fn()
	} finally {
		setGenerationForTests({ grain: original })
	}
}

type TessellationControls = Pick<
	typeof generation,
	'tolerance' | 'angleTolerance' | 'maxEdgeLength' | 'minEdgeLength'
>

async function withControls<T>(
	controls: Partial<TessellationControls>,
	fn: () => Promise<T>
): Promise<T> {
	const keys = ['tolerance', 'angleTolerance', 'maxEdgeLength', 'minEdgeLength'] as const
	const original: Partial<TessellationControls> = {}
	for (const key of keys) (original as Record<string, unknown>)[key] = generation[key]
	const overrides: Record<string, unknown> = {}
	for (const key of keys) if (controls[key] !== undefined) overrides[key] = controls[key]!
	setGenerationForTests(overrides)
	try {
		return await fn()
	} finally {
		setGenerationForTests(original)
	}
}

function totalVertices(rings: { x: number; y: number }[][]): number {
	return rings.reduce((sum, ring) => sum + ring.length, 0)
}

function maxRingChord(rings: { x: number; y: number }[][]): number {
	let max = 0
	for (const ring of rings) {
		for (let i = 0; i < ring.length; i++) {
			const a = ring[i]
			const b = ring[(i + 1) % ring.length]
			max = Math.max(max, Math.hypot(b.x - a.x, b.y - a.y))
		}
	}
	return max
}

function maxRingTurnAngle(rings: { x: number; y: number }[][]): number {
	let max = 0
	for (const ring of rings) {
		for (let i = 0; i < ring.length; i++) {
			const a = ring[i]
			const b = ring[(i + 1) % ring.length]
			const c = ring[(i + 2) % ring.length]
			const v1x = b.x - a.x
			const v1y = b.y - a.y
			const v2x = c.x - b.x
			const v2y = c.y - b.y
			const l1 = Math.hypot(v1x, v1y)
			const l2 = Math.hypot(v2x, v2y)
			if (!(l1 > 0) || !(l2 > 0)) continue
			const cos = Math.min(1, Math.max(-1, (v1x * v2x + v1y * v2y) / (l1 * l2)))
			max = Math.max(max, Math.acos(cos))
		}
	}
	return max
}

describe('textContour', () => {
	it('produces flattened mesh-native rings for a single letter', async () => {
		const rings = ringsOf(await textContourBase('A', { font: fontBuffer, size: 10 }))
		expect(rings.length).toBeGreaterThanOrEqual(1)
		for (const ring of rings) {
			expect(ring.length).toBeGreaterThanOrEqual(3)
			for (const point of ring) {
				expect(Number.isFinite(point.x)).toBe(true)
				expect(Number.isFinite(point.y)).toBe(true)
			}
		}
		const all = rings.flatMap(boundsOf)
		const minY = Math.min(...all.map((b) => b.minY))
		const maxY = Math.max(...all.map((b) => b.maxY))
		expect(minY).toBeGreaterThanOrEqual(-1e-9)
		expect(maxY - minY).toBeLessThanOrEqual(10)
		expect(maxY).toBeGreaterThan(0)
		// No analytic path object escapes: rings handed to the boolean backend
		// are plain polygons of Vector2 vertices.
		const resolved = await textContourBase('A', { font: fontBuffer, size: 10 })
		for (const leaf of leafContours(resolved))
			for (const polygon of leaf.flatPolygons) expect(polygon).toBeInstanceOf(Polygon)
	})

	it("gives 'o' an outer ring and an oppositely-wound counter inside it", async () => {
		const rings = ringsOf(await textContourBase('o', { font: fontBuffer, size: 10 }))
		expect(rings.length).toBe(2)
		const areas = rings.map(signedArea)
		expect(areas[0] * areas[1]).toBeLessThan(0)
		const outer = boundsOf(rings[Math.abs(areas[0]) > Math.abs(areas[1]) ? 0 : 1])
		const inner = boundsOf(rings[Math.abs(areas[0]) > Math.abs(areas[1]) ? 1 : 0])
		expect(inner.minX).toBeGreaterThan(outer.minX)
		expect(inner.maxX).toBeLessThan(outer.maxX)
		expect(inner.minY).toBeGreaterThan(outer.minY)
		expect(inner.maxY).toBeLessThan(outer.maxY)
	})

	it('reduces vertices when grain is reduced', async () => {
		const coarse = ringsOf(
			await withGrain(10, () => textContourBase('o', { font: fontBuffer, size: 10 }))
		)
		const fine = ringsOf(
			await withGrain(0.1, () => textContourBase('o', { font: fontBuffer, size: 10 }))
		)
		const count = (rings: { x: number; y: number }[][]) =>
			rings.reduce((sum, ring) => sum + ring.length, 0)
		expect(count(fine)).toBeGreaterThan(count(coarse))
	})

	it('refines glyph curves for an active tolerance control', async () => {
		const base = ringsOf(await textContourBase('o', { font: fontBuffer, size: 10 }))
		const refined = ringsOf(
			await withControls({ tolerance: 0.01 }, () =>
				textContourBase('o', { font: fontBuffer, size: 10 })
			)
		)
		expect(totalVertices(refined)).toBeGreaterThan(totalVertices(base))
	})

	it('caps every sampled chord at maxEdgeLength, including straight runs', async () => {
		const maxEdge = 0.5
		const rings = ringsOf(
			await withControls({ maxEdgeLength: maxEdge }, () =>
				textContourBase('B', { font: fontBuffer, size: 10 })
			)
		)
		expect(rings.length).toBeGreaterThanOrEqual(2)
		expect(maxRingChord(rings)).toBeLessThanOrEqual(maxEdge + 1e-6)
	})

	it('bounds consecutive chord turns by angleTolerance on curved outlines', async () => {
		const angleTolerance = Math.PI / 32
		const rings = ringsOf(
			await withControls({ angleTolerance }, () =>
				textContourBase('o', { font: fontBuffer, size: 10 })
			)
		)
		expect(rings.length).toBe(2)
		expect(maxRingTurnAngle(rings)).toBeLessThanOrEqual(angleTolerance + 1e-6)
	})

	it('caps curve segment counts with minEdgeLength while maxEdgeLength wins conflicts', async () => {
		const base = ringsOf(await textContourBase('o', { font: fontBuffer, size: 10 }))
		const capped = ringsOf(
			await withControls({ minEdgeLength: 2 }, () =>
				textContourBase('o', { font: fontBuffer, size: 10 })
			)
		)
		expect(totalVertices(capped)).toBeLessThan(totalVertices(base))
		expect(capped.every((ring) => ring.length >= 3)).toBe(true)

		const maxEdge = 0.5
		const conflict = ringsOf(
			await withControls({ maxEdgeLength: maxEdge, minEdgeLength: 100 }, () =>
				textContourBase('B', { font: fontBuffer, size: 10 })
			)
		)
		expect(maxRingChord(conflict)).toBeLessThanOrEqual(maxEdge + 1e-6)
	})

	it("advances the second glyph of 'AV' by advance plus kerning", async () => {
		const size = 10
		const scale = scaleFor(size)
		const advanceA = parsedFont.charToGlyph('A').advanceWidth * scale
		const kerning =
			parsedFont.getKerningValue(parsedFont.charToGlyph('A'), parsedFont.charToGlyph('V')) * scale
		// The fixture kerns 'AV' by -123 font units; assert that here so the
		// expectation below cannot pass vacuously on a zero kern.
		expect(kerning).toBeLessThan(0)
		const penV = advanceA + kerning

		const vRings = ringsOf(await textContourBase('V', { font: fontBuffer, size }))
		const bearingV = Math.min(...vRings.map((ring) => boundsOf(ring).minX))

		const rings = ringsOf(await textContourBase('AV', { font: fontBuffer, size }))
		const secondGlyph = rings.filter((ring) => boundsOf(ring).minX >= penV - 1e-9)
		expect(secondGlyph.length).toBeGreaterThanOrEqual(1)
		const secondMinX = Math.min(...secondGlyph.map((ring) => boundsOf(ring).minX))
		expect(secondMinX).toBeCloseTo(penV + bearingV, 6)
	})

	it("shifts 'AV' for center and right alignment by the total advance", async () => {
		const size = 10
		const scale = scaleFor(size)
		expect(
			parsedFont.getKerningValue(parsedFont.charToGlyph('A'), parsedFont.charToGlyph('V'))
		).toBeLessThan(0)
		const totalAdvance =
			(parsedFont.charToGlyph('A').advanceWidth +
				parsedFont.charToGlyph('V').advanceWidth +
				parsedFont.getKerningValue(parsedFont.charToGlyph('A'), parsedFont.charToGlyph('V'))) *
			scale
		const minXOf = async (align: 'left' | 'center' | 'right') => {
			const rings = ringsOf(await textContourBase('AV', { font: fontBuffer, size, align }))
			return Math.min(...rings.map((ring) => boundsOf(ring).minX))
		}
		const left = await minXOf('left')
		expect(await minXOf('center')).toBeCloseTo(left - totalAdvance / 2, 6)
		expect(await minXOf('right')).toBeCloseTo(left - totalAdvance, 6)
	})

	it('returns an empty contour for empty or whitespace-only text', async () => {
		expect([...(await textContourBase('', { font: fontBuffer }))]).toHaveLength(0)
		expect([...(await textContourBase('   ', { font: fontBuffer }))]).toHaveLength(0)
	})

	it('rejects missing or unparseable font data, naming the font input', async () => {
		await expect(textContourBase('A', {} as never)).rejects.toThrow(/font/)
		await expect(textContourBase('A', { font: new Uint8Array([1, 2, 3, 4]) })).rejects.toThrow(
			/font/
		)
		await expect(textContourBase('A', { font: new ArrayBuffer(0) })).rejects.toThrow(/font/)
	})

	it('rejects a character absent from the font, naming character and code point', async () => {
		await expect(textContourBase('☃', { font: fontBuffer })).rejects.toThrow(/☃/)
		await expect(textContourBase('☃', { font: fontBuffer })).rejects.toThrow(/U\+2603/)
	})

	it('rejects multi-line text', async () => {
		await expect(textContourBase('A\nB', { font: fontBuffer })).rejects.toThrow(/single-line/)
	})

	it('rejects invalid size and alignment, naming the option', async () => {
		for (const size of [0, -1, Number.NaN, Number.POSITIVE_INFINITY])
			await expect(textContourBase('A', { font: fontBuffer, size })).rejects.toThrow(/size/)
		await expect(
			textContourBase('A', { font: fontBuffer, align: 'middle' as never })
		).rejects.toThrow(/align/)
		// null / wrong-typed options are not defaults (only undefined is).
		await expect(textContourBase('A', { font: fontBuffer, size: null as never })).rejects.toThrow(
			/size/
		)
		await expect(textContourBase('A', { font: fontBuffer, align: null as never })).rejects.toThrow(
			/align/
		)
		await expect(textContourBase('A', { font: fontBuffer, size: '10' as never })).rejects.toThrow(
			/size/
		)
	})

	it('accepts a Uint8Array font view with a non-zero byteOffset', async () => {
		const padded = new Uint8Array(fontBytes.length + 7)
		padded.set(fontBytes, 3)
		const view = padded.subarray(3, 3 + fontBytes.length)
		expect(view.byteOffset).toBe(3)
		const fromView = ringsOf(await textContourBase('A', { font: view, size: 10 }))
		const fromBuffer = ringsOf(await textContourBase('A', { font: fontBuffer, size: 10 }))
		const bounds = (rings: { x: number; y: number }[][]) => ({
			minX: Math.min(...rings.flatMap((r) => r.map((p) => p.x))),
			maxX: Math.max(...rings.flatMap((r) => r.map((p) => p.x))),
			minY: Math.min(...rings.flatMap((r) => r.map((p) => p.y))),
			maxY: Math.max(...rings.flatMap((r) => r.map((p) => p.y))),
		})
		expect(bounds(fromView)).toEqual(bounds(fromBuffer))
	})

	it('caps total flattened curve segments at MAX_CURVE_SEGMENTS', async () => {
		// Enormous size with the default grain would otherwise need segment
		// counts proportional to size/grain (and quadratic recursion depth).
		const rings = await withGrain(0.5, () =>
			textContourBase('o', { font: fontBuffer, size: 100000 })
		).then((result) => ringsOf(result))
		const total = rings.reduce((sum, ring) => sum + ring.length, 0)
		// Curve emissions are capped exactly; straight M/L endpoints may add a
		// handful of vertices on top.
		expect(total).toBeLessThanOrEqual(MAX_CURVE_SEGMENTS + 64)
		expect(total).toBeGreaterThan(1000)
	})

	it('classifies synthetic rings: overlapping rings stay outers, strict counters become holes', () => {
		const pt = (x: number, y: number) => ({ x, y })
		const square = (x0: number, y0: number, x1: number, y1: number) => [
			pt(x0, y0),
			pt(x1, y0),
			pt(x1, y1),
			pt(x0, y1),
		]
		// Overlapping (crossing) squares: neither is a hole of the other.
		const overlapping = glyphShapes([square(0, 0, 2, 2), square(1, 0, 3, 2)])
		expect(overlapping).toHaveLength(2)
		for (const shape of overlapping) {
			expect(shape.holes).toHaveLength(0)
			expect(Math.abs(signedArea([...shape.polygon.array]))).toBeCloseTo(4, 9)
		}
		// Strictly contained counter becomes a hole.
		const withHole = glyphShapes([square(0, 0, 4, 4), square(1, 1, 2, 2)])
		expect(withHole).toHaveLength(1)
		expect(withHole[0].holes).toHaveLength(1)
		// Self-intersecting bowtie (zero signed area) is kept as an outer.
		const bowtie = glyphShapes([[pt(0, 0), pt(2, 2), pt(2, 0), pt(0, 2)]])
		expect(bowtie).toHaveLength(1)
		expect(bowtie[0].holes).toHaveLength(0)
		expect(bowtie[0].polygon.length).toBe(4)
	})

	it('classifies a self-touching counter as a hole', () => {
		const pt = (x: number, y: number) => ({ x, y })
		// Triangle apex (2,4) touches the top edge of the 4x4 outer square.
		const shapes = glyphShapes([
			[pt(0, 0), pt(4, 0), pt(4, 4), pt(0, 4)],
			[pt(1, 2), pt(3, 2), pt(2, 4)],
		])
		expect(shapes).toHaveLength(1)
		expect(shapes[0].holes).toHaveLength(1)
	})

	it('collapses a same-winding double-traced ring to one CCW outer', () => {
		const pt = (x: number, y: number) => ({ x, y })
		const once = [pt(0, 0), pt(2, 0), pt(2, 2), pt(0, 2)]
		const shapes = glyphShapes([[...once, ...once]])
		expect(shapes).toHaveLength(1)
		expect(shapes[0].holes).toHaveLength(0)
		expect(signedArea([...shapes[0].polygon.array])).toBeCloseTo(4, 9)
		expect(signedArea([...shapes[0].polygon.array])).toBeGreaterThan(0)
	})

	it('suppresses duplicate outers in either winding and keeps their counter as a CW hole', () => {
		const pt = (x: number, y: number) => ({ x, y })
		const outer = [pt(0, 0), pt(4, 0), pt(4, 4), pt(0, 4)]
		const counter = [pt(1, 1), pt(2, 1), pt(2, 2), pt(1, 2)]
		const shapes = glyphShapes([[...outer, ...outer], counter])
		expect(shapes).toHaveLength(1)
		expect(shapes[0].holes).toHaveLength(1)
		expect(signedArea([...shapes[0].polygon.array])).toBeCloseTo(16, 9)
		expect(signedArea([...shapes[0].polygon.array])).toBeGreaterThan(0)
		expect(signedArea([...shapes[0].holes[0].array])).toBeCloseTo(-1, 9)

		// Rotated/reversed coincident outer duplicates collapse before parity too.
		const rotated = [...outer.slice(1), outer[0]]
		const duplicated = glyphShapes([outer, [...rotated].reverse(), counter])
		expect(duplicated).toHaveLength(1)
		expect(duplicated[0].holes).toHaveLength(1)
		expect(signedArea([...duplicated[0].polygon.array])).toBeCloseTo(16, 9)
		expect(signedArea([...duplicated[0].polygon.array])).toBeGreaterThan(0)
		expect(signedArea([...duplicated[0].holes[0].array])).toBeCloseTo(-1, 9)
	})

	it('suppresses a duplicated counter inside an outer', () => {
		const pt = (x: number, y: number) => ({ x, y })
		const outer = [pt(0, 0), pt(4, 0), pt(4, 4), pt(0, 4)]
		const counter = [pt(1, 1), pt(2, 1), pt(2, 2), pt(1, 2)]
		const shapes = glyphShapes([outer, counter, [...counter].reverse()])
		expect(shapes).toHaveLength(1)
		expect(shapes[0].holes).toHaveLength(1)
		expect(signedArea([...shapes[0].holes[0].array])).toBeCloseTo(-1, 9)
	})

	it('keeps a zero-area collinear ring as a shape for the clipper to drop', () => {
		const pt = (x: number, y: number) => ({ x, y })
		const shapes = glyphShapes([[pt(0, 0), pt(1, 0), pt(2, 0)]])
		expect(shapes).toHaveLength(1)
		expect(shapes[0].holes).toHaveLength(0)
	})

	it('preserves topology of every glyph when the segment budget is exhausted', async () => {
		const rings = await withGrain(0.5, () =>
			textContourBase('oo', { font: fontBuffer, size: 100000 })
		).then((result) => ringsOf(result))
		// Both glyphs keep outer + counter rings; exhausted curves degrade to
		// endpoint chords (still >= 6 points) instead of vanishing.
		expect(rings).toHaveLength(4)
		for (const ring of rings) expect(ring.length).toBeGreaterThanOrEqual(6)
	})

	it('is exposed as a computed function through the public API', async () => {
		const contour = textContour('A', { font: fontBuffer, size: 10 })
		expect(isComputed(contour)).toBe(true)
		const resolved = await contour.compute()
		expect(ringsOf(resolved).length).toBeGreaterThanOrEqual(1)
	})
})
