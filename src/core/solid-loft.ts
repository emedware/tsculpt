import { analyzeGeometry } from './geometry-utils'
import { epsilon } from './math'
import { type NamedCollection, normalizeNamedCollection } from './named-collections'
import { VectorMap } from './optimizations'
import { planarFaceBase } from './planar-face'
import { Vector3 } from './types/bunches'
import type { AContour, APolygon } from './types/contour'
import { MeshBase } from './types/mesh'

/** A closed 2D profile placed in 3D: `(u, v) ↦ origin + u·xAxis + v·yAxis`. */
export interface LoftSection {
	contour: AContour
	origin: Vector3 | readonly [number, number, number]
	xAxis: Vector3 | readonly [number, number, number]
	yAxis: Vector3 | readonly [number, number, number]
	/**
	 * Persistent through-holes matched across sections by `id`. Each hole is
	 * a 2D loop in the same section coordinates as `contour`. Alternatively
	 * holes may live in `contour`'s shape with ids supplied via `holeIds`
	 * (parallel to the shape holes) or an `id` property on each hole polygon.
	 * Explicit holes accept an identified array or a record keyed by hole id.
	 */
	holes?: LoftHolesInput
	/** Ids parallel to `contour[0].holes` when holes are carried by the shape. */
	holeIds?: readonly string[]
}

/** One hole loop payload without identity, used by keyed hole records. */
export interface LoftHolePayload {
	/** The hole loop: a polygon, plain `{x,y}` points, or a single-shape contour. */
	polygon?: APolygon | readonly { x: number; y: number }[]
	contour?: AContour
	points?: readonly { x: number; y: number }[]
	ring?: APolygon | readonly { x: number; y: number }[]
}

/** One identified hole loop of a loft section, in section (2D) coordinates. */
export interface LoftHoleInput extends LoftHolePayload {
	id: string
}

/** Explicit section holes: identified array or record keyed by persistent id. */
export type LoftHolesInput = readonly LoftHoleInput[] | NamedCollection<LoftHolePayload>

/** Holes under their persistent ids; alias kept for readability at call sites. */
export type LoftHole = LoftHoleInput

export type LoftCorrespondence = 'auto' | 'index'

/**
 * An explicit paired seam anchor: vertex `a` of the lower section of a pair
 * corresponding to vertex `b` of the upper section. Anchors split a ring pair
 * into spans that are matched span-by-span; without `pair` an anchor applies
 * to every consecutive section pair. Tuple form `[a, b]` and the aliases
 * `{ from, to }` / `{ first, second }` are also accepted at runtime.
 */
export interface LoftSeamAnchor {
	a: number
	b: number
	pair?: number
}
export type LoftAnchor = LoftSeamAnchor | readonly [number, number]

export interface LoftSolidOptions {
	/** Cap the first and last sections. Default `true`; `false` leaves an open strip. */
	caps?: boolean
	/**
	 * Correspondence mode. Default: `index` pairing for equal vertex counts,
	 * `auto` (deterministic nearest seam + normalized-perimeter merge) for
	 * unequal counts. `index` is strict: unequal counts are rejected.
	 */
	correspondence?: LoftCorrespondence
	/** Alias for `correspondence`. */
	mode?: LoftCorrespondence | 'indexed' | 'automatic'
	/** Alias for `correspondence`. */
	matching?: LoftCorrespondence | 'indexed' | 'automatic'
	/** Explicit paired seam anchors (see `LoftSeamAnchor`). */
	anchors?: readonly LoftAnchor[]
	/** Alias for `anchors`. */
	seamAnchors?: readonly LoftAnchor[]
}

type V3 = readonly [number, number, number]
type Pt2 = { x: number; y: number }

function components(value: unknown, label: string): [number, number, number] {
	const raw = Array.isArray(value)
		? [value[0], value[1], value[2]]
		: [(value as { x?: number })?.x, (value as { y?: number })?.y, (value as { z?: number })?.z]
	if (!raw || raw.length !== 3 || !raw.every((c) => typeof c === 'number' && Number.isFinite(c)))
		throw new Error(`${label} must have finite components`)
	return raw as [number, number, number]
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: V3, b: V3): V3 => [
	a[1] * b[2] - a[2] * b[1],
	a[2] * b[0] - a[0] * b[2],
	a[0] * b[1] - a[1] * b[0],
]
const len = (a: V3): number => Math.hypot(a[0], a[1], a[2])

interface Ring {
	/** 2D section-coordinate points, in traversal order (copies; inputs are never mutated). */
	pts: Pt2[]
	/** Placed 3D points, parallel to `pts`. */
	placed: Vector3[]
	/** Sign of Newell placed normal · frame normal: traversal direction. */
	winding: number
}

interface HoleRing extends Ring {
	id: string
}

interface Prepared {
	origin: [number, number, number]
	xAxis: [number, number, number]
	yAxis: [number, number, number]
	winding: number
	outer: Ring
	holes: Map<string, HoleRing>
}

function ringPoints(raw: unknown, label: string): { pts: Pt2[]; polygon?: APolygon } {
	if (!raw || typeof raw !== 'object') throw new Error(`${label} must have finite vertices`)
	const rawArr = (raw as { array?: unknown }).array
	const firstOf = Array.isArray(rawArr) ? rawArr[0] : Array.isArray(raw) ? raw[0] : undefined
	const isPointList =
		Array.isArray(rawArr) &&
		firstOf &&
		typeof firstOf === 'object' &&
		'x' in (firstOf as object) &&
		'y' in (firstOf as object) &&
		!('polygon' in (firstOf as object))
	if (!isPointList && !Array.isArray(raw)) {
		// A contour: take its single shape's polygon.
		const contour = raw as AContour
		if (typeof contour.length === 'number' && contour[0] && 'polygon' in contour[0]) {
			if (contour.length !== 1)
				throw new Error(`${label} must hold a single polygon (got ${contour.length} shapes)`)
			const poly = contour[0].polygon as APolygon
			return { pts: [...poly.array].map((v) => ({ x: v.x, y: v.y })), polygon: poly }
		}
	}
	// An APolygon (has .array of points) or a plain point array.
	const arr = (isPointList ? rawArr : Array.isArray(raw) ? raw : undefined) as Pt2[] | undefined
	if (!arr || arr.length < 3) throw new Error(`${label} must have at least 3 vertices`)
	const pts = arr.map((v) => {
		if (!v || !Number.isFinite(v.x) || !Number.isFinite(v.y))
			throw new Error(`${label} vertices must have finite components`)
		return { x: v.x, y: v.y }
	})
	return { pts, polygon: isPointList ? (raw as APolygon) : undefined }
}

function placedPoints(
	pts: readonly Pt2[],
	origin: [number, number, number],
	xAxis: [number, number, number],
	yAxis: [number, number, number],
	label: string
): Vector3[] {
	const placed = pts.map(
		(v) =>
			new Vector3(
				origin[0] + v.x * xAxis[0] + v.y * yAxis[0],
				origin[1] + v.x * xAxis[1] + v.y * yAxis[1],
				origin[2] + v.x * xAxis[2] + v.y * yAxis[2]
			)
	)
	if (!placed.every((p) => p.every(Number.isFinite)))
		throw new Error(`${label}: placed contour vertices must be finite`)
	return placed
}

function ringWinding(placed: readonly Vector3[], frameNormal: V3, label: string): number {
	let nx = 0
	let ny = 0
	let nz = 0
	for (let k = 0; k < placed.length; k++) {
		const a = placed[k]
		const b = placed[(k + 1) % placed.length]
		nx += (a[1] - b[1]) * (a[2] + b[2])
		ny += (a[2] - b[2]) * (a[0] + b[0])
		nz += (a[0] - b[0]) * (a[1] + b[1])
	}
	const winding = dot([nx, ny, nz], frameNormal)
	if (winding === 0 || !Number.isFinite(winding))
		throw new Error(
			`${label}: contour has zero signed area (degenerate polygon); a polygon with non-zero area is required`
		)
	return winding
}

function resolveCorrespondence(options: LoftSolidOptions): LoftCorrespondence | undefined {
	const raw = options?.correspondence ?? options?.mode ?? options?.matching
	if (raw === undefined) return undefined
	if (raw === 'index' || (raw as string) === 'indexed' || (raw as string) === 'strict')
		return 'index'
	if (raw === 'auto' || (raw as string) === 'automatic') return 'auto'
	throw new Error(
		`loftSolid: invalid correspondence ${JSON.stringify(raw)}: expected 'auto' or 'index'`
	)
}

interface ParsedAnchor {
	a: number
	b: number
	pair?: number
}

function parseAnchors(options: LoftSolidOptions, pairCount: number): ParsedAnchor[][] {
	const perPair: ParsedAnchor[][] = Array.from({ length: pairCount }, () => [])
	const raw = (options?.anchors ?? options?.seamAnchors ?? []) as readonly unknown[]
	if (!Array.isArray(raw))
		throw new Error('loftSolid: anchors must be an array of paired seam anchors')
	const push = (item: unknown, defaultPair?: number) => {
		let a: unknown
		let b: unknown
		let pair: unknown = defaultPair
		if (Array.isArray(item)) [a, b] = item
		else if (item && typeof item === 'object') {
			const o = item as Record<string, unknown>
			a = o.a ?? o.from ?? o.first ?? o[0]
			b = o.b ?? o.to ?? o.second ?? o[1]
			pair = o.pair ?? o.section ?? o.pairIndex ?? defaultPair
		}
		if (
			typeof a !== 'number' ||
			typeof b !== 'number' ||
			!Number.isInteger(a) ||
			!Number.isInteger(b)
		)
			throw new Error(
				`loftSolid: seam anchor ${JSON.stringify(item)} must pair integer vertex indices (a, b)`
			)
		const anchor: ParsedAnchor = { a, b }
		if (pair !== undefined) {
			if (typeof pair !== 'number' || !Number.isInteger(pair) || pair < 0 || pair >= pairCount)
				throw new Error(
					`loftSolid: seam anchor {a:${a}, b:${b}} names invalid section pair ${JSON.stringify(pair)}`
				)
			anchor.pair = pair
			perPair[pair].push(anchor)
		} else {
			for (const list of perPair) list.push(anchor)
		}
	}
	for (let idx = 0; idx < raw.length; idx++) {
		const item = raw[idx]
		// Per-pair nested lists: anchors[k] applies to pair k.
		if (
			Array.isArray(item) &&
			item.length > 0 &&
			item.every((e) => e && typeof e === 'object' && !Array.isArray(e))
		) {
			for (const e of item as unknown[]) push(e, idx < pairCount ? idx : undefined)
		} else push(item)
	}
	return perPair
}

/** Cumulative normalized perimeter params for a span sequence (index 0 → 0). */
function spanParams(pts: readonly Pt2[], seq: readonly number[]): number[] {
	const params = [0]
	let total = 0
	for (let k = 1; k < seq.length; k++) {
		const a = pts[seq[k - 1]]
		const b = pts[seq[k]]
		total += Math.hypot(b.x - a.x, b.y - a.y)
		params.push(total)
	}
	if (total > 0) for (let k = 0; k < params.length; k++) params[k] /= total
	return params
}

function rotateSeq(start: number, n: number): number[] {
	return Array.from({ length: n }, (_, k) => (start + k) % n)
}

/**
 * Deterministic nearest seam in section coordinates; index tie-breaks.
 * Exact nearest neighbour over B via a balanced KD-tree (median splits,
 * so depth stays logarithmic for any coordinate spread): queries far
 * outside B's bounding box, tiny bounding boxes and large-aspect rings
 * all terminate promptly, with no cell-ring enumeration. Ties resolve
 * by (distance, a-index, b-index) exactly as a brute-force scan would:
 * rows scan in order and only a strictly nearer row replaces the seam,
 * while within a row equal distances keep the smaller b-index.
 */
function nearestSeam(a: readonly Pt2[], b: readonly Pt2[]): [number, number] {
	interface KdNode {
		j: number
		dim: 0 | 1
		left?: KdNode
		right?: KdNode
	}
	const build = (indices: number[], depth: number): KdNode | undefined => {
		if (indices.length === 0) return undefined
		const dim = (depth % 2) as 0 | 1
		const key = dim === 0 ? 'x' : 'y'
		const sorted = [...indices].sort((x, y) => b[x][key] - b[y][key] || x - y)
		const mid = sorted.length >> 1
		return {
			j: sorted[mid],
			dim,
			left: build(sorted.slice(0, mid), depth + 1),
			right: build(sorted.slice(mid + 1), depth + 1),
		}
	}
	const root = build(
		Array.from({ length: b.length }, (_, j) => j),
		0
	)
	let best = Number.POSITIVE_INFINITY
	let bi = 0
	let bj = 0
	for (let i = 0; i < a.length; i++) {
		const p = a[i]
		let bestI = Number.POSITIVE_INFINITY
		let bestJ = Number.POSITIVE_INFINITY
		const search = (node: KdNode | undefined): void => {
			if (!node) return
			const q = b[node.j]
			const d = Math.hypot(p.x - q.x, p.y - q.y)
			if (d < bestI || (d === bestI && node.j < bestJ)) {
				bestI = d
				bestJ = node.j
			}
			const diff = node.dim === 0 ? p.x - q.x : p.y - q.y
			const near = diff <= 0 ? node.left : node.right
			const far = diff <= 0 ? node.right : node.left
			search(near)
			// Far-side points are at least |diff| away. Explore only if they
			// could still win this row: a nearer point there, or an equally
			// near point with a smaller b-index (only relevant when this
			// row can still beat the incumbent seam strictly).
			if (Math.abs(diff) <= bestI && (bestI < best || Math.abs(diff) < best)) search(far)
		}
		search(root)
		// Rows scan in order: equal distances never replace an earlier seam.
		if (bestJ !== Number.POSITIVE_INFINITY && bestI < best) {
			best = bestI
			bi = i
			bj = bestJ
		}
	}
	return [bi, bj]
}

/**
 * Validate anchors for one pair and return them sorted along ring A starting
 * at the first anchor. Throws on out-of-range, duplicate or crossing anchors.
 */
function validateAnchors(
	anchors: readonly ParsedAnchor[],
	nA: number,
	nB: number,
	pairIndex: number,
	ringLabel: string
): ParsedAnchor[] {
	if (anchors.length === 0) return []
	const seenA = new Set<number>()
	const seenB = new Set<number>()
	for (const anchor of anchors) {
		if (anchor.a < 0 || anchor.a >= nA || anchor.b < 0 || anchor.b >= nB)
			throw new Error(
				`loftSolid: seam anchor {a:${anchor.a}, b:${anchor.b}} is out of range for section pair ${pairIndex} (${ringLabel}: ${nA} x ${nB} vertices)`
			)
		if (seenA.has(anchor.a) || seenB.has(anchor.b))
			throw new Error(
				`loftSolid: duplicate seam anchor {a:${anchor.a}, b:${anchor.b}} for section pair ${pairIndex} (${ringLabel}): each vertex may be anchored once`
			)
		seenA.add(anchor.a)
		seenB.add(anchor.b)
	}
	const sorted = [...anchors].sort((p, q) => p.a - q.a)
	const a0 = sorted[0].a
	const b0 = sorted[0].b
	const posA = (x: number) => (x - a0 + nA) % nA
	const posB = (y: number) => (y - b0 + nB) % nB
	const ordered = [...anchors].sort((p, q) => posA(p.a) - posA(q.a))
	let prevPosB = -1
	for (const anchor of ordered) {
		const pb = posB(anchor.b)
		if (pb <= prevPosB)
			throw new Error(
				`loftSolid: crossed seam anchors for section pair ${pairIndex} (${ringLabel}): anchor (a:${anchor.a}, b:${anchor.b}) crosses an earlier anchor; anchors must keep the same order around both rings`
			)
		prevPosB = pb
	}
	return ordered
}

/** Vertex sequence following traversal from `start` to `end` inclusive. */
function spanSeq(start: number, end: number, n: number): number[] {
	const seq = [start]
	let cur = start
	while (cur !== end) {
		cur = (cur + 1) % n
		seq.push(cur)
		if (seq.length > n) throw new Error('loftSolid: internal anchor span error')
	}
	return seq
}

interface FaceRec {
	tri: [number, number, number]
	pair: number
}

/**
 * Merge two matched spans by normalized edge midpoints (linear time).
 * A long edge advances near its center, distributing shorter edges across
 * its two endpoints. Equal midpoint events advance both rings for a quad.
 */
function mergeSpans(
	ringA: Ring,
	ringB: Ring,
	seqA: readonly number[],
	seqB: readonly number[],
	flip: boolean,
	indicesA: readonly number[],
	indicesB: readonly number[],
	out: FaceRec[],
	pairIndex: number
): void {
	const pushTri = (t: [number, number, number]) =>
		out.push({ tri: flip ? [t[0], t[2], t[1]] : t, pair: pairIndex })
	const paramsA = spanParams(ringA.pts, seqA)
	const paramsB = spanParams(ringB.pts, seqB)
	let i = 0
	let j = 0
	const idxA = (k: number) => indicesA[seqA[k]]
	const idxB = (k: number) => indicesB[seqB[k]]
	while (i + 1 < seqA.length || j + 1 < seqB.length) {
		const nextA = i + 1 < seqA.length ? (paramsA[i] + paramsA[i + 1]) / 2 : Number.POSITIVE_INFINITY
		const nextB = j + 1 < seqB.length ? (paramsB[j] + paramsB[j + 1]) / 2 : Number.POSITIVE_INFINITY
		if (i + 1 < seqA.length && j + 1 < seqB.length && Math.abs(nextA - nextB) <= 1e-12) {
			// Quad (a0,a1,b1,b0) split along a1-b0.
			pushTri([idxA(i), idxA(i + 1), idxB(j)])
			pushTri([idxA(i + 1), idxB(j + 1), idxB(j)])
			i++
			j++
		} else if (nextA <= nextB) {
			pushTri([idxA(i), idxA(i + 1), idxB(j)])
			i++
		} else {
			pushTri([idxA(i), idxB(j + 1), idxB(j)])
			j++
		}
	}
}

/** Build side faces for one matched ring pair (outer or one hole id). */
function loftRingPair(
	ringA: Ring,
	ringB: Ring,
	indicesA: readonly number[],
	indicesB: readonly number[],
	explicitMode: LoftCorrespondence | undefined,
	anchors: readonly ParsedAnchor[],
	flipForCCW: boolean,
	out: FaceRec[],
	pairIndex: number,
	ringLabel: string
): void {
	const flip = flipForCCW ? Math.sign(ringA.winding) < 0 : Math.sign(ringA.winding) > 0
	const nA = ringA.pts.length
	const nB = ringB.pts.length
	// Explicit index correspondence is strict for every ring, with or
	// without anchors: anchors never turn it into automatic matching.
	if (explicitMode === 'index' && nA !== nB)
		throw new Error(
			`loftSolid: vertex-count mismatch in ${ringLabel} for section pair ${pairIndex}: section ${pairIndex} has ${nA} vertices but section ${pairIndex + 1} has ${nB}; strict index correspondence requires the same vertex count`
		)
	const mode: 'index' | 'auto' = explicitMode ?? (nA === nB ? 'index' : 'auto')
	if (anchors.length > 0) {
		const ordered = validateAnchors(anchors, nA, nB, pairIndex, ringLabel)
		if (ordered.length === 1) {
			// A lone anchor is the seam: match the full ring from it.
			const { a, b } = ordered[0]
			mergeSpans(
				ringA,
				ringB,
				[...rotateSeq(a, nA), a],
				[...rotateSeq(b, nB), b],
				flip,
				indicesA,
				indicesB,
				out,
				pairIndex
			)
			return
		}
		for (let k = 0; k < ordered.length; k++) {
			const cur = ordered[k]
			const nxt = ordered[(k + 1) % ordered.length]
			mergeSpans(
				ringA,
				ringB,
				spanSeq(cur.a, nxt.a, nA),
				spanSeq(cur.b, nxt.b, nB),
				flip,
				indicesA,
				indicesB,
				out,
				pairIndex
			)
		}
		return
	}
	if (mode === 'index') {
		if (nA !== nB)
			throw new Error(
				`loftSolid: vertex-count mismatch in ${ringLabel} for section pair ${pairIndex}: section ${pairIndex} has ${nA} vertices but section ${pairIndex + 1} has ${nB}; strict index correspondence requires the same vertex count`
			)
		// Direct per-index quads (no perimeter merge in index mode):
		// vertex j of each ring forms one quad with vertex j+1.
		const pushTri = (t: [number, number, number]) =>
			out.push({ tri: flip ? [t[0], t[2], t[1]] : t, pair: pairIndex })
		for (let j = 0; j < nA; j++) {
			const a0 = indicesA[j]
			const a1 = indicesA[(j + 1) % nA]
			const b0 = indicesB[j]
			const b1 = indicesB[(j + 1) % nB]
			pushTri([a0, a1, b0])
			pushTri([a1, b1, b0])
		}
		return
	}
	const [sa, sb] = nearestSeam(ringA.pts, ringB.pts)
	mergeSpans(
		ringA,
		ringB,
		[...rotateSeq(sa, nA), sa],
		[...rotateSeq(sb, nB), sb],
		flip,
		indicesA,
		indicesB,
		out,
		pairIndex
	)
}

// --- intersecting-strip detection -------------------------------------------

function segTriCrosses(p0: V3, p1: V3, t0: V3, t1: V3, t2: V3): boolean {
	const e1 = sub(t1, t0)
	const e2 = sub(t2, t0)
	const d = sub(p1, p0)
	const pv = cross(d, e2)
	const det = dot(e1, pv)
	if (Math.abs(det) < 1e-30) return false
	const tv = sub(p0, t0)
	const u = dot(tv, pv) / det
	// Barycentric/parameter tolerance comfortably above quantization
	// noise (vertices are snapped to a 1e-6 grid), so contacts at a
	// shared vertex or along an edge are not misread as crossings;
	// genuine boundary crossings are caught by segSegCrosses below.
	const eps = 1e-5
	if (u <= eps || u >= 1 - eps) return false
	const qv = cross(tv, e1)
	const v = dot(d, qv) / det
	if (v <= eps || u + v >= 1 - eps) return false
	const t = dot(e2, qv) / det
	return t > eps && t < 1 - eps
}

/** Proper interior segment/segment crossing in 3D (closest approach ~0). */
function segSegCrosses(p0: V3, p1: V3, q0: V3, q1: V3, tol: number): boolean {
	const d1 = sub(p1, p0)
	const d2 = sub(q1, q0)
	const r = sub(p0, q0)
	const a = dot(d1, d1)
	const e = dot(d2, d2)
	const f = dot(d2, r)
	if (a <= 0 || e <= 0) return false
	const c = dot(d1, r)
	const b = dot(d1, d2)
	const denom = a * e - b * b
	let s = denom > 0 ? (b * f - c * e) / denom : 0
	s = Math.min(1, Math.max(0, s))
	let t = e > 0 ? (b * s + f) / e : 0
	if (t < 0) {
		t = 0
		s = Math.min(1, Math.max(0, -c / a))
	} else if (t > 1) {
		t = 1
		s = Math.min(1, Math.max(0, (b - c) / a))
	}
	const cx = p0[0] + d1[0] * s - (q0[0] + d2[0] * t)
	const cy = p0[1] + d1[1] * s - (q0[1] + d2[1] * t)
	const cz = p0[2] + d1[2] * s - (q0[2] + d2[2] * t)
	const eps = 1e-7
	return Math.hypot(cx, cy, cz) <= tol && s > eps && s < 1 - eps && t > eps && t < 1 - eps
}

function trianglesCross(pa: readonly V3[], pb: readonly V3[], scale: number): boolean {
	const tol = Math.max(scale, 1) * 1e-9 + 2e-6
	for (let e = 0; e < 3; e++)
		if (segTriCrosses(pa[e], pa[(e + 1) % 3], pb[0], pb[1], pb[2])) return true
	for (let e = 0; e < 3; e++)
		if (segTriCrosses(pb[e], pb[(e + 1) % 3], pa[0], pa[1], pa[2])) return true
	// Coplanar/boundary crossings land on triangle edges, which the
	// strict segment/triangle test rejects; proper edge/edge interior
	// crossings catch those (e.g. a 180° twist).
	for (let e = 0; e < 3; e++)
		for (let g = 0; g < 3; g++)
			if (segSegCrosses(pa[e], pa[(e + 1) % 3], pb[g], pb[(g + 1) % 3], tol)) return true
	return false
}

function checkIntersectingStrips(faces: readonly FaceRec[], vectors: readonly Vector3[]): void {
	const pts = faces.map((f) => f.tri.map((i) => vectors[i] as unknown as V3))
	// AABB sweep on X: only X-overlapping face pairs can intersect,
	// avoiding the quadratic blow-up of an all-pairs scan.
	const boxes = pts.map((tri) => {
		const min: V3 = [
			Math.min(tri[0][0], tri[1][0], tri[2][0]),
			Math.min(tri[0][1], tri[1][1], tri[2][1]),
			Math.min(tri[0][2], tri[1][2], tri[2][2]),
		]
		const max: V3 = [
			Math.max(tri[0][0], tri[1][0], tri[2][0]),
			Math.max(tri[0][1], tri[1][1], tri[2][1]),
			Math.max(tri[0][2], tri[1][2], tri[2][2]),
		]
		return { min, max, diag: len(sub(max, min)) }
	})
	const order = boxes.map((_, i) => i).sort((x, y) => boxes[x].min[0] - boxes[y].min[0])
	const active: number[] = []
	for (const i of order) {
		for (let k = active.length - 1; k >= 0; k--) {
			const j = active[k]
			if (boxes[j].max[0] < boxes[i].min[0]) {
				active.splice(k, 1)
				continue
			}
			const a = faces[i].tri
			const b = faces[j].tri
			// Exclude only edge-adjacent faces (sharing an edge, i.e. two
			// vertices); faces meeting at a single vertex are still
			// checked, with shared-endpoint contacts excluded by the
			// interior-parameter tests above.
			if (a.filter((x) => b.includes(x)).length >= 2) continue
			if (
				boxes[i].min[1] > boxes[j].max[1] ||
				boxes[j].min[1] > boxes[i].max[1] ||
				boxes[i].min[2] > boxes[j].max[2] ||
				boxes[j].min[2] > boxes[i].max[2]
			)
				continue
			if (trianglesCross(pts[i], pts[j], Math.max(boxes[i].diag, boxes[j].diag))) {
				const [first, second] = i < j ? [i, j] : [j, i]
				throw new Error(
					`loftSolid: intersecting strips between sections ${faces[first].pair} and ${faces[first].pair + 1} and sections ${faces[second].pair} and ${faces[second].pair + 1}: side faces ${first} (sections ${faces[first].pair}-${faces[first].pair + 1}) and ${second} (sections ${faces[second].pair}-${faces[second].pair + 1}) intersect; section correspondence produces crossing geometry`
				)
			}
		}
		active.push(i)
	}
}

/**
 * Build a closed, outward-oriented solid through an ordered list of placed
 * 2D profiles. Equal vertex counts pair by index by default; unequal counts
 * are matched automatically (deterministic nearest seam in section
 * coordinates, then a linear normalized-perimeter merge). `correspondence:
 * 'index'` forces strict index pairing and `'auto'` forces automatic
 * matching; `anchors` pin explicit paired vertices. Through holes matched by
 * persistent id are preserved: inner walls are reversed and caps are
 * triangulated with the holes left open. Consistently clockwise-traversed
 * sections are accepted and flipped outward.
 *
 * Every section must hold a single outer polygon, all sections must share
 * the same set of hole ids and consistent winding, and each frame must be
 * finite with distinct non-parallel axes.
 */
export async function loftSolidBase(
	sections: readonly LoftSection[],
	options: LoftSolidOptions = {}
): Promise<MeshBase> {
	if (!Array.isArray(sections) || sections.length < 2)
		throw new Error('loftSolid: lofting needs at least two sections')

	const caps = options?.caps !== false
	const correspondence = resolveCorrespondence(options ?? {})
	const anchorsPerPair = parseAnchors(options ?? {}, sections.length - 1)
	const prepared: Prepared[] = []

	for (let i = 0; i < sections.length; i++) {
		const section = sections[i]
		const label = `loftSolid section ${i}`
		if (!section || typeof section !== 'object')
			throw new Error(
				`${label}: loft section must be an object with contour, origin, xAxis and yAxis`
			)
		const contour = section.contour as AContour | undefined
		if (
			!contour ||
			typeof contour !== 'object' ||
			typeof (contour as { length?: unknown }).length !== 'number'
		)
			throw new Error(`${label}: contour is required and must be a Contour`)
		if (contour.length !== 1)
			throw new Error(
				`${label}: loft sections take a single outer polygon (got ${contour.length} shapes); a single outer polygon is required`
			)
		const shape = contour[0]
		if (!shape || !shape.polygon)
			throw new Error(`${label}: loft sections take a single outer polygon`)
		const outerSrc = ringPoints(shape.polygon as APolygon, label)
		const polygon = outerSrc.pts
		if (polygon.length < 3)
			throw new Error(
				`${label}: loft sections take a single outer polygon with at least 3 vertices (got ${polygon.length})`
			)

		const origin = components(section.origin, `${label}: invalid frame origin`)
		const xAxis = components(section.xAxis, `${label}: invalid frame xAxis`)
		const yAxis = components(section.yAxis, `${label}: invalid frame yAxis`)
		const xLen = len(xAxis)
		const yLen = len(yAxis)
		if (xLen === 0) throw new Error(`${label}: invalid frame xAxis: axis must be non-zero`)
		if (yLen === 0) throw new Error(`${label}: invalid frame yAxis: axis must be non-zero`)
		const frameNormal = cross(xAxis, yAxis)
		if (!(len(frameNormal) > 1e-12 * xLen * yLen))
			throw new Error(
				`${label}: invalid frame: xAxis and yAxis must be non-parallel (axes must point in distinct, non-parallel directions)`
			)

		const placed = placedPoints(polygon, origin, xAxis, yAxis, label)
		const winding = ringWinding(placed, frameNormal, label)
		const outer: Ring = { pts: polygon, placed, winding }

		// --- holes: explicit section holes, else shape holes with ids ---
		const holes = new Map<string, HoleRing>()
		const addHole = (id: unknown, src: { pts: Pt2[] }, holeLabel: string) => {
			if (typeof id !== 'string' || id.length === 0)
				throw new Error(
					`${label}: missing hole ID for ${holeLabel}; through holes must carry a persistent id matched across sections`
				)
			if (holes.has(id)) throw new Error(`${label}: duplicate hole ID ${JSON.stringify(id)}`)
			const hPlaced = placedPoints(src.pts, origin, xAxis, yAxis, holeLabel)
			const hWinding = ringWinding(hPlaced, frameNormal, holeLabel)
			holes.set(id, { id, pts: src.pts, placed: hPlaced, winding: hWinding })
		}
		const explicitHoles = (section as LoftSection).holes
		const shapeHoles = (shape.holes ?? []) as readonly APolygon[]
		if (explicitHoles !== undefined && shapeHoles.length > 0)
			throw new Error(
				`${label}: holes supplied both in the section 'holes' list and in the contour shape; supply them in one place (an explicit 'holes' list, even empty, takes precedence and does not fall back to shape holes)`
			)
		if (explicitHoles !== undefined) {
			const holeList = normalizeNamedCollection<LoftHolePayload>(
				explicitHoles as LoftHolesInput,
				`${label} holes`
			) as readonly LoftHoleInput[]
			for (const hole of holeList) {
				const srcRaw = hole?.polygon ?? hole?.contour ?? hole?.points ?? hole?.ring
				if (srcRaw === undefined)
					throw new Error(
						`${label}: hole ${JSON.stringify(hole?.id)} must supply a polygon, contour, points or ring`
					)
				addHole(
					hole.id,
					ringPoints(srcRaw, `${label} hole ${JSON.stringify(hole.id)}`),
					`${label} hole ${JSON.stringify(hole.id)}`
				)
			}
		} else if (shapeHoles.length > 0) {
			shapeHoles.forEach((holePoly, hi) => {
				const attached = (holePoly as { id?: unknown }).id
				const id = (section as LoftSection).holeIds?.[hi] ?? attached
				addHole(id, ringPoints(holePoly, `${label} hole ${hi}`), `${label} hole ${hi}`)
			})
		}
		if (
			(section as LoftSection).holeIds &&
			(section as LoftSection).holeIds!.length !== shapeHoles.length
		)
			throw new Error(
				`${label}: holeIds has ${(section as LoftSection).holeIds!.length} entries but the contour shape has ${shapeHoles.length} holes`
			)

		prepared.push({ origin, xAxis, yAxis, winding, outer, holes })
	}

	// Winding consistency (outer) and hole-id sets / hole winding.
	for (let i = 1; i < prepared.length; i++) {
		if (Math.sign(prepared[i].winding) !== Math.sign(prepared[0].winding))
			throw new Error(
				`loftSolid: winding inconsistency between section 0 and section ${i}: sections traverse their polygons in opposite directions; all sections must have consistent winding`
			)
		const firstIds = [...prepared[0].holes.keys()].sort()
		const ids = [...prepared[i].holes.keys()].sort()
		const missing = firstIds.filter((id) => !prepared[i].holes.has(id))
		const extra = ids.filter((id) => !prepared[0].holes.has(id))
		if (missing.length > 0)
			throw new Error(
				`loftSolid: missing hole ID(s) ${missing.map((x) => JSON.stringify(x)).join(', ')} in section ${i}: every section must carry the same hole IDs (topology change)`
			)
		if (extra.length > 0)
			throw new Error(
				`loftSolid: topology change at section ${i}: unexpected hole ID(s) ${extra.map((x) => JSON.stringify(x)).join(', ')}; every section must carry the same hole IDs`
			)
		for (const id of firstIds) {
			if (
				Math.sign(prepared[i].holes.get(id)!.winding) !==
				Math.sign(prepared[0].holes.get(id)!.winding)
			)
				throw new Error(
					`loftSolid: winding inconsistency for hole ${JSON.stringify(id)} between section 0 and section ${i}: hole loops traverse in opposite directions; all sections must have consistent winding`
				)
		}
	}

	// Coincident consecutive sections (duplicate placements).
	for (let i = 1; i < prepared.length; i++) {
		const a = prepared[i - 1].outer.placed
		const b = prepared[i].outer.placed
		const coincident =
			a.length === b.length &&
			a.every((p, k) => len(sub([p[0], p[1], p[2]], [b[k][0], b[k][1], b[k][2]])) <= epsilon)
		if (coincident)
			throw new Error(
				`loftSolid: coincident consecutive sections ${i - 1} and ${i}: every placed vertex coincides within the mesh epsilon; consecutive loft sections must differ`
			)
		// Same profile placed identically but resampled/rotated: identical point sets.
		if (!coincident && a.length === b.length) {
			const sameSet = a.every((p) =>
				b.some((q) => len(sub([p[0], p[1], p[2]], [q[0], q[1], q[2]])) <= epsilon)
			)
			// Only a true duplicate placement (same frame placement of the
			// same ring, possibly rotated in the list): centroids and
			// origins coincide and every point matches.
			const sameOrigin = len(sub(prepared[i - 1].origin, prepared[i].origin)) <= epsilon
			if (
				sameSet &&
				sameOrigin &&
				prepared[i - 1].outer.pts.length === prepared[i].outer.pts.length
			) {
				const centroid = (pts: readonly Vector3[]): V3 => {
					const c: [number, number, number] = [0, 0, 0]
					for (const p of pts) {
						c[0] += p[0]
						c[1] += p[1]
						c[2] += p[2]
					}
					return [c[0] / pts.length, c[1] / pts.length, c[2] / pts.length]
				}
				if (len(sub(centroid(a), centroid(b))) <= epsilon)
					throw new Error(
						`loftSolid: coincident consecutive sections ${i - 1} and ${i}: every placed vertex coincides within the mesh epsilon; consecutive loft sections must differ`
					)
			}
		}
	}

	const vectorMap = new VectorMap<Vector3>()
	const outerIndices = prepared.map((p) => p.outer.placed.map((v) => vectorMap.index(v)))
	const holeIndices = prepared.map((p) => {
		const m = new Map<string, number[]>()
		for (const [id, hole] of p.holes)
			m.set(
				id,
				hole.placed.map((v) => vectorMap.index(v))
			)
		return m
	})

	const sideFaces: FaceRec[] = []
	for (let s = 0; s + 1 < prepared.length; s++) {
		const pa = prepared[s]
		const pb = prepared[s + 1]
		// Per-ring default (inside loftRingPair): index iff that ring's
		// counts match, else auto. An explicit correspondence applies to
		// every ring ('index' strict, even with anchors).
		// Outer wall.
		loftRingPair(
			pa.outer,
			pb.outer,
			outerIndices[s],
			outerIndices[s + 1],
			correspondence,
			anchorsPerPair[s],
			true,
			sideFaces,
			s,
			'outer ring'
		)
		// Hole walls, matched by id, reversed relative to the outer wall.
		for (const [id, holeA] of pa.holes) {
			const holeB = pb.holes.get(id)!
			loftRingPair(
				holeA,
				holeB,
				holeIndices[s].get(id)!,
				holeIndices[s + 1].get(id)!,
				correspondence,
				[],
				false,
				sideFaces,
				s,
				`hole ${JSON.stringify(id)}`
			)
		}
	}

	// Sections must progress along their frame orientation (see history):
	// centroid displacement along the pair's average frame normal must be > 0.
	{
		const centroid = (pts: readonly Vector3[]): V3 => {
			const c: [number, number, number] = [0, 0, 0]
			for (const p of pts) {
				c[0] += p[0]
				c[1] += p[1]
				c[2] += p[2]
			}
			return [c[0] / pts.length, c[1] / pts.length, c[2] / pts.length]
		}
		for (let s = 0; s + 1 < prepared.length; s++) {
			const allA = [
				...prepared[s].outer.placed,
				...[...prepared[s].holes.values()].flatMap((h) => h.placed),
			]
			const allB = [
				...prepared[s + 1].outer.placed,
				...[...prepared[s + 1].holes.values()].flatMap((h) => h.placed),
			]
			const displacement = sub(centroid(allB), centroid(allA))
			const nPrev = cross(prepared[s].xAxis, prepared[s].yAxis)
			const nNext = cross(prepared[s + 1].xAxis, prepared[s + 1].yAxis)
			let avgNormal: V3 = [nPrev[0] + nNext[0], nPrev[1] + nNext[1], nPrev[2] + nNext[2]]
			if (len(avgNormal) === 0) avgNormal = nPrev
			if (!(dot(displacement, avgNormal) > 0))
				throw new Error(
					'loftSolid: built mesh failed validation: side faces are inside-out relative to the section order and frames (sections progress opposite to their frame orientation)'
				)
		}
	}

	checkIntersectingStrips(sideFaces, vectorMap.vectors)

	const faces: [number, number, number][] = sideFaces.map((f) => f.tri)

	if (caps) {
		// Caps go through planarFaceBase: it preserves every boundary
		// segment (including collinear subdivisions earcut would drop) and
		// triangulates perforated caps, leaving hole passages open. Its
		// vectors come back in input order (outer, then holes), matching
		// the combined index list built here.
		const cap = async (secIdx: number, outwardSign: 1 | -1) => {
			const p = prepared[secIdx]
			const holeList = [...p.holes.values()]
			const loops: Vector3[][] = [p.outer.placed, ...holeList.map((h) => h.placed)]
			const combined = [
				...outerIndices[secIdx],
				...holeList.flatMap((h) => holeIndices[secIdx].get(h.id)!),
			]
			const n = cross(p.xAxis, p.yAxis)
			let capMesh: MeshBase
			try {
				capMesh = await planarFaceBase({
					outer: loops[0],
					holes: loops.slice(1),
					normal: [n[0] * outwardSign, n[1] * outwardSign, n[2] * outwardSign],
				})
			} catch (e) {
				throw new Error(
					`loftSolid section ${secIdx}: cap triangulation failed (${e instanceof Error ? e.message : String(e)})`
				)
			}
			for (const tri of capMesh.faces) {
				const indices = tri.map((i) => combined[i]) as [number, number, number]
				if (indices.length === 3 && indices.every((i) => Number.isInteger(i))) faces.push(indices)
			}
		}
		await cap(0, -1)
		await cap(prepared.length - 1, 1)
	}

	const mesh = new MeshBase(faces, vectorMap.vectors)
	const stats = analyzeGeometry(mesh)
	if (caps) {
		if (stats.printability !== 'printable')
			throw new Error(
				`loftSolid: built mesh failed validation (printability=${stats.printability}, watertight=${stats.isWatertight}, manifold=${stats.isManifold}, consistentOrientation=${stats.isConsistentOrientation}, signedVolume=${stats.signedVolume}, degenerateFaces=${stats.degenerateFaces}, invalidIndices=${stats.invalidIndices}, nonFiniteVertices=${stats.nonFiniteVertices}): ${stats.issues.join('; ') || stats.printability}`
			)
	} else if (
		!stats.isManifold ||
		!stats.isConsistentOrientation ||
		stats.degenerateFaces > 0 ||
		stats.invalidIndices > 0 ||
		stats.nonFiniteVertices > 0 ||
		stats.faceCount === 0
	) {
		throw new Error(
			`loftSolid: built mesh failed validation (caps:false requires a manifold, consistently oriented strip with no degenerate faces; manifold=${stats.isManifold}, consistentOrientation=${stats.isConsistentOrientation}, degenerateFaces=${stats.degenerateFaces}, invalidIndices=${stats.invalidIndices}, nonFiniteVertices=${stats.nonFiniteVertices}): ${stats.issues.join('; ') || stats.printability}`
		)
	}
	return mesh
}

export { loftSolidBase as loftSolid }
