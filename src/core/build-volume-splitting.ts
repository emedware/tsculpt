import {
	type DiagnosticMode,
	normalizeDiagnosticMode,
	recordAutomaticDiagnostic,
} from './diagnostics'
import { cylinder } from './geometries'
import { analyzeGeometry, cutMeshByPlane, planeFrame, sectionMesh } from './geometry-utils'
import {
	type FrameOptions,
	LocalFrameBase,
	type Vec3Input,
	frameBase,
} from './local-coordinate-frames'
import {
	type InputAllowance,
	type MatingPairOptions,
	getPrinter,
	resolveInputAllowance,
} from './manufacturing'
import { Vector3, v3 } from './types'
import type { AMesh } from './types/mesh'
import { Mesh } from './types/mesh'

/**
 * Build-volume splitting (`tsculpt/manufacturing`): split oversized parts into
 * printable pieces with registration keys, assembly clearance, glue relief
 * and individually oriented print transforms.
 *
 * Candidate cut planes are searched in build coordinates. Space is reserved
 * for bed margins, the registration-key protrusion, fit offsets and glue
 * relief, and cut planes are kept clear of protected regions. Each cut is
 * capped by `cutByPlane`, receives an opposing key pair (a protruding pin on
 * the lower piece and a matching socket with entry glue relief on the upper
 * piece), and every piece records its reversible assembly/print transforms.
 * Part-frame measurements stay comparable when the build frame is rotated,
 * and calibration is resolved fresh on every call.
 */

type V3 = [number, number, number]

const AXIS_NAMES = ['x', 'y', 'z'] as const
type AxisName = (typeof AXIS_NAMES)[number]

function add(a: V3, b: V3): V3 {
	return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}
function sub(a: V3, b: V3): V3 {
	return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
function scale(a: V3, s: number): V3 {
	return [a[0] * s, a[1] * s, a[2] * s]
}
function dot(a: V3, b: V3): number {
	return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
function toV3(v: readonly number[]): V3 {
	return [v[0]!, v[1]!, v[2]!]
}
function parseV3(value: unknown, label: string): V3 {
	const raw = Array.isArray(value)
		? [value[0], value[1], value[2]]
		: [(value as { x?: unknown })?.x, (value as { y?: unknown })?.y, (value as { z?: unknown })?.z]
	if (
		!raw ||
		raw.length !== 3 ||
		(Array.isArray(value) && (value as readonly unknown[]).length !== 3) ||
		!raw.every((c) => typeof c === 'number' && Number.isFinite(c))
	)
		throw new Error(`build volume split: ${label} must have three finite numeric components`)
	return raw as V3
}

function assertFinite(name: string, value: number): void {
	if (typeof value !== 'number' || !Number.isFinite(value))
		throw new Error(`build volume split: ${name} must be a finite number, got ${String(value)}`)
}

function assertPositive(name: string, value: number): void {
	assertFinite(name, value)
	if (!(value > 0)) throw new Error(`build volume split: ${name} must be positive, got ${value}`)
}

function assertNonNegative(name: string, value: number): void {
	assertFinite(name, value)
	if (value < 0) throw new Error(`build volume split: ${name} must not be negative, got ${value}`)
}

interface FrameReport {
	origin: V3
	xAxis: V3
	yAxis: V3
	zAxis: V3
	handedness: 1 | -1
}

export interface BuildSplitProtectedRegion {
	/** Stable constraint id used in reports and diagnostics. Defaults to `protected-<index + 1>`. */
	id?: string
	/** Minimum corner of the protected volume. */
	min: Vec3Input
	/** Maximum corner of the protected volume. */
	max: Vec3Input
	/** Coordinate frame of `min`/`max`. Default `'part'` (the input mesh coordinates). */
	frame?: 'part' | 'build'
	/** Extra tolerance around the region in mm. Default `0`. */
	toleranceMm?: number
}

export interface BuildSplitOptions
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
	/** Build frame mapping input/part coordinates into build coordinates. Default identity. */
	buildFrame?: FrameOptions | LocalFrameBase
	/** Alias of `buildFrame`. */
	frame?: FrameOptions | LocalFrameBase
	/** Frame for reported measurements/locations. Defaults to identity (input coordinates). */
	partFrame?: FrameOptions | LocalFrameBase
	/** Printer envelope `[x, y, z]` in mm. Defaults to the `printerId` catalog entry, else 220×220×250. */
	buildVolumeMm?: Vec3Input
	/** Alias of `buildVolumeMm`. */
	buildVolume?: Vec3Input
	/** Margin reserved on every bed side in mm. Default `2`. */
	bedMarginMm?: number
	/** Alias of `bedMarginMm`. */
	marginMm?: number
	/** Registration pin diameter in mm. Default `4`. */
	keyDiameterMm?: number
	/** Registration pin protrusion length in mm. Default `4`. */
	keyLengthMm?: number
	/** Axial clearance at the socket bottom in mm. Default `0.2`. */
	axialClearanceMm?: number
	/** Radial glue-relief channel width around the socket entry in mm. Default `0.4`. */
	glueReliefMm?: number
	/** Depth of the entry glue-relief recess in mm. Default `0.8`. */
	glueReliefDepthMm?: number
	/** Pin/socket cylinder segments. Default `24`. */
	keySegments?: number
	/** Maximum pieces produced before rejecting the split. Default `12`. */
	maxPieces?: number
	/** Regions that no candidate cut plane may cross. */
	protectedRegions?: readonly BuildSplitProtectedRegion[]
	/** Print orientation mapping part coordinates to print coordinates, or `'auto'` (default). */
	printOrientation?: 'auto' | FrameOptions | LocalFrameBase
	/** Fit tolerance in mm when checking envelope bounds. Default `1e-6`. */
	toleranceMm?: number
	/** Diagnostic mode for automatic findings. Default `'auto'`. */
	diagnostics?: DiagnosticMode
}

export interface BuildSplitMeasurements {
	originalBoundsPartFrame: { min: V3; max: V3 }
	originalBoundsBuildFrame: { min: V3; max: V3 }
	originalExtentBuildFrame: V3
	originalVolumeMm3: number
	pieceCount: number
	cutCount: number
	keyCount: number
	bedMarginMm: number
	reservedMm: number
	keyDiameterMm: number
	keyLengthMm: number
	socketDiameterMm: number
	socketDepthMm: number
	assemblyClearancePerSideMm: number
	axialClearanceMm: number
	glueReliefMm: number
	glueReliefDepthMm: number
	maxPieceExtentPrintMm: V3
}

export interface BuildSplitCutPlane {
	id: string
	axis: AxisName
	/** Build-coordinate position along `axis`. */
	positionMm: number
	/** Cut-plane normal in build coordinates. */
	normalBuildFrame: V3
	keyIds: string[]
}

export interface BuildSplitKeyPair {
	id: string
	cutId: string
	axis: AxisName
	positionMm: number
	malePieceId: string
	femalePieceId: string
	pinDiameterMm: number
	socketDiameterMm: number
	pinLengthMm: number
	socketDepthMm: number
	clearancePerSideMm: number
	axialClearanceMm: number
	glueReliefWidthMm: number
	glueReliefDepthMm: number
	locationPartFrame: V3
	locationBuildFrame: V3
}

export interface BuildSplitConstraint {
	id: string
	kind:
		| 'protected-region'
		| 'piece-envelope'
		| 'max-pieces'
		| 'build-volume'
		| 'key-containment'
		| 'cut-validation'
	regionId?: string
	axis?: AxisName
	pieceId?: string
	rangeMm?: [number, number]
	message: string
}

export interface BuildSplitPiece {
	id: string
	index: number
	/** Piece geometry in assembly/part coordinates (input mesh coordinates). */
	mesh: Mesh
	/** Oriented piece in print coordinates, placed on the bed at the configured margin. */
	printMesh: Mesh
	/** Transform mapping assembly/part coordinates into print coordinates. */
	printTransform: FrameReport
	/** Inverse of `printTransform`: print coordinates back to assembly/part coordinates. */
	inversePrintTransform: FrameReport
	/** Alias of `inversePrintTransform` for reassembly from exports. */
	inverseAssemblyTransform: FrameReport
	printOrientation: string
	boundsPartFrame: { min: V3; max: V3 }
	boundsBuildFrame: { min: V3; max: V3 }
	printBounds: { min: V3; max: V3 }
	volumeMm3: number
	fitsBuildVolume: boolean
}

export interface BuildVolumeSplittingReport {
	ok: boolean
	status: 'fits' | 'split' | 'conflict'
	partFrame: FrameReport
	buildFrame: FrameReport
	buildVolumeMm: V3
	bedMarginMm: number
	pieceCount: number
	pieces: number
	cutPlanes: BuildSplitCutPlane[]
	cuts: BuildSplitCutPlane[]
	keys: BuildSplitKeyPair[]
	keyPairs: BuildSplitKeyPair[]
	constraints: BuildSplitConstraint[]
	obstructions: BuildSplitConstraint[]
	revised: boolean
	revisions: number
	revisionReasons: string[]
	allowance: InputAllowance
	clearance: InputAllowance
	measurements: BuildSplitMeasurements
	pieceBounds: Array<{
		id: string
		boundsPartFrame: { min: V3; max: V3 }
		boundsBuildFrame: { min: V3; max: V3 }
		printBounds: { min: V3; max: V3 }
		volumeMm3: number
		printOrientation: string
	}>
	message: string
}

export interface BuildVolumeSplittingResult {
	ok: boolean
	status: 'fits' | 'split' | 'conflict'
	/** Split pieces in assembly/part coordinates. Empty on conflict. */
	pieces: BuildSplitPiece[]
	keys: BuildSplitKeyPair[]
	/** Print-ready piece meshes (same as each piece's `printMesh`). Empty on conflict. */
	meshes: Mesh[]
	printMeshes: Mesh[]
	report: BuildVolumeSplittingReport
	message: string
}

interface NormalizedRegion {
	id: string
	min: V3
	max: V3
	toleranceMm: number
}

interface AxisPlan {
	axis: number
	axisName: AxisName
	lo: number
	hi: number
	cuts: number[]
	intervals: Array<[number, number]>
	revised: boolean
}

interface PieceState {
	id: string
	index: number
	cell: [number, number, number]
	meshBuild: AMesh
	keys: BuildSplitKeyPair[]
	reservations: Array<{ cutId: string; bounds: KeyBounds[] }>
}

function frameReport(frame: LocalFrameBase): FrameReport {
	return {
		origin: toV3(frame.origin),
		xAxis: toV3(frame.xAxis),
		yAxis: toV3(frame.yAxis),
		zAxis: toV3(frame.zAxis),
		handedness: frame.handedness,
	}
}

function resolveFrame(
	value: FrameOptions | LocalFrameBase | undefined,
	fallback?: LocalFrameBase
): LocalFrameBase {
	if (value === undefined) return fallback ?? frameBase()
	return value instanceof LocalFrameBase ? value : frameBase(value)
}

function boundsOfVectors(points: readonly (readonly number[])[]): { min: V3; max: V3 } {
	const min: V3 = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY]
	const max: V3 = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY]
	for (const p of points) {
		for (let i = 0; i < 3; i++) {
			if (p[i]! < min[i]!) min[i] = p[i]!
			if (p[i]! > max[i]!) max[i] = p[i]!
		}
	}
	return { min, max }
}

function boundsInReportFrame(
	mesh: AMesh,
	reportFrameInverse: LocalFrameBase
): { min: V3; max: V3 } {
	const points: V3[] = []
	for (const v of mesh.vectors) {
		const p = reportFrameInverse.point(v)
		points.push(toV3(p))
	}
	return boundsOfVectors(points)
}

function extentOf(bounds: { min: V3; max: V3 }): V3 {
	return sub(bounds.max, bounds.min)
}

function normalizeRegions(
	regions: readonly BuildSplitProtectedRegion[] | undefined,
	buildFrame: LocalFrameBase
): NormalizedRegion[] {
	if (!regions) return []
	if (!Array.isArray(regions))
		throw new Error('build volume split: protectedRegions must be an array')
	return regions.map((region, index) => {
		if (!region || typeof region !== 'object')
			throw new Error(`build volume split: protectedRegions[${index}] must be an object`)
		const id = region.id ?? `protected-${index + 1}`
		const a = parseV3(region.min, `protected region "${id}" min`)
		const b = parseV3(region.max, `protected region "${id}" max`)
		const lo: V3 = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2])]
		const hi: V3 = [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.max(a[2], b[2])]
		const toleranceMm = region.toleranceMm ?? 0
		assertNonNegative(`protected region "${id}" toleranceMm`, toleranceMm)
		if (region.frame === undefined || region.frame === 'part') {
			const corners: V3[] = []
			for (const x of [lo[0], hi[0]])
				for (const y of [lo[1], hi[1]])
					for (const z of [lo[2], hi[2]]) {
						const p = buildFrame.point([x!, y!, z!])
						corners.push(toV3(p))
					}
			const box = boundsOfVectors(corners)
			return { id, min: box.min, max: box.max, toleranceMm }
		}
		if (region.frame !== 'build')
			throw new Error(
				`build volume split: protected region "${id}" frame must be "part" or "build"`
			)
		return { id, min: lo, max: hi, toleranceMm }
	})
}

function resolveBuildVolume(options: BuildSplitOptions): V3 {
	const explicit = options.buildVolumeMm ?? options.buildVolume
	if (explicit !== undefined) {
		const volume = parseV3(explicit, 'buildVolumeMm')
		if (volume.some((v) => !(v > 0)))
			throw new Error('build volume split: buildVolumeMm entries must be positive finite numbers')
		return volume
	}
	if (options.printerId !== undefined) {
		const printer = getPrinter(options.printerId)
		return [...printer.buildVolumeMm] as V3
	}
	return [...getPrinter('generic-fdm-220').buildVolumeMm] as V3
}

function mergedForbidden(
	regions: readonly NormalizedRegion[],
	axis: number
): Array<{ interval: [number, number]; regions: NormalizedRegion[] }> {
	const items: Array<{ interval: [number, number]; region: NormalizedRegion }> = []
	for (const region of regions) {
		const lo = region.min[axis]! - region.toleranceMm
		const hi = region.max[axis]! + region.toleranceMm
		if (hi >= lo) items.push({ interval: [lo, hi], region })
	}
	items.sort((a, b) => a.interval[0] - b.interval[0] || a.interval[1] - b.interval[1])
	const merged: Array<{ interval: [number, number]; regions: NormalizedRegion[] }> = []
	for (const item of items) {
		const last = merged[merged.length - 1]
		if (last && item.interval[0] <= last.interval[1] + 1e-12) {
			last.interval[1] = Math.max(last.interval[1], item.interval[1])
			if (!last.regions.includes(item.region)) last.regions.push(item.region)
		} else {
			merged.push({ interval: [...item.interval], regions: [item.region] })
		}
	}
	return merged
}

function pickAllowed(
	desired: number,
	low: number,
	high: number,
	forbidden: readonly [number, number][],
	eps: number
): number | null {
	if (!(low <= high + eps)) return null
	const segments: Array<[number, number]> = []
	let cursor = low
	for (const [a, b] of forbidden) {
		if (b < cursor - eps) continue
		if (a > high + eps) break
		if (a > cursor + eps) segments.push([cursor, Math.min(high, a - eps)])
		cursor = Math.max(cursor, b + eps)
		if (cursor > high + eps) break
	}
	if (cursor <= high + eps) segments.push([cursor, high])
	let best: number | null = null
	let bestDistance = Number.POSITIVE_INFINITY
	for (const [a, b] of segments) {
		const lo = Math.max(low, a)
		const hi = Math.min(high, b)
		if (lo > hi + eps) continue
		const candidate = Math.min(hi, Math.max(lo, desired))
		const distance = Math.abs(candidate - desired)
		if (distance < bestDistance - eps) {
			bestDistance = distance
			best = candidate
		}
	}
	return best
}

function findCuts(
	lo: number,
	hi: number,
	n: number,
	maxLen: number,
	minLen: number,
	forbidden: readonly [number, number][],
	eps: number
): { ok: true; cuts: number[] } | { ok: false; ranges: Array<[number, number]> } {
	if (n <= 1) return { ok: true, cuts: [] }
	const cuts: number[] = []
	const failed: Array<[number, number]> = []
	let prev = lo
	for (let i = 0; i < n - 1; i++) {
		const remaining = n - 1 - i
		const low = Math.max(prev + minLen, hi - remaining * maxLen)
		const high = Math.min(prev + maxLen, hi - remaining * minLen)
		const desired = lo + ((hi - lo) * (i + 1)) / n
		const picked = pickAllowed(desired, low, high, forbidden, eps)
		if (picked === null) {
			failed.push([low, high])
			return { ok: false, ranges: failed }
		}
		cuts.push(picked)
		prev = picked
	}
	if (hi - prev > maxLen + eps || hi - prev < minLen - eps)
		return { ok: false, ranges: [[prev, hi]] }
	return { ok: true, cuts }
}

function exactFrameRotationCandidates(): Array<{ id: string; frame: LocalFrameBase }> {
	const bases: V3[] = [
		[1, 0, 0],
		[-1, 0, 0],
		[0, 1, 0],
		[0, -1, 0],
		[0, 0, 1],
		[0, 0, -1],
	]
	const candidates: Array<{ id: string; frame: LocalFrameBase }> = [
		{ id: 'identity', frame: frameBase({ z: [0, 0, 1], xHint: [1, 0, 0] }) },
	]
	const seen = new Set<string>(['0,0,1|1,0,0'])
	for (const z of bases) {
		for (const xh of bases) {
			if (Math.abs(dot(z, xh)) > 1e-9) continue
			const key = `${z.join(',')}|${xh.join(',')}`
			if (seen.has(key)) continue
			seen.add(key)
			candidates.push({
				id: `orient-${candidates.length}`,
				frame: frameBase({ z, xHint: xh }),
			})
		}
	}
	return candidates
}

function concatMeshes(meshes: readonly AMesh[]): Mesh {
	const vectors: Vector3[] = []
	const faces: [number, number, number][] = []
	for (const mesh of meshes) {
		const offset = vectors.length
		for (const v of mesh.vectors) vectors.push(v3(v[0], v[1], v[2]))
		for (const face of mesh.faces)
			faces.push([face[0] + offset, face[1] + offset, face[2] + offset])
	}
	return Mesh.preservingTopology(faces, vectors)
}

function axisVector(axis: number, sign = 1): V3 {
	const vector: V3 = [0, 0, 0]
	vector[axis] = sign
	return vector
}

function perpendicularHint(axis: number): V3 {
	if (axis === 0) return [0, 1, 0]
	if (axis === 1) return [0, 0, 1]
	return [1, 0, 0]
}

function makePinMesh(
	base: V3,
	axis: number,
	radius: number,
	length: number,
	segments: number
): Mesh {
	const local = cylinder({
		radius,
		height: length,
		center: v3(0, 0, length / 2),
		segments,
	})
	const frame = frameBase({
		origin: base,
		z: axisVector(axis, 1),
		xHint: perpendicularHint(axis),
	})
	return frame.place(local) as Mesh
}

function validateSolidMesh(mesh: AMesh, label: string): void {
	const stats = analyzeGeometry(mesh, { diagnostics: 'silent' })
	if (
		!stats.isWatertight ||
		!stats.isManifold ||
		!stats.isConsistentOrientation ||
		!(stats.signedVolume > 0) ||
		stats.faceCount === 0
	)
		throw new Error(
			`build volume split: ${label} failed validation (watertight=${stats.isWatertight}, manifold=${stats.isManifold}, consistentOrientation=${stats.isConsistentOrientation}, signedVolume=${stats.signedVolume}, faces=${stats.faceCount})`
		)
}

function makeSocketCavityMesh(
	base: V3,
	axis: number,
	radius: number,
	depth: number,
	glueRadius: number,
	glueDepth: number,
	segments: number
): Mesh {
	const frame = frameBase({
		origin: base,
		z: axisVector(axis, 1),
		xHint: perpendicularHint(axis),
	})
	const rings: Array<{ s: number; r: number }> = []
	if (glueDepth > 0 && glueRadius > radius) {
		rings.push(
			{ s: 0, r: glueRadius },
			{ s: glueDepth, r: glueRadius },
			{ s: glueDepth, r: radius }
		)
	} else {
		rings.push({ s: 0, r: radius })
	}
	rings.push({ s: depth, r: radius })
	const vectors: Vector3[] = []
	const ringIndices: number[][] = []
	for (const ring of rings) {
		const indices: number[] = []
		for (let i = 0; i < segments; i++) {
			const phi = (2 * Math.PI * i) / segments
			const point = frame.point(v3(Math.cos(phi) * ring.r, Math.sin(phi) * ring.r, ring.s))
			indices.push(vectors.length)
			vectors.push(v3(point[0], point[1], point[2]))
		}
		ringIndices.push(indices)
	}
	const faces: Array<[number, number, number]> = []
	for (let k = 0; k + 1 < ringIndices.length; k++) {
		const A = ringIndices[k]!
		const B = ringIndices[k + 1]!
		for (let i = 0; i < segments; i++) {
			const j = (i + 1) % segments
			faces.push([A[i]!, A[j]!, B[j]!])
			faces.push([A[i]!, B[j]!, B[i]!])
		}
	}
	const startCenter = vectors.length
	vectors.push(v3(base[0], base[1], base[2]))
	const endBase = frame.point(v3(0, 0, depth))
	const endCenter = vectors.length
	vectors.push(v3(endBase[0], endBase[1], endBase[2]))
	const startRing = ringIndices[0]!
	const endRing = ringIndices[ringIndices.length - 1]!
	for (let i = 0; i < segments; i++) {
		const j = (i + 1) % segments
		faces.push([startCenter, startRing[j]!, startRing[i]!])
		faces.push([endCenter, endRing[i]!, endRing[j]!])
	}
	// The cavity is a void: reverse the closed solid shell so its signed volume
	// is negative and subtracts from the piece's volume.
	const inward = faces.map(([a, b, c]) => [a, c, b] as [number, number, number])
	return Mesh.preservingTopology(inward, vectors)
}

function pointInPolygon2D(point: [number, number], ring: readonly [number, number][]): boolean {
	let inside = false
	for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
		const a = ring[i]!
		const b = ring[j]!
		if (
			a[1] > point[1] !== b[1] > point[1] &&
			point[0] < ((b[0] - a[0]) * (point[1] - a[1])) / (b[1] - a[1]) + a[0]
		)
			inside = !inside
	}
	return inside
}

function distancePointSegment2D(
	p: [number, number],
	a: [number, number],
	b: [number, number]
): number {
	const dx = b[0] - a[0]
	const dy = b[1] - a[1]
	const lengthSq = dx * dx + dy * dy
	if (lengthSq === 0) return Math.hypot(p[0] - a[0], p[1] - a[1])
	let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lengthSq
	t = Math.min(1, Math.max(0, t))
	return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy))
}

function distanceToLoops2D(
	point: [number, number],
	loops: ReadonlyArray<ReadonlyArray<[number, number]>>
): number {
	let best = Number.POSITIVE_INFINITY
	for (const loop of loops) {
		for (let i = 0; i < loop.length; i++) {
			const a = loop[i]!
			const b = loop[(i + 1) % loop.length]!
			best = Math.min(best, distancePointSegment2D(point, a, b))
		}
	}
	return best
}

function pointInsideLoops2D(
	point: [number, number],
	loops: ReadonlyArray<ReadonlyArray<[number, number]>>
): boolean {
	let inside = false
	for (const loop of loops) {
		if (pointInPolygon2D(point, loop)) inside = !inside
	}
	return inside
}

function contourLoops(section: ReturnType<typeof sectionMesh>): Array<Array<[number, number]>> {
	const loops: Array<Array<[number, number]>> = []
	for (const shape of section) {
		const outer = shape.polygon?.array ?? []
		if (outer.length >= 3) loops.push(outer.map((p) => [p.x, p.y] as [number, number]))
		for (const hole of shape.holes ?? []) {
			if (hole.array.length >= 3) loops.push(hole.array.map((p) => [p.x, p.y] as [number, number]))
		}
	}
	return loops
}

interface KeySweepProfile {
	pinRadius: number
	pinLength: number
	socketRadius: number
	socketDepth: number
	glueRadius: number
	glueDepth: number
	wallMm: number
}

type KeyBounds = { min: V3; max: V3 }

// Conservative build-frame boxes. Keep the wider entry relief separate so it
// doesn't reserve its full radius all the way to the bottom of the socket.
function keyBounds(base: V3, axis: number, profile: KeySweepProfile): KeyBounds[] {
	const cylinder = (radius: number, depth: number): KeyBounds => {
		const min: V3 = [...base]
		const max: V3 = [...base]
		for (let i = 0; i < 3; i++) {
			min[i] = base[i]! - (i === axis ? 0 : radius)
			max[i] = base[i]! + (i === axis ? depth : radius)
		}
		return { min, max }
	}
	const bounds = [
		cylinder(profile.pinRadius, profile.pinLength),
		cylinder(profile.socketRadius, profile.socketDepth),
	]
	if (profile.glueDepth > 0) bounds.push(cylinder(profile.glueRadius, profile.glueDepth))
	return bounds
}

function lacksWall(a: KeyBounds, b: KeyBounds, wall: number): boolean {
	return a.min.every((lo, i) => lo < b.max[i]! + wall && b.min[i]! < a.max[i]! + wall)
}

interface KeySweepCheck {
	ok: boolean
	stationMm: number
	availableMm: number
	requiredMm: number
}

function checkSweptKeyContainment(
	buildMesh: AMesh,
	axis: number,
	position: number,
	base: V3,
	cellBounds: { min: V3; max: V3 },
	profile: KeySweepProfile
): KeySweepCheck {
	const normal = axisVector(axis, 1)
	const { u, v } = planeFrame(normal as [number, number, number])
	const u3 = toV3(u)
	const v3Axis = toV3(v)
	const otherAxes = [0, 1, 2].filter((a) => a !== axis)
	const maxDepth = Math.max(profile.pinLength, profile.socketDepth, profile.glueDepth, 0)
	const critical = [
		0,
		...(profile.glueDepth > 0 ? [profile.glueDepth, profile.glueDepth + 1e-6] : []),
		profile.pinLength,
		profile.socketDepth,
	]
		.filter((s) => s >= 0 && s <= maxDepth + 1e-9)
		.sort((a, b) => a - b)
	const stations = new Set<number>(critical)
	for (let i = 0; i + 1 < critical.length; i++) {
		const a = critical[i]!
		const b = critical[i + 1]!
		for (let k = 1; k < 4; k++) stations.add(a + ((b - a) * k) / 4)
	}
	let worst: KeySweepCheck = { ok: true, stationMm: 0, availableMm: 0, requiredMm: 0 }
	for (const s of [...stations].sort((a, b) => a - b)) {
		let radius = 0
		if (profile.glueDepth > 0 && s <= profile.glueDepth + 1e-9)
			radius = Math.max(radius, profile.glueRadius)
		if (s <= profile.socketDepth + 1e-9) radius = Math.max(radius, profile.socketRadius)
		if (s <= profile.pinLength + 1e-9) radius = Math.max(radius, profile.pinRadius)
		if (radius <= 0) continue
		const required = radius + profile.wallMm
		if (s > 0 && position + s > cellBounds.max[axis]! + 1e-9) {
			return { ok: false, stationMm: s, availableMm: 0, requiredMm: required }
		}
		const origin: V3 = [0, 0, 0]
		origin[axis] = position + s
		const section = sectionMesh(buildMesh, new Vector3(...normal), new Vector3(...origin))
		const loops = contourLoops(section)
		if (loops.length === 0) {
			return { ok: false, stationMm: s, availableMm: 0, requiredMm: required }
		}
		const rel = sub(base, origin)
		const center2: [number, number] = [dot(rel, u3), dot(rel, v3Axis)]
		if (!pointInsideLoops2D(center2, loops)) {
			return { ok: false, stationMm: s, availableMm: 0, requiredMm: required }
		}
		let available = distanceToLoops2D(center2, loops)
		for (const a of otherAxes) {
			available = Math.min(available, base[a]! - cellBounds.min[a]!, cellBounds.max[a]! - base[a]!)
		}
		if (available + 1e-9 < required) {
			return { ok: false, stationMm: s, availableMm: available, requiredMm: required }
		}
		if (available < worst.availableMm || worst.availableMm === 0) {
			worst = { ok: true, stationMm: s, availableMm: available, requiredMm: required }
		}
	}
	return worst
}

function findKeyLocation(
	section: ReturnType<typeof sectionMesh>,
	axis: number,
	planeCoord: number,
	cellBounds: { min: V3; max: V3 }
): { point: V3; clearanceMm: number } | null {
	const normal: [number, number, number] = axisVector(axis, 1) as [number, number, number]
	const { u, v } = planeFrame(normal)
	const u3 = toV3(u)
	const v3Axis = toV3(v)
	const origin: V3 = [0, 0, 0]
	origin[axis] = planeCoord
	const to3D = (p: [number, number]): V3 => add(origin, add(scale(u3, p[0]), scale(v3Axis, p[1])))
	const to2D = (p: V3): [number, number] => {
		const rel = sub(p, origin)
		return [dot(rel, u3), dot(rel, v3Axis)]
	}
	const otherAxes = [0, 1, 2].filter((a) => a !== axis)
	const shapes: Array<{
		loops: Array<Array<[number, number]>>
		min: [number, number]
		max: [number, number]
	}> = []
	for (const shape of section) {
		const outer = shape.polygon?.array ?? []
		if (outer.length < 3) continue
		const loops: Array<Array<[number, number]>> = [outer.map((p) => [p.x, p.y] as [number, number])]
		for (const hole of shape.holes ?? []) {
			if (hole.array.length >= 3) loops.push(hole.array.map((p) => [p.x, p.y] as [number, number]))
		}
		const min: [number, number] = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY]
		const max: [number, number] = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY]
		for (const loop of loops) {
			for (const p of loop) {
				min[0] = Math.min(min[0], p[0])
				min[1] = Math.min(min[1], p[1])
				max[0] = Math.max(max[0], p[0])
				max[1] = Math.max(max[1], p[1])
			}
		}
		shapes.push({ loops, min, max })
	}
	if (shapes.length === 0) return null
	// Clip the sampling box to the cell's cross-section rectangle so multi-axis
	// cells only consider the arm/cell that actually owns this face.
	let cellMinU = Number.POSITIVE_INFINITY
	let cellMaxU = Number.NEGATIVE_INFINITY
	let cellMinV = Number.POSITIVE_INFINITY
	let cellMaxV = Number.NEGATIVE_INFINITY
	for (const a of [cellBounds.min[otherAxes[0]!]!, cellBounds.max[otherAxes[0]!]!]) {
		for (const b of [cellBounds.min[otherAxes[1]!]!, cellBounds.max[otherAxes[1]!]!]) {
			const corner: V3 = [0, 0, 0]
			corner[axis] = planeCoord
			corner[otherAxes[0]!] = a
			corner[otherAxes[1]!] = b
			const [cu, cv] = to2D(corner)
			cellMinU = Math.min(cellMinU, cu)
			cellMaxU = Math.max(cellMaxU, cu)
			cellMinV = Math.min(cellMinV, cv)
			cellMaxV = Math.max(cellMaxV, cv)
		}
	}
	let best: { point: V3; clearanceMm: number } | null = null
	const samples = 32
	for (const shape of shapes) {
		const minU = Math.max(shape.min[0], cellMinU)
		const maxU = Math.min(shape.max[0], cellMaxU)
		const minV = Math.max(shape.min[1], cellMinV)
		const maxV = Math.min(shape.max[1], cellMaxV)
		if (minU > maxU || minV > maxV) continue
		for (let iu = 0; iu <= samples; iu++) {
			for (let iv = 0; iv <= samples; iv++) {
				const point2: [number, number] = [
					minU + (maxU - minU) * (iu / samples),
					minV + (maxV - minV) * (iv / samples),
				]
				if (!pointInsideLoops2D(point2, shape.loops)) continue
				const point3 = to3D(point2)
				let clearance = distanceToLoops2D(point2, shape.loops)
				for (const a of otherAxes) {
					clearance = Math.min(
						clearance,
						point3[a]! - cellBounds.min[a]!,
						cellBounds.max[a]! - point3[a]!
					)
				}
				if (!best || clearance > best.clearanceMm) {
					best = { point: point3, clearanceMm: clearance }
				}
			}
		}
	}
	return best
}

interface ResolvedOptions {
	buildFrame: LocalFrameBase
	partFrame: LocalFrameBase
	buildVolumeMm: V3
	bedMarginMm: number
	keyDiameterMm: number
	keyLengthMm: number
	axialClearanceMm: number
	glueReliefMm: number
	glueReliefDepthMm: number
	keySegments: number
	maxPieces: number
	protectedRegions: readonly BuildSplitProtectedRegion[]
	printOrientation: 'auto' | FrameOptions | LocalFrameBase
	toleranceMm: number
	diagnostics: DiagnosticMode
	allowance: InputAllowance
}

function resolveOptions(options: BuildSplitOptions): ResolvedOptions {
	if (options && typeof options === 'object' && 'mesh' in options)
		throw new Error('build volume split: pass the mesh separately or use the options-only overload')
	const buildFrame = resolveFrame(options.buildFrame ?? options.frame)
	const partFrame = resolveFrame(options.partFrame)
	const buildVolumeMm = resolveBuildVolume(options)
	const bedMarginMm = options.bedMarginMm ?? options.marginMm ?? 2
	assertNonNegative('bedMarginMm', bedMarginMm)
	for (let a = 0; a < 3; a++) {
		if (!(buildVolumeMm[a]! - 2 * bedMarginMm > 0))
			throw new Error(
				`build volume split: bed margin ${bedMarginMm}mm leaves no usable ${AXIS_NAMES[a]} extent in build volume ${buildVolumeMm.join('×')}mm`
			)
	}
	const keyDiameterMm = options.keyDiameterMm ?? 4
	assertPositive('keyDiameterMm', keyDiameterMm)
	const keyLengthMm = options.keyLengthMm ?? 4
	assertPositive('keyLengthMm', keyLengthMm)
	const axialClearanceMm = options.axialClearanceMm ?? 0.2
	assertNonNegative('axialClearanceMm', axialClearanceMm)
	const glueReliefMm = options.glueReliefMm ?? 0.4
	assertNonNegative('glueReliefMm', glueReliefMm)
	const glueReliefDepthMm = options.glueReliefDepthMm ?? 0.8
	assertNonNegative('glueReliefDepthMm', glueReliefDepthMm)
	if (glueReliefDepthMm > 0 && !(glueReliefDepthMm < keyLengthMm + axialClearanceMm))
		throw new Error(
			`build volume split: glueReliefDepthMm (${glueReliefDepthMm}mm) must be smaller than socket depth (${keyLengthMm + axialClearanceMm}mm)`
		)
	const keySegments = options.keySegments ?? 24
	assertFinite('keySegments', keySegments)
	if (!Number.isInteger(keySegments) || keySegments < 3)
		throw new Error(`build volume split: keySegments must be an integer >= 3, got ${keySegments}`)
	const maxPieces = options.maxPieces ?? 12
	assertFinite('maxPieces', maxPieces)
	if (!Number.isInteger(maxPieces) || maxPieces < 1)
		throw new Error(`build volume split: maxPieces must be an integer >= 1, got ${maxPieces}`)
	const toleranceMm = options.toleranceMm ?? 1e-6
	assertNonNegative('toleranceMm', toleranceMm)
	const diagnostics = normalizeDiagnosticMode(options.diagnostics)
	const protectedRegions = options.protectedRegions ?? []
	if (!Array.isArray(protectedRegions))
		throw new Error('build volume split: protectedRegions must be an array')
	const allowance = resolveInputAllowance({
		explicitPerSideMm: options.clearance,
		fit: options.fit,
		calibrationRecords: options.calibrationRecords,
		printerId: options.printerId,
		materialId: options.materialId,
		process: options.process,
		orientation: options.orientation,
		featureClass: options.featureClass,
		defaultPerSideMm: options.defaultClearance,
	})
	return {
		buildFrame,
		partFrame,
		buildVolumeMm,
		bedMarginMm,
		keyDiameterMm,
		keyLengthMm,
		axialClearanceMm,
		glueReliefMm,
		glueReliefDepthMm,
		keySegments,
		maxPieces,
		protectedRegions,
		printOrientation: options.printOrientation ?? 'auto',
		toleranceMm,
		diagnostics,
		allowance,
	}
}

function conflictResult(
	baseReport: Omit<
		BuildVolumeSplittingReport,
		| 'ok'
		| 'status'
		| 'pieceCount'
		| 'pieces'
		| 'cutPlanes'
		| 'cuts'
		| 'keys'
		| 'keyPairs'
		| 'constraints'
		| 'obstructions'
		| 'message'
		| 'pieceBounds'
	>,
	constraints: BuildSplitConstraint[],
	diagnostics: DiagnosticMode
): BuildVolumeSplittingResult {
	const message = `build volume split: ${constraints.length} constraint(s) block splitting (${constraints.map((c) => c.id).join(', ')})`
	recordAutomaticDiagnostic(diagnostics, {
		severity: 'error',
		code: 'build-split-conflict',
		source: 'build-volume-splitting',
		message,
		details: {
			constraints: constraints.map((c) => ({ ...c })),
			obstructions: constraints.map((c) => ({ ...c })),
		},
	})
	const report: BuildVolumeSplittingReport = {
		...baseReport,
		ok: false,
		status: 'conflict',
		pieceCount: 0,
		pieces: 0,
		cutPlanes: [],
		cuts: [],
		keys: [],
		keyPairs: [],
		constraints,
		obstructions: constraints,
		pieceBounds: [],
		message,
	}
	return {
		ok: false,
		status: 'conflict',
		pieces: [],
		keys: [],
		meshes: [],
		printMeshes: [],
		report,
		message,
	}
}

/** Split oversized parts for a printer envelope with keyed, oriented pieces. */
export function splitToBuildVolume(
	mesh: AMesh,
	options?: BuildSplitOptions
): BuildVolumeSplittingResult
export function splitToBuildVolume(
	options: BuildSplitOptions & { mesh: AMesh }
): BuildVolumeSplittingResult
export function splitToBuildVolume(
	meshOrOptions: AMesh | (BuildSplitOptions & { mesh: AMesh }),
	maybeOptions: BuildSplitOptions = {}
): BuildVolumeSplittingResult {
	const candidate = meshOrOptions as (BuildSplitOptions & { mesh?: AMesh }) | null | undefined
	let mesh: AMesh
	let options: BuildSplitOptions
	if (
		candidate &&
		typeof candidate === 'object' &&
		'mesh' in candidate &&
		candidate.mesh &&
		!('faces' in candidate && 'vectors' in candidate)
	) {
		mesh = candidate.mesh
		options = candidate
	} else {
		mesh = meshOrOptions as AMesh
		options = maybeOptions ?? {}
	}
	if (
		!mesh ||
		typeof mesh !== 'object' ||
		!Array.isArray(mesh.faces) ||
		!Array.isArray(mesh.vectors)
	)
		throw new Error('build volume split: mesh must be a Mesh with faces and vectors')
	if (options && typeof options === 'object' && 'mesh' in options) {
		// The options-only overload carries `mesh`; ignore it here.
		const { mesh: _ignore, ...rest } = options
		options = rest
	}
	const resolved = resolveOptions(options)
	const {
		buildFrame,
		partFrame,
		buildVolumeMm,
		bedMarginMm,
		keyDiameterMm,
		keyLengthMm,
		axialClearanceMm,
		glueReliefMm,
		glueReliefDepthMm,
		keySegments,
		maxPieces,
		protectedRegions,
		printOrientation,
		toleranceMm,
		diagnostics,
		allowance,
	} = resolved

	const inputStats = analyzeGeometry(mesh, { diagnostics: 'silent' })
	if (
		!inputStats.isWatertight ||
		!inputStats.isManifold ||
		!inputStats.isConsistentOrientation ||
		!(inputStats.signedVolume > 0)
	)
		throw new Error(
			`build volume split: input mesh must be a closed, manifold, consistently oriented solid with positive volume (printability=${inputStats.printability})`
		)

	const allowancePerSide = allowance.perSideMm
	const socketDiameter = keyDiameterMm + 2 * allowancePerSide
	if (!(socketDiameter > 0))
		throw new Error(
			`build volume split: allowance ${allowancePerSide}mm collapses key diameter ${keyDiameterMm}mm (socket diameter ${socketDiameter}mm)`
		)
	const socketDepth = keyLengthMm + axialClearanceMm
	const glueDiameter = socketDiameter + 2 * glueReliefMm
	const pinLength = keyLengthMm
	const maxKeyRadius = Math.max(keyDiameterMm / 2, socketDiameter / 2, glueDiameter / 2)
	const keyWallMm = 0.2
	const requiredKeyClearance = maxKeyRadius + keyWallMm
	const keySweepProfile: KeySweepProfile = {
		pinRadius: keyDiameterMm / 2,
		pinLength,
		socketRadius: socketDiameter / 2,
		socketDepth,
		glueRadius: glueDiameter / 2,
		glueDepth: glueReliefDepthMm,
		wallMm: keyWallMm,
	}
	const reserve = keyLengthMm + glueReliefDepthMm + Math.abs(allowancePerSide) + glueReliefMm

	const invBuild = buildFrame.inverse()
	const invPartFrame = partFrame.inverse()
	const buildMesh = buildFrame.place(mesh) as Mesh
	const originalBoundsPartFrame = boundsInReportFrame(mesh, invPartFrame)
	const originalBoundsBuildFrame = boundsOfVectors(buildMesh.vectors)
	const originalExtentBuild = extentOf(originalBoundsBuildFrame)
	const usable = [
		buildVolumeMm[0] - 2 * bedMarginMm,
		buildVolumeMm[1] - 2 * bedMarginMm,
		buildVolumeMm[2] - 2 * bedMarginMm,
	] as V3

	const baseReport: Omit<
		BuildVolumeSplittingReport,
		| 'ok'
		| 'status'
		| 'pieceCount'
		| 'pieces'
		| 'cutPlanes'
		| 'cuts'
		| 'keys'
		| 'keyPairs'
		| 'constraints'
		| 'obstructions'
		| 'message'
		| 'pieceBounds'
	> = {
		partFrame: frameReport(partFrame),
		buildFrame: frameReport(buildFrame),
		buildVolumeMm,
		bedMarginMm,
		revised: false,
		revisions: 0,
		revisionReasons: [],
		allowance,
		clearance: allowance,
		measurements: {
			originalBoundsPartFrame,
			originalBoundsBuildFrame,
			originalExtentBuildFrame: originalExtentBuild,
			originalVolumeMm3: inputStats.volume,
			pieceCount: 0,
			cutCount: 0,
			keyCount: 0,
			bedMarginMm,
			reservedMm: reserve,
			keyDiameterMm,
			keyLengthMm,
			socketDiameterMm: socketDiameter,
			socketDepthMm: socketDepth,
			assemblyClearancePerSideMm: allowancePerSide,
			axialClearanceMm,
			glueReliefMm,
			glueReliefDepthMm,
			maxPieceExtentPrintMm: [0, 0, 0],
		},
	}

	const regions = normalizeRegions(protectedRegions, buildFrame)
	const eps = Math.max(1e-9, Math.max(...originalExtentBuild) * 1e-9)
	const revised = false
	const revisionReasons: string[] = []
	let revisions = 0

	const plans: AxisPlan[] = []
	for (let axis = 0; axis < 3; axis++) {
		const axisName = AXIS_NAMES[axis]!
		const lo = originalBoundsBuildFrame.min[axis]!
		const hi = originalBoundsBuildFrame.max[axis]!
		const extent = hi - lo
		const usableAxis = usable[axis]!
		if (extent <= usableAxis + eps) {
			plans.push({
				axis,
				axisName,
				lo,
				hi,
				cuts: [],
				intervals: [[lo, hi]],
				revised: false,
			})
			continue
		}
		const maxLen = usableAxis - reserve
		if (!(maxLen > 0)) {
			const constraint: BuildSplitConstraint = {
				id: `build-volume-${axisName}`,
				kind: 'build-volume',
				axis: axisName,
				message: `build volume split: reserved space (${reserve.toFixed(3)}mm) leaves no usable ${axisName} length in the ${buildVolumeMm.join('×')}mm envelope`,
			}
			return conflictResult(baseReport, [constraint], diagnostics)
		}
		const minLen = Math.max(keyDiameterMm * 1.5, socketDepth + glueReliefDepthMm + 0.5, 1)
		if (!(maxLen >= minLen - eps)) {
			const constraint: BuildSplitConstraint = {
				id: `piece-envelope-${axisName}`,
				kind: 'piece-envelope',
				axis: axisName,
				message: `build volume split: maximum piece length ${maxLen.toFixed(3)}mm along ${axisName} is smaller than the minimum keyed piece ${minLen.toFixed(3)}mm`,
			}
			return conflictResult(baseReport, [constraint], diagnostics)
		}
		const initialCount = Math.max(2, Math.ceil(extent / usableAxis - 1e-12))
		const reservedCount = Math.max(2, Math.ceil(extent / maxLen - 1e-12))
		const axisRevised = reservedCount > initialCount
		if (Math.max(initialCount, reservedCount) > maxPieces) {
			const needed = Math.max(initialCount, reservedCount)
			const constraint: BuildSplitConstraint = {
				id: `max-pieces-${axisName}`,
				kind: 'max-pieces',
				axis: axisName,
				message: `build volume split: registration keys and margins require ${needed} piece(s) along ${axisName}, exceeding maxPieces ${maxPieces}`,
			}
			return conflictResult(baseReport, [constraint], diagnostics)
		}
		const forbiddenItems = mergedForbidden(regions, axis)
		const forbidden: Array<[number, number]> = forbiddenItems.map((item) => item.interval)
		let cuts: number[] | null = null
		let blockedRanges: Array<[number, number]> = []
		const upperLimit = Math.max(reservedCount, initialCount)
		for (let n = Math.max(initialCount, reservedCount); n <= Math.max(maxPieces, upperLimit); n++) {
			if (n > maxPieces) break
			const found = findCuts(lo, hi, n, maxLen, minLen, forbidden, eps)
			if (found.ok) {
				cuts = found.cuts
				break
			}
			blockedRanges = found.ranges
		}
		if (!cuts) {
			const constraints: BuildSplitConstraint[] = []
			const relevant = forbiddenItems.filter((item) =>
				blockedRanges.length === 0
					? true
					: blockedRanges.some(
							([a, b]) => item.interval[1] >= a - eps && item.interval[0] <= b + eps
						)
			)
			for (const item of relevant.length > 0 ? relevant : forbiddenItems) {
				for (const region of item.regions) {
					const regionLo = region.min[axis]! - region.toleranceMm
					const regionHi = region.max[axis]! + region.toleranceMm
					const id = `protected-region:${region.id}:${axisName}`
					if (constraints.some((constraint) => constraint.id === id)) continue
					constraints.push({
						id,
						kind: 'protected-region',
						regionId: region.id,
						axis: axisName,
						rangeMm: [regionLo, regionHi],
						message: `build volume split: no allowed ${axisName} cut plane clears protected region "${region.id}" (${regionLo.toFixed(3)}–${regionHi.toFixed(3)}mm)`,
					})
				}
			}
			if (constraints.length === 0) {
				constraints.push({
					id: `no-allowed-cut-${axisName}`,
					kind: 'piece-envelope',
					axis: axisName,
					message: `build volume split: no allowed ${axisName} cut plane fits the envelope and protected regions within ${maxPieces} piece(s)`,
				})
			}
			return conflictResult(baseReport, constraints, diagnostics)
		}
		const intervals: Array<[number, number]> = []
		let start = lo
		for (const cut of cuts) {
			intervals.push([start, cut])
			start = cut
		}
		intervals.push([start, hi])
		if (axisRevised) {
			revisions += 1
			revisionReasons.push(
				`${axisName}: registration keys and margins reserve ${reserve.toFixed(3)}mm; piece count increased from ${initialCount} to ${intervals.length}`
			)
		}
		plans.push({
			axis,
			axisName,
			lo,
			hi,
			cuts,
			intervals,
			revised: axisRevised,
		})
	}

	const totalPieces = plans.reduce((product, plan) => product * plan.intervals.length, 1)
	if (totalPieces > maxPieces) {
		const constraint: BuildSplitConstraint = {
			id: 'max-pieces',
			kind: 'max-pieces',
			message: `build volume split: ${totalPieces} keyed pieces are required but maxPieces is ${maxPieces}`,
		}
		return conflictResult(baseReport, [constraint], diagnostics)
	}

	// Cut every grid cell from the build-coordinate solid.
	const states: PieceState[] = []
	let pieceIndex = 0
	for (let iz = 0; iz < plans[2]!.intervals.length; iz++) {
		for (let iy = 0; iy < plans[1]!.intervals.length; iy++) {
			for (let ix = 0; ix < plans[0]!.intervals.length; ix++) {
				const cellTuple: [number, number, number] = [ix, iy, iz]
				const cellIndices = [ix, iy, iz]
				let current: AMesh = buildMesh
				const cellBounds = {
					min: [...originalBoundsBuildFrame.min] as V3,
					max: [...originalBoundsBuildFrame.max] as V3,
				}
				try {
					for (let axis = 0; axis < 3; axis++) {
						const plan = plans[axis]!
						const interval = plan.intervals[cellIndices[axis]!]!
						cellBounds.min[axis] = interval[0]
						cellBounds.max[axis] = interval[1]
						if (interval[0] > plan.lo + eps) {
							current = cutMeshByPlane(
								current,
								new Vector3(...axisVector(axis, 1)),
								new Vector3(...scale(axisVector(axis, 1), interval[0]))
							)
						}
						if (interval[1] < plan.hi - eps) {
							current = cutMeshByPlane(
								current,
								new Vector3(...axisVector(axis, -1)),
								new Vector3(...scale(axisVector(axis, 1), interval[1]))
							)
						}
					}
					if (current.faces.length === 0) continue
					validateSolidMesh(current, `piece-${pieceIndex + 1} cut`)
				} catch (error) {
					const detail = error instanceof Error ? error.message : String(error)
					const constraint: BuildSplitConstraint = {
						id: `cut-validation:${cellTuple.join('-')}`,
						kind: 'cut-validation',
						message: `build volume split: cutting piece-${pieceIndex + 1} failed watertight/manifold validation (${detail}); no pieces were emitted`,
					}
					return conflictResult(
						{
							...baseReport,
							revisions,
							revised: revisions > 0,
							revisionReasons,
						},
						[constraint],
						diagnostics
					)
				}
				states.push({
					id: `piece-${pieceIndex + 1}`,
					index: pieceIndex,
					cell: cellTuple,
					meshBuild: current,
					keys: [],
					reservations: [],
				})
				pieceIndex++
			}
		}
	}

	const findState = (cell: [number, number, number]) =>
		states.find(
			(state) => state.cell[0] === cell[0] && state.cell[1] === cell[1] && state.cell[2] === cell[2]
		)

	if (states.length === 0) {
		const constraint: BuildSplitConstraint = {
			id: 'empty-split',
			kind: 'piece-envelope',
			message: 'build volume split: no non-empty cells remain after cutting',
		}
		return conflictResult(baseReport, [constraint], diagnostics)
	}

	const sectionCache = new Map<string, ReturnType<typeof sectionMesh>>()
	const cutPlanes: BuildSplitCutPlane[] = []
	const keyPairs: BuildSplitKeyPair[] = []
	let keyCounter = 0
	let keyConflict: BuildSplitConstraint | null = null
	for (let axis = 0; axis < 3; axis++) {
		const plan = plans[axis]!
		const axisName = plan.axisName
		for (let boundary = 0; boundary < plan.cuts.length; boundary++) {
			if (keyConflict) break
			const position = plan.cuts[boundary]!
			const cutId = `cut-${axisName}-${boundary + 1}`
			const keyIds: string[] = []
			const cacheKey = `${axis}:${position}`
			let section = sectionCache.get(cacheKey)
			if (!section) {
				const normal = axisVector(axis, 1)
				const origin = scale(normal, position)
				section = sectionMesh(buildMesh, new Vector3(...normal), new Vector3(...origin))
				sectionCache.set(cacheKey, section)
			}
			const placeKeyPair = (
				lowerCell: [number, number, number],
				upperCell: [number, number, number]
			) => {
				if (keyConflict) return
				const lower = findState(lowerCell)
				const upper = findState(upperCell)
				if (!lower || !upper) return
				const cellBounds = {
					min: [0, 0, 0] as V3,
					max: [0, 0, 0] as V3,
				}
				for (let a = 0; a < 3; a++) {
					const interval = plans[a]!.intervals[lower.cell[a]!]!
					cellBounds.min[a] = interval[0]
					cellBounds.max[a] = interval[1]
				}
				const found = findKeyLocation(section!, axis, position, cellBounds)
				if (!found || found.clearanceMm + 1e-9 < requiredKeyClearance) {
					const available = found?.clearanceMm ?? 0
					keyConflict = {
						id: `key-containment:${cutId}:${lower.id}-${upper.id}`,
						kind: 'key-containment',
						axis: axisName,
						pieceId: lower.id,
						rangeMm: [position, position],
						message: `build volume split: key at ${axisName}=${position.toFixed(3)}mm between ${lower.id} and ${upper.id} requires ${requiredKeyClearance.toFixed(3)}mm clearance (radius ${maxKeyRadius.toFixed(3)}mm + wall ${keyWallMm.toFixed(3)}mm) but the local cross-section provides ${available.toFixed(3)}mm`,
					}
					return
				}
				const base: V3 = [...found.point] as V3
				base[axis] = position
				const sweepBounds = {
					min: [...cellBounds.min] as V3,
					max: [...cellBounds.max] as V3,
				}
				sweepBounds.max[axis] = plans[axis]!.intervals[upper.cell[axis]!]![1]!
				const sweep = checkSweptKeyContainment(
					buildMesh,
					axis,
					position,
					base,
					sweepBounds,
					keySweepProfile
				)
				if (!sweep.ok) {
					keyConflict = {
						id: `key-containment:${cutId}:${lower.id}-${upper.id}`,
						kind: 'key-containment',
						axis: axisName,
						pieceId: lower.id,
						rangeMm: [position, position],
						message: `build volume split: key at ${axisName}=${position.toFixed(3)}mm between ${lower.id} and ${upper.id} requires ${sweep.requiredMm.toFixed(3)}mm clearance across its swept extent but only ${sweep.availableMm.toFixed(3)}mm is available at depth ${sweep.stationMm.toFixed(3)}mm`,
					}
					return
				}
				// Each positive-axis sweep lives entirely in its receiving cell.
				// Check incoming keys there, not outgoing pins in other cells.
				const bounds = keyBounds(base, axis, keySweepProfile)
				const blocked = upper.reservations.find((prior) =>
					prior.bounds.some((a) => bounds.some((b) => lacksWall(a, b, keyWallMm)))
				)
				if (blocked) {
					keyConflict = {
						id: `key-containment:${cutId}:${blocked.cutId}:${upper.id}`,
						kind: 'key-containment',
						axis: axisName,
						pieceId: upper.id,
						rangeMm: [position, position],
						message: `build volume split: ${cutId} conflicts with ${blocked.cutId} in ${upper.id}; key envelopes require ${keyWallMm}mm wall clearance`,
					}
					return
				}
				upper.reservations.push({ cutId, bounds })
				const pin = makePinMesh(base, axis, keyDiameterMm / 2, pinLength, keySegments)
				lower.meshBuild = concatMeshes([lower.meshBuild, pin])
				upper.meshBuild = concatMeshes([
					upper.meshBuild,
					makeSocketCavityMesh(
						base,
						axis,
						socketDiameter / 2,
						socketDepth,
						glueDiameter / 2,
						glueReliefDepthMm,
						keySegments
					),
				])
				keyCounter += 1
				const keyId = `key-${keyCounter}`
				keyIds.push(keyId)
				const partPoint = invBuild.point(base)
				const reportedPoint = invPartFrame.point(partPoint)
				const keyPair: BuildSplitKeyPair = {
					id: keyId,
					cutId,
					axis: axisName,
					positionMm: position,
					malePieceId: lower.id,
					femalePieceId: upper.id,
					pinDiameterMm: keyDiameterMm,
					socketDiameterMm: socketDiameter,
					pinLengthMm: pinLength,
					socketDepthMm: socketDepth,
					clearancePerSideMm: allowancePerSide,
					axialClearanceMm,
					glueReliefWidthMm: glueReliefMm,
					glueReliefDepthMm,
					locationPartFrame: toV3(reportedPoint),
					locationBuildFrame: base,
				}
				keyPairs.push(keyPair)
				lower.keys.push(keyPair)
				upper.keys.push(keyPair)
			}
			if (axis === 0) {
				for (let iy = 0; iy < plans[1]!.intervals.length; iy++) {
					for (let iz = 0; iz < plans[2]!.intervals.length; iz++)
						placeKeyPair([boundary, iy, iz], [boundary + 1, iy, iz])
					if (keyConflict) break
				}
			} else if (axis === 1) {
				for (let ix = 0; ix < plans[0]!.intervals.length; ix++) {
					for (let iz = 0; iz < plans[2]!.intervals.length; iz++)
						placeKeyPair([ix, boundary, iz], [ix, boundary + 1, iz])
					if (keyConflict) break
				}
			} else {
				for (let ix = 0; ix < plans[0]!.intervals.length; ix++) {
					for (let iy = 0; iy < plans[1]!.intervals.length; iy++)
						placeKeyPair([ix, iy, boundary], [ix, iy, boundary + 1])
					if (keyConflict) break
				}
			}
			if (keyConflict) break
			cutPlanes.push({
				id: cutId,
				axis: axisName,
				positionMm: position,
				normalBuildFrame: axisVector(axis, 1),
				keyIds,
			})
		}
	}

	if (keyConflict) {
		return conflictResult(
			{
				...baseReport,
				revisions,
				revised: revisions > 0,
				revisionReasons,
			},
			[keyConflict],
			diagnostics
		)
	}

	// Build individual print transforms, orienting each piece to fit the bed.
	const rotationCandidates = exactFrameRotationCandidates().map((candidate) => ({
		id: candidate.id,
		frame: candidate.frame.compose(buildFrame),
	}))
	const orientationCandidates =
		printOrientation === 'auto'
			? rotationCandidates
			: [
					{
						id: 'custom',
						frame: resolveFrame(printOrientation),
					},
				]
	const pieces: BuildSplitPiece[] = []
	const pieceBounds: BuildVolumeSplittingReport['pieceBounds'] = []
	const maxPieceExtentPrint: V3 = [0, 0, 0]
	for (const state of states) {
		const partMesh = invBuild.place(state.meshBuild) as Mesh
		const stats = analyzeGeometry(partMesh, { diagnostics: 'silent' })
		validateSolidMesh(partMesh, state.id)
		let chosen: {
			id: string
			frame: LocalFrameBase
			oriented: AMesh
			bounds: { min: V3; max: V3 }
		} | null = null
		for (const candidate of orientationCandidates) {
			const oriented = candidate.frame.place(partMesh)
			const bounds = boundsOfVectors(oriented.vectors)
			const extent = extentOf(bounds)
			if (extent.every((value, axis) => value <= usable[axis]! + toleranceMm)) {
				chosen = { id: candidate.id, frame: candidate.frame, oriented, bounds }
				break
			}
		}
		if (!chosen) {
			const orientedIdentity = orientationCandidates[0]!.frame.place(partMesh)
			const extent = extentOf(boundsOfVectors(orientedIdentity.vectors))
			const constraint: BuildSplitConstraint = {
				id: `piece-envelope:${state.id}`,
				kind: 'piece-envelope',
				pieceId: state.id,
				message: `build volume split: ${state.id} extent ${extent.map((v) => v.toFixed(2)).join('×')}mm plus registration keys exceeds the ${usable.map((v) => v.toFixed(2)).join('×')}mm usable envelope after orientation`,
			}
			return conflictResult(
				{
					...baseReport,
					revisions,
					revised: revised || revisions > 0,
					revisionReasons,
				},
				[constraint],
				diagnostics
			)
		}
		const extent = extentOf(chosen.bounds)
		const offset: V3 = [
			bedMarginMm - chosen.bounds.min[0],
			bedMarginMm - chosen.bounds.min[1],
			bedMarginMm - chosen.bounds.min[2],
		]
		const translation = frameBase({ origin: offset })
		const printFrame = translation.compose(chosen.frame)
		const printMesh = printFrame.place(partMesh) as Mesh
		const printBounds = boundsOfVectors(printMesh.vectors)
		const inverseFrame = frameReport(printFrame.inverse())
		const piece: BuildSplitPiece = {
			id: state.id,
			index: state.index,
			mesh: partMesh,
			printMesh,
			printTransform: frameReport(printFrame),
			inversePrintTransform: inverseFrame,
			inverseAssemblyTransform: inverseFrame,
			printOrientation: chosen.id,
			boundsPartFrame: boundsInReportFrame(partMesh, invPartFrame),
			boundsBuildFrame: boundsOfVectors(state.meshBuild.vectors),
			printBounds,
			volumeMm3: stats.volume,
			fitsBuildVolume: extent.every((value, axis) => value <= usable[axis]! + toleranceMm),
		}
		pieces.push(piece)
		for (let a = 0; a < 3; a++)
			maxPieceExtentPrint[a] = Math.max(maxPieceExtentPrint[a]!, extent[a]!)
		pieceBounds.push({
			id: piece.id,
			boundsPartFrame: piece.boundsPartFrame,
			boundsBuildFrame: piece.boundsBuildFrame,
			printBounds: piece.printBounds,
			volumeMm3: piece.volumeMm3,
			printOrientation: piece.printOrientation,
		})
	}

	const cuts = cutPlanes
	const keys = keyPairs
	const pieceCount = pieces.length
	const status: 'fits' | 'split' = cuts.length === 0 && keys.length === 0 ? 'fits' : 'split'
	const report: BuildVolumeSplittingReport = {
		...baseReport,
		ok: true,
		status,
		pieceCount,
		pieces: pieceCount,
		cutPlanes,
		cuts,
		keys,
		keyPairs: keys,
		constraints: [],
		obstructions: [],
		revised: revised || revisions > 0,
		revisions,
		revisionReasons,
		measurements: {
			...baseReport.measurements,
			pieceCount,
			cutCount: cuts.length,
			keyCount: keys.length,
			maxPieceExtentPrintMm: maxPieceExtentPrint,
		},
		pieceBounds,
		message:
			status === 'fits'
				? `build volume split: part fits the ${buildVolumeMm.join('×')}mm envelope as one piece (${pieces[0]?.printOrientation ?? 'identity'})`
				: `build volume split: ${pieceCount} piece(s), ${cuts.length} cut(s), ${keys.length} key pair(s), clearance ${allowancePerSide.toFixed(3)}mm per side, glue relief ${glueReliefMm.toFixed(3)}mm`,
	}
	return {
		ok: true,
		status,
		pieces,
		keys,
		meshes: pieces.map((piece) => piece.printMesh),
		printMeshes: pieces.map((piece) => piece.printMesh),
		report,
		message: report.message,
	}
}

/** Alias of `splitToBuildVolume`. */
export const splitBuildVolume = splitToBuildVolume
/** Alias of `splitToBuildVolume`. */
export const buildVolumeSplit = splitToBuildVolume
