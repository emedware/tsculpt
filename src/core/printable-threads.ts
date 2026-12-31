import {
	type DiagnosticMode,
	normalizeDiagnosticMode,
	recordAutomaticDiagnostic,
} from './diagnostics'
import { analyzeGeometry } from './geometry-utils'
import { type FrameOptions, LocalFrameBase, frameBase } from './local-coordinate-frames'
import {
	type MatingPairOptions,
	assertFitKind,
	currentPrintingSelection,
	resolveMatingAllowance,
} from './manufacturing'
import { Vector3, v3 } from './types'
import type { AMesh } from './types/mesh'
import { Mesh } from './types/mesh'

/**
 * Printable threads (`tsculpt/manufacturing`): matched external (male) and
 * internal (female) helical threads generated from one pitch, profile,
 * handedness, start count, engagement length, lead-in and flank clearance.
 *
 * Both members sample the same helical phase grid at matching angles: a
 * right-handed helix advances counter-clockwise with +Z (left-handed the
 * opposite way) and `starts` ridges are phased evenly around one lead. The
 * lead is `pitch * starts`, so one full turn advances by the lead. Each
 * nominal trapezoidal profile is offset along its flank normals: the male
 * boundary moves inward by half the flank clearance and the female bore
 * boundary outward by half, keeping the requested normal gap on the flanks
 * while trimming the crest and root widths. The entry end fades the thread
 * over `leadIn` millimetres to the core (male) and root bore (female); past
 * the lead-in the full profile and flank clearance are retained.
 *
 * A clearance that collapses a crest (or root) is rejected before geometry
 * is returned, naming the conflicting profile dimensions. Measurements are
 * reported in the part frame and calibration is resolved per call.
 */

type V3 = [number, number, number]

export type ThreadHandedness = 'right' | 'left'

export interface ThreadProfileOptions {
	/** Nominal major (external crest / internal root) diameter in mm. Default `10`. */
	majorDiameter?: number
	/** Nominal minor (external root / internal crest) diameter in mm. Default derived from pitch. */
	minorDiameter?: number
	/** Axial width of the flat crest at the major diameter in mm. Default `pitch / 8`. */
	crestWidth?: number
	/**
	 * Axial width of the flat root at the minor diameter in mm. Default
	 * derived from the pitch minus the crest and both flank runs; when
	 * supplied it must match those dimensions.
	 */
	rootWidth?: number
	/** Flank angle measured from the radial plane in degrees. Default `30` (60° included). */
	flankAngleDegrees?: number
}

export interface PrintThreadOptions
	extends Pick<
		MatingPairOptions,
		| 'fit'
		| 'calibrationRecords'
		| 'printerId'
		| 'materialId'
		| 'process'
		| 'orientation'
		| 'featureClass'
		| 'defaultClearance'
	> {
	/** Axial distance between adjacent thread ridges (mm). Default `1.5`. */
	pitch?: number
	/** Thread profile dimensions. Defaults derive from the pitch. */
	profile?: ThreadProfileOptions
	/** Helix handedness. Default `'right'`. */
	handedness?: ThreadHandedness
	/** Number of evenly phased thread starts (positive integer). Default `1`. */
	starts?: number
	/** Total threaded length along +Z (mm). Default `10`. */
	engagement?: number
	/** Entry fade from the core/root bore to the full profile (mm). Default `0.5`. */
	leadIn?: number
	/**
	 * Requested total normal gap between matching flanks (mm). Default `0.15`
	 * unless calibration options resolve an allowance (`2 * per-side`).
	 */
	flankClearance?: number
	/** Radial wall outside the female root radius (mm). Default `3`. */
	wall?: number
	/** Assembly frame in build coordinates (entry face at z=0, thread along +Z). Default identity. */
	frame?: FrameOptions | LocalFrameBase
	/** Frame for reported measurements and bounds. Defaults to `frame`. */
	partFrame?: FrameOptions | LocalFrameBase
	/** Angular samples around the circumference. Default `max(32, 12 * starts)`. */
	segments?: number
	/** Axial slices per pitch. Default `6`. */
	pitchSegments?: number
	/** Diagnostic mode for automatic findings. Default `'auto'`. */
	diagnostics?: DiagnosticMode
}

export interface ThreadAllowanceReport {
	requestedFlankGapMm: number
	requestedClearancePerSideMm: number
	appliedPerSideMm: number
	source: 'explicit' | 'calibration' | 'default' | 'none'
	diagnostic?: string
}

export interface ThreadMeasurements {
	pitchMm: number
	starts: number
	leadMm: number
	/** Axial advance per complete turn (same value as `leadMm`). */
	turnAdvanceMm: number
	handedness: ThreadHandedness
	/** `+1` for right-handed, `-1` for left-handed. */
	handednessSign: 1 | -1
	engagementMm: number
	leadInMm: number
	flankClearanceMm: number
	measuredFlankGapMm: number
	majorDiameterMm: number
	minorDiameterMm: number
	threadDepthMm: number
	crestWidthMm: number
	rootWidthMm: number
	flankAngleDegrees: number
	maleCrestWidthMm: number
	femaleCrestWidthMm: number
	outerDiameterMm: number
	bounds: {
		male: { min: V3; max: V3 }
		female: { min: V3; max: V3 }
	}
}

export interface ThreadReport {
	handedness: ThreadHandedness
	handednessSign: 1 | -1
	partFrame: {
		origin: V3
		xAxis: V3
		yAxis: V3
		zAxis: V3
		handedness: 1 | -1
	}
	measurements: ThreadMeasurements
	allowance: ThreadAllowanceReport
	message: string
}

export interface PrintThreadResult {
	/** External threaded shaft, z from 0 to `engagement` in the build frame. */
	male: Mesh
	/** Internal threaded sleeve, z from 0 to `engagement` in the build frame. */
	female: Mesh
	/** Alias of `female`. */
	socket: Mesh
	report: ThreadReport
}

// ---------------------------------------------------------------------------
// Validation and small helpers
// ---------------------------------------------------------------------------

function assertFinite(name: string, value: number): void {
	if (typeof value !== 'number' || !Number.isFinite(value))
		throw new Error(`print thread: ${name} must be a finite number, got ${String(value)}`)
}

function assertPositive(name: string, value: number): void {
	assertFinite(name, value)
	if (!(value > 0)) throw new Error(`print thread: ${name} must be positive, got ${value}`)
}

function assertNonNegative(name: string, value: number): void {
	assertFinite(name, value)
	if (value < 0) throw new Error(`print thread: ${name} must not be negative, got ${value}`)
}

function assertPositiveInteger(name: string, value: number): void {
	assertPositive(name, value)
	if (!Number.isInteger(value))
		throw new Error(`print thread: ${name} must be a positive integer, got ${value}`)
}

function resolveFrame(
	value: FrameOptions | LocalFrameBase | undefined,
	fallback?: LocalFrameBase
): LocalFrameBase {
	if (value === undefined) return fallback ?? frameBase()
	return value instanceof LocalFrameBase ? value : frameBase(value)
}

function frameReport(frame: LocalFrameBase): ThreadReport['partFrame'] {
	return {
		origin: [frame.origin[0]!, frame.origin[1]!, frame.origin[2]!],
		xAxis: [frame.xAxis[0]!, frame.xAxis[1]!, frame.xAxis[2]!],
		yAxis: [frame.yAxis[0]!, frame.yAxis[1]!, frame.yAxis[2]!],
		zAxis: [frame.zAxis[0]!, frame.zAxis[1]!, frame.zAxis[2]!],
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

function normalizeHandedness(value: unknown): ThreadHandedness {
	if (value === undefined) return 'right'
	if (value !== 'right' && value !== 'left')
		throw new Error(
			`print thread: unknown handedness ${JSON.stringify(value)} (expected "right" or "left")`
		)
	return value
}

// ---------------------------------------------------------------------------
// Resolved thread profile and offset members
// ---------------------------------------------------------------------------

interface ResolvedProfile {
	pitch: number
	majorDiameter: number
	minorDiameter: number
	depth: number
	crestWidth: number
	rootWidth: number
	flankAngleDegrees: number
	/** Horizontal (axial) projection of one flank. */
	flankRun: number
	/** tan(half of the flank angle from the axial direction). */
	tanHalfBeta: number
	/** cos of the flank angle from the axial direction. */
	cosBeta: number
}

interface MemberProfile {
	minRadius: number
	maxRadius: number
	/** Width at the maximum radius (centered at phase 0). */
	topWidth: number
	/** Width at the minimum radius (centered half a pitch away). */
	bottomWidth: number
}

function resolveProfile(pitch: number, profile: ThreadProfileOptions | undefined): ResolvedProfile {
	if (
		profile !== undefined &&
		(typeof profile !== 'object' || profile === null || Array.isArray(profile))
	)
		throw new Error('print thread: profile must be an object')
	const majorDiameter = profile?.majorDiameter ?? 10
	const minorDiameter = profile?.minorDiameter ?? majorDiameter - 1.2 * pitch
	const crestWidth = profile?.crestWidth ?? pitch / 8
	const flankAngleDegrees = profile?.flankAngleDegrees ?? 30
	assertPositive('profile.majorDiameter', majorDiameter)
	assertPositive('profile.minorDiameter', minorDiameter)
	assertPositive('profile.crestWidth', crestWidth)
	assertFinite('profile.flankAngleDegrees', flankAngleDegrees)
	if (!(flankAngleDegrees > 0 && flankAngleDegrees < 90))
		throw new Error(
			`print thread: profile.flankAngleDegrees must be between 0 and 90 degrees (got ${flankAngleDegrees})`
		)
	if (!(minorDiameter < majorDiameter))
		throw new Error(
			`print thread: profile.minorDiameter (${minorDiameter}mm) must be smaller than profile.majorDiameter (${majorDiameter}mm)`
		)
	const depth = (majorDiameter - minorDiameter) / 2
	const alpha = (flankAngleDegrees * Math.PI) / 180
	const flankRun = depth * Math.tan(alpha)
	let rootWidth: number
	if (profile?.rootWidth !== undefined) {
		rootWidth = profile.rootWidth
		assertFinite('profile.rootWidth', rootWidth)
		const sum = crestWidth + rootWidth + 2 * flankRun
		if (Math.abs(sum - pitch) > 1e-6 * Math.max(1, pitch))
			throw new Error(
				`print thread: conflicting profile dimensions: pitch (${pitch}mm), crestWidth (${crestWidth}mm), rootWidth (${rootWidth}mm), majorDiameter (${majorDiameter}mm), minorDiameter (${minorDiameter}mm) and flankAngleDegrees (${flankAngleDegrees}) give crestWidth + rootWidth + 2 * flankRun = ${sum}mm instead of pitch ${pitch}mm`
			)
	} else {
		rootWidth = pitch - crestWidth - 2 * flankRun
	}
	if (!(rootWidth > 0)) {
		const conflicting =
			`conflicting profile dimensions: pitch (${pitch}mm), crestWidth (${crestWidth}mm), ` +
			`majorDiameter (${majorDiameter}mm), minorDiameter (${minorDiameter}mm), ` +
			`flankAngleDegrees (${flankAngleDegrees}) and rootWidth (${rootWidth}mm) leave no root flat`
		throw new Error(
			profile?.rootWidth === undefined
				? `print thread: ${conflicting}`
				: `print thread: ${conflicting} (pitches must fit the crest, root and flank runs)`
		)
	}
	const beta = Math.PI / 2 - alpha
	return {
		pitch,
		majorDiameter,
		minorDiameter,
		depth,
		crestWidth,
		rootWidth,
		flankAngleDegrees,
		flankRun,
		tanHalfBeta: Math.tan(beta / 2),
		cosBeta: Math.cos(beta),
	}
}

function crestErasedError(
	profile: ResolvedProfile,
	clearance: number,
	delta: number,
	maleCrestWidth: number,
	femaleCrestWidth: number
): Error {
	const maxClearance = Math.min(profile.crestWidth, profile.rootWidth) / profile.tanHalfBeta
	const conflicting =
		`conflicting profile dimensions: pitch ${profile.pitch}mm, ` +
		`majorDiameter ${profile.majorDiameter}mm, minorDiameter ${profile.minorDiameter}mm, ` +
		`crestWidth ${profile.crestWidth}mm, rootWidth ${profile.rootWidth}mm, ` +
		`flankAngleDegrees ${profile.flankAngleDegrees}, flankClearance ${clearance}mm ` +
		`(normal per-side offset ${clearance / 2}mm, flank shift ${delta}mm); ` +
		`resulting maleCrestWidth ${maleCrestWidth}mm, femaleCrestWidth ${femaleCrestWidth}mm ` +
		`(maximum flank clearance ${maxClearance}mm)`
	return new Error(`print thread: flank clearance erases the crest: ${conflicting}`)
}

function rootCollapsedError(
	profile: ResolvedProfile,
	clearance: number,
	delta: number,
	maleRootWidth: number,
	femaleRootWidth: number
): Error {
	const conflicting =
		`conflicting profile dimensions: pitch ${profile.pitch}mm, ` +
		`majorDiameter ${profile.majorDiameter}mm, minorDiameter ${profile.minorDiameter}mm, ` +
		`crestWidth ${profile.crestWidth}mm, rootWidth ${profile.rootWidth}mm, ` +
		`flankAngleDegrees ${profile.flankAngleDegrees}, flankClearance ${clearance}mm ` +
		`(normal per-side offset ${clearance / 2}mm, flank shift ${delta}mm); ` +
		`resulting maleRootWidth ${maleRootWidth}mm, femaleRootWidth ${femaleRootWidth}mm`
	return new Error(`print thread: flank clearance collapses the root/flank pair: ${conflicting}`)
}

function coreCollapsedError(
	profile: ResolvedProfile,
	clearance: number,
	member: 'male' | 'female',
	minRadius: number
): Error {
	const label = member === 'male' ? 'male core' : 'female bore'
	const conflicting =
		`conflicting profile dimensions: pitch ${profile.pitch}mm, ` +
		`majorDiameter ${profile.majorDiameter}mm, minorDiameter ${profile.minorDiameter}mm, ` +
		`crestWidth ${profile.crestWidth}mm, rootWidth ${profile.rootWidth}mm, ` +
		`flankAngleDegrees ${profile.flankAngleDegrees}, flankClearance ${clearance}mm ` +
		`(normal per-side offset ${clearance / 2}mm); resulting ${label} minRadius ${minRadius}mm`
	return new Error(
		`print thread: flank clearance collapses the ${label} through the axis: ${conflicting}`
	)
}

function resolveMembers(
	profile: ResolvedProfile,
	clearance: number
): { male: MemberProfile; female: MemberProfile } {
	const delta = (clearance / 2) * profile.tanHalfBeta
	const maleCrestWidth = profile.crestWidth - 2 * delta
	const femaleCrestWidth = profile.rootWidth - 2 * delta
	const maleRootWidth = profile.rootWidth + 2 * delta
	const femaleRootWidth = profile.crestWidth + 2 * delta
	if (!(maleCrestWidth > 1e-9) || !(femaleCrestWidth > 1e-9))
		throw crestErasedError(profile, clearance, delta, maleCrestWidth, femaleCrestWidth)
	if (!(maleRootWidth > 1e-9) || !(femaleRootWidth > 1e-9))
		throw rootCollapsedError(profile, clearance, delta, maleRootWidth, femaleRootWidth)
	const majorRadius = profile.majorDiameter / 2
	const minorRadius = profile.minorDiameter / 2
	const maleMin = minorRadius - clearance / 2
	if (!(maleMin > 1e-9)) throw coreCollapsedError(profile, clearance, 'male', maleMin)
	const femaleMin = minorRadius + clearance / 2
	if (!(femaleMin > 1e-9)) throw coreCollapsedError(profile, clearance, 'female', femaleMin)
	return {
		male: {
			minRadius: maleMin,
			maxRadius: majorRadius - clearance / 2,
			topWidth: maleCrestWidth,
			bottomWidth: maleRootWidth,
		},
		female: {
			minRadius: femaleMin,
			maxRadius: majorRadius + clearance / 2,
			topWidth: femaleRootWidth,
			bottomWidth: femaleCrestWidth,
		},
	}
}

/**
 * Radial distance of a trapezoidal thread profile at axial coordinate `u`
 * (millimetres) relative to a crest centered at `u = 0`, periodic in `pitch`.
 */
function radiusAtAxial(member: MemberProfile, pitch: number, flankRun: number, u: number): number {
	let wrapped = u % pitch
	if (wrapped < -pitch / 2) wrapped += pitch
	if (wrapped >= pitch / 2) wrapped -= pitch
	const ax = Math.abs(wrapped)
	const halfTop = member.topWidth / 2
	if (ax <= halfTop) return member.maxRadius
	const flankEnd = halfTop + flankRun
	if (ax >= flankEnd) return member.minRadius
	const t = (ax - halfTop) / flankRun
	return member.maxRadius - (member.maxRadius - member.minRadius) * t
}

/**
 * Sample the paired radial profiles on the same helical phase grid and check
 * the normal flank gap. The male boundary is offset inward and the female
 * boundary outward, so on a flank the radial difference is `gap / cos(beta)`
 * and on crest/root flats it is `gap`; multiplying flank samples by
 * `cos(beta)` yields the requested normal gap everywhere.
 */
function measureFlankGap(
	profile: ResolvedProfile,
	members: { male: MemberProfile; female: MemberProfile },
	clearance: number,
	handednessSign: 1 | -1,
	starts: number,
	zSamples: readonly number[],
	segments: number
): number {
	let total = 0
	let count = 0
	for (const z of zSamples) {
		for (let i = 0; i < segments; i++) {
			const theta = (2 * Math.PI * i) / segments
			const phase = (starts * theta) / (2 * Math.PI) - (handednessSign * z) / profile.pitch
			const u = (phase - Math.floor(phase)) * profile.pitch
			const rMale = radiusAtAxial(members.male, profile.pitch, profile.flankRun, u)
			const rFemale = radiusAtAxial(members.female, profile.pitch, profile.flankRun, u)
			let wrapped = u % profile.pitch
			if (wrapped < -profile.pitch / 2) wrapped += profile.pitch
			if (wrapped >= profile.pitch / 2) wrapped -= profile.pitch
			const ax = Math.abs(wrapped)
			const maleTopHalf = members.male.topWidth / 2
			const femaleTopHalf = members.female.topWidth / 2
			const maleFlankEnd = maleTopHalf + profile.flankRun
			const femaleFlankEnd = femaleTopHalf + profile.flankRun
			const crestLimit = Math.min(maleTopHalf, femaleTopHalf)
			const rootStart = Math.max(maleFlankEnd, femaleFlankEnd)
			const flankStart = Math.max(maleTopHalf, femaleTopHalf)
			const flankEnd = Math.min(maleFlankEnd, femaleFlankEnd)
			if (ax <= crestLimit || ax >= rootStart) {
				// Both members are on the same crest/root flat: radial gap is normal.
				total += rFemale - rMale
				count++
			} else if (ax > flankStart + 1e-9 && ax < flankEnd - 1e-9) {
				// Both members are on parallel flanks: convert radial gap to normal.
				total += (rFemale - rMale) * profile.cosBeta
				count++
			}
			// Corner transition zones (one flat, one flank) are skipped.
		}
	}
	if (count === 0) return clearance
	return total / count
}

// ---------------------------------------------------------------------------
// Mesh builders
// ---------------------------------------------------------------------------

function validateSolid(mesh: Mesh, label: string): Mesh {
	const stats = analyzeGeometry(mesh, { diagnostics: 'silent' })
	if (
		!stats.isWatertight ||
		!stats.isManifold ||
		!stats.isConsistentOrientation ||
		!(stats.signedVolume > 0)
	)
		throw new Error(
			`print thread: ${label} failed validation (watertight=${stats.isWatertight}, manifold=${stats.isManifold}, consistentOrientation=${stats.isConsistentOrientation}, signedVolume=${stats.signedVolume}, volume=${stats.volume}): ${stats.issues.join('; ') || stats.printability}`
		)
	return mesh
}

function phaseTurns(
	starts: number,
	handednessSign: 1 | -1,
	pitch: number,
	theta: number,
	z: number
): number {
	return (starts * theta) / (2 * Math.PI) - (handednessSign * z) / pitch
}

function leadInAmplitude(z: number, leadIn: number): number {
	if (!(leadIn > 0)) return 1
	const t = Math.min(1, Math.max(0, z / leadIn))
	// Fade in linearly from the core/root bore over the lead-in.
	return t
}

function axialSamples(
	engagement: number,
	pitch: number,
	pitchSegments: number,
	leadIn: number
): number[] {
	const step = pitch / pitchSegments
	const raw: number[] = []
	const count = Math.ceil(engagement / step)
	for (let i = 0; i < count; i++) {
		const z = i * step
		if (z < engagement - 1e-9) raw.push(z)
	}
	raw.push(engagement)
	if (leadIn > 0 && leadIn < engagement - 1e-9) raw.push(leadIn)
	raw.sort((a, b) => a - b)
	const unique: number[] = []
	const tolerance = 1e-7 * Math.max(1, engagement)
	for (const z of raw) {
		if (unique.length === 0 || z - unique[unique.length - 1]! > tolerance) unique.push(z)
		else if (z === engagement) unique[unique.length - 1] = engagement
	}
	if (unique[0] !== 0) unique.unshift(0)
	if (unique[unique.length - 1] !== engagement) unique[unique.length - 1] = engagement
	return unique
}

function buildMaleMesh(
	profile: ResolvedProfile,
	member: MemberProfile,
	starts: number,
	handednessSign: 1 | -1,
	leadIn: number,
	segments: number,
	zSlices: readonly number[]
): Mesh {
	const vectors: Vector3[] = []
	for (let s = 0; s < zSlices.length; s++) {
		const z = zSlices[s]!
		const amp = leadInAmplitude(z, leadIn)
		for (let i = 0; i < segments; i++) {
			const theta = (2 * Math.PI * i) / segments
			const phase = phaseTurns(starts, handednessSign, profile.pitch, theta, z)
			const full = radiusAtAxial(
				member,
				profile.pitch,
				profile.flankRun,
				(phase - Math.floor(phase)) * profile.pitch
			)
			const r = member.minRadius + amp * (full - member.minRadius)
			vectors.push(v3(r * Math.cos(theta), r * Math.sin(theta), z))
		}
	}
	const bottomCenter = vectors.length
	vectors.push(v3(0, 0, zSlices[0]!))
	const topCenter = vectors.length
	vectors.push(v3(0, 0, zSlices[zSlices.length - 1]!))
	const faces: [number, number, number][] = []
	for (let s = 0; s + 1 < zSlices.length; s++) {
		const lo = s * segments
		const hi = (s + 1) * segments
		for (let i = 0; i < segments; i++) {
			const j = (i + 1) % segments
			faces.push([lo + i, lo + j, hi + j])
			faces.push([lo + i, hi + j, hi + i])
		}
	}
	const first = 0
	const last = (zSlices.length - 1) * segments
	for (let i = 0; i < segments; i++) {
		const j = (i + 1) % segments
		faces.push([bottomCenter, first + j, first + i])
		faces.push([topCenter, last + i, last + j])
	}
	return validateSolid(Mesh.preservingTopology(faces, vectors), 'male thread')
}

function buildFemaleMesh(
	profile: ResolvedProfile,
	member: MemberProfile,
	starts: number,
	handednessSign: 1 | -1,
	leadIn: number,
	segments: number,
	zSlices: readonly number[],
	outerRadius: number
): Mesh {
	const vectors: Vector3[] = []
	const outerBase: number[] = []
	const innerBase: number[] = []
	for (let s = 0; s < zSlices.length; s++) {
		const z = zSlices[s]!
		const amp = leadInAmplitude(z, leadIn)
		outerBase.push(vectors.length)
		for (let i = 0; i < segments; i++) {
			const theta = (2 * Math.PI * i) / segments
			vectors.push(v3(outerRadius * Math.cos(theta), outerRadius * Math.sin(theta), z))
		}
		innerBase.push(vectors.length)
		for (let i = 0; i < segments; i++) {
			const theta = (2 * Math.PI * i) / segments
			const phase = phaseTurns(starts, handednessSign, profile.pitch, theta, z)
			const full = radiusAtAxial(
				member,
				profile.pitch,
				profile.flankRun,
				(phase - Math.floor(phase)) * profile.pitch
			)
			const r = member.maxRadius - amp * (member.maxRadius - full)
			vectors.push(v3(r * Math.cos(theta), r * Math.sin(theta), z))
		}
	}
	const faces: [number, number, number][] = []
	for (let s = 0; s + 1 < zSlices.length; s++) {
		const oLo = outerBase[s]!
		const oHi = outerBase[s + 1]!
		const iLo = innerBase[s]!
		const iHi = innerBase[s + 1]!
		for (let i = 0; i < segments; i++) {
			const j = (i + 1) % segments
			// Outer cylinder wall: outward normal.
			faces.push([oLo + i, oLo + j, oHi + j])
			faces.push([oLo + i, oHi + j, oHi + i])
			// Inner threaded bore: normal points toward the axis.
			faces.push([iLo + i, iHi + j, iLo + j])
			faces.push([iLo + i, iHi + i, iHi + j])
		}
	}
	const oFirst = outerBase[0]!
	const iFirst = innerBase[0]!
	const oLastIdx = outerBase[outerBase.length - 1]!
	const iLastIdx = innerBase[innerBase.length - 1]!
	for (let i = 0; i < segments; i++) {
		const j = (i + 1) % segments
		// Entry annulus (z=0) faces -Z.
		faces.push([oFirst + i, iFirst + j, oFirst + j])
		faces.push([oFirst + i, iFirst + i, iFirst + j])
		// Far annulus (z=engagement) faces +Z.
		faces.push([oLastIdx + i, oLastIdx + j, iLastIdx + j])
		faces.push([oLastIdx + i, iLastIdx + j, iLastIdx + i])
	}
	return validateSolid(Mesh.preservingTopology(faces, vectors), 'female thread')
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Generate a matched external/internal thread pair from pitch, profile,
 * handedness, start count, engagement, lead-in and flank clearance.
 */
export function printThread(options: PrintThreadOptions = {}): PrintThreadResult {
	if (!options || typeof options !== 'object' || Array.isArray(options))
		throw new Error('print thread: options must be an object')
	const pitch = options.pitch ?? 1.5
	assertPositive('pitch', pitch)
	const handedness = normalizeHandedness(options.handedness)
	const handednessSign: 1 | -1 = handedness === 'left' ? -1 : 1
	const starts = options.starts ?? 1
	assertPositiveInteger('starts', starts)
	const engagement = options.engagement ?? 10
	assertPositive('engagement', engagement)
	const leadIn = options.leadIn ?? 0.5
	assertNonNegative('leadIn', leadIn)
	if (!(leadIn < engagement))
		throw new Error(
			`print thread: leadIn (${leadIn}mm) must be smaller than engagement (${engagement}mm)`
		)
	const wall = options.wall ?? 3
	assertPositive('wall', wall)
	const diagnostics = normalizeDiagnosticMode(options.diagnostics)
	const frame = resolveFrame(options.frame)
	const partFrame = resolveFrame(options.partFrame, frame)
	const segments = options.segments ?? Math.max(32, 12 * starts)
	assertPositiveInteger('segments', segments)
	if (segments < 8) throw new Error(`print thread: segments must be at least 8, got ${segments}`)
	const pitchSegments = options.pitchSegments ?? 6
	assertPositiveInteger('pitchSegments', pitchSegments)
	if (pitchSegments < 2)
		throw new Error(`print thread: pitchSegments must be at least 2, got ${pitchSegments}`)

	const profile = resolveProfile(pitch, options.profile)

	// Validate a requested fit even when an explicit clearance wins, matching
	// resolveInputAllowance/fastenerSeat behavior.
	if (options.fit !== undefined) assertFitKind(options.fit)

	const contextSelection = currentPrintingSelection()

	let clearance: number
	let allowanceSource: ThreadAllowanceReport['source']
	let allowanceDiagnostic: string | undefined
	let allowanceFit = options.fit
	if (options.flankClearance !== undefined) {
		clearance = options.flankClearance
		assertFinite('flankClearance', clearance)
		allowanceSource = 'explicit'
	} else if (
		options.fit !== undefined ||
		options.calibrationRecords !== undefined ||
		options.defaultClearance !== undefined ||
		contextSelection !== undefined
	) {
		allowanceFit = options.fit ?? contextSelection?.fit
		const resolved = resolveMatingAllowance({
			...options,
			featureClass: options.featureClass ?? 'thread',
		})
		clearance = 2 * resolved.perSideMm
		allowanceSource = resolved.source
		allowanceDiagnostic = resolved.diagnostic
	} else {
		clearance = 0.15
		allowanceSource = 'default'
	}

	const members = resolveMembers(profile, clearance)
	const leadMm = pitch * starts
	const outerRadius =
		Math.max(profile.majorDiameter / 2 + clearance / 2, profile.majorDiameter / 2) + wall
	const zSlices = axialSamples(engagement, pitch, pitchSegments, leadIn)
	const maleLocal = buildMaleMesh(
		profile,
		members.male,
		starts,
		handednessSign,
		leadIn,
		segments,
		zSlices
	)
	const femaleLocal = buildFemaleMesh(
		profile,
		members.female,
		starts,
		handednessSign,
		leadIn,
		segments,
		zSlices,
		outerRadius
	)

	// Measure the normal gap on a representative full-thread section past
	// the lead-in at matching angles.
	const measurementZs: number[] = []
	if (leadIn < engagement) {
		const span = engagement - leadIn
		measurementZs.push(leadIn + span * 0.25, leadIn + span * 0.5, leadIn + span * 0.75)
	} else {
		measurementZs.push(engagement / 2)
	}
	const measuredFlankGapMm = measureFlankGap(
		profile,
		members,
		clearance,
		handednessSign,
		starts,
		measurementZs,
		Math.max(segments * 2, 96)
	)

	const male = frame.place(maleLocal) as Mesh
	const female = frame.place(femaleLocal) as Mesh
	const socket = female

	const measurements: ThreadMeasurements = {
		pitchMm: pitch,
		starts,
		leadMm,
		turnAdvanceMm: leadMm,
		handedness,
		handednessSign,
		engagementMm: engagement,
		leadInMm: leadIn,
		flankClearanceMm: clearance,
		measuredFlankGapMm,
		majorDiameterMm: profile.majorDiameter,
		minorDiameterMm: profile.minorDiameter,
		threadDepthMm: profile.depth,
		crestWidthMm: profile.crestWidth,
		rootWidthMm: profile.rootWidth,
		flankAngleDegrees: profile.flankAngleDegrees,
		maleCrestWidthMm: members.male.topWidth,
		femaleCrestWidthMm: members.female.bottomWidth,
		outerDiameterMm: 2 * outerRadius,
		bounds: {
			male: boundsInFrame(maleLocal, frame, partFrame),
			female: boundsInFrame(femaleLocal, frame, partFrame),
		},
	}
	const message = `print thread (${handedness}-handed, ${starts}-start): pitch ${pitch.toFixed(3)} mm, lead ${leadMm.toFixed(3)} mm (one turn advances ${leadMm.toFixed(3)} mm), measured flank gap ${measuredFlankGapMm.toFixed(3)} mm (requested ${clearance.toFixed(3)} mm), engagement ${engagement.toFixed(3)} mm, lead-in ${leadIn.toFixed(3)} mm, profile Ø${profile.majorDiameter.toFixed(3)}/${profile.minorDiameter.toFixed(3)} mm`

	if (allowanceDiagnostic && allowanceFit !== undefined) {
		recordAutomaticDiagnostic(diagnostics, {
			severity: 'warning',
			code: 'thread-calibration-missing',
			source: 'printable-threads',
			message,
			details: {
				fit: allowanceFit,
				handedness,
				starts,
				pitchMm: pitch,
				diagnostic: allowanceDiagnostic,
			},
		})
	}

	const report: ThreadReport = {
		handedness,
		handednessSign,
		partFrame: frameReport(partFrame),
		measurements,
		allowance: {
			requestedFlankGapMm: clearance,
			requestedClearancePerSideMm: clearance / 2,
			appliedPerSideMm: clearance / 2,
			source: allowanceSource,
			...(allowanceDiagnostic ? { diagnostic: allowanceDiagnostic } : {}),
		},
		message,
	}
	return { male, female, socket, report }
}

/** Explicit alias for discoverability alongside `matingPair` and `printJoint`. */
export function threadPair(options: PrintThreadOptions = {}): PrintThreadResult {
	return printThread(options)
}
