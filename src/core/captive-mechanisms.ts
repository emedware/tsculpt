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
import { analyzeGeometry } from './geometry-utils'
import {
	type FrameOptions,
	LocalFrameBase,
	type Vec3Input,
	frameBase,
} from './local-coordinate-frames'
import {
	type ManufacturingCompensation,
	type MatingPairOptions,
	applyManufacturingCompensation,
	resolveMatingAllowance,
} from './manufacturing'
import { v3 } from './types'
import type { AMesh } from './types/mesh'
import { Mesh } from './types/mesh'

/**
 * Captive mechanisms (`tsculpt/manufacturing`): print-in-place hinges,
 * sliders and captive pin joints that keep their moving bodies independent.
 *
 * Each mechanism is built as separate closed solids in its local frame:
 * - `hinge`: a retained pin (`pin`, fixed) and two separate leaves
 *   (`leaf-a` fixed, `leaf-b` moving) that rotate about the local +Z axis.
 * - `slider`: a C-channel rail (`rail`, fixed) with retention lips and a
 *   captured carriage (`carriage`, moving) that translates along local +X.
 * - `captive`: a bushing (`collar`, fixed) and a headed pin (`pin`, moving)
 *   that rotate about the local +Z axis while the heads keep it captive.
 *
 * The full clearance envelope is swept over the travel interval with
 * `checkAssemblyPath`, build-plane first-layer expansion is evaluated for
 * fusion, and sacrificial supports can be checked along a removal corridor.
 * Measurements stay in the part frame, compensation is applied once in build
 * coordinates, and calibration is resolved per call.
 */

type Pt = { x: number; y: number }
type V3 = [number, number, number]

export const CAPTIVE_MECHANISM_KINDS = ['hinge', 'slider', 'captive'] as const
export type CaptiveMechanismKind = (typeof CAPTIVE_MECHANISM_KINDS)[number]

export type CaptiveBodyRole = 'moving' | 'fixed'
export type CaptivePartName = 'pin' | 'leaf' | 'rail' | 'carriage' | 'collar'

export interface CaptiveMechanismCompensation extends ManufacturingCompensation {
	/**
	 * First-layer (elephant-foot) outward expansion in mm added on top of the
	 * manufactured geometry when evaluating the build plane. Default `0`.
	 */
	firstLayerExpansionMm?: number
}

export interface CaptiveSupportRemoval {
	/** Removal direction in build coordinates. Defaults to the mechanism option. */
	direction?: Vec3Input
	/** Removal corridor length in mm. Defaults to the mechanism option. */
	distance?: number
}

export interface CaptiveSupport {
	/** Stable support identifier used in reports and diagnostics. Default `support-<index>`. */
	id?: string
	/** Sacrificial material mesh in build coordinates. */
	mesh: AMesh
	/** Removal corridor override for this support. */
	removal?: CaptiveSupportRemoval
}

export interface CaptiveBodyIds {
	pin?: string
	leafA?: string
	leafB?: string
	rail?: string
	carriage?: string
	collar?: string
}

export interface CaptiveMechanismOptions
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
	/** Mechanism identifier used in reports and diagnostics. Defaults to the kind. */
	id?: string
	/** Feature family. Default `'hinge'`. */
	kind?: CaptiveMechanismKind
	/** Stable body identifiers, each unique and non-empty. */
	bodyIds?: CaptiveBodyIds
	/** Mechanism frame in build coordinates (origin on the hinge/collar axis or rail centre, +Z up). */
	frame?: FrameOptions | LocalFrameBase
	/** Frame for reported measurements and bounds. Defaults to `frame`. */
	partFrame?: FrameOptions | LocalFrameBase
	/** Circular sampling resolution. Default `32`. */
	segments?: number

	/** Hinge and captive pin radius (mm). Default `2`. */
	pinRadius?: number
	/** Hinge and captive shaft length between head inner faces (mm). Default `12` (hinge), derived for captive. */
	pinLength?: number
	/** Retaining head radius (mm). Defaults to `pinRadius + max(1, clearance)`. */
	headRadius?: number
	/** Retaining head axial thickness (mm). Default `1.5`. */
	headThickness?: number
	/** Radial knuckle/collar wall outside the pin radius (mm). Default `2`. */
	knuckleWall?: number
	/** Leaf length from the hinge axis to the tip (mm). Default `14`. */
	leafLength?: number
	/** Leaf plate thickness across local Y (mm). Default `2.4`. */
	leafThickness?: number
	/** Axial gap between the two leaves (mm). Default `0.4`. */
	leafGap?: number
	/** Captive collar axial height (mm). Default `6`. */
	collarHeight?: number

	/** Slider rail length along local X (mm). Defaults to `carriageLength + travel + margins`. */
	railLength?: number
	/** Slider carriage length along local X (mm). Default `12`. */
	carriageLength?: number
	/** Slider carriage width along local Y (mm). Default `6`. */
	carriageWidth?: number
	/** Slider rail height along local Z (mm). Default `8`. */
	railHeight?: number
	/** Slider rail floor thickness (mm). Default `2`. */
	floorThickness?: number
	/** Slider outer side wall thickness (mm). Default `2`. */
	railWall?: number
	/** Slider retention lip thickness along Z (mm). Default `1.5`. */
	lipThickness?: number
	/** Slider retention lip overhang along Y (mm). Default `1.5`. */
	lipWidth?: number
	/** Slider linear travel along local +X (mm). Default `10`. */
	travel?: number

	/** Hinge/captive rotation start angle (radians). Default `0`. */
	fromAngle?: number
	/** Hinge/captive rotation end angle (radians). Default `π/2` (90°). */
	toAngle?: number

	/** Coarse path subdivisions for the full travel check. Default `8`. */
	samples?: number
	/** Number of uniform poses in `report.gapSweep` (including both endpoints). Default `9`. */
	gapSamples?: number
	/** Maximum pose evaluations used by the travel and support checks. */
	samplingBudget?: number
	/** Refinement trigger distance (mm). */
	nearContact?: number
	/** Refinement spacing limit. */
	minPoseSpacing?: number
	/** Maximum bisection depth. */
	maxRefinementDepth?: number
	/** Triangle contact tolerance (mm). */
	contactTolerance?: number
	/** External fixed obstacles in build coordinates for the travel sweep. */
	obstacles?: readonly AssemblyPart[]

	/** Build-plane height in build coordinates (mm). Default `0`. */
	buildPlaneZ?: number
	/** Build layer height used to report affected layers (mm). Default `0.2`. */
	layerHeight?: number
	/** First-layer relief/expansion band height (mm). Defaults to compensation band or `layerHeight`. */
	firstLayerHeight?: number
	/** First-layer outward expansion in mm. Wins over compensation's value when set. */
	firstLayerExpansion?: number
	/** Build-coordinate process compensation applied once to each body. */
	compensation?: CaptiveMechanismCompensation

	/** Sacrificial supports whose removal corridors are checked against the mechanism. */
	supports?: readonly CaptiveSupport[]
	/** Default support removal direction in build coordinates. Default `[0, 0, 1]`. */
	removalDirection?: Vec3Input
	/** Default support removal corridor length (mm). Default `20`. */
	removalDistance?: number

	/** Diagnostic mode for automatic findings. Default `'auto'`. */
	diagnostics?: DiagnosticMode
}

export interface CaptiveBodyReport {
	id: string
	role: CaptiveBodyRole
	part: CaptivePartName
	/** Bounds in the part frame. */
	bounds: { min: V3; max: V3 }
	volumeMm3: number
	watertight: boolean
	manifold: boolean
}

export interface CaptiveGapSample {
	t: number
	/** Rotation angle in radians, or linear travel in mm. */
	parameter: number
	angleRadians?: number
	travelMm?: number
	minimumGapMm: number | null
	obstacleId: string | null
	status: 'clear' | 'collision' | 'unresolved'
}

export interface CaptiveFirstLayerLayer {
	index: number
	zMinMm: number
	zMaxMm: number
	movingPresent: boolean
	fixedPresent: boolean
	gapMm: number | null
	fused: boolean
}

export interface CaptiveFirstLayerReport {
	buildPlaneZMm: number
	layerHeightMm: number
	bandHeightMm: number
	expansionMm: number
	nominalGapMm: number | null
	effectiveGapMm: number | null
	fused: boolean
	layers: CaptiveFirstLayerLayer[]
	affectedLayers: CaptiveFirstLayerLayer[]
	potentialFusionLayers: number[]
	message: string
}

export interface CaptiveSupportObstruction {
	obstacleId: string
	poseT: number
	measuredGapMm: number
	toleranceExtreme: AssemblyToleranceExtreme
	witness: AssemblyWitness
}

export interface CaptiveSupportReport {
	id: string
	trapped: boolean
	status: 'clear' | 'blocked' | 'unresolved'
	/** Support bounds in the part frame. */
	location: { min: V3; max: V3 }
	/** Removal corridor translation in build coordinates. */
	removalPath: {
		direction: V3
		distanceMm: number
		from: V3
		to: V3
	}
	obstructions: CaptiveSupportObstruction[]
	assembly: AssemblyCheckReport
}

export interface CaptiveTravelReport {
	kind: 'rotation' | 'translation'
	from: number
	to: number
	unit: 'radians' | 'mm'
	fromAngleRadians?: number
	toAngleRadians?: number
	travelMm?: number
	ok: boolean
	status: 'clear' | 'collision' | 'unresolved'
	minimumGapMm: number | null
	minimumGapSample?: CaptiveGapSample
	assembly: AssemblyCheckReport
}

export interface CaptiveMechanismMeasurements {
	kind: CaptiveMechanismKind
	clearanceMm: number
	pinRadiusMm?: number
	pinLengthMm?: number
	headRadiusMm?: number
	pinCaptive?: boolean
	leafSeparationMm?: number
	leavesSeparate?: boolean
	railLengthMm?: number
	carriageLengthMm?: number
	carriageWidthMm?: number
	railHeightMm?: number
	floorThicknessMm?: number
	travel: {
		kind: 'rotation' | 'translation'
		from: number
		to: number
		unit: 'radians' | 'mm'
	}
	/** Per-body bounds in the part frame keyed by body id. */
	bounds: Record<string, { min: V3; max: V3 }>
}

export interface CaptiveMechanismReport {
	id: string
	kind: CaptiveMechanismKind
	ok: boolean
	partFrame: {
		origin: V3
		xAxis: V3
		yAxis: V3
		zAxis: V3
		handedness: 1 | -1
	}
	allowance: {
		appliedPerSideMm: number
		source: 'explicit' | 'calibration' | 'default' | 'none'
		diagnostic?: string
		calibrationKey?: string
	}
	movingBodyId: string
	fixedBodyIds: string[]
	bodies: CaptiveBodyReport[]
	measurements: CaptiveMechanismMeasurements
	travel: CaptiveTravelReport
	gapSweep: CaptiveGapSample[]
	firstLayer: CaptiveFirstLayerReport
	supports: CaptiveSupportReport[]
	trappedSupports: string[]
	message: string
}

export interface CaptiveMechanismBody {
	id: string
	role: CaptiveBodyRole
	part: CaptivePartName
	mesh: Mesh
}

export interface CaptiveMechanismResult {
	bodies: CaptiveMechanismBody[]
	/** Moving body mesh (alias of the moving entry in `bodies`). */
	moving: Mesh
	/** Fixed body meshes in declaration order. */
	fixed: Mesh[]
	/** Pin mesh when the mechanism has one (`hinge` fixed pin or `captive` moving pin). */
	pin?: Mesh
	/** Leaf meshes in `[leaf-a, leaf-b]` order for a hinge. */
	leaves?: { id: string; mesh: Mesh }[]
	rail?: Mesh
	carriage?: Mesh
	collar?: Mesh
	report: CaptiveMechanismReport
}

// ---------------------------------------------------------------------------
// Validation and geometry helpers
// ---------------------------------------------------------------------------

function assertFinite(name: string, value: number): void {
	if (typeof value !== 'number' || !Number.isFinite(value))
		throw new Error(`captive mechanism: ${name} must be a finite number, got ${String(value)}`)
}

function assertPositive(name: string, value: number): void {
	assertFinite(name, value)
	if (!(value > 0)) throw new Error(`captive mechanism: ${name} must be positive, got ${value}`)
}

function assertNonNegative(name: string, value: number): void {
	assertFinite(name, value)
	if (value < 0) throw new Error(`captive mechanism: ${name} must not be negative, got ${value}`)
}

function parseV3(value: Vec3Input, label: string): V3 {
	const raw = Array.isArray(value)
		? [value[0], value[1], value[2]]
		: [(value as { x?: number })?.x, (value as { y?: number })?.y, (value as { z?: number })?.z]
	if (
		raw.length !== 3 ||
		!raw.every((c) => typeof c === 'number' && Number.isFinite(c)) ||
		(Array.isArray(value) && value.length !== 3)
	)
		throw new Error(`captive mechanism: ${label} must have finite components`)
	return [raw[0]!, raw[1]!, raw[2]!]
}

function normalizeVec(value: Vec3Input, label: string): V3 {
	const v = parseV3(value, label)
	const length = Math.hypot(v[0], v[1], v[2])
	if (!(length > 0)) throw new Error(`captive mechanism: ${label} must be a non-zero vector`)
	return [v[0] / length, v[1] / length, v[2] / length]
}

function normalizeKind(kind: unknown): CaptiveMechanismKind {
	if (kind === undefined) return 'hinge'
	if (typeof kind !== 'string' || !(CAPTIVE_MECHANISM_KINDS as readonly string[]).includes(kind))
		throw new Error(
			`captive mechanism: unknown kind ${JSON.stringify(kind)} (expected ${CAPTIVE_MECHANISM_KINDS.join(', ')})`
		)
	return kind as CaptiveMechanismKind
}

function resolveFrame(
	value: FrameOptions | LocalFrameBase | undefined,
	fallback?: LocalFrameBase
): LocalFrameBase {
	if (value === undefined) return fallback ?? frameBase()
	return value instanceof LocalFrameBase ? value : frameBase(value)
}

function frameReport(frame: LocalFrameBase): CaptiveMechanismReport['partFrame'] {
	return {
		origin: [frame.origin[0]!, frame.origin[1]!, frame.origin[2]!],
		xAxis: [frame.xAxis[0]!, frame.xAxis[1]!, frame.xAxis[2]!],
		yAxis: [frame.yAxis[0]!, frame.yAxis[1]!, frame.yAxis[2]!],
		zAxis: [frame.zAxis[0]!, frame.zAxis[1]!, frame.zAxis[2]!],
		handedness: frame.handedness,
	}
}

function boundsWorldInFrame(mesh: AMesh, toFrame: LocalFrameBase): { min: V3; max: V3 } {
	const inverse = toFrame.inverse()
	const min: V3 = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY]
	const max: V3 = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY]
	for (const vector of mesh.vectors) {
		const point = inverse.point([vector[0]!, vector[1]!, vector[2]!])
		for (let k = 0; k < 3; k++) {
			if (point[k]! < min[k]!) min[k] = point[k]!
			if (point[k]! > max[k]!) max[k] = point[k]!
		}
	}
	return { min, max }
}

function worldZRange(mesh: AMesh): { min: number; max: number } {
	let min = Number.POSITIVE_INFINITY
	let max = Number.NEGATIVE_INFINITY
	for (const vector of mesh.vectors) {
		const z = vector[2]!
		if (z < min) min = z
		if (z > max) max = z
	}
	return { min, max }
}

function signedArea(points: readonly Pt[]): number {
	let area = 0
	for (let i = 0; i < points.length; i++) {
		const a = points[i]!
		const b = points[(i + 1) % points.length]!
		area += a.x * b.y - b.x * a.y
	}
	return area / 2
}

function toCCW(points: readonly Pt[]): Pt[] {
	return signedArea(points) < 0 ? [...points].reverse() : [...points]
}

function circlePoints(radius: number, segments: number, cx = 0, cy = 0): Pt[] {
	const points: Pt[] = []
	for (let i = 0; i < segments; i++) {
		const angle = (2 * Math.PI * i) / segments
		points.push({ x: cx + radius * Math.cos(angle), y: cy + radius * Math.sin(angle) })
	}
	return points
}

function orientPositive(mesh: Mesh, label: string): Mesh {
	let current = mesh
	let stats = analyzeGeometry(current, { diagnostics: 'silent' })
	if (stats.signedVolume < 0) {
		const flipped = current.faces.map(([a, b, c]) => [a, c, b] as [number, number, number])
		const vectors = current.vectors.map((v) => v3(v[0]!, v[1]!, v[2]!))
		current = Mesh.preservingTopology(flipped, vectors) as unknown as Mesh
		stats = analyzeGeometry(current, { diagnostics: 'silent' })
	}
	if (
		!stats.isWatertight ||
		!stats.isManifold ||
		!stats.isConsistentOrientation ||
		!(stats.signedVolume > 0) ||
		stats.degenerateFaces > 0
	)
		throw new Error(
			`captive mechanism: ${label} failed validation (watertight=${stats.isWatertight}, manifold=${stats.isManifold}, consistentOrientation=${stats.isConsistentOrientation}, signedVolume=${stats.signedVolume}, degenerateFaces=${stats.degenerateFaces}): ${stats.issues.join('; ') || stats.printability}`
		)
	return current
}

type PointMap = (u: number, v: number, w: number) => ReturnType<typeof v3>

function extrudeProfile(
	outerInput: readonly Pt[],
	holesInput: readonly (readonly Pt[])[],
	map: PointMap,
	wMin: number,
	wMax: number,
	label: string
): Mesh {
	if (!(wMax > wMin))
		throw new Error(`captive mechanism: ${label} extrusion height must be positive`)
	const outer = toCCW(outerInput)
	if (outer.length < 3) throw new Error(`captive mechanism: ${label} profile has too few points`)
	for (const p of outer)
		if (!Number.isFinite(p.x) || !Number.isFinite(p.y))
			throw new Error(`captive mechanism: ${label} profile has non-finite points`)
	const holes = holesInput.map((hole) => {
		const ccw = toCCW(hole)
		if (ccw.length < 3)
			throw new Error(`captive mechanism: ${label} hole profile has too few points`)
		return [...ccw].reverse()
	})
	const allPoints = [...outer, ...holes.flat()]
	const flat: number[] = []
	for (const p of allPoints) flat.push(p.x, p.y)
	const holeIndices: number[] = []
	let offset = outer.length
	for (const hole of holes) {
		holeIndices.push(offset)
		offset += hole.length
	}
	let triangles: number[] | undefined
	try {
		triangles = earcut(flat, holeIndices.length ? holeIndices : undefined)
	} catch {
		triangles = undefined
	}
	if (!triangles || triangles.length < 3 || triangles.length % 3 !== 0)
		throw new Error(`captive mechanism: ${label} profile triangulation failed`)

	const n = allPoints.length
	const vectors = [
		...allPoints.map((p) => map(p.x, p.y, wMin)),
		...allPoints.map((p) => map(p.x, p.y, wMax)),
	]
	const faces: [number, number, number][] = []
	const tri = (a: number, b: number, c: number) => {
		if (a !== b && b !== c && a !== c) faces.push([a, b, c])
	}
	for (let t = 0; t + 2 < triangles.length; t += 3) {
		const a = triangles[t]!
		const b = triangles[t + 1]!
		const c = triangles[t + 2]!
		// Bottom cap (-w) reverses the CCW cap; top cap (+w) keeps it.
		tri(a, c, b)
		tri(n + a, n + b, n + c)
	}
	const sides = (ring: readonly Pt[], ringOffset: number) => {
		const count = ring.length
		for (let i = 0; i < count; i++) {
			const j = (i + 1) % count
			const loI = ringOffset + i
			const loJ = ringOffset + j
			const hiI = n + ringOffset + i
			const hiJ = n + ringOffset + j
			tri(loI, loJ, hiJ)
			tri(loI, hiJ, hiI)
		}
	}
	sides(outer, 0)
	let holeOffset = outer.length
	for (const hole of holes) {
		sides(hole, holeOffset)
		holeOffset += hole.length
	}
	const raw = Mesh.preservingTopology(faces, vectors) as unknown as Mesh
	return orientPositive(raw, label)
}

interface LatheSection {
	z: number
	radius: number
}

function latheMesh(sections: readonly LatheSection[], segments: number, label: string): Mesh {
	if (sections.length < 2)
		throw new Error(`captive mechanism: ${label} needs at least two sections`)
	for (let i = 0; i < sections.length; i++) {
		const section = sections[i]!
		if (!Number.isFinite(section.z) || !Number.isFinite(section.radius) || !(section.radius > 0))
			throw new Error(`captive mechanism: ${label} section ${i} must have finite positive radius`)
		if (i > 0 && section.z < sections[i - 1]!.z - 1e-12)
			throw new Error(`captive mechanism: ${label} sections must be ordered by increasing z`)
	}
	const ringPoint = (section: LatheSection, i: number) => {
		const angle = (2 * Math.PI * i) / segments
		return v3(section.radius * Math.cos(angle), section.radius * Math.sin(angle), section.z)
	}
	const vectors: ReturnType<typeof v3>[] = []
	for (const section of sections)
		for (let i = 0; i < segments; i++) vectors.push(ringPoint(section, i))
	const faces: [number, number, number][] = []
	const tri = (a: number, b: number, c: number) => {
		if (a !== b && b !== c && a !== c) faces.push([a, b, c])
	}
	for (let s = 0; s + 1 < sections.length; s++) {
		const loBase = s * segments
		const hiBase = (s + 1) * segments
		for (let i = 0; i < segments; i++) {
			const j = (i + 1) % segments
			tri(loBase + i, loBase + j, hiBase + j)
			tri(loBase + i, hiBase + j, hiBase + i)
		}
	}
	const bottomCenterIndex = vectors.length
	vectors.push(v3(0, 0, sections[0]!.z))
	const topCenterIndex = vectors.length
	vectors.push(v3(0, 0, sections[sections.length - 1]!.z))
	for (let i = 0; i < segments; i++) {
		const j = (i + 1) % segments
		tri(bottomCenterIndex, j, i)
		const topBase = (sections.length - 1) * segments
		tri(topCenterIndex, topBase + i, topBase + j)
	}
	const raw = Mesh.preservingTopology(faces, vectors) as unknown as Mesh
	return orientPositive(raw, label)
}

function boxMesh(min: V3, max: V3, label: string): Mesh {
	const outer: Pt[] = [
		{ x: min[0], y: min[1] },
		{ x: max[0], y: min[1] },
		{ x: max[0], y: max[1] },
		{ x: min[0], y: max[1] },
	]
	return extrudeProfile(outer, [], (u, v, w) => v3(u, v, w), min[2], max[2], label)
}

function pinMesh(
	pinLength: number,
	pinRadius: number,
	headRadius: number,
	headThickness: number,
	segments: number,
	label: string
): Mesh {
	const rawSections: LatheSection[] = [
		{ z: -pinLength / 2 - headThickness, radius: headRadius },
		{ z: -pinLength / 2, radius: headRadius },
		{ z: -pinLength / 2, radius: pinRadius },
		{ z: pinLength / 2, radius: pinRadius },
		{ z: pinLength / 2, radius: headRadius },
		{ z: pinLength / 2 + headThickness, radius: headRadius },
	]
	const sections: LatheSection[] = []
	for (const section of rawSections) {
		const previous = sections[sections.length - 1]
		if (
			previous &&
			Math.abs(previous.z - section.z) <= 1e-12 &&
			Math.abs(previous.radius - section.radius) <= 1e-12
		)
			continue
		sections.push(section)
	}
	return latheMesh(sections, segments, label)
}

function leafProfile(
	outerRadius: number,
	leafLength: number,
	plateHalfThickness: number,
	direction: 1 | -1,
	segments: number,
	label: string
): Pt[] {
	if (!(plateHalfThickness < outerRadius))
		throw new Error(
			`captive mechanism: ${label} leafThickness (${2 * plateHalfThickness}mm) must be less than twice the knuckle outer radius (${2 * outerRadius}mm)`
		)
	const intersect = Math.sqrt(outerRadius * outerRadius - plateHalfThickness * plateHalfThickness)
	if (!(leafLength > intersect))
		throw new Error(
			`captive mechanism: ${label} leafLength (${leafLength}mm) must extend past the knuckle (${intersect.toFixed(3)}mm)`
		)
	const startAngle = Math.asin(plateHalfThickness / outerRadius)
	const sweep = 2 * Math.PI - 2 * startAngle
	const arcSteps = Math.max(2, Math.ceil((segments * sweep) / (2 * Math.PI)))
	const points: Pt[] = []
	for (let i = 0; i <= arcSteps; i++) {
		const angle = startAngle + (sweep * i) / arcSteps
		points.push({
			x: direction * outerRadius * Math.cos(angle),
			y: outerRadius * Math.sin(angle),
		})
	}
	points.push({ x: direction * leafLength, y: -plateHalfThickness })
	points.push({ x: direction * leafLength, y: plateHalfThickness })
	return points
}

function validateMeshIds(
	ids: readonly { id: string; label: string }[],
	options: { body?: boolean } = {}
): void {
	const seen = new Set<string>()
	for (const { id, label } of ids) {
		if (typeof id !== 'string' || id.length === 0)
			throw new Error(`captive mechanism: ${label} id must be a non-empty string`)
		if (seen.has(id))
			throw new Error(
				`captive mechanism: duplicate ${options.body ? 'body' : 'obstacle'} id "${id}"`
			)
		seen.add(id)
	}
}

// ---------------------------------------------------------------------------
// Public operation
// ---------------------------------------------------------------------------

interface BuiltBody {
	id: string
	role: CaptiveBodyRole
	part: CaptivePartName
	localMesh: Mesh
	/** Captured in the part frame before build placement/compensation. */
	bounds?: { min: V3; max: V3 }
}

interface PoseMeasurement {
	minimumGapMm: number | null
	obstacleId: string | null
	status: 'clear' | 'collision' | 'unresolved'
	evaluations: number
}

export function captiveMechanism(options: CaptiveMechanismOptions = {}): CaptiveMechanismResult {
	if (!options || typeof options !== 'object' || Array.isArray(options))
		throw new Error('captive mechanism: options must be an object')
	const kind = normalizeKind(options.kind)
	const id = options.id ?? kind
	if (typeof id !== 'string' || id.length === 0)
		throw new Error('captive mechanism: id must be a non-empty string')
	const diagnostics = normalizeDiagnosticMode(options.diagnostics)
	const frame = resolveFrame(options.frame)
	const partFrame = resolveFrame(options.partFrame, frame)

	const segments = options.segments ?? 32
	if (!Number.isInteger(segments) || segments < 3)
		throw new Error(`captive mechanism: segments must be an integer >= 3 (got ${segments})`)

	const allowance = resolveMatingAllowance({
		...(options.clearance !== undefined ? { clearance: options.clearance } : {}),
		...(options.fit !== undefined ? { fit: options.fit } : {}),
		...(options.calibrationRecords !== undefined
			? { calibrationRecords: options.calibrationRecords }
			: {}),
		...(options.printerId !== undefined ? { printerId: options.printerId } : {}),
		...(options.materialId !== undefined ? { materialId: options.materialId } : {}),
		...(options.process !== undefined ? { process: options.process } : {}),
		...(options.orientation !== undefined ? { orientation: options.orientation } : {}),
		...(options.featureClass !== undefined ? { featureClass: options.featureClass } : {}),
		defaultClearance: options.defaultClearance ?? 0.2,
	})
	const clearance = allowance.perSideMm
	if (!Number.isFinite(clearance))
		throw new Error(`captive mechanism: resolved allowance must be finite (got ${clearance})`)

	const ids = options.bodyIds ?? {}
	const pinRadius = options.pinRadius ?? 2
	const headThickness = options.headThickness ?? 1.5
	const knuckleWall = options.knuckleWall ?? 2
	const headRadius =
		options.headRadius ?? pinRadius + Math.max(1, Number.isFinite(clearance) ? clearance : 0)
	for (const [name, value] of [
		['pinRadius', pinRadius],
		['headRadius', headRadius],
		['headThickness', headThickness],
		['knuckleWall', knuckleWall],
	] as const)
		assertPositive(name, value)

	const boreRadius = pinRadius + clearance
	if (!(boreRadius > 0))
		throw new Error(
			`captive mechanism: clearance (${clearance}mm) collapses the pin bore for pinRadius ${pinRadius}mm`
		)
	const outerRadius = pinRadius + knuckleWall
	if (!(outerRadius > boreRadius + 1e-9))
		throw new Error(
			`captive mechanism: knuckleWall (${knuckleWall}mm) must exceed clearance (${clearance}mm) so the bore stays inside the knuckle`
		)

	let bodies: BuiltBody[] = []
	let movingBodyId = ''
	let fixedBodyIds: string[] = []
	const measurements: Omit<CaptiveMechanismMeasurements, 'bounds'> = {
		kind,
		clearanceMm: clearance,
		travel: { kind: 'rotation', from: 0, to: 0, unit: 'radians' },
	}
	let travelKind: 'rotation' | 'translation' = 'rotation'
	let fromParameter = 0
	let toParameter = Math.PI / 2
	let fromAngle = 0
	let toAngle = Math.PI / 2
	let travelMm = 0
	let pinCaptive: boolean | undefined
	let leavesSeparate: boolean | undefined

	if (kind === 'hinge') {
		const pinLength = options.pinLength ?? 12
		const leafLength = options.leafLength ?? 14
		const leafThickness = options.leafThickness ?? 2.4
		const leafGap = options.leafGap ?? 0.4
		for (const [name, value] of [
			['pinLength', pinLength],
			['leafLength', leafLength],
			['leafThickness', leafThickness],
		] as const)
			assertPositive(name, value)
		assertNonNegative('leafGap', leafGap)
		const axialClearance = Math.max(clearance, 0.05)
		const leafHeight = (pinLength - 2 * axialClearance - leafGap) / 2
		if (!(leafHeight > 0))
			throw new Error(
				`captive mechanism: pinLength (${pinLength}mm) is too short for leafGap (${leafGap}mm) and axial clearances (${axialClearance}mm each side)`
			)
		if (!(leafLength > outerRadius))
			throw new Error(
				`captive mechanism: leafLength (${leafLength}mm) must extend past the knuckle outer radius (${outerRadius}mm)`
			)
		const leafAId = ids.leafA ?? 'leaf-a'
		const leafBId = ids.leafB ?? 'leaf-b'
		const pinId = ids.pin ?? 'pin'
		const bore = circlePoints(boreRadius, segments)
		const profileA = leafProfile(outerRadius, leafLength, leafThickness / 2, -1, segments, 'leaf-a')
		const profileB = leafProfile(outerRadius, leafLength, leafThickness / 2, 1, segments, 'leaf-b')
		const leafAZMin = -pinLength / 2 + axialClearance
		const leafAZMax = -leafGap / 2
		const leafBZMin = leafGap / 2
		const leafBZMax = pinLength / 2 - axialClearance
		const leafA = extrudeProfile(
			profileA,
			[bore],
			(u, v, w) => v3(u, v, w),
			leafAZMin,
			leafAZMax,
			'leaf-a'
		)
		const leafB = extrudeProfile(
			profileB,
			[bore],
			(u, v, w) => v3(u, v, w),
			leafBZMin,
			leafBZMax,
			'leaf-b'
		)
		const pin = pinMesh(pinLength, pinRadius, headRadius, headThickness, segments, 'pin')
		bodies = [
			{ id: pinId, role: 'fixed', part: 'pin', localMesh: pin },
			{ id: leafAId, role: 'fixed', part: 'leaf', localMesh: leafA },
			{ id: leafBId, role: 'moving', part: 'leaf', localMesh: leafB },
		]
		movingBodyId = leafBId
		fixedBodyIds = [pinId, leafAId]
		pinCaptive = headRadius > boreRadius + 1e-9 && pinLength > 2 * axialClearance + leafGap
		leavesSeparate = leafGap > 1e-9
		Object.assign(measurements, {
			pinRadiusMm: pinRadius,
			pinLengthMm: pinLength,
			headRadiusMm: headRadius,
			pinCaptive,
			leafSeparationMm: leafGap,
			leavesSeparate,
		})
		fromAngle = options.fromAngle ?? 0
		toAngle = options.toAngle ?? Math.PI / 2
		if (!Number.isFinite(fromAngle) || !Number.isFinite(toAngle))
			throw new Error('captive mechanism: fromAngle and toAngle must be finite radians')
		fromParameter = fromAngle
		toParameter = toAngle
		measurements.travel = {
			kind: 'rotation',
			from: fromAngle,
			to: toAngle,
			unit: 'radians',
		}
	} else if (kind === 'slider') {
		const carriageLength = options.carriageLength ?? 12
		const carriageWidth = options.carriageWidth ?? 6
		const travel = options.travel ?? 10
		const railHeight = options.railHeight ?? 8
		const floorThickness = options.floorThickness ?? 2
		const railWall = options.railWall ?? 2
		const lipThickness = options.lipThickness ?? 1.5
		const lipWidth = options.lipWidth ?? 1.5
		for (const [name, value] of [
			['carriageLength', carriageLength],
			['carriageWidth', carriageWidth],
			['travel', travel],
			['railHeight', railHeight],
			['floorThickness', floorThickness],
			['railWall', railWall],
			['lipThickness', lipThickness],
			['lipWidth', lipWidth],
		] as const)
			assertPositive(name, value)
		if (!(lipWidth > Math.max(0, clearance) + 1e-9))
			throw new Error(
				`captive mechanism: lipWidth (${lipWidth}mm) must exceed clearance (${clearance}mm) so the carriage stays captive`
			)
		const channelWidth = carriageWidth + 2 * clearance
		if (!(channelWidth > 0))
			throw new Error(
				`captive mechanism: clearance (${clearance}mm) collapses the carriage channel for carriageWidth ${carriageWidth}mm`
			)
		const innerHalf = channelWidth / 2
		const slotHalf = innerHalf - lipWidth
		if (!(slotHalf > 1e-9))
			throw new Error(
				`captive mechanism: lipWidth (${lipWidth}mm) leaves no entry slot in the ${channelWidth}mm channel`
			)
		const carriageBottom = floorThickness + clearance
		const carriageTop = railHeight - lipThickness - clearance
		if (!(carriageTop > carriageBottom))
			throw new Error(
				`captive mechanism: railHeight (${railHeight}mm) must exceed floorThickness (${floorThickness}mm), lipThickness (${lipThickness}mm) and two clearances (${clearance}mm each)`
			)
		const railLength =
			options.railLength ?? carriageLength + travel + 2 * Math.max(Math.abs(clearance), 0.5)
		assertPositive('railLength', railLength)
		if (!(railLength > carriageLength + travel))
			throw new Error(
				`captive mechanism: railLength (${railLength}mm) must exceed carriageLength (${carriageLength}mm) plus travel (${travel}mm)`
			)
		const outerHalf = innerHalf + railWall
		const railProfile: Pt[] = [
			{ x: -outerHalf, y: 0 },
			{ x: outerHalf, y: 0 },
			{ x: outerHalf, y: railHeight },
			{ x: slotHalf, y: railHeight },
			{ x: slotHalf, y: railHeight - lipThickness },
			{ x: innerHalf, y: railHeight - lipThickness },
			{ x: innerHalf, y: floorThickness },
			{ x: -innerHalf, y: floorThickness },
			{ x: -innerHalf, y: railHeight - lipThickness },
			{ x: -slotHalf, y: railHeight - lipThickness },
			{ x: -slotHalf, y: railHeight },
			{ x: -outerHalf, y: railHeight },
		]
		const rail = extrudeProfile(
			railProfile,
			[],
			(u, v, w) => v3(w, u, v),
			-railLength / 2,
			railLength / 2,
			'rail'
		)
		const initialCenterX = -travel / 2
		const carriage = boxMesh(
			[initialCenterX - carriageLength / 2, -carriageWidth / 2, carriageBottom],
			[initialCenterX + carriageLength / 2, carriageWidth / 2, carriageTop],
			'carriage'
		)
		const railId = ids.rail ?? 'rail'
		const carriageId = ids.carriage ?? 'carriage'
		bodies = [
			{ id: railId, role: 'fixed', part: 'rail', localMesh: rail },
			{ id: carriageId, role: 'moving', part: 'carriage', localMesh: carriage },
		]
		movingBodyId = carriageId
		fixedBodyIds = [railId]
		Object.assign(measurements, {
			railLengthMm: railLength,
			carriageLengthMm: carriageLength,
			carriageWidthMm: carriageWidth,
			railHeightMm: railHeight,
			floorThicknessMm: floorThickness,
		})
		travelKind = 'translation'
		fromParameter = 0
		toParameter = travel
		travelMm = travel
		measurements.travel = {
			kind: 'translation',
			from: 0,
			to: travel,
			unit: 'mm',
		}
	} else {
		const collarHeight = options.collarHeight ?? 6
		assertPositive('collarHeight', collarHeight)
		const pinLength =
			options.pinLength ?? Math.max(12, collarHeight + 2 * Math.max(Math.abs(clearance), 0.5) + 2)
		assertPositive('pinLength', pinLength)
		if (!(pinLength > collarHeight))
			throw new Error(
				`captive mechanism: pinLength (${pinLength}mm) must exceed collarHeight (${collarHeight}mm) so the retaining heads sit outside the collar`
			)
		const collarOuter = circlePoints(outerRadius, segments)
		const collarBore = circlePoints(boreRadius, segments)
		const collar = extrudeProfile(
			collarOuter,
			[collarBore],
			(u, v, w) => v3(u, v, w),
			-collarHeight / 2,
			collarHeight / 2,
			'collar'
		)
		const pin = pinMesh(pinLength, pinRadius, headRadius, headThickness, segments, 'pin')
		const collarId = ids.collar ?? 'collar'
		const pinId = ids.pin ?? 'pin'
		bodies = [
			{ id: collarId, role: 'fixed', part: 'collar', localMesh: collar },
			{ id: pinId, role: 'moving', part: 'pin', localMesh: pin },
		]
		movingBodyId = pinId
		fixedBodyIds = [collarId]
		pinCaptive = headRadius > boreRadius + 1e-9 && pinLength > collarHeight
		Object.assign(measurements, {
			pinRadiusMm: pinRadius,
			pinLengthMm: pinLength,
			headRadiusMm: headRadius,
			pinCaptive,
		})
		fromAngle = options.fromAngle ?? 0
		toAngle = options.toAngle ?? Math.PI / 2
		if (!Number.isFinite(fromAngle) || !Number.isFinite(toAngle))
			throw new Error('captive mechanism: fromAngle and toAngle must be finite radians')
		fromParameter = fromAngle
		toParameter = toAngle
		measurements.travel = {
			kind: 'rotation',
			from: fromAngle,
			to: toAngle,
			unit: 'radians',
		}
	}

	validateMeshIds(
		bodies.map((body) => ({ id: body.id, label: 'body' })),
		{ body: true }
	)
	const bodyIds = new Set(bodies.map((body) => body.id))
	const externalObstacles: AssemblyPart[] = (options.obstacles ?? []).map((part, index) => {
		if (!part || typeof part !== 'object' || !part.mesh)
			throw new Error(`captive mechanism: obstacle ${index} must include a mesh`)
		const obstacleId = part.id ?? `external-${index}`
		if (typeof obstacleId !== 'string' || obstacleId.length === 0)
			throw new Error(`captive mechanism: obstacle ${index} id must be a non-empty string`)
		if (bodyIds.has(obstacleId))
			throw new Error(
				`captive mechanism: duplicate obstacle id "${obstacleId}" (clashes with a mechanism body)`
			)
		return { ...part, id: obstacleId }
	})
	validateMeshIds(externalObstacles.map((part) => ({ id: part.id!, label: 'obstacle' })))

	const compensation = options.compensation
	const place = (localMesh: Mesh): Mesh => {
		const placed = frame.place(localMesh) as unknown as Mesh
		if (!compensation) return placed
		const result = applyManufacturingCompensation(placed, compensation, { diagnostics: 'silent' })
		return result.mesh as unknown as Mesh
	}
	const placedBodies = bodies.map((body) => ({ ...body, mesh: place(body.localMesh) }))
	const bodyParts: CaptiveMechanismBody[] = placedBodies.map((body) => ({
		id: body.id,
		role: body.role,
		part: body.part,
		mesh: body.mesh,
	}))
	const movingBody = placedBodies.find((body) => body.id === movingBodyId)!
	const fixedBodies = fixedBodyIds.map((bodyId) => placedBodies.find((body) => body.id === bodyId)!)

	const bodyReports: CaptiveBodyReport[] = placedBodies.map((body) => {
		const stats = analyzeGeometry(body.mesh, { diagnostics: 'silent' })
		const bounds = boundsWorldInFrame(body.mesh, partFrame)
		return {
			id: body.id,
			role: body.role,
			part: body.part,
			bounds,
			volumeMm3: stats.volume,
			watertight: stats.isWatertight,
			manifold: stats.isManifold,
		}
	})
	const bounds: Record<string, { min: V3; max: V3 }> = {}
	for (const body of bodyReports) bounds[body.id] = body.bounds

	const fixedParts: AssemblyPart[] = fixedBodies.map((body) => ({
		id: body.id,
		mesh: body.mesh,
	}))
	const travelObstacles: AssemblyPart[] = [...fixedParts, ...externalObstacles]

	const travelPathOptions = {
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
		...(options.samplingBudget === undefined ? { samplingBudget: 2048 } : {}),
	}
	const samples = options.samples ?? 8
	if (!Number.isInteger(samples) || samples < 1)
		throw new Error(`captive mechanism: samples must be a positive integer (got ${samples})`)
	const gapSamples = options.gapSamples ?? 9
	if (!Number.isInteger(gapSamples) || gapSamples < 2)
		throw new Error(`captive mechanism: gapSamples must be an integer >= 2 (got ${gapSamples})`)

	const localAxisZ: V3 = [0, 0, 1]
	const localAxisX: V3 = [1, 0, 0]
	const worldAxisZ = frame.direction(localAxisZ)
	const worldDirectionX = frame.direction(localAxisX)
	const rotationAxis: V3 = [worldAxisZ[0]!, worldAxisZ[1]!, worldAxisZ[2]!]
	const rotationOrigin: V3 = [frame.origin[0]!, frame.origin[1]!, frame.origin[2]!]
	const translationDirection: V3 = [worldDirectionX[0]!, worldDirectionX[1]!, worldDirectionX[2]!]
	const travelVector = (t: number): V3 => [
		translationDirection[0] * travelMm * t,
		translationDirection[1] * travelMm * t,
		translationDirection[2] * travelMm * t,
	]
	const rotationAngleAt = (t: number) => fromAngle + (toAngle - fromAngle) * t

	const pathAt = (t: number) => {
		if (travelKind === 'rotation') {
			const angle = rotationAngleAt(t)
			return {
				kind: 'rotate' as const,
				axis: rotationAxis,
				origin: rotationOrigin,
				fromAngle: angle,
				toAngle: angle,
			}
		}
		const offset = travelVector(t)
		return {
			kind: 'translate' as const,
			from: offset,
			to: offset,
		}
	}
	const fullPath =
		travelKind === 'rotation'
			? {
					kind: 'rotate' as const,
					axis: rotationAxis,
					origin: rotationOrigin,
					fromAngle: fromAngle,
					toAngle: toAngle,
				}
			: {
					kind: 'translate' as const,
					from: [0, 0, 0] as V3,
					to: travelVector(1),
				}

	const travelAssembly = checkAssemblyPath({
		moving: { id: movingBody.id, mesh: movingBody.mesh },
		obstacles: travelObstacles,
		path: fullPath,
		partFrame,
		diagnostics: 'silent',
		...travelPathOptions,
		samples,
	})

	const measurePose = (t: number, obstacles: readonly AssemblyPart[]): PoseMeasurement => {
		const report = checkAssemblyPath({
			moving: { id: movingBody.id, mesh: movingBody.mesh },
			obstacles: [...obstacles],
			path: pathAt(t),
			diagnostics: 'silent',
			...travelPathOptions,
			samples: 1,
			samplingBudget: Math.max(2, options.samplingBudget ?? 2048),
			nearContact: 0,
		})
		return {
			minimumGapMm: report.minimumGapMm,
			obstacleId: report.minimumGap?.obstacleId ?? null,
			status: report.status,
			evaluations: report.sampling.evaluations,
		}
	}

	const samplingBudget = options.samplingBudget ?? 2048
	let poseEvaluationsUsed = 0
	const gapSweep: CaptiveGapSample[] = []
	for (let i = 0; i < gapSamples; i++) {
		const t = i / (gapSamples - 1)
		const measured = measurePose(t, travelObstacles)
		poseEvaluationsUsed += measured.evaluations
		const sample: CaptiveGapSample = {
			t,
			parameter: fromParameter + (toParameter - fromParameter) * t,
			minimumGapMm: measured.minimumGapMm,
			obstacleId: measured.obstacleId,
			status: measured.status,
		}
		if (travelKind === 'rotation') {
			sample.angleRadians = rotationAngleAt(t)
			sample.parameter = sample.angleRadians
		} else {
			sample.travelMm = travelMm * t
			sample.parameter = sample.travelMm
		}
		gapSweep.push(sample)
	}

	const travelGapSamples = gapSweep.filter((sample) => sample.minimumGapMm !== null)
	const travelMinSample = travelGapSamples.reduce<CaptiveGapSample | undefined>(
		(best, sample) =>
			best === undefined || sample.minimumGapMm! < best.minimumGapMm! ? sample : best,
		undefined
	)
	const sampledTravelStatus: CaptiveTravelReport['status'] = gapSweep.some(
		(sample) => sample.status === 'collision'
	)
		? 'collision'
		: gapSweep.some((sample) => sample.status === 'unresolved')
			? 'unresolved'
			: 'clear'
	const fullTravelBudgetUnresolved = travelAssembly.unresolvedIntervals.some(
		(interval) => interval.reason === 'sampling-budget'
	)
	const fullTravelExternalUnresolved = travelAssembly.unresolvedIntervals.some((interval) =>
		interval.obstacleIds.some((obstacleId) => !bodyIds.has(obstacleId))
	)
	const poseSweepBudgetExceeded = poseEvaluationsUsed > samplingBudget
	// Internal mechanism bodies enclose the moving body, so their conservative
	// swept bounding boxes can exhaust refinement with `sampling-resolution`
	// intervals even for a designed clearance. External unresolved intervals,
	// budget exhaustion and unresolved pose samples are never suppressed.
	const travelStatus: CaptiveTravelReport['status'] =
		travelAssembly.status === 'collision' || sampledTravelStatus === 'collision'
			? 'collision'
			: fullTravelBudgetUnresolved ||
					fullTravelExternalUnresolved ||
					poseSweepBudgetExceeded ||
					sampledTravelStatus === 'unresolved'
				? 'unresolved'
				: 'clear'
	const travelMinimumGapMm =
		travelAssembly.status === 'collision'
			? travelAssembly.minimumGapMm
			: (travelMinSample?.minimumGapMm ?? null)
	const travelReport: CaptiveTravelReport = {
		kind: travelKind,
		from: fromParameter,
		to: toParameter,
		unit: travelKind === 'rotation' ? 'radians' : 'mm',
		...(travelKind === 'rotation'
			? { fromAngleRadians: fromAngle, toAngleRadians: toAngle }
			: { travelMm }),
		ok: travelStatus === 'clear',
		status: travelStatus,
		minimumGapMm: travelMinimumGapMm,
		...(travelMinSample ? { minimumGapSample: travelMinSample } : {}),
		assembly: travelAssembly,
	}

	// First-layer fusion: evaluate the closed-pose internal gap after
	// compensation and expand both facing surfaces by the first-layer amount.
	const buildPlaneZ = options.buildPlaneZ ?? 0
	assertFinite('buildPlaneZ', buildPlaneZ)
	const layerHeight = options.layerHeight ?? 0.2
	assertPositive('layerHeight', layerHeight)
	const bandHeight = options.firstLayerHeight ?? compensation?.firstLayerHeightMm ?? layerHeight
	assertPositive('firstLayerHeight', bandHeight)
	const expansion = options.firstLayerExpansion ?? compensation?.firstLayerExpansionMm ?? 0
	assertNonNegative('firstLayerExpansion', expansion)
	const closedPose = measurePose(0, fixedParts)
	const nominalGapMm = closedPose.minimumGapMm
	const effectiveGapMm = nominalGapMm === null ? null : nominalGapMm - 2 * expansion
	const movingZRange = worldZRange(movingBody.mesh)
	const fixedZRanges = fixedBodies.map((body) => worldZRange(body.mesh))
	const layerCount = Math.max(1, Math.ceil(bandHeight / layerHeight - 1e-12))
	const firstLayerLayers: CaptiveFirstLayerLayer[] = []
	for (let index = 0; index < layerCount; index++) {
		const zMin = buildPlaneZ + index * layerHeight
		const zMax = Math.min(buildPlaneZ + bandHeight, zMin + layerHeight)
		const overlaps = (range: { min: number; max: number }) =>
			range.max > zMin + 1e-9 && range.min < zMax - 1e-9
		const movingPresent = overlaps(movingZRange)
		const fixedPresent = fixedZRanges.some(overlaps)
		const both = movingPresent && fixedPresent
		const gapMm = both ? effectiveGapMm : null
		const fused = gapMm !== null && gapMm <= 1e-9
		firstLayerLayers.push({
			index,
			zMinMm: zMin,
			zMaxMm: zMax,
			movingPresent,
			fixedPresent,
			gapMm,
			fused,
		})
	}
	const fusedAny = firstLayerLayers.some((layer) => layer.fused)
	const affectedLayers = fusedAny ? firstLayerLayers.filter((layer) => layer.fused) : []
	const firstLayerMessage =
		effectiveGapMm === null
			? 'first-layer gap unavailable (no facing surfaces measured)'
			: fusedAny
				? `first-layer fusion: expansion ${expansion}mm closes the ${nominalGapMm?.toFixed(3)}mm gap to ${effectiveGapMm.toFixed(3)}mm in build layer(s) ${affectedLayers.map((layer) => layer.index).join(', ')}`
				: `first-layer gap ${effectiveGapMm.toFixed(3)}mm after ${expansion}mm expansion; no fused layer(s)`
	const firstLayer: CaptiveFirstLayerReport = {
		buildPlaneZMm: buildPlaneZ,
		layerHeightMm: layerHeight,
		bandHeightMm: bandHeight,
		expansionMm: expansion,
		nominalGapMm,
		effectiveGapMm,
		fused: fusedAny,
		layers: firstLayerLayers,
		affectedLayers,
		potentialFusionLayers: affectedLayers.map((layer) => layer.index),
		message: firstLayerMessage,
	}

	// Sacrificial support removal corridors.
	const defaultRemovalDirection = normalizeVec(
		options.removalDirection ?? [0, 0, 1],
		'removalDirection'
	)
	const defaultRemovalDistance = options.removalDistance ?? 20
	assertPositive('removalDistance', defaultRemovalDistance)
	const supportObstacles: AssemblyPart[] = [
		...placedBodies.map((body) => ({ id: body.id, mesh: body.mesh })),
		...externalObstacles,
	]
	const supportReports: CaptiveSupportReport[] = []
	const supportIds = new Set<string>()
	for (let index = 0; index < (options.supports?.length ?? 0); index++) {
		const support = options.supports![index]!
		if (!support || typeof support !== 'object')
			throw new Error(`captive mechanism: support ${index} must be an object`)
		const supportId = support.id ?? `support-${index}`
		if (typeof supportId !== 'string' || supportId.length === 0)
			throw new Error(`captive mechanism: support ${index} id must be a non-empty string`)
		if (supportIds.has(supportId))
			throw new Error(`captive mechanism: duplicate support id "${supportId}"`)
		supportIds.add(supportId)
		if (!support.mesh || !support.mesh.faces || !support.mesh.vectors)
			throw new Error(`captive mechanism: support "${supportId}" must include a mesh`)
		const direction = normalizeVec(
			support.removal?.direction ?? defaultRemovalDirection,
			`support "${supportId}" removal direction`
		)
		const distance = support.removal?.distance ?? defaultRemovalDistance
		assertPositive(`support "${supportId}" removal distance`, distance)
		const to: V3 = [direction[0] * distance, direction[1] * distance, direction[2] * distance]
		const fullCorridor = checkAssemblyPath({
			moving: { id: supportId, mesh: support.mesh },
			obstacles: supportObstacles,
			path: { kind: 'translate', from: [0, 0, 0], to },
			partFrame,
			diagnostics: 'silent',
			...travelPathOptions,
			samples,
		})
		let corridorAssembly = fullCorridor
		let status: CaptiveSupportReport['status'] =
			fullCorridor.collisions.length > 0 ? 'blocked' : 'clear'
		if (fullCorridor.status === 'unresolved' && fullCorridor.collisions.length === 0) {
			const fullCorridorBudgetUnresolved = fullCorridor.unresolvedIntervals.some(
				(interval) => interval.reason === 'sampling-budget'
			)
			const fullCorridorExternalUnresolved = fullCorridor.unresolvedIntervals.some((interval) =>
				interval.obstacleIds.some((obstacleId) => !bodyIds.has(obstacleId))
			)
			const corridorSamples = Math.max(16, samples)
			const supportBudget = options.samplingBudget ?? 2048
			let supportPoseEvaluations = 0
			let poseBudgetExceeded = false
			let foundCollision: AssemblyCheckReport | null = null
			let foundCollisionT: number | null = null
			let sawUnresolved = false
			for (let sampleIndex = 0; sampleIndex <= corridorSamples; sampleIndex++) {
				const t = sampleIndex / corridorSamples
				const offset: V3 = [to[0] * t, to[1] * t, to[2] * t]
				const poseReport = checkAssemblyPath({
					moving: { id: supportId, mesh: support.mesh },
					obstacles: supportObstacles,
					path: { kind: 'translate', from: offset, to: offset },
					partFrame,
					diagnostics: 'silent',
					...travelPathOptions,
					samples: 1,
					samplingBudget: Math.max(2, supportBudget),
					nearContact: 0,
				})
				supportPoseEvaluations += poseReport.sampling.evaluations
				if (poseReport.collisions.length > 0) {
					foundCollision = poseReport
					foundCollisionT = t
					break
				}
				if (poseReport.unresolvedIntervals.length > 0) sawUnresolved = true
				if (supportPoseEvaluations > supportBudget) {
					poseBudgetExceeded = true
					break
				}
			}
			if (foundCollision && foundCollisionT !== null) {
				const t = foundCollisionT
				const offset: V3 = [to[0] * t, to[1] * t, to[2] * t]
				const pose = { t, kind: 'translation' as const, translation: offset }
				const remapContact = (contact: (typeof foundCollision.collisions)[number]) => ({
					...contact,
					poseT: t,
					pose,
				})
				corridorAssembly = {
					...foundCollision,
					collisions: foundCollision.collisions.map(remapContact),
					minimumGap: foundCollision.minimumGap ? remapContact(foundCollision.minimumGap) : null,
				}
				status = 'blocked'
			} else {
				status =
					fullCorridorBudgetUnresolved ||
					fullCorridorExternalUnresolved ||
					sawUnresolved ||
					poseBudgetExceeded
						? 'unresolved'
						: 'clear'
			}
		}
		const obstructionByObstacle = new Map<string, CaptiveSupportObstruction>()
		for (const contact of corridorAssembly.collisions) {
			if (obstructionByObstacle.has(contact.obstacleId)) continue
			obstructionByObstacle.set(contact.obstacleId, {
				obstacleId: contact.obstacleId,
				poseT: contact.poseT,
				measuredGapMm: contact.measuredGapMm,
				toleranceExtreme: contact.toleranceExtreme,
				witness: contact.witness,
			})
		}
		const obstructions = [...obstructionByObstacle.values()]
		const report: CaptiveSupportReport = {
			id: supportId,
			trapped: status === 'blocked',
			status,
			location: boundsWorldInFrame(support.mesh, partFrame),
			removalPath: {
				direction,
				distanceMm: distance,
				from: [0, 0, 0],
				to,
			},
			obstructions,
			assembly: corridorAssembly,
		}
		supportReports.push(report)
	}
	const trappedSupports = supportReports.filter((report) => report.trapped).map((r) => r.id)

	const pinCaptiveOk = pinCaptive === undefined || pinCaptive
	const leavesOk = leavesSeparate === undefined || leavesSeparate
	const supportsOk = supportReports.every((support) => support.status === 'clear')
	const ok = travelStatus === 'clear' && !firstLayer.fused && supportsOk && pinCaptiveOk && leavesOk

	// Diagnostics describe each failing condition with its geometry.
	if (!travelReport.ok) {
		if (travelStatus === 'collision') {
			const firstCollision = travelAssembly.collisions[0]
			const collisionSample = gapSweep.find((sample) => sample.status === 'collision')
			const obstacleId = firstCollision?.obstacleId ?? collisionSample?.obstacleId ?? 'obstacle'
			const poseT = firstCollision?.poseT ?? collisionSample?.t ?? 0
			const measuredGapMm = firstCollision?.measuredGapMm ?? collisionSample?.minimumGapMm ?? 0
			recordAutomaticDiagnostic(diagnostics, {
				severity: 'error',
				code: 'captive-path-collision',
				source: 'captive-mechanisms',
				message: `captive mechanism (${id}, ${kind}): moving body "${movingBody.id}" collides with "${obstacleId}" at pose t=${poseT.toFixed(3)} (gap ${measuredGapMm.toFixed(3)}mm, ${firstCollision?.toleranceExtreme ?? 'nominal'})`,
				details: {
					id,
					kind,
					movingBodyId: movingBody.id,
					obstacleId,
					poseT,
					pose: firstCollision?.pose,
					measuredGapMm,
					toleranceExtreme: firstCollision?.toleranceExtreme ?? 'nominal',
					collisions: travelAssembly.collisions.length,
					collisionSample,
					unresolvedIntervals: travelAssembly.unresolvedIntervals.length,
				},
			})
		} else {
			recordAutomaticDiagnostic(diagnostics, {
				severity: 'warning',
				code: 'captive-path-unresolved',
				source: 'captive-mechanisms',
				message: `captive mechanism (${id}, ${kind}): travel path has unresolved clearance samples`,
				details: {
					id,
					kind,
					unresolvedSamples: gapSweep
						.filter((sample) => sample.status === 'unresolved')
						.map((sample) => ({ ...sample })),
					unresolvedIntervals: travelAssembly.unresolvedIntervals.map((interval) => ({
						...interval,
					})),
					fullTravelBudgetUnresolved,
					fullTravelExternalUnresolved,
					poseEvaluationsUsed,
					samplingBudget,
					poseSpacing: travelAssembly.poseSpacing,
					uncertaintyMm: travelAssembly.uncertaintyMm,
					sampling: travelAssembly.sampling,
				},
			})
		}
	}
	if (!pinCaptiveOk) {
		recordAutomaticDiagnostic(diagnostics, {
			severity: 'error',
			code: 'pin-not-captive',
			source: 'captive-mechanisms',
			message: `captive mechanism (${id}, ${kind}): pin heads do not retain the pin in the ${kind === 'hinge' ? 'leaves' : 'collar'}`,
			details: { id, kind, headRadiusMm: headRadius, boreRadiusMm: boreRadius },
		})
	}
	if (!leavesOk) {
		recordAutomaticDiagnostic(diagnostics, {
			severity: 'error',
			code: 'leaves-not-separate',
			source: 'captive-mechanisms',
			message: `captive mechanism (${id}, ${kind}): leaves are not separated by an axial gap`,
			details: { id, kind, leafGapMm: options.leafGap ?? 0.4 },
		})
	}
	if (firstLayer.fused) {
		recordAutomaticDiagnostic(diagnostics, {
			severity: 'error',
			code: 'first-layer-fusion',
			source: 'captive-mechanisms',
			message: `captive mechanism (${id}, ${kind}): ${firstLayer.message}`,
			details: {
				id,
				kind,
				potentialFusionLayers: firstLayer.potentialFusionLayers,
				affectedLayers: firstLayer.affectedLayers.map((layer) => ({ ...layer })),
				nominalGapMm: firstLayer.nominalGapMm,
				effectiveGapMm: firstLayer.effectiveGapMm,
				expansionMm: firstLayer.expansionMm,
				layerHeightMm: firstLayer.layerHeightMm,
				bandHeightMm: firstLayer.bandHeightMm,
				buildPlaneZMm: firstLayer.buildPlaneZMm,
			},
		})
	}
	for (const support of supportReports) {
		if (support.status === 'blocked') {
			const obstruction = support.obstructions[0]
			recordAutomaticDiagnostic(diagnostics, {
				severity: 'error',
				code: 'support-removal-blocked',
				source: 'captive-mechanisms',
				message: `captive mechanism (${id}, ${kind}): sacrificial support "${support.id}" is trapped at [${support.location.min.map((v) => v.toFixed(2)).join(', ')}]-[${support.location.max.map((v) => v.toFixed(2)).join(', ')}]; removal path direction [${support.removalPath.direction.map((v) => v.toFixed(2)).join(', ')}] distance ${support.removalPath.distanceMm}mm is blocked by "${obstruction?.obstacleId ?? 'obstacle'}" at t=${(obstruction?.poseT ?? 0).toFixed(3)} (gap ${(obstruction?.measuredGapMm ?? 0).toFixed(3)}mm)`,
				details: {
					id,
					kind,
					supportId: support.id,
					location: support.location,
					removalPath: support.removalPath,
					obstruction,
				},
			})
		} else if (support.status === 'unresolved') {
			recordAutomaticDiagnostic(diagnostics, {
				severity: 'warning',
				code: 'support-removal-unresolved',
				source: 'captive-mechanisms',
				message: `captive mechanism (${id}, ${kind}): sacrificial support "${support.id}" removal path has ${support.assembly.unresolvedIntervals.length} unresolved interval(s)`,
				details: {
					id,
					kind,
					supportId: support.id,
					location: support.location,
					removalPath: support.removalPath,
					unresolvedIntervals: support.assembly.unresolvedIntervals.map((interval) => ({
						...interval,
					})),
					poseSpacing: support.assembly.poseSpacing,
					uncertaintyMm: support.assembly.uncertaintyMm,
				},
			})
		}
	}

	const pinCaptiveText = pinCaptive === undefined ? '' : `; pin captive=${pinCaptive}`
	const leavesText = leavesSeparate === undefined ? '' : `; leaves separate=${leavesSeparate}`
	const baseMessage = `captive mechanism (${id}, ${kind}): ${ok ? 'clear' : 'issues found'}; travel ${travelKind === 'rotation' ? `${fromAngle.toFixed(3)}..${toAngle.toFixed(3)} rad` : `0..${travelMm.toFixed(2)} mm`} ${travelReport.status}; min gap ${travelReport.minimumGapMm === null ? 'n/a' : `${travelReport.minimumGapMm.toFixed(3)} mm`}; ${firstLayer.message}${pinCaptiveText}${leavesText}; supports ${supportReports.length === 0 ? 'none' : supportReports.map((s) => `${s.id}=${s.status}`).join(', ')}`
	const report: CaptiveMechanismReport = {
		id,
		kind,
		ok,
		partFrame: frameReport(partFrame),
		allowance: {
			appliedPerSideMm: clearance,
			source: allowance.source,
			...(allowance.diagnostic ? { diagnostic: allowance.diagnostic } : {}),
			...(allowance.calibrationKey ? { calibrationKey: allowance.calibrationKey } : {}),
		},
		movingBodyId,
		fixedBodyIds,
		bodies: bodyReports,
		measurements: {
			...measurements,
			bounds,
		},
		travel: travelReport,
		gapSweep,
		firstLayer,
		supports: supportReports,
		trappedSupports,
		message: baseMessage,
	}

	const result: CaptiveMechanismResult = {
		bodies: bodyParts,
		moving: movingBody.mesh,
		fixed: fixedBodies.map((body) => body.mesh),
		report,
	}
	if (kind === 'hinge') {
		result.pin = placedBodies.find((body) => body.part === 'pin')?.mesh
		result.leaves = placedBodies
			.filter((body) => body.part === 'leaf')
			.map((body) => ({ id: body.id, mesh: body.mesh }))
	} else if (kind === 'slider') {
		result.rail = placedBodies.find((body) => body.part === 'rail')?.mesh
		result.carriage = placedBodies.find((body) => body.part === 'carriage')?.mesh
	} else {
		result.collar = placedBodies.find((body) => body.part === 'collar')?.mesh
		result.pin = placedBodies.find((body) => body.part === 'pin')?.mesh
	}
	return result
}
