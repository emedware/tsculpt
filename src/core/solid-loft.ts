import { analyzeGeometry } from './geometry-utils'
import { epsilon } from './math'
import { type NamedCollection, normalizeNamedCollection } from './named-collections'
import { VectorMap } from './optimizations'
import { planarFaceBase } from './planar-face'
import { Vector3 } from './types/bunches'
import type { AContour, APolygon } from './types/contour'
import { MeshBase } from './types/mesh'

/** Role of a loft loop: an outer boundary or an internal hole passage. */
export type LoftLoopRole = 'outer' | 'hole'

/** One loop payload without identity, used by explicit `loops` sections. */
export interface LoftLoopPayload {
	polygon?: APolygon | readonly { x: number; y: number }[]
	contour?: AContour
	points?: readonly { x: number; y: number }[]
	ring?: APolygon | readonly { x: number; y: number }[]
	/** Defaults to `'outer'`; holes must set `role: 'hole'`. */
	role?: LoftLoopRole
	/** For a hole: the outer loop id that contains it (required when a section has multiple outers). */
	parent?: string
}

/** One identified loop in an array of topology-changing section loops. */
export interface LoftLoopInput extends LoftLoopPayload {
	id: string
}

export type LoftLoopsInput = NamedCollection<LoftLoopPayload> | readonly LoftLoopInput[]

/** Explicit topology change between two consecutive section stations. */
export type LoftTopologyEvent =
	| {
			kind: 'split'
			/** Zero-based section pair index: between sections `pair` and `pair + 1`; inferred when omitted. */
			pair?: number
			/** Parent loop id present only in the lower section. */
			from: string
			/** Child loop ids present only in the upper section. */
			to: readonly string[]
	  }
	| {
			kind: 'merge'
			pair?: number
			/** Parent loop ids present only in the lower section. */
			from: readonly string[]
			/** Child loop id present only in the upper section. */
			to: string
	  }
	| {
			kind: 'hole-start'
			pair?: number
			/** Hole loop id that starts in the upper section and is sealed there. */
			loop: string
	  }
	| {
			kind: 'hole-stop'
			pair?: number
			/** Hole loop id that ends in the lower section and is sealed there. */
			loop: string
	  }

/** Structured failure for an unmatched topology loop or event before meshing. */
export class LoftTopologyError extends Error {
	readonly pair: number
	readonly event: string
	readonly unmatchedLoops: readonly string[]
	constructor(
		message: string,
		info: { pair: number; event: string; unmatchedLoops: readonly string[] }
	) {
		super(message)
		this.name = 'LoftTopologyError'
		this.pair = info.pair
		this.event = info.event
		this.unmatchedLoops = info.unmatchedLoops
	}
}

/** A closed 2D profile placed in 3D: `(u, v) ↦ origin + u·xAxis + v·yAxis`. */
export interface LoftSection {
	contour: AContour
	/** Id for the implicit outer loop when `loops` is not used. Default `'outer'`. */
	loopId?: string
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

/** A section that lists all loops explicitly, for topology-changing lofts. */
export interface LoftTopologySection {
	contour?: undefined
	/** Id for the implicit outer loop; ignored when `loops` is supplied. */
	loopId?: string
	/** Explicit loops for topology-changing sections (outer and hole loops keyed by id). */
	loops: LoftLoopsInput
	origin: Vector3 | readonly [number, number, number]
	xAxis: Vector3 | readonly [number, number, number]
	yAxis: Vector3 | readonly [number, number, number]
	holes?: undefined
	holeIds?: undefined
}

export type LoftSectionInput = LoftSection | LoftTopologySection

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
	/** Explicit topology-change events keyed by loop ids between section pairs. */
	events?: readonly LoftTopologyEvent[]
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
interface ParsedTopologyEvent {
	kind: 'split' | 'merge' | 'hole-start' | 'hole-stop'
	pair?: number
	from?: string | readonly string[]
	to?: string | readonly string[]
	loop?: string
	description: string
}

interface TopoLoop extends HoleRing {
	role: LoftLoopRole
	parent?: string
}

interface TopoPrepared {
	origin: [number, number, number]
	xAxis: [number, number, number]
	yAxis: [number, number, number]
	frameNormal: V3
	winding: number
	loops: Map<string, TopoLoop>
}

interface TopoPairPlan {
	continuous: { id: string; role: LoftLoopRole }[]
	junctions: {
		kind: 'split' | 'merge'
		role: LoftLoopRole
		hub: string
		children: string[]
	}[]
	holeStarts: string[]
	holeStops: string[]
}

function describeTopologyEvent(raw: unknown): string {
	if (!raw || typeof raw !== 'object') return JSON.stringify(raw)
	const o = raw as Record<string, unknown>
	const kind = o.kind ?? o.type
	const pair = o.pair
	const parts = [String(kind ?? 'event'), `pair=${JSON.stringify(pair)}`]
	if (o.from !== undefined) parts.push(`from=${JSON.stringify(o.from)}`)
	if (o.to !== undefined) parts.push(`to=${JSON.stringify(o.to)}`)
	if (o.loop !== undefined) parts.push(`loop=${JSON.stringify(o.loop)}`)
	return parts.join(' ')
}

function parseTopologyEvents(raw: unknown): ParsedTopologyEvent[] {
	if (raw === undefined) return []
	if (!Array.isArray(raw))
		throw new Error('loftSolid: events must be an array of topology-change events')
	const out: ParsedTopologyEvent[] = []
	for (const item of raw as unknown[]) {
		if (!item || typeof item !== 'object' || Array.isArray(item))
			throw new Error(`loftSolid: topology event ${JSON.stringify(item)} must be an object`)
		const o = item as Record<string, unknown>
		const rawKind = o.kind ?? o.type
		const kind =
			rawKind === 'holeStart' || rawKind === 'hole_start'
				? 'hole-start'
				: rawKind === 'holeStop' || rawKind === 'hole_stop'
					? 'hole-stop'
					: rawKind
		if (kind !== 'split' && kind !== 'merge' && kind !== 'hole-start' && kind !== 'hole-stop')
			throw new Error(
				`loftSolid: invalid topology event kind ${JSON.stringify(rawKind)}: expected split, merge, hole-start or hole-stop`
			)
		const rawPair = o.pair ?? o.between ?? o.section
		if (
			rawPair !== undefined &&
			(typeof rawPair !== 'number' || !Number.isInteger(rawPair) || rawPair < 0)
		)
			throw new Error(
				`loftSolid: topology event ${describeTopologyEvent(item)} must name a non-negative integer section pair`
			)
		const pair = rawPair as number | undefined
		const description = describeTopologyEvent(item)
		if (kind === 'split') {
			const from = o.from ?? o.parent ?? o.loop ?? o.loopId
			const to = o.to ?? o.children
			if (typeof from !== 'string' || from.length === 0)
				throw new Error(`loftSolid: topology event ${description} needs a parent loop id 'from'`)
			if (
				!Array.isArray(to) ||
				to.length < 2 ||
				!to.every((id) => typeof id === 'string' && id.length > 0)
			)
				throw new Error(
					`loftSolid: topology event ${description} needs at least two child loop ids in 'to'`
				)
			out.push({ kind, pair, from, to: to as string[], description })
		} else if (kind === 'merge') {
			const from = o.from ?? o.parents ?? o.children
			const to = o.to ?? o.parent ?? o.loop ?? o.loopId
			if (
				!Array.isArray(from) ||
				from.length < 2 ||
				!from.every((id) => typeof id === 'string' && id.length > 0)
			)
				throw new Error(
					`loftSolid: topology event ${description} needs at least two parent loop ids in 'from'`
				)
			if (typeof to !== 'string' || to.length === 0)
				throw new Error(`loftSolid: topology event ${description} needs a child loop id 'to'`)
			out.push({ kind, pair, from: from as string[], to, description })
		} else {
			const loop = o.loop ?? o.hole ?? o.id ?? o.loopId
			if (typeof loop !== 'string' || loop.length === 0)
				throw new Error(`loftSolid: topology event ${description} needs a loop id`)
			out.push({ kind, pair, loop, description })
		}
	}
	return out
}

function projectPlacedTo2D(p: Vector3 | V3, origin: V3, xAxis: V3, yAxis: V3): Pt2 {
	const d: V3 = [p[0] - origin[0], p[1] - origin[1], p[2] - origin[2]]
	const xl = len(xAxis) || 1
	const yl = len(yAxis) || 1
	const ux: V3 = [xAxis[0] / xl, xAxis[1] / xl, xAxis[2] / xl]
	const uy: V3 = [yAxis[0] / yl, yAxis[1] / yl, yAxis[2] / yl]
	return { x: dot(d, ux), y: dot(d, uy) }
}

function topologyUnmatchedError(
	pair: number,
	event: string,
	loop: string,
	detail: string
): LoftTopologyError {
	const message = `loftSolid: topology event ${event} at section pair ${pair}: unmatched loop ${JSON.stringify(loop)} has no assigned parent before meshing; ${detail}`
	return new LoftTopologyError(message, { pair, event, unmatchedLoops: [loop] })
}

async function loftSolidTopologyBase(
	sections: readonly LoftSectionInput[],
	options: LoftSolidOptions
): Promise<MeshBase> {
	const caps = options?.caps !== false
	const correspondence = resolveCorrespondence(options ?? {})
	const anchorsPerPair = parseAnchors(options ?? {}, sections.length - 1)
	const events = parseTopologyEvents(options?.events)
	const prepared: TopoPrepared[] = []

	for (let i = 0; i < sections.length; i++) {
		const section = sections[i]
		const label = `loftSolid section ${i}`
		if (!section || typeof section !== 'object')
			throw new Error(
				`${label}: loft section must be an object with contour, origin, xAxis and yAxis`
			)
		const origin = components(section.origin, `${label}: invalid frame origin`)
		const xAxis = components(section.xAxis, `${label}: invalid frame xAxis`)
		const yAxis = components(section.yAxis, `${label}: invalid frame yAxis`)
		const xLen = len(xAxis)
		const yLen = len(yAxis)
		if (xLen === 0) throw new Error(`${label}: invalid frame xAxis: axis must be non-zero`)
		if (yLen === 0) throw new Error(`${label}: invalid frame yAxis: axis must be non-zero`)
		const frameNormal = cross(xAxis, yAxis) as V3
		if (!(len(frameNormal) > 1e-12 * xLen * yLen))
			throw new Error(
				`${label}: invalid frame: xAxis and yAxis must be non-parallel (axes must point in distinct, non-parallel directions)`
			)

		const loops = new Map<string, TopoLoop>()
		const addLoop = (
			id: unknown,
			role: LoftLoopRole,
			src: { pts: Pt2[] },
			parent: string | undefined,
			loopLabel: string
		) => {
			if (typeof id !== 'string' || id.length === 0)
				throw new Error(
					`${label}: missing loop ID for ${loopLabel}; loops must carry a persistent id`
				)
			if (loops.has(id)) throw new Error(`${label}: duplicate loop ID ${JSON.stringify(id)}`)
			const hPlaced = placedPoints(src.pts, origin, xAxis, yAxis, loopLabel)
			const hWinding = ringWinding(hPlaced, frameNormal, loopLabel)
			loops.set(id, { id, role, parent, pts: src.pts, placed: hPlaced, winding: hWinding })
		}

		const rawLoops = (section as LoftTopologySection).loops
		if (rawLoops !== undefined) {
			if (
				section.contour !== undefined ||
				section.holes !== undefined ||
				section.holeIds !== undefined
			)
				throw new Error(
					`${label}: supplies both 'loops' and contour/holes; use either explicit loops or contour with holes`
				)
			const explicitLoops = normalizeNamedCollection<LoftLoopPayload>(
				rawLoops,
				`${label} loops`
			) as readonly LoftLoopInput[]
			if (explicitLoops.length === 0)
				throw new Error(`${label}: loops must be a non-empty record or array of identified loops`)
			const outerIds: string[] = []
			for (let li = 0; li < explicitLoops.length; li++) {
				const loop = explicitLoops[li]
				if (!loop || typeof loop !== 'object')
					throw new Error(`${label}: loop ${li} must be an object with an id and loop payload`)
				const role = loop.role ?? 'outer'
				if (role !== 'outer' && role !== 'hole')
					throw new Error(
						`${label}: loop ${JSON.stringify(loop.id)} has invalid role ${JSON.stringify(role)}: expected 'outer' or 'hole'`
					)
				const srcRaw = loop.polygon ?? loop.contour ?? loop.points ?? loop.ring
				if (srcRaw === undefined)
					throw new Error(
						`${label}: loop ${JSON.stringify(loop.id)} must supply a polygon, contour, points or ring`
					)
				if (role === 'outer' && loop.parent !== undefined)
					throw new Error(
						`${label}: outer loop ${JSON.stringify(loop.id)} cannot name a parent loop`
					)
				addLoop(
					loop.id,
					role,
					ringPoints(srcRaw, `${label} loop ${JSON.stringify(loop.id)}`),
					loop.parent,
					`${label} loop ${JSON.stringify(loop.id)}`
				)
				if (role === 'outer') outerIds.push(loop.id)
			}
			if (outerIds.length === 0)
				throw new Error(`${label}: loops must include at least one outer loop`)
			for (const loop of loops.values()) {
				if (loop.role !== 'hole') continue
				let parent = loop.parent
				if (parent === undefined) {
					if (outerIds.length !== 1)
						throw new Error(
							`${label}: hole ${JSON.stringify(loop.id)} must name its parent outer loop when the section has multiple outers`
						)
					parent = outerIds[0]
					loop.parent = parent
				}
				const parentLoop = loops.get(parent)
				if (!parentLoop || parentLoop.role !== 'outer')
					throw new Error(
						`${label}: hole ${JSON.stringify(loop.id)} names missing parent outer loop ${JSON.stringify(parent)}`
					)
			}
		} else {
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
			if (outerSrc.pts.length < 3)
				throw new Error(
					`${label}: loft sections take a single outer polygon with at least 3 vertices (got ${outerSrc.pts.length})`
				)
			const outerId =
				typeof section.loopId === 'string' && section.loopId.length > 0 ? section.loopId : 'outer'
			addLoop(outerId, 'outer', outerSrc, undefined, label)

			const explicitHoles = section.holes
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
					addLoop(
						hole.id,
						'hole',
						ringPoints(srcRaw, `${label} hole ${JSON.stringify(hole.id)}`),
						outerId,
						`${label} hole ${JSON.stringify(hole.id)}`
					)
				}
			} else if (shapeHoles.length > 0) {
				shapeHoles.forEach((holePoly, hi) => {
					const attached = (holePoly as { id?: unknown }).id
					const id = section.holeIds?.[hi] ?? attached
					addLoop(
						id,
						'hole',
						ringPoints(holePoly, `${label} hole ${hi}`),
						outerId,
						`${label} hole ${hi}`
					)
				})
			}
			if (section.holeIds && section.holeIds.length !== shapeHoles.length)
				throw new Error(
					`${label}: holeIds has ${section.holeIds.length} entries but the contour shape has ${shapeHoles.length} holes`
				)
		}

		const loopList = [...loops.values()]
		const baseSign = Math.sign(loopList[0].winding)
		for (const loop of loopList) {
			if (Math.sign(loop.winding) !== baseSign)
				throw new Error(
					`${label}: winding inconsistency for loop ${JSON.stringify(loop.id)}: loops in a section must traverse in the same direction`
				)
		}
		prepared.push({ origin, xAxis, yAxis, frameNormal, winding: loopList[0].winding, loops })
	}

	const baseWinding = Math.sign(prepared[0].winding)
	for (let i = 1; i < prepared.length; i++) {
		for (const loop of prepared[i].loops.values()) {
			if (Math.sign(loop.winding) !== baseWinding)
				throw new Error(
					`loftSolid: winding inconsistency for loop ${JSON.stringify(loop.id)} between section 0 and section ${i}: loops traverse in opposite directions; all sections must have consistent winding`
				)
		}
	}

	// Validate every topology transition before building any mesh data.
	const eventsByPair = new Map<number, ParsedTopologyEvent[]>()
	for (const rawEvent of events) {
		let pair = rawEvent.pair
		if (pair === undefined) {
			const matching: number[] = []
			for (let p = 0; p + 1 < prepared.length; p++) {
				const lower = prepared[p].loops
				const upper = prepared[p + 1].loops
				if (rawEvent.kind === 'split') {
					const from = rawEvent.from as string
					const to = rawEvent.to as readonly string[]
					if (
						lower.has(from) &&
						!upper.has(from) &&
						to.every((id) => upper.has(id) && !lower.has(id))
					)
						matching.push(p)
				} else if (rawEvent.kind === 'merge') {
					const from = rawEvent.from as readonly string[]
					const to = rawEvent.to as string
					if (
						upper.has(to) &&
						!lower.has(to) &&
						from.every((id) => lower.has(id) && !upper.has(id))
					)
						matching.push(p)
				} else if (rawEvent.kind === 'hole-start') {
					const id = rawEvent.loop as string
					if (upper.has(id) && !lower.has(id)) matching.push(p)
				} else {
					const id = rawEvent.loop as string
					if (lower.has(id) && !upper.has(id)) matching.push(p)
				}
			}
			if (matching.length !== 1)
				throw new Error(
					`loftSolid: topology event ${rawEvent.description} does not name a section pair and ${
						matching.length === 0
							? 'matches no section transition'
							: `matches multiple section pairs (${matching.join(', ')})`
					}; add an explicit integer 'pair'`
				)
			pair = matching[0]
		}
		if (pair >= sections.length - 1)
			throw new Error(
				`loftSolid: topology event ${rawEvent.description} names section pair ${pair} but the loft has ${sections.length - 1} pair(s)`
			)
		const resolvedEvent: ParsedTopologyEvent = { ...rawEvent, pair }
		const list = eventsByPair.get(pair) ?? []
		list.push(resolvedEvent)
		eventsByPair.set(pair, list)
	}

	const pairPlans: TopoPairPlan[] = []
	for (let s = 0; s + 1 < prepared.length; s++) {
		const lower = prepared[s].loops
		const upper = prepared[s + 1].loops
		const pairEvents = eventsByPair.get(s) ?? []
		const plan: TopoPairPlan = { continuous: [], junctions: [], holeStarts: [], holeStops: [] }
		const consumedLower = new Set<string>()
		const consumedUpper = new Set<string>()
		const consume = (side: 'lower' | 'upper', id: string, event: ParsedTopologyEvent) => {
			const set = side === 'lower' ? consumedLower : consumedUpper
			if (set.has(id))
				throw new LoftTopologyError(
					`loftSolid: topology event ${event.description} at section pair ${s}: loop ${JSON.stringify(id)} is claimed by more than one event`,
					{ pair: s, event: event.description, unmatchedLoops: [id] }
				)
			set.add(id)
		}
		for (const event of pairEvents) {
			if (event.kind === 'split') {
				const from = event.from as string
				const to = event.to as readonly string[]
				const fromLoop = lower.get(from)
				if (!fromLoop)
					throw topologyUnmatchedError(
						s,
						event.description,
						from,
						"split 'from' must name a loop present in the lower section"
					)
				if (upper.has(from))
					throw topologyUnmatchedError(
						s,
						event.description,
						from,
						"split 'from' names a loop that is still present in the upper section"
					)
				if (new Set(to).size !== to.length)
					throw topologyUnmatchedError(
						s,
						event.description,
						to.find((id, k) => to.indexOf(id) !== k) ?? to[0],
						'split child loop ids must be distinct'
					)
				for (const child of to) {
					const childLoop = upper.get(child)
					if (!childLoop)
						throw topologyUnmatchedError(
							s,
							event.description,
							child,
							"split 'to' must name loops present only in the upper section"
						)
					if (lower.has(child))
						throw topologyUnmatchedError(
							s,
							event.description,
							child,
							'split child loop is still present in the lower section'
						)
					if (childLoop.role !== fromLoop.role)
						throw topologyUnmatchedError(
							s,
							event.description,
							child,
							`split child role ${childLoop.role} differs from parent role ${fromLoop.role}`
						)
				}
				consume('lower', from, event)
				for (const child of to) consume('upper', child, event)
				plan.junctions.push({ kind: 'split', role: fromLoop.role, hub: from, children: [...to] })
			} else if (event.kind === 'merge') {
				const from = event.from as readonly string[]
				const to = event.to as string
				const toLoop = upper.get(to)
				if (!toLoop)
					throw topologyUnmatchedError(
						s,
						event.description,
						to,
						"merge 'to' must name a loop present only in the upper section"
					)
				if (lower.has(to))
					throw topologyUnmatchedError(
						s,
						event.description,
						to,
						"merge 'to' names a loop still present in the lower section"
					)
				if (new Set(from).size !== from.length)
					throw topologyUnmatchedError(
						s,
						event.description,
						from.find((id, k) => from.indexOf(id) !== k) ?? from[0],
						'merge parent loop ids must be distinct'
					)
				for (const parent of from) {
					const parentLoop = lower.get(parent)
					if (!parentLoop)
						throw topologyUnmatchedError(
							s,
							event.description,
							parent,
							"merge 'from' must name loops present only in the lower section"
						)
					if (upper.has(parent))
						throw topologyUnmatchedError(
							s,
							event.description,
							parent,
							'merge parent loop is still present in the upper section'
						)
					if (parentLoop.role !== toLoop.role)
						throw topologyUnmatchedError(
							s,
							event.description,
							parent,
							`merge parent role ${parentLoop.role} differs from child role ${toLoop.role}`
						)
				}
				consume('upper', to, event)
				for (const parent of from) consume('lower', parent, event)
				plan.junctions.push({ kind: 'merge', role: toLoop.role, hub: to, children: [...from] })
			} else if (event.kind === 'hole-start') {
				const id = event.loop as string
				const loop = upper.get(id)
				if (!loop)
					throw topologyUnmatchedError(
						s,
						event.description,
						id,
						'hole-start must name a hole loop present in the upper section'
					)
				if (lower.has(id))
					throw topologyUnmatchedError(
						s,
						event.description,
						id,
						'hole-start names a loop already present in the lower section'
					)
				if (loop.role !== 'hole')
					throw topologyUnmatchedError(
						s,
						event.description,
						id,
						'hole-start may only start a hole loop'
					)
				consume('upper', id, event)
				plan.holeStarts.push(id)
			} else {
				const id = event.loop as string
				const loop = lower.get(id)
				if (!loop)
					throw topologyUnmatchedError(
						s,
						event.description,
						id,
						'hole-stop must name a hole loop present in the lower section'
					)
				if (upper.has(id))
					throw topologyUnmatchedError(
						s,
						event.description,
						id,
						'hole-stop names a loop still present in the upper section'
					)
				if (loop.role !== 'hole')
					throw topologyUnmatchedError(
						s,
						event.description,
						id,
						'hole-stop may only stop a hole loop'
					)
				consume('lower', id, event)
				plan.holeStops.push(id)
			}
		}
		const pairEventList = pairEvents.map((e) => e.description).join('; ') || 'no declared event'
		for (const [id, loop] of lower) {
			if (consumedLower.has(id)) continue
			const other = upper.get(id)
			if (!other)
				throw topologyUnmatchedError(
					s,
					pairEventList,
					id,
					`lower loop ${JSON.stringify(id)} disappears without a merge or hole-stop event`
				)
			if (other.role !== loop.role)
				throw topologyUnmatchedError(
					s,
					pairEventList,
					id,
					`loop role changes from ${loop.role} to ${other.role} without a topology event`
				)
			plan.continuous.push({ id, role: loop.role })
		}
		for (const [id] of upper) {
			if (consumedUpper.has(id) || lower.has(id)) continue
			throw topologyUnmatchedError(
				s,
				pairEventList,
				id,
				`upper loop ${JSON.stringify(id)} appears without a split or hole-start event naming its parent`
			)
		}
		pairPlans.push(plan)
	}

	// Loops taking part in a junction get one midpoint per edge so the trimmed
	// patch can pick seam anchors and bases on edge midpoints rather than
	// forcing corners. The same loop id is subdivided in every section that
	// carries it so continuous pairs stay conforming.
	const junctionLoopIds = new Set<string>()
	for (const plan of pairPlans)
		for (const junction of plan.junctions) {
			junctionLoopIds.add(junction.hub)
			for (const child of junction.children) junctionLoopIds.add(child)
		}
	for (const p of prepared)
		for (const loop of p.loops.values()) {
			if (!junctionLoopIds.has(loop.id)) continue
			const pts: Pt2[] = []
			const placed: Vector3[] = []
			for (let i = 0; i < loop.pts.length; i++) {
				const a = loop.pts[i]
				const b = loop.pts[(i + 1) % loop.pts.length]
				pts.push({ x: a.x, y: a.y }, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
				const pa = loop.placed[i]
				const pb = loop.placed[(i + 1) % loop.placed.length]
				placed.push(pa, new Vector3((pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2, (pa[2] + pb[2]) / 2))
			}
			loop.pts = pts
			loop.placed = placed
		}

	for (let s = 0; s + 1 < prepared.length; s++) {
		const allA = [...prepared[s].loops.values()].flatMap((l) => l.placed)
		const allB = [...prepared[s + 1].loops.values()].flatMap((l) => l.placed)
		const centroid = (pts: readonly Vector3[]): V3 => {
			const c: [number, number, number] = [0, 0, 0]
			for (const p of pts) {
				c[0] += p[0]
				c[1] += p[1]
				c[2] += p[2]
			}
			return [c[0] / pts.length, c[1] / pts.length, c[2] / pts.length]
		}
		const displacement = sub(centroid(allB), centroid(allA))
		const nPrev = prepared[s].frameNormal
		const nNext = prepared[s + 1].frameNormal
		let avgNormal: V3 = [nPrev[0] + nNext[0], nPrev[1] + nNext[1], nPrev[2] + nNext[2]]
		if (len(avgNormal) === 0) avgNormal = nPrev
		if (!(dot(displacement, avgNormal) > 0))
			throw new Error(
				'loftSolid: built mesh failed validation: side faces are inside-out relative to the section order and frames (sections progress opposite to their frame orientation)'
			)
	}

	const vectorMap = new VectorMap<Vector3>()
	const loopIndices = prepared.map((p) => {
		const m = new Map<string, number[]>()
		for (const [id, loop] of p.loops)
			m.set(
				id,
				loop.placed.map((v) => vectorMap.index(v))
			)
		return m
	})

	const sideFaces: FaceRec[] = []
	const frameOf = (sectionsSide: TopoPrepared) => ({
		origin: sectionsSide.origin,
		xAxis: sectionsSide.xAxis,
		yAxis: sectionsSide.yAxis,
	})

	const buildJunction = (
		hub: TopoLoop,
		hubGlobal: number[],
		children: TopoLoop[],
		childGlobals: number[][],
		frame: { origin: V3; xAxis: V3; yAxis: V3 },
		flipForCCW: boolean,
		pairIndex: number,
		addVertex: (v: Vector3) => number
	) => {
		const baseFlip = flipForCCW ? Math.sign(hub.winding) < 0 : Math.sign(hub.winding) > 0
		const project = (p: Vector3 | V3) =>
			projectPlacedTo2D(p, frame.origin, frame.xAxis, frame.yAxis)
		const centroidPlaced = (pts: readonly Vector3[]): V3 => {
			const c: [number, number, number] = [0, 0, 0]
			for (const p of pts) {
				c[0] += p[0]
				c[1] += p[1]
				c[2] += p[2]
			}
			return [c[0] / pts.length, c[1] / pts.length, c[2] / pts.length]
		}
		const normAngle = (a: number) => {
			let out = a
			while (out <= -Math.PI) out += 2 * Math.PI
			while (out > Math.PI) out -= 2 * Math.PI
			return out
		}
		const angDist = (a: number, b: number) => Math.abs(normAngle(a - b))
		const k = children.length
		const nHub = hub.pts.length
		const hubCenter3 = centroidPlaced(hub.placed)
		const childCenters3 = children.map((c) => centroidPlaced(c.placed))
		const hubCenter2 = project(hubCenter3)
		const hubVertexAngles = hub.pts.map((p) => Math.atan2(p.y - hubCenter2.y, p.x - hubCenter2.x))
		const orderedChildren = children
			.map((child, i) => {
				const c2 = project(childCenters3[i])
				return {
					i,
					child,
					global: childGlobals[i],
					angle: Math.atan2(c2.y - hubCenter2.y, c2.x - hubCenter2.x),
				}
			})
			.sort((a, b) => a.angle - b.angle)
		if (nHub < k)
			throw new Error(
				`loftSolid: section pair ${pairIndex} junction splits ${JSON.stringify(hub.id)} into ${k} loops but the hub loop has only ${nHub} vertices`
			)
		// Boundary anchors sit at the angular midpoints between adjacent child
		// sectors, on the closest hub-loop sample (edge midpoints after
		// subdivision give natural top/bottom seams for side-by-side branches).
		const usedAnchors = new Set<number>()
		const boundaryAnchors: number[] = []
		for (let j = 0; j < k; j++) {
			const a0 = orderedChildren[j].angle
			let next = orderedChildren[(j + 1) % k].angle
			while (next <= a0) next += 2 * Math.PI
			const boundary = a0 + (next - a0) / 2
			let best = -1
			let bestDist = Number.POSITIVE_INFINITY
			for (let vi = 0; vi < nHub; vi++) {
				if (usedAnchors.has(vi)) continue
				const d = angDist(hubVertexAngles[vi], boundary)
				if (d < bestDist) {
					bestDist = d
					best = vi
				}
			}
			usedAnchors.add(best)
			boundaryAnchors.push(best)
		}
		const sortedAnchors = [...boundaryAnchors].sort((a, b) => a - b)
		const arcs = sortedAnchors.map((start, j) => {
			const end = sortedAnchors[(j + 1) % k]
			const seq: number[] = []
			let cur = start
			for (let guard = 0; guard <= nHub; guard++) {
				seq.push(cur)
				if (cur === end) break
				cur = (cur + 1) % nHub
			}
			return seq
		})
		// Match arcs to children by angular order around the hub centroid.
		const arcAngles = arcs.map((seq) => {
			let sx = 0
			let sy = 0
			for (const idx of seq) {
				sx += hub.pts[idx].x
				sy += hub.pts[idx].y
			}
			return Math.atan2(sy / seq.length - hubCenter2.y, sx / seq.length - hubCenter2.x)
		})
		const arcOrder = arcs.map((_, i) => i).sort((a, b) => arcAngles[a] - arcAngles[b])
		let bestShift = 0
		let bestScore = Number.POSITIVE_INFINITY
		for (let shift = 0; shift < k; shift++) {
			let score = 0
			for (let j = 0; j < k; j++)
				score += angDist(arcAngles[arcOrder[(j + shift) % k]], orderedChildren[j].angle)
			if (score < bestScore) {
				bestScore = score
				bestShift = shift
			}
		}
		const arcForChild = new Map<number, number>()
		for (let j = 0; j < k; j++) arcForChild.set(orderedChildren[j].i, arcOrder[(j + bestShift) % k])

		const faceStart = sideFaces.length
		const arcData: {
			child: TopoLoop
			childGlobal: number[]
			uIdx: number
			vIdx: number
			outerChain: number[]
		}[] = new Array(k)
		for (const entry of orderedChildren) {
			const { i: childIndex, child, global: childGlobal } = entry
			const arcIndex = arcForChild.get(childIndex)!
			const startIdx = sortedAnchors[arcIndex]
			const endIdx = sortedAnchors[(arcIndex + 1) % k]
			const startPoint = hub.placed[startIdx]
			const endPoint = hub.placed[endIdx]
			const nChild = child.placed.length
			if (nChild < 2)
				throw new Error(
					`loftSolid: section pair ${pairIndex} junction ${JSON.stringify(hub.id)} child loop ${JSON.stringify(child.id)} needs at least two samples`
				)
			// Pick two distinct cut vertices on the child: the samples facing
			// the two hub arc anchors. The child ring between them on the parent
			// side becomes the strip; the complementary chain faces the crotch.
			let uIdx = 0
			let vIdx = 1
			let bestScore = Number.POSITIVE_INFINITY
			for (let u = 0; u < nChild; u++) {
				const pu = child.placed[u]
				const du = Math.hypot(pu[0] - startPoint[0], pu[1] - startPoint[1], pu[2] - startPoint[2])
				for (let v = 0; v < nChild; v++) {
					if (u === v) continue
					const pv = child.placed[v]
					const score =
						du + Math.hypot(pv[0] - endPoint[0], pv[1] - endPoint[1], pv[2] - endPoint[2])
					if (score < bestScore) {
						bestScore = score
						uIdx = u
						vIdx = v
					}
				}
			}
			const outerChain: number[] = [uIdx]
			let cur = uIdx
			while (cur !== vIdx) {
				cur = (cur + 1) % nChild
				outerChain.push(cur)
			}
			arcData[arcIndex] = { child, childGlobal, uIdx, vIdx, outerChain }
			const arcSeq = arcs[arcIndex]
			mergeSpans(
				hub,
				child,
				arcSeq,
				outerChain,
				baseFlip,
				hubGlobal,
				childGlobal,
				sideFaces,
				pairIndex
			)
		}

		// Close the crotch between adjacent branch strips with a fan around an
		// interior center vertex. The fan boundary runs through the
		// complementary (inner) child chains and the strip seam edges, so no
		// station-plane chord connects sibling loops and strips cannot wrap
		// across the child interior. The center alternates above/below
		// mid-height by role so outer and hole junction patches stay nested.
		const childCentroid3: V3 = [
			childCenters3.reduce((a, c) => a + c[0], 0) / k,
			childCenters3.reduce((a, c) => a + c[1], 0) / k,
			childCenters3.reduce((a, c) => a + c[2], 0) / k,
		]
		const fraction = flipForCCW ? 0.7 : 0.3
		const center: V3 = [
			hubCenter3[0] + fraction * (childCentroid3[0] - hubCenter3[0]),
			hubCenter3[1] + fraction * (childCentroid3[1] - hubCenter3[1]),
			hubCenter3[2] + fraction * (childCentroid3[2] - hubCenter3[2]),
		]
		const centerIndex = addVertex(new Vector3(center[0], center[1], center[2]))
		const cycle: number[] = []
		for (let arcIndex = 0; arcIndex < k; arcIndex++) {
			const data = arcData[arcIndex]
			const nChild = data.child.placed.length
			cycle.push(hubGlobal[sortedAnchors[arcIndex]])
			cycle.push(data.childGlobal[data.uIdx])
			let idx = (data.uIdx - 1 + nChild) % nChild
			while (idx !== data.vIdx) {
				cycle.push(data.childGlobal[idx])
				idx = (idx - 1 + nChild) % nChild
			}
			cycle.push(data.childGlobal[data.vIdx])
		}
		const stripFaces = sideFaces.slice(faceStart)
		const edgeDirectedInStrips = (u: number, v: number): boolean => {
			for (const face of stripFaces) {
				const tri = face.tri
				for (let e = 0; e < 3; e++) if (tri[e] === u && tri[(e + 1) % 3] === v) return true
			}
			return false
		}
		let fanReverse: boolean | undefined
		for (let j = 0; j < cycle.length && fanReverse === undefined; j++) {
			const u = cycle[j]
			const v = cycle[(j + 1) % cycle.length]
			if (edgeDirectedInStrips(u, v)) fanReverse = true
			else if (edgeDirectedInStrips(v, u)) fanReverse = false
		}
		if (fanReverse === undefined)
			throw new Error(
				`loftSolid: section pair ${pairIndex} junction ${JSON.stringify(hub.id)} could not orient crotch fan`
			)
		for (let j = 0; j < cycle.length; j++) {
			const u = cycle[j]
			const v = cycle[(j + 1) % cycle.length]
			sideFaces.push({
				tri: fanReverse ? [v, u, centerIndex] : [u, v, centerIndex],
				pair: pairIndex,
			})
		}
	}

	for (let s = 0; s + 1 < prepared.length; s++) {
		const pa = prepared[s]
		const pb = prepared[s + 1]
		const plan = pairPlans[s]
		const anchors = anchorsPerPair[s]
		let anchorLoopUsed = false
		for (const cont of plan.continuous) {
			const loopA = pa.loops.get(cont.id)!
			const loopB = pb.loops.get(cont.id)!
			const useAnchors = cont.role === 'outer' && anchors.length > 0 && !anchorLoopUsed
			if (useAnchors) anchorLoopUsed = true
			loftRingPair(
				loopA,
				loopB,
				loopIndices[s].get(cont.id)!,
				loopIndices[s + 1].get(cont.id)!,
				correspondence,
				useAnchors
					? junctionLoopIds.has(cont.id)
						? anchors.map((anchor) => ({ ...anchor, a: anchor.a * 2, b: anchor.b * 2 }))
						: anchors
					: [],
				cont.role === 'outer',
				sideFaces,
				s,
				cont.role === 'outer'
					? `outer loop ${JSON.stringify(cont.id)}`
					: `hole ${JSON.stringify(cont.id)}`
			)
		}
		if (anchors.length > 0 && !anchorLoopUsed)
			throw new Error(
				`loftSolid: seam anchors target a single continuous outer loop, but section pair ${s} has no continuous outer loop`
			)
		for (const junction of plan.junctions) {
			if (junction.kind === 'split') {
				const hubLoop = pa.loops.get(junction.hub)!
				const children = junction.children.map((id) => pb.loops.get(id)!)
				buildJunction(
					hubLoop,
					loopIndices[s].get(junction.hub)!,
					children,
					junction.children.map((id) => loopIndices[s + 1].get(id)!),
					frameOf(pa),
					junction.role === 'outer',
					s,
					(v) => vectorMap.index(v)
				)
			} else {
				const hubLoop = pb.loops.get(junction.hub)!
				const children = junction.children.map((id) => pa.loops.get(id)!)
				// Reversed station order: flip the junction winding so the
				// merged branch keeps the outward orientation.
				const frame = frameOf(pb)
				const before = sideFaces.length
				buildJunction(
					hubLoop,
					loopIndices[s + 1].get(junction.hub)!,
					children,
					junction.children.map((id) => loopIndices[s].get(id)!),
					frame,
					junction.role === 'outer',
					s,
					(v) => vectorMap.index(v)
				)
				for (let k = before; k < sideFaces.length; k++) {
					const t = sideFaces[k].tri
					sideFaces[k].tri = [t[0], t[2], t[1]]
				}
			}
		}
	}

	checkIntersectingStrips(sideFaces, vectorMap.vectors)
	const faces: [number, number, number][] = sideFaces.map((f) => f.tri)

	const addLoopCap = async (
		secIdx: number,
		loop: TopoLoop,
		indices: number[],
		normalSign: 1 | -1,
		context: string
	) => {
		const n = cross(prepared[secIdx].xAxis, prepared[secIdx].yAxis)
		let capMesh: MeshBase
		try {
			capMesh = await planarFaceBase({
				outer: loop.placed,
				normal: [n[0] * normalSign, n[1] * normalSign, n[2] * normalSign],
			})
		} catch (e) {
			throw new Error(
				`loftSolid section ${secIdx}: ${context} triangulation failed (${e instanceof Error ? e.message : String(e)})`
			)
		}
		for (const tri of capMesh.faces) {
			const mapped = tri.map((i) => indices[i]) as [number, number, number]
			if (mapped.length === 3 && mapped.every((i) => Number.isInteger(i))) faces.push(mapped)
		}
	}

	if (caps) {
		const capSection = async (secIdx: number, outwardSign: 1 | -1) => {
			const p = prepared[secIdx]
			for (const outer of p.loops.values()) {
				if (outer.role !== 'outer') continue
				const holes = [...p.loops.values()].filter(
					(h) => h.role === 'hole' && h.parent === outer.id
				)
				const loops: Vector3[][] = [outer.placed, ...holes.map((h) => h.placed)]
				const combined = [
					...loopIndices[secIdx].get(outer.id)!,
					...holes.flatMap((h) => loopIndices[secIdx].get(h.id)!),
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
					const mapped = tri.map((i) => combined[i]) as [number, number, number]
					if (mapped.length === 3 && mapped.every((i) => Number.isInteger(i))) faces.push(mapped)
				}
			}
		}
		await capSection(0, -1)
		await capSection(prepared.length - 1, 1)
	}

	// Seal hole terminations inside the loft (hole-start faces +frame normal,
	// hole-stop faces -frame normal), keeping each termination separate.
	for (let s = 0; s + 1 < prepared.length; s++) {
		const plan = pairPlans[s]
		for (const id of plan.holeStarts) {
			const loop = prepared[s + 1].loops.get(id)!
			await addLoopCap(
				s + 1,
				loop,
				loopIndices[s + 1].get(id)!,
				1,
				`hole-start ${JSON.stringify(id)} cap`
			)
		}
		for (const id of plan.holeStops) {
			const loop = prepared[s].loops.get(id)!
			await addLoopCap(s, loop, loopIndices[s].get(id)!, -1, `hole-stop ${JSON.stringify(id)} cap`)
		}
	}

	const mesh = new MeshBase(faces, vectorMap.vectors)
	const stats = analyzeGeometry(mesh, { diagnostics: 'silent' })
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

export async function loftSolidBase(
	sections: readonly LoftSectionInput[],
	options: LoftSolidOptions = {}
): Promise<MeshBase> {
	if (!Array.isArray(sections) || sections.length < 2)
		throw new Error('loftSolid: lofting needs at least two sections')

	if (
		options?.events !== undefined ||
		sections.some(
			(s) => s && ((s as LoftTopologySection).loops !== undefined || s.loopId !== undefined)
		)
	)
		return loftSolidTopologyBase(sections, options)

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
	const stats = analyzeGeometry(mesh, { diagnostics: 'silent' })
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
