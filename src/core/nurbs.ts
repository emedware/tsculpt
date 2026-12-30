import type { CurvePoint } from './curves'
import { generation } from './globals'
import type { Vec3Input } from './local-coordinate-frames'
import { activeControl } from './tessellation'
import { v2 } from './types/builders'
import { Vector3 } from './types/bunches'
import { Contour, Polygon } from './types/contour'
import { MeshBase } from './types/mesh'

type Pt2 = { x: number; y: number }
type FlatPoint = number[]

export interface NurbsCurveOptions {
	/** Spline degree (defaults to `min(3, controls.length - 1)`). */
	degree?: number
	/** Non-decreasing knot vector of length `controls.length + degree + 1` (defaults to clamped uniform). */
	knots?: readonly number[]
	/** Positive finite rational weights, one per control point (defaults to all 1). */
	weights?: readonly number[]
	/** Explicit total segment count across the parameter domain; must cover every knot span. */
	segments?: number
}

export interface NurbsSurfaceOptions {
	/** Tensor-product control net indexed as `controls[u][v]`. */
	controls: readonly (readonly Vec3Input[])[]
	/** Degree along the u axis (defaults to `min(3, uControls - 1)`). */
	degreeU?: number
	/** Degree along the v axis (defaults to `min(3, vControls - 1)`). */
	degreeV?: number
	/** Shared degree for both axes, or per-axis degrees `{ u, v }` / `[u, v]`. */
	degree?: number | readonly [number, number] | { u?: number; v?: number }
	/** Non-decreasing u knot vector (defaults to clamped uniform). */
	knotsU?: readonly number[]
	/** Non-decreasing v knot vector (defaults to clamped uniform). */
	knotsV?: readonly number[]
	/** Knot vectors as `{ u, v }` or `[u, v]`. */
	knots?:
		| readonly [readonly number[], readonly number[]]
		| { u?: readonly number[]; v?: readonly number[] }
	/** Positive finite rational weights indexed as `weights[u][v]` (defaults to all 1). */
	weights?: readonly (readonly number[])[]
	/** Explicit total segment counts along u/v; each must cover every knot span. */
	segments?: number | { u?: number; v?: number }
	segmentsU?: number
	segmentsV?: number
}

export interface NurbsSurfaceReport {
	ok: true
	degrees: { u: number; v: number }
	knots: { u: number[]; v: number[] }
	controls: { u: number; v: number }
	spans: { u: number; v: number }
	segments: { u: number; v: number }
	vertices: number
	triangles: number
}

export interface NurbsSurfaceResult {
	mesh: MeshBase
	report: NurbsSurfaceReport
}

interface Span {
	start: number
	end: number
}

const MAX_NURBS_SEGMENTS = 65536

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === 'object' && !Array.isArray(value)
}

function validatePositiveInteger(value: unknown, label: string, fn: string): number {
	if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0)
		throw new Error(`${fn}: ${label} must be a positive integer (got ${String(value)})`)
	return value
}

function parseCurvePoint(point: unknown, index: number): Pt2 {
	if (point == null || (typeof point !== 'object' && !Array.isArray(point))) {
		throw new Error(`nurbsCurve: control point ${index} must be a Vector2, { x, y } or [x, y]`)
	}
	const anyPoint = point as Record<number, unknown> & { x?: unknown; y?: unknown }
	const x = Array.isArray(point) ? anyPoint[0] : anyPoint.x
	const y = Array.isArray(point) ? anyPoint[1] : anyPoint.y
	if (
		typeof x !== 'number' ||
		typeof y !== 'number' ||
		!Number.isFinite(x) ||
		!Number.isFinite(y)
	) {
		throw new Error(`nurbsCurve: control point ${index} must have finite coordinates`)
	}
	return { x, y }
}

function parseVec3(point: unknown, i: number, j: number): FlatPoint {
	if (point == null || (typeof point !== 'object' && !Array.isArray(point))) {
		throw new Error(
			`nurbsSurface: control point[${i}][${j}] must be a Vector3, { x, y, z } or [x, y, z]`
		)
	}
	const anyPoint = point as Record<number, unknown> & { x?: unknown; y?: unknown; z?: unknown }
	const x = Array.isArray(point) ? anyPoint[0] : anyPoint.x
	const y = Array.isArray(point) ? anyPoint[1] : anyPoint.y
	const z = Array.isArray(point) ? anyPoint[2] : anyPoint.z
	if (
		typeof x !== 'number' ||
		typeof y !== 'number' ||
		typeof z !== 'number' ||
		!Number.isFinite(x) ||
		!Number.isFinite(y) ||
		!Number.isFinite(z)
	) {
		throw new Error(`nurbsSurface: control point[${i}][${j}] must have finite coordinates`)
	}
	return [x, y, z]
}

function defaultDegree(count: number): number {
	return Math.min(3, count - 1)
}

function validateDegree(
	degree: number,
	count: number,
	axis: string | undefined,
	fn: string
): number {
	const axisLabel = axis ? ` axis ${axis}` : ''
	if (typeof degree !== 'number' || !Number.isInteger(degree) || degree < 1)
		throw new Error(`${fn}: degree${axisLabel} must be a positive integer (got ${String(degree)})`)
	if (degree > count - 1)
		throw new Error(
			`${fn}: degree${axisLabel} ${degree} exceeds control point count ${count} (requires at least ${degree + 1} controls)`
		)
	return degree
}

function defaultKnots(count: number, degree: number): number[] {
	const knots = new Array<number>(count + degree + 1)
	const domains = count - degree
	for (let i = 0; i < knots.length; i++) {
		if (i <= degree) knots[i] = 0
		else if (i >= count) knots[i] = 1
		else knots[i] = (i - degree) / domains
	}
	return knots
}

function validateKnots(
	raw: unknown,
	count: number,
	degree: number,
	axis: string | undefined,
	fn: string
): number[] {
	const axisLabel = axis ? ` axis ${axis}` : ''
	const expected = count + degree + 1
	if (!Array.isArray(raw))
		throw new Error(`${fn}: knots${axisLabel} must be an array of length ${expected}`)
	if (raw.length !== expected)
		throw new Error(
			`${fn}: knots${axisLabel} length must be ${expected} for ${count} controls and degree ${degree} (got ${raw.length})`
		)
	const knots = new Array<number>(raw.length)
	for (let i = 0; i < raw.length; i++) {
		const value = raw[i]
		if (typeof value !== 'number' || !Number.isFinite(value))
			throw new Error(`${fn}: knot${axisLabel} index ${i} must be a finite number`)
		if (i > 0 && (value as number) < (raw[i - 1] as number))
			throw new Error(
				`${fn}: knots${axisLabel} decrease at knot index ${i}: ${value} < ${raw[i - 1]}`
			)
		knots[i] = value as number
	}
	if (!(knots[count] > knots[degree]))
		throw new Error(
			`${fn}: knot${axisLabel} domain must be positive (knots[degree]=${knots[degree]}, knots[count]=${knots[count]})`
		)
	return knots
}

function parseWeightsCurve(raw: unknown, count: number): number[] {
	if (raw === undefined) return new Array<number>(count).fill(1)
	if (!Array.isArray(raw))
		throw new Error(`nurbsCurve: weights must be an array of ${count} positive numbers`)
	if (raw.length !== count)
		throw new Error(
			`nurbsCurve: weights dimension differs at weight index ${Math.min(raw.length, count)}: expected ${count} weights, got ${raw.length}`
		)
	return raw.map((value, index) => {
		if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0)
			throw new Error(
				`nurbsCurve: weight index ${index} must be positive and finite (got ${String(value)})`
			)
		return value
	})
}

function parseWeightsSurface(raw: unknown, countU: number, countV: number): number[][] {
	if (raw === undefined)
		return Array.from({ length: countU }, () => new Array<number>(countV).fill(1))
	if (!Array.isArray(raw))
		throw new Error(
			`nurbsSurface: weights must be a ${countU}x${countV} array of positive numbers indexed [u][v]`
		)
	if (raw.length !== countU)
		throw new Error(
			`nurbsSurface: weights dimension differs along axis u at weight index u=${Math.min(raw.length, countU)}: expected ${countU} rows, got ${raw.length}`
		)
	return raw.map((row, u) => {
		if (!Array.isArray(row))
			throw new Error(
				`nurbsSurface: weights dimension differs along axis v at weight index u=${u}, v=0: expected ${countV} weights, got a non-array row`
			)
		if (row.length !== countV)
			throw new Error(
				`nurbsSurface: weights dimension differs along axis v at weight index u=${u}, v=${Math.min(row.length, countV)}: expected ${countV} weights, got ${row.length}`
			)
		return row.map((value, v) => {
			if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0)
				throw new Error(
					`nurbsSurface: weight index u=${u}, v=${v} must be positive and finite (got ${String(value)})`
				)
			return value
		})
	})
}

function knotSpans(knots: readonly number[], degree: number, count: number): Span[] {
	const spans: Span[] = []
	for (let i = degree; i < count; i++) {
		const start = knots[i]
		const end = knots[i + 1]
		if (end > start) spans.push({ start, end })
	}
	if (!spans.length)
		throw new Error('nurbs: knot vector has no positive-length knot spans in its domain')
	return spans
}

function distribute(total: number, spans: number): number[] {
	const base = Math.floor(total / spans)
	const remainder = total - base * spans
	return Array.from({ length: spans }, (_, i) => base + (i < remainder ? 1 : 0))
}

function stationsForTotal(spans: readonly Span[], total: number): number[] {
	if (total < spans.length)
		throw new Error(`nurbs: ${total} segments cannot cover ${spans.length} knot spans`)
	const intervals = distribute(total, spans.length)
	const params: number[] = [spans[0].start]
	for (let k = 0; k < spans.length; k++) {
		const span = spans[k]
		const n = intervals[k]
		for (let j = 1; j <= n; j++) {
			const t = j / n
			params.push(span.start + (span.end - span.start) * t)
		}
	}
	return params
}

function distance(a: readonly number[], b: readonly number[]): number {
	let sum = 0
	for (let i = 0; i < Math.min(a.length, b.length); i++) {
		const delta = a[i] - b[i]
		sum += delta * delta
	}
	return Math.sqrt(sum)
}

function midpoint(a: readonly number[], b: readonly number[]): number[] {
	const out = new Array<number>(Math.min(a.length, b.length))
	for (let i = 0; i < out.length; i++) out[i] = (a[i] + b[i]) / 2
	return out
}

type AxisEvaluator = (param: number) => FlatPoint[]

/**
 * Refine one spline axis to the active generation controls. `evaluate`
 * returns one point per sampled line across the axis (one line for a curve,
 * several fixed-offset cross-sections for a surface). Knot-span boundaries
 * stay explicit stations so adjacent spans share their boundary samples.
 */
function refineAxisTotal(
	initial: number,
	spans: readonly Span[],
	evaluate: AxisEvaluator,
	structuralMinimum: number,
	maxEdgeScale = 1
): number {
	const tolerance = activeControl(generation.tolerance)
	const angleTolerance = activeControl(generation.angleTolerance)
	const maxEdge = activeControl(generation.maxEdgeLength) * maxEdgeScale
	const minEdge = activeControl(generation.minEdgeLength)
	let total = Math.max(structuralMinimum, initial)
	if (angleTolerance > 0) total = Math.max(total, structuralMinimum * 2)

	const sampled = (
		count: number
	): { params: number[]; intervalSpans: number[]; points: FlatPoint[][] } => {
		const stations = stationsFromIntervals(spans, distribute(count, spans.length))
		return {
			params: stations.params,
			intervalSpans: stations.intervalSpans,
			points: stations.params.map(evaluate),
		}
	}

	if (tolerance > 0 || angleTolerance > 0) {
		while (total < MAX_NURBS_SEGMENTS) {
			const { params, intervalSpans, points } = sampled(total)
			let ok = true
			if (tolerance > 0) {
				for (let i = 0; i + 1 < params.length && ok; i++) {
					const midParam = (params[i] + params[i + 1]) / 2
					const midPoints = evaluate(midParam)
					for (let line = 0; line < points[i].length; line++) {
						const chordMid = midpoint(points[i][line], points[i + 1][line])
						if (distance(midPoints[line], chordMid) > tolerance) {
							ok = false
							break
						}
					}
				}
			}
			if (ok && angleTolerance > 0) {
				for (let line = 0; line < points[0].length && ok; line++) {
					for (let i = 1; i + 1 < points.length; i++) {
						// A knot-span boundary may be a legitimate C0 crease; its
						// chord angle does not shrink under refinement.
						if (intervalSpans[i - 1] !== intervalSpans[i]) continue
						const a = points[i - 1][line]
						const b = points[i][line]
						const c = points[i + 1][line]
						const v1 = edgeVector(a, b)
						const v2 = edgeVector(b, c)
						if (vectorAngle(v1, v2) > angleTolerance) {
							ok = false
							break
						}
					}
				}
			}
			if (ok) break
			total = Math.min(MAX_NURBS_SEGMENTS, total * 2)
			if (total === MAX_NURBS_SEGMENTS) break
		}
	}

	const chordStats = (count: number): { longest: number; shortest: number } => {
		const { points } = sampled(count)
		let longest = 0
		let shortest = Number.POSITIVE_INFINITY
		for (let i = 0; i + 1 < points.length; i++) {
			for (let line = 0; line < points[i].length; line++) {
				const chord = distance(points[i][line], points[i + 1][line])
				if (chord > longest) longest = chord
				if (chord < shortest) shortest = chord
			}
		}
		return { longest, shortest }
	}
	const refineForMax = (start: number, limit: number): number => {
		let count = start
		for (let guard = 0; guard < 1000 && count < MAX_NURBS_SEGMENTS; guard++) {
			const longest = chordStats(count).longest
			if (longest <= limit) break
			let next = Math.ceil((count * longest) / limit)
			if (next <= count) next = count + 1
			count = Math.min(MAX_NURBS_SEGMENTS, next)
		}
		return count
	}
	let requiredByMax = 0
	if (maxEdge > 0) {
		requiredByMax = refineForMax(structuralMinimum, maxEdge)
		total = refineForMax(Math.max(total, requiredByMax), maxEdge)
		if (total > requiredByMax && chordStats(total).longest <= maxEdge) {
			// Keep the independent max requirement as the floor for minEdge capping.
		} else {
			requiredByMax = total
		}
	}
	const minFloor = Math.max(structuralMinimum, requiredByMax)
	if (minEdge > 0) {
		for (let guard = 0; guard < 1000 && total > minFloor; guard++) {
			const shortest = chordStats(total).shortest
			if (!(shortest > 0) || shortest >= minEdge) break
			let next = Math.floor((total * shortest) / minEdge)
			if (next >= total) next = total - 1
			total = Math.max(minFloor, next)
		}
	}
	return Math.max(structuralMinimum, total)
}

function readGrain(fn: string): number {
	const grain = generation.grain
	if (typeof grain !== 'number' || !Number.isFinite(grain) || grain <= 0)
		throw new Error(`${fn}: generation.grain must be a positive finite number`)
	return grain
}

function deBoorHomogeneous(
	controls: readonly FlatPoint[],
	knots: readonly number[],
	degree: number,
	param: number
): FlatPoint {
	const n = controls.length - 1
	let k: number
	if (param <= knots[degree]) k = degree
	else if (param >= knots[n + 1]) k = n
	else {
		k = degree
		while (k < n && param >= knots[k + 1]) k++
	}
	const dimension = controls[0].length
	const d: FlatPoint[] = []
	for (let j = 0; j <= degree; j++) d.push([...controls[k - degree + j]])
	for (let r = 1; r <= degree; r++) {
		for (let j = degree; j >= r; j--) {
			const i = k - degree + j
			const denom = knots[i + degree - r + 1] - knots[i]
			const alpha = denom === 0 ? 0 : (param - knots[i]) / denom
			const previous = d[j - 1]
			const current = d[j]
			const next = new Array<number>(dimension)
			for (let axis = 0; axis < dimension; axis++) {
				next[axis] = (1 - alpha) * previous[axis] + alpha * current[axis]
			}
			d[j] = next
		}
	}
	return d[degree]
}

function evaluateCurveHomogeneous(
	homogeneous: readonly FlatPoint[],
	knots: readonly number[],
	degree: number,
	param: number
): Pt2 {
	const result = deBoorHomogeneous(homogeneous, knots, degree, param)
	const weight = result[2]
	if (!(weight > 0) || !Number.isFinite(weight))
		throw new Error(`nurbsCurve: rational weight became non-positive at parameter ${param}`)
	return { x: result[0] / weight, y: result[1] / weight }
}

/**
 * Sample a rational (NURBS) Bézier/B-spline curve into a 2D contour.
 * Homogeneous de Boor spans are divided by the rational weight at each
 * sample; knot-span boundaries are kept as shared stations.
 */
export function nurbsCurveBase(
	controls: readonly CurvePoint[],
	options: NurbsCurveOptions = {}
): Contour {
	const fn = 'nurbsCurve'
	if (!options || typeof options !== 'object' || Array.isArray(options))
		throw new Error(`${fn}: options must be an object`)
	if (!Array.isArray(controls)) throw new Error(`${fn}: controls must be an array of points`)
	if (controls.length < 2)
		throw new Error(`${fn}: requires at least 2 control points, received ${controls.length}`)
	const points = controls.map((point, index) => parseCurvePoint(point, index))
	const count = points.length
	const degree = validateDegree(options.degree ?? defaultDegree(count), count, undefined, fn)
	const knots =
		options.knots === undefined
			? defaultKnots(count, degree)
			: validateKnots(options.knots, count, degree, undefined, fn)
	const weights = parseWeightsCurve(options.weights, count)
	const spans = knotSpans(knots, degree, count)
	const explicit =
		options.segments === undefined
			? undefined
			: validatePositiveInteger(options.segments, 'segments', fn)
	if (explicit !== undefined && explicit < spans.length)
		throw new Error(
			`${fn}: segments must be at least ${spans.length} (one per knot span), received ${explicit}`
		)

	const homogeneous = points.map((point, index) => {
		const weight = weights[index]
		return [point.x * weight, point.y * weight, weight]
	})
	const evaluateAt = (param: number): Pt2 =>
		evaluateCurveHomogeneous(homogeneous, knots, degree, param)

	let total = explicit
	if (total === undefined) {
		const grain = readGrain(fn)
		let polygonLength = 0
		for (let i = 1; i < points.length; i++) {
			polygonLength += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y)
		}
		const initial = Math.max(spans.length, Math.ceil(polygonLength / grain))
		total = refineAxisTotal(
			initial,
			spans,
			(param) => {
				const point = evaluateAt(param)
				return [[point.x, point.y]]
			},
			spans.length
		)
	}

	const params = stationsForTotal(spans, total)
	const sampled = params.map(evaluateAt)
	const polygon = new Polygon()
	polygon.array = sampled.map((point) => v2(point.x, point.y))
	return Contour.from(polygon)
}

function prepareHomogeneousSurface(
	controls: readonly (readonly FlatPoint[])[],
	weights: readonly (readonly number[])[]
): FlatPoint[][] {
	const countU = controls.length
	const countV = controls[0].length
	const columns: FlatPoint[][] = Array.from({ length: countV }, () => new Array(countU))
	for (let i = 0; i < countU; i++) {
		for (let j = 0; j < countV; j++) {
			const weight = weights[i][j]
			const point = controls[i][j]
			columns[j][i] = [point[0] * weight, point[1] * weight, point[2] * weight, weight]
		}
	}
	return columns
}

function evaluateSurfacePoint(
	homogeneousColumns: readonly (readonly FlatPoint[])[],
	knotsU: readonly number[],
	degreeU: number,
	knotsV: readonly number[],
	degreeV: number,
	u: number,
	v: number
): FlatPoint {
	// Evaluate homogeneous u spans for every v control column, then evaluate
	// the resulting homogeneous curve along v.
	const intermediate = homogeneousColumns.map((column) =>
		deBoorHomogeneous(column, knotsU, degreeU, u)
	)
	const result = deBoorHomogeneous(intermediate, knotsV, degreeV, v)
	const weight = result[3]
	if (!(weight > 0) || !Number.isFinite(weight))
		throw new Error(`nurbsSurface: rational weight became non-positive at (${u}, ${v})`)
	return [result[0] / weight, result[1] / weight, result[2] / weight]
}

function optionAxisValue(
	options: Record<string, unknown>,
	axis: 'u' | 'v',
	directKey: string,
	sharedKey: string
): unknown {
	const direct = options[directKey]
	if (direct !== undefined) return direct
	const shared = options[sharedKey]
	if (shared === undefined) return undefined
	const index = axis === 'u' ? 0 : 1
	if (Array.isArray(shared)) return shared[index]
	if (isPlainObject(shared)) return shared[axis]
	return shared
}

interface SurfaceAxisStations {
	params: number[]
	intervalSpans: number[]
}

function stationsFromIntervals(
	spans: readonly Span[],
	intervals: readonly number[]
): SurfaceAxisStations {
	const params: number[] = [spans[0].start]
	const intervalSpans: number[] = []
	for (let s = 0; s < spans.length; s++) {
		const span = spans[s]
		const count = intervals[s]
		for (let j = 1; j <= count; j++) {
			params.push(span.start + ((span.end - span.start) * j) / count)
			intervalSpans.push(s)
		}
	}
	return { params, intervalSpans }
}

interface SurfaceGrid {
	paramsU: number[]
	paramsV: number[]
	intervalSpansU: number[]
	intervalSpansV: number[]
	points: FlatPoint[][]
	evaluateAt: (u: number, v: number) => FlatPoint
}

function buildSurfaceGrid(
	spansU: readonly Span[],
	spansV: readonly Span[],
	intervalsU: readonly number[],
	intervalsV: readonly number[],
	evaluateAt: (u: number, v: number) => FlatPoint
): SurfaceGrid {
	const u = stationsFromIntervals(spansU, intervalsU)
	const v = stationsFromIntervals(spansV, intervalsV)
	const points = u.params.map((uParam) => v.params.map((vParam) => evaluateAt(uParam, vParam)))
	return {
		paramsU: u.params,
		paramsV: v.params,
		intervalSpansU: u.intervalSpans,
		intervalSpansV: v.intervalSpans,
		points,
		evaluateAt,
	}
}

function vectorAngle(first: readonly number[], second: readonly number[]): number {
	let dot = 0
	let lengthFirst = 0
	let lengthSecond = 0
	const dimension = Math.min(first.length, second.length)
	for (let i = 0; i < dimension; i++) {
		dot += first[i] * second[i]
		lengthFirst += first[i] * first[i]
		lengthSecond += second[i] * second[i]
	}
	if (!(lengthFirst > 0) || !(lengthSecond > 0)) return 0
	const cosine = Math.min(1, Math.max(-1, dot / Math.sqrt(lengthFirst * lengthSecond)))
	return Math.acos(cosine)
}

function edgeVector(a: readonly number[], b: readonly number[]): number[] {
	const out = new Array<number>(Math.min(a.length, b.length))
	for (let i = 0; i < out.length; i++) out[i] = b[i] - a[i]
	return out
}

function facetNormal(a: FlatPoint, b: FlatPoint, c: FlatPoint): FlatPoint {
	const ab = edgeVector(a, b)
	const ac = edgeVector(a, c)
	return [
		ab[1] * ac[2] - ab[2] * ac[1],
		ab[2] * ac[0] - ab[0] * ac[2],
		ab[0] * ac[1] - ab[1] * ac[0],
	]
}

interface SurfaceAnalysis {
	needsRefinement: boolean
	uFactors: number[]
	vFactors: number[]
}

function analyzeSurfaceGrid(
	grid: SurfaceGrid,
	spanCountU: number,
	spanCountV: number,
	mode: 'full' | 'maxEdgeOnly' = 'full',
	explicitU = false,
	explicitV = false
): SurfaceAnalysis {
	const tolerance = mode === 'full' ? activeControl(generation.tolerance) : 0
	const angleTolerance = mode === 'full' ? activeControl(generation.angleTolerance) : 0
	const maxEdge = activeControl(generation.maxEdgeLength)
	const uFactors = new Array<number>(spanCountU).fill(1)
	const vFactors = new Array<number>(spanCountV).fill(1)
	let needsRefinement = false
	const bumpU = (span: number, factor: number) => {
		needsRefinement = true
		if (factor > uFactors[span]) uFactors[span] = factor
	}
	const bumpV = (span: number, factor: number) => {
		needsRefinement = true
		if (factor > vFactors[span]) vFactors[span] = factor
	}

	const { paramsU, paramsV, intervalSpansU, intervalSpansV, points } = grid
	const nu = paramsU.length
	const nv = paramsV.length
	const emittedEdgeRatio = (a: readonly number[], b: readonly number[]): number => {
		if (!(maxEdge > 0)) return 0
		const length = distance(a, b)
		return length > maxEdge ? length / maxEdge : 0
	}

	const below: FlatPoint[] = []
	for (let j = 0; j < nv - 1; j++) {
		let left: FlatPoint | undefined
		for (let i = 0; i < nu - 1; i++) {
			const su = intervalSpansU[i]
			const sv = intervalSpansV[j]
			const a = points[i][j]
			const b = points[i + 1][j]
			const c = points[i + 1][j + 1]
			const d = points[i][j + 1]
			if (angleTolerance > 0) {
				// A twist can bend the diagonal even when both grid lines are straight.
				// Compare neighboring facets only within the same knot span and only
				// when both axes are free: when either axis is frozen, facet-normal
				// differences approach a non-zero limit instead of shrinking.
				const abc = facetNormal(a, b, c)
				const acd = facetNormal(a, c, d)
				if (!explicitU && !explicitV) {
					if (vectorAngle(abc, acd) > angleTolerance) {
						bumpU(su, 2)
						bumpV(sv, 2)
					}
					if (left && intervalSpansU[i - 1] === su && vectorAngle(left, acd) > angleTolerance)
						bumpU(su, 2)
					if (j > 0 && intervalSpansV[j - 1] === sv && vectorAngle(below[i], abc) > angleTolerance)
						bumpV(sv, 2)
				}
				left = abc
				below[i] = acd
			}
			// Every emitted triangle edge: u edges a-b and d-c, v edges a-d
			// and b-c, and the shared diagonal a-c of faces [a,b,c] and [a,c,d].
			const uRatio = Math.max(emittedEdgeRatio(a, b), emittedEdgeRatio(d, c))
			if (uRatio > 1) bumpU(su, uRatio)
			const vRatio = Math.max(emittedEdgeRatio(a, d), emittedEdgeRatio(b, c))
			if (vRatio > 1) bumpV(sv, vRatio)
			const diagonalRatio = emittedEdgeRatio(a, c)
			if (diagonalRatio > 1) {
				if (!explicitU && !explicitV) {
					bumpU(su, diagonalRatio)
					bumpV(sv, diagonalRatio)
				} else {
					// Only the free component shrinks. Near a fixed chord the diagonal
					// ratio can round to a one-interval increment for hundreds of passes.
					// Grow geometrically, but don't chase a saturated fixed chord.
					const frozenMax = explicitU
						? Math.max(distance(a, b), distance(d, c))
						: Math.max(distance(a, d), distance(b, c))
					if (frozenMax < maxEdge) {
						const factor = Math.max(2, diagonalRatio)
						if (explicitU) bumpV(sv, factor)
						else bumpU(su, factor)
					}
				}
			}
		}
	}

	if (tolerance > 0) {
		// Check every u-edge midpoint against the exact surface.
		for (let j = 0; j < nv; j++) {
			for (let i = 0; i < nu - 1; i++) {
				const uMid = (paramsU[i] + paramsU[i + 1]) / 2
				const actual = grid.evaluateAt(uMid, paramsV[j])
				const chordMid = midpoint(points[i][j], points[i + 1][j])
				if (distance(actual, chordMid) > tolerance) bumpU(intervalSpansU[i], 2)
			}
		}
		// Check every v-edge midpoint against the exact surface.
		for (let j = 0; j < nv - 1; j++) {
			const vMid = (paramsV[j] + paramsV[j + 1]) / 2
			for (let i = 0; i < nu; i++) {
				const actual = grid.evaluateAt(paramsU[i], vMid)
				const chordMid = midpoint(points[i][j], points[i][j + 1])
				if (distance(actual, chordMid) > tolerance) bumpV(intervalSpansV[j], 2)
			}
		}
		// Check every cell center against the emitted diagonal midpoint a-c.
		for (let j = 0; j < nv - 1; j++) {
			const vMid = (paramsV[j] + paramsV[j + 1]) / 2
			for (let i = 0; i < nu - 1; i++) {
				const uMid = (paramsU[i] + paramsU[i + 1]) / 2
				const actual = grid.evaluateAt(uMid, vMid)
				const meshDiagonalMid = midpoint(points[i][j], points[i + 1][j + 1])
				if (distance(actual, meshDiagonalMid) > tolerance) {
					bumpU(intervalSpansU[i], 2)
					bumpV(intervalSpansV[j], 2)
				}
			}
		}
	}

	if (angleTolerance > 0) {
		// Angle between adjacent sampled chords along each grid line. Skip
		// knot-span boundaries, which may be legitimate C0 creases.
		for (let j = 0; j < nv; j++) {
			if (explicitU) break
			for (let i = 1; i < nu - 1; i++) {
				if (intervalSpansU[i - 1] !== intervalSpansU[i]) continue
				const angle = vectorAngle(
					edgeVector(points[i - 1][j], points[i][j]),
					edgeVector(points[i][j], points[i + 1][j])
				)
				if (angle > angleTolerance) {
					bumpU(intervalSpansU[i - 1], 2)
					bumpU(intervalSpansU[i], 2)
				}
			}
		}
		for (let i = 0; i < nu; i++) {
			if (explicitV) break
			for (let j = 1; j < nv - 1; j++) {
				if (intervalSpansV[j - 1] !== intervalSpansV[j]) continue
				const angle = vectorAngle(
					edgeVector(points[i][j - 1], points[i][j]),
					edgeVector(points[i][j], points[i][j + 1])
				)
				if (angle > angleTolerance) {
					bumpV(intervalSpansV[j - 1], 2)
					bumpV(intervalSpansV[j], 2)
				}
			}
		}
	}

	return { needsRefinement, uFactors, vFactors }
}

function refineSurfaceSampling(
	spansU: readonly Span[],
	spansV: readonly Span[],
	initialIntervalsU: readonly number[],
	initialIntervalsV: readonly number[],
	explicitU: boolean,
	explicitV: boolean,
	evaluateAt: (u: number, v: number) => FlatPoint
): { paramsU: number[]; paramsV: number[]; segmentsU: number; segmentsV: number } {
	let intervalsU = [...initialIntervalsU]
	let intervalsV = [...initialIntervalsV]
	const gridFor = (uIntervals: readonly number[], vIntervals: readonly number[]) =>
		buildSurfaceGrid(spansU, spansV, uIntervals, vIntervals, evaluateAt)
	const finish = () => {
		const uStations = stationsFromIntervals(spansU, intervalsU)
		const vStations = stationsFromIntervals(spansV, intervalsV)
		return {
			paramsU: uStations.params,
			paramsV: vStations.params,
			segmentsU: intervalsU.reduce((sum, count) => sum + count, 0),
			segmentsV: intervalsV.reduce((sum, count) => sum + count, 0),
		}
	}
	const hasActiveControl =
		activeControl(generation.tolerance) > 0 ||
		activeControl(generation.angleTolerance) > 0 ||
		activeControl(generation.maxEdgeLength) > 0 ||
		activeControl(generation.minEdgeLength) > 0
	if ((explicitU && explicitV) || !hasActiveControl) return finish()
	const angleTolerance = activeControl(generation.angleTolerance)
	if (angleTolerance > 0) {
		if (!explicitU) intervalsU = intervalsU.map((count) => Math.max(count, 2))
		if (!explicitV) intervalsV = intervalsV.map((count) => Math.max(count, 2))
	}
	const scaleIntervals = (intervals: readonly number[], factors: readonly number[]) =>
		intervals.map((count, span) => {
			const factor = factors[span]
			if (!(factor > 1)) return count
			let next = Math.ceil(count * factor)
			if (next <= count) next = count + 1
			return Math.min(MAX_NURBS_SEGMENTS, next)
		})

	for (let pass = 0; pass < 64; pass++) {
		const grid = gridFor(intervalsU, intervalsV)
		const analysis = analyzeSurfaceGrid(
			grid,
			spansU.length,
			spansV.length,
			'full',
			explicitU,
			explicitV
		)
		if (!analysis.needsRefinement) break
		const nextU = explicitU ? intervalsU : scaleIntervals(intervalsU, analysis.uFactors)
		const nextV = explicitV ? intervalsV : scaleIntervals(intervalsV, analysis.vFactors)
		const changed =
			nextU.some((count, span) => count !== intervalsU[span]) ||
			nextV.some((count, span) => count !== intervalsV[span])
		if (!changed) break
		intervalsU = nextU
		intervalsV = nextV
	}

	const minEdge = activeControl(generation.minEdgeLength)
	// Recheck after coarsening: nonuniform parameterization can change the
	// shortest edge. Each accepted pass strictly decreases the interval total.
	while (minEdge > 0) {
		const grid = gridFor(intervalsU, intervalsV)
		const minU = new Array<number>(spansU.length).fill(Number.POSITIVE_INFINITY)
		const minV = new Array<number>(spansV.length).fill(Number.POSITIVE_INFINITY)
		const nu = grid.paramsU.length
		const nv = grid.paramsV.length
		for (let j = 0; j < nv - 1; j++) {
			for (let i = 0; i < nu - 1; i++) {
				const uSpan = grid.intervalSpansU[i]
				const vSpan = grid.intervalSpansV[j]
				const uLength = Math.min(
					distance(grid.points[i][j], grid.points[i + 1][j]),
					distance(grid.points[i][j + 1], grid.points[i + 1][j + 1])
				)
				const vLength = Math.min(
					distance(grid.points[i][j], grid.points[i][j + 1]),
					distance(grid.points[i + 1][j], grid.points[i + 1][j + 1])
				)
				// Emitted triangle diagonal a-c is also a triangle edge; include it
				// when capping so the minEdgeLength guarantee covers every emitted edge.
				const diagonalLength = distance(grid.points[i][j], grid.points[i + 1][j + 1])
				const minULength = Math.min(uLength, diagonalLength)
				const minVLength = Math.min(vLength, diagonalLength)
				if (minULength < minU[uSpan]) minU[uSpan] = minULength
				if (minVLength < minV[vSpan]) minV[vSpan] = minVLength
			}
		}
		const candidateU = intervalsU.map((count, span) => {
			if (explicitU || count <= 1 || !(minU[span] < minEdge)) return count
			let next = Math.floor((count * minU[span]) / minEdge)
			if (next >= count) next = count - 1
			return Math.max(1, next)
		})
		const candidateV = intervalsV.map((count, span) => {
			if (explicitV || count <= 1 || !(minV[span] < minEdge)) return count
			let next = Math.floor((count * minV[span]) / minEdge)
			if (next >= count) next = count - 1
			return Math.max(1, next)
		})
		const reduced =
			candidateU.some((count, span) => count !== intervalsU[span]) ||
			candidateV.some((count, span) => count !== intervalsV[span])
		if (!reduced) break
		// The minimum caps grain and both error tolerances, not the maximum edge bound.
		if (activeControl(generation.maxEdgeLength) > 0) {
			const candidate = gridFor(candidateU, candidateV)
			const bounds = analyzeSurfaceGrid(
				candidate,
				spansU.length,
				spansV.length,
				'maxEdgeOnly',
				explicitU,
				explicitV
			)
			if (bounds.needsRefinement) break
		}
		intervalsU = candidateU
		intervalsV = candidateV
	}

	return finish()
}

/**
 * Sample a rational (NURBS) tensor-product surface into a triangle mesh.
 * Homogeneous de Boor spans are evaluated for every control-net direction,
 * divided by the rational weight at each sample, and refined to the active
 * generation tolerances while sharing knot-span boundary samples.
 */
export function nurbsSurfaceBase(options: NurbsSurfaceOptions): NurbsSurfaceResult {
	const fn = 'nurbsSurface'
	if (!options || typeof options !== 'object' || Array.isArray(options))
		throw new Error(`${fn}: options must be an object`)
	const rawOptions = options as unknown as Record<string, unknown>
	const rawControls = rawOptions.controls ?? rawOptions.controlNet
	if (!Array.isArray(rawControls) || rawControls.length === 0)
		throw new Error(`${fn}: controls must be a non-empty 2D array indexed [u][v]`)
	const countU = rawControls.length
	if (countU < 2)
		throw new Error(`${fn}: controls need at least 2 rows along axis u, received ${countU}`)
	let countV: number | undefined
	const controls: FlatPoint[][] = rawControls.map((rawRow, i) => {
		if (!Array.isArray(rawRow))
			throw new Error(`${fn}: controls row ${i} must be an array indexed by v`)
		if (countV === undefined) countV = rawRow.length
		else if (rawRow.length !== countV)
			throw new Error(
				`${fn}: controls row ${i} has ${rawRow.length} points along axis v; expected ${countV}`
			)
		return rawRow.map((point, j) => parseVec3(point, i, j))
	})
	if (!countV || countV < 2)
		throw new Error(`${fn}: controls need at least 2 columns along axis v, received ${countV ?? 0}`)
	const vCount = countV

	const rawDegreeU = optionAxisValue(rawOptions, 'u', 'degreeU', 'degree')
	const rawDegreeV = optionAxisValue(rawOptions, 'v', 'degreeV', 'degree')
	const degreeU = validateDegree(
		rawDegreeU === undefined ? defaultDegree(countU) : (rawDegreeU as number),
		countU,
		'u',
		fn
	)
	const degreeV = validateDegree(
		rawDegreeV === undefined ? defaultDegree(vCount) : (rawDegreeV as number),
		vCount,
		'v',
		fn
	)

	const rawKnotsU = optionAxisValue(rawOptions, 'u', 'knotsU', 'knots')
	const rawKnotsV = optionAxisValue(rawOptions, 'v', 'knotsV', 'knots')
	const knotsU =
		rawKnotsU === undefined
			? defaultKnots(countU, degreeU)
			: validateKnots(rawKnotsU, countU, degreeU, 'u', fn)
	const knotsV =
		rawKnotsV === undefined
			? defaultKnots(vCount, degreeV)
			: validateKnots(rawKnotsV, vCount, degreeV, 'v', fn)
	const weights = parseWeightsSurface(options.weights, countU, vCount)

	const spansU = knotSpans(knotsU, degreeU, countU)
	const spansV = knotSpans(knotsV, degreeV, vCount)

	const rawSegmentsU =
		rawOptions.segmentsU ?? optionAxisValue(rawOptions, 'u', 'segmentsU', 'segments')
	const rawSegmentsV =
		rawOptions.segmentsV ?? optionAxisValue(rawOptions, 'v', 'segmentsV', 'segments')
	const explicitU =
		rawSegmentsU === undefined ? undefined : validatePositiveInteger(rawSegmentsU, 'segments.u', fn)
	const explicitV =
		rawSegmentsV === undefined ? undefined : validatePositiveInteger(rawSegmentsV, 'segments.v', fn)
	if (explicitU !== undefined && explicitU < spansU.length)
		throw new Error(
			`${fn}: segments.u must be at least ${spansU.length} (one per knot span), received ${explicitU}`
		)
	if (explicitV !== undefined && explicitV < spansV.length)
		throw new Error(
			`${fn}: segments.v must be at least ${spansV.length} (one per knot span), received ${explicitV}`
		)

	const homogeneousColumns = prepareHomogeneousSurface(controls, weights)
	const evaluateAt = (u: number, v: number): FlatPoint =>
		evaluateSurfacePoint(homogeneousColumns, knotsU, degreeU, knotsV, degreeV, u, v)

	let initialTotalU = explicitU
	let initialTotalV = explicitV
	if (initialTotalU === undefined || initialTotalV === undefined) {
		const grain = readGrain(fn)
		if (initialTotalU === undefined) {
			let maxLength = 0
			for (let j = 0; j < vCount; j++) {
				let length = 0
				for (let i = 1; i < countU; i++) length += distance(controls[i][j], controls[i - 1][j])
				if (length > maxLength) maxLength = length
			}
			initialTotalU = Math.min(
				MAX_NURBS_SEGMENTS,
				Math.max(spansU.length, Math.ceil(maxLength / grain))
			)
		}
		if (initialTotalV === undefined) {
			let maxLength = 0
			for (let i = 0; i < countU; i++) {
				let length = 0
				for (let j = 1; j < vCount; j++) length += distance(controls[i][j], controls[i][j - 1])
				if (length > maxLength) maxLength = length
			}
			initialTotalV = Math.min(
				MAX_NURBS_SEGMENTS,
				Math.max(spansV.length, Math.ceil(maxLength / grain))
			)
		}
	}

	const refinedSurface = refineSurfaceSampling(
		spansU,
		spansV,
		distribute(initialTotalU as number, spansU.length),
		distribute(initialTotalV as number, spansV.length),
		explicitU !== undefined,
		explicitV !== undefined,
		evaluateAt
	)
	const paramsU = refinedSurface.paramsU
	const paramsV = refinedSurface.paramsV
	const totalU = refinedSurface.segmentsU
	const totalV = refinedSurface.segmentsV
	const vectors: Vector3[] = []
	for (let j = 0; j < paramsV.length; j++) {
		for (let i = 0; i < paramsU.length; i++) {
			const point = evaluateAt(paramsU[i], paramsV[j])
			vectors.push(new Vector3(point[0], point[1], point[2]))
		}
	}
	const nu = paramsU.length
	const nv = paramsV.length
	const index = (i: number, j: number) => j * nu + i
	const faces: [number, number, number][] = []
	for (let j = 0; j < nv - 1; j++) {
		for (let i = 0; i < nu - 1; i++) {
			const a = index(i, j)
			const b = index(i + 1, j)
			const c = index(i + 1, j + 1)
			const d = index(i, j + 1)
			faces.push([a, b, c], [a, c, d])
		}
	}
	const mesh = MeshBase.preservingTopology(faces, vectors)
	return {
		mesh,
		report: {
			ok: true,
			degrees: { u: degreeU, v: degreeV },
			knots: { u: [...knotsU], v: [...knotsV] },
			controls: { u: countU, v: vCount },
			spans: { u: spansU.length, v: spansV.length },
			segments: { u: totalU, v: totalV },
			vertices: vectors.length,
			triangles: faces.length,
		},
	}
}
