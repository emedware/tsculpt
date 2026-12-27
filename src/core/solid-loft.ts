import { analyzeGeometry } from './geometry-utils'
import { epsilon } from './math'
import { VectorMap } from './optimizations'
import { Vector3 } from './types/bunches'
import type { AContour, AShape } from './types/contour'
import { MeshBase } from './types/mesh'

/** A closed 2D profile placed in 3D: `(u, v) ↦ origin + u·xAxis + v·yAxis`. */
export interface LoftSection {
	contour: AContour
	origin: Vector3 | readonly [number, number, number]
	xAxis: Vector3 | readonly [number, number, number]
	yAxis: Vector3 | readonly [number, number, number]
}

export interface LoftSolidOptions {
	/** Cap the first and last sections. Default `true`; `false` leaves an open strip. */
	caps?: boolean
}

type V3 = readonly [number, number, number]

function components(value: unknown, label: string): [number, number, number] {
	const raw = Array.isArray(value)
		? [value[0], value[1], value[2]]
		: [
				(value as { x?: number })?.x,
				(value as { y?: number })?.y,
				(value as { z?: number })?.z,
			]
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

interface Prepared {
	section: LoftSection
	shape: AShape
	polygon: readonly { x: number; y: number }[]
	origin: [number, number, number]
	xAxis: [number, number, number]
	yAxis: [number, number, number]
	placed: Vector3[]
	winding: number
}

/**
 * Build a closed, outward-oriented solid through an ordered list of placed
 * 2D profiles. Vertex `i` of section `k` joins vertex `i` of section `k+1`
 * (positional correspondence), the first section is capped with `cw`
 * triangulation and the last with `ccw` triangulation (the `extrude()`
 * convention), unless `caps: false` leaves the ends open. Consistently
 * clockwise-traversed sections are accepted: side faces are flipped so
 * the result is still outward-oriented.
 *
 * Every section must hold a single outer polygon with no holes, all
 * sections must share the same vertex count and consistent winding, and
 * each frame must be finite with distinct non-parallel axes. Sections that
 * cross/twist through each other are not detected (documented limitation).
 */
export async function loftSolidBase(
	sections: readonly LoftSection[],
	options: LoftSolidOptions = {}
): Promise<MeshBase> {
	if (!Array.isArray(sections) || sections.length < 2)
		throw new Error('loftSolid: lofting needs at least two sections')

	const caps = options?.caps !== false
	const prepared: Prepared[] = []

	for (let i = 0; i < sections.length; i++) {
		const section = sections[i]
		const label = `loftSolid section ${i}`
		if (!section || typeof section !== 'object')
			throw new Error(`${label}: loft section must be an object with contour, origin, xAxis and yAxis`)
		const contour = section.contour as AContour | undefined
		if (!contour || typeof contour !== 'object' || typeof (contour as { length?: unknown }).length !== 'number')
			throw new Error(`${label}: contour is required and must be a Contour`)
		if (contour.length !== 1)
			throw new Error(
				`${label}: loft sections take a single outer polygon (got ${contour.length} shapes); a single outer polygon with no holes is required`
			)
		const shape = contour[0]
		if (!shape || shape.holes?.length)
			throw new Error(`${label}: loft sections take a single outer polygon with no holes (section has holes)`)
		const polygon = [...shape.polygon.array]
		if (polygon.length < 3)
			throw new Error(`${label}: loft sections take a single outer polygon with at least 3 vertices (got ${polygon.length})`)
		for (const v of polygon)
			if (!Number.isFinite(v.x) || !Number.isFinite(v.y))
				throw new Error(`${label}: contour vertices must have finite components`)

		const origin = components(section.origin, `${label}: invalid frame origin`)
		const xAxis = components(section.xAxis, `${label}: invalid frame xAxis`)
		const yAxis = components(section.yAxis, `${label}: invalid frame yAxis`)
		const xLen = len(xAxis)
		const yLen = len(yAxis)
		if (xLen === 0) throw new Error(`${label}: invalid frame xAxis: axis must be non-zero`)
		if (yLen === 0) throw new Error(`${label}: invalid frame yAxis: axis must be non-zero`)
		const cr = cross(xAxis, yAxis)
		const crLen = len(cr)
		if (!(crLen > 1e-12 * xLen * yLen))
			throw new Error(`${label}: invalid frame: xAxis and yAxis must be non-parallel (axes must point in distinct, non-parallel directions)`)

		const placed = polygon.map(
			(v) =>
				new Vector3(
					origin[0] + v.x * xAxis[0] + v.y * yAxis[0],
					origin[1] + v.x * xAxis[1] + v.y * yAxis[1],
					origin[2] + v.x * xAxis[2] + v.y * yAxis[2]
				)
		)
		if (!placed.every((p) => p.every(Number.isFinite)))
			throw new Error(`${label}: placed contour vertices must be finite`)

		// Winding of the placed ring relative to its own frame normal
		// (Newell normal · (xAxis × yAxis)); sign is the traversal direction.
		let nx = 0,
			ny = 0,
			nz = 0
		for (let k = 0; k < placed.length; k++) {
			const a = placed[k]
			const b = placed[(k + 1) % placed.length]
			nx += (a[1] - b[1]) * (a[2] + b[2])
			ny += (a[2] - b[2]) * (a[0] + b[0])
			nz += (a[0] - b[0]) * (a[1] + b[1])
		}
		const winding = dot([nx, ny, nz], cr)
		if (winding === 0 || !Number.isFinite(winding))
			throw new Error(`${label}: contour has zero signed area (degenerate polygon); a polygon with non-zero area is required`)

		prepared.push({ section, shape, polygon, origin, xAxis, yAxis, placed, winding })
	}

	const count = prepared[0].polygon.length
	for (let i = 1; i < prepared.length; i++) {
		if (prepared[i].polygon.length !== count)
			throw new Error(
				`loftSolid: vertex-count mismatch: section ${i} has ${prepared[i].polygon.length} vertices but section 0 has ${count}; all loft sections must have the same vertex count`
			)
		if (Math.sign(prepared[i].winding) !== Math.sign(prepared[0].winding))
			throw new Error(
				`loftSolid: winding inconsistency between section 0 and section ${i}: sections traverse their polygons in opposite directions; all sections must have consistent winding`
			)
	}

	for (let i = 1; i < prepared.length; i++) {
		const a = prepared[i - 1].placed
		const b = prepared[i].placed
		const coincident = a.every((p, k) => len(sub([p[0], p[1], p[2]], [b[k][0], b[k][1], b[k][2]])) <= epsilon)
		if (coincident)
			throw new Error(
				`loftSolid: coincident consecutive sections ${i - 1} and ${i}: every placed vertex coincides within the mesh epsilon; consecutive loft sections must differ`
			)
	}

	// Consistent CW traversal: flip side faces so they remain outward.
	// Cap triangulation requests an explicit winding, so caps are unaffected.
	const flipSides = Math.sign(prepared[0].winding) < 0

	const vectorMap = new VectorMap<Vector3>()
	const rings = prepared.map((p) => p.placed.map((v) => vectorMap.index(v)))
	const faces: [number, number, number][] = []

	for (let s = 0; s + 1 < rings.length; s++) {
		const prev = rings[s]
		const next = rings[s + 1]
		for (let j = 0; j < count; j++) {
			const vPL = prev[(j + count - 1) % count]
			const vNL = next[(j + count - 1) % count]
			const vPR = prev[j]
			const vNR = next[j]
			if (flipSides) faces.push([vNL, vNR, vPR], [vPL, vNL, vPR])
			else faces.push([vNL, vPR, vNR], [vPL, vPR, vNL])
		}
	}

	// Sections must progress along their frame orientation: the ring
	// centroid displacement for each consecutive pair must have a positive
	// component along the pair's average frame normal (xAxis × yAxis).
	// This catches an inside-out strip even with `caps: false`, where
	// signed volume is not meaningful (an open mesh's volume is
	// origin-dependent), without rejecting valid twisted lofts — a
	// per-face normal check against a single frame would falsely fail
	// when consecutive frames are rotated (e.g. 90° twist). Capped
	// inside-out results are additionally caught by the printable check.
	{
		const centroid = (pts: Vector3[]): V3 => {
			const c: [number, number, number] = [0, 0, 0]
			for (const p of pts) {
				c[0] += p[0]
				c[1] += p[1]
				c[2] += p[2]
			}
			return [c[0] / pts.length, c[1] / pts.length, c[2] / pts.length]
		}
		for (let s = 0; s + 1 < prepared.length; s++) {
			const displacement = sub(
				centroid(prepared[s + 1].placed),
				centroid(prepared[s].placed)
			)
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

	if (caps) {
		const indexFor = (p: Prepared, v: { x: number; y: number }): number => {
			const placed = new Vector3(
				p.origin[0] + v.x * p.xAxis[0] + v.y * p.yAxis[0],
				p.origin[1] + v.x * p.xAxis[1] + v.y * p.yAxis[1],
				p.origin[2] + v.x * p.xAxis[2] + v.y * p.yAxis[2]
			)
			return vectorMap.index(placed)
		}
		const first = prepared[0]
		const firstSurface = await (first.shape as { triangulate(w: 'cw'): Promise<unknown> }).triangulate('cw')
		for (const tri of firstSurface as { x: number; y: number }[][]) {
			const indices = tri.map((v) => indexFor(first, v))
			if (indices.length === 3) faces.push(indices as [number, number, number])
		}
		const last = prepared[prepared.length - 1]
		const lastSurface = await (last.shape as { triangulate(w: 'ccw'): Promise<unknown> }).triangulate('ccw')
		for (const tri of lastSurface as { x: number; y: number }[][]) {
			const indices = tri.map((v) => indexFor(last, v))
			if (indices.length === 3) faces.push(indices as [number, number, number])
		}
	}

	const mesh = new MeshBase(faces, vectorMap.vectors)
	const stats = analyzeGeometry(mesh)
	if (caps) {
		// `printable` subsumes watertight/manifold/consistent-orientation,
		// positive volume above the 1e-12 cutoff, and zero
		// degenerate/invalid/non-finite faces.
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
		// Watertightness/volume do not apply to an intentionally open
		// strip, but its topology and orientation must still be sound
		// (inside-out strips are caught by the progression check above).
		throw new Error(
			`loftSolid: built mesh failed validation (caps:false requires a manifold, consistently oriented strip with no degenerate faces; manifold=${stats.isManifold}, consistentOrientation=${stats.isConsistentOrientation}, degenerateFaces=${stats.degenerateFaces}, invalidIndices=${stats.invalidIndices}, nonFiniteVertices=${stats.nonFiniteVertices}): ${stats.issues.join('; ') || stats.printability}`
		)
	}
	return mesh
}

export { loftSolidBase as loftSolid }
