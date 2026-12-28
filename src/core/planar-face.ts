import { LocalFrameBase, type Vec3Input } from './local-coordinate-frames'
import { Vector3 } from './types/bunches'
import { Vector2 } from './types/bunches'
import { Contour, Polygon, Shape } from './types/contour'
import { MeshBase } from './types/mesh'

export interface PlanarFaceOptions {
	outer: readonly Vec3Input[]
	holes?: readonly (readonly Vec3Input[])[]
	normal?: Vec3Input
}

type V3 = [number, number, number]
type V2 = { x: number; y: number }

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: V3, b: V3): V3 => [
	a[1] * b[2] - a[2] * b[1],
	a[2] * b[0] - a[0] * b[2],
	a[0] * b[1] - a[1] * b[0],
]
const len = (a: V3): number => Math.hypot(a[0], a[1], a[2])
const dist = (a: V3, b: V3): number => len(sub(a, b))
/** Bounding-box diagonal of one loop, computed coordinate-wise (no spread). */
function loopExtent(pts: readonly V3[]): number {
	const min: V3 = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY]
	const max: V3 = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY]
	for (const pt of pts)
		for (let i = 0; i < 3; i++) {
			if (pt[i] < min[i]) min[i] = pt[i]
			if (pt[i] > max[i]) max[i] = pt[i]
		}
	return pts.length ? len(sub(max, min)) : 0
}
function extent2Of(pts: readonly V2[]): number {
	let minX = Number.POSITIVE_INFINITY
	let minY = Number.POSITIVE_INFINITY
	let maxX = Number.NEGATIVE_INFINITY
	let maxY = Number.NEGATIVE_INFINITY
	for (const pt of pts) {
		if (pt.x < minX) minX = pt.x
		if (pt.x > maxX) maxX = pt.x
		if (pt.y < minY) minY = pt.y
		if (pt.y > maxY) maxY = pt.y
	}
	return pts.length ? Math.hypot(maxX - minX, maxY - minY) : 0
}
function validateLoopBasic(pts: readonly V3[], label: string, tol: number): void {
	const n = pts.length
	// Spatial hash of the loop's points (cell edge 4*tol, so a point within tol
	// sits in the 3x3x3 cell neighbourhood): the duplicate scan is no longer
	// all-pairs, while still naming the same first (i, j) pair as before.
	const cellSize = tol > 0 ? tol * 4 : 1
	const cellOf = (v: number) => Math.floor(v / cellSize)
	const grid = new Map<string, number[]>()
	for (let i = 0; i < n; i++) {
		const k = `${cellOf(pts[i][0])}:${cellOf(pts[i][1])}:${cellOf(pts[i][2])}`
		const bucket = grid.get(k)
		if (bucket) bucket.push(i)
		else grid.set(k, [i])
	}
	for (let i = 0; i < n; i++) {
		const a = pts[i]
		const b = pts[(i + 1) % n]
		if (dist(a, b) <= tol)
			throw new Error(
				`planarFace: ${label} is degenerate at vertex ${i}: zero-length edge (duplicate/coincident vertices)`
			)
		const cx = cellOf(a[0])
		const cy = cellOf(a[1])
		const cz = cellOf(a[2])
		let nearest = -1
		for (let dx = -1; dx <= 1; dx++)
			for (let dy = -1; dy <= 1; dy++)
				for (let dz = -1; dz <= 1; dz++) {
					const bucket = grid.get(`${cx + dx}:${cy + dy}:${cz + dz}`)
					if (!bucket) continue
					for (const j of bucket) {
						if (j <= i || (nearest >= 0 && j >= nearest)) continue
						if (dist(a, pts[j]) <= tol) nearest = j
					}
				}
		if (nearest >= 0)
			throw new Error(
				`planarFace: ${label} is degenerate at vertex ${nearest}: duplicate/coincident vertex (repeated vertex ${i})`
			)
	}
}

function components(value: unknown, label: string): V3 {
	const raw = Array.isArray(value)
		? [value[0], value[1], value[2]]
		: [(value as { x?: number })?.x, (value as { y?: number })?.y, (value as { z?: number })?.z]
	if (
		!raw ||
		raw.length !== 3 ||
		(Array.isArray(value) && (value as readonly unknown[]).length !== 3) ||
		!raw.every((c) => typeof c === 'number' && Number.isFinite(c))
	)
		throw new Error(`${label} must have finite components`)
	return raw as V3
}

function normalize(v: V3, label: string): V3 {
	const s = Math.max(Math.abs(v[0]), Math.abs(v[1]), Math.abs(v[2]))
	if (!(s > 0) || !Number.isFinite(s)) throw new Error(`${label} must be a non-zero vector`)
	const scaled: V3 = [v[0] / s, v[1] / s, v[2] / s]
	const l = Math.hypot(scaled[0], scaled[1], scaled[2])
	return [scaled[0] / l, scaled[1] / l, scaled[2] / l]
}

interface Loop {
	label: string
	points: V3[]
	/** global vertex index for each local point, in input order */
	global: number[]
	/** 2D projected points in input order */
	p2: V2[]
	signedArea2: number
	/** per-loop extent (2D bounding-box diagonal) for scale-aware tolerances */
	extent2: number
}

function signedArea2(pts: readonly V2[]): number {
	let twice = 0
	for (let i = 0; i < pts.length; i++) {
		const a = pts[i]
		const b = pts[(i + 1) % pts.length]
		twice += a.x * b.y - b.x * a.y
	}
	return twice / 2
}
function cross2(a: V2, b: V2, c: V2): number {
	return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
}
function pointSegDist(p: V2, a: V2, b: V2): number {
	const dx = b.x - a.x
	const dy = b.y - a.y
	const l2 = dx * dx + dy * dy
	if (l2 === 0) return Math.hypot(p.x - a.x, p.y - a.y)
	const t = Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2))
	return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
}
// Segments intersect/touch (including collinear overlap) within tol.
function segmentsTouch(a: V2, b: V2, c: V2, d: V2, tolDist: number, tolArea: number): boolean {
	const tolA = tolArea
	const o1 = cross2(a, b, c)
	const o2 = cross2(a, b, d)
	const o3 = cross2(c, d, a)
	const o4 = cross2(c, d, b)
	const sign = (v: number) => (v > tolA ? 1 : v < -tolA ? -1 : 0)
	const s1 = sign(o1)
	const s2 = sign(o2)
	const s3 = sign(o3)
	const s4 = sign(o4)
	if (s1 !== s2 && s3 !== s4 && s1 !== 0 && s3 !== 0) return true
	const on = (p: V2, q: V2, r: V2) =>
		pointSegDist(p, q, r) <= tolDist &&
		p.x >= Math.min(q.x, r.x) - tolDist &&
		p.x <= Math.max(q.x, r.x) + tolDist &&
		p.y >= Math.min(q.y, r.y) - tolDist &&
		p.y <= Math.max(q.y, r.y) + tolDist
	if (s1 === 0 && on(c, a, b)) return true
	if (s2 === 0 && on(d, a, b)) return true
	if (s3 === 0 && on(a, c, d)) return true
	if (s4 === 0 && on(b, c, d)) return true
	return false
}
function pointStrictlyInside(p: V2, poly: readonly V2[], tolDist: number): boolean {
	// distance to boundary must exceed tol, and even-odd inside
	for (let i = 0; i < poly.length; i++)
		if (pointSegDist(p, poly[i], poly[(i + 1) % poly.length]) <= tolDist) return false
	let inside = false
	for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
		const a = poly[i]
		const b = poly[j]
		if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x)
			inside = !inside
	}
	return inside
}

interface SegBox {
	minX: number
	maxX: number
	minY: number
	maxY: number
}

const segmentBox = (a: V2, b: V2, tol: number): SegBox => ({
	minX: Math.min(a.x, b.x) - tol,
	maxX: Math.max(a.x, b.x) + tol,
	minY: Math.min(a.y, b.y) - tol,
	maxY: Math.max(a.y, b.y) + tol,
})

const boxesOverlap = (p: SegBox, q: SegBox): boolean =>
	p.minX <= q.maxX && q.minX <= p.maxX && p.minY <= q.maxY && q.minY <= p.maxY

interface SegmentGrid {
	cellSize: number
	cells: Map<string, number[]>
	boxes: SegBox[]
	wide: number[]
}

/** Visit the cells of a box when the range is small and safe to enumerate. */
function visitSegmentCells(cellSize: number, box: SegBox, visit: (key: string) => void): boolean {
	const x0 = Math.floor(box.minX / cellSize)
	const x1 = Math.floor(box.maxX / cellSize)
	const y0 = Math.floor(box.minY / cellSize)
	const y1 = Math.floor(box.maxY / cellSize)
	if (![x0, x1, y0, y1].every(Number.isSafeInteger) || (x1 - x0 + 1) * (y1 - y0 + 1) > 256)
		return false
	for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) visit(`${x}:${y}`)
	return true
}

/** Store edge boxes in average-edge-sized cells, with a fallback for wide boxes. */
function buildSegmentGrid(
	segments: readonly { a: V2; b: V2 }[],
	tol: number,
	extent: number
): SegmentGrid {
	let total = 0
	for (const s of segments) total += Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y)
	const avgEdge = segments.length > 0 ? total / segments.length : extent
	const cellSize = Math.max(avgEdge, tol * 4, Number.MIN_VALUE)
	const cells = new Map<string, number[]>()
	const boxes: SegBox[] = []
	const wide: number[] = []
	for (let i = 0; i < segments.length; i++) {
		const s = segments[i]
		const box = segmentBox(s.a, s.b, tol)
		boxes.push(box)
		const indexed = visitSegmentCells(cellSize, box, (key) => {
			const bucket = cells.get(key)
			if (bucket) bucket.push(i)
			else cells.set(key, [i])
		})
		if (!indexed) wide.push(i)
	}
	return { cellSize, cells, boxes, wide }
}

/** Segment indices whose stored box overlaps `box`, ascending. */
function querySegmentGrid(grid: SegmentGrid, box: SegBox): number[] {
	const found = new Set<number>()
	const consider = (i: number) => {
		if (boxesOverlap(grid.boxes[i], box)) found.add(i)
	}
	const indexed = visitSegmentCells(grid.cellSize, box, (key) => {
		const bucket = grid.cells.get(key)
		if (bucket) for (const i of bucket) consider(i)
	})
	if (!indexed) {
		for (let i = 0; i < grid.boxes.length; i++) consider(i)
		return [...found]
	}
	for (const i of grid.wide) consider(i)
	return [...found].sort((a, b) => a - b)
}

function loopBox2D(pts: readonly V2[], tol: number): SegBox {
	let minX = Number.POSITIVE_INFINITY
	let minY = Number.POSITIVE_INFINITY
	let maxX = Number.NEGATIVE_INFINITY
	let maxY = Number.NEGATIVE_INFINITY
	for (const pt of pts) {
		if (pt.x < minX) minX = pt.x
		if (pt.x > maxX) maxX = pt.x
		if (pt.y < minY) minY = pt.y
		if (pt.y > maxY) maxY = pt.y
	}
	return { minX: minX - tol, maxX: maxX + tol, minY: minY - tol, maxY: maxY + tol }
}

/**
 * Batch form of {@link pointStrictlyInside}: the same distance-to-boundary
 * rejection and even-odd parity for many query points against one polygon,
 * answered by sweeping y over the polygon's edges. Only edges whose y-interval
 * (expanded by `tol`) covers a query point are evaluated for it, so a large
 * polygon is not rescanned per point.
 */
function pointsStrictlyInside(points: readonly V2[], poly: readonly V2[], tol: number): boolean[] {
	const m = poly.length
	const edges: { a: V2; b: V2; minY: number; maxY: number }[] = new Array(m)
	for (let i = 0; i < m; i++) {
		const a = poly[i]
		const b = poly[(i + 1) % m]
		edges[i] = { a, b, minY: Math.min(a.y, b.y), maxY: Math.max(a.y, b.y) }
	}
	const edgeOrder = edges.map((_, i) => i).sort((i, j) => edges[i].minY - edges[j].minY)
	const queryOrder = points.map((_, i) => i).sort((i, j) => points[i].y - points[j].y)
	const result: boolean[] = new Array(points.length).fill(false)
	// Active edges (those spanning the current y within tol), min-heap by maxY.
	const heap: number[] = []
	const heapPush = (edge: number): void => {
		let pos = heap.length
		heap.push(edge)
		while (pos > 0) {
			const parent = (pos - 1) >> 1
			if (edges[heap[parent]].maxY <= edges[edge].maxY) break
			heap[pos] = heap[parent]
			pos = parent
		}
		heap[pos] = edge
	}
	const heapPop = (): void => {
		const last = heap.pop() as number
		if (heap.length === 0) return
		let pos = 0
		for (;;) {
			const left = 2 * pos + 1
			if (left >= heap.length) break
			const right = left + 1
			const child =
				right < heap.length && edges[heap[right]].maxY < edges[heap[left]].maxY ? right : left
			if (edges[last].maxY <= edges[heap[child]].maxY) break
			heap[pos] = heap[child]
			pos = child
		}
		heap[pos] = last
	}
	let next = 0
	for (const qi of queryOrder) {
		const p = points[qi]
		while (next < m && edges[edgeOrder[next]].minY - tol <= p.y) heapPush(edgeOrder[next++])
		while (heap.length > 0 && edges[heap[0]].maxY + tol < p.y) heapPop()
		let inside = false
		let touching = false
		for (const ei of heap) {
			const { a, b } = edges[ei]
			if (pointSegDist(p, a, b) <= tol) {
				touching = true
				break
			}
			// Match the endpoint order used by pointStrictlyInside for parity.
			if (b.y > p.y !== a.y > p.y && p.x < ((a.x - b.x) * (p.y - b.y)) / (a.y - b.y) + b.x)
				inside = !inside
		}
		result[qi] = inside && !touching
	}
	return result
}

/**
 * Build an oriented open planar Mesh patch from coplanar spatial loops.
 * `outer` winding determines orientation unless a `normal` parallel to the
 * outer plane is given (then it orients the faces). `holes` may have either
 * winding (normalized internally). Every input boundary segment is preserved
 * exactly once; returned vectors are the input points in input order (outer
 * first, then holes in order), so indices can be reused to stitch neighbours.
 * Invalid input (degenerate/simplicity/coplanarity/containment/touching/
 * nesting, non-parallel normal) rejects naming the offending loop/vertex and
 * produces no geometry; inputs are never mutated.
 */
export async function planarFaceBase(options: PlanarFaceOptions): Promise<MeshBase> {
	if (!options || typeof options !== 'object' || Array.isArray(options))
		throw new Error('planarFace: options must be an object { outer, holes, normal }')
	if (!Array.isArray(options.outer))
		throw new Error('planarFace: outer loop 0 is required and must be an array of 3D points')
	if (options.holes !== undefined && !Array.isArray(options.holes))
		throw new Error('planarFace: holes must be an array of loops')

	const rawLoops: { label: string; raw: readonly unknown[] }[] = [
		{ label: 'outer loop 0', raw: options.outer as readonly unknown[] },
	]
	;(options.holes ?? []).forEach((h, i) => {
		if (!Array.isArray(h) || h.some((p) => typeof p === 'number'))
			throw new Error(
				`planarFace: holes must be an array of loops; hole loop ${i + 1} must be an array of 3D points`
			)
		rawLoops.push({ label: `hole loop ${i + 1}`, raw: h as readonly unknown[] })
	})

	// Parse (snapshot copies only; never mutate caller arrays/points).
	const parsed: V3[][] = rawLoops.map(({ label, raw }) => {
		const pts = raw.map((p, i) => components(p, `planarFace ${label} vertex ${i}`))
		// Drop a single closing duplicate (last == first) as the implicit closure.
		if (pts.length > 1) {
			const first = pts[0]
			const last = pts[pts.length - 1]
			// Closure tolerance is relative to this loop's own extent (never
			// absolute coordinates), so far-translated loops still close.
			if (dist(first, last) <= loopExtent(pts) * 1e-12) pts.pop()
		}
		if (pts.length < 3)
			throw new Error(
				`planarFace: ${label} is degenerate: a loop needs at least 3 vertices (got ${pts.length})`
			)
		return pts
	})

	const allPoints = parsed.flat()
	// Scale-aware tolerances derive from the OUTER loop's extent only: a
	// far-away hole must not inflate tolerances and misblame the outer loop
	// (or vice versa). Validate the outer loop first, before any hole.
	const diag = loopExtent(parsed[0])
	if (!(diag > 0) || !Number.isFinite(diag))
		throw new Error('planarFace: outer loop 0 is degenerate: all points coincide (zero extent)')
	const tolDist = diag * 1e-9
	const tolArea = diag * diag * 1e-12
	// Local arithmetic precision of the 2D projection: coordinates are taken
	// relative to the outer origin, so local arithmetic has O(diag) magnitude
	// precision even for far-translated loops. Used as the numerical floor for
	// degenerate slivers and collinearity, never as a geometric feature scale.
	const localPrecisionTol = diag * Number.EPSILON * 256
	// Single collinearity tolerance used by BOTH sliver filtering and split
	// restoration, so a kink ear is either kept as a face or split restores its
	// spanned boundary segments — never dropped by one and rejected by the other.
	const edgeCollinearityTol = (edgeLen: number): number =>
		Math.max(edgeLen * 1e-12, localPrecisionTol)
	validateLoopBasic(parsed[0], rawLoops[0].label, tolDist)

	// Plane from outer Newell area vector, accumulated relative to
	// outer[0] so far-translated loops keep full precision (absolute
	// cross products cancel catastrophically at ~1e9 offsets).
	const outerPts = parsed[0]
	const outerOrigin = outerPts[0]
	let newell: V3 = [0, 0, 0]
	for (let i = 0; i < outerPts.length; i++) {
		const a = sub(outerPts[i], outerOrigin)
		const b = sub(outerPts[(i + 1) % outerPts.length], outerOrigin)
		const c = cross(a, b)
		newell = [newell[0] + c[0], newell[1] + c[1], newell[2] + c[2]]
	}
	// Newell magnitude = 2*area.
	const newellLen = len(newell)
	if (!(newellLen > tolArea * 2))
		throw new Error(
			'planarFace: outer loop 0 is degenerate: zero signed area (collinear/coincident vertices)'
		)
	const planeUnitRaw = normalize(newell, 'planarFace outer loop 0 normal')

	let orientedUnit: V3 = planeUnitRaw
	if (options.normal !== undefined) {
		const nRaw = components(options.normal, 'planarFace normal')
		if (len(nRaw) === 0) throw new Error('planarFace normal must be a non-zero vector')
		const nUnit = normalize(nRaw, 'planarFace normal')
		const cr = cross(nUnit, planeUnitRaw)
		if (len(cr) > 1e-7)
			throw new Error(
				'planarFace: normal is not parallel to the outer loop 0 plane (normal must be parallel to the loop plane)'
			)
		orientedUnit =
			dot(nUnit, planeUnitRaw) < 0
				? [-planeUnitRaw[0], -planeUnitRaw[1], -planeUnitRaw[2]]
				: planeUnitRaw
		// If normal is parallel but opposite, orientedUnit is -planeUnitRaw (faces flipped vs outer winding).
		if (dot(nUnit, planeUnitRaw) < 0)
			orientedUnit = [-planeUnitRaw[0], -planeUnitRaw[1], -planeUnitRaw[2]]
	}

	// Coplanarity (against outer plane through outer[0], unsigned distance).
	const origin = outerPts[0]
	parsed.forEach((pts, li) => {
		const label = rawLoops[li].label
		pts.forEach((p, i) => {
			const d = Math.abs(dot(sub(p, origin), planeUnitRaw))
			if (d > Math.max(tolDist, diag * 1e-9))
				throw new Error(
					`planarFace: ${label} vertex ${i} is non-coplanar with outer loop 0 (distance ${d} exceeds tolerance)`
				)
		})
	})

	// Hole basic validation with each hole's own extent tolerance (a far
	// hole is judged against itself, not the outer loop's scale).
	for (let li = 1; li < parsed.length; li++) {
		const pts = parsed[li]
		validateLoopBasic(pts, rawLoops[li].label, loopExtent(pts) * 1e-9)
	}

	// Project through a frame with z = orientedUnit.
	const frame = new LocalFrameBase({ origin, z: orientedUnit })
	const xAxis: V3 = [frame.xAxis[0], frame.xAxis[1], frame.xAxis[2]]
	const yAxis: V3 = [frame.yAxis[0], frame.yAxis[1], frame.yAxis[2]]

	const loops: Loop[] = []
	let offset = 0
	parsed.forEach((pts, li) => {
		const p2: V2[] = pts.map((p) => {
			const rel = sub(p, origin)
			return { x: dot(rel, xAxis), y: dot(rel, yAxis) }
		})
		// Signed area from points relative to this loop's own first point:
		// invariant to translation, so far-away loops keep full precision
		// (absolute shoelace terms at ~1e8-1e9 offsets cancel catastrophically).
		const relP2 = p2.map((q) => ({ x: q.x - p2[0].x, y: q.y - p2[0].y }))
		const area2 = signedArea2(relP2)
		const loopTolArea = loopExtent(pts) ** 2 * 1e-12
		if (Math.abs(area2) <= loopTolArea)
			throw new Error(
				`planarFace: ${rawLoops[li].label} is degenerate: zero signed area in the loop plane`
			)
		loops.push({
			label: rawLoops[li].label,
			points: pts,
			global: pts.map((_, i) => offset + i),
			p2,
			signedArea2: area2,
			extent2: extent2Of(p2),
		})
		offset += pts.length
	})

	// Simplicity per loop (2D, after projection; coplanarity already
	// checked), with tolerances from THIS loop's extent — the outer
	// tolerance would falsely spike tiny/acute holes. Candidate non-adjacent
	// edge pairs come from a spatial hash over the loop's edges, so large
	// loops are not all-pairs, while the checks run in the same (i, j) order
	// the all-pairs scan used and report the same first offending pair.
	const loopGrids: SegmentGrid[] = []
	for (const loop of loops) {
		const pts = loop.p2
		const tolDistL = loop.extent2 * 1e-9
		const tolAreaL = loop.extent2 * loop.extent2 * 1e-12
		const n = pts.length
		const segments = pts.map((p, i) => ({ a: p, b: pts[(i + 1) % n] }))
		const grid = buildSegmentGrid(segments, tolDistL, loop.extent2)
		loopGrids.push(grid)
		const checkAdjacent = (i: number, j: number): void => {
			const a = pts[i]
			const b = pts[(i + 1) % n]
			const c = pts[j]
			const d = pts[(j + 1) % n]
			// Adjacent edges share a vertex; reject backtracking overlap (spike).
			// Shared vertex is b/c for j=i+1, and a/d for wrap pair.
			const isWrap = i === 0 && j === n - 1
			const shared = isWrap ? a : b
			const other1 = isWrap ? b : a
			const other2 = isWrap ? c : d
			// Overlap beyond shared point: other1 and other2 on same ray from shared, and segments overlap in interior.
			const v1: V2 = { x: other1.x - shared.x, y: other1.y - shared.y }
			const v2: V2 = { x: other2.x - shared.x, y: other2.y - shared.y }
			const cr = v1.x * v2.y - v1.y * v2.x
			const dt = v1.x * v2.x + v1.y * v2.y
			if (Math.abs(cr) <= tolAreaL && dt > 0)
				throw new Error(
					`planarFace: ${loop.label} is degenerate at vertex ${isWrap ? 0 : j}: backtracking/spiked edge (adjacent edges overlap)`
				)
		}
		for (let i = 0; i < n - 1; i++) {
			checkAdjacent(i, i + 1)
			for (const j of querySegmentGrid(grid, grid.boxes[i])) {
				if (j <= i + 1 || (i === 0 && j === n - 1)) continue
				if (segmentsTouch(pts[i], pts[(i + 1) % n], pts[j], pts[(j + 1) % n], tolDistL, tolAreaL))
					throw new Error(
						`planarFace: ${loop.label} is not simple: edges ${i} and ${j} intersect or touch`
					)
			}
			if (i === 0) checkAdjacent(0, n - 1)
		}
	}

	const outer = loops[0]
	const outerGrid = loopGrids[0]
	// Holes: strict containment + no touching outer. Outside/touching is
	// answered for all of a hole's vertices and edge midpoints in one y-sweep
	// over the outer loop, and candidate outer edges for each hole edge come
	// from the outer loop's grid.
	for (let hi = 1; hi < loops.length; hi++) {
		const hole = loops[hi]
		const hn = hole.p2.length
		const queries: V2[] = []
		for (let i = 0; i < hn; i++) {
			const p = hole.p2[i]
			const q = hole.p2[(i + 1) % hn]
			queries.push(p, { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 })
		}
		const inside = pointsStrictlyInside(queries, outer.p2, tolDist)
		for (let i = 0; i < hn; i++) {
			const p = hole.p2[i]
			const q = hole.p2[(i + 1) % hn]
			if (!inside[2 * i] || !inside[2 * i + 1])
				throw new Error(
					`planarFace: ${hole.label} is not strictly inside outer loop 0 (hole vertex ${i} is outside or touching the outer boundary)`
				)
			for (const j of querySegmentGrid(outerGrid, segmentBox(p, q, tolDist)))
				if (segmentsTouch(p, q, outer.p2[j], outer.p2[(j + 1) % outer.p2.length], tolDist, tolArea))
					throw new Error(
						`planarFace: ${hole.label} touches or crosses outer loop 0 (hole edge ${i} meets outer edge ${j})`
					)
		}
	}
	// Hole-hole: disjoint, non-touching, non-nested. Bounding boxes that do not
	// overlap (each expanded by its own loop tolerance) can neither touch nor
	// nest, and candidate edge pairs come from the later hole's grid.
	const loopBoxes = loops.map((loop) => loopBox2D(loop.p2, loop.extent2 * 1e-9))
	for (let a = 1; a < loops.length; a++) {
		for (let b = a + 1; b < loops.length; b++) {
			const A = loops[a]
			const B = loops[b]
			if (!boxesOverlap(loopBoxes[a], loopBoxes[b])) continue
			const tolPair = Math.min(A.extent2, B.extent2) * 1e-9
			const tolAreaPair = Math.min(A.extent2, B.extent2) ** 2 * 1e-12
			for (let i = 0; i < A.p2.length; i++)
				for (const j of querySegmentGrid(
					loopGrids[b],
					segmentBox(A.p2[i], A.p2[(i + 1) % A.p2.length], tolPair)
				))
					if (
						segmentsTouch(
							A.p2[i],
							A.p2[(i + 1) % A.p2.length],
							B.p2[j],
							B.p2[(j + 1) % B.p2.length],
							tolPair,
							tolAreaPair
						)
					)
						throw new Error(
							`planarFace: ${A.label} and ${B.label} touch, cross or overlap (hole edges ${i} and ${j})`
						)
			if (pointStrictlyInside(A.p2[0], B.p2, B.extent2 * 1e-9))
				throw new Error(
					`planarFace: ${A.label} is nested inside ${B.label} (holes must be disjoint)`
				)
			if (pointStrictlyInside(B.p2[0], A.p2, A.extent2 * 1e-9))
				throw new Error(
					`planarFace: ${B.label} is nested inside ${A.label} (holes must be disjoint)`
				)
		}
	}

	// Normalize winding for triangulation: outer CCW, holes CW (in frame coords).
	const orderFor = (loop: Loop, wantCcw: boolean): { p2: V2[]; global: number[] } => {
		const positive = loop.signedArea2 > 0
		if (positive === wantCcw) return { p2: loop.p2, global: loop.global }
		return { p2: [...loop.p2].reverse(), global: [...loop.global].reverse() }
	}
	const outerOrd = orderFor(outer, true)
	const holeOrds = loops.slice(1).map((l) => orderFor(l, false))
	const shape = new Shape(
		new Polygon(...outerOrd.p2.map((p) => new Vector2(p.x, p.y))),
		holeOrds.map((h) => new Polygon(...h.p2.map((p) => new Vector2(p.x, p.y))))
	)
	const contour = new Contour(shape)
	const surface = await contour.triangulate('ccw')

	// Map triangulated 2D vertices back to original global indices (nearest),
	// through a uniform grid over the input vertices: O(1) candidates per
	// triangle vertex instead of a scan of every input vertex. Cell edge is
	// 2*mapTol so any vertex within mapTol lies in the 3x3 neighbourhood.
	const allP2 = loops.flatMap((l) => l.p2)
	const allGlobal = loops.flatMap((l) => l.global)
	const p2ByGlobal = new Map<number, V2>()
	for (const l of loops) l.global.forEach((g, i) => p2ByGlobal.set(g, l.p2[i]))
	const mapTol = Math.max(tolDist * 10, diag * 1e-7)
	const mapCell = (v: number) => Math.floor(v / (mapTol * 2))
	const vertexCells = new Map<string, number[]>()
	for (let i = 0; i < allP2.length; i++) {
		const k = `${mapCell(allP2[i].x)}:${mapCell(allP2[i].y)}`
		const bucket = vertexCells.get(k)
		if (bucket) bucket.push(i)
		else vertexCells.set(k, [i])
	}
	const indexOf2 = (v: V2, triHint: string): number => {
		const cx = mapCell(v.x)
		const cy = mapCell(v.y)
		let best = -1
		let bestD = Number.POSITIVE_INFINITY
		for (let dx = -1; dx <= 1; dx++)
			for (let dy = -1; dy <= 1; dy++) {
				const bucket = vertexCells.get(`${cx + dx}:${cy + dy}`)
				if (!bucket) continue
				for (const i of bucket) {
					const d = Math.hypot(v.x - allP2[i].x, v.y - allP2[i].y)
					// Same winner as the linear scan: nearest, ties to the lowest index.
					if (d < bestD || (d === bestD && i < best)) {
						bestD = d
						best = i
					}
				}
			}
		if (best < 0 || bestD > mapTol)
			throw new Error(
				`planarFace: triangulated vertex (${v.x}, ${v.y}) does not correspond to an input vertex (${triHint})`
			)
		return allGlobal[best]
	}

	const faces: [number, number, number][] = []
	for (const tri of surface) {
		const idx = tri.map((v, k) => indexOf2(v as V2, `triangle vertex ${k}`)) as [
			number,
			number,
			number,
		]
		if (idx[0] === idx[1] || idx[1] === idx[2] || idx[2] === idx[0]) continue
		const p0 = p2ByGlobal.get(idx[0]) as V2
		const p1 = p2ByGlobal.get(idx[1]) as V2
		const p2 = p2ByGlobal.get(idx[2]) as V2
		const triArea = Math.abs(cross2(p0, p1, p2)) / 2
		// Skip triangles degenerate relative to THEIR OWN edge lengths, never
		// the outer loop's area tolerance: a tiny hole's local triangles are
		// O(h²) and must survive inside a large outer loop. Split restoration
		// below handles collinear boundary vertices.
		const maxEdge = Math.max(
			Math.hypot(p1.x - p0.x, p1.y - p0.y),
			Math.hypot(p2.x - p1.x, p2.y - p1.y),
			Math.hypot(p0.x - p2.x, p0.y - p2.y)
		)
		const degenerateArea = maxEdge * edgeCollinearityTol(maxEdge) * 0.5
		if (!(triArea > degenerateArea)) continue
		faces.push(idx)
	}
	if (faces.length === 0) throw new Error('planarFace: triangulation produced no faces')

	// Restore skipped collinear boundary splits: split any face whose edge spans
	// over a boundary vertex lying strictly between its endpoints (in 2D).
	const boundarySegments: [number, number][] = []
	for (const loop of loops)
		for (let i = 0; i < loop.global.length; i++)
			boundarySegments.push([loop.global[i], loop.global[(i + 1) % loop.global.length]])
	const edgeKey = (a: number, b: number) => (a < b ? `${a}-${b}` : `${b}-${a}`)

	const segmentPresent = () => {
		const present = new Set<string>()
		for (const f of faces) for (let i = 0; i < 3; i++) present.add(edgeKey(f[i], f[(i + 1) % 3]))
		return present
	}

	// Split face edges at boundary vertices lying strictly between their
	// endpoints, using a uniform-grid index over boundary vertices and a
	// work queue: each face is processed once per split affecting it, and
	// all interior vertices on an edge are collected (grid-walked) in one
	// pass and split in a single fan. (The previous rescan-from-zero loop
	// was O(splits x faces x boundaryVertices).)
	const boundaryVertices = [...new Set(boundarySegments.flat())]
	const strictlyBetween = (x: V2, pu: V2, pw: V2): number => {
		// Returns the parameter distance from u when strictly between, else -1.
		// Tolerances scale with THIS face edge (not the outer loop), with the
		// local arithmetic floor kept outside the outer-tolerance cap, so a
		// tiny hole's half-edge or far-translated collinear split resolves.
		const dx = pw.x - pu.x
		const dy = pw.y - pu.y
		const l2 = dx * dx + dy * dy
		if (!(l2 > 0)) return -1
		const tt = ((x.x - pu.x) * dx + (x.y - pu.y) * dy) / l2
		const edgeLen = Math.sqrt(l2)
		const edgeTol = edgeCollinearityTol(edgeLen)
		if (tt * edgeLen <= edgeTol || (1 - tt) * edgeLen <= edgeTol) return -1
		return pointSegDist(x, pu, pw) <= edgeTol ? tt * edgeLen : -1
	}
	{
		const cellSize = diag > 0 ? diag / 128 : 1
		const grid = new Map<string, number[]>()
		const cellKey = (x: number, y: number) =>
			`${Math.floor(x / cellSize)}:${Math.floor(y / cellSize)}`
		for (const gv of boundaryVertices) {
			const pt = p2ByGlobal.get(gv)!
			const k = cellKey(pt.x, pt.y)
			const bucket = grid.get(k)
			if (bucket) bucket.push(gv)
			else grid.set(k, [gv])
		}
		const candidatesOnSegment = (pu: V2, pw: V2): Set<number> => {
			const found = new Set<number>()
			const edgeLen = Math.hypot(pw.x - pu.x, pw.y - pu.y)
			const steps = Math.max(1, Math.ceil(edgeLen / (cellSize * 0.5)))
			const seenCells = new Set<string>()
			for (let s = 0; s <= steps; s++) {
				const tt = s / steps
				const cx = Math.floor((pu.x + (pw.x - pu.x) * tt) / cellSize)
				const cy = Math.floor((pu.y + (pw.y - pu.y) * tt) / cellSize)
				for (let dx = -1; dx <= 1; dx++)
					for (let dy = -1; dy <= 1; dy++) {
						const k = `${cx + dx}:${cy + dy}`
						if (seenCells.has(k)) continue
						seenCells.add(k)
						for (const gv of grid.get(k) ?? []) found.add(gv)
					}
			}
			return found
		}
		const result: [number, number, number][] = []
		const stack: [number, number, number][] = [...faces]
		while (stack.length) {
			const f = stack.pop()!
			let splitDone = false
			for (let ei = 0; ei < 3 && !splitDone; ei++) {
				const u = f[ei]
				const w = f[(ei + 1) % 3]
				const third = f[(ei + 2) % 3]
				const pu = p2ByGlobal.get(u)!
				const pw = p2ByGlobal.get(w)!
				const interior: { gv: number; d: number }[] = []
				for (const gv of candidatesOnSegment(pu, pw)) {
					if (gv === u || gv === w || gv === third) continue
					const d = strictlyBetween(p2ByGlobal.get(gv)!, pu, pw)
					if (d >= 0) interior.push({ gv, d })
				}
				if (!interior.length) continue
				interior.sort((a, b) => a.d - b.d)
				let prev = u
				for (const { gv } of interior) {
					stack.push([prev, gv, third])
					prev = gv
				}
				stack.push([prev, w, third])
				splitDone = true
			}
			if (!splitDone) result.push(f)
		}
		faces.length = 0
		faces.push(...result)
	}

	{
		const present = segmentPresent()
		const missing = boundarySegments.filter(([a, b]) => !present.has(edgeKey(a, b)))
		if (missing.length)
			throw new Error(
				`planarFace: could not restore boundary segment ${missing[0][0]}-${missing[0][1]} (collinear split restoration failed)`
			)
	}

	// Final verification: every boundary segment occurs exactly once; no non-manifold edges; normals agree.
	{
		const counts = new Map<string, number>()
		const directed = new Map<string, number>()
		for (const f of faces)
			for (let i = 0; i < 3; i++) {
				const a = f[i]
				const b = f[(i + 1) % 3]
				counts.set(edgeKey(a, b), (counts.get(edgeKey(a, b)) ?? 0) + 1)
				directed.set(`${a}-${b}`, (directed.get(`${a}-${b}`) ?? 0) + 1)
			}
		for (const [a, b] of boundarySegments) {
			const c = counts.get(edgeKey(a, b)) ?? 0
			if (c !== 1)
				throw new Error(
					`planarFace: boundary segment ${a}-${b} occurs ${c} times (expected exactly once)`
				)
		}
		for (const [k, c] of counts)
			if (c > 2) throw new Error(`planarFace: non-manifold edge ${k} shared by ${c} faces`)
		// Orientation: each face normal must agree with orientedUnit.
		const vectors = allPoints.map((p) => new Vector3(p[0], p[1], p[2]))
		for (const f of faces) {
			const a = vectors[f[0]]
			const b = vectors[f[1]]
			const c = vectors[f[2]]
			const n = cross(
				sub([b[0], b[1], b[2]], [a[0], a[1], a[2]]),
				sub([c[0], c[1], c[2]], [a[0], a[1], a[2]])
			)
			if (dot(n, orientedUnit) <= 0)
				throw new Error(
					'planarFace: triangulated face orientation disagrees with the requested normal'
				)
		}
		const mesh = MeshBase.preservingTopology(faces, vectors)
		return mesh
	}
}

export { planarFaceBase as planarFace }
