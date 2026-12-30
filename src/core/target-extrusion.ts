import type { Computable } from './computed/types'
import {
	pointKey,
	profileShapeRings,
	pushRingWallFaces,
	triangulateProfileShape,
} from './extrusion-topology'
import { analyzeGeometry } from './geometry-utils'
import type { Vec3Input } from './local-coordinate-frames'
import { type SelectionHandle, resolveSelectionBase } from './persistent-selection'
import { Vector3 } from './types/bunches'
import type { ContourBase } from './types/contour'
import { type AMesh, MeshBase } from './types/mesh'

type V3 = [number, number, number]
type Numbers3 = readonly [number, number, number]

const sub3 = (a: Numbers3, b: Numbers3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const add3 = (a: Numbers3, b: Numbers3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const scale3 = (a: Numbers3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s]
const dot3 = (a: Numbers3, b: Numbers3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross3 = (a: Numbers3, b: Numbers3): V3 => [
	a[1] * b[2] - a[2] * b[1],
	a[2] * b[0] - a[0] * b[2],
	a[0] * b[1] - a[1] * b[0],
]
const len3 = (a: Numbers3): number => Math.hypot(a[0], a[1], a[2])
const norm3 = (a: Numbers3): V3 => {
	const l = len3(a)
	return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]
}

function toV3(value: Vec3Input, label: string): V3 {
	const raw = Array.isArray(value)
		? [value[0], value[1], value[2]]
		: [(value as { x?: unknown })?.x, (value as { y?: unknown })?.y, (value as { z?: unknown })?.z]
	if (
		!raw ||
		raw.length !== 3 ||
		(Array.isArray(value) && (value as readonly unknown[]).length !== 3) ||
		!raw.every((c) => typeof c === 'number' && Number.isFinite(c))
	)
		throw new Error(`extrudeToTarget: ${label} must have three finite numeric components`)
	return raw as V3
}

/** Shared options for the concrete and computed extrusion entry points. */
export interface TargetExtrusionSharedOptions {
	/** Extrusion direction as a non-zero finite vector. Default `[0, 0, 1]`. */
	direction?: Vec3Input
	/** Point on the base profile plane. Default `[0, 0, 0]`. */
	origin?: Vec3Input
	/** Local profile x axis. Default `[1, 0, 0]`. */
	xAxis?: Vec3Input
	/** Local profile y axis. Default `[0, 1, 0]`. */
	yAxis?: Vec3Input
	/**
	 * Signed distance along the normalized extrusion direction. Positive
	 * extends beyond the reference plane, negative stops short. Default `0`.
	 */
	offset?: number
	/** Persistent selection resolution tolerance. Default `1e-6`. */
	tolerance?: number
}

/** Extrude to the horizontal plane at a finite world Z height. */
export interface TargetExtrusionHeightOptions extends TargetExtrusionSharedOptions {
	/** World Z coordinate of the horizontal reference plane. */
	height: number
	selection?: never
	owner?: never
}

/** Extrude to the infinite supporting plane of one selected planar face. */
export interface TargetExtrusionFaceOptions extends TargetExtrusionSharedOptions {
	height?: never
	/** Current owner mesh carrying the selected face and its selection context. */
	owner: AMesh
	/** One persistent face selection handle resolved on `owner`. */
	selection: SelectionHandle
}

/** Mutually exclusive reference options: a world-Z height or one selected face. */
export type TargetExtrusionOptions = TargetExtrusionHeightOptions | TargetExtrusionFaceOptions

/** Shared computed fields for target extrusion options. */
export interface ComputableTargetExtrusionSharedOptions {
	direction?: Computable<Vec3Input>
	origin?: Computable<Vec3Input>
	xAxis?: Computable<Vec3Input>
	yAxis?: Computable<Vec3Input>
	offset?: Computable<number>
	tolerance?: Computable<number>
}

/** Computed options for a horizontal world-Z height reference. */
export interface ComputableTargetExtrusionHeightOptions
	extends ComputableTargetExtrusionSharedOptions {
	height: Computable<number>
	selection?: never
	owner?: never
}

/** Computed options for one selected planar face reference. */
export interface ComputableTargetExtrusionFaceOptions
	extends ComputableTargetExtrusionSharedOptions {
	height?: never
	owner: Computable<AMesh>
	selection: Computable<SelectionHandle>
}

/** Mutually exclusive computed options: a world-Z height or one selected face. */
export type ComputableTargetExtrusionOptions =
	| ComputableTargetExtrusionHeightOptions
	| ComputableTargetExtrusionFaceOptions

export interface TargetExtrusionReport {
	readonly ok: boolean
	readonly status: 'extruded' | 'unresolved'
	readonly direction: V3
	readonly origin: V3
	readonly offset: number
	readonly tolerance: number
	readonly height?: number
	readonly selectedFaces: readonly number[]
	readonly planePoint: V3
	readonly planeNormal: V3
	/** Minimum forward intersection distance from the base profile to the plane. */
	readonly minDistance: number
	/** Maximum forward intersection distance from the base profile to the plane. */
	readonly maxDistance: number
	/** Minimum offset-adjusted cap distance along the extrusion direction. */
	readonly minCapDistance: number
	/** Maximum offset-adjusted cap distance along the extrusion direction. */
	readonly maxCapDistance: number
	readonly vertices: number
	readonly triangles: number
	readonly volume: number
	readonly message: string
}

export interface TargetExtrusionResult {
	/** Present only when `report.ok` is true. Inputs are never mutated. */
	readonly mesh?: MeshBase
	readonly report: TargetExtrusionReport
}

interface ValidatedOptions {
	readonly direction: V3
	readonly origin: V3
	readonly xAxis: V3
	readonly yAxis: V3
	readonly offset: number
	readonly tolerance: number
	readonly height?: number
	readonly owner?: AMesh
	readonly selection?: SelectionHandle
}

function validateReferenceOptions(options: TargetExtrusionOptions): ValidatedOptions {
	if (!options || typeof options !== 'object' || Array.isArray(options))
		throw new Error('extrudeToTarget: options must be an object')
	const raw = options as TargetExtrusionOptions & Record<string, unknown>
	if (raw.targets !== undefined || raw.target !== undefined)
		throw new Error(
			'extrudeToTarget: unsupported reference; select one planar face with its current owner or supply a world-Z height'
		)
	const hasHeight = raw.height !== undefined
	const hasSelection = raw.selection !== undefined
	const hasOwner = raw.owner !== undefined
	if (hasHeight && (hasSelection || hasOwner))
		throw new Error(
			'extrudeToTarget: conflicting reference; supply either height or one selected planar face with its owner, not both'
		)
	if (hasSelection && Array.isArray(raw.selection))
		throw new Error(
			'extrudeToTarget: exactly one face selection reference is required (received multiple selections)'
		)
	if (!hasHeight && !hasSelection && !hasOwner)
		throw new Error(
			'extrudeToTarget: reference is required; supply a world-Z height or one selected planar face with its owner'
		)
	if (hasOwner && !hasSelection)
		throw new Error(
			'extrudeToTarget: owner mesh is missing the planar face selection reference; supply one selection handle with its owner'
		)
	if (hasSelection && !hasOwner)
		throw new Error(
			'extrudeToTarget: selection requires its current owner mesh to resolve the planar face reference'
		)

	let height: number | undefined
	if (hasHeight) {
		if (typeof raw.height !== 'number' || !Number.isFinite(raw.height))
			throw new Error(
				`extrudeToTarget: height must be a finite world-Z coordinate (got ${String(raw.height)})`
			)
		height = raw.height
	}

	let selection: SelectionHandle | undefined
	let owner: AMesh | undefined
	if (hasSelection) {
		if (Array.isArray(raw.selection))
			throw new Error(
				'extrudeToTarget: exactly one face selection reference is required (received multiple selections)'
			)
		const candidate = raw.selection as Partial<SelectionHandle> | null
		if (
			!candidate ||
			typeof candidate !== 'object' ||
			candidate.kind !== 'face' ||
			!candidate.snapshot ||
			(candidate.snapshot as { kind?: unknown }).kind !== 'face'
		)
			throw new Error(
				'extrudeToTarget: unsupported selection reference; exactly one face selection handle is required'
			)
		selection = candidate as SelectionHandle
	}
	if (hasOwner) {
		const candidate = raw.owner as Partial<AMesh> | null
		if (
			!candidate ||
			typeof candidate !== 'object' ||
			!Array.isArray(candidate.faces) ||
			!Array.isArray(candidate.vectors)
		)
			throw new Error('extrudeToTarget: owner must be a mesh carrying the face selection')
		owner = candidate as AMesh
	}

	const directionRaw = options.direction ?? [0, 0, 1]
	const directionVec = toV3(directionRaw, 'direction')
	const directionLength = len3(directionVec)
	if (!(directionLength > 0) || !Number.isFinite(directionLength))
		throw new Error('extrudeToTarget: direction must be a non-zero finite vector')
	const direction = scale3(directionVec, 1 / directionLength)
	const origin = options.origin === undefined ? ([0, 0, 0] as V3) : toV3(options.origin, 'origin')
	const xAxis = options.xAxis === undefined ? ([1, 0, 0] as V3) : toV3(options.xAxis, 'xAxis')
	const yAxis = options.yAxis === undefined ? ([0, 1, 0] as V3) : toV3(options.yAxis, 'yAxis')
	if (!(len3(xAxis) > 0) || !(len3(yAxis) > 0))
		throw new Error('extrudeToTarget: xAxis and yAxis must be non-zero vectors')
	const frameNormal = norm3(cross3(xAxis, yAxis))
	if (!(len3(frameNormal) > 0))
		throw new Error('extrudeToTarget: xAxis and yAxis must be non-parallel vectors')
	if (Math.abs(dot3(frameNormal, direction)) <= 1e-12)
		throw new Error('extrudeToTarget: direction must be transverse to the profile plane')

	const offset = options.offset ?? 0
	if (typeof offset !== 'number' || !Number.isFinite(offset))
		throw new Error(`extrudeToTarget: offset must be a finite number (got ${String(offset)})`)
	const tolerance = options.tolerance ?? 1e-6
	if (typeof tolerance !== 'number' || !Number.isFinite(tolerance) || tolerance <= 0)
		throw new Error(
			`extrudeToTarget: tolerance must be a finite positive number (got ${String(tolerance)})`
		)

	return { direction, origin, xAxis, yAxis, offset, tolerance, height, owner, selection }
}

interface ResolvedPlane {
	readonly point: V3
	readonly normal: V3
	readonly selectedFaces: readonly number[]
}

function resolveReferencePlane(
	validated: ValidatedOptions
): ResolvedPlane | { readonly unresolved: string } {
	if (validated.height !== undefined)
		return { point: [0, 0, validated.height], normal: [0, 0, 1], selectedFaces: [] }
	const owner = validated.owner as AMesh
	const selection = validated.selection as SelectionHandle
	if (selection.snapshot.kind === 'face') {
		const snap = selection.snapshot
		const snapPoints = snap.triangles.flat()
		const snapMin: V3 = [
			Number.POSITIVE_INFINITY,
			Number.POSITIVE_INFINITY,
			Number.POSITIVE_INFINITY,
		]
		const snapMax: V3 = [
			Number.NEGATIVE_INFINITY,
			Number.NEGATIVE_INFINITY,
			Number.NEGATIVE_INFINITY,
		]
		for (const point of snapPoints)
			for (let axis = 0; axis < 3; axis++) {
				snapMin[axis] = Math.min(snapMin[axis], point[axis])
				snapMax[axis] = Math.max(snapMax[axis], point[axis])
			}
		const snapDiag = len3(sub3(snapMax, snapMin))
		const snapAreaTol = Number.isFinite(snapDiag) ? snapDiag * snapDiag * 1e-15 : 0
		let maxArea2 = 0
		for (const triangle of snap.triangles) {
			const [a, b, c] = triangle
			maxArea2 = Math.max(maxArea2, len3(cross3(sub3(b, a), sub3(c, a))))
		}
		if (!(snapDiag > 0) || !(maxArea2 > snapAreaTol))
			throw new Error(
				`extrudeToTarget: selected face "${selection.name}" is degenerate (zero-area or collinear selection)`
			)
	}
	const resolved = resolveSelectionBase(owner, selection, { tolerance: validated.tolerance })
	if (resolved.status !== 'resolved' || resolved.kind !== 'face' || resolved.faces.length === 0)
		return {
			unresolved: `extrudeToTarget: selection "${selection.name}" is unavailable (${resolved.status}: ${resolved.message}); no planar reference resolved`,
		}

	const points: V3[] = []
	const triangles: V3[][] = []
	for (const faceIndex of resolved.faces) {
		if (!Number.isInteger(faceIndex) || faceIndex < 0 || faceIndex >= owner.faces.length)
			throw new Error(
				`extrudeToTarget: selection "${selection.name}" resolved to invalid face ${faceIndex}`
			)
		const face = owner.faces[faceIndex]
		const triangle: V3[] = []
		for (const vertexIndex of face) {
			const vertex = owner.vectors[vertexIndex]
			if (
				!vertex ||
				![vertex[0], vertex[1], vertex[2]].every(
					(component) => typeof component === 'number' && Number.isFinite(component)
				)
			)
				throw new Error(
					`extrudeToTarget: selected face ${faceIndex} has a non-finite or missing vertex`
				)
			const point: V3 = [vertex[0], vertex[1], vertex[2]]
			triangle.push(point)
			points.push(point)
		}
		triangles.push(triangle)
	}
	if (points.length === 0 || triangles.length === 0)
		throw new Error(`extrudeToTarget: selection "${selection.name}" has no face vertices`)

	const min: V3 = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY]
	const max: V3 = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY]
	for (const point of points)
		for (let axis = 0; axis < 3; axis++) {
			min[axis] = Math.min(min[axis], point[axis])
			max[axis] = Math.max(max[axis], point[axis])
		}
	const diag = len3(sub3(max, min))
	if (!(diag > 0) || !Number.isFinite(diag))
		throw new Error(
			`extrudeToTarget: selected face "${selection.name}" is degenerate (zero spatial extent)`
		)
	const areaTol = diag * diag * 1e-15
	// Planarity always uses the scale-relative project convention; `tolerance`
	// controls persistent selection resolution and never loosens this gate.
	const planeTol = Math.max(diag * 1e-9, diag * Number.EPSILON * 256)

	let planePoint: V3 | undefined
	let planeNormal: V3 | undefined
	for (const triangle of triangles) {
		const [a, b, c] = triangle
		const rawNormal = cross3(sub3(b, a), sub3(c, a))
		const area2 = len3(rawNormal)
		if (!(area2 > areaTol))
			throw new Error(
				`extrudeToTarget: selected face "${selection.name}" contains a degenerate triangle`
			)
		if (!planeNormal) {
			planePoint = a
			planeNormal = scale3(rawNormal, 1 / area2)
		}
	}
	const q = planePoint as V3
	const n = planeNormal as V3
	for (const point of points) {
		const distance = Math.abs(dot3(sub3(point, q), n))
		if (distance > planeTol)
			throw new Error(
				`extrudeToTarget: selected face "${selection.name}" is nonplanar (vertex distance ${distance} exceeds tolerance ${planeTol})`
			)
	}
	return { point: q, normal: n, selectedFaces: [...resolved.faces] }
}

interface PlaneVertex {
	readonly base: V3
	readonly cap: V3
	readonly distance: number
	readonly capDistance: number
}

function evaluateVertex(
	point: { readonly x: number; readonly y: number },
	validated: ValidatedOptions,
	plane: ResolvedPlane,
	planeDenom: number
): PlaneVertex {
	const base = add3(
		validated.origin,
		add3(scale3(validated.xAxis, point.x), scale3(validated.yAxis, point.y))
	)
	const distance = dot3(plane.normal, sub3(plane.point, base)) / planeDenom
	if (!Number.isFinite(distance))
		throw new Error(
			'extrudeToTarget: direction is parallel to the reference plane or the intersection is numerically indeterminate'
		)
	if (!(distance > 0))
		throw new Error(
			`extrudeToTarget: reference plane crosses or lies behind the base profile at (${point.x}, ${point.y})`
		)
	const capDistance = distance + validated.offset
	if (!(capDistance > 0))
		throw new Error(
			`extrudeToTarget: offset ${validated.offset} collapses the extrusion at profile point (${point.x}, ${point.y})`
		)
	const cap = add3(base, scale3(validated.direction, capDistance))
	return { base, cap, distance, capDistance }
}

/**
 * Extrude a closed 2D `profile` along `direction` to a horizontal plane at a
 * finite world-Z `height` or to the infinite supporting plane of one selected
 * planar face resolved on its current `owner`, plus a signed axial `offset`.
 *
 * The concrete, asynchronous form of the computed `extrudeToTarget` facade.
 * Only one reference is accepted: `{ height }` or `{ owner, selection }`.
 * Negative `offset` stops short of the plane, zero reaches it and positive
 * values extend beyond it. Invalid references, frames, directions or
 * distances throw an actionable diagnostic; a lost or ambiguous persistent
 * selection returns a report with `ok: false`, `status: 'unresolved'` and no
 * mesh. Inputs are never mutated.
 */
export async function extrudeToTargetBase(
	profile: ContourBase,
	options: TargetExtrusionOptions
): Promise<TargetExtrusionResult> {
	const validated = validateReferenceOptions(options)
	const baseReport = {
		direction: validated.direction,
		origin: validated.origin,
		offset: validated.offset,
		tolerance: validated.tolerance,
		...(validated.height !== undefined ? { height: validated.height } : {}),
		selectedFaces: [] as readonly number[],
		planePoint: [0, 0, 0] as V3,
		planeNormal: [0, 0, 0] as V3,
		minDistance: 0,
		maxDistance: 0,
		minCapDistance: 0,
		maxCapDistance: 0,
		vertices: 0,
		triangles: 0,
		volume: 0,
	}
	const unresolved = (message: string): TargetExtrusionResult => ({
		report: { ok: false, status: 'unresolved', ...baseReport, message },
	})

	const resolvedPlane = resolveReferencePlane(validated)
	if ('unresolved' in resolvedPlane) return unresolved(resolvedPlane.unresolved)
	const plane = resolvedPlane
	const planeDenom = dot3(plane.normal, validated.direction)
	if (!Number.isFinite(planeDenom) || Math.abs(planeDenom) <= 1e-12)
		throw new Error(
			'extrudeToTarget: direction must be transverse to the reference plane and produce a determinate intersection'
		)

	const shapes = profileShapeRings(profile, 'extrudeToTarget')
	const rings = shapes.flatMap((shape) => [shape.outer, ...shape.holes])
	const vertices: V3[] = []
	const baseIndexByKey = new Map<string, number>()
	const topIndexByKey = new Map<string, number>()
	const vertexData = new Map<string, PlaneVertex>()
	let minDistance = Number.POSITIVE_INFINITY
	let maxDistance = Number.NEGATIVE_INFINITY
	let minCapDistance = Number.POSITIVE_INFINITY
	let maxCapDistance = Number.NEGATIVE_INFINITY
	const getVertex = (point: { readonly x: number; readonly y: number }): PlaneVertex => {
		const key = pointKey(point)
		let value = vertexData.get(key)
		if (!value) {
			value = evaluateVertex(point, validated, plane, planeDenom)
			vertexData.set(key, value)
			minDistance = Math.min(minDistance, value.distance)
			maxDistance = Math.max(maxDistance, value.distance)
			minCapDistance = Math.min(minCapDistance, value.capDistance)
			maxCapDistance = Math.max(maxCapDistance, value.capDistance)
		}
		return value
	}
	const ensureIndices = (point: { readonly x: number; readonly y: number }) => {
		const key = pointKey(point)
		const value = getVertex(point)
		let baseIndex = baseIndexByKey.get(key)
		if (baseIndex === undefined) {
			baseIndex = vertices.length
			vertices.push(value.base)
			baseIndexByKey.set(key, baseIndex)
			const topIndex = vertices.length
			vertices.push(value.cap)
			topIndexByKey.set(key, topIndex)
		}
		return { baseIndex, topIndex: topIndexByKey.get(key) as number }
	}

	for (const ring of rings) for (const point of ring) ensureIndices(point)

	const faces: [number, number, number][] = []
	const frameNormal = norm3(cross3(validated.xAxis, validated.yAxis))
	const alignment = dot3(frameNormal, validated.direction)
	const indexOf = (point: { readonly x: number; readonly y: number }, top: boolean) => {
		const key = pointKey(point)
		const index = (top ? topIndexByKey : baseIndexByKey).get(key)
		if (index === undefined)
			throw new Error(
				'extrudeToTarget: triangulated profile vertex does not match the input profile'
			)
		return index
	}

	for (let shapeIndex = 0; shapeIndex < shapes.length; shapeIndex++) {
		const shapeRings = shapes[shapeIndex]
		const shapeRingList = [shapeRings.outer, ...shapeRings.holes]
		const refinedTriangles = await triangulateProfileShape(
			shapeRings,
			`profile shape ${shapeIndex}`,
			'extrudeToTarget'
		)
		for (const triangle of refinedTriangles) {
			const [a, b, c] = triangle
			faces.push([indexOf(a, true), indexOf(b, true), indexOf(c, true)])
		}
		for (const triangle of refinedTriangles) {
			const [a, b, c] = triangle
			faces.push([indexOf(a, false), indexOf(c, false), indexOf(b, false)])
		}
		for (const ring of shapeRingList) {
			const baseRing = ring.map((point) => indexOf(point, false))
			const topRing = ring.map((point) => indexOf(point, true))
			pushRingWallFaces(faces, baseRing, topRing)
		}
	}

	// The wall/top winding above is outward when extrusion advances along the
	// profile frame normal. Reverse every face when it advances the other way.
	const orientedFaces: [number, number, number][] =
		alignment >= 0 ? faces : faces.map(([a, b, c]): [number, number, number] => [a, c, b])
	const mesh = MeshBase.preservingTopology(
		orientedFaces,
		vertices.map((point) => new Vector3(point[0], point[1], point[2]))
	)
	const stats = analyzeGeometry(mesh, { diagnostics: 'silent' })
	if (
		!stats.isWatertight ||
		!stats.isManifold ||
		!stats.isConsistentOrientation ||
		stats.degenerateFaces > 0 ||
		stats.invalidIndices > 0 ||
		stats.nonFiniteVertices > 0 ||
		!(stats.signedVolume > 0)
	)
		throw new Error(
			`extrudeToTarget: extrusion produced an invalid solid (${stats.printability}: ${stats.issues.join('; ')}); no partial solid returned`
		)

	return {
		mesh,
		report: {
			ok: true,
			status: 'extruded',
			...baseReport,
			selectedFaces: plane.selectedFaces,
			planePoint: plane.point,
			planeNormal: plane.normal,
			minDistance,
			maxDistance,
			minCapDistance,
			maxCapDistance,
			vertices: mesh.vectors.length,
			triangles: mesh.faces.length,
			volume: stats.signedVolume,
			message: `extrudeToTarget: extruded ${mesh.faces.length} triangles to ${
				validated.height !== undefined
					? `height ${validated.height}`
					: `selected face "${validated.selection?.name ?? ''}"`
			} with offset ${validated.offset}`,
		},
	}
}

/** Alias for {@link extrudeToTargetBase}. */
export const extrudeToFaceBase = extrudeToTargetBase
