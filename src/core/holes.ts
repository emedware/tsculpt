import earcut from 'earcut'
import { isComputation, isPromiseLike } from './computed/base'
import type { Computable } from './computed/types'
import { analyzeGeometry } from './geometry-utils'
import { generation } from './globals'
import { LocalFrameBase, type Vec3Input } from './local-coordinate-frames'
import { resolveSegmentCount } from './tessellation'
import di from './ts/di'
import { Vector3 } from './types/bunches'
import { AMesh, MeshBase } from './types/mesh'

const { subtract3 } = di()

/**
 * Dimensioned hole features (see `openspec/changes/add-hole-features`).
 *
 * A hole is cut from an entry frame along its inward local Z axis.  The
 * entry frame may be a `LocalFrame`/frame options object, or be spelled
 * inline with `origin`/`z` (and optional `xHint`/`xAxis`) on the spec.
 * Depths are measured axially from the entry point along frame Z.
 *
 * - `diameter`: bore diameter where the (possibly recessed) main bore starts.
 * - `endDiameter`: bore diameter at the blind stop (or at the through exit).
 * - `depth`: blind depth; omit (or `through: true`) to cut to the last exit.
 * - `counterbore: { diameter, depth }`: flat-bottomed recess from the entry.
 * - `countersink: { diameter, angle }`: conical recess; `angle` is the
 *   included angle, in degrees when > π (so `{ angle: 90 }` means 90°) and
 *   radians otherwise; `angleDegrees` always means degrees.
 * - `segments`: sampled ring resolution (defaults follow `generation.grain`).
 */
export interface HoleCounterboreSpec {
	diameter: Computable<number>
	depth: Computable<number>
}
export interface HoleCountersinkSpec {
	diameter: Computable<number>
	angle?: Computable<number>
	angleDegrees?: Computable<number>
	includedAngle?: Computable<number>
}
export interface HoleSpec {
	frame?:
		| Computable<LocalFrameBase>
		| {
				origin?: Computable<Vec3Input>
				z?: Computable<Vec3Input>
				xHint?: Computable<Vec3Input>
		  }
	/** Entry point (default origin). Ignored when `frame` is given. */
	origin?: Computable<Vec3Input>
	/** Inward cutting direction (frame Z, default `(0,0,1)`). */
	z?: Computable<Vec3Input>
	direction?: Computable<Vec3Input>
	xHint?: Computable<Vec3Input>
	xAxis?: Computable<Vec3Input>
	diameter: Computable<number>
	endDiameter?: Computable<number>
	depth?: Computable<number>
	through?: boolean
	counterbore?: HoleCounterboreSpec
	countersink?: HoleCountersinkSpec
	counterboreDiameter?: Computable<number>
	counterboreDepth?: Computable<number>
	countersinkDiameter?: Computable<number>
	segments?: Computable<number>
}

type V3 = [number, number, number]
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const scale = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s]
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: V3, b: V3): V3 => [
	a[1] * b[2] - a[2] * b[1],
	a[2] * b[0] - a[0] * b[2],
	a[0] * b[1] - a[1] * b[0],
]
const len = (a: V3): number => Math.hypot(a[0], a[1], a[2])
const norm = (a: V3): V3 => {
	const l = len(a)
	return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]
}
const toV3 = (v: readonly number[]): V3 => [v[0], v[1], v[2]]

class HoleError extends Error {}
class DirectIneligible extends Error {}

function componentsOf(value: unknown, label: string): V3 {
	const raw = Array.isArray(value)
		? [value[0], value[1], value[2]]
		: [(value as { x?: number })?.x, (value as { y?: number })?.y, (value as { z?: number })?.z]
	if (
		!Array.isArray(value) ||
		(value as unknown[]).length !== 3 ||
		!raw.every((c) => typeof c === 'number' && Number.isFinite(c))
	)
		if (
			value &&
			typeof value === 'object' &&
			raw.every((c) => typeof c === 'number' && Number.isFinite(c))
		) {
			// Vector3 is array-like with numeric indices; also accept {x,y,z}.
			// fall through
		} else throw new HoleError(`${label} must have finite components`)
	return raw as V3
}

interface NormHole {
	index: number
	origin: V3
	x: V3
	y: V3
	z: V3
	diameter: number
	entryR: number
	endDiameter: number
	endR: number
	through: boolean
	depth: number // blind depth, or axial exit distance when through
	recess: 'none' | 'counterbore' | 'countersink'
	recessDiameter: number
	recessDepth: number // axial s where main bore starts (countersink cone length)
	segments: number
	maxR: number
	// filled after ray casting:
	firstExit: number
	lastExit: number
	intervals: [number, number][]
	entryCurved: boolean
}

function positive(value: unknown, label: string, index: number): number {
	if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0)
		throw new HoleError(`hole[${index}]: ${label} must be a finite positive number (got ${value})`)
	return value
}

function normalizeFrame(spec: HoleSpec, index: number): { origin: V3; x: V3; y: V3; z: V3 } {
	const anySpec = spec as unknown as Record<string, unknown>
	let originRaw: unknown
	let zRaw: unknown
	let xRaw: unknown
	const frame = spec.frame as Record<string, unknown> | undefined
	if (frame && typeof frame === 'object') {
		if (
			(frame as unknown as LocalFrameBase).origin !== undefined &&
			(frame as unknown as LocalFrameBase).xAxis !== undefined
		) {
			const f = frame as unknown as LocalFrameBase
			originRaw = f.origin
			zRaw = f.zAxis
			xRaw = f.xAxis
			// A mirrored frame (negative handedness) swaps X/Y orientation but
			// the axes as given still form a usable orthonormal basis for the
			// sampled rings; winding is handled by the solid validation.
			const o = componentsOf(originRaw, `hole[${index}]: frame origin`)
			const z = norm(componentsOf(zRaw, `hole[${index}]: frame z`))
			let x = componentsOf(xRaw, `hole[${index}]: frame xAxis`)
			x = norm(sub(x, scale(z, dot(x, z))))
			if (!(len(x) > 0))
				throw new HoleError(`hole[${index}]: frame xAxis must be perpendicular to z`)
			const y = cross(z, x)
			// Preserve mirrored handedness: if det(x,y,z) < 0, flip y so rings
			// are wound consistently with the frame.
			const det = dot(x, cross(y, z))
			return { origin: o, x, y: det < 0 ? scale(y, -1) : y, z }
		}
		originRaw = frame.origin
		zRaw = frame.z
		xRaw = frame.xHint
	}
	originRaw ??= spec.origin ?? [0, 0, 0]
	zRaw ??= spec.z ?? spec.direction ?? anySpec.normal ?? [0, 0, 1]
	xRaw ??= spec.xHint ?? spec.xAxis
	const origin = componentsOf(originRaw, `hole[${index}]: origin`)
	const zr = componentsOf(zRaw, `hole[${index}]: z`)
	if (len(zr) === 0) throw new HoleError(`hole[${index}]: z must be a non-zero vector`)
	const z = norm(zr)
	let x: V3
	if (xRaw !== undefined) {
		const xr = componentsOf(xRaw, `hole[${index}]: xAxis/xHint`)
		if (len(xr) === 0) throw new HoleError(`hole[${index}]: xAxis/xHint must be a non-zero vector`)
		const proj = sub(xr, scale(z, dot(norm(xr), z)))
		if (!(len(proj) > 1e-12))
			throw new HoleError(`hole[${index}]: xAxis/xHint must not be parallel to z`)
		x = norm(proj)
	} else {
		const f = new LocalFrameBase({ origin, z })
		return { origin: toV3(f.origin), x: toV3(f.xAxis), y: toV3(f.yAxis), z: toV3(f.zAxis) }
	}
	return { origin, x, y: cross(z, x), z }
}

function normalizeSpec(
	spec: HoleSpec,
	index: number
): Omit<NormHole, 'depth' | 'firstExit' | 'lastExit' | 'intervals' | 'entryCurved'> & {
	depth?: number
} {
	if (!spec || typeof spec !== 'object' || Array.isArray(spec))
		throw new HoleError(`hole[${index}]: spec must be an object { frame/origin, z, diameter, ... }`)
	const frame = normalizeFrame(spec, index)
	const diameter = positive(spec.diameter, 'diameter', index)
	const entryR = diameter / 2
	const endDiameter =
		spec.endDiameter === undefined ? diameter : positive(spec.endDiameter, 'endDiameter', index)
	const endR = endDiameter / 2

	const cb = spec.counterbore
	const cs = spec.countersink
	const hasCb = cb !== undefined || spec.counterboreDiameter !== undefined
	const hasCs = cs !== undefined || spec.countersinkDiameter !== undefined
	if (hasCb && hasCs)
		throw new HoleError(
			`hole[${index}]: counterbore and countersink are incompatible recesses (specify at most one)`
		)
	let recess: NormHole['recess'] = 'none'
	let recessDiameter = 0
	let recessDepth = 0
	if (hasCb) {
		const d = positive(cb?.diameter ?? spec.counterboreDiameter, 'counterbore diameter', index)
		const dep = positive(cb?.depth ?? spec.counterboreDepth, 'counterbore depth', index)
		if (!(d > diameter))
			throw new HoleError(
				`hole[${index}]: counterbore diameter (${d}) must be greater than the bore diameter (${diameter}) (impossible shoulder)`
			)
		recess = 'counterbore'
		recessDiameter = d
		recessDepth = dep
	} else if (hasCs) {
		const d = positive(cs?.diameter ?? spec.countersinkDiameter, 'countersink diameter', index)
		if (!(d > diameter))
			throw new HoleError(
				`hole[${index}]: countersink diameter (${d}) must be greater than the bore diameter (${diameter}) (impossible shoulder)`
			)
		let angleRad: number
		if (cs?.angleDegrees !== undefined) {
			const a = positive(cs.angleDegrees, 'countersink angleDegrees', index)
			angleRad = (a * Math.PI) / 180
		} else {
			const rawAngle =
				cs?.angle ??
				cs?.includedAngle ??
				(spec as unknown as Record<string, unknown>).countersinkAngle ??
				(spec as unknown as Record<string, unknown>).angle
			if (typeof rawAngle !== 'number' || !Number.isFinite(rawAngle) || rawAngle <= 0)
				throw new HoleError(
					`hole[${index}]: countersink angle must be a finite positive number (got ${rawAngle})`
				)
			angleRad = rawAngle > Math.PI ? (rawAngle * Math.PI) / 180 : rawAngle
		}
		if (!(angleRad > 0 && angleRad < Math.PI))
			throw new HoleError(
				`hole[${index}]: countersink included angle must be between 0 and 180 degrees (got ${angleRad} rad)`
			)
		recess = 'countersink'
		recessDiameter = d
		recessDepth = (d - diameter) / 2 / Math.tan(angleRad / 2)
		if (!(recessDepth > 0) || !Number.isFinite(recessDepth))
			throw new HoleError(`hole[${index}]: countersink angle produces a non-positive depth`)
	}

	const through = spec.through === true || spec.depth === undefined
	if (spec.through === true && spec.depth !== undefined)
		throw new HoleError(
			`hole[${index}]: depth and through:true are incompatible (specify at most one)`
		)
	let depth: number | undefined
	if (!through) {
		depth = positive(spec.depth, 'depth', index)
		if (recess !== 'none' && !(recessDepth < depth))
			throw new HoleError(
				`hole[${index}]: ${recess} depth (${recessDepth}) must be less than the blind depth (${depth}) (impossible shoulder)`
			)
	}

	let segments: number
	if (spec.segments !== undefined) {
		const segValue = spec.segments as number
		if (!Number.isInteger(segValue) || segValue < 3)
			throw new HoleError(`hole[${index}]: segments must be an integer >= 3 (got ${segValue})`)
		segments = segValue
	} else {
		const rMax = Math.max(entryR, endR, recessDiameter / 2)
		const circ = 2 * Math.PI * rMax
		segments = resolveSegmentCount({
			explicit: undefined,
			grainEstimate: Math.max(8, Math.ceil(circ / generation.grain)),
			structuralMinimum: 8,
			sweepAngle: 2 * Math.PI,
			curvatureRadius: rMax,
			referenceLength: circ,
			minChordRadius: entryR,
		})
	}

	return {
		index,
		origin: frame.origin,
		x: frame.x,
		y: frame.y,
		z: frame.z,
		diameter,
		entryR,
		endDiameter,
		endR,
		through,
		depth,
		recess,
		recessDiameter,
		recessDepth,
		segments,
		maxR: Math.max(entryR, endR, recessDiameter / 2),
	}
}

/** Radius of the main bore at axial s (main bore spans recessDepth..depth). */
function mainRadiusAt(h: NormHole, s: number): number {
	const s0 = h.recessDepth
	const s1 = h.depth
	if (s1 <= s0) return h.endR
	if (s <= s0) return h.entryR
	if (s >= s1) return h.endR
	return h.entryR + (h.endR - h.entryR) * ((s - s0) / (s1 - s0))
}

/** First surface segment (entry rim lies on it): r(s) = a + b*s. */
function firstSegment(h: NormHole): { a: number; b: number; s1: number } {
	if (h.recess === 'counterbore') return { a: h.recessDiameter / 2, b: 0, s1: h.recessDepth }
	if (h.recess === 'countersink')
		return {
			a: h.recessDiameter / 2,
			b: (h.entryR - h.recessDiameter / 2) / h.recessDepth,
			s1: h.recessDepth,
		}
	const slope = h.depth > 0 ? (h.endR - h.entryR) / h.depth : 0
	return { a: h.entryR, b: slope, s1: h.depth }
}
/** Last (main bore) segment: r(s) = a + b*s over recessDepth..depth. */
function mainSegment(h: NormHole): { a: number; b: number } {
	const s0 = h.recessDepth
	const s1 = h.depth
	const b = s1 > s0 ? (h.endR - h.entryR) / (s1 - s0) : 0
	return { a: h.entryR - b * s0, b }
}

/** Radius of the cutter wall at axial s (entry mouth / recess / main bore). */
function cutterWallRadiusAt(h: NormHole, s: number): number {
	if (s <= 0) return firstSegment(h).a
	if (h.recess === 'counterbore') {
		if (s <= h.recessDepth) return h.recessDiameter / 2
		return mainRadiusAt(h, s)
	}
	if (h.recess === 'countersink') {
		if (s <= h.recessDepth) {
			const fs = firstSegment(h)
			return fs.a + fs.b * s
		}
		return mainRadiusAt(h, s)
	}
	return mainRadiusAt(h, s)
}

function ringPoint(h: NormHole, s: number, r: number, phi: number): V3 {
	const dir: V3 = [
		h.x[0] * Math.cos(phi) + h.y[0] * Math.sin(phi),
		h.x[1] * Math.cos(phi) + h.y[1] * Math.sin(phi),
		h.x[2] * Math.cos(phi) + h.y[2] * Math.sin(phi),
	]
	return [
		h.origin[0] + dir[0] * r + h.z[0] * s,
		h.origin[1] + dir[1] * r + h.z[1] * s,
		h.origin[2] + dir[2] * r + h.z[2] * s,
	]
}
function ringDir(h: NormHole, phi: number): V3 {
	return [
		h.x[0] * Math.cos(phi) + h.y[0] * Math.sin(phi),
		h.x[1] * Math.cos(phi) + h.y[1] * Math.sin(phi),
		h.x[2] * Math.cos(phi) + h.y[2] * Math.sin(phi),
	]
}

// --- ray casting -----------------------------------------------------------

interface Tri {
	pts: [V3, V3, V3]
	idx: [number, number, number]
}

function rayTriangleT(o: V3, d: V3, tri: [V3, V3, V3]): number | null {
	const [a, b, c] = tri
	const e1 = sub(b, a)
	const e2 = sub(c, a)
	const p = cross(d, e2)
	const det = dot(e1, p)
	if (!(Math.abs(det) > 1e-300) || !Number.isFinite(det)) return null
	const inv = 1 / det
	const tv = sub(o, a)
	const u = dot(tv, p) * inv
	if (u < -1e-9 || u > 1 + 1e-9) return null
	const q = cross(tv, e1)
	const v = dot(d, q) * inv
	if (v < -1e-9 || u + v > 1 + 1e-9) return null
	const t = dot(e2, q) * inv
	return Number.isFinite(t) ? t : null
}

function rayIntervals(_mesh: AMesh, o: V3, d: V3, tris: Tri[], tol: number): [number, number][] {
	const ts: number[] = []
	for (const tri of tris) {
		const t = rayTriangleT(o, d, tri.pts)
		if (t !== null && t > tol) ts.push(t)
	}
	ts.sort((a, b) => a - b)
	const uniq: number[] = []
	for (const t of ts) {
		if (uniq.length === 0 || Math.abs(t - uniq[uniq.length - 1]) > tol * 4) uniq.push(t)
	}
	// The caller shifts the origin a hair inward, so it may already be
	// inside the solid: then the first interval starts at the entry (0 in
	// shifted coordinates) and crossings toggle in/out from there.
	const intervals: [number, number][] = []
	let inside = pointInSolid(o, tris, tol)
	let start = 0
	for (const t of uniq) {
		if (!inside) {
			start = t
			inside = true
		} else {
			intervals.push([start, t])
			inside = false
		}
	}
	return intervals
}

function pointInSolid(p: V3, tris: Tri[], tol: number): boolean {
	const hits: number[] = []
	for (const tri of tris) {
		const t = rayTriangleT(p, [1, 0, 0], tri.pts)
		if (t !== null && t > tol) hits.push(t)
	}
	hits.sort((a, b) => a - b)
	const uniq: number[] = []
	for (const t of hits)
		if (!uniq.length || Math.abs(t - uniq[uniq.length - 1]) > tol * 4) uniq.push(t)
	return uniq.length % 2 === 1
}

/** Faces whose plane contains `p` and whose triangle contains `p`. */
function facesContainingPoint(faces: Tri[], p: V3, tol: number): { tri: Tri; normal: V3 }[] {
	const out: { tri: Tri; normal: V3 }[] = []
	for (const tri of faces) {
		const [a, b, c] = tri.pts
		const n = cross(sub(b, a), sub(c, a))
		const l = len(n)
		if (!(l > 0)) continue
		const unit = scale(n, 1 / l)
		if (Math.abs(dot(unit, sub(p, a))) > tol * 4 + 1e-9) continue
		// Barycentric containment (edges inclusive).
		const v0 = sub(b, a)
		const v1 = sub(c, a)
		const v2 = sub(p, a)
		const d00 = dot(v0, v0)
		const d01 = dot(v0, v1)
		const d11 = dot(v1, v1)
		const d20 = dot(v2, v0)
		const d21 = dot(v2, v1)
		const den = d00 * d11 - d01 * d01
		if (!(Math.abs(den) > 0)) continue
		const v = (d11 * d20 - d01 * d21) / den
		const w = (d00 * d21 - d01 * d20) / den
		if (v >= -1e-9 && w >= -1e-9 && v + w <= 1 + 1e-9) out.push({ tri, normal: unit })
	}
	return out
}

// --- planar components -----------------------------------------------------

interface PlaneComponent {
	faceIdx: number[]
	normal: V3
	point: V3
	loops: number[][] // vertex-index loops (directed boundary)
}

function planeComponent(tris: Tri[], seedFaces: Set<number>, tol: number): PlaneComponent | null {
	if (seedFaces.size === 0) return null
	const normals = tris.map((t) => norm(cross(sub(t.pts[1], t.pts[0]), sub(t.pts[2], t.pts[0]))))
	const offsets = tris.map((t, i) => dot(normals[i], t.pts[0]))
	const seed = [...seedFaces][0]
	const n0 = normals[seed]
	const o0 = offsets[seed]
	const coplanar = new Set<number>()
	tris.forEach((_, i) => {
		if (Math.abs(dot(normals[i], n0)) > 1 - 1e-9 && Math.abs(offsets[i] - o0) <= tol * 4 + 1e-9)
			coplanar.add(i)
	})
	// Connected component by shared edges.
	const edgeFaces = new Map<string, number[]>()
	for (const i of coplanar) {
		const idx = tris[i].idx
		for (let e = 0; e < 3; e++) {
			const a = idx[e]
			const b = idx[(e + 1) % 3]
			const key = a < b ? `${a}|${b}` : `${b}|${a}`
			const arr = edgeFaces.get(key) ?? []
			arr.push(i)
			edgeFaces.set(key, arr)
		}
	}
	const component = new Set<number>(seedFaces)
	const queue = [...seedFaces]
	while (queue.length) {
		const cur = queue.pop() as number
		const idx = tris[cur].idx
		for (let e = 0; e < 3; e++) {
			const a = idx[e]
			const b = idx[(e + 1) % 3]
			const key = a < b ? `${a}|${b}` : `${b}|${a}`
			for (const nb of edgeFaces.get(key) ?? []) {
				if (!component.has(nb)) {
					component.add(nb)
					queue.push(nb)
				}
			}
		}
	}
	// Boundary directed edges: present once (as directed) in the component.
	const directed = new Map<string, number>()
	for (const i of component) {
		const idx = tris[i].idx
		for (let e = 0; e < 3; e++) {
			const key = `${idx[e]}>${idx[(e + 1) % 3]}`
			directed.set(key, (directed.get(key) ?? 0) + 1)
		}
	}
	const next = new Map<number, number[]>()
	for (const i of component) {
		const idx = tris[i].idx
		for (let e = 0; e < 3; e++) {
			const a = idx[e]
			const b = idx[(e + 1) % 3]
			const rev = directed.get(`${b}>${a}`) ?? 0
			const fwd = directed.get(`${a}>${b}`) ?? 0
			if (fwd === 1 && rev === 0) {
				const arr = next.get(a) ?? []
				arr.push(b)
				next.set(a, arr)
			}
		}
	}
	const loops: number[][] = []
	const used = new Set<number>()
	for (const start of next.keys()) {
		if (used.has(start)) continue
		const loop: number[] = []
		let cur: number | undefined = start
		let guard = 0
		while (cur !== undefined && !used.has(cur) && guard++ <= component.size + 5) {
			used.add(cur)
			loop.push(cur)
			const outs: number[] = next.get(cur) ?? []
			if (outs.length !== 1) {
				cur = undefined
				break
			}
			cur = outs[0] === start ? undefined : outs[0]
			if (cur === start) break
		}
		if (loop.length >= 3) loops.push(loop)
	}
	if (loops.length === 0) return null
	return {
		faceIdx: [...component],
		normal: n0,
		point: tris[seed].pts[0],
		loops,
	}
}

// Surface-patch classification for entry rims.  A coplanar component is a
// true planar face only when it is not a facet of a larger curved patch.
// Adjacent faces up to 60 degrees apart belong to the same multi-facet
// surface patch (coarse cylinders down to 8 sides turn 45 degrees per facet;
// orthogonal cap/wall faces at 90 degrees do not join).  If the flooded patch
// turns by more than 30 degrees from the entry normal anywhere, the entry is
// a facet of a curved surface (cylinder, cone, sphere, ...) rather than a
// planar face edge.
const SMOOTH_PATCH_EDGE_COS = Math.cos(Math.PI / 3)
const SMOOTH_PATCH_TURN_COS = Math.cos(Math.PI / 6)
interface FaceTopology {
	normals: V3[]
	edgeFaces: Map<string, number[]>
}
function faceTopology(tris: Tri[]): FaceTopology {
	const normals = tris.map((t) => norm(cross(sub(t.pts[1], t.pts[0]), sub(t.pts[2], t.pts[0]))))
	const edgeFaces = new Map<string, number[]>()
	tris.forEach((t, fi) => {
		const idx = t.idx
		for (let e = 0; e < 3; e++) {
			const a = idx[e]
			const b = idx[(e + 1) % 3]
			const key = a < b ? `${a}|${b}` : `${b}|${a}`
			const arr = edgeFaces.get(key) ?? []
			arr.push(fi)
			edgeFaces.set(key, arr)
		}
	})
	return { normals, edgeFaces }
}

/** Whether the entry face lies on a surface that curves across facet seams. */
function isCurvedSurfacePatch(
	tris: Tri[],
	topo: FaceTopology,
	seedFaces: Iterable<number>,
	entryNormal: V3
): boolean {
	const seen = new Set<number>()
	const stack: number[] = []
	for (const f of seedFaces) {
		seen.add(f)
		stack.push(f)
	}
	while (stack.length > 0) {
		const cur = stack.pop() as number
		const idx = tris[cur].idx
		for (let e = 0; e < 3; e++) {
			const a = idx[e]
			const b = idx[(e + 1) % 3]
			const key = a < b ? `${a}|${b}` : `${b}|${a}`
			for (const nb of topo.edgeFaces.get(key) ?? []) {
				if (seen.has(nb)) continue
				if (dot(topo.normals[cur], topo.normals[nb]) < SMOOTH_PATCH_EDGE_COS) continue
				if (dot(topo.normals[nb], entryNormal) < SMOOTH_PATCH_TURN_COS) return true
				seen.add(nb)
				stack.push(nb)
			}
		}
	}
	return false
}

/** Point-to-triangle distance (closest point clamp, Ericson). */
function pointTriDist(p: V3, a: V3, b: V3, c: V3): number {
	const ab = sub(b, a)
	const ac = sub(c, a)
	const ap = sub(p, a)
	const d1 = dot(ab, ap)
	const d2 = dot(ac, ap)
	if (d1 <= 0 && d2 <= 0) return len(ap)
	const bp = sub(p, b)
	const d3 = dot(ab, bp)
	const d4 = dot(ac, bp)
	if (d3 >= 0 && d4 <= d3) return len(bp)
	const vc = d1 * d4 - d3 * d2
	if (vc <= 0 && d1 >= 0 && d3 <= 0) {
		const v = d1 / (d1 - d3)
		return len(sub(p, add(a, scale(ab, v))))
	}
	const cp = sub(p, c)
	const d5 = dot(ab, cp)
	const d6 = dot(ac, cp)
	if (d6 >= 0 && d5 <= d6) return len(cp)
	const vb = d5 * d2 - d1 * d6
	if (vb <= 0 && d2 >= 0 && d6 <= 0) {
		const w = d2 / (d2 - d6)
		return len(sub(p, add(a, scale(ac, w))))
	}
	const va = d3 * d6 - d5 * d4
	if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
		const w = (d4 - d3) / (d4 - d3 + (d5 - d6))
		return len(sub(p, add(b, scale(sub(c, b), w))))
	}
	const den = 1 / (va + vb + vc)
	const v = vb * den
	const w = vc * den
	return len(sub(p, add(a, add(scale(ab, v), scale(ac, w)))))
}

/** True when p lies within a tight tolerance of the solid surface. */
function nearSurface(p: V3, tris: Tri[], surfaceTol: number): boolean {
	for (const tri of tris) {
		if (pointTriDist(p, tri.pts[0], tri.pts[1], tri.pts[2]) <= surfaceTol) return true
	}
	return false
}

function planeBasis(n: V3): [V3, V3] {
	const a: V3 = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]
	const u = norm(sub(a, scale(n, dot(a, n))))
	const v = cross(n, u)
	return [u, v]
}
type P2 = [number, number]
const signedArea2 = (pts: readonly P2[]): number => {
	let s = 0
	for (let i = 0; i < pts.length; i++) {
		const a = pts[i]
		const b = pts[(i + 1) % pts.length]
		s += a[0] * b[1] - b[0] * a[1]
	}
	return s / 2
}
function pointInPoly2(p: P2, poly: readonly P2[]): boolean {
	let inside = false
	for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
		const a = poly[i]
		const b = poly[j]
		if (
			a[1] > p[1] !== b[1] > p[1] &&
			p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]
		)
			inside = !inside
	}
	return inside
}
function distPointSeg2(p: P2, a: P2, b: P2): number {
	const dx = b[0] - a[0]
	const dy = b[1] - a[1]
	const l2 = dx * dx + dy * dy
	const t = l2 === 0 ? 0 : Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2))
	return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy))
}
function segsCross2(a: P2, b: P2, c: P2, d: P2): boolean {
	const cr = (o: P2, p: P2, q: P2) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0])
	const d1 = cr(c, d, a)
	const d2 = cr(c, d, b)
	const d3 = cr(a, b, c)
	const d4 = cr(a, b, d)
	return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))
}

// --- cutter (Boolean fallback) ----------------------------------------------

function buildCutterFromRings(h: NormHole, rings: [number, number][]): MeshBase {
	const vectors: V3[] = []
	const faces: [number, number, number][] = []
	const ringIdx: number[][] = []
	for (const [s, r] of rings) {
		const base = vectors.length
		const idxs: number[] = []
		for (let i = 0; i < h.segments; i++) {
			vectors.push(ringPoint(h, s, Math.max(r, 0), (2 * Math.PI * i) / h.segments))
			idxs.push(base + i)
		}
		ringIdx.push(idxs)
	}
	for (let k = 0; k + 1 < ringIdx.length; k++) {
		const A = ringIdx[k]
		const B = ringIdx[k + 1]
		for (let i = 0; i < h.segments; i++) {
			const j = (i + 1) % h.segments
			// Outward cutter wall (reverse of the hole wall).
			faces.push([A[i], B[j], B[i]] as [number, number, number])
			faces.push([A[i], A[j], B[j]] as [number, number, number])
		}
	}
	// Caps: top outward is -Z, bottom outward is +Z (in frame terms the fan
	// winding below was chosen accordingly and validated by volume sign).
	const topCenter = vectors.length
	vectors.push(ringPoint(h, rings[0][0], 0, 0))
	const botCenter = vectors.length
	vectors.push(ringPoint(h, rings[rings.length - 1][0], 0, 0))
	const top = ringIdx[0]
	const bot = ringIdx[ringIdx.length - 1]
	for (let i = 0; i < h.segments; i++) {
		const j = (i + 1) % h.segments
		// Top cap outward is -Z, bottom cap outward is +Z (frame axes).
		faces.push([topCenter, top[j], top[i]] as [number, number, number])
		faces.push([botCenter, bot[i], bot[j]] as [number, number, number])
	}
	return MeshBase.preservingTopology(
		faces,
		vectors.map((v) => new Vector3(v[0], v[1], v[2]))
	)
}

function buildSteppedCutter(h: NormHole): MeshBase {
	const ext = Math.max(h.maxR * 2, h.depth * 0.05, 1e-6)
	const r0 = firstSegment(h).a
	const rings: [number, number][] = [[-ext, r0]]
	if (h.recess === 'counterbore') {
		rings.push([0, r0], [h.recessDepth, r0], [h.recessDepth, h.entryR])
	} else if (h.recess === 'countersink') {
		rings.push([0, r0], [h.recessDepth, h.entryR])
	} else {
		rings.push([0, r0])
	}
	rings.push([h.depth, h.endR])
	if (h.through) {
		const ms = mainSegment(h)
		const rExt = Math.max(h.endR * 0.5, ms.a + ms.b * (h.depth + ext))
		rings.push([h.depth + ext, rExt])
	}
	return buildCutterFromRings(h, rings)
}

/**
 * Ordered validated cutter attempts for one hole.  A stepped counterbore is
 * tried first as split convex cutters (main bore, then recess) because the
 * Boolean backend can fail on one non-convex stepped cutter on inclined planar
 * faces; if that attempt fails validation, fall back to the single stepped
 * cutter (stable for curved entries).  Non-counterbore holes have one attempt.
 */
function buildCutterCandidates(h: NormHole): MeshBase[][] {
	if (h.recess === 'counterbore') {
		const ext = Math.max(h.maxR * 2, h.depth * 0.05, 1e-6)
		const r0 = firstSegment(h).a
		const recessRings: [number, number][] = [
			[-ext, r0],
			[0, r0],
			[h.recessDepth, r0],
		]
		const mainRings: [number, number][] = [
			[-ext, h.entryR],
			[h.recessDepth, h.entryR],
			[h.depth, h.endR],
		]
		if (h.through) {
			const ms = mainSegment(h)
			const rExt = Math.max(h.endR * 0.5, ms.a + ms.b * (h.depth + ext))
			mainRings.push([h.depth + ext, rExt])
		}
		const split = [buildCutterFromRings(h, mainRings), buildCutterFromRings(h, recessRings)]
		const stepped = [buildSteppedCutter(h)]
		// Curved entries are stable with the single stepped cutter; inclined
		// planar entries are stable with the split convex cutters.  The other
		// attempt stays as a validated fallback.
		return h.entryCurved ? [stepped, split] : [split, stepped]
	}
	return [[buildSteppedCutter(h)]]
}

// --- direct planar construction ----------------------------------------------

interface DirectHole {
	h: NormHole
	entryComp: PlaneComponent
	exitComp: PlaneComponent | null
	entryRim: V3[]
	exitRim: V3[] | null
	entryLevels: V3[][] // ring point sets after entry rim, before end
}

function generatorPlaneS(
	h: NormHole,
	dir: V3,
	a: number,
	b: number,
	planePoint: V3,
	planeNormal: V3
): number | null {
	const nd = dot(planeNormal, dir)
	const nz = dot(planeNormal, h.z)
	const num = -(dot(planeNormal, sub(h.origin, planePoint)) + a * nd)
	const den = b * nd + nz
	if (!(Math.abs(den) > 1e-12)) return null
	const s = num / den
	return Number.isFinite(s) ? s : null
}

function rimOnPlane(h: NormHole, a: number, b: number, comp: PlaneComponent): V3[] | null {
	const rim: V3[] = []
	for (let i = 0; i < h.segments; i++) {
		const phi = (2 * Math.PI * i) / h.segments
		const dir = ringDir(h, phi)
		const s = generatorPlaneS(h, dir, a, b, comp.point, comp.normal)
		if (s === null) return null
		rim.push(add(add(h.origin, scale(dir, a + b * s)), scale(h.z, s)))
		;(rim as unknown as { __s?: number[] }).__s = [
			...(((rim as unknown as { __s?: number[] }).__s ?? []) as number[]),
			s,
		]
	}
	return rim
}

function rimSValues(rim: V3[]): number[] | null {
	return (rim as unknown as { __s?: number[] }).__s ?? null
}

/** Does any non-rebuilt face intersect the cutter volume? (conservative) */
function otherFaceIntersectsCutter(
	tris: Tri[],
	excluded: Set<number>,
	h: NormHole,
	scaleTol: number
): boolean {
	const prof: [number, number][] = []
	if (h.recess === 'counterbore')
		prof.push([0, h.recessDiameter / 2], [h.recessDepth, h.recessDiameter / 2])
	else if (h.recess === 'countersink') prof.push([0, h.recessDiameter / 2])
	prof.push([h.recessDepth, h.entryR], [h.depth, h.through ? h.endR : h.endR])
	// Unique-ish (s,r) segments of the wall surface.
	const segs: [number, number, number, number][] = []
	for (let i = 0; i + 1 < prof.length; i++) {
		const [s0, r0] = prof[i]
		const [s1, r1] = prof[i + 1]
		if (Math.abs(s1 - s0) > 0) segs.push([s0, r0, s1, r1])
	}
	const radiusAt = (s: number): number => {
		if (h.recess === 'counterbore' && s <= h.recessDepth) return h.recessDiameter / 2
		if (h.recess === 'countersink' && s <= h.recessDepth) {
			const f = firstSegment(h)
			return f.a + f.b * s
		}
		return mainRadiusAt(h, s)
	}
	for (let fi = 0; fi < tris.length; fi++) {
		if (excluded.has(fi)) continue
		const tri = tris[fi]
		// Vertex inside cutter volume?
		for (const p of tri.pts) {
			const rel = sub(p, h.origin)
			const s = dot(rel, h.z)
			if (s < -scaleTol || s > h.depth + scaleTol) continue
			const rad = len(sub(rel, scale(h.z, s)))
			if (rad < radiusAt(Math.min(Math.max(s, 0), h.depth)) - scaleTol) return true
		}
		// Axis segment crosses this face?
		const t = rayTriangleT(h.origin, h.z, tri.pts)
		if (t !== null && t > scaleTol && t < h.depth - scaleTol) return true
		// Edge crosses cutter wall?
		for (let e = 0; e < 3; e++) {
			const p0 = tri.pts[e]
			const p1 = tri.pts[(e + 1) % 3]
			const d = sub(p1, p0)
			// Axial s(t) and radial^2(t) are (linear, quadratic) in t.
			const rel0 = sub(p0, h.origin)
			const s0 = dot(rel0, h.z)
			const ds = dot(d, h.z)
			const w0 = sub(rel0, scale(h.z, s0))
			const w1 = sub(d, scale(h.z, ds))
			const aq = dot(w1, w1)
			for (const [ss0, rr0, ss1, rr1] of segs) {
				const slope = (rr1 - rr0) / (ss1 - ss0)
				// rad^2(t) - R(s(t))^2 = 0, R = rr0 + slope*(s0+ds*t-ss0)
				const c0 = rr0 + slope * (s0 - ss0)
				const a2 = aq - (slope * ds) ** 2
				const b2 = 2 * (dot(w0, w1) - c0 * slope * ds)
				const c2 = dot(w0, w0) - c0 * c0
				const roots: number[] = []
				if (Math.abs(a2) < 1e-300) {
					if (Math.abs(b2) > 1e-300) roots.push(-c2 / b2)
				} else {
					const disc = b2 * b2 - 4 * a2 * c2
					if (disc >= 0) {
						const sq = Math.sqrt(disc)
						roots.push((-b2 + sq) / (2 * a2), (-b2 - sq) / (2 * a2))
					}
				}
				for (const tt of roots) {
					if (tt <= 0 || tt >= 1) continue
					const s = s0 + ds * tt
					if (s >= ss0 - scaleTol && s <= ss1 + scaleTol) return true
				}
			}
			// Edge crosses the blind stop disk?
			if (!h.through) {
				if (Math.abs(ds) > 1e-300) {
					const tt = (h.depth - s0) / ds
					if (tt > 0 && tt < 1) {
						const p = add(p0, scale(d, tt))
						const rel = sub(p, h.origin)
						const rad = len(sub(rel, scale(h.z, h.depth)))
						if (rad < h.endR - scaleTol) return true
					}
				}
			}
		}
	}
	return false
}

function loopsTo2D(comp: PlaneComponent, vectors: V3[]): { pts2: P2[][]; basis: [V3, V3] } {
	const [u, v] = planeBasis(comp.normal)
	const rel = (idx: number): P2 => {
		const p = sub(vectors[idx], comp.point)
		return [dot(p, u), dot(p, v)]
	}
	return { pts2: comp.loops.map((loop) => loop.map(rel)), basis: [u, v] }
}

/** Rebuild one planar component with new rim holes via earcut. Returns faces. */
function rebuildComponent(
	comp: PlaneComponent,
	vectors: V3[],
	newRims: { pts: V3[]; globalIdx: number[] }[],
	outFaces: [number, number, number][]
): boolean {
	const { pts2 } = loopsTo2D(comp, vectors)
	// Classify loops: containment depth parity.
	const depths = pts2.map((loop, i) => {
		let depth = 0
		for (let j = 0; j < pts2.length; j++) {
			if (i === j || pts2[j].length < 3) continue
			if (pointInPoly2(loop[0], pts2[j]) && signedArea2(pts2[j]) !== 0) depth++
		}
		return depth
	})
	const outers = comp.loops.filter((_, i) => depths[i] % 2 === 0)
	const innerLoops = comp.loops.filter((_, i) => depths[i] % 2 === 1)
	if (outers.length !== 1) return false
	const [u, v] = planeBasis(comp.normal)
	const to2 = (p: V3): P2 => {
		const relP = sub(p, comp.point)
		return [dot(relP, u), dot(relP, v)]
	}
	const outer = outers[0]
	let outer2 = outer.map((idx) => to2(vectors[idx]))
	let outerIdx = [...outer]
	if (signedArea2(outer2) < 0) {
		outer2 = [...outer2].reverse()
		outerIdx = [...outerIdx].reverse()
	}
	const combinedPts: P2[] = [...outer2]
	const combinedIdx: number[] = [...outerIdx]
	const holeStarts: number[] = []
	const pushHole = (pts: P2[], idxs: number[]) => {
		let p = pts
		let ix = idxs
		if (signedArea2(p) > 0) {
			p = [...p].reverse()
			ix = [...ix].reverse()
		}
		holeStarts.push(combinedPts.length)
		combinedPts.push(...p)
		combinedIdx.push(...ix)
	}
	for (const loop of innerLoops)
		pushHole(
			loop.map((i) => to2(vectors[i])),
			[...loop]
		)
	for (const rim of newRims) pushHole(rim.pts.map(to2), [...rim.globalIdx])
	const flat: number[] = []
	for (const p of combinedPts) flat.push(p[0], p[1])
	let triangulated: number[]
	try {
		triangulated = earcut(flat, holeStarts.length ? holeStarts : undefined)
	} catch {
		return false
	}
	if (!triangulated || triangulated.length === 0 || triangulated.length % 3 !== 0) return false
	for (let t = 0; t + 2 < triangulated.length; t += 3) {
		const a = combinedIdx[triangulated[t]]
		const b = combinedIdx[triangulated[t + 1]]
		const c = combinedIdx[triangulated[t + 2]]
		if (a === undefined || b === undefined || c === undefined || a === b || b === c || a === c)
			continue
		const p0 = vectors[a]
		const p1 = vectors[b]
		const p2 = vectors[c]
		const n = cross(sub(p1, p0), sub(p2, p0))
		if (!(len(n) > 0)) continue
		if (dot(n, comp.normal) < 0) outFaces.push([a, c, b])
		else outFaces.push([a, b, c])
	}
	return true
}

function rimInsideComponent(comp: PlaneComponent, vectors: V3[], rim: V3[], tol: number): boolean {
	const [u, v] = planeBasis(comp.normal)
	const to2 = (p: V3): P2 => {
		const r = sub(p, comp.point)
		return [dot(r, u), dot(r, v)]
	}
	const { pts2 } = loopsTo2D(comp, vectors)
	const rim2 = rim.map(to2)
	// Rim center strictly inside exactly one outer loop and outside inner loops.
	const center: P2 = [0, 0]
	for (const p of rim2) {
		center[0] += p[0]
		center[1] += p[1]
	}
	center[0] /= rim2.length
	center[1] /= rim2.length
	let ok = false
	for (let li = 0; li < pts2.length; li++) {
		const loop = pts2[li]
		// distance to boundary
		let minD = Number.POSITIVE_INFINITY
		for (let i = 0; i < loop.length; i++)
			minD = Math.min(minD, distPointSeg2(center, loop[i], loop[(i + 1) % loop.length]))
		if (!(minD > tol)) return false
		if (pointInPoly2(center, loop)) ok = !ok
	}
	if (!ok) return false
	for (const p of rim2) {
		let insideCount = 0
		for (const loop of pts2) if (pointInPoly2(p, loop)) insideCount++
		if (insideCount % 2 !== 1) return false
	}
	// Rim segments must not cross component boundary segments.
	for (let i = 0; i < rim2.length; i++) {
		const a = rim2[i]
		const b = rim2[(i + 1) % rim2.length]
		for (const loop of pts2)
			for (let j = 0; j < loop.length; j++)
				if (segsCross2(a, b, loop[j], loop[(j + 1) % loop.length])) return false
	}
	return true
}

function tryDirect(
	mesh: AMesh,
	holes: NormHole[],
	tris: Tri[],
	vectors: V3[],
	scaleTol: number
): MeshBase | null {
	const directHoles: DirectHole[] = []
	const rebuiltFaces = new Set<number>()
	// Entry/exit components per hole.
	for (const h of holes) {
		const entryFaces = facesContainingPoint(tris, h.origin, scaleTol)
		if (entryFaces.length === 0) throw new DirectIneligible('no entry face')
		const entryComp = planeComponent(
			tris,
			new Set(entryFaces.map((f) => tris.indexOf(f.tri))),
			scaleTol
		)
		if (!entryComp) throw new DirectIneligible('entry component')
		const fs = firstSegment(h)
		const entryRim = rimOnPlane(h, fs.a, fs.b, entryComp)
		if (!entryRim) throw new DirectIneligible('entry rim')
		const ss = rimSValues(entryRim)
		if (ss?.some((s) => s > fs.s1 + scaleTol * 4)) throw new DirectIneligible('rim beyond segment')
		if (!rimInsideComponent(entryComp, vectors, entryRim, scaleTol))
			throw new DirectIneligible('rim outside entry face')
		let exitComp: PlaneComponent | null = null
		let exitRim: V3[] | null = null
		if (h.through) {
			if (h.intervals.length !== 1) throw new DirectIneligible('multiple intervals')
			const exitPoint = add(h.origin, scale(h.z, h.lastExit))
			const exitFaces = facesContainingPoint(tris, exitPoint, scaleTol)
			if (exitFaces.length === 0) throw new DirectIneligible('no exit face')
			exitComp = planeComponent(tris, new Set(exitFaces.map((f) => tris.indexOf(f.tri))), scaleTol)
			if (!exitComp) throw new DirectIneligible('exit component')
			const ms = mainSegment(h)
			exitRim = rimOnPlane(h, ms.a, ms.b, exitComp)
			if (!exitRim) throw new DirectIneligible('exit rim')
			const es = rimSValues(exitRim)
			if (es?.some((s) => s < h.recessDepth - scaleTol * 4))
				throw new DirectIneligible('exit rim before main bore')
			if (!rimInsideComponent(exitComp, vectors, exitRim, scaleTol))
				throw new DirectIneligible('rim outside exit face')
		}
		for (const f of entryComp.faceIdx) rebuiltFaces.add(f)
		if (exitComp) for (const f of exitComp.faceIdx) rebuiltFaces.add(f)
		directHoles.push({ h, entryComp, exitComp, entryRim, exitRim, entryLevels: [] })
	}
	// Clearance: no other face may intersect any cutter volume.
	for (const dh of directHoles) {
		if (otherFaceIntersectsCutter(tris, rebuiltFaces, dh.h, scaleTol))
			throw new DirectIneligible('clearance')
		// Blind end must stay inside the solid.
		if (!dh.h.through) {
			const center = add(dh.h.origin, scale(dh.h.z, dh.h.depth))
			if (!pointInSolid(center, tris, scaleTol)) throw new DirectIneligible('blind center outside')
			for (let i = 0; i < dh.h.segments; i += Math.max(1, Math.floor(dh.h.segments / 16))) {
				const p = ringPoint(dh.h, dh.h.depth, dh.h.endR, (2 * Math.PI * i) / dh.h.segments)
				if (!pointInSolid(p, tris, scaleTol)) throw new DirectIneligible('blind ring outside')
			}
		}
	}

	// Build output: retained faces + rebuilt components + hole walls.
	const outVectors: V3[] = vectors.map((v) => [...v] as V3)
	const outFaces: [number, number, number][] = []
	const addPoint = (p: V3): number => {
		outVectors.push(p)
		return outVectors.length - 1
	}
	for (let i = 0; i < tris.length; i++) {
		if (!rebuiltFaces.has(i)) outFaces.push([...tris[i].idx] as [number, number, number])
	}
	// Group rims by component identity.  Separate holes on the same planar
	// face produce distinct component objects with identical face sets, so
	// canonicalise by face set: the shared entry face is rebuilt once.
	type CompRims = { comp: PlaneComponent; rims: { pts: V3[]; globalIdx: number[] }[] }
	const compRims = new Map<PlaneComponent, CompRims>()
	const compByFaceSet = new Map<string, PlaneComponent>()
	const canonical = (comp: PlaneComponent): PlaneComponent => {
		const key = [...comp.faceIdx].sort((a, b) => a - b).join(',')
		const existing = compByFaceSet.get(key)
		if (existing) return existing
		compByFaceSet.set(key, comp)
		return comp
	}
	for (const dh of directHoles) {
		dh.entryComp = canonical(dh.entryComp)
		if (dh.exitComp) dh.exitComp = canonical(dh.exitComp)
	}
	const rimIdxByHole = new Map<NormHole, { entry: number[]; exit: number[] | null }>()
	for (const dh of directHoles) {
		const entryIdx = dh.entryRim.map(addPoint)
		let exitIdx: number[] | null = null
		if (dh.exitRim) exitIdx = dh.exitRim.map(addPoint)
		rimIdxByHole.set(dh.h, { entry: entryIdx, exit: exitIdx })
		const e = compRims.get(dh.entryComp) ?? { comp: dh.entryComp, rims: [] }
		e.rims.push({ pts: dh.entryRim, globalIdx: entryIdx })
		compRims.set(dh.entryComp, e)
		if (dh.exitComp && dh.exitRim && exitIdx) {
			const x = compRims.get(dh.exitComp) ?? { comp: dh.exitComp, rims: [] }
			x.rims.push({ pts: dh.exitRim, globalIdx: exitIdx })
			compRims.set(dh.exitComp, x)
		}
	}
	for (const { comp, rims } of compRims.values()) {
		if (!rebuildComponent(comp, outVectors, rims, outFaces)) return null
	}
	// Walls.
	for (const dh of directHoles) {
		const h = dh.h
		const rimInfo = rimIdxByHole.get(h) as { entry: number[]; exit: number[] | null }
		const levels: number[][] = [rimInfo.entry]
		const ringLevel = (s: number, r: number): number[] => {
			const idxs: number[] = []
			for (let i = 0; i < h.segments; i++)
				idxs.push(addPoint(ringPoint(h, s, r, (2 * Math.PI * i) / h.segments)))
			return idxs
		}
		if (h.recess === 'counterbore') {
			levels.push(ringLevel(h.recessDepth, h.recessDiameter / 2))
			levels.push(ringLevel(h.recessDepth, h.entryR))
		} else if (h.recess === 'countersink') {
			levels.push(ringLevel(h.recessDepth, h.entryR))
		}
		if (h.through) {
			if (rimInfo.exit) levels.push(rimInfo.exit)
		} else {
			levels.push(ringLevel(h.depth, h.endR))
		}
		for (let k = 0; k + 1 < levels.length; k++) {
			const A = levels[k]
			const B = levels[k + 1]
			for (let i = 0; i < h.segments; i++) {
				const j = (i + 1) % h.segments
				outFaces.push([A[i], B[i], B[j]])
				outFaces.push([A[i], B[j], A[j]])
			}
		}
		if (!h.through) {
			const endRing = levels[levels.length - 1]
			const centerIdx = addPoint(add(h.origin, scale(h.z, h.depth)))
			for (let i = 0; i < h.segments; i++) {
				const j = (i + 1) % h.segments
				outFaces.push([centerIdx, endRing[j], endRing[i]])
			}
		}
	}
	const result = MeshBase.preservingTopology(
		outFaces,
		outVectors.map((v) => new Vector3(v[0], v[1], v[2]))
	)
	const stats = analyzeGeometry(result)
	const origStats = analyzeGeometry(mesh)
	if (
		!stats.isWatertight ||
		!stats.isManifold ||
		!stats.isConsistentOrientation ||
		stats.degenerateFaces > 0 ||
		!(stats.volume > 0) ||
		!(stats.volume < origStats.volume)
	)
		return null
	return result
}

// --- public entry ------------------------------------------------------------

function interacting(a: NormHole, b: NormHole): boolean {
	const a0 = a.origin
	const a1 = add(a.origin, scale(a.z, a.depth))
	const b0 = b.origin
	const b1 = add(b.origin, scale(b.z, b.depth))
	// Segment-segment closest distance (standard clamped algorithm).
	const d1 = sub(a1, a0)
	const d2 = sub(b1, b0)
	const r = sub(a0, b0)
	const A = dot(d1, d1)
	const E = dot(d2, d2)
	const F = dot(d2, r)
	let s = 0
	let t = 0
	if (A <= 1e-300 && E <= 1e-300) return len(r) < a.maxR + b.maxR
	if (A <= 1e-300) {
		s = 0
		t = Math.min(1, Math.max(0, F / E))
	} else {
		const C = dot(d1, r)
		if (E <= 1e-300) {
			t = 0
			s = Math.min(1, Math.max(0, -C / A))
		} else {
			const B = dot(d1, d2)
			const den = A * E - B * B
			s = den > 1e-300 ? Math.min(1, Math.max(0, (B * F - C * E) / den)) : 0
			t = (B * s + F) / E
			if (t < 0) {
				t = 0
				s = Math.min(1, Math.max(0, -C / A))
			} else if (t > 1) {
				t = 1
				s = Math.min(1, Math.max(0, (B - C) / A))
			}
		}
	}
	const c1 = add(a0, scale(d1, s))
	const c2 = add(b0, scale(d2, t))
	return len(sub(c1, c2)) < a.maxR + b.maxR
}

/**
 * Resolve computations/promises nested inside a hole spec (the generic
 * computed-method wrapper only resolves top-level arguments, so a computed
 * `frame`, `diameter`, … inside the spec object arrives unresolved).
 * Returns the resolved specs, or null when nothing nested needs resolving
 * (keeping the concrete path fully synchronous).
 */
function containsNestedComputable(value: unknown, seen = new Set<object>()): boolean {
	if (isComputation(value) || isPromiseLike(value)) return true
	if (!value || typeof value !== 'object' || seen.has(value)) return false
	seen.add(value)
	const proto = Object.getPrototypeOf(value)
	if (!Array.isArray(value) && proto !== Object.prototype && proto !== null) return false
	return Object.values(value as Record<string, unknown>).some((v) =>
		containsNestedComputable(v, seen)
	)
}

async function resolveNestedComputables(value: unknown): Promise<unknown> {
	if (isComputation(value)) return value.compute()
	if (isPromiseLike(value)) return value
	if (!value || typeof value !== 'object') return value
	if (Array.isArray(value)) {
		const out: unknown[] = []
		for (const item of value) out.push(await resolveNestedComputables(item))
		return out
	}
	const proto = Object.getPrototypeOf(value)
	if (proto !== Object.prototype && proto !== null) return value
	const out: Record<string, unknown> = {}
	for (const [k, v] of Object.entries(value as Record<string, unknown>))
		out[k] = await resolveNestedComputables(v)
	return out
}

export function holesMesh(
	mesh: AMesh,
	specs: readonly HoleSpec[]
): import('./types/mesh').MeshBase | Promise<import('./types/mesh').MeshBase> {
	if (!Array.isArray(specs))
		throw new HoleError('holes: specs must be an array of hole specifications')
	if (specs.some((s) => containsNestedComputable(s))) {
		return (async () => {
			const resolved = (await resolveNestedComputables(specs)) as HoleSpec[]
			return holesMesh(mesh, resolved)
		})()
	}
	const holes: NormHole[] = specs.map((spec, i) => {
		const n = normalizeSpec(spec, i)
		return {
			...n,
			depth: n.depth ?? 0,
			firstExit: 0,
			lastExit: 0,
			intervals: [],
			entryCurved: false,
		} as NormHole
	})
	if (holes.length === 0) {
		return MeshBase.preservingTopology(
			mesh.faces.map((f) => [f[0], f[1], f[2]] as [number, number, number]),
			mesh.vectors.map((v) => new Vector3(v[0], v[1], v[2]))
		)
	}

	const vectors: V3[] = mesh.vectors.map(toV3)
	const tris: Tri[] = mesh.faces.map((f) => ({
		pts: [vectors[f[0]], vectors[f[1]], vectors[f[2]]],
		idx: [f[0], f[1], f[2]] as [number, number, number],
	}))
	const topo = faceTopology(tris)
	// Scale-aware tolerance.
	let diag = 0
	if (vectors.length > 1) {
		const min: V3 = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY]
		const max: V3 = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY]
		for (const v of vectors)
			for (let i = 0; i < 3; i++) {
				min[i] = Math.min(min[i], v[i])
				max[i] = Math.max(max[i], v[i])
			}
		diag = len(sub(max, min))
	}
	const tol = Math.max(diag, 1) * 1e-9

	const stats = analyzeGeometry(mesh)
	const shapeOk =
		stats.isWatertight &&
		stats.isManifold &&
		stats.isConsistentOrientation &&
		stats.degenerateFaces === 0 &&
		stats.invalidIndices === 0 &&
		stats.nonFiniteVertices === 0 &&
		stats.volume > 0 &&
		tris.length > 0

	// Ray validation per hole (also resolves through depths).
	for (const h of holes) {
		// The entry origin must lie on the solid surface: a frame floating
		// above the part (or buried inside it) is a missed target, not a
		// hole that happens to intersect something downstream.
		if (facesContainingPoint(tris, h.origin, tol).length === 0) {
			const raw = rayIntervals(mesh, h.origin, h.z, tris, tol)
			if (pointInSolid(h.origin, tris, tol) || raw.length === 0 || raw[0][0] > tol * 4)
				throw new HoleError(
					`hole[${h.index}]: missed target — the entry origin is not on the solid surface (the first solid intersection along the hole axis does not start at the entry)`
				)
		}
		// Start the ray a hair inside so an origin exactly on the entry face
		// registers the containing interval rather than a tangent graze.
		const originShift = add(h.origin, scale(h.z, tol * 100))
		const intervals = rayIntervals(mesh, originShift, h.z, tris, tol)
		// Re-express interval ends relative to the unshifted entry origin.
		const shifted = intervals.map(([a, b]) => [a + tol * 100, b + tol * 100] as [number, number])
		h.intervals = shifted
		if (shifted.length === 0) {
			if (h.through)
				throw new HoleError(
					`hole[${h.index}]: missed target — the hole axis from the entry frame does not reach the solid`
				)
			throw new HoleError(
				`hole[${h.index}]: missed target — the hole axis from the entry frame does not reach the solid`
			)
		}
		h.firstExit = shifted[0][1]
		h.lastExit = shifted[shifted.length - 1][1]
		const entryHits = facesContainingPoint(tris, h.origin, tol)
		const entrySeed = new Set(entryHits.map((f) => tris.indexOf(f.tri)))
		const entryComp = entrySeed.size > 0 ? planeComponent(tris, entrySeed, tol) : null
		const curvedEntry =
			entryComp !== null && isCurvedSurfacePatch(tris, topo, entryComp.faceIdx, entryComp.normal)
		h.entryCurved = curvedEntry
		if (h.through) {
			h.depth = h.lastExit
			if (h.recess !== 'none' && !(h.recessDepth < h.depth))
				throw new HoleError(
					`hole[${h.index}]: ${h.recess} depth (${h.recessDepth}) must be less than the through length (${h.depth}) (impossible shoulder)`
				)
		} else {
			if (!(h.depth < h.firstExit - tol * 4))
				throw new HoleError(
					`hole[${h.index}]: blind breakout — depth (${h.depth}) reaches or exceeds the solid exit at ${h.firstExit} along the hole axis`
				)
			// Radial containment: the entry rim (at the entry level, using the
			// first segment's radius — the tapered entry diameter or the full
			// countersink/counterbore mouth radius), the wall, any recess
			// shoulder and the stop must stay inside the solid.  A blind hole
			// that breaks out sideways is a breakout, not a Boolean notch, so
			// this runs before any path (direct or Boolean) is selected.
			//
			// First classify the entry surface.  A planar face keeps its rim
			// strictly inside the coplanar connected face component (loops);
			// an inward nudge is never allowed to excuse a rim that leaves a
			// planar face (e.g. a widening draft/frustum).  Only a facet of a
			// larger smoothly curved surface may have its nominal entry circle
			// outside that single facet; there the actual opening is derived
			// against the curved/faceted solid surface.
			const surfaceTol = tol * 4 + 1e-9
			const fs = firstSegment(h)
			const planarRim = entryComp ? rimOnPlane(h, fs.a, fs.b, entryComp) : null
			const rimOnEntryFace =
				entryComp !== null &&
				planarRim !== null &&
				rimInsideComponent(entryComp, vectors, planarRim, tol)
			if (!rimOnEntryFace && !curvedEntry)
				throw new HoleError(
					`hole[${h.index}]: blind breakout — the entry rim extends outside the solid`
				)
			// Surface-aware containment: inside the solid, on a face, or (only
			// for curved entries) within a tight surface tolerance with a tiny
			// inward nudge to settle numerical boundary points.  Large inward
			// nudges are not allowed: they would hide breakouts into flared or
			// widening solids.
			const insideSurfaceAware = (pt: V3): boolean => {
				if (pointInSolid(pt, tris, tol)) return true
				if (facesContainingPoint(tris, pt, tol).length > 0) return true
				if (curvedEntry && nearSurface(pt, tris, surfaceTol)) {
					const nudged = add(pt, scale(h.z, Math.max(surfaceTol * 100, 1e-12)))
					return (
						pointInSolid(nudged, tris, tol) || facesContainingPoint(tris, nudged, tol).length > 0
					)
				}
				return false
			}
			const step = Math.max(1, Math.floor(h.segments / 24))
			// A planar inclined entry meets the cutter generators at different
			// axial s per direction (sRim(phi)); wall samples on the outside
			// side of the entry face plane are simply cutter still in air above
			// the surface, not hole wall.  Only skip those for non-stop levels;
			// a blind stop that extends above the entry plane is a breakout.
			const planarEntry = rimOnEntryFace && entryComp !== null
			const entryInwardDot = entryComp ? dot(entryComp.normal, h.z) : 0
			const aboveEntryPlane = (pt: V3): boolean => {
				if (!entryComp || !planarEntry) return false
				const side = dot(entryComp.normal, sub(pt, entryComp.point))
				return side * entryInwardDot < -surfaceTol
			}
			const curvedEntryS = new Map<number, number>()
			if (curvedEntry && !rimOnEntryFace) {
				// Derive the opening against the actual curved/faceted surface:
				// walk each sampled cutter-wall generator axially from the entry
				// until it enters the solid, then require it to stay contained
				// through the blind stop.  A convex entry naturally starts just
				// outside the tangent facet (its sagitta) and enters below it;
				// a wide opening on a coarse faceted surface can also span
				// several facets before the wall re-enters.  A direction that
				// never enters, or leaves again, is a breakout.
				const axialSamples = 16
				for (let i = 0; i < h.segments; i += step) {
					const phi = (2 * Math.PI * i) / h.segments
					let entered = false
					let entryS = Number.POSITIVE_INFINITY
					for (let k = 0; k <= axialSamples; k++) {
						const sAt = (h.depth * k) / axialSamples
						const p = ringPoint(h, sAt, cutterWallRadiusAt(h, sAt), phi)
						const contained = insideSurfaceAware(p)
						if (!entered) {
							if (contained) {
								entered = true
								entryS = sAt
							}
						} else if (!contained) {
							throw new HoleError(
								`hole[${h.index}]: blind breakout — the curved entry wall leaves the solid at axial ${sAt}`
							)
						}
					}
					if (!entered)
						throw new HoleError(
							`hole[${h.index}]: blind breakout — the entry rim extends outside the solid`
						)
					curvedEntryS.set(i, entryS)
				}
			}
			const levels: [number, number, boolean][] = []
			if (h.recess === 'counterbore') {
				levels.push(
					[h.recessDepth, h.recessDiameter / 2, false],
					[h.recessDepth, (h.recessDiameter / 2 + h.entryR) / 2, false],
					[h.recessDepth, h.entryR, false]
				)
			} else if (h.recess === 'countersink') {
				const fs = firstSegment(h)
				levels.push([h.recessDepth / 2, fs.a + fs.b * (h.recessDepth / 2), false])
			}
			for (const frac of [0.25, 0.5, 0.75, 1]) {
				const s = h.depth * frac
				if (s > h.recessDepth)
					levels.push([s, mainRadiusAt(h, s), Math.abs(s - h.depth) <= surfaceTol])
			}
			for (const [sAt, rAt, isStop] of levels) {
				for (let i = 0; i < h.segments; i += step) {
					if (!isStop && curvedEntry && !rimOnEntryFace) {
						const entryS = curvedEntryS.get(i)
						if (entryS !== undefined && sAt < entryS - surfaceTol) continue
					}
					const p = ringPoint(h, sAt, rAt, (2 * Math.PI * i) / h.segments)
					if (!isStop && aboveEntryPlane(p)) continue
					if (!insideSurfaceAware(p))
						throw new HoleError(
							`hole[${h.index}]: blind breakout — the hole wall/shoulder/stop at axial ${sAt} extends outside the solid`
						)
				}
			}
		}
	}

	const anyInteracting = holes.some((a, i) => holes.slice(i + 1).some((b) => interacting(a, b)))

	// Direct planar path (no Boolean) when the solid qualifies, the cuts do
	// not interact, and every entry (and through exit) is a clear planar face.
	if (shapeOk && !anyInteracting) {
		try {
			const direct = tryDirect(mesh, holes, tris, vectors, tol)
			if (direct) return direct
		} catch (e) {
			if (!(e instanceof DirectIneligible)) throw e
			// fall through to Boolean subtraction with equivalent semantics
		}
	}

	// Boolean fallback: subtract one validated cutter per hole in order.
	// Every Boolean result is validated before it can be published or fed
	// to the next subtraction: a non-watertight, non-manifold, inconsistently
	// oriented or degenerate result (or a volume increase) is a HoleError;
	// an unchanged volume from an idempotent duplicate cut is allowed —
	// naming the feature, never silently returned geometry.
	let result: AMesh | Promise<AMesh> = mesh as AMesh
	const validateBooleanResult = (out: AMesh, h: NormHole, beforeVolume: number): AMesh => {
		const st = analyzeGeometry(out)
		if (
			!st.isWatertight ||
			!st.isManifold ||
			!st.isConsistentOrientation ||
			st.degenerateFaces > 0 ||
			st.invalidIndices > 0 ||
			st.nonFiniteVertices > 0 ||
			!(st.volume > 0) ||
			// Idempotent cuts (a duplicate or fully-contained hole already
			// removed by an earlier feature) legitimately leave the volume
			// unchanged; only a volume *increase* beyond tolerance fails.
			st.volume > beforeVolume + Math.max(beforeVolume * 1e-7, 1e-9)
		)
			throw new HoleError(
				`hole[${h.index}]: Boolean subtraction result failed validation (watertight: ${st.isWatertight}, manifold: ${st.isManifold}, consistent orientation: ${st.isConsistentOrientation}, degenerate faces: ${st.degenerateFaces}, volume: ${st.volume} from ${beforeVolume})`
			)
		return out
	}
	const subtractCutter = (
		current: AMesh,
		h: NormHole,
		cutter: MeshBase
	): AMesh | Promise<AMesh> => {
		const beforeVolume = analyzeGeometry(current).volume
		let produced: AMesh | Promise<AMesh>
		try {
			produced = subtract3(current, cutter) as AMesh | Promise<AMesh>
		} catch (e) {
			throw new HoleError(
				`hole[${h.index}]: Boolean subtraction of the hole cutter failed (${e instanceof Error ? e.message : String(e)})`
			)
		}
		if ((produced as PromiseLike<AMesh>).then)
			return (produced as Promise<AMesh>).then((m) => validateBooleanResult(m, h, beforeVolume))
		return validateBooleanResult(produced as AMesh, h, beforeVolume)
	}
	const runCutterAttempt = (
		current: AMesh,
		h: NormHole,
		cutters: MeshBase[]
	): AMesh | Promise<AMesh> => {
		let out: AMesh | Promise<AMesh> = current
		for (const cutter of cutters) {
			if ((out as PromiseLike<AMesh>).then) {
				const prev = out as Promise<AMesh>
				out = prev.then((m) => subtractCutter(m, h, cutter)) as Promise<AMesh>
			} else {
				out = subtractCutter(out as AMesh, h, cutter)
			}
		}
		return out
	}
	const subtractOne = (current: AMesh, h: NormHole): AMesh | Promise<AMesh> => {
		const candidates = buildCutterCandidates(h)
		const tryCandidate = (idx: number): AMesh | Promise<AMesh> => {
			let out: AMesh | Promise<AMesh>
			try {
				out = runCutterAttempt(current, h, candidates[idx])
			} catch (e) {
				if (e instanceof HoleError && idx + 1 < candidates.length) return tryCandidate(idx + 1)
				throw e
			}
			if ((out as PromiseLike<AMesh>).then) {
				const pending = out as Promise<AMesh>
				if (idx + 1 >= candidates.length) return pending
				return pending.catch((e: unknown) => {
					if (e instanceof HoleError) return tryCandidate(idx + 1)
					throw e
				}) as Promise<AMesh>
			}
			return out as AMesh
		}
		return tryCandidate(0)
	}
	for (const h of holes) {
		if ((result as PromiseLike<AMesh>).then) {
			const prev = result as Promise<AMesh>
			result = prev.then((m) => subtractOne(m, h)) as Promise<AMesh>
		} else {
			result = subtractOne(result as AMesh, h)
		}
	}
	return result as MeshBase | Promise<MeshBase>
}

export function holeMesh(
	mesh: AMesh,
	spec: HoleSpec
): import('./types/mesh').MeshBase | Promise<import('./types/mesh').MeshBase> {
	return holesMesh(mesh, [spec])
}
