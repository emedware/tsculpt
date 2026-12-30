import earcut from 'earcut'
import {
	type AssemblyCheckReport,
	type AssemblyPart,
	type AssemblyToleranceExtreme,
	type AssemblyWitness,
	checkAssemblyPath,
} from './assembly-checks'
import {
	type DiagnosticMode,
	normalizeDiagnosticMode,
	recordAutomaticDiagnostic,
} from './diagnostics'
import { box, cylinder } from './geometries'
import { analyzeGeometry } from './geometry-utils'
import { holesMesh } from './holes'
import { type FrameOptions, LocalFrameBase, frameBase } from './local-coordinate-frames'
import { type MatingPairOptions, resolveMatingAllowance } from './manufacturing'
import { Vector3, v3 } from './types'
import type { AMesh } from './types/mesh'
import { Mesh } from './types/mesh'

/**
 * Fasteners (`tsculpt/manufacturing`): editable screw bosses, pilot holes,
 * heat-set insert seats, nut traps and captive fastener pockets with
 * remaining-wall and tool-access checks.
 *
 * An axial hardware envelope is built in the local frame: the origin sits at
 * the entry face centre and local +Z points inward along the insertion
 * direction. Circular features (screw boss, pilot, heat-set insert) reuse the
 * dimensioned hole API for their pilot/seat recesses; rectangular nut pockets
 * and their lateral entry slot are built directly so no Boolean backend is
 * required. Hardware dimensions resolve once per call (including optional
 * calibrated clearance), measurements stay in the requested part frame even
 * when the assembly is placed in a rotated build frame, and the driver or
 * lateral entry tool is checked against neighboring obstacles with
 * `checkAssemblyPath`.
 */

type Pt = { x: number; y: number }
type V3 = [number, number, number]

export const FASTENER_SEAT_KINDS = [
	'screw-boss',
	'pilot',
	'nut-trap',
	'captive-pocket',
	'heat-set-insert',
] as const
export type FastenerSeatKind = (typeof FASTENER_SEAT_KINDS)[number]

export type FastenerEntrySide = '+x' | '-x' | '+y' | '-y'

export interface FastenerSeatOptions
	extends Pick<
		MatingPairOptions,
		| 'clearance'
		| 'fit'
		| 'calibrationRecords'
		| 'printerId'
		| 'materialId'
		| 'process'
		| 'orientation'
		| 'featureClass'
		| 'defaultClearance'
	> {
	/** Stable seat identifier used in reports and diagnostics. Defaults to the kind. */
	id?: string
	/** Feature family. Default `'screw-boss'`. */
	kind?: FastenerSeatKind
	/** Insertion frame in build coordinates (origin on the entry face, +Z inward). Default identity. */
	frame?: FrameOptions | LocalFrameBase
	/** Frame for reported measurements. Defaults to the insertion frame. */
	partFrame?: FrameOptions | LocalFrameBase
	/** Circular boss outer diameter (mm). Default `12`. */
	outerDiameter?: number
	/** Rectangular block width along local X (mm). Default `20`. */
	width?: number
	/** Rectangular block depth along local Y (mm). Default `20`. */
	depth?: number
	/** Overall axial height from the entry face (mm). Default `12`. */
	height?: number
	/** Ring sampling resolution for circular features. Default `32`. */
	segments?: number
	/** Nominal pilot bore diameter (mm). Default `3`. */
	pilotDiameter?: number
	/** Axial pilot depth. Defaults: `4` for boss/insert kinds, `8` for a plain pilot. */
	pilotDepth?: number
	/** Cut the pilot through the far face instead of leaving a blind floor. Default `false`. */
	pilotThrough?: boolean
	/** Nominal heat-set insert or seat diameter (mm). Default `5` (heat-set) or `4.2` (screw boss). */
	insertDiameter?: number
	/** Axial seat depth (mm). Default `5` (screw boss), `6` (heat-set insert), `0` (pilot). */
	insertDepth?: number
	/** Nominal nut width across local X (mm). Default `5.5`. */
	nutWidth?: number
	/** Nominal nut length along local Y (mm). Default `5.5`. */
	nutLength?: number
	/** Nominal nut thickness (pocket depth basis, mm). Default `3`. */
	nutThickness?: number
	/** Per-side pocket clearance added to the nut envelope (mm). Default `0.2`. */
	pocketClearance?: number
	/** Explicit pocket width override (mm). */
	pocketWidth?: number
	/** Explicit pocket length override (mm). */
	pocketLength?: number
	/** Explicit pocket depth override (mm). */
	pocketDepth?: number
	/** Lateral entry slot: `false` disables it; an object sets width/side. Default enabled. */
	slot?: boolean | { width?: number; side?: FastenerEntrySide }
	/**
	 * Lateral entry slot width perpendicular to the entry direction (mm).
	 * Defaults to the pocket dimension perpendicular to `entrySide`, and must
	 * not exceed it.
	 */
	slotWidth?: number
	/** Side face carrying the lateral entry slot. Default `'+x'`. */
	entrySide?: FastenerEntrySide
	/** Minimum acceptable remaining wall (mm). Default `1.2`. */
	minWall?: number
	/** Driver envelope diameter for axial circular tool-access checks (mm). */
	toolDiameter?: number
	/** Tool envelope length along the approach (mm). Default `20`. */
	toolLength?: number
	/**
	 * Lateral tool width through the slot (mm); for `slot: false` the axial
	 * pocket opening width along local X. Defaults to `slotWidth` or
	 * `pocketWidth`.
	 */
	toolWidth?: number
	/**
	 * Lateral tool height along the insertion axis (mm); for `slot: false` the
	 * axial pocket opening depth along local Y. Defaults to `pocketDepth` or
	 * `pocketLength`.
	 */
	toolHeight?: number
	/** Extra approach travel before reaching the seat (mm). Default `2`. */
	approachDistance?: number
	/** Surrounding fixed parts in build coordinates; the tool path is checked. */
	obstacles?: readonly AssemblyPart[]
	/** Coarse path subdivisions used by the tool-access check. */
	samples?: number
	/** Maximum pose evaluations used by the tool-access check. */
	samplingBudget?: number
	/** Refinement trigger distance (mm) used by the tool-access check. */
	nearContact?: number
	/** Refinement spacing limit used by the tool-access check. */
	minPoseSpacing?: number
	/** Maximum bisection depth used by the tool-access check. */
	maxRefinementDepth?: number
	/** Triangle contact tolerance (mm) used by the tool-access check. */
	contactTolerance?: number
	/** Diagnostic mode for automatic findings. Default `'auto'`. */
	diagnostics?: DiagnosticMode
}

export interface FastenerWallSide {
	side: FastenerEntrySide | 'floor'
	thicknessMm: number
	open: boolean
}

export interface FastenerWallReport {
	requiredMinWallMm: number
	minimumWallMm: number
	ok: boolean
	floorThicknessMm: number
	radialWallMm?: number
	sides?: FastenerWallSide[]
	samples: { label: string; thicknessMm: number }[]
}

export interface FastenerSeatMeasurements {
	kind: FastenerSeatKind
	heightMm: number
	/** Widest recess diameter (pilot only, or insert seat when present). */
	seatDiameterMm: number
	seatDepthMm: number
	pilotDiameterMm: number
	pilotDepthMm: number
	totalDepthMm: number
	floorThicknessMm: number
	outerDiameterMm?: number
	pocketWidthMm?: number
	pocketLengthMm?: number
	pocketDepthMm?: number
	slotWidthMm?: number
	entrySide?: FastenerEntrySide
	/** Part bounds in the part frame. */
	bounds: { min: V3; max: V3 }
}

export interface FastenerSeatObstruction {
	seatId: string
	obstacleId: string
	poseT: number
	measuredGapMm: number
	toleranceExtreme: AssemblyToleranceExtreme
	witness: AssemblyWitness
}

export interface FastenerToolPath {
	kind: 'axial' | 'lateral'
	/** Motion direction of the tool toward the seat (build coordinates). */
	direction: V3
	from: V3
	to: V3
	toolDiameterMm?: number
	toolLengthMm: number
	toolWidthMm?: number
	toolHeightMm?: number
}

export interface FastenerSeatReport {
	id: string
	kind: FastenerSeatKind
	partFrame: {
		origin: V3
		xAxis: V3
		yAxis: V3
		zAxis: V3
		handedness: 1 | -1
	}
	measurements: FastenerSeatMeasurements
	wall: FastenerWallReport
	allowance: {
		requestedClearancePerSideMm: number
		appliedPerSideMm: number
		source: string
		diagnostic?: string
	}
	accessibility: 'clear' | 'blocked' | 'unresolved'
	accessible: boolean
	toolPath: FastenerToolPath
	assembly: AssemblyCheckReport | null
	obstructions: FastenerSeatObstruction[]
	message: string
}

export interface FastenerSeatResult {
	/** Built part with the pilot/seat/pocket recesses. */
	part: Mesh
	report: FastenerSeatReport
}

// ---------------------------------------------------------------------------
// Validation and small helpers
// ---------------------------------------------------------------------------

function assertFinite(name: string, value: number): void {
	if (typeof value !== 'number' || !Number.isFinite(value))
		throw new Error(`fastener seat: ${name} must be a finite number, got ${String(value)}`)
}

function assertPositive(name: string, value: number): void {
	assertFinite(name, value)
	if (!(value > 0)) throw new Error(`fastener seat: ${name} must be positive, got ${value}`)
}

function assertNonNegative(name: string, value: number): void {
	assertFinite(name, value)
	if (value < 0) throw new Error(`fastener seat: ${name} must not be negative, got ${value}`)
}

function normalizeKind(kind: unknown): FastenerSeatKind {
	if (kind === undefined) return 'screw-boss'
	if (typeof kind !== 'string' || !(FASTENER_SEAT_KINDS as readonly string[]).includes(kind))
		throw new Error(
			`fastener seat: unknown kind ${JSON.stringify(kind)} (expected ${FASTENER_SEAT_KINDS.join(', ')})`
		)
	return kind as FastenerSeatKind
}

function normalizeEntrySide(side: unknown, label: string): FastenerEntrySide {
	if (side === undefined) return '+x'
	if (side !== '+x' && side !== '-x' && side !== '+y' && side !== '-y')
		throw new Error(
			`fastener seat: ${label} must be one of +x, -x, +y, -y (got ${JSON.stringify(side)})`
		)
	return side
}

function resolveFrame(
	value: FrameOptions | LocalFrameBase | undefined,
	fallback?: LocalFrameBase
): LocalFrameBase {
	if (value === undefined) return fallback ?? frameBase()
	return value instanceof LocalFrameBase ? value : frameBase(value)
}

function vec(v: readonly number[]): V3 {
	return [v[0]!, v[1]!, v[2]!]
}

function frameReport(frame: LocalFrameBase): FastenerSeatReport['partFrame'] {
	return {
		origin: vec(frame.origin),
		xAxis: vec(frame.xAxis),
		yAxis: vec(frame.yAxis),
		zAxis: vec(frame.zAxis),
		handedness: frame.handedness,
	}
}

function boundsInFrame(
	mesh: AMesh,
	fromFrame: LocalFrameBase,
	toFrame: LocalFrameBase
): { min: V3; max: V3 } {
	const inverse = toFrame.inverse()
	const min: V3 = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY]
	const max: V3 = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY]
	for (const vector of mesh.vectors) {
		const world = fromFrame.point(vector)
		const point = inverse.point(world)
		for (let k = 0; k < 3; k++) {
			if (point[k]! < min[k]!) min[k] = point[k]!
			if (point[k]! > max[k]!) max[k] = point[k]!
		}
	}
	return { min, max }
}

function validateBuiltMesh(mesh: AMesh, kind: FastenerSeatKind): void {
	const stats = analyzeGeometry(mesh, { diagnostics: 'silent' })
	if (
		!stats.isWatertight ||
		!stats.isManifold ||
		!stats.isConsistentOrientation ||
		!(stats.signedVolume > 0)
	)
		throw new Error(
			`fastener seat (${kind}) failed validation (watertight=${stats.isWatertight}, manifold=${stats.isManifold}, consistentOrientation=${stats.isConsistentOrientation}, signedVolume=${stats.signedVolume}, degenerateFaces=${stats.degenerateFaces}): ${stats.issues.join('; ') || stats.printability}`
		)
}

// ---------------------------------------------------------------------------
// Direct rectangular pocket + lateral entry slot construction
// ---------------------------------------------------------------------------

function signedArea(points: readonly Pt[]): number {
	let twice = 0
	for (let i = 0; i < points.length; i++) {
		const a = points[i]!
		const b = points[(i + 1) % points.length]!
		twice += a.x * b.y - b.x * a.y
	}
	return twice / 2
}

function ensureCCW(points: readonly Pt[]): Pt[] {
	const copy = points.map((p) => ({ x: p.x, y: p.y }))
	return signedArea(copy) < 0 ? copy.reverse() : copy
}

interface PocketBlockDims {
	width: number
	depth: number
	height: number
	pocketWidth: number
	pocketLength: number
	pocketDepth: number
	slotWidth: number
	entrySide: FastenerEntrySide
}

/** Transform canonical +X-entry coordinates to the requested entry side (CCW-preserving). */
function transformSide(p: Pt, side: FastenerEntrySide): Pt {
	switch (side) {
		case '+x':
			return { x: p.x, y: p.y }
		case '-x':
			return { x: -p.x, y: -p.y }
		case '+y':
			return { x: -p.y, y: p.x }
		case '-y':
			return { x: p.y, y: -p.x }
	}
}

function buildPocketBlockLocal(dims: PocketBlockDims): Mesh {
	const { width, depth, height, pocketWidth, pocketLength, pocketDepth, slotWidth } = dims
	const halfW = width / 2
	const halfD = depth / 2
	const pw = pocketWidth / 2
	const pl = pocketLength / 2
	const sw = slotWidth / 2
	const side = dims.entrySide
	const swap = side === '+y' || side === '-y'
	const canonicalOuterHalfX = swap ? halfD : halfW
	const canonicalOuterHalfY = swap ? halfW : halfD
	const canonicalPocketHalfX = swap ? pl : pw
	const canonicalPocketHalfY = swap ? pw : pl

	// Canonical +X-entry geometry: the pocket opens on the entry face and a
	// lateral corridor links it to the +X outer face.
	const outerCanonical: Pt[] = [
		{ x: -canonicalOuterHalfX, y: -canonicalOuterHalfY },
		{ x: canonicalOuterHalfX, y: -canonicalOuterHalfY },
		{ x: canonicalOuterHalfX, y: canonicalOuterHalfY },
		{ x: -canonicalOuterHalfX, y: canonicalOuterHalfY },
	]
	let notchCanonical: Pt[]
	let regionCanonical: Pt[]
	if (sw >= canonicalPocketHalfY) {
		notchCanonical = [
			{ x: -canonicalPocketHalfX, y: -sw },
			{ x: canonicalOuterHalfX, y: -sw },
			{ x: canonicalOuterHalfX, y: sw },
			{ x: -canonicalPocketHalfX, y: sw },
		]
		regionCanonical = [
			{ x: -canonicalOuterHalfX, y: -canonicalOuterHalfY },
			{ x: canonicalOuterHalfX, y: -canonicalOuterHalfY },
			{ x: canonicalOuterHalfX, y: -sw },
			{ x: -canonicalPocketHalfX, y: -sw },
			{ x: -canonicalPocketHalfX, y: sw },
			{ x: canonicalOuterHalfX, y: sw },
			{ x: canonicalOuterHalfX, y: canonicalOuterHalfY },
			{ x: -canonicalOuterHalfX, y: canonicalOuterHalfY },
		]
	} else {
		notchCanonical = [
			{ x: -canonicalPocketHalfX, y: -canonicalPocketHalfY },
			{ x: canonicalPocketHalfX, y: -canonicalPocketHalfY },
			{ x: canonicalPocketHalfX, y: -sw },
			{ x: canonicalOuterHalfX, y: -sw },
			{ x: canonicalOuterHalfX, y: sw },
			{ x: canonicalPocketHalfX, y: sw },
			{ x: canonicalPocketHalfX, y: canonicalPocketHalfY },
			{ x: -canonicalPocketHalfX, y: canonicalPocketHalfY },
		]
		regionCanonical = [
			{ x: -canonicalOuterHalfX, y: -canonicalOuterHalfY },
			{ x: canonicalOuterHalfX, y: -canonicalOuterHalfY },
			{ x: canonicalOuterHalfX, y: -sw },
			{ x: canonicalPocketHalfX, y: -sw },
			{ x: canonicalPocketHalfX, y: -canonicalPocketHalfY },
			{ x: -canonicalPocketHalfX, y: -canonicalPocketHalfY },
			{ x: -canonicalPocketHalfX, y: canonicalPocketHalfY },
			{ x: canonicalPocketHalfX, y: canonicalPocketHalfY },
			{ x: canonicalPocketHalfX, y: sw },
			{ x: canonicalOuterHalfX, y: sw },
			{ x: canonicalOuterHalfX, y: canonicalOuterHalfY },
			{ x: -canonicalOuterHalfX, y: canonicalOuterHalfY },
		]
	}
	const transform = (points: readonly Pt[]) => ensureCCW(points.map((p) => transformSide(p, side)))
	const outer = transform(outerCanonical)
	const region = transform(regionCanonical)
	const notch = transform(notchCanonical)

	const vectors: Vector3[] = []
	const indexByKey = new Map<string, number>()
	const vertex = (x: number, y: number, z: number): number => {
		const nx = Object.is(x, -0) ? 0 : x
		const ny = Object.is(y, -0) ? 0 : y
		const nz = Object.is(z, -0) ? 0 : z
		const key = `${nx}|${ny}|${nz}`
		const existing = indexByKey.get(key)
		if (existing !== undefined) return existing
		const index = vectors.length
		vectors.push(v3(nx, ny, nz))
		indexByKey.set(key, index)
		return index
	}

	const faces: [number, number, number][] = []
	const tri = (a: number, b: number, c: number) => {
		if (a !== b && b !== c && a !== c) faces.push([a, b, c])
	}
	const cap = (polygon: readonly Pt[], z: number, normalZ: 1 | -1) => {
		const flat: number[] = []
		for (const p of polygon) flat.push(p.x, p.y)
		const tris = earcut(flat)
		if (!tris || tris.length < 3 || tris.length % 3 !== 0)
			throw new Error('fastener seat: pocket cap triangulation failed')
		for (let t = 0; t + 2 < tris.length; t += 3) {
			const i0 = tris[t]!
			const i1 = tris[t + 1]!
			const i2 = tris[t + 2]!
			const a = polygon[i0]!
			const b = polygon[i1]!
			const c = polygon[i2]!
			const area2 = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
			if (Math.sign(area2) === 0) continue
			const wantPositive = normalZ > 0
			const pa = vertex(a.x, a.y, z)
			const pb = vertex(b.x, b.y, z)
			const pc = vertex(c.x, c.y, z)
			if (area2 > 0 === wantPositive) tri(pa, pb, pc)
			else tri(pa, pc, pb)
		}
	}
	const wall = (polygon: readonly Pt[], z0: number, z1: number) => {
		// CCW polygon: [a0, b0, b1], [a0, b1, a1] faces outward when z1 > z0.
		for (let i = 0; i < polygon.length; i++) {
			const a = polygon[i]!
			const b = polygon[(i + 1) % polygon.length]!
			const a0 = vertex(a.x, a.y, z0)
			const b0 = vertex(b.x, b.y, z0)
			const a1 = vertex(a.x, a.y, z1)
			const b1 = vertex(b.x, b.y, z1)
			tri(a0, b0, b1)
			tri(a0, b1, a1)
		}
	}

	// Entry face at z=0 (outward -Z) over the solid region outside the notch.
	cap(region, 0, -1)
	// Pocket floor at z=pocketDepth (outward -Z toward the void above it).
	cap(notch, pocketDepth, -1)
	// Region walls from the entry face to the pocket floor.
	wall(region, 0, pocketDepth)

	// Subdivide the outer boundary wherever region/notch vertices meet it so
	// the lower outer walls, the pocket floor edge and the far cap share edges.
	const onOuterBoundary = (p: Pt): boolean =>
		Math.abs(p.x - halfW) < 1e-9 ||
		Math.abs(p.x + halfW) < 1e-9 ||
		Math.abs(p.y - halfD) < 1e-9 ||
		Math.abs(p.y + halfD) < 1e-9
	const boundaryPoints = new Map<string, Pt>()
	const addBoundary = (p: Pt) => {
		if (!onOuterBoundary(p)) return
		boundaryPoints.set(`${p.x}|${p.y}`, p)
	}
	for (const p of [...outer, ...region, ...notch]) addBoundary(p)
	// Build each outer side in CCW order, sorted along the side direction.
	const outerBoundary: Pt[] = []
	const corners: Pt[] = [
		{ x: -halfW, y: -halfD },
		{ x: halfW, y: -halfD },
		{ x: halfW, y: halfD },
		{ x: -halfW, y: halfD },
	]
	const outerSegments: [Pt, Pt][] = []
	for (let s = 0; s < 4; s++) {
		const a = corners[s]!
		const b = corners[(s + 1) % 4]!
		const alongX = a.y === b.y
		const points = [...boundaryPoints.values()].filter(
			(p) =>
				(alongX &&
					Math.abs(p.y - a.y) < 1e-9 &&
					p.x >= Math.min(a.x, b.x) - 1e-9 &&
					p.x <= Math.max(a.x, b.x) + 1e-9) ||
				(!alongX &&
					Math.abs(p.x - a.x) < 1e-9 &&
					p.y >= Math.min(a.y, b.y) - 1e-9 &&
					p.y <= Math.max(a.y, b.y) + 1e-9)
		)
		points.sort(
			(p, q) =>
				(alongX ? p.x - q.x : p.y - q.y) * Math.sign(alongX ? b.x - a.x || 1 : b.y - a.y || 1)
		)
		for (let i = 0; i + 1 < points.length; i++) {
			const p = points[i]!
			const q = points[i + 1]!
			if (Math.hypot(p.x - q.x, p.y - q.y) < 1e-9) continue
			outerBoundary.push(p)
			outerSegments.push([p, q])
		}
	}

	// Lower outer walls from the pocket floor to the far face.
	for (const [p, q] of outerSegments) {
		const a0 = vertex(p.x, p.y, pocketDepth)
		const b0 = vertex(q.x, q.y, pocketDepth)
		const a1 = vertex(p.x, p.y, height)
		const b1 = vertex(q.x, q.y, height)
		tri(a0, b0, b1)
		tri(a0, b1, a1)
	}

	// Far cap at z=height (outward +Z): fan from the centre over the CCW
	// subdivided outer boundary, so every wall top edge is shared exactly.
	const centre = vertex(0, 0, height)
	for (let i = 0; i < outerBoundary.length; i++) {
		const p = outerBoundary[i]!
		const q = outerBoundary[(i + 1) % outerBoundary.length]!
		const a = vertex(p.x, p.y, height)
		const b = vertex(q.x, q.y, height)
		tri(centre, a, b)
	}

	const mesh = Mesh.preservingTopology(faces, vectors)
	validateBuiltMesh(mesh, 'captive-pocket')
	return mesh as unknown as Mesh
}

// ---------------------------------------------------------------------------
// Public operation
// ---------------------------------------------------------------------------

interface ResolvedPocket {
	width: number
	depth: number
	height: number
	pocketWidth: number
	pocketLength: number
	pocketDepth: number
	slotEnabled: boolean
	slotWidth: number
	entrySide: FastenerEntrySide
}

export function fastenerSeat(options: FastenerSeatOptions = {}): FastenerSeatResult {
	if (!options || typeof options !== 'object' || Array.isArray(options))
		throw new Error('fastener seat: options must be an object')
	const kind = normalizeKind(options.kind)
	const id = options.id ?? kind
	if (typeof id !== 'string' || id.length === 0)
		throw new Error('fastener seat: id must be a non-empty string')
	const diagnostics = normalizeDiagnosticMode(options.diagnostics)
	const insertionFrame = resolveFrame(options.frame)
	const partFrame = resolveFrame(options.partFrame, insertionFrame)

	const height = options.height ?? 12
	assertPositive('height', height)
	const minWall = options.minWall ?? 1.2
	assertNonNegative('minWall', minWall)
	const approachDistance = options.approachDistance ?? 2
	assertNonNegative('approachDistance', approachDistance)
	const toolLength = options.toolLength ?? 20
	assertPositive('toolLength', toolLength)

	const allowance = resolveMatingAllowance(options)
	const appliedPerSide = allowance.perSideMm
	if (!Number.isFinite(appliedPerSide))
		throw new Error(`fastener seat: resolved allowance must be finite (got ${appliedPerSide})`)

	const isPocketKind = kind === 'nut-trap' || kind === 'captive-pocket'
	let localMesh: Mesh
	let measurements: FastenerSeatMeasurements
	let wall: FastenerWallReport
	let toolPath: FastenerToolPath
	let toolLocal: Mesh
	let toolWorld: Mesh

	if (isPocketKind) {
		const width = options.width ?? 20
		const depth = options.depth ?? 20
		assertPositive('width', width)
		assertPositive('depth', depth)
		const nutWidth = options.nutWidth ?? 5.5
		const nutLength = options.nutLength ?? 5.5
		const nutThickness = options.nutThickness ?? 3
		assertPositive('nutWidth', nutWidth)
		assertPositive('nutLength', nutLength)
		assertPositive('nutThickness', nutThickness)
		const pocketClearance = options.pocketClearance ?? 0.2
		assertNonNegative('pocketClearance', pocketClearance)
		const pocketWidth = options.pocketWidth ?? nutWidth + 2 * (pocketClearance + appliedPerSide)
		const pocketLength = options.pocketLength ?? nutLength + 2 * (pocketClearance + appliedPerSide)
		const pocketDepth = options.pocketDepth ?? nutThickness + 2 * (pocketClearance + appliedPerSide)
		assertPositive('pocketWidth', pocketWidth)
		assertPositive('pocketLength', pocketLength)
		assertPositive('pocketDepth', pocketDepth)
		if (!(pocketWidth < width))
			throw new Error(
				`fastener seat (${kind}): pocketWidth (${pocketWidth}mm) must be smaller than block width (${width}mm)`
			)
		if (!(pocketLength < depth))
			throw new Error(
				`fastener seat (${kind}): pocketLength (${pocketLength}mm) must be smaller than block depth (${depth}mm)`
			)
		if (!(pocketDepth < height))
			throw new Error(
				`fastener seat (${kind}): pocketDepth (${pocketDepth}mm) must be smaller than height (${height}mm)`
			)
		const slotEnabled = options.slot !== false
		const slotObj =
			typeof options.slot === 'object' && options.slot !== null ? options.slot : undefined
		const entrySide = normalizeEntrySide(slotObj?.side ?? options.entrySide, 'entrySide')
		const sideX = entrySide === '+x' || entrySide === '-x'
		const pocketPerpEntry = sideX ? pocketLength : pocketWidth
		const slotWidth = slotObj?.width ?? options.slotWidth ?? pocketPerpEntry
		if (slotEnabled) {
			assertPositive('slotWidth', slotWidth)
			if (slotWidth > pocketPerpEntry + 1e-12)
				throw new Error(
					`fastener seat (${kind}): slotWidth (${slotWidth}mm) must not exceed the pocket dimension perpendicular to entrySide ${entrySide} (${pocketPerpEntry}mm)`
				)
		}
		const resolved: ResolvedPocket = {
			width,
			depth,
			height,
			pocketWidth,
			pocketLength,
			pocketDepth,
			slotEnabled,
			slotWidth,
			entrySide,
		}
		localMesh = slotEnabled
			? buildPocketBlockLocal({
					width,
					depth,
					height,
					pocketWidth,
					pocketLength,
					pocketDepth,
					slotWidth,
					entrySide,
				})
			: buildPlainPocketBlockLocal(resolved)
		validateBuiltMesh(localMesh, kind)

		const floorThickness = height - pocketDepth
		const sideWallX = width / 2 - pocketWidth / 2
		const sideWallY = depth / 2 - pocketLength / 2
		const sides: FastenerWallSide[] = (['+x', '-x', '+y', '-y'] as const).map((side) => {
			const thicknessMm = side === '+x' || side === '-x' ? sideWallX : sideWallY
			const open = slotEnabled && side === entrySide
			return { side, thicknessMm: open ? 0 : thicknessMm, open }
		})
		const closedWalls = sides.filter((s) => !s.open).map((s) => s.thicknessMm)
		const minimumWall = Math.min(floorThickness, ...closedWalls)
		const samples = [
			...sides.map((s) => ({ label: `side:${s.side}`, thicknessMm: s.thicknessMm })),
			{ label: 'floor', thicknessMm: floorThickness },
		]
		wall = {
			requiredMinWallMm: minWall,
			minimumWallMm: minimumWall,
			ok: minimumWall >= minWall - 1e-9,
			floorThicknessMm: floorThickness,
			sides,
			samples,
		}
		measurements = {
			kind,
			heightMm: height,
			seatDiameterMm: pocketWidth,
			seatDepthMm: pocketDepth,
			pilotDiameterMm: 0,
			pilotDepthMm: 0,
			totalDepthMm: pocketDepth,
			floorThicknessMm: floorThickness,
			pocketWidthMm: pocketWidth,
			pocketLengthMm: pocketLength,
			pocketDepthMm: pocketDepth,
			...(slotEnabled ? { slotWidthMm: slotWidth, entrySide } : {}),
			bounds: boundsInFrame(localMesh, insertionFrame, partFrame),
		}

		if (slotEnabled) {
			// Lateral entry tool path: the envelope starts at the pocket's closed
			// side and extends outward through the entry face, so it never
			// reaches into material beyond the closed side. Its cross-section is
			// the slot width perpendicular to the entry side and the pocket depth
			// along the frame axis.
			const toolWidth = options.toolWidth ?? slotWidth
			assertPositive('toolWidth', toolWidth)
			const toolHeight = options.toolHeight ?? pocketDepth
			assertPositive('toolHeight', toolHeight)
			const lateralToolLength = toolLength
			const entryDirLocal =
				entrySide === '+x'
					? v3(1, 0, 0)
					: entrySide === '-x'
						? v3(-1, 0, 0)
						: entrySide === '+y'
							? v3(0, 1, 0)
							: v3(0, -1, 0)
			const pocketHalfAlong = sideX ? pocketWidth / 2 : pocketLength / 2
			const toolCenterAlong = -pocketHalfAlong + lateralToolLength / 2
			const toolRadius = sideX
				? v3(lateralToolLength / 2, toolWidth / 2, toolHeight / 2)
				: v3(toolWidth / 2, lateralToolLength / 2, toolHeight / 2)
			toolLocal = box({
				radius: toolRadius,
				center: v3(
					entryDirLocal.x * toolCenterAlong,
					entryDirLocal.y * toolCenterAlong,
					pocketDepth / 2
				),
			}) as unknown as Mesh
			toolWorld = insertionFrame.place(toolLocal) as Mesh
			const entryDirWorld = insertionFrame.direction(entryDirLocal)
			const outerHalfAlong = sideX ? width / 2 : depth / 2
			const shift = outerHalfAlong + pocketHalfAlong + approachDistance
			const from: V3 = [
				entryDirWorld[0] * shift,
				entryDirWorld[1] * shift,
				entryDirWorld[2] * shift,
			]
			const negate = (value: number) => (value === 0 ? 0 : -value)
			toolPath = {
				kind: 'lateral',
				direction: [negate(entryDirWorld[0]), negate(entryDirWorld[1]), negate(entryDirWorld[2])],
				from,
				to: [0, 0, 0],
				toolLengthMm: lateralToolLength,
				toolWidthMm: toolWidth,
				toolHeightMm: toolHeight,
			}
		} else {
			// A pocket without a lateral slot opens on the entry face, so the
			// access check follows the insertion axis from outside the entry.
			const axialToolWidth = options.toolWidth ?? pocketWidth
			assertPositive('toolWidth', axialToolWidth)
			const axialToolHeight = options.toolHeight ?? pocketLength
			assertPositive('toolHeight', axialToolHeight)
			const axialToolLength = toolLength
			toolLocal = box({
				radius: v3(axialToolWidth / 2, axialToolHeight / 2, axialToolLength / 2),
				center: v3(0, 0, -axialToolLength / 2),
			}) as unknown as Mesh
			toolWorld = insertionFrame.place(toolLocal) as Mesh
			const inward = insertionFrame.direction(v3(0, 0, 1))
			const clean = (value: number) => (value === 0 ? 0 : value)
			const from: V3 = [
				-inward[0] * approachDistance,
				-inward[1] * approachDistance,
				-inward[2] * approachDistance,
			]
			toolPath = {
				kind: 'axial',
				direction: [clean(inward[0]), clean(inward[1]), clean(inward[2])],
				from,
				to: [0, 0, 0],
				toolLengthMm: axialToolLength,
				toolWidthMm: axialToolWidth,
				toolHeightMm: axialToolHeight,
			}
		}
	} else {
		const outerDiameter = options.outerDiameter ?? 12
		assertPositive('outerDiameter', outerDiameter)
		const segments = options.segments ?? 32
		if (!Number.isInteger(segments) || segments < 3)
			throw new Error(`fastener seat: segments must be an integer >= 3 (got ${String(segments)})`)
		const pilotDiameter = options.pilotDiameter ?? 3
		assertPositive('pilotDiameter', pilotDiameter)
		const pilotThrough = options.pilotThrough ?? false
		if (typeof pilotThrough !== 'boolean')
			throw new Error('fastener seat: pilotThrough must be a boolean')
		const defaultInsertDepth = kind === 'heat-set-insert' ? 6 : kind === 'screw-boss' ? 5 : 0
		const insertDepth = options.insertDepth ?? defaultInsertDepth
		assertNonNegative('insertDepth', insertDepth)
		const insertDiameter =
			options.insertDiameter ?? (kind === 'heat-set-insert' ? 5 : kind === 'screw-boss' ? 4.2 : 0)
		assertNonNegative('insertDiameter', insertDiameter)
		const defaultPilotDepth = kind === 'pilot' ? 8 : 4
		const pilotDepthInput = options.pilotDepth ?? defaultPilotDepth
		assertPositive('pilotDepth', pilotDepthInput)
		const seatActive = kind !== 'pilot' && insertDepth > 0
		if (seatActive) {
			assertPositive('insertDiameter', insertDiameter)
			if (!(insertDiameter > pilotDiameter))
				throw new Error(
					`fastener seat (${kind}): insertDiameter (${insertDiameter}mm) must be larger than pilotDiameter (${pilotDiameter}mm)`
				)
			if (!(insertDepth < height))
				throw new Error(
					`fastener seat (${kind}): insertDepth (${insertDepth}mm) must be smaller than height (${height}mm)`
				)
		}
		const pilotDepth = pilotThrough
			? Math.max(0, height - (seatActive ? insertDepth : 0))
			: pilotDepthInput
		const totalDepth = pilotThrough ? height : (seatActive ? insertDepth : 0) + pilotDepth
		if (!pilotThrough && !(totalDepth < height))
			throw new Error(
				`fastener seat (${kind}): total recess depth (${totalDepth}mm) must be smaller than height (${height}mm)`
			)

		const effectivePilotDiameter = pilotDiameter + 2 * appliedPerSide
		const effectiveInsertDiameter = insertDiameter + 2 * appliedPerSide
		if (!(effectivePilotDiameter > 0) || !Number.isFinite(effectivePilotDiameter))
			throw new Error(
				`fastener seat (${kind}): pilot clearance eliminates pilot diameter (allowance ${appliedPerSide}mm per side)`
			)
		const widestDiameter = seatActive ? effectiveInsertDiameter : effectivePilotDiameter
		if (!(widestDiameter > 0) || !Number.isFinite(widestDiameter))
			throw new Error(
				`fastener seat (${kind}): clearance eliminates seat diameter (allowance ${appliedPerSide}mm per side)`
			)
		const radialWall = outerDiameter / 2 - widestDiameter / 2
		if (!(radialWall > 0))
			throw new Error(
				`fastener seat (${kind}): seat diameter (${widestDiameter}mm) does not fit inside outerDiameter (${outerDiameter}mm)`
			)

		// Circular host in local coordinates (z from 0 at the entry face to height).
		const hostPrimitive = cylinder({
			radius: outerDiameter / 2,
			height,
			center: v3(0, 0, height / 2),
			segments,
		})
		const host = new Mesh(hostPrimitive.faces, hostPrimitive.vectors) as unknown as Mesh
		const holeSpec = seatActive
			? {
					origin: [0, 0, 0] as V3,
					z: [0, 0, 1] as V3,
					diameter: effectivePilotDiameter,
					...(pilotThrough ? { through: true } : { depth: totalDepth }),
					counterbore: {
						diameter: effectiveInsertDiameter,
						depth: insertDepth,
					},
					segments,
				}
			: {
					origin: [0, 0, 0] as V3,
					z: [0, 0, 1] as V3,
					diameter: effectivePilotDiameter,
					...(pilotThrough ? { through: true } : { depth: totalDepth }),
					segments,
				}
		const holed = holesMesh(host, [holeSpec])
		if (holed && typeof (holed as Promise<unknown>).then === 'function')
			throw new Error(
				`fastener seat (${kind}): the hole API unexpectedly required an asynchronous Boolean backend for an axial planar recess`
			)
		localMesh = holed as Mesh
		validateBuiltMesh(localMesh, kind)

		const floorThickness = pilotThrough ? 0 : height - totalDepth
		const wallSamples = Array.from({ length: 8 }, (_, i) => ({
			label: `radial-${i * 45}`,
			thicknessMm: radialWall,
		}))
		if (!pilotThrough) wallSamples.push({ label: 'floor', thicknessMm: floorThickness })
		const minimumWall = pilotThrough ? radialWall : Math.min(radialWall, floorThickness)
		wall = {
			requiredMinWallMm: minWall,
			minimumWallMm: minimumWall,
			ok: minimumWall >= minWall - 1e-9,
			floorThicknessMm: floorThickness,
			radialWallMm: radialWall,
			samples: wallSamples,
		}
		measurements = {
			kind,
			heightMm: height,
			seatDiameterMm: widestDiameter,
			seatDepthMm: seatActive ? insertDepth : 0,
			pilotDiameterMm: effectivePilotDiameter,
			pilotDepthMm: pilotDepth,
			totalDepthMm: totalDepth,
			floorThicknessMm: floorThickness,
			outerDiameterMm: outerDiameter,
			bounds: boundsInFrame(localMesh, insertionFrame, partFrame),
		}

		// Axial driver envelope: a cylinder whose tip meets the entry face and
		// whose body extends outward along -Z.
		const toolDiameter =
			options.toolDiameter ?? Math.max(widestDiameter, effectivePilotDiameter) + 2
		assertPositive('toolDiameter', toolDiameter)
		const toolPrimitive = cylinder({
			radius: toolDiameter / 2,
			height: toolLength,
			center: v3(0, 0, -toolLength / 2),
			segments,
		})
		toolLocal = new Mesh(toolPrimitive.faces, toolPrimitive.vectors) as unknown as Mesh
		toolWorld = insertionFrame.place(toolLocal) as Mesh
		const inward = insertionFrame.direction(v3(0, 0, 1))
		const from: V3 = [
			-inward[0] * approachDistance,
			-inward[1] * approachDistance,
			-inward[2] * approachDistance,
		]
		toolPath = {
			kind: 'axial',
			direction: [inward[0], inward[1], inward[2]],
			from,
			to: [0, 0, 0],
			toolDiameterMm: toolDiameter,
			toolLengthMm: toolLength,
		}
	}

	const part = insertionFrame.place(localMesh) as Mesh

	let assembly: AssemblyCheckReport | null = null
	const obstructions: FastenerSeatObstruction[] = []
	if (options.obstacles && options.obstacles.length > 0) {
		const pathOptions: Parameters<typeof checkAssemblyPath>[0] = {
			moving: { id: `fastener-tool:${id}`, mesh: toolWorld },
			obstacles: options.obstacles,
			path: { kind: 'insert', from: toolPath.from, to: toolPath.to },
			partFrame,
			diagnostics: 'silent',
			...(options.samples !== undefined ? { samples: options.samples } : {}),
			...(options.samplingBudget !== undefined ? { samplingBudget: options.samplingBudget } : {}),
			...(options.nearContact !== undefined ? { nearContact: options.nearContact } : {}),
			...(options.minPoseSpacing !== undefined ? { minPoseSpacing: options.minPoseSpacing } : {}),
			...(options.maxRefinementDepth !== undefined
				? { maxRefinementDepth: options.maxRefinementDepth }
				: {}),
			...(options.contactTolerance !== undefined
				? { contactTolerance: options.contactTolerance }
				: {}),
		}
		assembly = checkAssemblyPath(pathOptions)
		const seen = new Set<string>()
		for (const contact of assembly.collisions) {
			if (seen.has(contact.obstacleId)) continue
			seen.add(contact.obstacleId)
			obstructions.push({
				seatId: id,
				obstacleId: contact.obstacleId,
				poseT: contact.poseT,
				measuredGapMm: contact.measuredGapMm,
				toleranceExtreme: contact.toleranceExtreme,
				witness: contact.witness,
			})
		}
	}

	const accessibility: FastenerSeatReport['accessibility'] =
		obstructions.length > 0
			? 'blocked'
			: assembly && assembly.status === 'unresolved'
				? 'unresolved'
				: 'clear'
	const first = obstructions[0]
	const accessText =
		accessibility === 'clear'
			? 'tool path clear'
			: accessibility === 'unresolved'
				? 'tool path unresolved'
				: `tool path blocked: ${first!.obstacleId} intersects the ${toolPath.kind} path for seat "${id}" at t=${first!.poseT.toFixed(3)} (${first!.measuredGapMm.toFixed(3)} mm)`
	const dimensionText = isPocketKind
		? `pocket ${measurements.pocketWidthMm!.toFixed(3)} x ${measurements.pocketLengthMm!.toFixed(3)} x ${measurements.pocketDepthMm!.toFixed(3)} mm, floor ${measurements.floorThicknessMm.toFixed(3)} mm`
		: `${measurements.seatDiameterMm.toFixed(3)} mm seat ${measurements.seatDepthMm.toFixed(3)} mm deep, ${measurements.pilotDiameterMm.toFixed(3)} mm pilot ${measurements.pilotDepthMm.toFixed(3)} mm deep, floor ${measurements.floorThicknessMm.toFixed(3)} mm`
	const message = `fastener seat (${kind}, "${id}"): ${accessText}; ${dimensionText}, minimum wall ${wall.minimumWallMm.toFixed(3)} mm (required ${wall.requiredMinWallMm.toFixed(3)} mm)`

	if (accessibility === 'blocked' && first) {
		recordAutomaticDiagnostic(diagnostics, {
			severity: 'error',
			code: 'fastener-tool-blocked',
			source: 'fastener-seats',
			message,
			details: {
				seatId: id,
				kind,
				pathKind: toolPath.kind,
				direction: [...toolPath.direction],
				obstruction: {
					obstacleId: first.obstacleId,
					poseT: first.poseT,
					measuredGapMm: first.measuredGapMm,
					toleranceExtreme: first.toleranceExtreme,
				},
				obstructions: obstructions.map((entry) => ({ ...entry })),
			},
		})
	} else if (accessibility === 'unresolved' && assembly) {
		recordAutomaticDiagnostic(diagnostics, {
			severity: 'warning',
			code: 'fastener-tool-unresolved',
			source: 'fastener-seats',
			message,
			details: {
				seatId: id,
				kind,
				pathKind: toolPath.kind,
				unresolvedIntervals: assembly.unresolvedIntervals.map((interval) => ({ ...interval })),
				poseSpacing: assembly.poseSpacing,
				uncertaintyMm: assembly.uncertaintyMm,
			},
		})
	}
	if (!wall.ok) {
		recordAutomaticDiagnostic(diagnostics, {
			severity: 'warning',
			code: 'fastener-wall-thin',
			source: 'fastener-seats',
			message,
			details: {
				seatId: id,
				kind,
				minimumWallMm: wall.minimumWallMm,
				requiredMinWallMm: wall.requiredMinWallMm,
				floorThicknessMm: wall.floorThicknessMm,
				radialWallMm: wall.radialWallMm,
			},
		})
	}

	const report: FastenerSeatReport = {
		id,
		kind,
		partFrame: frameReport(partFrame),
		measurements,
		wall,
		allowance: {
			requestedClearancePerSideMm: allowance.perSideMm,
			appliedPerSideMm: appliedPerSide,
			source: allowance.source,
			...(allowance.diagnostic ? { diagnostic: allowance.diagnostic } : {}),
		},
		accessibility,
		accessible: accessibility === 'clear',
		toolPath,
		assembly,
		obstructions,
		message,
	}
	return { part, report }
}

/** Direct rectangular pocket block with no lateral slot (pocket open at entry). */
function buildPlainPocketBlockLocal(dims: ResolvedPocket): Mesh {
	const { width, depth, height, pocketWidth, pocketLength, pocketDepth } = dims
	const halfW = width / 2
	const halfD = depth / 2
	const pw = pocketWidth / 2
	const pl = pocketLength / 2
	const outer: Pt[] = ensureCCW([
		{ x: -halfW, y: -halfD },
		{ x: halfW, y: -halfD },
		{ x: halfW, y: halfD },
		{ x: -halfW, y: halfD },
	])
	const pocket: Pt[] = ensureCCW([
		{ x: -pw, y: -pl },
		{ x: pw, y: -pl },
		{ x: pw, y: pl },
		{ x: -pw, y: pl },
	])
	const vectors: Vector3[] = []
	const indexByKey = new Map<string, number>()
	const vertex = (x: number, y: number, z: number): number => {
		const key = `${Object.is(x, -0) ? 0 : x}|${Object.is(y, -0) ? 0 : y}|${Object.is(z, -0) ? 0 : z}`
		const existing = indexByKey.get(key)
		if (existing !== undefined) return existing
		const index = vectors.length
		vectors.push(v3(x, y, z))
		indexByKey.set(key, index)
		return index
	}
	const faces: [number, number, number][] = []
	const tri = (a: number, b: number, c: number) => {
		if (a !== b && b !== c && a !== c) faces.push([a, b, c])
	}
	const orientCap = (
		poly: readonly Pt[],
		z: number,
		normalZ: 1 | -1,
		holes: readonly Pt[][] = []
	) => {
		const flat: number[] = []
		for (const p of poly) flat.push(p.x, p.y)
		const holeIndices: number[] = []
		for (const hole of holes) {
			holeIndices.push(flat.length / 2)
			const cw = signedArea(hole) > 0 ? [...hole].reverse() : hole
			for (const p of cw) flat.push(p.x, p.y)
		}
		const tris = earcut(flat, holeIndices.length ? holeIndices : undefined)
		if (!tris || tris.length < 3)
			throw new Error('fastener seat: plain pocket cap triangulation failed')
		const allPoints = [...poly, ...holes.flatMap((h) => (signedArea(h) > 0 ? [...h].reverse() : h))]
		for (let t = 0; t + 2 < tris.length; t += 3) {
			const i0 = tris[t]!
			const i1 = tris[t + 1]!
			const i2 = tris[t + 2]!
			const a = allPoints[i0]!
			const b = allPoints[i1]!
			const c = allPoints[i2]!
			const area2 = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
			if (Math.sign(area2) === 0) continue
			const pa = vertex(a.x, a.y, z)
			const pb = vertex(b.x, b.y, z)
			const pc = vertex(c.x, c.y, z)
			if (area2 > 0 === normalZ > 0) tri(pa, pb, pc)
			else tri(pa, pc, pb)
		}
	}
	// Entry face with the pocket opening (outer CCW minus CW hole).
	orientCap(outer, 0, -1, [pocket])
	// Pocket floor at z=pocketDepth facing -Z.
	orientCap(pocket, pocketDepth, -1)
	// Pocket walls (inward into the pocket: pocket polygon CCW wall faces inward).
	for (let i = 0; i < pocket.length; i++) {
		const a = pocket[i]!
		const b = pocket[(i + 1) % pocket.length]!
		const a0 = vertex(a.x, a.y, 0)
		const b0 = vertex(b.x, b.y, 0)
		const a1 = vertex(a.x, a.y, pocketDepth)
		const b1 = vertex(b.x, b.y, pocketDepth)
		// Pocket wall faces the void (inward): reverse winding relative to outer wall.
		tri(a0, b1, b0)
		tri(a0, a1, b1)
	}
	// Outer walls from entry to far face, then far cap.
	for (let i = 0; i < outer.length; i++) {
		const a = outer[i]!
		const b = outer[(i + 1) % outer.length]!
		const a0 = vertex(a.x, a.y, 0)
		const b0 = vertex(b.x, b.y, 0)
		const a1 = vertex(a.x, a.y, height)
		const b1 = vertex(b.x, b.y, height)
		tri(a0, b0, b1)
		tri(a0, b1, a1)
	}
	orientCap(outer, height, 1)
	const mesh = Mesh.preservingTopology(faces, vectors)
	validateBuiltMesh(mesh, 'captive-pocket')
	return mesh as unknown as Mesh
}
