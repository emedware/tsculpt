import { describe, expect, it } from 'vitest'
import { FakeContour, getOperationCount, resetOperationCount } from '../../algorithms/op2.tester'
import { circle, square } from '../shapes'
import { v2 } from './builders'
import { Vector2 } from './bunches'
import { Contour, ContourBase, Polygon, PolygonBase, Shape, ShapeBase } from './contour'

describe('Contour', () => {
	it('should expose base aliases for the computed migration', () => {
		expect(ContourBase).toBe(Contour)
		expect(PolygonBase).toBe(Polygon)
		expect(ShapeBase).toBe(Shape)
	})

	it('should create a shape from a circle', () => {
		const contour = circle({ radius: 2 })

		expect(contour).toBeInstanceOf(Contour)
		expect(contour.length).toBe(1) // One shape
		expect(contour[0]).toBeInstanceOf(Shape)
		expect(contour[0].polygon).toBeInstanceOf(Polygon)
		expect(contour[0].polygon.length).toBeGreaterThan(8) // Circle has many vertices
		expect(contour[0].polygon.every((v) => v instanceof Vector2)).toBe(true)
		expect(contour[0].holes).toEqual([]) // Circle has no holes
	})

	it('should create a shape from a square', () => {
		const contour = square({ size: 2 })

		expect(contour).toBeInstanceOf(Contour)
		expect(contour.length).toBe(1) // One shape
		expect(contour[0]).toBeInstanceOf(Shape)
		expect(contour[0].polygon).toBeInstanceOf(Polygon)
		expect(contour[0].polygon.length).toBe(4) // Square has 4 vertices
		expect(contour[0].polygon.every((v) => v instanceof Vector2)).toBe(true)
		expect(contour[0].holes).toEqual([]) // Square has no holes
	})

	it('should create contour from polygon', () => {
		const polygon = new Polygon(v2(0, 0), v2(1, 0), v2(1, 1), v2(0, 1))
		const contour = Contour.from(polygon)

		expect(contour).toBeInstanceOf(Contour)
		expect(contour.length).toBe(1)
		expect(contour[0]).toBeInstanceOf(Shape)
		expect(contour[0].polygon).toBe(polygon)
		expect(contour[0].holes).toEqual([])
	})

	it('should create contour from vertices', () => {
		const vertices = [v2(0, 0), v2(1, 0), v2(1, 1), v2(0, 1)]
		const contour = Contour.from(vertices)

		expect(contour).toBeInstanceOf(Contour)
		expect(contour.length).toBe(1)
		expect(contour[0]).toBeInstanceOf(Shape)
		expect(contour[0].polygon).toBeInstanceOf(Polygon)
		expect(contour[0].polygon.length).toBe(4)
		expect(contour[0].holes).toEqual([])
	})

	it('should map vertices through transformation function', () => {
		const contour = square({ size: 2 })
		const transformed = contour.mapVertex((v) => v2(v.x * 2, v.y * 2))

		expect(transformed).toBeInstanceOf(Contour)
		expect(transformed.length).toBe(1)
		expect(transformed[0]).toBeInstanceOf(Shape)
		expect(transformed[0].polygon).toBeInstanceOf(Polygon)

		// Check that vertices were transformed
		const originalVertices = contour[0].polygon
		const transformedVertices = transformed[0].polygon
		expect(transformedVertices.length).toBe(originalVertices.length)

		for (let i = 0; i < originalVertices.length; i++) {
			expect(transformedVertices[i].x).toBe(originalVertices[i].x * 2)
			expect(transformedVertices[i].y).toBe(originalVertices[i].y * 2)
		}
	})

	it('should return flat polygons for extrusion', () => {
		const contour = square({ size: 2 })
		const flatPolygons = contour.flatPolygons

		expect(flatPolygons).toBeInstanceOf(Array)
		expect(flatPolygons.length).toBe(1) // One polygon, no holes
		expect(flatPolygons[0]).toBeInstanceOf(Polygon)
		expect(flatPolygons[0]).toBe(contour[0].polygon)
	})

	it('should handle contour with multiple shapes', () => {
		const polygon1 = new Polygon(v2(0, 0), v2(1, 0), v2(1, 1), v2(0, 1))
		const polygon2 = new Polygon(v2(10, 10), v2(11, 10), v2(11, 11), v2(10, 11))
		const shape1 = new Shape(polygon1)
		const shape2 = new Shape(polygon2)
		const contour = new Contour(shape1, shape2)

		expect(contour.length).toBe(2)
		expect(contour[0]).toBe(shape1)
		expect(contour[1]).toBe(shape2)
		expect(contour.flatPolygons.length).toBe(2)
		expect(contour.flatPolygons[0]).toBe(polygon1)
		expect(contour.flatPolygons[1]).toBe(polygon2)
	})

	it('should handle shapes with holes in flatPolygons', () => {
		const mainPolygon = new Polygon(v2(0, 0), v2(3, 0), v2(3, 3), v2(0, 3))
		const hole = new Polygon(v2(1, 1), v2(2, 1), v2(2, 2), v2(1, 2))
		const shape = new Shape(mainPolygon, [hole])
		const contour = new Contour(shape)

		const flatPolygons = contour.flatPolygons
		expect(flatPolygons.length).toBe(2) // Main polygon + 1 hole
		expect(flatPolygons[0]).toBe(mainPolygon)
		expect(flatPolygons[1]).toBe(hole)
	})
})

describe('Shape', () => {
	it('should create shape with polygon and holes', () => {
		const polygon = new Polygon(v2(0, 0), v2(3, 0), v2(3, 3), v2(0, 3))
		const hole = new Polygon(v2(1, 1), v2(2, 1), v2(2, 2), v2(1, 2))
		const shape = new Shape(polygon, [hole])

		expect(shape.polygon).toBe(polygon)
		expect(shape.holes).toEqual([hole])
	})

	it('should create shape with only polygon', () => {
		const polygon = new Polygon(v2(0, 0), v2(1, 0), v2(1, 1), v2(0, 1))
		const shape = new Shape(polygon)

		expect(shape.polygon).toBe(polygon)
		expect(shape.holes).toEqual([])
	})

	it('should map vertices through transformation function', () => {
		const polygon = new Polygon(v2(0, 0), v2(1, 0), v2(1, 1), v2(0, 1))
		const hole = new Polygon(v2(0.25, 0.25), v2(0.75, 0.25), v2(0.75, 0.75), v2(0.25, 0.75))
		const shape = new Shape(polygon, [hole])
		const transformed = shape.mapVertex((v) => v2(v.x * 2, v.y * 2))

		expect(transformed).toBeInstanceOf(Shape)
		expect(transformed.polygon).toBeInstanceOf(Polygon)
		expect(transformed.holes.length).toBe(1)
		expect(transformed.holes[0]).toBeInstanceOf(Polygon)

		// Check main polygon transformation
		expect(transformed.polygon.length).toBe(4)
		expect(transformed.polygon[0].x).toBe(0)
		expect(transformed.polygon[0].y).toBe(0)
		expect(transformed.polygon[1].x).toBe(2)
		expect(transformed.polygon[1].y).toBe(0)

		// Check hole transformation
		expect(transformed.holes[0].length).toBe(4)
		expect(transformed.holes[0][0].x).toBe(0.5)
		expect(transformed.holes[0][0].y).toBe(0.5)
	})

	it('should triangulate shape without holes', async () => {
		const polygon = new Polygon(v2(0, 0), v2(1, 0), v2(1, 1), v2(0, 1))
		const shape = new Shape(polygon)
		const surface = await shape.triangulate()

		expect(surface).toBeInstanceOf(Array)
		expect(surface.length).toBe(2) // Square should triangulate to 2 triangles
		expect(surface[0]).toHaveLength(3) // Each triangle has 3 vertices
		expect(surface[1]).toHaveLength(3)
		expect(surface[0].every((v) => v instanceof Vector2)).toBe(true)
		expect(surface[1].every((v) => v instanceof Vector2)).toBe(true)
	})

	it('should triangulate shape with holes', async () => {
		const polygon = new Polygon(v2(0, 0), v2(3, 0), v2(3, 3), v2(0, 3))
		const hole = new Polygon(v2(1, 1), v2(2, 1), v2(2, 2), v2(1, 2))
		const shape = new Shape(polygon, [hole])
		const surface = await shape.triangulate()

		expect(surface).toBeInstanceOf(Array)
		expect(surface.length).toBeGreaterThan(0) // Should have triangles
		expect(surface.every((triangle) => triangle.length === 3)).toBe(true)
		expect(surface.every((triangle) => triangle.every((v) => v instanceof Vector2))).toBe(true)
	})
})

describe('Polygon constructors', () => {
	it('creates a polygon from coordinate pairs', () => {
		const polygon = Polygon.fromCoords([0, 0], [2, 0], [2, 1], [0, 1])

		expect(polygon).toBeInstanceOf(Polygon)
		expect(polygon.length).toBe(4)
		expect(polygon[0]).toEqual(v2(0, 0))
		expect(polygon[1]).toEqual(v2(2, 0))
		expect(polygon[2]).toEqual(v2(2, 1))
	})

	it('creates a polygon from a flat coordinate array', () => {
		const polygon = Polygon.fromFlat([0, 0, 2, 0, 2, 1, 0, 1])

		expect(polygon).toBeInstanceOf(Polygon)
		expect(polygon.length).toBe(4)
		expect(polygon[3]).toEqual(v2(0, 1))
	})
})

describe('Contour mirroring', () => {
	const signedArea = (polygon: Polygon) => {
		let area = 0
		for (let i = 0; i < polygon.length; i++) {
			const a = polygon[i]
			const b = polygon[(i + 1) % polygon.length]
			area += a.x * b.y - b.x * a.y
		}
		return area / 2
	}

	it('mirrors a square across the Y axis, negating x and keeping CCW winding', async () => {
		const contour = square({ size: 2 })
		const mirrored = contour.mirror(v2(0, 1))

		expect(mirrored).toBeInstanceOf(Contour)
		const polygon = mirrored[0].polygon as Polygon
		expect(signedArea(polygon)).toBeGreaterThan(0)
		expect(signedArea(polygon)).toBeCloseTo(signedArea(contour[0].polygon as Polygon), 9)
		const xs = mirrored.flatPolygons.flatMap((p) => [...p.array].map((v) => v.x))
		expect(xs.every((x) => x >= -1 && x <= 1)).toBe(true)
		expect(polygon.array.map((v) => [v.x, v.y])).toEqual(
			expect.arrayContaining([
				[1, 1],
				[-1, 1],
				[-1, -1],
				[1, -1],
			])
		)
		expect(await mirrored.triangulate()).toHaveLength(2)
	})

	it('reflects around an offset line', () => {
		const contour = Contour.from([v2(0, 0), v2(2, 0), v2(2, 2), v2(0, 2)])
		const mirrored = contour.mirror(v2(0, 1), v2(2, 0))
		const coords = (mirrored[0].polygon as Polygon).array.map((v) => [v.x, v.y])
		// x' = 2*2 - x for every vertex
		expect(coords).toEqual(
			expect.arrayContaining([
				[4, 0],
				[2, 0],
				[2, 2],
				[4, 2],
			])
		)
		expect(signedArea(mirrored[0].polygon as Polygon)).toBeGreaterThan(0)
	})

	it('mirrors a shape with a hole, keeping the hole inside and triangle count', async () => {
		const polygon = new Polygon(v2(0, 0), v2(3, 0), v2(3, 3), v2(0, 3))
		const hole = new Polygon(v2(1, 1), v2(1, 2), v2(2, 2), v2(2, 1)) // CW
		expect(signedArea(hole)).toBeLessThan(0)
		const contour = new Contour(new Shape(polygon, [hole]))

		const mirrored = contour.mirror(v2(0, 1))
		const outer = mirrored[0].polygon as Polygon
		const mirroredHole = mirrored[0].holes[0] as Polygon
		expect(signedArea(outer)).toBeGreaterThan(0)
		expect(signedArea(mirroredHole)).toBeLessThan(0)
		for (const v of mirroredHole.array) {
			expect(v.x).toBeGreaterThanOrEqual(-3)
			expect(v.x).toBeLessThanOrEqual(0)
			expect(v.y).toBeGreaterThanOrEqual(0)
			expect(v.y).toBeLessThanOrEqual(3)
		}
		const sourceTriangles = await contour.triangulate()
		const mirroredTriangles = await mirrored.triangulate()
		expect(mirroredTriangles).toHaveLength(sourceTriangles.length)
	})

	it('does not mutate the source contour', () => {
		const polygon = new Polygon(v2(0, 0), v2(3, 0), v2(3, 3), v2(0, 3))
		const hole = new Polygon(v2(1, 1), v2(1, 2), v2(2, 2), v2(2, 1))
		const contour = new Contour(new Shape(polygon, [hole]))
		const before = contour.flatPolygons.map((p) => p.array.map((v) => [v.x, v.y]))

		contour.mirror(v2(0, 1))

		expect(contour.flatPolygons.map((p) => p.array.map((v) => [v.x, v.y]))).toEqual(before)
	})

	it('rejects zero and non-finite axes', () => {
		const contour = square({ size: 2 })
		expect(() => contour.mirror(v2(0, 0))).toThrowError(/mirror axis/i)
		expect(() => contour.mirror(v2(Number.NaN, 1))).toThrowError(/mirror axis/i)
		expect(() => contour.mirror(v2(1, Number.NEGATIVE_INFINITY))).toThrowError(/mirror axis/i)
	})
})

describe('Polygon smoothing', () => {
	const signedArea = (polygon: Polygon) => {
		let area = 0
		for (let i = 0; i < polygon.length; i++) {
			const a = polygon[i]
			const b = polygon[(i + 1) % polygon.length]
			area += a.x * b.y - b.x * a.y
		}
		return area / 2
	}
	const squarePolygon = () => new Polygon(v2(0, 0), v2(2, 0), v2(2, 2), v2(0, 2))

	it('one iteration replaces edges with quarter points (4 -> 8 vertices)', () => {
		const smoothed = squarePolygon().smooth(1)
		expect(smoothed).toBeInstanceOf(Polygon)
		expect([...smoothed.array].map((v) => [v.x, v.y])).toEqual([
			[0.5, 0],
			[1.5, 0],
			[2, 0.5],
			[2, 1.5],
			[1.5, 2],
			[0.5, 2],
			[0, 1.5],
			[0, 0.5],
		])
	})

	it('repeated iterations double the vertex count (4 -> 8 -> 16)', () => {
		const polygon = squarePolygon()
		expect(polygon.smooth(1).length).toBe(8)
		expect(polygon.smooth(2).length).toBe(16)
	})

	it('keeps convex polygon vertices within the original bounds and preserves winding', () => {
		const polygon = squarePolygon()
		const smoothed = polygon.smooth(2)
		expect(signedArea(smoothed)).toBeGreaterThan(0)
		expect(Math.abs(signedArea(smoothed))).toBeLessThan(Math.abs(signedArea(polygon)))
		for (const v of smoothed.array) {
			expect(v.x).toBeGreaterThanOrEqual(0)
			expect(v.x).toBeLessThanOrEqual(2)
			expect(v.y).toBeGreaterThanOrEqual(0)
			expect(v.y).toBeLessThanOrEqual(2)
		}
	})

	it('zero iterations returns a copy with the same vertices', () => {
		const polygon = squarePolygon()
		const smoothed = polygon.smooth(0)
		expect(smoothed).not.toBe(polygon)
		expect([...smoothed.array].map((v) => [v.x, v.y])).toEqual(polygon.array.map((v) => [v.x, v.y]))
		expect(smoothed.array[0]).not.toBe(polygon.array[0])
	})

	it('does not mutate the source polygon', () => {
		const polygon = squarePolygon()
		const before = polygon.array.map((v) => [v.x, v.y])
		const first = polygon.array[0]
		polygon.smooth(2)
		expect(polygon.array.map((v) => [v.x, v.y])).toEqual(before)
		expect(polygon.array[0]).toBe(first)
	})

	it('rejects negative and fractional iteration counts', () => {
		const polygon = squarePolygon()
		expect(() => polygon.smooth(-1)).toThrowError(/iterations must be a non-negative integer/)
		expect(() => polygon.smooth(1.5)).toThrowError(/iterations must be a non-negative integer/)
		expect(() => polygon.smooth(Number.NaN)).toThrowError(/iterations/)
		expect(() => polygon.smooth(Number.POSITIVE_INFINITY)).toThrowError(/iterations/)
	})
})

describe('Contour smoothing', () => {
	const signedArea = (polygon: Polygon) => {
		let area = 0
		for (let i = 0; i < polygon.length; i++) {
			const a = polygon[i]
			const b = polygon[(i + 1) % polygon.length]
			area += a.x * b.y - b.x * a.y
		}
		return area / 2
	}

	// Even-odd ray casting; points on an edge count as outside (strict containment).
	const isStrictlyInside = (point: { x: number; y: number }, polygon: Polygon) => {
		let inside = false
		for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
			const a = polygon[i]
			const b = polygon[j]
			const cross = (point.x - b.x) * (a.y - b.y) - (point.y - b.y) * (a.x - b.x)
			const onSegment =
				cross === 0 &&
				point.x >= Math.min(a.x, b.x) &&
				point.x <= Math.max(a.x, b.x) &&
				point.y >= Math.min(a.y, b.y) &&
				point.y <= Math.max(a.y, b.y)
			if (onSegment) return false
			if (
				a.y > point.y !== b.y > point.y &&
				point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x
			) {
				inside = !inside
			}
		}
		return inside
	}

	it('smooths a square contour and triangulation succeeds', async () => {
		const contour = square({ size: 2 })
		const smoothed = contour.smooth(1)
		expect(smoothed).toBeInstanceOf(Contour)
		expect(smoothed.length).toBe(1)
		expect(smoothed[0].polygon.length).toBe(8)
		expect(signedArea(smoothed[0].polygon as Polygon)).toBeGreaterThan(0)
		expect(await smoothed.triangulate()).toHaveLength(6)
	})

	it('smooths an annulus: hole stays inside, winding preserved, triangulation succeeds', async () => {
		const outer = new Polygon(v2(0, 0), v2(4, 0), v2(4, 4), v2(0, 4))
		const hole = new Polygon(v2(1, 1), v2(1, 3), v2(3, 3), v2(3, 1)) // CW
		expect(signedArea(hole)).toBeLessThan(0)
		const contour = new Contour(new Shape(outer, [hole]))

		const smoothed = contour.smooth(1)
		expect(smoothed.length).toBe(1)
		expect(smoothed[0].holes).toHaveLength(1)
		const smoothedOuter = smoothed[0].polygon as Polygon
		const smoothedHole = smoothed[0].holes[0] as Polygon
		expect(smoothedOuter.length).toBe(8)
		expect(smoothedHole.length).toBe(8)
		expect(signedArea(smoothedOuter)).toBeGreaterThan(0)
		expect(signedArea(smoothedHole)).toBeLessThan(0)
		// Negative control: (0.2, 0.2) lies in the original outer bounding
		// box [0, 4]² but outside the smoothed outer octagon (whose corner
		// cut joins (0, 1) to (1, 0)), so the containment check must reject it.
		expect(isStrictlyInside(v2(0.2, 0.2), smoothedOuter)).toBe(false)
		expect(isStrictlyInside(v2(2, 2), smoothedOuter)).toBe(true)
		// Every smoothed hole vertex lies strictly inside the smoothed outer
		// polygon — not merely inside its bounding box.
		for (const v of smoothedHole.array) {
			expect(isStrictlyInside(v, smoothedOuter)).toBe(true)
		}
		expect((await smoothed.triangulate()).length).toBeGreaterThan(0)
	})

	it('does not mutate the source contour', () => {
		const contour = square({ size: 2 })
		const before = contour.flatPolygons.map((p) => p.array.map((v) => [v.x, v.y]))
		contour.smooth(2)
		expect(contour.flatPolygons.map((p) => p.array.map((v) => [v.x, v.y]))).toEqual(before)
	})

	it('rejects negative and fractional iteration counts', () => {
		const contour = square({ size: 2 })
		expect(() => contour.smooth(-1)).toThrowError(/iterations must be a non-negative integer/)
		expect(() => contour.smooth(1.5)).toThrowError(/iterations must be a non-negative integer/)
	})
})

describe('Polygon simplification', () => {
	const coords = (p: APolygonType) => p.array.map((v) => [v.x, v.y])
	type APolygonType = Polygon
	const circlePolygon = (segments = 64, radius = 5) =>
		new Polygon(
			...Array.from({ length: segments }, (_, i) => {
				const a = (2 * Math.PI * i) / segments
				return v2(radius * Math.cos(a), radius * Math.sin(a))
			})
		)
	const pointSegmentDistance = (p: Vector2, a: Vector2, b: Vector2) => {
		const dx = b.x - a.x
		const dy = b.y - a.y
		const lenSq = dx * dx + dy * dy
		const t =
			lenSq === 0 ? 0 : Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq))
		return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
	}
	const distanceToBoundary = (p: Vector2, polygon: Polygon) => {
		let best = Number.POSITIVE_INFINITY
		for (let i = 0; i < polygon.length; i++)
			best = Math.min(best, pointSegmentDistance(p, polygon[i], polygon[(i + 1) % polygon.length]))
		return best
	}
	const squareWithMidEdge = () =>
		new Polygon(v2(0, 0), v2(1, 0), v2(2, 0), v2(2, 1), v2(2, 2), v2(1, 2), v2(0, 2), v2(0, 1))

	it('removes mid-edge (collinear) vertices', () => {
		const simplified = squareWithMidEdge().simplify(0.01)
		expect(simplified).toBeInstanceOf(Polygon)
		expect(simplified.length).toBe(4)
		expect(coords(simplified)).toEqual([
			[0, 0],
			[2, 0],
			[2, 2],
			[0, 2],
		])
	})

	it('circle: every original vertex lies within tolerance of the simplified boundary', () => {
		const polygon = circlePolygon()
		const simplified = polygon.simplify(0.1)
		expect(simplified.length).toBeLessThan(polygon.length)
		expect(simplified.length).toBeGreaterThanOrEqual(3)
		for (const v of polygon.array) {
			expect(distanceToBoundary(v, simplified)).toBeLessThanOrEqual(0.1 + 1e-9)
		}
	})

	it('zero tolerance returns a copy with the same vertices', () => {
		const polygon = squareWithMidEdge()
		const simplified = polygon.simplify(0)
		expect(simplified).not.toBe(polygon)
		expect(coords(simplified)).toEqual(coords(polygon))
		expect(simplified.array[0]).not.toBe(polygon.array[0])
	})

	it('large tolerance keeps at least 3 vertices with no duplicate consecutive vertices', () => {
		const simplified = new Polygon(v2(0, 0), v2(2, 0), v2(2, 2), v2(0, 2)).simplify(10)
		expect(simplified.length).toBeGreaterThanOrEqual(3)
		for (let i = 0; i < simplified.length; i++) {
			const a = simplified[i]
			const b = simplified[(i + 1) % simplified.length]
			expect(a.x === b.x && a.y === b.y).toBe(false)
		}
	})

	it('does not mutate the source and is deterministic', () => {
		const polygon = circlePolygon()
		const before = coords(polygon)
		const firstRef = polygon.array[0]
		const a = polygon.simplify(0.1)
		const b = polygon.simplify(0.1)
		expect(coords(polygon)).toEqual(before)
		expect(polygon.array[0]).toBe(firstRef)
		expect(coords(a)).toEqual(coords(b))
	})

	it('rejects negative, NaN and infinite tolerances', () => {
		const polygon = squareWithMidEdge()
		expect(() => polygon.simplify(-1)).toThrowError(
			/tolerance must be a finite non-negative number/
		)
		expect(() => polygon.simplify(Number.NaN)).toThrowError(/tolerance/)
		expect(() => polygon.simplify(Number.POSITIVE_INFINITY)).toThrowError(/tolerance/)
	})
})

describe('Contour simplification', () => {
	const signedArea = (polygon: Polygon) => {
		let area = 0
		for (let i = 0; i < polygon.length; i++) {
			const a = polygon[i]
			const b = polygon[(i + 1) % polygon.length]
			area += a.x * b.y - b.x * a.y
		}
		return area / 2
	}
	const isStrictlyInside = (point: { x: number; y: number }, polygon: Polygon) => {
		let inside = false
		for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
			const a = polygon[i]
			const b = polygon[j]
			const cross = (point.x - b.x) * (a.y - b.y) - (point.y - b.y) * (a.x - b.x)
			const onSegment =
				cross === 0 &&
				point.x >= Math.min(a.x, b.x) &&
				point.x <= Math.max(a.x, b.x) &&
				point.y >= Math.min(a.y, b.y) &&
				point.y <= Math.max(a.y, b.y)
			if (onSegment) return false
			if (
				a.y > point.y !== b.y > point.y &&
				point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x
			)
				inside = !inside
		}
		return inside
	}

	it('simplifies an annulus: outer and hole simplified, hole contained, triangulation succeeds', async () => {
		const outer = new Polygon(
			v2(0, 0),
			v2(2, 0),
			v2(4, 0),
			v2(4, 2),
			v2(4, 4),
			v2(2, 4),
			v2(0, 4),
			v2(0, 2)
		)
		// CW hole with mid-edge vertices
		const hole = new Polygon(
			v2(1, 1),
			v2(1, 2),
			v2(1, 3),
			v2(2, 3),
			v2(3, 3),
			v2(3, 2),
			v2(3, 1),
			v2(2, 1)
		)
		expect(signedArea(hole)).toBeLessThan(0)
		const contour = new Contour(new Shape(outer, [hole]))

		const simplified = contour.simplify(0.1)
		expect(simplified).toBeInstanceOf(Contour)
		expect(simplified.length).toBe(1)
		expect(simplified[0].holes).toHaveLength(1)
		const outerS = simplified[0].polygon as Polygon
		const holeS = simplified[0].holes[0] as Polygon
		expect(outerS.length).toBe(4)
		expect(holeS.length).toBe(4)
		expect(signedArea(outerS)).toBeGreaterThan(0)
		expect(signedArea(holeS)).toBeLessThan(0)
		for (const v of holeS.array) expect(isStrictlyInside(v, outerS)).toBe(true)
		expect((await simplified.triangulate()).length).toBeGreaterThan(0)
	})

	it('does not mutate the source contour and rejects invalid tolerance', () => {
		const contour = square({ size: 2 })
		const before = contour.flatPolygons.map((p) => p.array.map((v) => [v.x, v.y]))
		contour.simplify(0.1)
		expect(contour.flatPolygons.map((p) => p.array.map((v) => [v.x, v.y]))).toEqual(before)
		expect(() => contour.simplify(-0.1)).toThrowError(/tolerance/)
		expect(() => contour.simplify(Number.NaN)).toThrowError(/tolerance/)
	})
})

describe('Contour array patterns', () => {
	// Unit tests use the fake union2 backend, which records its inputs;
	// areas/centers below are computed from the copies passed to it.
	const triangulatedArea = async (c: ContourBase) => {
		const tris = await c.triangulate()
		return tris.reduce((sum, [a, b, d]) => {
			return sum + Math.abs((b.x - a.x) * (d.y - a.y) - (d.x - a.x) * (b.y - a.y)) / 2
		}, 0)
	}
	const inputsArea = async (fake: FakeContour) => {
		let total = 0
		for (const input of fake.inputs) total += await triangulatedArea(input)
		return total
	}
	const inputCenters = (fake: FakeContour) =>
		fake.inputs.flatMap((input) =>
			input.flatPolygons.map((p) => {
				const vs = [...p.array]
				return [
					vs.reduce((s, v) => s + v.x, 0) / vs.length,
					vs.reduce((s, v) => s + v.y, 0) / vs.length,
				]
			})
		)

	it('linearArray of two squares has twice the area', async () => {
		const sq = square({ size: 1 })
		const result = (await sq.linearArray(2, v2(2, 0))) as FakeContour
		expect(result).toBeInstanceOf(FakeContour)
		expect(result.inputs).toHaveLength(2)
		expect(await inputsArea(result)).toBeCloseTo(2, 6)
	})

	it('linearArray with count 1 returns source unchanged', () => {
		const sq = square({ size: 1 })
		resetOperationCount()
		expect(sq.linearArray(1, v2(2, 0))).toBe(sq)
		expect(getOperationCount()).toBe(0)
	})

	it('gridArray 2x2 has four times the area', async () => {
		const sq = square({ size: 1 })
		const result = (await sq.gridArray(v2(2, 2), v2(3, 3))) as FakeContour
		expect(result.inputs).toHaveLength(4)
		expect(await inputsArea(result)).toBeCloseTo(4, 6)
	})

	it('gridArray 1x1 returns source unchanged', () => {
		const sq = square({ size: 1 })
		expect(sq.gridArray(v2(1, 1), v2(3, 3))).toBe(sq)
	})

	it('circularArray full turn places 4 copies with 4x area', async () => {
		const sq = square({ size: 1, center: v2(3, 0) })
		const result = (await sq.circularArray(4)) as FakeContour
		expect(result.inputs).toHaveLength(4)
		expect(await inputsArea(result)).toBeCloseTo(4, 6)
	})

	it('circularArray partial sweep places copies at 0, 45, 90 degrees', async () => {
		const sq = square({ size: 1, center: v2(3, 0) })
		const result = (await sq.circularArray(3, { angle: Math.PI / 2 })) as FakeContour
		expect(result.inputs).toHaveLength(3)
		const centers = inputCenters(result)
		expect(centers).toEqual(
			expect.arrayContaining([
				[expect.closeTo(3, 6), expect.closeTo(0, 6)],
				[expect.closeTo(3 * Math.SQRT1_2, 6), expect.closeTo(3 * Math.SQRT1_2, 6)],
				[expect.closeTo(0, 6), expect.closeTo(3, 6)],
			])
		)
	})

	it('circularArray with count 1 returns source', () => {
		const sq = square({ size: 1 })
		expect(sq.circularArray(1)).toBe(sq)
	})

	it('rejects invalid counts and non-finite steps', () => {
		const sq = square({ size: 1 })
		expect(() => sq.linearArray(0, v2(2, 0))).toThrowError(/count/)
		expect(() => sq.linearArray(-2, v2(2, 0))).toThrowError(/count/)
		expect(() => sq.linearArray(2, v2(Number.NaN, 0))).toThrowError(/step/)
		expect(() => sq.gridArray(v2(2, 0), v2(3, 3))).toThrowError(/counts/)
		expect(() => sq.gridArray(v2(2, 2), v2(3, Number.POSITIVE_INFINITY))).toThrowError(/spacing/)
		expect(() => sq.circularArray(0)).toThrowError(/count/)
		expect(() => sq.circularArray(3, { angle: Number.NaN })).toThrowError(/angle/)
		expect(() => sq.circularArray(3, { center: v2(Number.NaN, 0) })).toThrowError(/center/)
	})
})

describe('Contour transformations', () => {
	it('maps vertices of a contour with holes while preserving shape structure', () => {
		const polygon = new Polygon(v2(0, 0), v2(3, 0), v2(3, 3), v2(0, 3))
		const hole = new Polygon(v2(1, 1), v2(2, 1), v2(2, 2), v2(1, 2))
		const contour = new Contour(new Shape(polygon, [hole]))

		const transformed = contour.mapVertex((v) => v2(v.x + 1, v.y - 1))

		expect(transformed).toBeInstanceOf(Contour)
		expect(transformed.length).toBe(1)
		expect(transformed[0].holes.length).toBe(1)
		expect(transformed[0].polygon[0]).toEqual(v2(1, -1))
		expect(transformed[0].holes[0][0]).toEqual(v2(2, 0))
	})
})
