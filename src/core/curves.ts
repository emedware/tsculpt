import { generation } from './globals'
import { activeControl } from './tessellation'
import { Vector2, v2 } from './types'
import { Contour } from './types/contour'

export type CurvePoint = Vector2 | { x: number; y: number } | readonly [number, number]

export type CurveOptions = {
	/**
	 * Total number of sampled segments. Defaults to a grain-based estimate.
	 * `catmullRom` interpolates every control point, so it requires at least
	 * one segment per span and rejects smaller explicit counts; `bezier` and
	 * `bspline` accept any positive integer and sample the whole curve with
	 * exactly that many segments.
	 */
	segments?: number
	/** Form a closed loop (supported by catmullRom and bspline). */
	closed?: boolean
}

type Pt = { x: number; y: number }

function toPt(p: CurvePoint, fn: string, index: number): Pt {
	if (p == null || (typeof p !== 'object' && !Array.isArray(p))) {
		throw new Error(`${fn}: control point ${index} must be a Vector2, { x, y } or [x, y]`)
	}
	const anyP = p as any
	const x = Array.isArray(p) ? anyP[0] : anyP.x
	const y = Array.isArray(p) ? anyP[1] : anyP.y
	if (
		typeof x !== 'number' ||
		typeof y !== 'number' ||
		!Number.isFinite(x) ||
		!Number.isFinite(y)
	) {
		throw new Error(`${fn}: control point ${index} must have finite coordinates`)
	}
	return { x, y }
}

function validatePoints(points: readonly CurvePoint[], fn: string): Pt[] {
	if (!Array.isArray(points)) throw new Error(`${fn}: points must be an array`)
	return points.map((p, i) => toPt(p, fn, i))
}

function validateSegments(segments: number | undefined, fn: string): number | undefined {
	if (segments === undefined) return undefined
	if (!Number.isInteger(segments) || segments <= 0 || !Number.isFinite(segments)) {
		throw new Error(`${fn}: segments must be a positive integer`)
	}
	return segments
}

function dist(a: Pt, b: Pt): number {
	return Math.hypot(b.x - a.x, b.y - a.y)
}

function polygonLength(pts: Pt[], closed: boolean): number {
	let len = 0
	const n = closed ? pts.length : pts.length - 1
	for (let i = 0; i < n; i++) len += dist(pts[i], pts[(i + 1) % pts.length])
	return len
}

function defaultSegments(pts: Pt[], closed: boolean, fn: string): number {
	const grain = generation.grain
	if (typeof grain !== 'number' || !Number.isFinite(grain) || grain <= 0) {
		throw new Error(`${fn}: generation.grain must be a positive finite number`)
	}
	return Math.max(2, Math.ceil(polygonLength(pts, closed) / grain))
}

export const MAX_CURVE_SEGMENTS = 65536

/**
 * Refine a curve segment count for the global tolerance / angleTolerance
 * controls by repeatedly doubling until every coarse span's true midpoint
 * (taken from a twice-denser sampling) lies within `tolerance` of the
 * chord midpoint and consecutive chord angles lie within
 * `angleTolerance`, then raise the count so every sampled chord is at
 * most `maxEdgeLength`, then cap by `minEdgeLength` down to the structural
 * minimum. The maximum cap wins any min/max conflict, so the min cap is
 * floored at the count required by the maximum. With all controls
 * disabled this returns `initial` unchanged.
 */
function refineCurveSegments(
	initial: number,
	sample: (total: number) => Pt[],
	closed: boolean,
	structuralMinimum: number
): number {
	const tolerance = activeControl(generation.tolerance)
	const angleTolerance = activeControl(generation.angleTolerance)
	let total = initial
	if (tolerance > 0 || angleTolerance > 0) {
		while (total < MAX_CURVE_SEGMENTS) {
			const coarse = sample(total)
			const fine = sample(total * 2)
			const coarseSegs = closed ? coarse.length : coarse.length - 1
			const fineSegs = closed ? fine.length : fine.length - 1
			if (coarseSegs < 1 || fineSegs < 1) break
			let ok = true
			if (tolerance > 0) {
				for (let i = 0; i < coarseSegs && ok; i++) {
					const a = coarse[i]
					const b = coarse[(i + 1) % coarse.length]
					const fineIndex = Math.round(((i + 0.5) * fineSegs) / coarseSegs)
					const mid = fine[fineIndex % fine.length]
					const deviation = Math.hypot(mid.x - (a.x + b.x) / 2, mid.y - (a.y + b.y) / 2)
					if (deviation > tolerance) ok = false
				}
			}
			if (ok && angleTolerance > 0) {
				for (let i = 0; i < coarseSegs; i++) {
					const a = coarse[i]
					const b = coarse[(i + 1) % coarse.length]
					const c = coarse[(i + 2) % coarse.length]
					if (closed || i + 2 < coarse.length) {
						const v1x = b.x - a.x
						const v1y = b.y - a.y
						const v2x = c.x - b.x
						const v2y = c.y - b.y
						const l1 = Math.hypot(v1x, v1y)
						const l2 = Math.hypot(v2x, v2y)
						if (l1 > 0 && l2 > 0) {
							const cos = Math.min(1, Math.max(-1, (v1x * v2x + v1y * v2y) / (l1 * l2)))
							if (Math.acos(cos) > angleTolerance) {
								ok = false
								break
							}
						}
					}
				}
			}
			if (ok) break
			total *= 2
		}
	}
	// maxEdgeLength cap, enforced per chord (checked refinement).
	// First compute the minimal count the maximum cap requires,
	// independently of the current (possibly much larger) grain count, by
	// refining from the structural minimum. That independent requirement
	// — not the current total — floors the minEdgeLength cap below, so a
	// non-binding maximum does not disable the minimum. Then verify the
	// current count against the actual sampled chords.
	const longestChord = (count: number): number => {
		const pts = sample(count)
		let longest = 0
		const n = closed ? pts.length : pts.length - 1
		for (let i = 0; i < n; i++) {
			longest = Math.max(longest, dist(pts[i], pts[(i + 1) % pts.length]))
		}
		return longest
	}
	const refineForMax = (start: number, maxEdge: number): number => {
		let count = start
		for (let guard = 0; guard < 1000 && count < MAX_CURVE_SEGMENTS; guard++) {
			const longest = longestChord(count)
			if (longest <= maxEdge) break
			let next = Math.ceil((count * longest) / maxEdge)
			if (next <= count) next = count + 1
			count = Math.min(MAX_CURVE_SEGMENTS, next)
		}
		return count
	}
	const maxEdge = activeControl(generation.maxEdgeLength)
	let requiredByMax = 0
	if (maxEdge > 0) {
		requiredByMax = refineForMax(structuralMinimum, maxEdge)
		total = refineForMax(Math.max(total, requiredByMax), maxEdge)
		// Verification at the (possibly raised) count is genuine: if it had
		// to go higher, that higher count is the requirement.
		if (total > requiredByMax && longestChord(total) <= maxEdge) {
			// Keep the independent requirement: total may exceed it only
			// because grain/tolerance already asked for more, which the
			// minEdgeLength cap is free to reduce back down to requiredByMax.
		} else {
			requiredByMax = total
		}
	}
	// minEdgeLength cap, enforced per chord (not on average):
	// repeatedly estimate the reduced count from the current shortest
	// sampled chord (chord length scales ~1/total) and verify against the
	// actual sampled chords, down to the structural minimum.
	const minEdge = activeControl(generation.minEdgeLength)
	const minFloor = Math.max(structuralMinimum, requiredByMax)
	if (minEdge > 0) {
		for (let guard = 0; guard < 1000 && total > minFloor; guard++) {
			const pts = sample(total)
			let shortest = Number.POSITIVE_INFINITY
			const n = closed ? pts.length : pts.length - 1
			for (let i = 0; i < n; i++) {
				shortest = Math.min(shortest, dist(pts[i], pts[(i + 1) % pts.length]))
			}
			if (shortest >= minEdge) break
			let next = Math.floor((total * shortest) / minEdge)
			if (next >= total) next = total - 1
			total = Math.max(minFloor, next)
		}
	}
	return total
}

/**
 * Distribute `total` segment steps as evenly as possible across `spans`
 * spans, at least one per span. Callers guarantee `total >= spans` (e.g.
 * `catmullRom` rejects smaller explicit counts instead of silently raising
 * them, which would exceed the requested segment total).
 */
function distribute(total: number, spans: number): number[] {
	const base = Math.floor(total / spans)
	const remainder = total - base * spans
	return Array.from({ length: spans }, (_, i) => base + (i < remainder ? 1 : 0))
}

function dedupeConsecutive(pts: Pt[], closed: boolean): Pt[] {
	const out: Pt[] = []
	for (const p of pts) {
		const last = out[out.length - 1]
		if (!last || last.x !== p.x || last.y !== p.y) out.push({ ...p })
	}
	if (closed && out.length > 1) {
		const first = out[0]
		const last = out[out.length - 1]
		if (first.x === last.x && first.y === last.y) out.pop()
	}
	return out
}

function toContour(pts: Pt[]): Contour {
	return Contour.from(pts.map((p) => v2(p.x, p.y)))
}

function checkConsecutiveDuplicates(pts: Pt[], fn: string, closed: boolean) {
	const n = pts.length
	const limit = closed ? n : n - 1
	for (let i = 0; i < limit; i++) {
		const a = pts[i]
		const b = pts[(i + 1) % n]
		if (a.x === b.x && a.y === b.y) {
			throw new Error(
				`${fn}: consecutive control points must be distinct (points ${i} and ${(i + 1) % n} are identical)`
			)
		}
	}
}

// --- Cubic Bezier (de Casteljau) ---

function cubicBezierAt(pts: Pt[], t: number): Pt {
	if (t <= 0) return { ...pts[0] }
	if (t >= 1) return { ...pts[3] }
	const lerp = (a: Pt, b: Pt) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
	const q0 = lerp(pts[0], pts[1])
	const q1 = lerp(pts[1], pts[2])
	const q2 = lerp(pts[2], pts[3])
	const r0 = lerp(q0, q1)
	const r1 = lerp(q1, q2)
	return lerp(r0, r1)
}

export function bezier(controlPoints: readonly CurvePoint[], options: CurveOptions = {}): Contour {
	const fn = 'bezier'
	const pts = validatePoints(controlPoints, fn)
	if (pts.length !== 4) {
		throw new Error(`${fn} requires exactly 4 control points, received ${pts.length}`)
	}
	const requested = validateSegments(options.segments, fn)
	const sample = (tot: number): Pt[] => {
		const out: Pt[] = []
		for (let i = 0; i <= tot; i++) out.push(cubicBezierAt(pts, i / tot))
		return out
	}
	const total = requested ?? refineCurveSegments(defaultSegments(pts, false, fn), sample, false, 2)
	const sampled = sample(total)
	return toContour(dedupeConsecutive(sampled, false))
}

// --- Centripetal Catmull-Rom ---

const ALPHA = 0.5

function catmullRomAt(p0: Pt, p1: Pt, p2: Pt, p3: Pt, u: number): Pt {
	if (u <= 0) return { ...p1 }
	if (u >= 1) return { ...p2 }
	// Knot vector (Barry-Goldman formulation)
	const t0 = 0
	const t1 = t0 + dist(p0, p1) ** ALPHA
	const t2 = t1 + dist(p1, p2) ** ALPHA
	const t3 = t2 + dist(p2, p3) ** ALPHA
	if (!(t2 > t0) || !(t3 > t1) || !(t3 > t0))
		throw new Error('catmullRom: consecutive control points must be distinct')
	const t = t1 + (t2 - t1) * u // parameter along knot interval [t1, t2]
	// Linear interpolations A1,A2,A3, B1,B2, C
	const A1 = {
		x: ((t1 - t) / (t1 - t0)) * p0.x + ((t - t0) / (t1 - t0)) * p1.x,
		y: ((t1 - t) / (t1 - t0)) * p0.y + ((t - t0) / (t1 - t0)) * p1.y,
	}
	const A2 = {
		x: ((t2 - t) / (t2 - t1)) * p1.x + ((t - t1) / (t2 - t1)) * p2.x,
		y: ((t2 - t) / (t2 - t1)) * p1.y + ((t - t1) / (t2 - t1)) * p2.y,
	}
	const A3 = {
		x: ((t3 - t) / (t3 - t2)) * p2.x + ((t - t2) / (t3 - t2)) * p3.x,
		y: ((t3 - t) / (t3 - t2)) * p2.y + ((t - t2) / (t3 - t2)) * p3.y,
	}
	const B1 = {
		x: ((t2 - t) / (t2 - t0)) * A1.x + ((t - t0) / (t2 - t0)) * A2.x,
		y: ((t2 - t) / (t2 - t0)) * A1.y + ((t - t0) / (t2 - t0)) * A2.y,
	}
	const B2 = {
		x: ((t3 - t) / (t3 - t1)) * A2.x + ((t - t1) / (t3 - t1)) * A3.x,
		y: ((t3 - t) / (t3 - t1)) * A2.y + ((t - t1) / (t3 - t1)) * A3.y,
	}
	return {
		x: ((t2 - t) / (t2 - t1)) * B1.x + ((t - t1) / (t2 - t1)) * B2.x,
		y: ((t2 - t) / (t2 - t1)) * B1.y + ((t - t1) / (t2 - t1)) * B2.y,
	}
}

export function catmullRom(points: readonly CurvePoint[], options: CurveOptions = {}): Contour {
	const fn = 'catmullRom'
	const pts = validatePoints(points, fn)
	const closed = !!options.closed
	if (closed && pts.length < 3)
		throw new Error(`catmullRom requires at least 3 points in closed mode, received ${pts.length}`)
	if (!closed && pts.length < 2)
		throw new Error(`catmullRom requires at least 2 points, received ${pts.length}`)
	checkConsecutiveDuplicates(pts, fn, closed)
	const spans = closed ? pts.length : pts.length - 1
	const requested = validateSegments(options.segments, fn)
	// Catmull-Rom passes through every control point, so each span must be
	// sampled at least once. Reject a smaller explicit count rather than
	// silently raising it (which would exceed the requested total).
	if (requested !== undefined && requested < spans)
		throw new Error(
			`${fn}: segments must be at least ${spans} (one per span) for ${pts.length} control points, received ${requested}`
		)
	let ext: Pt[]
	if (closed) {
		ext = pts
	} else {
		// Reflected phantom endpoints avoid zero-length knot intervals of naive duplication.
		const firstPhantom = { x: 2 * pts[0].x - pts[1].x, y: 2 * pts[0].y - pts[1].y }
		const last = pts[pts.length - 1]
		const prev = pts[pts.length - 2]
		const lastPhantom = { x: 2 * last.x - prev.x, y: 2 * last.y - prev.y }
		ext = [firstPhantom, ...pts, lastPhantom]
	}
	const sample = (tot: number): Pt[] => {
		const steps = distribute(tot, spans)
		const get = (i: number): Pt => {
			if (closed) return ext[((i % spans) + spans) % spans]
			return ext[i + 1] // ext offset by phantom; span i uses ext[i..i+3], handled below
		}
		const out: Pt[] = []
		for (let sIdx = 0; sIdx < spans; sIdx++) {
			const [p0, p1, p2, p3] = closed
				? [get(sIdx - 1), get(sIdx), get(sIdx + 1), get(sIdx + 2)]
				: [ext[sIdx], ext[sIdx + 1], ext[sIdx + 2], ext[sIdx + 3]]
			for (let j = 0; j < steps[sIdx]; j++) out.push(catmullRomAt(p0, p1, p2, p3, j / steps[sIdx]))
		}
		if (!closed) out.push({ ...pts[pts.length - 1] })
		return out
	}
	const total =
		requested ??
		refineCurveSegments(
			Math.max(spans, defaultSegments(pts, closed, fn)),
			sample,
			closed,
			Math.max(2, spans)
		)
	const sampled = sample(total)
	return toContour(dedupeConsecutive(sampled, closed))
}

// --- Cubic B-spline ---

function deBoor(pts: Pt[], knots: number[], degree: number, u: number): Pt {
	const n = pts.length - 1
	const maxU = knots[knots.length - degree - 2]
	let k: number
	if (u <= knots[degree]) k = degree
	else if (u >= maxU) k = n
	else {
		k = degree
		while (k < n && u >= knots[k + 1]) k++
	}
	// d[j] for j = k-degree .. k
	const d: Pt[] = []
	for (let j = 0; j <= degree; j++) d.push({ ...pts[k - degree + j] })
	for (let r = 1; r <= degree; r++) {
		for (let j = degree; j >= r; j--) {
			const i = k - degree + j
			const denom = knots[i + degree - r + 1] - knots[i]
			const alpha = denom === 0 ? 0 : (u - knots[i]) / denom
			d[j] = {
				x: (1 - alpha) * d[j - 1].x + alpha * d[j].x,
				y: (1 - alpha) * d[j - 1].y + alpha * d[j].y,
			}
		}
	}
	return d[degree]
}

function clampedKnots(count: number): number[] {
	const degree = 3
	const last = count - degree // number of spans = count-3, domain [0, count-3]
	const knots: number[] = []
	for (let i = 0; i < count + degree + 1; i++) {
		if (i < degree + 1) knots.push(0)
		else if (i >= count) knots.push(last)
		else knots.push(i - degree)
	}
	return knots
}

function periodicBsplineAt(pts: Pt[], index: number, t: number): Pt {
	const n = pts.length
	const at = (i: number) => pts[((i % n) + n) % n]
	const p0 = at(index - 1)
	const p1 = at(index)
	const p2 = at(index + 1)
	const p3 = at(index + 2)
	const t2 = t * t
	const t3 = t2 * t
	const w0 = (1 - t) ** 3 / 6
	const w1 = (3 * t3 - 6 * t2 + 4) / 6
	const w2 = (-3 * t3 + 3 * t2 + 3 * t + 1) / 6
	const w3 = t3 / 6
	return {
		x: w0 * p0.x + w1 * p1.x + w2 * p2.x + w3 * p3.x,
		y: w0 * p0.y + w1 * p1.y + w2 * p2.y + w3 * p3.y,
	}
}

export function bspline(points: readonly CurvePoint[], options: CurveOptions = {}): Contour {
	const fn = 'bspline'
	const pts = validatePoints(points, fn)
	const closed = !!options.closed
	if (closed && pts.length < 3)
		throw new Error(`bspline requires at least 3 points in closed mode, received ${pts.length}`)
	if (!closed && pts.length < 4)
		throw new Error(`bspline requires at least 4 points in open mode, received ${pts.length}`)
	const requested = validateSegments(options.segments, fn)

	// Sampling runs over the whole parameter domain in `total` equal steps,
	// independent of the knot-span count: the curve is defined over the
	// entire domain, so any positive `segments` count is honoured exactly
	// (no span has to be visited at an interior knot).
	if (closed) {
		checkConsecutiveDuplicates(pts, fn, true)
		const spans = pts.length
		const sample = (tot: number): Pt[] => {
			const out: Pt[] = []
			for (let i = 0; i < tot; i++) {
				const u = (i * spans) / tot
				const span = Math.floor(u)
				out.push(periodicBsplineAt(pts, span, u - span))
			}
			return out
		}
		const total =
			requested ??
			refineCurveSegments(
				Math.max(spans, defaultSegments(pts, true, fn)),
				sample,
				true,
				Math.max(2, spans)
			)
		return toContour(dedupeConsecutive(sample(total), true))
	}

	const knots = clampedKnots(pts.length)
	const spans = pts.length - 3
	const domainMax = spans // last knot value
	const sample = (tot: number): Pt[] => {
		const out: Pt[] = []
		for (let i = 0; i <= tot; i++) {
			if (i === 0) {
				out.push({ ...pts[0] })
				continue
			}
			if (i === tot) {
				out.push({ ...pts[pts.length - 1] })
				continue
			}
			const u = Math.min((i * domainMax) / tot, domainMax)
			out.push(deBoor(pts, knots, 3, u))
		}
		return out
	}
	const total =
		requested ??
		refineCurveSegments(
			Math.max(spans, defaultSegments(pts, false, fn)),
			sample,
			false,
			Math.max(2, spans)
		)
	return toContour(dedupeConsecutive(sample(total), false))
}
