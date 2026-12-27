import { MAX_CURVE_SEGMENTS } from './curves'
import { generation } from './globals'
import { activeControl } from './tessellation'
import di from './ts/di'
import { Vector2 } from './types/bunches'
import { Contour, IntermediateContour, Polygon, Shape } from './types/contour'
import type { AContour } from './types/contour'

const { union2 } = di()

export interface TextContourOptions {
	/** TTF/OTF font bytes supplied by the caller (they must be licensed to use the font). */
	font: ArrayBuffer | Uint8Array
	/** Em size in output units (default 1). */
	size?: number
	/** Horizontal alignment of the line advance (default 'left'). */
	align?: 'left' | 'center' | 'right'
}

export type Pt = { x: number; y: number }
type GlyphCommand = {
	type: string
	x?: number
	y?: number
	x1?: number
	y1?: number
	x2?: number
	y2?: number
}

const mid = (a: Pt, b: Pt): Pt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
const dist = (a: Pt, b: Pt) => Math.hypot(b.x - a.x, b.y - a.y)

function quadAt(p0: Pt, p1: Pt, p2: Pt, t: number): Pt {
	const u = 1 - t
	return {
		x: u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x,
		y: u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y,
	}
}

function cubicAt(p0: Pt, p1: Pt, p2: Pt, p3: Pt, t: number): Pt {
	const u = 1 - t
	return {
		x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
		y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
	}
}

// Effective flattening controls for one build pass. Disabled controls are 0.
// `grain` is the legacy grain step (possibly loosened with the rest of the
// controls when the global MAX_CURVE_SEGMENTS budget requires it).
type FlattenControls = {
	grain: number
	tolerance: number
	angleTolerance: number
	maxEdgeLength: number
	minEdgeLength: number
}

function sampleQuad(p0: Pt, p1: Pt, p2: Pt, count: number): Pt[] {
	const out: Pt[] = []
	for (let i = 0; i <= count; i++) out.push(quadAt(p0, p1, p2, i / count))
	return out
}

function sampleCubic(p0: Pt, p1: Pt, p2: Pt, p3: Pt, count: number): Pt[] {
	const out: Pt[] = []
	for (let i = 0; i <= count; i++) out.push(cubicAt(p0, p1, p2, p3, i / count))
	return out
}

// Number of line segments needed so a straight run's chords stay within
// maxEdgeLength (1 when disabled or already short enough).
function lineSegmentCount(from: Pt, to: Pt, maxEdgeLength: number): number {
	if (!(maxEdgeLength > 0)) return 1
	const length = dist(from, to)
	if (!(length > maxEdgeLength)) return 1
	return Math.max(1, Math.min(MAX_CURVE_SEGMENTS, Math.ceil(length / maxEdgeLength)))
}

type CurveTangents = {
	/** True tangent direction at the curve start. */
	start?: { x: number; y: number }
	/** True tangent direction at the curve end. */
	end?: { x: number; y: number }
}

function angleBetween(ax: number, ay: number, bx: number, by: number): number {
	const la = Math.hypot(ax, ay)
	const lb = Math.hypot(bx, by)
	if (!(la > 0) || !(lb > 0)) return 0
	const cos = Math.min(1, Math.max(-1, (ax * bx + ay * by) / (la * lb)))
	return Math.acos(cos)
}

// Resolve a glyph Bézier command's segment count from the active controls,
// mirroring curves.ts: tolerance/angleTolerance raise the count (verified
// against the sampled curve), maxEdgeLength raises it to its own requirement
// and floors the minEdgeLength cap, and minEdgeLength caps it down to the
// structural minimum. Disabled controls leave the grain-derived count alone.
// With angleTolerance active, the first/last chords are additionally kept
// within half the tolerance of the true endpoint tangents so smooth joins
// between adjacent glyph commands stay within angleTolerance as well.
function curveSegmentCount(
	sample: (total: number) => Pt[],
	initial: number,
	controls: FlattenControls,
	structuralMinimum = 1,
	tangents: CurveTangents = {}
): number {
	const tolerance = controls.tolerance
	const angleTolerance = controls.angleTolerance
	let total = Math.max(structuralMinimum, Math.min(MAX_CURVE_SEGMENTS, initial))
	if (tolerance > 0 || angleTolerance > 0) {
		while (total < MAX_CURVE_SEGMENTS) {
			const coarse = sample(total)
			const fine = sample(total * 2)
			const coarseSegs = coarse.length - 1
			const fineSegs = fine.length - 1
			if (coarseSegs < 1 || fineSegs < 1) break
			let ok = true
			if (tolerance > 0) {
				for (let i = 0; i < coarseSegs && ok; i++) {
					const a = coarse[i]
					const b = coarse[i + 1]
					const fineIndex = Math.min(fineSegs, Math.round(((i + 0.5) * fineSegs) / coarseSegs))
					const midPoint = fine[fineIndex]
					const deviation = Math.hypot(midPoint.x - (a.x + b.x) / 2, midPoint.y - (a.y + b.y) / 2)
					if (deviation > tolerance) ok = false
				}
			}
			if (ok && angleTolerance > 0) {
				for (let i = 0; i + 2 < coarse.length; i++) {
					const a = coarse[i]
					const b = coarse[i + 1]
					const c = coarse[i + 2]
					if (angleBetween(b.x - a.x, b.y - a.y, c.x - b.x, c.y - b.y) > angleTolerance) {
						ok = false
						break
					}
				}
				const half = angleTolerance / 2
				if (ok && tangents.start) {
					const p0 = coarse[0]
					const p1 = coarse[1]
					if (angleBetween(p1.x - p0.x, p1.y - p0.y, tangents.start.x, tangents.start.y) > half)
						ok = false
				}
				if (ok && tangents.end) {
					const pn = coarse[coarse.length - 1]
					const pn1 = coarse[coarse.length - 2]
					if (angleBetween(pn.x - pn1.x, pn.y - pn1.y, tangents.end.x, tangents.end.y) > half)
						ok = false
				}
			}
			if (ok) break
			total = Math.min(MAX_CURVE_SEGMENTS, total * 2)
		}
	}
	const longestChord = (count: number): number => {
		const pts = sample(count)
		let longest = 0
		for (let i = 0; i + 1 < pts.length; i++) longest = Math.max(longest, dist(pts[i], pts[i + 1]))
		return longest
	}
	const refineForMax = (start: number, maxEdge: number): number => {
		let count = Math.max(structuralMinimum, start)
		for (let guard = 0; guard < 1000 && count < MAX_CURVE_SEGMENTS; guard++) {
			const longest = longestChord(count)
			if (longest <= maxEdge) break
			let next = Math.ceil((count * longest) / maxEdge)
			if (next <= count) next = count + 1
			count = Math.min(MAX_CURVE_SEGMENTS, next)
		}
		return count
	}
	const maxEdge = controls.maxEdgeLength
	let requiredByMax = 0
	if (maxEdge > 0) {
		requiredByMax = refineForMax(structuralMinimum, maxEdge)
		total = refineForMax(Math.max(total, requiredByMax), maxEdge)
		if (!(total > requiredByMax && longestChord(total) <= maxEdge)) requiredByMax = total
	}
	const minEdge = controls.minEdgeLength
	const minFloor = Math.max(structuralMinimum, requiredByMax)
	if (minEdge > 0) {
		for (let guard = 0; guard < 1000 && total > minFloor; guard++) {
			const pts = sample(total)
			let shortest = Number.POSITIVE_INFINITY
			for (let i = 0; i + 1 < pts.length; i++)
				shortest = Math.min(shortest, dist(pts[i], pts[i + 1]))
			if (shortest >= minEdge) break
			let next = Math.floor((total * shortest) / minEdge)
			if (next >= total) next = total - 1
			total = Math.max(minFloor, next)
		}
	}
	return Math.max(total, structuralMinimum)
}

function ringArea(ring: Pt[]): number {
	let twice = 0
	for (let i = 0; i < ring.length; i++) {
		const a = ring[i]
		const b = ring[(i + 1) % ring.length]
		twice += a.x * b.y - b.x * a.y
	}
	return twice / 2
}

// Even-odd point-in-polygon (boundary counts as outside).
function pointInRing(point: Pt, ring: Pt[]): boolean {
	let inside = false
	for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
		const a = ring[i]
		const b = ring[j]
		if (a.y > point.y !== b.y > point.y) {
			const x = ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x
			if (point.x < x) inside = !inside
		}
	}
	return inside
}

function cross(a: Pt, b: Pt, c: Pt): number {
	return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
}

function onSegment(p: Pt, a: Pt, b: Pt): boolean {
	return (
		cross(a, b, p) === 0 &&
		p.x >= Math.min(a.x, b.x) &&
		p.x <= Math.max(a.x, b.x) &&
		p.y >= Math.min(a.y, b.y) &&
		p.y <= Math.max(a.y, b.y)
	)
}

// Any intersection (proper crossing or touching/collinear overlap) between
// segments a1-a2 and b1-b2.
function segmentsIntersect(a1: Pt, a2: Pt, b1: Pt, b2: Pt): boolean {
	const d1 = cross(b1, b2, a1)
	const d2 = cross(b1, b2, a2)
	const d3 = cross(a1, a2, b1)
	const d4 = cross(a1, a2, b2)
	if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0)))
		return true
	return (
		(d1 === 0 && onSegment(a1, b1, b2)) ||
		(d2 === 0 && onSegment(a2, b1, b2)) ||
		(d3 === 0 && onSegment(b1, a1, a2)) ||
		(d4 === 0 && onSegment(b2, a1, a2))
	)
}

function edgesOf(ring: Pt[]): { a: Pt; b: Pt }[] {
	return ring.map((point, i) => ({ a: point, b: ring[(i + 1) % ring.length] }))
}

// Edge-pair intersection test accelerated with a uniform grid over `bSegs`
// (targeting roughly one edge per cell), so large flattened rings stay
// near-linear instead of quadratic. Edges spanning many cells are kept in a
// separate always-tested list.
function anyEdgePairIntersects(
	aSegs: readonly { a: Pt; b: Pt }[],
	bSegs: readonly { a: Pt; b: Pt }[],
	self = false,
	intersects: (a1: Pt, a2: Pt, b1: Pt, b2: Pt) => boolean = segmentsIntersect
): boolean {
	if (aSegs.length === 0 || bSegs.length === 0) return false
	let minX = Number.POSITIVE_INFINITY
	let minY = Number.POSITIVE_INFINITY
	let maxX = Number.NEGATIVE_INFINITY
	let maxY = Number.NEGATIVE_INFINITY
	for (const seg of bSegs) {
		minX = Math.min(minX, seg.a.x, seg.b.x)
		minY = Math.min(minY, seg.a.y, seg.b.y)
		maxX = Math.max(maxX, seg.a.x, seg.b.x)
		maxY = Math.max(maxY, seg.a.y, seg.b.y)
	}
	const span = Math.max(maxX - minX, maxY - minY)
	const cell = span > 0 ? span / Math.max(1, Math.ceil(Math.sqrt(bSegs.length))) : 1
	const cellRange = (seg: { a: Pt; b: Pt }) => ({
		x0: Math.floor((Math.min(seg.a.x, seg.b.x) - minX) / cell),
		x1: Math.floor((Math.max(seg.a.x, seg.b.x) - minX) / cell),
		y0: Math.floor((Math.min(seg.a.y, seg.b.y) - minY) / cell),
		y1: Math.floor((Math.max(seg.a.y, seg.b.y) - minY) / cell),
	})
	const grid = new Map<string, number[]>()
	const large: number[] = []
	bSegs.forEach((seg, j) => {
		const r = cellRange(seg)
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
	const n = bSegs.length
	for (let i = 0; i < aSegs.length; i++) {
		const segA = aSegs[i]
		const candidates = new Set<number>(large)
		const r = cellRange(segA)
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
				const adjacent = j === i + 1 || (i === 0 && j === n - 1)
				if (adjacent) continue
			}
			const segB = bSegs[j]
			if (intersects(segA.a, segA.b, segB.a, segB.b)) return true
		}
	}
	return false
}

// True when non-adjacent edges of the ring cross or touch (self-intersecting
// or self-touching outline, e.g. a bowtie).
function ringSelfIntersects(ring: Pt[]): boolean {
	return anyEdgePairIntersects(edgesOf(ring), edgesOf(ring), true)
}

// Proper crossing only: the segments meet at a point interior to both
// (touching at endpoints or collinear overlap does not count).
function segmentsProperlyCross(a1: Pt, a2: Pt, b1: Pt, b2: Pt): boolean {
	const d1 = cross(b1, b2, a1)
	const d2 = cross(b1, b2, a2)
	const d3 = cross(a1, a2, b1)
	const d4 = cross(a1, a2, b2)
	return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))
}

function ringsProperlyCross(a: Pt[], b: Pt[]): boolean {
	return anyEdgePairIntersects(edgesOf(a), edgesOf(b), false, segmentsProperlyCross)
}

function pointInOrOnRing(point: Pt, ring: Pt[]): boolean {
	for (let i = 0, j = ring.length - 1; i < ring.length; j = i++)
		if (onSegment(point, ring[j], ring[i])) return true
	return pointInRing(point, ring)
}

/**
 * True when `ring` is contained in `outer` allowing self-touching counters:
 * no proper edge crossings, and vertices inside-or-on the outer boundary.
 * Touches (a counter vertex on the outer edge, a shared boundary stretch)
 * still count as contained, but a coincident boundary is not a containment:
 * at least one vertex or edge-midpoint probe must lie strictly inside, so
 * duplicate/retraced identical loops cannot contain each other. Genuinely
 * crossing/overlapping rings stay outers for the boolean union to resolve.
 */
function containedRing(ring: Pt[], outer: Pt[]): boolean {
	if (ring.length < 3 || outer.length < 3) return false
	if (ringsProperlyCross(ring, outer)) return false
	// Checking every vertex is O(|ring| * |outer|); for very large flattened
	// rings the no-proper-crossing result plus sampled probes decides
	// containment (a connected ring can only escape proper-crossing-free by
	// passing exactly through a boundary vertex, which the samples plus
	// small-ring full checks cover in practice).
	const full = ring.length * outer.length <= 4_000_000
	const indices = full
		? ring.map((_, i) => i)
		: [...new Set([0, Math.floor(ring.length / 2), ring.length - 1])]
	if (!indices.every((i) => pointInOrOnRing(ring[i], outer))) return false
	// Strictly-inside probe over vertices and edge midpoints excludes a ring
	// coinciding with `outer` while still accepting counters that share
	// boundary points or stretches (their chords/midpoints fall inside).
	return indices.some((i) => {
		const midpoint = mid(ring[i], ring[(i + 1) % ring.length])
		return (
			(!pointOnRing(ring[i], outer) && pointInRing(ring[i], outer)) ||
			(!pointOnRing(midpoint, outer) && pointInRing(midpoint, outer))
		)
	})
}

function pointOnRing(point: Pt, ring: Pt[]): boolean {
	for (let i = 0, j = ring.length - 1; i < ring.length; j = i++)
		if (onSegment(point, ring[j], ring[i])) return true
	return false
}

// Canonical identity of a ring's boundary: anchored at its lexicographically
// smallest vertex and choosing the lexicographically smaller traversal
// direction, so rotated or reversed copies of the same loop share a key.
function canonicalRingKey(ring: readonly Pt[]): string {
	const n = ring.length
	let minIndex = 0
	for (let i = 1; i < n; i++) {
		const a = ring[i]
		const b = ring[minIndex]
		if (a.x < b.x || (a.x === b.x && a.y < b.y)) minIndex = i
	}
	const keyFrom = (start: number, step: 1 | -1) => {
		let key = ''
		for (let k = 0; k < n; k++) {
			const p = ring[(start + step * k + (step < 0 ? n : 0)) % n]
			key += `${p.x},${p.y};`
		}
		return key
	}
	let best = ''
	for (let start = 0; start < n; start++) {
		const p = ring[start]
		const min = ring[minIndex]
		if (p.x !== min.x || p.y !== min.y) continue
		for (const key of [keyFrom(start, 1), keyFrom(start, -1)]) if (!best || key < best) best = key
	}
	return best
}

// Build via the backing array rather than spreading: a ring capped at
// MAX_CURVE_SEGMENTS vertices can exceed spread-argument limits.
function polygonFrom(ring: readonly Pt[]): Polygon {
	const polygon = new Polygon()
	polygon.array = ring.map((p) => new Vector2(p.x, p.y))
	return polygon
}

// Rebuild a concrete Contour from a lazy intermediate (backend) contour,
// enforcing CCW outers / CW holes and dropping degenerate post-clip rings.
// Concrete contours pass through unchanged.
function materializeContour(contour: AContour): AContour {
	if (!(contour instanceof IntermediateContour)) return contour
	const shapes: Shape[] = []
	for (const shape of contour) {
		const outer = [...shape.polygon].map((p) => ({ x: p.x, y: p.y }))
		if (outer.length < 3) continue
		const outerArea = ringArea(outer)
		if (outerArea === 0) continue
		if (outerArea < 0) outer.reverse()
		const holes: Pt[][] = []
		for (const hole of shape.holes) {
			const pts = [...hole].map((p) => ({ x: p.x, y: p.y }))
			if (pts.length < 3) continue
			const area = ringArea(pts)
			if (area === 0) continue
			if (area > 0) pts.reverse()
			holes.push(pts)
		}
		shapes.push(new Shape(polygonFrom(outer), holes.map(polygonFrom)))
	}
	return new Contour(...shapes)
}

// True when a shape's rings cross/touch each other or themselves and so
// cannot be used as-is without boolean normalisation.
function shapeNeedsNormalization(shape: Shape): boolean {
	const outer = [...shape.polygon]
	// Zero-area rings (e.g. collinear outlines) have no usable interior and
	// must go through the clipper (which drops them) rather than the fastpath.
	if (ringArea(outer) === 0) return true
	if (ringSelfIntersects(outer)) return true
	const holes = shape.holes.map((hole) => [...hole])
	for (const hole of holes) {
		if (ringArea(hole) === 0) return true
		if (ringSelfIntersects(hole)) return true
		// Mere touches between outer and hole (self-touching counters) are
		// fine; only proper crossings need boolean resolution.
		if (ringsProperlyCross(outer, hole)) return true
	}
	for (let i = 0; i < holes.length; i++)
		for (let j = i + 1; j < holes.length; j++)
			if (ringsProperlyCross(holes[i], holes[j])) return true
	return false
}

// Split a ring at repeated vertices into simple subloops. A contour traced
// twice in the same winding (repeated vertices) becomes separate identical
// outers that the pairwise set-union fills correctly, instead of being
// erased by the clipper backend's EvenOdd self-union fill.
function splitRingAtRepeatedVertices(ring: Pt[]): Pt[][] {
	if (ring.length < 3) return [ring]
	const loops: Pt[][] = []
	let current: Pt[] = []
	let indexByKey = new Map<string, number>()
	const keyOf = (p: Pt) => `${p.x},${p.y}`
	for (const point of ring) {
		const key = keyOf(point)
		const seenAt = indexByKey.get(key)
		if (seenAt !== undefined) {
			const loop = current.slice(seenAt)
			if (loop.length >= 3) loops.push(loop)
			current = current.slice(0, seenAt + 1)
			indexByKey = new Map(current.map((q, i) => [keyOf(q), i]))
			continue
		}
		indexByKey.set(key, current.length)
		current.push(point)
	}
	if (current.length >= 3) loops.push(current)
	return loops.length > 0 ? loops : [ring]
}

/**
 * Classify one glyph's rings into shapes: a ring is a hole only when it is
 * contained (no proper crossings, vertices inside-or-on with a strictly
 * inside probe; see `containedRing`) inside another ring an odd number of
 * times (even containment depth = outer, odd = counter/hole, depth 2 =
 * island inside a counter). Coincident duplicate loops (e.g. a retraced
 * outer, regardless of start vertex or winding) are suppressed before
 * depth parity so they cannot contain each other or double-count a
 * counter's nesting depth. Overlapping or touching rings are outers and
 * are left for the boolean union. After a ring is assigned as an outer or
 * a hole it is oriented CCW or CW respectively; font outline winding is
 * not relied upon, and zero-signed-area (self-intersecting) rings are kept
 * as outers for the union to normalise rather than dropped here. Exported
 * for testing and for reuse with synthetic ring sets.
 */
export function glyphShapes(rings: readonly Pt[][]): Shape[] {
	if (rings.length === 0) return []
	const seenKeys = new Set<string>()
	const cleaned = rings
		.flatMap((ring) => splitRingAtRepeatedVertices(dedupeRing([...ring])))
		.filter((r) => r.length >= 3)
		.filter((ring) => {
			const key = canonicalRingKey(ring)
			if (seenKeys.has(key)) return false
			seenKeys.add(key)
			return true
		})
	if (cleaned.length === 0) return []
	const containers = cleaned.map((ring, i) =>
		cleaned.map((_, j) => j).filter((j) => j !== i && containedRing(ring, cleaned[j]))
	)
	const depths = containers.map((list) => list.length)
	const shapes: { outerIndex: number; holes: number[] }[] = []
	const shapeByOuter = new Map<number, { outerIndex: number; holes: number[] }>()
	const addOuter = (i: number) => {
		const entry = { outerIndex: i, holes: [] as number[] }
		shapes.push(entry)
		shapeByOuter.set(i, entry)
	}
	cleaned.forEach((_, i) => {
		if (depths[i] % 2 === 0) addOuter(i)
	})
	cleaned.forEach((_, i) => {
		if (depths[i] % 2 === 0) return
		// Parent is the smallest-area strict container one depth level up;
		// unparented holes fall back to being outers (never dropped).
		const parentIndex = containers[i]
			.filter((j) => depths[j] === depths[i] - 1)
			.sort((a, b) => Math.abs(ringArea(cleaned[a])) - Math.abs(ringArea(cleaned[b])))[0]
		if (parentIndex === undefined || !shapeByOuter.has(parentIndex)) addOuter(i)
		else shapeByOuter.get(parentIndex)?.holes.push(i)
	})
	// Orient by assigned role, not containment parity, so fallback outers
	// and zero-area rings get the correct CCW/CW winding.
	const orient = (ring: Pt[], outer: boolean): Pt[] => {
		const area = ringArea(ring)
		if (area === 0 || area > 0 === outer) return ring
		return [...ring].reverse()
	}
	const toPolygon = (ring: Pt[]) => polygonFrom(ring)
	return shapes.map(
		(shape) =>
			new Shape(
				toPolygon(orient(cleaned[shape.outerIndex], true)),
				shape.holes.map((holeIndex) => toPolygon(orient(cleaned[holeIndex], false)))
			)
	)
}

/**
 * Normalise one glyph's shapes through the 2D boolean backend. A single
 * shape whose rings cross/touch each other or themselves is unioned with
 * itself so self-intersecting outlines (e.g. bowties) are normalised
 * instead of passing through untouched, while a single simple shape keeps
 * its exact flattened geometry; several shapes are pairwise unioned.
 * Note the backend self-union uses EvenOdd fill: outlines traced twice in
 * the same winding are split at repeated vertices in `glyphShapes` (into
 * separate outers that set-union fills) rather than relying on fill rules.
 */
export async function unionGlyphShapes(shapes: readonly Shape[]): Promise<AContour> {
	if (shapes.length === 0) return new Contour()
	if (shapes.length === 1 && !shapeNeedsNormalization(shapes[0])) return new Contour(shapes[0])
	const contours = shapes.map((shape) => new Contour(shape))
	if (contours.length === 1)
		return materializeContour((await union2(contours[0], contours[0])) as AContour)
	return materializeContour((await union2(contours[0], ...contours.slice(1))) as AContour)
}

function dedupeRing(points: Pt[]): Pt[] {
	const out: Pt[] = []
	for (const p of points) {
		const last = out[out.length - 1]
		if (!last || last.x !== p.x || last.y !== p.y) out.push(p)
	}
	if (out.length > 1) {
		const first = out[0]
		const last = out[out.length - 1]
		if (first.x === last.x && first.y === last.y) out.pop()
	}
	return out
}

/**
 * Turn one line of text into a 2D contour using caller-supplied TTF/OTF font
 * bytes. Glyphs are laid out left-to-right by font advances plus kerning,
 * scaled so the em equals `size` (default 1), with the baseline at `y = 0`.
 * Outlines are flattened using `generation.grain` plus the active
 * `tolerance`/`angleTolerance`/`maxEdgeLength`/`minEdgeLength` tessellation
 * controls (same semantics as curves.ts: tolerance and angleTolerance raise
 * curve segment counts, maxEdgeLength caps sampled chords on curves and
 * straight runs, and minEdgeLength caps segment counts down to each curve
 * command's structural minimum; maxEdgeLength wins min/max conflicts) and
 * normalised through the 2D boolean backend into non-overlapping shapes (CCW
 * outers, CW holes). When the global `MAX_CURVE_SEGMENTS` budget requires it,
 * the flattening controls adapt upward together so total curve points stay
 * within the cap. The caller is responsible for licensing the font they pass
 * in; no font is bundled. Multi-line text and complex-script shaping are not
 * supported.
 */
export async function textContourBase(
	text: string,
	options: TextContourOptions = {} as TextContourOptions
): Promise<AContour> {
	const fn = 'textContour'
	if (typeof text !== 'string') throw new Error(`${fn}: text must be a string`)
	if (/[\n\r]/.test(text))
		throw new Error(`${fn}: only single-line text is supported (newline found)`)
	const opts = (options ?? {}) as TextContourOptions
	const align = opts.align === undefined ? 'left' : opts.align
	if (align !== 'left' && align !== 'center' && align !== 'right')
		throw new Error(`${fn}: align must be 'left', 'center' or 'right' (got ${String(align)})`)
	const size = opts.size === undefined ? 1 : opts.size
	if (typeof size !== 'number' || !Number.isFinite(size) || size <= 0)
		throw new Error(`${fn}: size must be a positive finite number (got ${String(size)})`)
	const fontBytes = opts.font
	if (!(fontBytes instanceof ArrayBuffer) && !(fontBytes instanceof Uint8Array)) {
		throw new Error(
			`${fn}: options.font is required and must be TTF/OTF font bytes (ArrayBuffer or Uint8Array)`
		)
	}
	const byteLength = fontBytes.byteLength
	if (byteLength === 0)
		throw new Error(`${fn}: options.font is empty; font bytes must be valid TTF/OTF data`)
	const grain = generation.grain
	if (typeof grain !== 'number' || !Number.isFinite(grain) || grain <= 0)
		throw new Error(`${fn}: generation.grain must be a positive finite number`)
	// Active tessellation controls (same semantics as curves.ts). Disabled
	// (non-positive / non-finite) controls are 0.
	const toleranceControl = activeControl(generation.tolerance)
	const angleControl = activeControl(generation.angleTolerance)
	const maxEdgeControl = activeControl(generation.maxEdgeLength)
	const minEdgeControl = activeControl(generation.minEdgeLength)

	// Lazy-load opentype.js so it stays out of the main bundle path.
	const opentypeModule = (await import('opentype.js')) as {
		parse?: (buffer: ArrayBuffer) => unknown
		default?: { parse?: (buffer: ArrayBuffer) => unknown }
	}
	const parse = opentypeModule.parse ?? opentypeModule.default?.parse
	if (typeof parse !== 'function')
		throw new Error(`${fn}: failed to load font parser (opentype.js)`)
	const buffer = (
		fontBytes instanceof ArrayBuffer
			? fontBytes.slice(0)
			: fontBytes.buffer.slice(fontBytes.byteOffset, fontBytes.byteOffset + fontBytes.byteLength)
	) as ArrayBuffer
	let font: {
		unitsPerEm: number
		charToGlyphIndex(char: string): number
		charToGlyph(char: string): {
			index: number
			advanceWidth: number
			path: { commands: GlyphCommand[] }
		}
		getKerningValue(left: { index: number } | number, right: { index: number } | number): number
	}
	try {
		font = parse(buffer) as typeof font
	} catch (error) {
		throw new Error(
			`${fn}: options.font could not be parsed as TTF/OTF font data (${error instanceof Error ? error.message : String(error)})`
		)
	}
	if (!font || !Number.isFinite(font.unitsPerEm) || font.unitsPerEm <= 0)
		throw new Error(`${fn}: options.font could not be parsed as TTF/OTF font data (no unitsPerEm)`)

	if (text.trim() === '') return new Contour()

	const chars = [...text]
	const glyphs = chars.map((ch) => {
		const index = font.charToGlyphIndex(ch)
		if (!index)
			throw new Error(
				`${fn}: character '${ch}' (U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}) is not present in the supplied font`
			)
		return font.charToGlyph(ch)
	})

	const scale = size / font.unitsPerEm
	const kernings: number[] = []
	let totalAdvance = 0
	glyphs.forEach((glyph, i) => {
		if (i > 0) {
			const kerning = font.getKerningValue(glyphs[i - 1], glyph) * scale
			kernings.push(kerning)
			totalAdvance += kerning
		}
		totalAdvance += glyph.advanceWidth * scale
	})
	const shift = align === 'center' ? -totalAdvance / 2 : align === 'right' ? -totalAdvance : 0

	// Transform glyph commands into output coordinates once, estimating the
	// total curve length so the flattening tolerance can be adapted up front
	// (see buildGlyphRings) instead of truncating curves mid-segment.
	interface OutputCommand {
		type: string
		end?: Pt
		c1?: Pt
		c2?: Pt
	}
	const glyphCommands: OutputCommand[][] = []
	let estimatedCurveLength = 0
	let estimatedLineLength = 0
	{
		let pen = 0
		glyphs.forEach((glyph, glyphIndex) => {
			if (glyphIndex > 0) pen += kernings[glyphIndex - 1]
			const originX = pen + shift
			const toOutput = (x: number, y: number): Pt => ({
				x: x * scale + originX,
				y: y * scale,
			})
			const commands: OutputCommand[] = []
			let current: Pt | undefined
			for (const command of glyph.path.commands) {
				switch (command.type) {
					case 'M':
					case 'L': {
						const next = toOutput(command.x ?? 0, command.y ?? 0)
						if (command.type === 'L' && current) estimatedLineLength += dist(current, next)
						current = next
						commands.push({ type: command.type, end: current })
						break
					}
					case 'Q': {
						const c1 = toOutput(command.x1 ?? 0, command.y1 ?? 0)
						const end = toOutput(command.x ?? 0, command.y ?? 0)
						if (current) estimatedCurveLength += dist(current, c1) + dist(c1, end)
						commands.push({ type: 'Q', c1, end })
						current = end
						break
					}
					case 'C': {
						const c1 = toOutput(command.x1 ?? 0, command.y1 ?? 0)
						const c2 = toOutput(command.x2 ?? 0, command.y2 ?? 0)
						const end = toOutput(command.x ?? 0, command.y ?? 0)
						if (current) estimatedCurveLength += dist(current, c1) + dist(c1, c2) + dist(c2, end)
						commands.push({ type: 'C', c1, c2, end })
						current = end
						break
					}
					default:
						commands.push({ type: 'Z' })
						current = undefined
						break
				}
			}
			glyphCommands.push(commands)
			pen += glyph.advanceWidth * scale
		})
	}

	// Scale every flattening control by `budget` (>= 1). A budget above 1
	// loosens all bounds together so the global MAX_CURVE_SEGMENTS cap can
	// always be satisfied at extreme size/precision combinations; budget 1
	// keeps the requested controls exact.
	const controlsForBudget = (budget: number): FlattenControls => ({
		grain: grain * budget,
		tolerance: toleranceControl > 0 ? toleranceControl * budget : 0,
		angleTolerance: angleControl > 0 ? angleControl * budget : 0,
		maxEdgeLength: maxEdgeControl > 0 ? maxEdgeControl * budget : 0,
		minEdgeLength: minEdgeControl > 0 ? minEdgeControl * budget : 0,
	})

	// Flatten all glyphs with the given effective controls, counting every
	// emitted ring point. If the count would exceed MAX_CURVE_SEGMENTS the
	// pass aborts early (reporting the requested overage) so the caller can
	// loosen the controls and rebuild without materialising unbounded data.
	const buildGlyphRings = (controls: FlattenControls) => {
		let pointCount = 0
		const groups: Pt[][][] = []
		const reserve = (count: number): boolean => {
			pointCount += count
			return pointCount <= MAX_CURVE_SEGMENTS
		}
		const overflow = () => ({ groups: [] as Pt[][][], pointCount })
		for (const commands of glyphCommands) {
			const glyphRings: Pt[][] = []
			let ring: Pt[] = []
			let current: Pt | undefined
			const finishRing = (): boolean => {
				if (ring.length === 0) return true
				// Subdivide the implicit closing edge of the ring so straight
				// runs also honour maxEdgeLength.
				if (ring.length >= 2 && controls.maxEdgeLength > 0) {
					const first = ring[0]
					const last = ring[ring.length - 1]
					const closingSegments = lineSegmentCount(last, first, controls.maxEdgeLength)
					if (closingSegments > 1) {
						if (!reserve(closingSegments - 1)) return false
						for (let s = 1; s < closingSegments; s++) {
							const t = s / closingSegments
							ring.push({ x: last.x + (first.x - last.x) * t, y: last.y + (first.y - last.y) * t })
						}
					}
				}
				const cleaned = dedupeRing(ring)
				// Keep zero-signed-area rings (e.g. self-intersecting bowties):
				// the clipper normalisation below resolves them; only
				// degenerate (<3 point) rings are dropped pre-clip.
				if (cleaned.length >= 3) glyphRings.push(cleaned)
				ring = []
				return true
			}
			for (const command of commands) {
				switch (command.type) {
					case 'M': {
						if (ring.length && !finishRing()) return overflow()
						current = command.end
						if (current) {
							if (!reserve(1)) return overflow()
							ring.push(current)
						}
						break
					}
					case 'L': {
						if (!command.end) break
						const from = current
						const segments = from ? lineSegmentCount(from, command.end, controls.maxEdgeLength) : 1
						if (!reserve(segments)) return overflow()
						if (from && segments > 1) {
							for (let s = 1; s <= segments; s++) {
								const t = s / segments
								ring.push({
									x: from.x + (command.end.x - from.x) * t,
									y: from.y + (command.end.y - from.y) * t,
								})
							}
						} else {
							ring.push(command.end)
						}
						current = command.end
						break
					}
					case 'Q': {
						if (!current || !command.c1 || !command.end) break
						const p0 = current
						const c1 = command.c1
						const end = command.end
						const net = dist(p0, c1) + dist(c1, end)
						const initial = Math.max(1, Math.ceil(net / controls.grain))
						const sample = (total: number) => sampleQuad(p0, c1, end, total)
						const count = curveSegmentCount(sample, initial, controls, 1, {
							start: { x: c1.x - p0.x, y: c1.y - p0.y },
							end: { x: end.x - c1.x, y: end.y - c1.y },
						})
						if (!reserve(count)) return overflow()
						const pts = sample(count)
						for (let i = 1; i < pts.length; i++) ring.push(pts[i])
						current = end
						break
					}
					case 'C': {
						if (!current || !command.c1 || !command.c2 || !command.end) break
						const p0 = current
						const c1 = command.c1
						const c2 = command.c2
						const end = command.end
						const net = dist(p0, c1) + dist(c1, c2) + dist(c2, end)
						const initial = Math.max(1, Math.ceil(net / controls.grain))
						const sample = (total: number) => sampleCubic(p0, c1, c2, end, total)
						const count = curveSegmentCount(sample, initial, controls, 1, {
							start: { x: c1.x - p0.x, y: c1.y - p0.y },
							end: { x: end.x - c2.x, y: end.y - c2.y },
						})
						if (!reserve(count)) return overflow()
						const pts = sample(count)
						for (let i = 1; i < pts.length; i++) ring.push(pts[i])
						current = end
						break
					}
					case 'Z': {
						if (!finishRing()) return overflow()
						current = undefined
						break
					}
					default:
						break
				}
			}
			if (ring.length && !finishRing()) return overflow()
			groups.push(glyphRings)
		}
		return { groups, pointCount }
	}

	// Adapt the control budget so the total point count fits
	// MAX_CURVE_SEGMENTS (the cap curves.ts uses) while staying as close to
	// the requested controls as possible. Starting from the length estimates
	// avoids ever materialising an unbounded first pass at extreme
	// size/precision combinations; every curve keeps its endpoint and
	// topology at the adapted controls instead of being truncated.
	let budget = Math.max(
		1,
		estimatedCurveLength / (MAX_CURVE_SEGMENTS * grain),
		maxEdgeControl > 0
			? (estimatedCurveLength + estimatedLineLength) / (MAX_CURVE_SEGMENTS * maxEdgeControl)
			: 0
	)
	let built = buildGlyphRings(controlsForBudget(budget))
	for (let iteration = 0; iteration < 60; iteration++) {
		if (built.pointCount > MAX_CURVE_SEGMENTS) {
			budget *= Math.max(1.25, built.pointCount / MAX_CURVE_SEGMENTS)
			built = buildGlyphRings(controlsForBudget(budget))
		} else if (budget > 1 && built.pointCount > 0 && built.pointCount < MAX_CURVE_SEGMENTS / 4) {
			const refined = Math.max(1, (budget * built.pointCount) / MAX_CURVE_SEGMENTS)
			if (refined >= budget) break
			budget = refined
			built = buildGlyphRings(controlsForBudget(budget))
		} else break
	}
	const glyphShapeGroups: Shape[][] = built.groups.map((rings) => glyphShapes(rings))

	const nonEmptyGroups = glyphShapeGroups.filter((group) => group.length > 0)
	if (nonEmptyGroups.length === 0) return new Contour()

	// Normalise every glyph through the 2D boolean backend first (including
	// single-shape glyphs, via self-union) so overlapping/crossing outlines
	// resolve into disjoint shapes with counters preserved as holes, then
	// union across glyphs so neighbouring glyphs that touch also resolve.
	const glyphContours: AContour[] = []
	for (const group of nonEmptyGroups) glyphContours.push(await unionGlyphShapes(group))
	if (glyphContours.length === 1) return glyphContours[0]
	return materializeContour((await union2(glyphContours[0], ...glyphContours.slice(1))) as AContour)
}
