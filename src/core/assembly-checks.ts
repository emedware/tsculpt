import {
	type DiagnosticMode,
	normalizeDiagnosticMode,
	recordAutomaticDiagnostic,
} from './diagnostics'
import { trianglesCollide } from './geometry-utils'
import {
	type FrameOptions,
	LocalFrameBase,
	type Vec3Input,
	frameBase,
} from './local-coordinate-frames'
import type { AMesh } from './types/mesh'

/**
 * Assembly checks (`tsculpt/manufacturing`): measure the minimum gap and
 * locate interference along an insertion, sliding or rotation path.
 *
 * The moving part and every fixed obstacle are stored as their own triangle
 * bounding hierarchies. At each sampled pose (and at both tolerance
 * extremes when tolerances are supplied) the moving hierarchy is placed and
 * traversed against each obstacle hierarchy; near-contact intervals are
 * refined until the configured pose spacing is reached or the sampling
 * budget is exhausted. When the budget runs out while an interval is still
 * near contact, that interval is reported as unresolved instead of the path
 * being declared clear.
 *
 * Every evaluation is self-contained: no calibration, tolerance or sampling
 * state is shared between calls. Measurements are exposed in the requested
 * part frame (identity by default) as well as the build frame used by the
 * input meshes and paths.
 */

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

function parseV3(value: Vec3Input, label: string): V3 {
	const raw = Array.isArray(value)
		? [value[0], value[1], value[2]]
		: [(value as { x?: unknown })?.x, (value as { y?: unknown })?.y, (value as { z?: unknown })?.z]
	if (
		!raw ||
		raw.length !== 3 ||
		(Array.isArray(value) && (value as readonly unknown[]).length !== 3) ||
		!raw.every((c) => typeof c === 'number' && Number.isFinite(c))
	)
		throw new Error(`assembly check: ${label} must have three finite numeric components`)
	return raw as V3
}

function normalize(v: V3, label: string): V3 {
	const l = len(v)
	if (!(l > 0) || !Number.isFinite(l))
		throw new Error(`assembly check: ${label} must be a non-zero finite vector`)
	return [v[0] / l, v[1] / l, v[2] / l]
}

function rotateAroundAxis(p: V3, axis: V3, angle: number, origin: V3): V3 {
	const cos = Math.cos(angle)
	const sin = Math.sin(angle)
	const px = p[0] - origin[0]
	const py = p[1] - origin[1]
	const pz = p[2] - origin[2]
	const d = px * axis[0] + py * axis[1] + pz * axis[2]
	const cx = axis[1] * pz - axis[2] * py
	const cy = axis[2] * px - axis[0] * pz
	const cz = axis[0] * py - axis[1] * px
	return [
		px * cos + cx * sin + axis[0] * d * (1 - cos) + origin[0],
		py * cos + cy * sin + axis[1] * d * (1 - cos) + origin[1],
		pz * cos + cz * sin + axis[2] * d * (1 - cos) + origin[2],
	]
}

/**
 * Exact AABB over the rotation arc of every vertex for the angle interval
 * between `angleA` and `angleB`. Each vertex coordinate is a sinusoid
 * `C + A cos(theta) + B sin(theta)`, so endpoints plus critical angles give
 * a conservative swept bound that contains intermediate arcs (unlike a box
 * around only the two endpoint poses).
 */
function rotationSweptBounds(
	vertices: readonly V3[],
	axis: V3,
	origin: V3,
	angleA: number,
	angleB: number
): { min: V3; max: V3 } {
	const lo = Math.min(angleA, angleB)
	const hi = Math.max(angleA, angleB)
	const helper: V3 = Math.abs(axis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]
	const u = normalize(cross(axis, helper), 'rotation basis')
	const v = cross(axis, u)
	const fullCircle = hi - lo >= Math.PI * 2 - 1e-12
	const min: V3 = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY]
	const max: V3 = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY]
	const evaluate = (constTerm: number, A: number, B: number, axisIndex: number) => {
		const consider = (theta: number) => {
			const value = constTerm + A * Math.cos(theta) + B * Math.sin(theta)
			if (value < min[axisIndex]!) min[axisIndex] = value
			if (value > max[axisIndex]!) max[axisIndex] = value
		}
		consider(lo)
		consider(hi)
		if (fullCircle) {
			const radius = Math.hypot(A, B)
			min[axisIndex] = Math.min(min[axisIndex]!, constTerm - radius)
			max[axisIndex] = Math.max(max[axisIndex]!, constTerm + radius)
			return
		}
		const base = Math.atan2(B, A)
		const start = Math.ceil((lo - base) / Math.PI - 1e-12)
		const end = Math.floor((hi - base) / Math.PI + 1e-12)
		for (let k = start; k <= end; k++) {
			const theta = base + k * Math.PI
			if (theta >= lo - 1e-12 && theta <= hi + 1e-12) consider(theta)
		}
	}
	for (const p of vertices) {
		const r = sub(p, origin)
		const d = dot(r, axis)
		const xU = dot(r, u)
		const xV = dot(r, v)
		for (let k = 0; k < 3; k++) {
			const constTerm = origin[k]! + axis[k]! * d
			const A = xU * u[k]! + xV * v[k]!
			const B = xU * v[k]! - xV * u[k]!
			evaluate(constTerm, A, B, k)
		}
	}
	return { min, max }
}

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

/** Axis-aligned intentional-interference region in build coordinates (mm). */
export interface AssemblyPressZone {
	id?: string
	label?: string
	min: Vec3Input
	max: Vec3Input
}

/** A moving or fixed part of the assembly. */
export interface AssemblyPart {
	/** Stable identifier used in the report. Defaults to `moving` / `obstacle-<index>`. */
	id?: string
	mesh: AMesh
	/**
	 * Symmetric tolerance half-width in mm. The tolerance extremes contract
	 * (`min`) and expand (`max`) the part along averaged vertex normals;
	 * `nominal` is also evaluated when any tolerance is non-zero. Defaults
	 * to the top-level `tolerance`, then `0`.
	 */
	tolerance?: number
	/** Treat the whole obstacle as an intentional press fit. */
	pressFit?: boolean | { id?: string; label?: string }
	/** Intentional-interference regions on this obstacle (build coordinates). */
	pressZones?: readonly AssemblyPressZone[]
}

export type AssemblyTranslationPath = {
	kind: 'slide' | 'sliding' | 'insert' | 'insertion' | 'translate' | 'translation'
	/** Translation applied to the moving part at path parameter t = 0. */
	from: Vec3Input
	/** Translation applied to the moving part at path parameter t = 1. */
	to: Vec3Input
}

export type AssemblyRotationPath = {
	kind: 'rotate' | 'rotation'
	axis: Vec3Input
	/** Rotation pivot in build coordinates. Default origin. */
	origin?: Vec3Input
	fromAngle: number
	toAngle: number
}

export type AssemblyPath = AssemblyTranslationPath | AssemblyRotationPath

export type AssemblyToleranceExtreme = 'nominal' | 'min' | 'max'

export interface AssemblyCheckOptions {
	moving: AssemblyPart
	obstacles: readonly AssemblyPart[]
	path: AssemblyPath
	/** Default tolerance half-width (mm) for parts that omit one. Default 0. */
	tolerance?: number
	/** Coarse path subdivisions before refinement. Default 16. */
	samples?: number
	/** Maximum pose evaluations across all tolerance extremes. Default 2048. */
	samplingBudget?: number
	/** Refinement stops once an interval is no wider than this t span. Default 0.01. */
	minPoseSpacing?: number
	/** Positive gaps at or below this distance (mm) trigger refinement. Default 0.25. */
	nearContact?: number
	/** Maximum bisection depth per interval. Default 12. */
	maxRefinementDepth?: number
	/** Coordinate frame in which reported measurements are expressed. Default identity. */
	partFrame?: FrameOptions | LocalFrameBase
	/** Numerical contact tolerance (mm). Default `max(1e-9, diagonal * 1e-9)`. */
	contactTolerance?: number
	/** Diagnostic mode for automatic findings. Default `'auto'`. */
	diagnostics?: DiagnosticMode
}

export interface AssemblyPoseReport {
	t: number
	kind: 'translation' | 'rotation'
	translation?: V3
	axis?: V3
	origin?: V3
	angleRadians?: number
}

export interface AssemblyWitness {
	movingPartFrame: V3
	fixedPartFrame: V3
	movingBuildFrame: V3
	fixedBuildFrame: V3
}

export interface AssemblyContact {
	classification: 'clear' | 'intentional' | 'collision'
	obstacleId: string
	zoneId?: string
	zoneLabel?: string
	poseT: number
	pose: AssemblyPoseReport
	toleranceExtreme: AssemblyToleranceExtreme
	/** Signed minimum gap in mm: positive clear, negative interference depth. */
	measuredGapMm: number
	signedSeparationMm: number
	witness: AssemblyWitness
}

export interface AssemblyUnresolvedInterval {
	fromT: number
	toT: number
	obstacleIds: string[]
	toleranceExtreme: AssemblyToleranceExtreme
	reason: 'sampling-budget' | 'sampling-resolution'
}

export interface AssemblyObstacleReport {
	id: string
	status: 'clear' | 'intentional' | 'collision' | 'unresolved'
	minimumGapMm: number | null
	collisions: number
	intentionalInterferences: number
	unresolvedIntervals: number
}

export interface AssemblySamplingReport {
	initialSamples: number
	/** Number of distinct path parameters evaluated after refinement. */
	samples: number
	/** Pose evaluations used (each evaluated pose checks every obstacle). */
	evaluations: number
	budget: number
	/** Largest t gap between adjacent evaluated poses. */
	poseSpacing: number
	/** Largest moving-part displacement between adjacent sampled poses (mm). */
	uncertaintyMm: number
}

export interface AssemblyCheckReport {
	ok: boolean
	status: 'clear' | 'collision' | 'unresolved'
	pathKind: 'translation' | 'rotation'
	partFrame: {
		origin: V3
		xAxis: V3
		yAxis: V3
		zAxis: V3
		handedness: 1 | -1
	}
	toleranceExtremes: AssemblyToleranceExtreme[]
	minimumGapMm: number | null
	minimumGap: AssemblyContact | null
	collisions: AssemblyContact[]
	intentionalInterferences: AssemblyContact[]
	obstacles: AssemblyObstacleReport[]
	unresolvedIntervals: AssemblyUnresolvedInterval[]
	poseSpacing: number
	uncertaintyMm: number
	sampling: AssemblySamplingReport
	message: string
}

// ---------------------------------------------------------------------------
// Mesh preparation and tolerance extremes
// ---------------------------------------------------------------------------

interface PreparedShape {
	vertices: V3[]
	faces: readonly (readonly [number, number, number])[]
	faceComponents: readonly number[]
	componentVertexIndices: readonly (readonly number[])[]
	bvh: Bvh
}

interface Tri {
	a: V3
	b: V3
	c: V3
	min: V3
	max: V3
	centroid: V3
	component: number
}

interface BvhNode {
	min: V3
	max: V3
	left: number
	right: number
	start: number
	end: number
}

interface Bvh {
	orderedTris: Tri[]
	nodes: BvhNode[]
	root: number
}

interface NormalizedPart {
	id: string
	mesh: AMesh
	tolerance: number
	pressFit?: { id: string; label?: string }
	pressZones: readonly { id: string; label?: string; min: V3; max: V3 }[]
}

function partTolerance(part: AssemblyPart, fallback: number): number {
	const value = part.tolerance ?? fallback
	if (typeof value !== 'number' || !Number.isFinite(value))
		throw new Error(`assembly check: tolerance must be a finite number, got ${String(value)}`)
	if (value < 0) throw new Error(`assembly check: tolerance must not be negative, got ${value}`)
	return value
}

function normalizeZone(
	zone: AssemblyPressZone,
	owner: string,
	index: number
): { id: string; label?: string; min: V3; max: V3 } {
	const min = parseV3(zone.min, `${owner} press zone ${index} min`)
	const max = parseV3(zone.max, `${owner} press zone ${index} max`)
	for (let i = 0; i < 3; i++) {
		if (min[i] > max[i])
			throw new Error(
				`assembly check: ${owner} press zone ${index} min must not exceed max on axis ${i}`
			)
	}
	return {
		id: zone.id ?? `zone-${index}`,
		...(zone.label ? { label: zone.label } : {}),
		min,
		max,
	}
}

function normalizePart(
	part: AssemblyPart,
	fallbackTolerance: number,
	defaultId: string
): NormalizedPart {
	if (!part || typeof part !== 'object')
		throw new Error(`assembly check: ${defaultId} must be a part object`)
	const id = part.id ?? defaultId
	if (typeof id !== 'string' || id === '')
		throw new Error(`assembly check: ${defaultId} id must be a non-empty string`)
	if (!part.mesh || !Array.isArray(part.mesh.vectors) || !Array.isArray(part.mesh.faces))
		throw new Error(`assembly check: part "${id}" must have a mesh with vectors and faces`)
	const tolerance = partTolerance(part, fallbackTolerance)
	let pressFit: { id: string; label?: string } | undefined
	if (part.pressFit) {
		const cfg = typeof part.pressFit === 'object' ? part.pressFit : {}
		pressFit = { id: cfg.id ?? `${id}:press`, ...(cfg.label ? { label: cfg.label } : {}) }
	}
	const pressZones = (part.pressZones ?? []).map((zone, i) => normalizeZone(zone, id, i))
	return { id, mesh: part.mesh, tolerance, pressFit, pressZones }
}

function verticesWithOffset(mesh: AMesh, delta: number): V3[] {
	const raw: V3[] = []
	for (const v of mesh.vectors) {
		const p = parseV3(v as unknown as Vec3Input, 'mesh vertex')
		raw.push(p)
	}
	if (raw.length === 0) throw new Error('assembly check: mesh has no vertices')
	if (delta === 0) return raw
	const normals: V3[] = raw.map(() => [0, 0, 0])
	for (const face of mesh.faces) {
		if (
			!face ||
			face.length !== 3 ||
			face.some((i) => !Number.isInteger(i) || i < 0 || i >= raw.length)
		)
			throw new Error('assembly check: mesh has an invalid face index')
		const a = raw[face[0]!]!
		const b = raw[face[1]!]!
		const c = raw[face[2]!]!
		const n = cross(sub(b, a), sub(c, a))
		for (const idx of face) {
			const sum = normals[idx]!
			sum[0] += n[0]
			sum[1] += n[1]
			sum[2] += n[2]
		}
	}
	return raw.map((p, i) => {
		const n = normals[i]!
		const l = len(n)
		if (!(l > 1e-20)) return p
		const s = delta / l
		return [p[0] + n[0] * s, p[1] + n[1] * s, p[2] + n[2] * s]
	})
}

function makeTriangles(
	vertices: readonly V3[],
	faces: readonly (readonly [number, number, number])[],
	faceComponents?: readonly number[]
): Tri[] {
	const tris: Tri[] = []
	for (let faceIndex = 0; faceIndex < faces.length; faceIndex++) {
		const face = faces[faceIndex]
		if (!face || face.length !== 3)
			throw new Error('assembly check: mesh face must have three indices')
		const a = vertices[face[0]!]
		const b = vertices[face[1]!]
		const c = vertices[face[2]!]
		if (!a || !b || !c) throw new Error('assembly check: mesh face has an invalid index')
		const min: V3 = [
			Math.min(a[0], b[0], c[0]),
			Math.min(a[1], b[1], c[1]),
			Math.min(a[2], b[2], c[2]),
		]
		const max: V3 = [
			Math.max(a[0], b[0], c[0]),
			Math.max(a[1], b[1], c[1]),
			Math.max(a[2], b[2], c[2]),
		]
		tris.push({
			a,
			b,
			c,
			min,
			max,
			centroid: [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3],
			component: faceComponents?.[faceIndex] ?? 0,
		})
	}
	if (tris.length === 0) throw new Error('assembly check: mesh has no triangles')
	return tris
}

function buildBvh(tris: Tri[]): Bvh {
	const ordered = [...tris]
	const nodes: BvhNode[] = []
	const build = (start: number, end: number): number => {
		const min: V3 = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY]
		const max: V3 = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY]
		for (let i = start; i < end; i++) {
			const t = ordered[i]!
			for (let k = 0; k < 3; k++) {
				min[k] = Math.min(min[k]!, t.min[k]!)
				max[k] = Math.max(max[k]!, t.max[k]!)
			}
		}
		const index = nodes.length
		nodes.push({ min, max, left: -1, right: -1, start, end })
		if (end - start <= 4) return index
		const extent: V3 = [max[0] - min[0], max[1] - min[1], max[2] - min[2]]
		const axis =
			extent[0] >= extent[1] && extent[0] >= extent[2] ? 0 : extent[1] >= extent[2] ? 1 : 2
		const slice = ordered.slice(start, end).sort((a, b) => a.centroid[axis] - b.centroid[axis])
		for (let i = 0; i < slice.length; i++) ordered[start + i] = slice[i]!
		const mid = start + Math.floor((end - start) / 2)
		const node = nodes[index]!
		node.left = build(start, mid)
		node.right = build(mid, end)
		return index
	}
	if (ordered.length === 0)
		throw new Error('assembly check: cannot build a hierarchy for an empty mesh')
	const root = build(0, ordered.length)
	return { orderedTris: ordered, nodes, root }
}

function prepareShape(mesh: AMesh, delta: number): PreparedShape {
	const faces = mesh.faces.map((face, i) => {
		if (!face || face.length !== 3 || face.some((idx) => !Number.isInteger(idx) || idx < 0))
			throw new Error(`assembly check: mesh face ${i} is invalid`)
		return [face[0], face[1], face[2]] as [number, number, number]
	})
	const vertices = verticesWithOffset(mesh, delta)
	const parent = Array.from({ length: vertices.length }, (_, i) => i)
	const find = (start: number): number => {
		let current = start
		while (parent[current] !== current) {
			parent[current] = parent[parent[current]!]!
			current = parent[current]!
		}
		return current
	}
	const union = (a: number, b: number) => {
		const rootA = find(a)
		const rootB = find(b)
		if (rootA !== rootB) parent[rootB] = rootA
	}
	for (const face of faces) {
		union(face[0]!, face[1]!)
		union(face[1]!, face[2]!)
	}
	const rootToComponent = new Map<number, number>()
	const faceComponents = faces.map((face) => {
		const root = find(face[0]!)
		let component = rootToComponent.get(root)
		if (component === undefined) {
			component = rootToComponent.size
			rootToComponent.set(root, component)
		}
		return component
	})
	const componentVertexSets = Array.from({ length: rootToComponent.size }, () => new Set<number>())
	for (let faceIndex = 0; faceIndex < faces.length; faceIndex++) {
		const component = faceComponents[faceIndex]!
		for (const idx of faces[faceIndex]!) componentVertexSets[component]!.add(idx)
	}
	const componentVertexIndices = componentVertexSets.map((set) => [...set])
	return {
		vertices,
		faces,
		faceComponents,
		componentVertexIndices,
		bvh: buildBvh(makeTriangles(vertices, faces, faceComponents)),
	}
}

function preparePlaced(moving: PreparedShape, apply: (p: V3) => V3): PreparedShape {
	const vertices = moving.vertices.map(apply)
	return {
		vertices,
		faces: moving.faces,
		faceComponents: moving.faceComponents,
		componentVertexIndices: moving.componentVertexIndices,
		bvh: buildBvh(makeTriangles(vertices, moving.faces, moving.faceComponents)),
	}
}

// ---------------------------------------------------------------------------
// Bounding-volume hierarchy distance, interference and containment
// ---------------------------------------------------------------------------

function aabbDistanceSq(
	minA: readonly number[],
	maxA: readonly number[],
	minB: readonly number[],
	maxB: readonly number[]
): number {
	let total = 0
	for (let i = 0; i < 3; i++) {
		const sep = Math.max(0, Math.max(minA[i]!, minB[i]!) - Math.min(maxA[i]!, maxB[i]!))
		total += sep * sep
	}
	return total
}

function aabbSeparated(
	minA: readonly number[],
	maxA: readonly number[],
	minB: readonly number[],
	maxB: readonly number[]
): boolean {
	for (let i = 0; i < 3; i++) if (maxA[i]! < minB[i]! || maxB[i]! < minA[i]!) return true
	return false
}

function closestPointOnTriangle(p: V3, a: V3, b: V3, c: V3): { point: V3; distSq: number } {
	const ab = sub(b, a)
	const ac = sub(c, a)
	const ap = sub(p, a)
	const d1 = dot(ab, ap)
	const d2 = dot(ac, ap)
	if (d1 <= 0 && d2 <= 0) return { point: a, distSq: dot(sub(p, a), sub(p, a)) }
	const bp = sub(p, b)
	const d3 = dot(ab, bp)
	const d4 = dot(ac, bp)
	if (d3 >= 0 && d4 <= d3) return { point: b, distSq: dot(sub(p, b), sub(p, b)) }
	const vc = d1 * d4 - d3 * d2
	if (vc <= 0 && d1 >= 0 && d3 <= 0) {
		const v = d1 / (d1 - d3)
		const point = add(a, scale(ab, v))
		return { point, distSq: dot(sub(p, point), sub(p, point)) }
	}
	const cp = sub(p, c)
	const d5 = dot(ab, cp)
	const d6 = dot(ac, cp)
	if (d6 >= 0 && d5 <= d6) return { point: c, distSq: dot(sub(p, c), sub(p, c)) }
	const vb = d5 * d2 - d1 * d6
	if (vb <= 0 && d2 >= 0 && d6 <= 0) {
		const w = d2 / (d2 - d6)
		const point = add(a, scale(ac, w))
		return { point, distSq: dot(sub(p, point), sub(p, point)) }
	}
	const va = d3 * d6 - d5 * d4
	if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
		const w = (d4 - d3) / (d4 - d3 + (d5 - d6))
		const point = add(b, scale(sub(c, b), w))
		return { point, distSq: dot(sub(p, point), sub(p, point)) }
	}
	const denom = 1 / (va + vb + vc)
	const v = vb * denom
	const w = vc * denom
	const point = add(a, add(scale(ab, v), scale(ac, w)))
	return { point, distSq: dot(sub(p, point), sub(p, point)) }
}

function closestPointsSegments(p1: V3, q1: V3, p2: V3, q2: V3): { p1: V3; p2: V3; distSq: number } {
	const d1 = sub(q1, p1)
	const d2 = sub(q2, p2)
	const r = sub(p1, p2)
	const a = dot(d1, d1)
	const e = dot(d2, d2)
	const f = dot(d2, r)
	let s = 0
	let t = 0
	if (a <= 1e-20 && e <= 1e-20) {
		// Both segments are points.
	} else if (a <= 1e-20) {
		t = Math.min(1, Math.max(0, f / e))
	} else {
		const c = dot(d1, r)
		if (e <= 1e-20) {
			s = Math.min(1, Math.max(0, -c / a))
		} else {
			const b = dot(d1, d2)
			const denom = a * e - b * b
			s = denom > 1e-20 ? Math.min(1, Math.max(0, (b * f - c * e) / denom)) : 0
			t = (b * s + f) / e
			if (t < 0) {
				t = 0
				s = Math.min(1, Math.max(0, -c / a))
			} else if (t > 1) {
				t = 1
				s = Math.min(1, Math.max(0, (b - c) / a))
			}
		}
	}
	const c1 = add(p1, scale(d1, s))
	const c2 = add(p2, scale(d2, t))
	return { p1: c1, p2: c2, distSq: dot(sub(c1, c2), sub(c1, c2)) }
}

function segmentTriangleHit(p0: V3, p1: V3, t0: V3, t1: V3, t2: V3): V3 | null {
	const dir = sub(p1, p0)
	const e1 = sub(t1, t0)
	const e2 = sub(t2, t0)
	const pv = cross(dir, e2)
	const det = dot(e1, pv)
	if (Math.abs(det) < 1e-14) return null
	const inv = 1 / det
	const tv = sub(p0, t0)
	const u = dot(tv, pv) * inv
	if (u < -1e-9 || u > 1 + 1e-9) return null
	const qv = cross(tv, e1)
	const v = dot(dir, qv) * inv
	if (v < -1e-9 || u + v > 1 + 1e-9) return null
	const t = dot(e2, qv) * inv
	if (t < -1e-9 || t > 1 + 1e-9) return null
	return add(p0, scale(dir, t))
}

function trianglesIntersect(
	A: readonly [V3, V3, V3],
	B: readonly [V3, V3, V3],
	tol: number
): boolean {
	const vectors = [A[0], A[1], A[2], B[0], B[1], B[2]] as unknown as Parameters<
		typeof trianglesCollide
	>[2]
	return trianglesCollide([0, 1, 2], [3, 4, 5], vectors, tol)
}

function trianglePenetrationDepth(A: readonly [V3, V3, V3], B: readonly [V3, V3, V3]): number {
	const axes: V3[] = []
	for (const tri of [A, B]) {
		const n = cross(sub(tri[1], tri[0]), sub(tri[2], tri[0]))
		if (len(n) > 1e-20) axes.push(normalize(n, 'triangle normal'))
	}
	const edges = (tri: readonly [V3, V3, V3]): V3[] => [
		sub(tri[1], tri[0]),
		sub(tri[2], tri[1]),
		sub(tri[0], tri[2]),
	]
	for (const ea of edges(A)) {
		for (const eb of edges(B)) {
			const n = cross(ea, eb)
			if (len(n) > 1e-20) axes.push(normalize(n, 'edge cross'))
		}
	}
	let minOverlap = Number.POSITIVE_INFINITY
	for (const axis of axes) {
		const project = (tri: readonly [V3, V3, V3]): [number, number] => {
			const p0 = dot(tri[0], axis)
			const p1 = dot(tri[1], axis)
			const p2 = dot(tri[2], axis)
			return [Math.min(p0, p1, p2), Math.max(p0, p1, p2)]
		}
		const [minA, maxA] = project(A)
		const [minB, maxB] = project(B)
		const overlap = Math.min(maxA, maxB) - Math.max(minA, minB)
		if (overlap <= 1e-12) return 0
		minOverlap = Math.min(minOverlap, overlap)
	}
	return Number.isFinite(minOverlap) ? minOverlap : 0
}

function collisionWitness(A: readonly [V3, V3, V3], B: readonly [V3, V3, V3]): { a: V3; b: V3 } {
	const edgeHits = (from: readonly [V3, V3, V3], to: readonly [V3, V3, V3]): V3 | null => {
		for (let i = 0; i < 3; i++) {
			const hit = segmentTriangleHit(from[i]!, from[(i + 1) % 3]!, to[0], to[1], to[2])
			if (hit) return hit
		}
		return null
	}
	const hit = edgeHits(A, B) ?? edgeHits(B, A)
	if (hit) return { a: hit, b: hit }
	// Coplanar overlap: use the average of the triangle centroids, which lies
	// inside the overlapping region for typical crossing faces.
	const ca = scale(add(add(A[0], A[1]), A[2]), 1 / 3)
	const cb = scale(add(add(B[0], B[1]), B[2]), 1 / 3)
	return { a: ca, b: cb }
}

/**
 * Penetration estimate for solids whose surfaces cross without any vertex
 * containment. Project both solids onto the colliding face normals and take
 * the smallest overlap; crossing boxes therefore report their real overlap
 * depth instead of a near-zero triangle pair value.
 */
function solidProjectionDepth(
	movingVertices: readonly V3[],
	obstacleVertices: readonly V3[],
	axes: readonly V3[]
): number {
	let minOverlap = Number.POSITIVE_INFINITY
	const project = (vertices: readonly V3[], axis: V3): [number, number] => {
		let lo = Number.POSITIVE_INFINITY
		let hi = Number.NEGATIVE_INFINITY
		for (const p of vertices) {
			const value = dot(p, axis)
			if (value < lo) lo = value
			if (value > hi) hi = value
		}
		return [lo, hi]
	}
	for (const axis of axes) {
		const [minA, maxA] = project(movingVertices, axis)
		const [minB, maxB] = project(obstacleVertices, axis)
		const overlap = Math.min(maxA, maxB) - Math.max(minA, minB)
		minOverlap = Math.min(minOverlap, Math.max(0, overlap))
	}
	return Number.isFinite(minOverlap) ? minOverlap : 0
}

interface TriMeasure {
	colliding: boolean
	distSq: number
	depth: number
	movingPoint: V3
	fixedPoint: V3
}

function measureTrianglePair(A: Tri, B: Tri, tol: number): TriMeasure {
	const a: [V3, V3, V3] = [A.a, A.b, A.c]
	const b: [V3, V3, V3] = [B.a, B.b, B.c]
	if (trianglesIntersect(a, b, tol)) {
		const depth = Math.max(trianglePenetrationDepth(a, b), tol)
		const w = collisionWitness(a, b)
		return { colliding: true, distSq: 0, depth, movingPoint: w.a, fixedPoint: w.b }
	}
	let bestDistSq = Number.POSITIVE_INFINITY
	let bestMoving: V3 = A.a
	let bestFixed: V3 = B.a
	const consider = (mp: V3, fp: V3, distSq: number) => {
		if (distSq < bestDistSq) {
			bestDistSq = distSq
			bestMoving = mp
			bestFixed = fp
		}
	}
	for (const p of [A.a, A.b, A.c]) {
		const c = closestPointOnTriangle(p, B.a, B.b, B.c)
		consider(p, c.point, c.distSq)
	}
	for (const p of [B.a, B.b, B.c]) {
		const c = closestPointOnTriangle(p, A.a, A.b, A.c)
		consider(c.point, p, c.distSq)
	}
	const ea: [V3, V3][] = [
		[A.a, A.b],
		[A.b, A.c],
		[A.c, A.a],
	]
	const eb: [V3, V3][] = [
		[B.a, B.b],
		[B.b, B.c],
		[B.c, B.a],
	]
	for (const [p1, q1] of ea) {
		for (const [p2, q2] of eb) {
			const c = closestPointsSegments(p1, q1, p2, q2)
			consider(c.p1, c.p2, c.distSq)
		}
	}
	return {
		colliding: false,
		distSq: bestDistSq,
		depth: 0,
		movingPoint: bestMoving,
		fixedPoint: bestFixed,
	}
}

const RAY_DIRECTION: V3 = normalize([0.1928341, 0.5543127, 0.8099831], 'ray direction')

function pointInsideMesh(p: V3, bvh: Bvh): boolean {
	let hits = 0
	for (const tri of bvh.orderedTris) {
		const e1 = sub(tri.b, tri.a)
		const e2 = sub(tri.c, tri.a)
		const pv = cross(RAY_DIRECTION, e2)
		const det = dot(e1, pv)
		if (Math.abs(det) < 1e-14) continue
		const inv = 1 / det
		const tv = sub(p, tri.a)
		const u = dot(tv, pv) * inv
		if (u < 0 || u > 1) continue
		const qv = cross(tv, e1)
		const v = dot(RAY_DIRECTION, qv) * inv
		if (v < 0 || u + v > 1) continue
		const t = dot(e2, qv) * inv
		if (t > 1e-9) hits++
	}
	return hits % 2 === 1
}

function nearestPointOnBvh(p: V3, shape: PreparedShape): { point: V3; distSq: number } {
	let bestDistSq = Number.POSITIVE_INFINITY
	let bestPoint: V3 = shape.vertices[0]!
	const visit = (nodeIndex: number) => {
		const node = shape.bvh.nodes[nodeIndex]!
		const boundSq = aabbDistanceSq([p[0], p[1], p[2]], [p[0], p[1], p[2]], node.min, node.max)
		if (boundSq >= bestDistSq) return
		if (node.left < 0) {
			for (let i = node.start; i < node.end; i++) {
				const tri = shape.bvh.orderedTris[i]!
				const c = closestPointOnTriangle(p, tri.a, tri.b, tri.c)
				if (c.distSq < bestDistSq) {
					bestDistSq = c.distSq
					bestPoint = c.point
				}
			}
			return
		}
		visit(node.left)
		visit(node.right)
	}
	visit(shape.bvh.root)
	return { point: bestPoint, distSq: bestDistSq }
}

interface Separation {
	signedDistance: number
	movingPoint: V3
	fixedPoint: V3
}

function meshSeparation(moving: PreparedShape, obstacle: PreparedShape, tol: number): Separation {
	let deepest = 0
	let deepMoving: V3 | null = null
	let deepFixed: V3 | null = null
	let bestDistSq = Number.POSITIVE_INFINITY
	let bestMoving: V3 | null = null
	let bestFixed: V3 | null = null
	// Keep each crossing's witness with its component pair, not the union of hits.
	const crossings = new Map<string, { movingId: number; fixedId: number; hit: TriMeasure }>()

	const movingNode = moving.bvh.nodes[moving.bvh.root]!
	const obstacleNode = obstacle.bvh.nodes[obstacle.bvh.root]!
	const boundsOverlap = !aabbSeparated(
		movingNode.min,
		movingNode.max,
		obstacleNode.min,
		obstacleNode.max
	)

	if (boundsOverlap) {
		// Containment: a solid can sit inside another without crossing surfaces.
		for (const p of moving.vertices) {
			if (
				p[0] < obstacleNode.min[0] ||
				p[0] > obstacleNode.max[0] ||
				p[1] < obstacleNode.min[1] ||
				p[1] > obstacleNode.max[1] ||
				p[2] < obstacleNode.min[2] ||
				p[2] > obstacleNode.max[2]
			)
				continue
			if (!pointInsideMesh(p, obstacle.bvh)) continue
			const nearest = nearestPointOnBvh(p, obstacle)
			const depth = Math.sqrt(nearest.distSq)
			if (depth > tol && depth > deepest) {
				deepest = depth
				deepMoving = p
				deepFixed = nearest.point
			}
		}
		for (const p of obstacle.vertices) {
			if (
				p[0] < movingNode.min[0] ||
				p[0] > movingNode.max[0] ||
				p[1] < movingNode.min[1] ||
				p[1] > movingNode.max[1] ||
				p[2] < movingNode.min[2] ||
				p[2] > movingNode.max[2]
			)
				continue
			if (!pointInsideMesh(p, moving.bvh)) continue
			const nearest = nearestPointOnBvh(p, moving)
			const depth = Math.sqrt(nearest.distSq)
			if (depth > tol && depth > deepest) {
				deepest = depth
				deepMoving = nearest.point
				deepFixed = p
			}
		}
	}

	const visit = (naIndex: number, nbIndex: number) => {
		const na = moving.bvh.nodes[naIndex]!
		const nb = obstacle.bvh.nodes[nbIndex]!
		const separated = aabbSeparated(na.min, na.max, nb.min, nb.max)
		if ((deepest > 0 || crossings.size > 0) && separated) return
		if (crossings.size === 0 && deepest === 0 && bestDistSq < Number.POSITIVE_INFINITY) {
			const boundSq = aabbDistanceSq(na.min, na.max, nb.min, nb.max)
			if (boundSq >= bestDistSq) return
		}
		if (na.left < 0 && nb.left < 0) {
			for (let i = na.start; i < na.end; i++) {
				const ta = moving.bvh.orderedTris[i]!
				for (let j = nb.start; j < nb.end; j++) {
					const tb = obstacle.bvh.orderedTris[j]!
					const m = measureTrianglePair(ta, tb, tol)
					if (m.colliding) {
						const key = `${ta.component}:${tb.component}`
						const previous = crossings.get(key)
						if (!previous || m.depth > previous.hit.depth)
							crossings.set(key, { movingId: ta.component, fixedId: tb.component, hit: m })
					} else if (crossings.size === 0 && deepest === 0 && m.distSq < bestDistSq) {
						bestDistSq = m.distSq
						bestMoving = m.movingPoint
						bestFixed = m.fixedPoint
					}
				}
			}
			return
		}
		if (na.left < 0) {
			visit(naIndex, nb.left)
			visit(naIndex, nb.right)
			return
		}
		if (nb.left < 0) {
			visit(na.left, nbIndex)
			visit(na.right, nbIndex)
			return
		}
		const extentA = Math.max(na.max[0] - na.min[0], na.max[1] - na.min[1], na.max[2] - na.min[2])
		const extentB = Math.max(nb.max[0] - nb.min[0], nb.max[1] - nb.min[1], nb.max[2] - nb.min[2])
		if (extentA >= extentB) {
			visit(na.left, nbIndex)
			visit(na.right, nbIndex)
		} else {
			visit(naIndex, nb.left)
			visit(naIndex, nb.right)
		}
	}
	visit(moving.bvh.root, obstacle.bvh.root)

	const componentVertices = (shape: PreparedShape, id: number) =>
		shape.componentVertexIndices[id]!.map((index) => shape.vertices[index]!)

	const componentAxes = (shape: PreparedShape, id: number): V3[] => {
		const axes: V3[] = []
		const keys = new Set<string>()
		for (let faceIndex = 0; faceIndex < shape.faces.length; faceIndex++) {
			if (shape.faceComponents[faceIndex] !== id) continue
			const face = shape.faces[faceIndex]!
			const a = shape.vertices[face[0]!]!
			const b = shape.vertices[face[1]!]!
			const c = shape.vertices[face[2]!]!
			const normal = cross(sub(b, a), sub(c, a))
			const l = len(normal)
			if (!(l > 1e-20)) continue
			const axis: V3 = [normal[0] / l, normal[1] / l, normal[2] / l]
			const key = axis.map((value) => Math.round(value * 1e6)).join(',')
			if (keys.has(key)) continue
			keys.add(key)
			axes.push(axis)
		}
		return axes
	}

	for (const { movingId, fixedId, hit } of crossings.values()) {
		const projectionDepth = solidProjectionDepth(
			componentVertices(moving, movingId),
			componentVertices(obstacle, fixedId),
			[...componentAxes(moving, movingId), ...componentAxes(obstacle, fixedId)]
		)
		const depth = projectionDepth > tol ? projectionDepth : hit.depth
		if (depth > deepest) {
			deepest = depth
			deepMoving = hit.movingPoint
			deepFixed = hit.fixedPoint
		}
	}
	if (deepMoving && deepFixed)
		return { signedDistance: -deepest, movingPoint: deepMoving, fixedPoint: deepFixed }
	if (bestMoving && bestFixed)
		return { signedDistance: Math.sqrt(bestDistSq), movingPoint: bestMoving, fixedPoint: bestFixed }
	const fallback = moving.vertices[0]!
	return {
		signedDistance: Number.POSITIVE_INFINITY,
		movingPoint: fallback,
		fixedPoint: obstacle.vertices[0]!,
	}
}

// ---------------------------------------------------------------------------
// Path, pose and public entry point
// ---------------------------------------------------------------------------

interface ResolvedPath {
	kind: 'translation' | 'rotation'
	poseAt(t: number): AssemblyPoseReport
	applyAt(t: number, p: V3): V3
	/** Conservative AABB of every vertex along the path interval [a, b]. */
	sweptBounds(vertices: readonly V3[], a: number, b: number): { min: V3; max: V3 }
	/** Path motion between poses a and b (mm for translations, radians for rotations). */
	motionBetween(a: number, b: number): number
}

function resolvePath(path: AssemblyPath): ResolvedPath {
	if (!path || typeof path !== 'object')
		throw new Error('assembly check: path must describe a translation or rotation')
	if (
		path.kind === 'slide' ||
		path.kind === 'sliding' ||
		path.kind === 'insert' ||
		path.kind === 'insertion' ||
		path.kind === 'translate' ||
		path.kind === 'translation'
	) {
		const from = parseV3(path.from, 'path.from')
		const to = parseV3(path.to, 'path.to')
		const applyAt = (t: number, p: V3): V3 => [
			p[0] + from[0] + (to[0] - from[0]) * t,
			p[1] + from[1] + (to[1] - from[1]) * t,
			p[2] + from[2] + (to[2] - from[2]) * t,
		]
		const distance = len(sub(to, from))
		return {
			kind: 'translation',
			poseAt: (t) => ({
				t,
				kind: 'translation',
				translation: [
					from[0] + (to[0] - from[0]) * t,
					from[1] + (to[1] - from[1]) * t,
					from[2] + (to[2] - from[2]) * t,
				],
			}),
			applyAt,
			sweptBounds: (vertices, a, b) => {
				const min: V3 = [
					Number.POSITIVE_INFINITY,
					Number.POSITIVE_INFINITY,
					Number.POSITIVE_INFINITY,
				]
				const max: V3 = [
					Number.NEGATIVE_INFINITY,
					Number.NEGATIVE_INFINITY,
					Number.NEGATIVE_INFINITY,
				]
				for (const p of vertices) {
					const pa = applyAt(a, p)
					const pb = applyAt(b, p)
					for (let k = 0; k < 3; k++) {
						min[k] = Math.min(min[k]!, pa[k]!, pb[k]!)
						max[k] = Math.max(max[k]!, pa[k]!, pb[k]!)
					}
				}
				return { min, max }
			},
			motionBetween: (a, b) => distance * Math.abs(b - a),
		}
	}
	if (path.kind === 'rotate' || path.kind === 'rotation') {
		const axis = normalize(parseV3(path.axis, 'path.axis'), 'path.axis')
		const origin =
			path.origin === undefined ? ([0, 0, 0] as V3) : parseV3(path.origin, 'path.origin')
		if (typeof path.fromAngle !== 'number' || !Number.isFinite(path.fromAngle))
			throw new Error('assembly check: path.fromAngle must be a finite number (radians)')
		if (typeof path.toAngle !== 'number' || !Number.isFinite(path.toAngle))
			throw new Error('assembly check: path.toAngle must be a finite number (radians)')
		const angleAt = (t: number) => path.fromAngle + (path.toAngle - path.fromAngle) * t
		const sweep = Math.abs(path.toAngle - path.fromAngle)
		return {
			kind: 'rotation',
			poseAt: (t) => ({
				t,
				kind: 'rotation',
				axis,
				origin,
				angleRadians: angleAt(t),
			}),
			applyAt: (t, p) => rotateAroundAxis(p, axis, angleAt(t), origin),
			sweptBounds: (vertices, a, b) =>
				rotationSweptBounds(vertices, axis, origin, angleAt(a), angleAt(b)),
			motionBetween: (a, b) => sweep * Math.abs(b - a),
		}
	}
	throw new Error(
		`assembly check: unknown path kind "${String((path as { kind?: unknown }).kind)}" (expected slide/insert/translate or rotate/rotation)`
	)
}

interface NormalizedOptions {
	moving: NormalizedPart
	obstacles: NormalizedPart[]
	path: ResolvedPath
	tolerance: number
	samples: number
	samplingBudget: number
	minPoseSpacing: number
	nearContact: number
	maxRefinementDepth: number
	partFrame: LocalFrameBase
	contactTolerance?: number
	diagnostics: DiagnosticMode
}

function normalizeOptions(options: AssemblyCheckOptions): NormalizedOptions {
	if (!options || typeof options !== 'object')
		throw new Error('assembly check: options must be an object')
	const diagnostics = normalizeDiagnosticMode(options.diagnostics)
	if (!options.moving) throw new Error('assembly check: moving part is required')
	if (!options.obstacles?.length)
		throw new Error('assembly check: obstacles must list at least one fixed part')
	const tolerance = options.tolerance ?? 0
	if (typeof tolerance !== 'number' || !Number.isFinite(tolerance))
		throw new Error('assembly check: tolerance must be a finite number')
	if (tolerance < 0) throw new Error('assembly check: tolerance must not be negative')
	const moving = normalizePart(options.moving, tolerance, 'moving')
	const obstacles = options.obstacles.map((part, i) =>
		normalizePart(part, tolerance, `obstacle-${i}`)
	)
	const ids = new Set<string>()
	for (const part of obstacles) {
		if (ids.has(part.id)) throw new Error(`assembly check: duplicate obstacle id "${part.id}"`)
		ids.add(part.id)
	}
	const samples = options.samples ?? 16
	if (!Number.isInteger(samples) || samples < 1)
		throw new Error(`assembly check: samples must be a positive integer (got ${samples})`)
	const samplingBudget = options.samplingBudget ?? 2048
	if (!Number.isInteger(samplingBudget) || samplingBudget < 1)
		throw new Error(
			`assembly check: samplingBudget must be a positive integer (got ${samplingBudget})`
		)
	const minPoseSpacing = options.minPoseSpacing ?? 0.01
	if (!(minPoseSpacing > 0 && minPoseSpacing <= 1) || !Number.isFinite(minPoseSpacing))
		throw new Error(`assembly check: minPoseSpacing must be in (0, 1] (got ${minPoseSpacing})`)
	const nearContact = options.nearContact ?? 0.25
	if (typeof nearContact !== 'number' || !Number.isFinite(nearContact) || nearContact < 0)
		throw new Error('assembly check: nearContact must be a non-negative finite number')
	const maxRefinementDepth = options.maxRefinementDepth ?? 12
	if (!Number.isInteger(maxRefinementDepth) || maxRefinementDepth < 0)
		throw new Error(
			`assembly check: maxRefinementDepth must be a non-negative integer (got ${maxRefinementDepth})`
		)
	const partFrame =
		options.partFrame === undefined
			? frameBase()
			: options.partFrame instanceof LocalFrameBase
				? options.partFrame
				: frameBase(options.partFrame)
	const contactTolerance = options.contactTolerance
	if (
		contactTolerance !== undefined &&
		(typeof contactTolerance !== 'number' ||
			!Number.isFinite(contactTolerance) ||
			contactTolerance <= 0)
	)
		throw new Error('assembly check: contactTolerance must be a positive finite number')
	return {
		moving,
		obstacles,
		path: resolvePath(options.path),
		tolerance,
		samples,
		samplingBudget,
		minPoseSpacing,
		nearContact,
		maxRefinementDepth,
		partFrame,
		contactTolerance,
		diagnostics,
	}
}

function extremeList(tolerances: readonly number[]): AssemblyToleranceExtreme[] {
	return tolerances.some((t) => t > 0) ? ['min', 'nominal', 'max'] : ['nominal']
}

function offsetFor(extreme: AssemblyToleranceExtreme, tolerance: number): number {
	if (extreme === 'min') return -tolerance
	if (extreme === 'max') return tolerance
	return 0
}

function frameReport(frame: LocalFrameBase): AssemblyCheckReport['partFrame'] {
	return {
		origin: [frame.origin[0]!, frame.origin[1]!, frame.origin[2]!],
		xAxis: [frame.xAxis[0]!, frame.xAxis[1]!, frame.xAxis[2]!],
		yAxis: [frame.yAxis[0]!, frame.yAxis[1]!, frame.yAxis[2]!],
		zAxis: [frame.zAxis[0]!, frame.zAxis[1]!, frame.zAxis[2]!],
		handedness: frame.handedness,
	}
}

function pointInZone(p: V3, zone: { min: V3; max: V3 }): boolean {
	const eps = 1e-9
	for (let i = 0; i < 3; i++)
		if (p[i]! < zone.min[i]! - eps || p[i]! > zone.max[i]! + eps) return false
	return true
}

interface Observation {
	t: number
	extreme: AssemblyToleranceExtreme
	obstacleId: string
	signedDistance: number
	movingPoint: V3
	fixedPoint: V3
	classification: 'clear' | 'intentional' | 'collision'
	zoneId?: string
	zoneLabel?: string
}

interface ExtremeRuntime {
	extreme: AssemblyToleranceExtreme
	moving: PreparedShape
	obstacles: { part: NormalizedPart; shape: PreparedShape }[]
	cache: Map<number, Observation[]>
}

/**
 * Check an assembly along an insertion, sliding or rotation path.
 *
 * The moving part and obstacles are traversed as triangle bounding
 * hierarchies at coarse sampled poses and, when any tolerance is non-zero,
 * at both tolerance extremes (`min` and `max`, plus `nominal`). Intervals
 * whose endpoint gaps are within `nearContact` (and coarse intervals whose
 * swept bounds approach an obstacle) are refined by bisection up to the
 * pose-spacing limit. Interference whose witness lies in a declared press
 * zone (or a `pressFit` obstacle) is classified as intentional; all other
 * interference is a collision. If the sampling budget is exhausted while an
 * interval still needs refinement, the interval is reported as unresolved
 * and the report is not clear.
 */
export function checkAssemblyPath(options: AssemblyCheckOptions): AssemblyCheckReport {
	const opts = normalizeOptions(options)
	const extremes = extremeList([opts.moving.tolerance, ...opts.obstacles.map((o) => o.tolerance)])
	const initialPoses = Array.from({ length: opts.samples + 1 }, (_, i) => i / opts.samples)
	const initialEvaluations = initialPoses.length * extremes.length
	if (opts.samplingBudget < initialEvaluations)
		throw new Error(
			`assembly check: samplingBudget ${opts.samplingBudget} is smaller than the ${initialEvaluations} required for ${opts.samples + 1} initial poses across ${extremes.length} tolerance extreme(s)`
		)

	let evaluations = 0
	const runtimeByExtreme: ExtremeRuntime[] = extremes.map((extreme) => {
		const moving = prepareShape(opts.moving.mesh, offsetFor(extreme, opts.moving.tolerance))
		const obstacles = opts.obstacles.map((part) => ({
			part,
			shape: prepareShape(part.mesh, offsetFor(extreme, part.tolerance)),
		}))
		return { extreme, moving, obstacles, cache: new Map() }
	})

	let contactTolerance = opts.contactTolerance
	if (contactTolerance === undefined) {
		let diagSq = 0
		for (const runtime of runtimeByExtreme) {
			for (const tri of runtime.moving.bvh.orderedTris) {
				const dx = tri.max[0] - tri.min[0]
				const dy = tri.max[1] - tri.min[1]
				const dz = tri.max[2] - tri.min[2]
				diagSq = Math.max(diagSq, dx * dx + dy * dy + dz * dz)
			}
		}
		contactTolerance = Math.max(1e-9, Math.sqrt(diagSq) * 1e-9)
	}
	const tol = contactTolerance

	const evaluatePose = (runtime: ExtremeRuntime, t: number): Observation[] => {
		const existing = runtime.cache.get(t)
		if (existing) return existing
		if (evaluations >= opts.samplingBudget)
			throw new Error('assembly check: internal sampling budget overrun')
		evaluations++
		const placed = preparePlaced(runtime.moving, (p) => opts.path.applyAt(t, p))
		const observations: Observation[] = []
		for (const obstacle of runtime.obstacles) {
			const sep = meshSeparation(placed, obstacle.shape, tol)
			const mid: V3 = [
				(sep.movingPoint[0] + sep.fixedPoint[0]) / 2,
				(sep.movingPoint[1] + sep.fixedPoint[1]) / 2,
				(sep.movingPoint[2] + sep.fixedPoint[2]) / 2,
			]
			let classification: Observation['classification'] = 'clear'
			let zoneId: string | undefined
			let zoneLabel: string | undefined
			if (sep.signedDistance < 0) {
				classification = 'collision'
				const matchingZone = obstacle.part.pressZones.find((zone) => pointInZone(mid, zone))
				if (matchingZone) {
					classification = 'intentional'
					zoneId = matchingZone.id
					zoneLabel = matchingZone.label
				} else if (obstacle.part.pressFit) {
					classification = 'intentional'
					zoneId = obstacle.part.pressFit.id
					zoneLabel = obstacle.part.pressFit.label
				}
			}
			observations.push({
				t,
				extreme: runtime.extreme,
				obstacleId: obstacle.part.id,
				signedDistance: sep.signedDistance,
				movingPoint: sep.movingPoint,
				fixedPoint: sep.fixedPoint,
				classification,
				...(zoneId ? { zoneId } : {}),
				...(zoneLabel ? { zoneLabel } : {}),
			})
		}
		runtime.cache.set(t, observations)
		return observations
	}

	// Initial coarse sampling across every tolerance extreme.
	for (const runtime of runtimeByExtreme) for (const t of initialPoses) evaluatePose(runtime, t)

	const unresolved: AssemblyUnresolvedInterval[] = []
	const unresolvedKeys = new Set<string>()

	const movingCorners = (() => {
		const box = opts.moving.mesh.bbox()
		const min = box.min
		const max = box.max
		const corners: V3[] = []
		for (const x of [min[0]!, max[0]!])
			for (const y of [min[1]!, max[1]!])
				for (const z of [min[2]!, max[2]!]) corners.push([x, y, z])
		return corners
	})()

	const sweptOverlaps = (
		runtime: ExtremeRuntime,
		a: number,
		b: number,
		margin: number
	): string[] => {
		const { min: sweptMin, max: sweptMax } = opts.path.sweptBounds(runtime.moving.vertices, a, b)
		const ids: string[] = []
		for (const obstacle of runtime.obstacles) {
			const root = obstacle.shape.bvh.nodes[obstacle.shape.bvh.root]!
			const expandedMin: V3 = [root.min[0] - margin, root.min[1] - margin, root.min[2] - margin]
			const expandedMax: V3 = [root.max[0] + margin, root.max[1] + margin, root.max[2] + margin]
			if (!aabbSeparated(sweptMin, sweptMax, expandedMin, expandedMax)) ids.push(obstacle.part.id)
		}
		return ids
	}

	const needsRefinement = (obsA: readonly Observation[], obsB: readonly Observation[]): boolean => {
		const mapA = new Map(obsA.map((o) => [o.obstacleId, o]))
		const mapB = new Map(obsB.map((o) => [o.obstacleId, o]))
		for (const [id, a] of mapA) {
			const b = mapB.get(id)
			if (!b) continue
			if (a.signedDistance <= opts.nearContact || b.signedDistance <= opts.nearContact) return true
			if (a.signedDistance <= 0 !== b.signedDistance <= 0) return true
		}
		return false
	}

	const unresolvedObstacleIds = (
		runtime: ExtremeRuntime,
		a: number,
		b: number,
		overlapIds: readonly string[]
	): string[] => {
		const ids = new Set<string>(overlapIds)
		const obsA = runtime.cache.get(a) ?? []
		const obsB = runtime.cache.get(b) ?? []
		const mapA = new Map(obsA.map((o) => [o.obstacleId, o]))
		const mapB = new Map(obsB.map((o) => [o.obstacleId, o]))
		for (const [id, oa] of mapA) {
			const ob = mapB.get(id)
			if (!ob) continue
			if (oa.signedDistance <= opts.nearContact || ob.signedDistance <= opts.nearContact)
				ids.add(id)
		}
		return [...ids].sort()
	}

	const recordUnresolved = (
		runtime: ExtremeRuntime,
		a: number,
		b: number,
		overlapIds: readonly string[]
	) => {
		const obstacleIds = unresolvedObstacleIds(runtime, a, b, overlapIds)
		const entry: AssemblyUnresolvedInterval = {
			fromT: a,
			toT: b,
			obstacleIds,
			toleranceExtreme: runtime.extreme,
			reason: 'sampling-budget',
		}
		const key = `${a}|${b}|${runtime.extreme}|${obstacleIds.join(',')}`
		if (!unresolvedKeys.has(key)) {
			unresolvedKeys.add(key)
			unresolved.push(entry)
		}
	}

	const refineInterval = (runtime: ExtremeRuntime, a: number, b: number, depth: number) => {
		if (opts.path.motionBetween(a, b) <= 1e-12) return
		if (b - a <= opts.minPoseSpacing || depth > opts.maxRefinementDepth) {
			// A conservative swept overlap that remains at the resolution limit
			// may hide a collision narrower than the sampling grid. Keep the
			// interval unresolved instead of declaring it clear, unless contact
			// was already observed inside the interval.
			// nearContact is a refinement trigger, not additional solid thickness.
			const candidates = sweptOverlaps(runtime, a, b, 0)
			if (!candidates.length) return
			const observed = new Set<string>()
			for (const t of [a, b]) {
				for (const o of runtime.cache.get(t)!) {
					if (o.signedDistance <= 0) observed.add(o.obstacleId)
				}
			}
			const obstacleIds = candidates.filter((id) => !observed.has(id)).sort()
			if (obstacleIds.length) {
				unresolved.push({
					fromT: a,
					toT: b,
					obstacleIds,
					toleranceExtreme: runtime.extreme,
					reason: 'sampling-resolution',
				})
			}
			return
		}
		const obsA = runtime.cache.get(a)!
		const obsB = runtime.cache.get(b)!
		const near = needsRefinement(obsA, obsB)
		const overlapIds = sweptOverlaps(runtime, a, b, opts.nearContact)
		if (!near && overlapIds.length === 0) return
		if (evaluations >= opts.samplingBudget) {
			recordUnresolved(runtime, a, b, overlapIds)
			return
		}
		const m = (a + b) / 2
		if (!runtime.cache.has(m)) {
			evaluatePose(runtime, m)
		}
		// Subdivide both halves: a collision can sit between the parent's
		// midpoint and an endpoint even when all sampled gaps exceed
		// nearContact, so each child re-checks its own conservative swept
		// overlap and near-contact endpoints before continuing.
		refineInterval(runtime, a, m, depth + 1)
		refineInterval(runtime, m, b, depth + 1)
	}

	for (const runtime of runtimeByExtreme) {
		for (let i = 0; i + 1 < initialPoses.length; i++) {
			refineInterval(runtime, initialPoses[i]!, initialPoses[i + 1]!, 0)
		}
	}

	// Aggregate observations and measurements.
	const observations: Observation[] = []
	const allT = new Set<number>()
	for (const runtime of runtimeByExtreme) {
		for (const [t, list] of runtime.cache) {
			allT.add(t)
			observations.push(...list)
		}
	}
	const sortedT = [...allT].sort((a, b) => a - b)
	let poseSpacing = 0
	for (let i = 1; i < sortedT.length; i++)
		poseSpacing = Math.max(poseSpacing, sortedT[i]! - sortedT[i - 1]!)
	let uncertaintyMm = 0
	for (let i = 1; i < sortedT.length; i++) {
		const prev = sortedT[i - 1]!
		const cur = sortedT[i]!
		for (const corner of movingCorners) {
			const pA = opts.path.applyAt(prev, corner)
			const pB = opts.path.applyAt(cur, corner)
			uncertaintyMm = Math.max(uncertaintyMm, len(sub(pB, pA)))
		}
	}

	const invFrame = opts.partFrame.inverse()
	const toContact = (obs: Observation): AssemblyContact => {
		const localMoving = invFrame.point(obs.movingPoint)
		const localFixed = invFrame.point(obs.fixedPoint)
		return {
			classification: obs.classification,
			obstacleId: obs.obstacleId,
			...(obs.zoneId ? { zoneId: obs.zoneId } : {}),
			...(obs.zoneLabel ? { zoneLabel: obs.zoneLabel } : {}),
			poseT: obs.t,
			pose: opts.path.poseAt(obs.t),
			toleranceExtreme: obs.extreme,
			measuredGapMm: obs.signedDistance,
			signedSeparationMm: obs.signedDistance,
			witness: {
				movingPartFrame: [localMoving[0], localMoving[1], localMoving[2]],
				fixedPartFrame: [localFixed[0], localFixed[1], localFixed[2]],
				movingBuildFrame: [...obs.movingPoint] as V3,
				fixedBuildFrame: [...obs.fixedPoint] as V3,
			},
		}
	}

	const sortedObservations = [...observations].sort(
		(a, b) =>
			a.signedDistance - b.signedDistance ||
			a.t - b.t ||
			a.obstacleId.localeCompare(b.obstacleId) ||
			a.extreme.localeCompare(b.extreme)
	)
	const minimumObservation = sortedObservations[0]
	const minimumGap = minimumObservation ? toContact(minimumObservation) : null
	const collisions = sortedObservations
		.filter((o) => o.classification === 'collision')
		.map(toContact)
	const intentionalInterferences = sortedObservations
		.filter((o) => o.classification === 'intentional')
		.map(toContact)
	unresolved.sort(
		(a, b) =>
			a.fromT - b.fromT ||
			a.toT - b.toT ||
			a.toleranceExtreme.localeCompare(b.toleranceExtreme) ||
			a.reason.localeCompare(b.reason)
	)

	const obstacles: AssemblyObstacleReport[] = opts.obstacles.map((part) => {
		const own = observations.filter((o) => o.obstacleId === part.id)
		const collisionCount = own.filter((o) => o.classification === 'collision').length
		const intentionalCount = own.filter((o) => o.classification === 'intentional').length
		const unresolvedCount = unresolved.filter((u) => u.obstacleIds.includes(part.id)).length
		const minimum = own.reduce(
			(best, o) => (best === null || o.signedDistance < best ? o.signedDistance : best),
			null as number | null
		)
		const status: AssemblyObstacleReport['status'] =
			collisionCount > 0
				? 'collision'
				: unresolvedCount > 0
					? 'unresolved'
					: intentionalCount > 0
						? 'intentional'
						: 'clear'
		return {
			id: part.id,
			status,
			minimumGapMm: minimum,
			collisions: collisionCount,
			intentionalInterferences: intentionalCount,
			unresolvedIntervals: unresolvedCount,
		}
	})

	const status: AssemblyCheckReport['status'] =
		collisions.length > 0 ? 'collision' : unresolved.length > 0 ? 'unresolved' : 'clear'
	const ok = status === 'clear'
	const sampling: AssemblySamplingReport = {
		initialSamples: opts.samples,
		samples: sortedT.length,
		evaluations,
		budget: opts.samplingBudget,
		poseSpacing,
		uncertaintyMm,
	}
	const minText =
		minimumGap === null
			? 'no measured gap'
			: `${minimumGap.measuredGapMm.toFixed(3)} mm at pose t=${minimumGap.poseT.toFixed(3)} against "${minimumGap.obstacleId}" (${minimumGap.toleranceExtreme})`
	const budgetUnresolvedCount = unresolved.filter((u) => u.reason === 'sampling-budget').length
	const resolutionUnresolvedCount = unresolved.filter(
		(u) => u.reason === 'sampling-resolution'
	).length
	const message = ok
		? `assembly check: clear; minimum gap ${minText}; ${intentionalInterferences.length} intentional interference sample(s); samples ${sampling.samples}, pose spacing ${poseSpacing.toFixed(4)}, uncertainty ${uncertaintyMm.toFixed(3)} mm`
		: status === 'collision'
			? `assembly check: collision; ${collisions.length} colliding sample(s), minimum gap ${minText}; ${unresolved.length} unresolved interval(s); samples ${sampling.samples}, pose spacing ${poseSpacing.toFixed(4)}, uncertainty ${uncertaintyMm.toFixed(3)} mm`
			: `assembly check: unresolved; ${unresolved.length} interval(s) not resolved (${budgetUnresolvedCount} sampling budget, ${resolutionUnresolvedCount} sampling resolution; ${evaluations}/${opts.samplingBudget} evaluations); pose spacing ${poseSpacing.toFixed(4)}, uncertainty ${uncertaintyMm.toFixed(3)} mm`

	const report: AssemblyCheckReport = {
		ok,
		status,
		pathKind: opts.path.kind,
		partFrame: frameReport(opts.partFrame),
		toleranceExtremes: extremes,
		minimumGapMm: minimumGap ? minimumGap.measuredGapMm : null,
		minimumGap,
		collisions,
		intentionalInterferences,
		obstacles,
		unresolvedIntervals: unresolved,
		poseSpacing,
		uncertaintyMm,
		sampling,
		message,
	}
	if (status === 'collision') {
		recordAutomaticDiagnostic(opts.diagnostics, {
			severity: 'error',
			code: 'assembly-collision',
			source: 'assembly-checks',
			message,
			details: {
				status,
				obstacleId: minimumGap?.obstacleId,
				poseT: minimumGap?.poseT,
				pose: minimumGap?.pose,
				measuredGapMm: minimumGap?.measuredGapMm,
				toleranceExtreme: minimumGap?.toleranceExtreme,
				collisions: collisions.length,
				unresolvedIntervals: unresolved.length,
			},
		})
	} else if (status === 'unresolved') {
		recordAutomaticDiagnostic(opts.diagnostics, {
			severity: 'warning',
			code: 'assembly-unresolved',
			source: 'assembly-checks',
			message,
			details: {
				status,
				unresolvedIntervals: unresolved.map((interval) => ({ ...interval })),
				poseSpacing,
				uncertaintyMm,
				evaluations: sampling.evaluations,
				budget: sampling.budget,
			},
		})
	}
	return report
}
