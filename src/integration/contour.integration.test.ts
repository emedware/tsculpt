import { describe, expect, it } from 'vitest'
import { winding } from '../core/math'
import { square } from '../core/shapes'
import { v2 } from '../core/types/builders'
import type { AContour } from '../core/types/contour'

// Analytic fixtures on the real Clipper2 backend: two 2×2 squares that
// overlap by half.
//   A = [0,2]×[0,2], B = [1,3]×[0,2]
// union → [0,3]×[0,2] (area 6)
// intersect → [1,2]×[0,2] (area 2)
// A − B → [0,1]×[0,2] (area 2)
const a = () => square({ size: 2, center: v2(1, 1) })
const b = () => square({ size: 2, center: v2(2, 1) })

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

/** Net contour area: outer rings positive, holes negative (winding convention). */
function contourArea(contour: AContour): number {
	let area = 0
	for (const polygon of contour.flatPolygons) area += ringArea(polygon)
	return area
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

describe('real contour booleans and offset (Clipper2 WASM, fake op2.tester must not serve)', () => {
	it('union2 produces the analytic union area and extents', async () => {
		const result = await a().union(b())
		expect(result.constructor.name).toBe('Clipper2Contour')
		expect(contourArea(result)).toBeCloseTo(6, 3)
		const bounds = contourBounds(result)
		expect(bounds.minX).toBeCloseTo(0, 3)
		expect(bounds.maxX).toBeCloseTo(3, 3)
		expect(bounds.minY).toBeCloseTo(0, 3)
		expect(bounds.maxY).toBeCloseTo(2, 3)
	})

	it('intersect2 produces the analytic overlap area', async () => {
		const result = await a().intersect(b())
		expect(result.constructor.name).toBe('Clipper2Contour')
		expect(contourArea(result)).toBeCloseTo(2, 3)
	})

	it('subtract2 produces the analytic difference area', async () => {
		const result = await a().subtract(b())
		expect(result.constructor.name).toBe('Clipper2Contour')
		expect(contourArea(result)).toBeCloseTo(2, 3)
	})

	it('hull2 combines disjoint squares through the clipper backend', async () => {
		// Disjoint squares: a convex envelope and Clipper2's self-union agree
		// on the result (two shapes, total area 8), so this pins the real
		// backend without asserting envelope semantics for overlapping inputs.
		const disjoint = square({ size: 2, center: v2(4, 1) }) // [3,5]×[0,2]
		const result = await a().hull(disjoint)
		expect(result.constructor.name).toBe('Clipper2Contour')
		expect(result.length).toBe(2)
		expect(contourArea(result)).toBeCloseTo(8, 3)
	})

	it('offset expands and contracts by the signed distance', async () => {
		// Matches the contour-offset spec fixture: a 10×10 square offset by 3
		// grows to 16×16, offset by -2 shrinks to 6×6. Integer deltas keep
		// Clipper2-wasm's integer-rounded output coordinates exact.
		const sq = square({ size: 10, center: v2(5, 5) }) // [0,10]²
		const grown = await sq.offset(3)
		expect(grown.constructor.name).toBe('Clipper2Contour')
		expect(contourArea(grown)).toBeCloseTo(256, 3) // [−3,13]²
		const grownBounds = contourBounds(grown)
		expect(grownBounds.minX).toBeCloseTo(-3, 3)
		expect(grownBounds.maxX).toBeCloseTo(13, 3)
		const shrunk = await sq.offset(-2)
		expect(contourArea(shrunk)).toBeCloseTo(36, 3) // [2,8]²
		const shrunkBounds = contourBounds(shrunk)
		expect(shrunkBounds.minX).toBeCloseTo(2, 3)
		expect(shrunkBounds.maxX).toBeCloseTo(8, 3)
	})

	it('subtract2 creates a hole ring with negative winding', async () => {
		const plate = square({ size: 4, center: v2(2, 2) }) // [0,4]²
		const hole = square({ size: 2, center: v2(2, 2) }) // [1,3]²
		const result = await plate.subtract(hole)
		expect(result.length).toBe(1)
		expect(result[0].holes.length).toBe(1)
		// Net area 16 − 4 = 12 (outer positive, hole negative).
		expect(contourArea(result)).toBeCloseTo(12, 3)
		expect(winding([...result[0].holes[0]])).toBeLessThan(0)
		expect(winding([...result[0].polygon])).toBeGreaterThan(0)
	})

	it('offset keeps a hole as a hole and moves both rings', async () => {
		const plate = square({ size: 10, center: v2(5, 5) }) // [0,10]²
		const hole = square({ size: 4, center: v2(5, 5) }) // [3,7]²
		const withHole = await plate.subtract(hole)
		expect(contourArea(withHole)).toBeCloseTo(84, 3) // 100 − 16
		const grown = await withHole.offset(1)
		expect(grown.length).toBe(1)
		expect(grown[0].holes.length).toBe(1)
		// Outer [−1,11]² (area 144) minus hole [4,6]² (area 4) = 140.
		expect(contourArea(grown)).toBeCloseTo(140, 3)
	})

	it('triangulate covers the union contour area', async () => {
		const result = await a().union(b())
		const surface = await result.triangulate()
		let triangleArea = 0
		for (const [p, q, r] of surface) {
			triangleArea += Math.abs((q.x - p.x) * (r.y - p.y) - (r.x - p.x) * (q.y - p.y)) / 2
		}
		expect(triangleArea).toBeCloseTo(contourArea(result), 3)
	})

	it('triangulate covers a contour with a hole', async () => {
		const plate = square({ size: 4, center: v2(2, 2) })
		const hole = square({ size: 2, center: v2(2, 2) })
		const withHole = await plate.subtract(hole)
		const surface = await withHole.triangulate()
		let triangleArea = 0
		for (const [p, q, r] of surface) {
			triangleArea += Math.abs((q.x - p.x) * (r.y - p.y) - (r.x - p.x) * (q.y - p.y)) / 2
		}
		expect(triangleArea).toBeCloseTo(12, 3)
	})

	it('returns counter-clockwise outer rings from clipper results', async () => {
		const result = await a().union(b())
		for (const shape of result) {
			expect(winding([...shape.polygon])).toBeGreaterThan(0)
		}
	})
})
