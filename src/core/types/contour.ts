import { markComputedMethod } from '../computed/decorators'
import { generation } from '../globals'
import { resolveSegmentCount } from '../tessellation'
import { MaybePromise, maybeAwait } from '../ts/async'
import { assert } from '../ts/debug'
import { cache, cached } from '../ts/decorators'
import di from '../ts/di'
import { Indexable } from '../ts/indexable'
import { Matrix3, Vector2 } from './bunches'

const { union2, intersect2, hull2, subtract2, offset2, triangulate } = di()
export type Surface = [Vector2, Vector2, Vector2][]

export interface ContourCircularArrayOptions {
	center?: Vector2
	angle?: number
}

function assertContourPatternCount(count: number, label = 'count'): number {
	if (!Number.isFinite(count) || !Number.isInteger(count) || count < 1)
		throw new Error(`${label} must be a positive integer (got ${count})`)
	return count
}

function assertSimplifyTolerance(tolerance: number): number {
	if (!Number.isFinite(tolerance) || tolerance < 0)
		throw new Error(`tolerance must be a finite non-negative number (got ${tolerance})`)
	return tolerance
}

// Distance from point p to segment a-b (perpendicular distance when the
// projection falls inside the segment; endpoint distance otherwise).
function pointSegmentDistance(p: Vector2, a: Vector2, b: Vector2): number {
	const dx = b.x - a.x
	const dy = b.y - a.y
	const lenSq = dx * dx + dy * dy
	if (lenSq === 0) return Math.hypot(p.x - a.x, p.y - a.y)
	const t = Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq))
	return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
}

// Strict even-odd point-in-polygon test; a point on the boundary counts as
// outside. Synchronous and backend-independent so containment validation in
// the synchronous ring operations does not depend on the active backend.
function pointStrictlyInsidePolygon(point: Vector2, polygon: APolygon): boolean {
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

// Every vertex and edge midpoint of `hole` must lie strictly inside `outer`.
// The midpoints catch a hole edge crossing outside a non-convex outer ring
// even when both of its endpoints are inside.
function holeInsidePolygon(hole: APolygon, outer: APolygon): boolean {
	if (outer.length < 3) return false
	for (let i = 0; i < hole.length; i++) {
		const a = hole[i]
		const b = hole[(i + 1) % hole.length]
		if (!pointStrictlyInsidePolygon(a, outer)) return false
		if (!pointStrictlyInsidePolygon(new Vector2((a.x + b.x) / 2, (a.y + b.y) / 2), outer))
			return false
	}
	return true
}

// --- Integrity-check helpers -------------------------------------------------
// The integrity checks below run on every Polygon/Shape/Contour construction
// (fire-and-forget, see ts/debug.ts). They must stay near-linear: the naive
// all-pairs / per-vertex-backend versions explode (and starve the event
// loop) on the tens-of-thousands-of-vertices polygons that fine grain or
// large text produce. These local synchronous helpers use a uniform grid
// for edge-intersection queries and sampled vertices for very large
// containment checks, so construction stays fast at any tessellation.

type Pt2 = { x: number; y: number }

function cross2(a: Pt2, b: Pt2, c: Pt2): number {
	return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
}

// Proper crossing only: segments meet at a point interior to both.
function segmentsProperlyCross2(a1: Pt2, a2: Pt2, b1: Pt2, b2: Pt2): boolean {
	const d1 = cross2(b1, b2, a1)
	const d2 = cross2(b1, b2, a2)
	const d3 = cross2(a1, a2, b1)
	const d4 = cross2(a1, a2, b2)
	return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))
}

interface Edge2 {
	a: Pt2
	b: Pt2
}

function edgesOf2(pts: readonly Pt2[]): Edge2[] {
	return pts.map((point, i) => ({ a: point, b: pts[(i + 1) % pts.length] }))
}

// Any pair of edges matched by `intersects`, accelerated with a uniform
// grid over `bEdges` (roughly one edge per cell). With `self`, the two sets
// are the same ring's edges and adjacent pairs are skipped.
function anyEdgePair2(
	aEdges: readonly Edge2[],
	bEdges: readonly Edge2[],
	self: boolean,
	intersects: (a: Edge2, b: Edge2) => boolean
): boolean {
	if (aEdges.length === 0 || bEdges.length === 0) return false
	let minX = Number.POSITIVE_INFINITY
	let minY = Number.POSITIVE_INFINITY
	let maxX = Number.NEGATIVE_INFINITY
	let maxY = Number.NEGATIVE_INFINITY
	for (const e of bEdges) {
		minX = Math.min(minX, e.a.x, e.b.x)
		minY = Math.min(minY, e.a.y, e.b.y)
		maxX = Math.max(maxX, e.a.x, e.b.x)
		maxY = Math.max(maxY, e.a.y, e.b.y)
	}
	const span = Math.max(maxX - minX, maxY - minY)
	const cell = span > 0 ? span / Math.max(1, Math.ceil(Math.sqrt(bEdges.length))) : 1
	const rangeOf = (e: Edge2) => ({
		x0: Math.floor((Math.min(e.a.x, e.b.x) - minX) / cell),
		x1: Math.floor((Math.max(e.a.x, e.b.x) - minX) / cell),
		y0: Math.floor((Math.min(e.a.y, e.b.y) - minY) / cell),
		y1: Math.floor((Math.max(e.a.y, e.b.y) - minY) / cell),
	})
	const grid = new Map<string, number[]>()
	const large: number[] = []
	bEdges.forEach((e, j) => {
		const r = rangeOf(e)
		if ((r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1) > 256) {
			large.push(j)
			return
		}
		for (let x = r.x0; x <= r.x1; x++)
			for (let y = r.y0; y <= r.y1; y++) {
				const key = `${x},${y}`
				const bucket = grid.get(key)
				if (bucket) bucket.push(j)
				else grid.set(key, [j])
			}
	})
	const n = bEdges.length
	for (let i = 0; i < aEdges.length; i++) {
		const segA = aEdges[i]
		const candidates = new Set<number>(large)
		const r = rangeOf(segA)
		if ((r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1) > 256) {
			for (let j = 0; j < n; j++) candidates.add(j)
		} else {
			for (let x = r.x0; x <= r.x1; x++)
				for (let y = r.y0; y <= r.y1; y++)
					for (const j of grid.get(`${x},${y}`) ?? []) candidates.add(j)
		}
		for (const j of candidates) {
			if (self) {
				if (j <= i) continue
				if (j === i + 1 || (i === 0 && j === n - 1)) continue
			}
			const segB = bEdges[j]
			if (intersects(segA, segB)) return true
		}
	}
	return false
}

function anyProperCrossing2(
	aEdges: readonly Edge2[],
	bEdges: readonly Edge2[],
	self = false
): boolean {
	return anyEdgePair2(aEdges, bEdges, self, (a, b) => segmentsProperlyCross2(a.a, a.b, b.a, b.b))
}

// Signed area sign (or 0) of a ring; used to determine which side of a
// shared collinear edge the polygon interior lies on.
function ringSignedArea2(pts: readonly Pt2[]): number {
	let twice = 0
	for (let i = 0; i < pts.length; i++) {
		const a = pts[i]
		const b = pts[(i + 1) % pts.length]
		twice += a.x * b.y - b.x * a.y
	}
	return twice / 2
}

// Two collinear edges overlapping along a positive-length segment whose
// polygons lie on the same side of that segment: their interiors overlap
// locally. Same-edge contact with polygons on opposite sides is just
// touching and returns false.
function collinearEdgesOverlapInterior2(
	a: Edge2,
	b: Edge2,
	areaSignA: number,
	areaSignB: number
): boolean {
	const ax = a.b.x - a.a.x
	const ay = a.b.y - a.a.y
	const bx = b.b.x - b.a.x
	const by = b.b.y - b.a.y
	const aDegenerate = ax === 0 && ay === 0
	const bDegenerate = bx === 0 && by === 0
	if (aDegenerate || bDegenerate) return false
	if (cross2(a.a, a.b, b.a) !== 0 || cross2(a.a, a.b, b.b) !== 0) return false
	const useX = Math.abs(ax) >= Math.abs(ay)
	const a0 = useX ? Math.min(a.a.x, a.b.x) : Math.min(a.a.y, a.b.y)
	const a1 = useX ? Math.max(a.a.x, a.b.x) : Math.max(a.a.y, a.b.y)
	const b0 = useX ? Math.min(b.a.x, b.b.x) : Math.min(b.a.y, b.b.y)
	const b1 = useX ? Math.max(b.a.x, b.b.x) : Math.max(b.a.y, b.b.y)
	const lo = Math.max(a0, b0)
	const hi = Math.min(a1, b1)
	// Point contact only (or disjoint): interiors cannot overlap here.
	if (!(lo < hi)) return false
	if (areaSignA === 0 || areaSignB === 0) return false
	// Canonical tangent T points along the positive dominant axis. The
	// interior of a CCW ring lies to the left of its edge, CW to the right.
	const directionA = useX ? Math.sign(ax) : Math.sign(ay)
	const directionB = useX ? Math.sign(bx) : Math.sign(by)
	return areaSignA * directionA === areaSignB * directionB
}

function boundingBox2(pts: readonly Pt2[]) {
	let minX = Number.POSITIVE_INFINITY
	let minY = Number.POSITIVE_INFINITY
	let maxX = Number.NEGATIVE_INFINITY
	let maxY = Number.NEGATIVE_INFINITY
	for (const p of pts) {
		minX = Math.min(minX, p.x)
		minY = Math.min(minY, p.y)
		maxX = Math.max(maxX, p.x)
		maxY = Math.max(maxY, p.y)
	}
	return { minX, minY, maxX, maxY }
}

// Evenly sample at most `max` points (all of them when already <= max).
function samplePoints2(pts: readonly Pt2[], max: number): Pt2[] {
	if (pts.length <= max) return [...pts]
	const step = pts.length / max
	const out: Pt2[] = []
	for (let i = 0; i < max; i++) out.push(pts[Math.floor(i * step)])
	return out
}

// Probe points for overlap checks: vertices and edge midpoints (all of them
// when <= max, otherwise evenly sampled pairs). Midpoints catch overlaps
// where every vertex sits on the other ring's boundary, e.g. aligned
// rectangles sharing collinear top/bottom edges.
function ringProbePoints2(pts: readonly Pt2[], max: number): Pt2[] {
	const n = pts.length
	if (n === 0) return []
	const midOf = (i: number): Pt2 => {
		const a = pts[i]
		const b = pts[(i + 1) % n]
		return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
	}
	if (n * 2 <= max) {
		const out: Pt2[] = []
		for (let i = 0; i < n; i++) out.push(pts[i], midOf(i))
		return out
	}
	const count = Math.max(1, Math.floor(max / 2))
	const step = n / count
	const out: Pt2[] = []
	for (let k = 0; k < count; k++) {
		const i = Math.floor(k * step) % n
		out.push(pts[i], midOf(i))
	}
	return out
}

function pointOnAnyEdge2(point: Pt2, pts: readonly Pt2[]): boolean {
	for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
		const a = pts[i]
		const b = pts[j]
		if (
			cross2(b, a, point) === 0 &&
			point.x >= Math.min(a.x, b.x) &&
			point.x <= Math.max(a.x, b.x) &&
			point.y >= Math.min(a.y, b.y) &&
			point.y <= Math.max(a.y, b.y)
		)
			return true
	}
	return false
}

// Every (sampled, for very large rings) vertex of `inner` inside-or-on
// `outer`. Boundary contact counts as inside, matching the previous
// backend inPolygon(edge=true) check.
function ringInsideOrOn2(inner: readonly Pt2[], outer: readonly Pt2[]): boolean {
	if (inner.length === 0) return true
	const verts = inner.length * outer.length <= 4_000_000 ? inner : samplePoints2(inner, 512)
	return verts.every((p) => pointInOrOnPolygon2(p, outer) || pointOnAnyEdge2(p, outer))
}

function pointInOrOnPolygon2(point: Pt2, polygon: readonly Pt2[]): boolean {
	let inside = false
	for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
		const a = polygon[i]
		const b = polygon[j]
		if (a.y > point.y !== b.y > point.y) {
			const x = ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x
			if (point.x < x) inside = !inside
		}
	}
	return inside
}

// Interior overlap between two rings: proper edge crossings, collinear
// overlapping edges with interiors on the same side (including coincident
// rings), or a sampled vertex/edge-midpoint of either strictly inside the
// other. Touching at boundaries, points or shared opposite-side edges does
// not count. Exported for integrity regression tests.
export function ringsOverlapInterior2(a: readonly Pt2[], b: readonly Pt2[]): boolean {
	if (a.length === 0 || b.length === 0) return false
	const ba = boundingBox2(a)
	const bb = boundingBox2(b)
	if (ba.maxX < bb.minX || bb.maxX < ba.minX || ba.maxY < bb.minY || bb.maxY < ba.minY) return false
	const areaSignA = Math.sign(ringSignedArea2(a))
	const areaSignB = Math.sign(ringSignedArea2(b))
	const edgesA = edgesOf2(a)
	const edgesB = edgesOf2(b)
	if (
		anyEdgePair2(edgesA, edgesB, false, (ea, eb) => {
			if (segmentsProperlyCross2(ea.a, ea.b, eb.a, eb.b)) return true
			return collinearEdgesOverlapInterior2(ea, eb, areaSignA, areaSignB)
		})
	)
		return true
	const aProbes =
		a.length * b.length <= 4_000_000 ? ringProbePoints2(a, a.length * 2) : ringProbePoints2(a, 512)
	if (aProbes.some((p) => pointStrictlyInsidePolygon(p as Vector2, b as unknown as APolygon)))
		return true
	const bProbes =
		b.length * a.length <= 4_000_000 ? ringProbePoints2(b, b.length * 2) : ringProbePoints2(b, 512)
	return bProbes.some((p) => pointStrictlyInsidePolygon(p as Vector2, a as unknown as APolygon))
}

// Apply `transformRing` to each ring of `shape`, accepting the result only
// when every transformed hole still lies inside the transformed outer
// polygon. If the operation would break containment (e.g. corner cutting or
// chamfering cut away the wall a hole sits in), the shape is returned as a
// copy of its source rings instead, preserving counts, winding and valid
// triangulation.
function transformShapeRings(shape: AShape, transformRing: (ring: APolygon) => Polygon): Shape {
	const polygon = transformRing(shape.polygon)
	const holes = shape.holes.map(transformRing)
	if (holes.every((hole) => holeInsidePolygon(hole, polygon))) return new Shape(polygon, holes)
	return shape.mapVertex((v) => new Vector2(v.x, v.y))
}

// Iterative Douglas-Peucker on an open chain (indices are positions in
// `points`); marks kept positions in `keep`. Endpoints are always kept.
function douglasPeuckerChain(points: Vector2[], tolerance: number, keep: Set<number>) {
	const stack: [number, number][] = [[0, points.length - 1]]
	while (stack.length > 0) {
		const [lo, hi] = stack.pop()!
		if (hi - lo < 2) continue
		const a = points[lo]
		const b = points[hi]
		let maxDist = -1
		let maxIndex = -1
		for (let i = lo + 1; i < hi; i++) {
			const d = pointSegmentDistance(points[i], a, b)
			if (d > maxDist) {
				maxDist = d
				maxIndex = i
			}
		}
		if (maxDist > tolerance && maxIndex >= 0) {
			keep.add(maxIndex)
			stack.push([lo, maxIndex], [maxIndex, hi])
		}
	}
}

function assertCornerAmount(value: number, label: string): number {
	if (!Number.isFinite(value) || value < 0)
		throw new Error(`${label} must be a finite non-negative number (got ${value})`)
	return value
}

function assertFilletSegments(
	segments: number | { segments?: number } | undefined
): number | undefined {
	const value = segments !== null && typeof segments === 'object' ? segments.segments : segments
	if (value === undefined) return undefined
	if (!Number.isInteger(value) || value < 1)
		throw new Error(`fillet segments must be a positive integer (got ${value})`)
	return value
}

function assertSmoothIterations(iterations: number): number {
	if (!Number.isFinite(iterations) || !Number.isInteger(iterations) || iterations < 0)
		throw new Error(`iterations must be a non-negative integer (got ${iterations})`)
	return iterations
}

function contourVectorComponents(
	value: Vector2 | readonly [number, number] | { x?: number; y?: number },
	label: string
): [number, number] {
	const raw = Array.isArray(value)
		? [value[0], value[1]]
		: [(value as { x?: number })?.x, (value as { y?: number })?.y]
	if (!raw || raw.length === 0 || !raw.every(Number.isFinite))
		throw new Error(`${label} must have finite components`)
	return raw as [number, number]
}

// Abstract base class for array-like behavior
abstract class Mappable<T> {
	public abstract readonly array: T[]
	map<U>(fn: (value: T, index: number, array: T[]) => U): Array<U> {
		return this.array.map(fn)
	}
	flatMap<U>(fn: (value: T, index: number, array: T[]) => U[]): Array<U> {
		return this.array.flatMap(fn)
	}
	every(fn: (value: T, index: number, array: T[]) => boolean): boolean {
		return this.array.every(fn)
	}
	get length() {
		return this.array.length
	}
	[Symbol.iterator](): Iterator<T> {
		return this.array[Symbol.iterator]()
	}
}

const ArraySim = <T>() =>
	Indexable(Mappable<T>, {
		get(this: Mappable<T>, index) {
			return this.array[index]
		},
		set(this: Mappable<T>, index, value) {
			this.array[index] = value
		},
	})

// Abstract base class for Polygon
export abstract class APolygon extends ArraySim<Vector2>() {
	/**
	 * Returns a reversed copy of the polygon
	 */
	@cached
	get reversed(): APolygon {
		const reversed = new Polygon(...this.array.reverse())
		cache(reversed, 'reversed', this)
		return reversed
	}

	/**
	 * Maps each vertex through a transformation function
	 */
	mapVertex(fn: (vertex: Vector2) => Vector2): Polygon {
		return new Polygon(...this.map(fn))
	}

	/**
	 * Smooths the closed polygon with Chaikin corner cutting: each edge
	 * `(p, q)` is replaced by its quarter points `0.75·p + 0.25·q` and
	 * `0.25·p + 0.75·q`. Each iteration doubles the vertex count and
	 * preserves winding. `iterations = 0` returns a copy. The source
	 * polygon is never mutated. Note Chaikin cutting shrinks the shape
	 * slightly (corners are cut inward); high iteration counts grow the
	 * vertex count as `2^iterations × n`.
	 */
	/**
	 * Simplifies the closed polygon with Douglas-Peucker: removes vertices
	 * whose distance to the retained boundary is within `tolerance`,
	 * keeping at least 3 vertices and a deterministic anchor (the first
	 * vertex). `tolerance = 0` returns an unchanged copy. The source
	 * polygon is never mutated. If simplification would reduce the ring
	 * below 3 vertices, the original vertices are returned.
	 */
	simplify(tolerance: number): Polygon {
		assertSimplifyTolerance(tolerance)
		const copy = () => this.array.map((v) => new Vector2(v.x, v.y))
		const points = copy()
		const n = points.length
		if (tolerance === 0 || n <= 3) return new Polygon(...points)

		// Deterministic anchor: first vertex and the vertex farthest from it
		// (first such vertex on ties) split the ring into two open chains.
		const anchor = points[0]
		let farthest = 0
		let farthestDistSq = -1
		for (let i = 1; i < n; i++) {
			const dx = points[i].x - anchor.x
			const dy = points[i].y - anchor.y
			const dSq = dx * dx + dy * dy
			if (dSq > farthestDistSq) {
				farthestDistSq = dSq
				farthest = i
			}
		}
		if (farthest === 0) return new Polygon(...points)

		const kept = new Set<number>([0, farthest])
		const chain1 = points.slice(0, farthest + 1)
		const keep1 = new Set<number>([0, chain1.length - 1])
		douglasPeuckerChain(chain1, tolerance, keep1)
		for (const i of keep1) kept.add(i)

		const chain2Indices = [...Array(n - farthest).keys()].map((k) => farthest + k).concat(0)
		const chain2 = chain2Indices.map((i) => points[i])
		const keep2 = new Set<number>([0, chain2.length - 1])
		douglasPeuckerChain(chain2, tolerance, keep2)
		for (const pos of keep2) kept.add(chain2Indices[pos])

		if (kept.size < 3) return new Polygon(...points)
		const result: Vector2[] = []
		for (let i = 0; i < n; i++) {
			if (!kept.has(i)) continue
			const v = points[i]
			const prev = result[result.length - 1]
			// Drop consecutive duplicates (also covers the wrap-around seam).
			if (prev && prev.x === v.x && prev.y === v.y) continue
			result.push(v)
		}
		if (
			result.length > 1 &&
			result[0].x === result[result.length - 1].x &&
			result[0].y === result[result.length - 1].y
		)
			result.pop()
		if (result.length < 3) return new Polygon(...points)
		return new Polygon(...result)
	}

	smooth(iterations: number): Polygon {
		assertSmoothIterations(iterations)
		let current: Vector2[] = this.array.map((v) => new Vector2(v.x, v.y))
		for (let n = 0; n < iterations; n++) {
			if (current.length === 0) break
			const next: Vector2[] = []
			for (let i = 0; i < current.length; i++) {
				const p = current[i]
				const q = current[(i + 1) % current.length]
				next.push(
					new Vector2(0.75 * p.x + 0.25 * q.x, 0.75 * p.y + 0.25 * q.y),
					new Vector2(0.25 * p.x + 0.75 * q.x, 0.25 * p.y + 0.75 * q.y)
				)
			}
			current = next
		}
		return new Polygon(...current)
	}

	/**
	 * Chamfers every corner: replaces each vertex `V` (previous `P`, next
	 * `N`) with the two points at a uniform `distance` along its adjacent
	 * edges, clamped to half the shorter adjacent edge so neighbouring
	 * chamfers never overlap. Winding and traversal order are preserved,
	 * straight (collinear) and zero-length-edge vertices are kept as-is,
	 * and `distance = 0` returns an unchanged copy. Negative, NaN or
	 * infinite distances throw. The source polygon is never mutated.
	 */
	chamfer(distance: number): Polygon {
		assertCornerAmount(distance, 'chamfer distance')
		const copy = () => this.array.map((v) => new Vector2(v.x, v.y))
		const points = copy()
		const n = points.length
		if (distance === 0 || n < 3) return new Polygon(...points)

		const result: Vector2[] = []
		const push = (v: Vector2) => {
			const last = result[result.length - 1]
			if (!last || last.x !== v.x || last.y !== v.y) result.push(v)
		}
		for (let i = 0; i < n; i++) {
			const v = points[i]
			const p = points[(i - 1 + n) % n]
			const next = points[(i + 1) % n]
			const inX = v.x - p.x
			const inY = v.y - p.y
			const outX = next.x - v.x
			const outY = next.y - v.y
			const inLen = Math.hypot(inX, inY)
			const outLen = Math.hypot(outX, outY)
			if (inLen === 0 || outLen === 0) {
				push(new Vector2(v.x, v.y))
				continue
			}
			const uInX = inX / inLen
			const uInY = inY / inLen
			const uOutX = outX / outLen
			const uOutY = outY / outLen
			const cross = uInX * uOutY - uInY * uOutX
			// Straight (or spiked) vertex: keep unchanged rather than emitting
			// degenerate replacement points.
			if (Math.abs(cross) < 1e-12) {
				push(new Vector2(v.x, v.y))
				continue
			}
			const t = Math.min(distance, inLen / 2, outLen / 2)
			push(new Vector2(v.x - uInX * t, v.y - uInY * t))
			push(new Vector2(v.x + uOutX * t, v.y + uOutY * t))
		}
		// Drop a wrap-around duplicate (fully clamped neighbours meeting at
		// an edge midpoint).
		if (
			result.length > 1 &&
			result[0].x === result[result.length - 1].x &&
			result[0].y === result[result.length - 1].y
		)
			result.pop()
		return new Polygon(...result)
	}

	/**
	 * Fillets every corner — convex and reflex (concave) alike — with a
	 * tangent circular arc of the given `radius`, clamped by half the
	 * shorter adjacent edge (via the tangent distance
	 * `radius / tan(θ/2)`, where `θ` is the smaller angle between the two
	 * edge directions at the vertex, so the effective arc radius shrinks
	 * when clamping engages). The arc centre lies on that angle's bisector:
	 * on the interior side for a convex corner (the arc cuts material away)
	 * and on the exterior side for a reflex corner (the arc adds material
	 * into the notch). Each arc is sampled with `segments` steps per corner
	 * (a number or `{ segments }`), or, when omitted, with
	 * `max(1, ceil(arcLength / generation.grain))` steps. Winding and
	 * traversal order are preserved; collinear and degenerate vertices are
	 * kept as-is, and `radius = 0` returns an unchanged copy.
	 * Negative/NaN/infinite radii and non-positive-integer `segments`
	 * throw. The source polygon is never mutated.
	 */
	fillet(radius: number, segments?: number | { segments?: number }): Polygon {
		assertCornerAmount(radius, 'fillet radius')
		const segmentCount = assertFilletSegments(segments)
		const copy = () => this.array.map((v) => new Vector2(v.x, v.y))
		const points = copy()
		const n = points.length
		if (radius === 0 || n < 3) return new Polygon(...points)
		if (segmentCount === undefined) {
			const grain = generation.grain
			if (typeof grain !== 'number' || !Number.isFinite(grain) || grain <= 0)
				throw new Error('fillet: generation.grain must be a positive finite number')
		}

		const result: Vector2[] = []
		const push = (v: Vector2) => {
			const last = result[result.length - 1]
			if (!last || last.x !== v.x || last.y !== v.y) result.push(v)
		}
		for (let i = 0; i < n; i++) {
			const v = points[i]
			const p = points[(i - 1 + n) % n]
			const next = points[(i + 1) % n]
			const inX = v.x - p.x
			const inY = v.y - p.y
			const outX = next.x - v.x
			const outY = next.y - v.y
			const inLen = Math.hypot(inX, inY)
			const outLen = Math.hypot(outX, outY)
			if (inLen === 0 || outLen === 0) {
				push(new Vector2(v.x, v.y))
				continue
			}
			const uInX = inX / inLen
			const uInY = inY / inLen
			const uOutX = outX / outLen
			const uOutY = outY / outLen
			const cross = uInX * uOutY - uInY * uOutX
			// Straight/spiked vertex: keep unchanged. Reflex (concave)
			// vertices are filleted too — see the centre construction below.
			if (Math.abs(cross) < 1e-12) {
				push(new Vector2(v.x, v.y))
				continue
			}
			// Smaller angle between the vectors toward prev and toward next.
			// For a convex vertex this is the interior angle; for a reflex
			// vertex it is the exterior angle of the notch. Either way the
			// tangent distance / arc radius formulas below use this angle,
			// and the bisector direction (toward prev + toward next) points
			// into the interior for convex corners and into the notch for
			// reflex corners — exactly where the arc centre belongs.
			const toPrevX = -uInX
			const toPrevY = -uInY
			const dotToNeighbours = Math.min(1, Math.max(-1, toPrevX * uOutX + toPrevY * uOutY))
			const theta = Math.acos(dotToNeighbours)
			if (!(theta > 0) || !(theta < Math.PI)) {
				push(new Vector2(v.x, v.y))
				continue
			}
			const halfTheta = theta / 2
			const tangent = Math.min(radius / Math.tan(halfTheta), inLen / 2, outLen / 2)
			if (!(tangent > 0)) {
				push(new Vector2(v.x, v.y))
				continue
			}
			const arcRadius = tangent * Math.tan(halfTheta)
			const t1 = new Vector2(v.x - uInX * tangent, v.y - uInY * tangent)
			const t2 = new Vector2(v.x + uOutX * tangent, v.y + uOutY * tangent)
			// Centre on the bisector of the smaller angle at V (interior side
			// for convex corners, notch/exterior side for reflex corners),
			// at arcRadius / sin(θ/2) from V. The tangent points subtend the
			// minor arc (angle π − θ) at the centre, so the normalised delta
			// sweep below traces the arc facing V in both cases.
			let bisX = toPrevX + uOutX
			let bisY = toPrevY + uOutY
			const bisLen = Math.hypot(bisX, bisY)
			if (bisLen === 0) {
				push(new Vector2(v.x, v.y))
				continue
			}
			bisX /= bisLen
			bisY /= bisLen
			const centreDist = arcRadius / Math.sin(halfTheta)
			const cx = v.x + bisX * centreDist
			const cy = v.y + bisY * centreDist
			const startAngle = Math.atan2(t1.y - cy, t1.x - cx)
			const endAngle = Math.atan2(t2.y - cy, t2.x - cx)
			let delta = endAngle - startAngle
			while (delta > Math.PI) delta -= 2 * Math.PI
			while (delta <= -Math.PI) delta += 2 * Math.PI
			const sweep = Math.abs(delta)
			const steps = resolveSegmentCount({
				explicit: segmentCount,
				grainEstimate: Math.max(1, Math.ceil((arcRadius * sweep) / generation.grain)),
				structuralMinimum: 1,
				sweepAngle: sweep,
				curvatureRadius: arcRadius,
				referenceLength: arcRadius * sweep,
				minChordRadius: arcRadius,
			})
			for (let s = 0; s <= steps; s++) {
				// Emit the exact tangent points at arc ends (avoids trig drift
				// putting endpoints a hair outside the edge segment).
				if (s === 0) push(new Vector2(t1.x, t1.y))
				else if (s === steps) push(new Vector2(t2.x, t2.y))
				else {
					const a = startAngle + (delta * s) / steps
					push(new Vector2(cx + arcRadius * Math.cos(a), cy + arcRadius * Math.sin(a)))
				}
			}
		}
		if (
			result.length > 1 &&
			result[0].x === result[result.length - 1].x &&
			result[0].y === result[result.length - 1].y
		)
			result.pop()
		return new Polygon(...result)
	}
}

// Concrete Polygon implementation
@assert.integrity({
	async 'No intersections'() {
		// Grid-accelerated proper-crossing check (see helpers above) instead
		// of an awaited all-pairs backend loop, which starves the event loop
		// on very large polygons. Touching edges do not count.
		const edges = edgesOf2(this.array)
		if (anyProperCrossing2(edges, edges, true)) return false
	},
})
export class Polygon extends APolygon {
	public array: Vector2[]
	constructor(...array: Vector2[]) {
		super()
		this.array = array
	}
	/**
	 * Creates a polygon from individual coordinates
	 */
	static fromCoords(...coords: [number, number][]): Polygon {
		return new Polygon(...coords.map(([x, y]) => new Vector2(x, y)))
	}

	/**
	 * Creates a polygon from a flat array of numbers [x1, y1, x2, y2, ...]
	 */
	static fromFlat(coords: number[]): Polygon {
		const vertices: Vector2[] = []
		for (let i = 0; i < coords.length; i += 2) {
			vertices.push(new Vector2(coords[i], coords[i + 1]))
		}
		return new Polygon(...vertices)
	}
}

// Intermediate Polygon that computes when accessing array
export abstract class IntermediatePolygon extends APolygon {
	protected abstract toPolygon(): Vector2[]

	@cached
	get array() {
		return this.toPolygon()
	}
}

// Abstract base class for Shape
export abstract class AShape {
	abstract readonly polygon: APolygon
	abstract readonly holes: APolygon[]

	/**
	 * Maps each vertex through a transformation function, preserving shape structure
	 */
	mapVertex(fn: (vertex: Vector2) => Vector2): Shape {
		return new Shape(
			this.polygon.mapVertex(fn),
			this.holes.map((hole) => hole.mapVertex(fn))
		)
	}

	triangulate(winding: 'ccw' | 'cw' = 'ccw'): MaybePromise<Surface> {
		return triangulate(this, winding)
	}
}

// Concrete Shape implementation
@assert.integrity({
	async 'All holes in polygon'() {
		const outer = [...this.polygon]
		return this.holes.every((hole) => ringInsideOrOn2([...hole], outer))
	},
	async 'Distinct holes'() {
		// Holes may touch each other at a boundary point; only overlapping
		// interiors are invalid.
		for (let i = 0; i < this.holes.length; i++)
			for (let j = i + 1; j < this.holes.length; j++)
				if (ringsOverlapInterior2([...this.holes[i]], [...this.holes[j]])) return false
		return true
	},
})
export class Shape extends AShape {
	/**
	 * @param polygon CCW positive polygon
	 * @param holes CW negative polygons
	 */
	constructor(
		public readonly polygon: APolygon,
		public readonly holes: APolygon[] = []
	) {
		super()
	}
}

// Intermediate Shape that computes when accessing polygon/holes
export abstract class IntermediateShape extends AShape {
	protected abstract toShape(): { polygon: APolygon; holes: APolygon[] }
	private _shape: { polygon: APolygon; holes: APolygon[] } | undefined

	@cached
	get polygon() {
		if (!this._shape) this._shape = this.toShape()
		return this._shape.polygon
	}

	@cached
	get holes() {
		if (!this._shape) this._shape = this.toShape()
		return this._shape.holes
	}
}

// Abstract base class for Contour
export abstract class AContour extends ArraySim<Shape>() {
	/**
	 * Creates a contour from a single polygon
	 */
	static from(polygon: APolygon): Contour
	static from(vertices: Vector2[]): Contour
	static from(polygonOrVertices: APolygon | Vector2[]): Contour {
		return new Contour(
			new Shape(
				polygonOrVertices instanceof APolygon
					? polygonOrVertices
					: new Polygon(...polygonOrVertices)
			)
		)
	}

	/**
	 * Maps each vertex through a transformation function, preserving shape structure
	 */
	mapVertex(fn: (vertex: Vector2) => Vector2): Contour {
		return new Contour(...this.map((shape) => shape.mapVertex(fn)))
	}

	/**
	 * Smooths every shape's outer polygon and holes with Chaikin corner
	 * cutting (see `APolygon.smooth`), preserving shape/hole counts,
	 * winding and hole containment. The source contour is never mutated.
	 * A shape whose smoothed hole would leave its smoothed outer polygon
	 * (e.g. smoothing cut away a thin wall) keeps copies of its source
	 * rings instead, so the result stays valid for triangulation.
	 */
	smooth(iterations: number): Contour {
		assertSmoothIterations(iterations)
		return new Contour(
			...this.map((shape) => transformShapeRings(shape, (ring) => ring.smooth(iterations)))
		)
	}

	/**
	 * Simplifies every shape's outer polygon and holes with Douglas-Peucker
	 * (see `APolygon.simplify`), preserving shape/hole counts, winding and
	 * hole containment. The source contour is never mutated. A shape whose
	 * simplified hole would leave its simplified outer polygon (e.g. a
	 * shallow protrusion holding the hole was removed) keeps copies of its
	 * source rings instead, so the result stays valid for triangulation.
	 */
	simplify(tolerance: number): Contour {
		assertSimplifyTolerance(tolerance)
		return new Contour(
			...this.map((shape) => transformShapeRings(shape, (ring) => ring.simplify(tolerance)))
		)
	}

	/**
	 * Fillets every shape's outer polygon and holes (see
	 * `APolygon.fillet`), preserving shape/hole counts, winding and hole
	 * containment. The source contour is never mutated. A shape whose
	 * filleted hole would leave its filleted outer polygon keeps copies of
	 * its source rings instead, so the result stays valid for triangulation.
	 */
	fillet(radius: number, segments?: number | { segments?: number }): Contour {
		assertCornerAmount(radius, 'fillet radius')
		assertFilletSegments(segments)
		return new Contour(
			...this.map((shape) => transformShapeRings(shape, (ring) => ring.fillet(radius, segments)))
		)
	}

	/**
	 * Chamfers every shape's outer polygon and holes (see
	 * `APolygon.chamfer`), preserving shape/hole counts, winding and hole
	 * containment. The source contour is never mutated. A shape whose
	 * chamfered hole would leave its chamfered outer polygon keeps copies
	 * of its source rings instead, so the result stays valid for
	 * triangulation.
	 */
	chamfer(distance: number): Contour {
		assertCornerAmount(distance, 'chamfer distance')
		return new Contour(
			...this.map((shape) => transformShapeRings(shape, (ring) => ring.chamfer(distance)))
		)
	}

	/**
	 * Returns a flat array of all polygons (main polygons and holes) for extrusion operations
	 * Each polygon can be extruded individually
	 */
	get flatPolygons(): APolygon[] {
		const polygons: APolygon[] = []
		for (const shape of this) {
			polygons.push(shape.polygon)
			polygons.push(...shape.holes)
		}
		return polygons
	}

	// Transformation methods that create MatrixedContour instances
	transform(matrix: Matrix3): AContour {
		return new MatrixedContour(this, matrix)
	}

	translate(t: Vector2): AContour {
		const translationMatrix = new Matrix3(1, 0, t.x, 0, 1, t.y, 0, 0, 1)
		return this.transform(translationMatrix)
	}

	scale(s: number | Vector2): AContour {
		const scaleVector = typeof s === 'number' ? new Vector2(s, s) : s
		const scaleMatrix = new Matrix3(scaleVector.x, 0, 0, 0, scaleVector.y, 0, 0, 0, 1)
		return this.transform(scaleMatrix)
	}

	rotate(angle: number): AContour {
		const cos = Math.cos(angle)
		const sin = Math.sin(angle)
		const rotationMatrix = new Matrix3(cos, -sin, 0, sin, cos, 0, 0, 0, 1)
		return this.transform(rotationMatrix)
	}

	/**
	 * Reflect across the line through `origin` (default origin) in direction
	 * `axis`, reversing each polygon's vertex order so winding is restored
	 * (outer CCW, holes CW). Source polygon arrays are not mutated.
	 */
	mirror(axis: Vector2, origin: Vector2 = new Vector2(0, 0)): Contour {
		if (![...axis].every(Number.isFinite))
			throw new Error('Mirror axis must have finite components')
		if (![...origin].every(Number.isFinite))
			throw new Error('Mirror origin must have finite components')
		const scale = Math.max(Math.abs(axis[0]), Math.abs(axis[1]))
		if (scale === 0) throw new Error('Mirror axis must be a non-zero vector')
		const scaledX = axis[0] / scale
		const scaledY = axis[1] / scale
		const length = Math.hypot(scaledX, scaledY)
		const ux = scaledX / length
		const uy = scaledY / length
		// Unit normal perpendicular to the axis line direction.
		const nx = -uy
		const ny = ux
		const reflectVertex = (v: Vector2): Vector2 => {
			const dx = v.x - origin.x
			const dy = v.y - origin.y
			const d = dx * nx + dy * ny
			return new Vector2(v.x - 2 * d * nx, v.y - 2 * d * ny)
		}
		const mirrorPolygon = (polygon: APolygon): Polygon => {
			const reflected = polygon.mapVertex(reflectVertex)
			// Copy before reversing: APolygon.reversed mutates its source array.
			return new Polygon(...[...reflected.array].reverse())
		}
		return new Contour(
			...this.map(
				(shape) => new Shape(mirrorPolygon(shape.polygon), shape.holes.map(mirrorPolygon))
			)
		)
	}

	union(...others: AContour[]): MaybePromise<AContour> {
		return union2(this, ...others)
	}

	private combineContourCopies(copies: AContour[]): MaybePromise<AContour> {
		if (copies.length === 1) return this
		return union2(copies[0], ...copies.slice(1))
	}

	/** Place `count` copies at offsets `i·step`; `count = 1` returns this contour unchanged. */
	linearArray(count: number, step: Vector2 | readonly [number, number]): MaybePromise<AContour> {
		assertContourPatternCount(count)
		const [sx, sy] = contourVectorComponents(step, 'step')
		if (count === 1) return this
		const copies: AContour[] = []
		for (let i = 0; i < count; i++)
			copies.push(i === 0 ? this : this.translate(new Vector2(i * sx, i * sy)))
		return this.combineContourCopies(copies)
	}

	/** Place copies on a 2D grid within `counts`, spaced by `spacing` per axis. */
	gridArray(
		counts: Vector2 | readonly [number, number],
		spacing: Vector2 | readonly [number, number]
	): MaybePromise<AContour> {
		const [cx, cy] = contourVectorComponents(counts, 'counts').map((c, i) =>
			assertContourPatternCount(c, `counts[${i}]`)
		) as [number, number]
		const [sx, sy] = contourVectorComponents(spacing, 'spacing')
		if (cx === 1 && cy === 1) return this
		const copies: AContour[] = []
		for (let ix = 0; ix < cx; ix++)
			for (let iy = 0; iy < cy; iy++) {
				if (ix === 0 && iy === 0) copies.push(this)
				else copies.push(this.translate(new Vector2(ix * sx, iy * sy)))
			}
		return this.combineContourCopies(copies)
	}

	/**
	 * Rotate `count` copies around `center` (default origin).
	 * A full turn (default `angle = 2π`) spaces copies by
	 * `angle / count`; an explicit partial angle spaces copies
	 * from 0 to `angle` inclusive.
	 */
	circularArray(
		count: number,
		options: ContourCircularArrayOptions | number = {}
	): MaybePromise<AContour> {
		assertContourPatternCount(count)
		const opts: ContourCircularArrayOptions =
			typeof options === 'number' ? { angle: options } : options
		const center = contourVectorComponents(opts.center ?? new Vector2(0, 0), 'center')
		const angle = opts.angle ?? 2 * Math.PI
		if (!Number.isFinite(angle)) throw new Error(`angle must be finite (got ${angle})`)
		if (count === 1) return this
		const isFullTurn = opts.angle === undefined || Math.abs(angle) === 2 * Math.PI
		const copies: AContour[] = []
		for (let i = 0; i < count; i++) {
			if (i === 0) {
				copies.push(this)
				continue
			}
			const a = isFullTurn ? (i * angle) / count : (i * angle) / (count - 1)
			copies.push(
				this.translate(new Vector2(-center[0], -center[1]))
					.rotate(a)
					.translate(new Vector2(center[0], center[1]))
			)
		}
		return this.combineContourCopies(copies)
	}
	intersect(...others: AContour[]): MaybePromise<AContour> {
		return intersect2(this, ...others)
	}
	hull(...others: AContour[]): MaybePromise<AContour> {
		return hull2(this, ...others)
	}
	subtract(other: AContour): MaybePromise<AContour> {
		return subtract2(this, other)
	}
	offset(delta: number): MaybePromise<AContour> {
		return offset2(this, delta)
	}
	subtractFrom(other: AContour): MaybePromise<AContour> {
		return subtract2(other, this)
	}
	triangulate(winding?: 'ccw' | 'cw'): MaybePromise<Surface> {
		return maybeAwait(
			this.map((shape) => shape.triangulate(winding)),
			(surfaces) => surfaces.flat()
		)
	}
}

// Concrete Contour implementation
@assert.integrity({
	'Distinct shapes': function () {
		// Shapes may touch at a boundary point (e.g. two touching solids
		// sectioned by a plane); only overlapping interiors are invalid.
		const polygons = this.map((s) => [...s.polygon])
		for (let i = 0; i < polygons.length; i++)
			for (let j = i + 1; j < polygons.length; j++)
				if (ringsOverlapInterior2(polygons[i], polygons[j])) return false
		return true
	},
})
export class Contour extends AContour {
	public array: Shape[]
	constructor(...array: Shape[]) {
		super()
		this.array = array
	}

	/**
	 * Creates a contour from a single polygon
	 */
	static from(polygon: APolygon): Contour
	static from(vertices: Vector2[]): Contour
	static from(polygonOrVertices: APolygon | Vector2[]): Contour {
		return new Contour(
			new Shape(
				polygonOrVertices instanceof APolygon
					? polygonOrVertices
					: new Polygon(...polygonOrVertices)
			)
		)
	}

	/**
	 * Maps each vertex through a transformation function, preserving shape structure
	 */
	mapVertex(fn: (vertex: Vector2) => Vector2): Contour {
		return new Contour(...this.map((shape) => shape.mapVertex(fn)))
	}

	/**
	 * Returns a flat array of all polygons (main polygons and holes) for extrusion operations
	 * Each polygon can be extruded individually
	 */
	get flatPolygons(): APolygon[] {
		const polygons: APolygon[] = []
		for (const shape of this) {
			polygons.push(shape.polygon)
			polygons.push(...shape.holes)
		}
		return polygons
	}
}

// Intermediate Contour that computes when accessing array
export abstract class IntermediateContour extends AContour {
	protected abstract toContour(): Shape[]

	@cached
	get array() {
		return this.toContour()
	}
}

markComputedMethod(AShape.prototype, 'mapVertex')
markComputedMethod(AShape.prototype, 'triangulate', { returns: 'value' })

markComputedMethod(APolygon.prototype, 'smooth')
markComputedMethod(APolygon.prototype, 'simplify')
markComputedMethod(APolygon.prototype, 'fillet')
markComputedMethod(APolygon.prototype, 'chamfer')

markComputedMethod(AContour.prototype, 'mapVertex')
markComputedMethod(AContour.prototype, 'smooth')
markComputedMethod(AContour.prototype, 'simplify')
markComputedMethod(AContour.prototype, 'fillet')
markComputedMethod(AContour.prototype, 'chamfer')
markComputedMethod(AContour.prototype, 'transform')
markComputedMethod(AContour.prototype, 'translate')
markComputedMethod(AContour.prototype, 'scale')
markComputedMethod(AContour.prototype, 'rotate')
markComputedMethod(AContour.prototype, 'mirror')
markComputedMethod(AContour.prototype, 'union')
markComputedMethod(AContour.prototype, 'linearArray')
markComputedMethod(AContour.prototype, 'gridArray')
markComputedMethod(AContour.prototype, 'circularArray')
markComputedMethod(AContour.prototype, 'intersect')
markComputedMethod(AContour.prototype, 'hull')
markComputedMethod(AContour.prototype, 'subtract')
markComputedMethod(AContour.prototype, 'offset')
markComputedMethod(AContour.prototype, 'subtractFrom')
markComputedMethod(AContour.prototype, 'triangulate', { returns: 'value' })

export { Polygon as PolygonBase, Shape as ShapeBase, Contour as ContourBase }

// Internal MatrixedContour class - not exported
class MatrixedContour extends IntermediateContour {
	private matrix: Matrix3

	constructor(
		private readonly sourceContour: AContour,
		matrix: Matrix3 = new Matrix3(1, 0, 0, 0, 1, 0, 0, 0, 1)
	) {
		super()
		this.matrix = matrix
	}

	protected toContour(): Shape[] {
		return this.sourceContour.mapVertex((v) => this.applyMatrix(v)).array
	}

	private applyMatrix(v: Vector2): Vector2 {
		// Apply 3x3 transformation matrix to 2D vector
		// Treat the vector as homogeneous coordinates [x, y, 1]
		const x = v.x * this.matrix.m(0, 0) + v.y * this.matrix.m(0, 1) + this.matrix.m(0, 2)
		const y = v.x * this.matrix.m(1, 0) + v.y * this.matrix.m(1, 1) + this.matrix.m(1, 2)
		const w = v.x * this.matrix.m(2, 0) + v.y * this.matrix.m(2, 1) + this.matrix.m(2, 2)

		// Perspective divide if w != 1
		if (w !== 1 && w !== 0) {
			return new Vector2(x / w, y / w)
		}
		return new Vector2(x, y)
	}

	// Override transformation methods to work with existing matrix
	override transform(matrix: Matrix3): AContour {
		return new MatrixedContour(this.sourceContour, this.multiplyMatrix(matrix))
	}

	private multiplyMatrix(other: Matrix3): Matrix3 {
		const result = new Matrix3(0, 0, 0, 0, 0, 0, 0, 0, 0)
		for (let i = 0; i < 3; i++) {
			for (let j = 0; j < 3; j++) {
				let sum = 0
				for (let k = 0; k < 3; k++) {
					sum += other.m(i, k) * this.matrix.m(k, j)
				}
				result[i * 3 + j] = sum
			}
		}
		return result
	}
}
