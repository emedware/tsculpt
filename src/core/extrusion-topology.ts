import { Vector2 } from './types/bunches'
import type { ContourBase } from './types/contour'
import { Polygon, Shape } from './types/contour'

export type FaceTriple = [number, number, number]

export interface TopologyPoint {
	readonly x: number
	readonly y: number
}

export interface ProfileShapeRings {
	readonly outer: readonly TopologyPoint[]
	readonly holes: readonly (readonly TopologyPoint[])[]
}

function signedArea2(ring: readonly TopologyPoint[]): number {
	const origin = ring[0]
	let twice = 0
	for (let i = 0; i < ring.length; i++) {
		const a = ring[i]
		const b = ring[(i + 1) % ring.length]
		const ax = a.x - origin.x
		const ay = a.y - origin.y
		const bx = b.x - origin.x
		const by = b.y - origin.y
		twice += ax * by - bx * ay
	}
	return twice / 2
}

function normalizeRing(
	input: readonly TopologyPoint[],
	label: string,
	errorPrefix: string
): TopologyPoint[] {
	if (input.length < 3)
		throw new Error(`${errorPrefix}: ${label} must contain at least three vertices`)
	const points = input.map((point) => {
		if (
			!point ||
			typeof point.x !== 'number' ||
			typeof point.y !== 'number' ||
			!Number.isFinite(point.x) ||
			!Number.isFinite(point.y)
		)
			throw new Error(`${errorPrefix}: ${label} has a non-finite profile vertex`)
		return { x: point.x, y: point.y }
	})
	const area = signedArea2(points)
	if (!(Math.abs(area) > 0)) throw new Error(`${errorPrefix}: ${label} is degenerate (zero area)`)
	return area > 0 ? points.slice().reverse() : points
}

function normalizeOuter(
	input: readonly TopologyPoint[],
	label: string,
	errorPrefix: string
): TopologyPoint[] {
	const points = normalizeRing(input, label, errorPrefix)
	// normalizeRing orients holes clockwise; an outer ring must be counter-clockwise.
	return signedArea2(points) > 0 ? points : points.reverse()
}

/**
 * Normalize profile rings for an extrusion cap: outer rings are
 * counter-clockwise and holes clockwise, with finite vertices.
 */
export function profileShapeRings(profile: ContourBase, errorPrefix: string): ProfileShapeRings[] {
	if (!profile || typeof (profile as { flatPolygons?: unknown }).flatPolygons === 'undefined')
		throw new Error(`${errorPrefix}: profile must be a contour`)
	const shapes = [...profile]
	if (shapes.length === 0)
		throw new Error(`${errorPrefix}: profile must contain at least one shape`)
	const result: ProfileShapeRings[] = []
	for (let shapeIndex = 0; shapeIndex < shapes.length; shapeIndex++) {
		const shape = shapes[shapeIndex]
		const outerRaw = [...shape.polygon].map((point) => ({ x: point.x, y: point.y }))
		const outer = normalizeOuter(outerRaw, `profile shape ${shapeIndex} outer`, errorPrefix)
		const holes: TopologyPoint[][] = []
		for (let holeIndex = 0; holeIndex < shape.holes.length; holeIndex++) {
			const holeRaw = [...shape.holes[holeIndex]].map((point) => ({ x: point.x, y: point.y }))
			holes.push(
				normalizeRing(holeRaw, `profile shape ${shapeIndex} hole ${holeIndex}`, errorPrefix)
			)
		}
		result.push({ outer, holes })
	}
	return result
}

export function pointKey(point: TopologyPoint): string {
	return `${point.x}|${point.y}`
}

function onSegmentInterior(point: TopologyPoint, a: TopologyPoint, b: TopologyPoint): boolean {
	// Work from the candidate so a short feature next to a long edge is
	// compared at its own scale. Opposing vectors exclude both endpoints.
	const ax = a.x - point.x
	const ay = a.y - point.y
	const bx = b.x - point.x
	const by = b.y - point.y
	if (ax * bx + ay * by >= 0) return false
	// |cross| / (|a - point| |b - point|) is the absolute sine of the
	// included angle. Both lengths stay invariant under rotation, including
	// when an edge is almost horizontal or vertical.
	const lengthProduct = Math.hypot(ax, ay) * Math.hypot(bx, by)
	return Math.abs(ax * by - ay * bx) <= 256 * Number.EPSILON * lengthProduct
}

function degenerateCapTriangle(triangle: readonly TopologyPoint[]): boolean {
	const [a, b, c] = triangle
	const abx = b.x - a.x
	const aby = b.y - a.y
	const acx = c.x - a.x
	const acy = c.y - a.y
	const bcx = c.x - b.x
	const bcy = c.y - b.y
	const maxSide = Math.max(Math.hypot(abx, aby), Math.hypot(acx, acy), Math.hypot(bcx, bcy))
	if (!(maxSide > 0)) return true
	const area2 = Math.abs(abx * acy - aby * acx)
	return area2 <= maxSide * maxSide * 64 * Number.EPSILON
}

/**
 * Earcut drops boundary vertices that are collinear with their neighbors, and
 * can also emit a zero-area sliver containing such a vertex while an adjacent
 * triangle edge still spans it. The walls include every ring vertex, so both
 * cases otherwise create T-junctions. Drop degenerate cap slivers, then split
 * every remaining cap edge at every boundary vertex that lies strictly inside
 * it, including retained vertices spanned by a non-consecutive edge.
 */
export function splitBoundaryTriangles(
	triangles: readonly (readonly TopologyPoint[])[],
	rings: readonly (readonly TopologyPoint[])[],
	errorPrefix: string
): TopologyPoint[][] {
	const active = triangles
		.filter((triangle) => !degenerateCapTriangle(triangle))
		.map((triangle) => [...triangle])
	if (active.length === 0) return []
	const used = new Set<string>()
	for (const triangle of active) for (const point of triangle) used.add(pointKey(point))

	// Restore exact consecutive omitted runs by ring order first; this is
	// robust near axis and at large coordinate magnitudes where a geometric
	// collinearity test loses relative precision.
	const runs = new Map<string, { end: string; points: TopologyPoint[] }>()
	for (const points of rings) {
		const first = points.findIndex((p) => used.has(pointKey(p)))
		if (first < 0) throw new Error(`${errorPrefix}: triangulation omitted a profile ring`)
		let start = pointKey(points[first])
		let omitted: TopologyPoint[] = []
		for (let i = 1; i <= points.length; i++) {
			const p = points[(first + i) % points.length]
			const end = pointKey(p)
			if (!used.has(end)) {
				omitted.push(p)
				continue
			}
			if (omitted.length) {
				runs.set(start, { end, points: omitted })
				omitted = []
			}
			start = end
		}
	}

	const ordered: TopologyPoint[][] = []
	const pendingRuns = [...active]
	while (pendingRuns.length > 0) {
		const triangle = pendingRuns.pop() as TopologyPoint[]
		let split = false
		if (runs.size > 0)
			for (let edgeIndex = 0; edgeIndex < 3; edgeIndex++) {
				const a = triangle[edgeIndex]
				const b = triangle[(edgeIndex + 1) % 3]
				const opposite = triangle[(edgeIndex + 2) % 3]
				const aKey = pointKey(a)
				const run = runs.get(aKey)
				if (!run || run.end !== pointKey(b)) continue
				// Consume each run once even when two sides need refinement; the
				// geometric pass below handles any remaining side/spanned vertices.
				runs.delete(aKey)
				let prev = a
				for (const point of run.points) {
					pendingRuns.push([prev, point, opposite])
					prev = point
				}
				pendingRuns.push([prev, b, opposite])
				split = true
				break
			}
		if (!split) ordered.push(triangle)
	}

	// Any remaining omitted run or retained ring vertex can lie inside a
	// non-consecutive cap edge (for example an edge spanning a concave corner
	// and an omitted midpoint). Split every cap edge at every boundary vertex
	// strictly inside it until no T-junction remains.
	const uniqueBoundary: TopologyPoint[] = []
	const seen = new Set<string>()
	for (const points of rings)
		for (const point of points) {
			const key = pointKey(point)
			if (seen.has(key)) continue
			seen.add(key)
			uniqueBoundary.push(point)
		}
	const result: TopologyPoint[][] = []
	const pending: TopologyPoint[][] = [...ordered]
	const maxSplits = uniqueBoundary.length * Math.max(1, active.length) * 4 + 16
	let splits = 0
	while (pending.length > 0) {
		const triangle = pending.pop() as TopologyPoint[]
		let split = false
		for (let edgeIndex = 0; edgeIndex < 3; edgeIndex++) {
			const a = triangle[edgeIndex]
			const b = triangle[(edgeIndex + 1) % 3]
			const opposite = triangle[(edgeIndex + 2) % 3]
			const aKey = pointKey(a)
			const bKey = pointKey(b)
			const oppositeKey = pointKey(opposite)
			for (const point of uniqueBoundary) {
				const key = pointKey(point)
				if (key === aKey || key === bKey || key === oppositeKey) continue
				if (!onSegmentInterior(point, a, b)) continue
				splits++
				if (splits > maxSplits)
					throw new Error(`${errorPrefix}: profile triangulation does not match the boundary rings`)
				pending.push([a, point, opposite], [point, b, opposite])
				split = true
				break
			}
			if (split) break
		}
		if (!split) result.push(triangle)
	}
	return result
}

/**
 * Triangulate one normalized profile shape as cap triangles with the requested
 * winding, restoring every boundary ring vertex so cap and wall edges stay
 * matched.
 */
export async function triangulateProfileShape(
	shapeRings: ProfileShapeRings,
	shapeLabel: string,
	errorPrefix: string,
	winding: 'ccw' | 'cw' = 'ccw'
): Promise<TopologyPoint[][]> {
	const toPolygon = (points: readonly TopologyPoint[]) =>
		new Polygon(...points.map((point) => new Vector2(point.x, point.y)))
	const shape = new Shape(
		toPolygon(shapeRings.outer),
		shapeRings.holes.map((hole) => toPolygon(hole))
	)
	const triangles = await Promise.resolve(shape.triangulate(winding))
	if (triangles.length === 0)
		throw new Error(`${errorPrefix}: ${shapeLabel} triangulation produced no triangles`)
	const boundaryRings =
		winding === 'ccw'
			? [shapeRings.outer, ...shapeRings.holes]
			: [shapeRings.outer, ...shapeRings.holes].map((ring) => [...ring].reverse())
	return splitBoundaryTriangles(triangles, boundaryRings, errorPrefix)
}

/**
 * Connect two equally sized boundary rings (lower/base then upper/cap) with
 * outward-facing quad triangles. Both rings use profile ring order.
 */
export function pushRingWallFaces(
	faces: FaceTriple[],
	lowerRing: readonly number[],
	upperRing: readonly number[]
): void {
	const count = lowerRing.length
	if (count === 0) return
	let lowerPrev = lowerRing[count - 1]
	let upperPrev = upperRing[count - 1]
	for (let j = 0; j < count; j++) {
		const lowerCurrent = lowerRing[j]
		const upperCurrent = upperRing[j]
		faces.push([upperPrev, lowerCurrent, upperCurrent])
		faces.push([lowerPrev, lowerCurrent, upperPrev])
		lowerPrev = lowerCurrent
		upperPrev = upperCurrent
	}
}
