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
import { type MatingPairOptions, type MatingReport, matingPair } from './manufacturing'
import { Vector3, v2, v3 } from './types'
import type { AContour, Contour } from './types/contour'
import { Contour as ContourBase, Polygon } from './types/contour'
import type { AMesh } from './types/mesh'
import { Mesh } from './types/mesh'

/**
 * Assembly joints (`tsculpt/manufacturing`): matched pins, keyed sockets,
 * dovetails, tongue-and-groove joints and snap fits from one cross-section
 * and one common insertion frame.
 *
 * Both members are derived from the same keyed cross-section. The mating
 * mating surfaces receive the resolved allowance (explicit clearance, then a
 * calibrated fit, then a default, then zero) while the outer socket walls
 * stay on the nominal profile plus wall. Engagement is the male length; the
 * socket is `engagement + stopAllowance` deep so the fixed stop gap survives
 * any engagement change. Lead-in chamfers the insertion tip and socket
 * entry, root relief eases the male root, and snap fits carry their own
 * entry chamfer and root radius. When surrounding obstacles are supplied the
 * insertion approach is checked with `checkAssemblyPath` and the report
 * locates the blocking obstacle and flags the joint as inaccessible.
 *
 * All calibration, offsetting and sampling state is scoped to the current
 * call; repeated evaluations never share calibration.
 */

type Pt = { x: number; y: number }
type V3 = [number, number, number]

export const PRINT_JOINT_KINDS = ['pin', 'keyed', 'dovetail', 'tongue-and-groove', 'snap'] as const
export type PrintJointKind = (typeof PRINT_JOINT_KINDS)[number]

export interface PrintJointOptions
	extends Omit<
		MatingPairOptions,
		'length' | 'seatingDepth' | 'axialClearance' | 'profileTop' | 'seatingPlane'
	> {
	/** Joint family. Default `'pin'`. */
	kind?: PrintJointKind
	/** Keyed cross-section for all prism kinds. Built from kind/width/height when omitted. */
	profile?: AContour
	/** Common insertion frame in build coordinates. Default identity (insertion along +Z). */
	frame?: FrameOptions | LocalFrameBase
	/** Frame for reported measurements. Defaults to the insertion frame. */
	partFrame?: FrameOptions | LocalFrameBase
	/** Male engagement length (mm). Default `10`. */
	engagement?: number
	/** Fixed axial stop gap at the seated stop (mm). Default `0.2`. */
	stopAllowance?: number
	/** Tip and entry chamfer length (mm). Default `0.5`. */
	leadIn?: number
	/** Male root relief depth (mm). Default `0.3`. */
	rootRelief?: number
	/** Default profile width (mm). Default `8`. */
	width?: number
	/** Default profile height (mm). Default `8`. */
	height?: number
	/** Snap arm entry chamfer run (mm). Default `1`. */
	entryChamfer?: number
	/** Snap arm root fillet radius (mm). Default `1`. */
	rootRadius?: number
	/** Snap arm thickness along the lateral axis (mm). Default `2`. */
	armThickness?: number
	/** Snap arm width/thickness along the extruded axis (mm). Default `6`. */
	armWidth?: number
	/** Snap hook protrusion beyond the arm face (mm). Default `1.2`. */
	hookDepth?: number
	/** Surrounding fixed parts in build coordinates; their insertion path is checked. */
	obstacles?: readonly AssemblyPart[]
	/** Extra approach travel before the insertion start (mm). Default `2`. */
	approachDistance?: number
	/** Coarse path subdivisions used by the approach check. */
	samples?: number
	/** Maximum pose evaluations used by the approach check. */
	samplingBudget?: number
	/** Refinement trigger distance (mm) used by the approach check. */
	nearContact?: number
	/** Refinement spacing limit used by the approach check. */
	minPoseSpacing?: number
	/** Maximum bisection depth used by the approach check. */
	maxRefinementDepth?: number
	/** Triangle contact tolerance (mm) used by the approach check. */
	contactTolerance?: number
	/** Diagnostic mode for automatic findings. Default `'auto'`. */
	diagnostics?: DiagnosticMode
}

export interface PrintJointMeasurements {
	engagementMm: number
	stopGapMm: number
	socketDepthMm: number
	leadInMm: number
	rootReliefMm: number
	entryChamferMm?: number
	rootRadiusMm?: number
	/** Bounds in the part frame. */
	male: { min: V3; max: V3 }
	/** Bounds in the part frame. */
	socket: { min: V3; max: V3 }
}

export interface PrintJointObstruction {
	obstacleId: string
	poseT: number
	measuredGapMm: number
	toleranceExtreme: AssemblyToleranceExtreme
	witness: AssemblyWitness
}

export interface PrintJointReport {
	kind: PrintJointKind
	accessibility: 'accessible' | 'inaccessible' | 'unresolved'
	accessible: boolean
	partFrame: {
		origin: V3
		xAxis: V3
		yAxis: V3
		zAxis: V3
		handedness: 1 | -1
	}
	measurements: PrintJointMeasurements
	mating: MatingReport
	assembly: AssemblyCheckReport | null
	obstructions: PrintJointObstruction[]
	message: string
}

export interface PrintJointResult {
	/** Male member placed in the common insertion frame (build coordinates). */
	male: Mesh
	/** Female socket block placed in the common insertion frame. */
	female: Mesh
	/** Alias of `female`. */
	socket: Mesh
	report: PrintJointReport
}

// ---------------------------------------------------------------------------
// Small math and exact 2D ring helpers
// ---------------------------------------------------------------------------

function assertFinite(name: string, value: number): void {
	if (typeof value !== 'number' || !Number.isFinite(value))
		throw new Error(`print joint: ${name} must be a finite number, got ${String(value)}`)
}

function assertNonNegative(name: string, value: number): void {
	assertFinite(name, value)
	if (value < 0) throw new Error(`print joint: ${name} must not be negative, got ${value}`)
}

function assertPositive(name: string, value: number): void {
	assertFinite(name, value)
	if (!(value > 0)) throw new Error(`print joint: ${name} must be positive, got ${value}`)
}

function signedArea(ring: readonly Pt[]): number {
	let twice = 0
	for (let i = 0; i < ring.length; i++) {
		const a = ring[i]!
		const b = ring[(i + 1) % ring.length]!
		twice += a.x * b.y - b.x * a.y
	}
	return twice / 2
}

function toCCW(ring: readonly Pt[]): Pt[] {
	const copy = ring.map((p) => ({ x: p.x, y: p.y }))
	return signedArea(copy) < 0 ? copy.reverse() : copy
}

function pointsProperlyCross(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
	const cross = (o: Pt, p: Pt, q: Pt) => (p.x - o.x) * (q.y - o.y) - (p.y - o.y) * (q.x - o.x)
	const d1 = cross(c, d, a)
	const d2 = cross(c, d, b)
	const d3 = cross(a, b, c)
	const d4 = cross(a, b, d)
	return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))
}

/** Offset a closed CCW ring along adjacent edge normals with collapse checks. */
function offsetRingLocal(ring: readonly Pt[], delta: number, label: string): Pt[] {
	const base = toCCW(ring)
	if (base.length < 3) throw new Error(`print joint: ${label} needs at least 3 vertices`)
	if (delta === 0) return base
	const n = base.length
	const edgeNormal = (a: Pt, b: Pt): Pt => {
		const dx = b.x - a.x
		const dy = b.y - a.y
		const len = Math.hypot(dx, dy)
		if (!(len > 0))
			throw new Error(`print joint: ${label} profile has a zero-length edge (offset ${delta}mm)`)
		return { x: dy / len, y: -dx / len }
	}
	const out: Pt[] = []
	for (let i = 0; i < n; i++) {
		const prev = base[(i - 1 + n) % n]!
		const cur = base[i]!
		const next = base[(i + 1) % n]!
		const nPrev = edgeNormal(prev, cur)
		const nNext = edgeNormal(cur, next)
		let mx = nPrev.x + nNext.x
		let my = nPrev.y + nNext.y
		const mLen = Math.hypot(mx, my)
		if (!(mLen > 1e-12)) {
			mx = nNext.x
			my = nNext.y
		} else {
			mx /= mLen
			my /= mLen
		}
		const cosHalf = Math.max(0.25, mx * nNext.x + my * nNext.y)
		const step = delta / cosHalf
		out.push({ x: cur.x + mx * step, y: cur.y + my * step })
	}
	const area = signedArea(out)
	if (!Number.isFinite(area) || Math.abs(area) <= 1e-12 || area < 0)
		throw new Error(
			`print joint: ${label} offset collapses the profile (offset ${delta}mm); no valid ring remains`
		)
	if (signedArea(base) > 0 && area <= 0)
		throw new Error(`print joint: ${label} offset inverts the profile (offset ${delta}mm)`)
	for (let i = 0; i < n; i++) {
		const a = out[i]!
		const b = out[(i + 1) % n]!
		const na = base[i]!
		const nb = base[(i + 1) % n]!
		const ex = b.x - a.x
		const ey = b.y - a.y
		if (!(Math.hypot(ex, ey) > 1e-12))
			throw new Error(`print joint: ${label} offset collapses an edge at vertex ${i}`)
		const dotEdge = ex * (nb.x - na.x) + ey * (nb.y - na.y)
		if (!(dotEdge > 0))
			throw new Error(`print joint: ${label} offset folds the profile at edge ${i}`)
	}
	for (let i = 0; i < n; i++) {
		for (let j = i + 1; j < n; j++) {
			if (j === i + 1 || (i === 0 && j === n - 1)) continue
			if (pointsProperlyCross(out[i]!, out[(i + 1) % n]!, out[j]!, out[(j + 1) % n]!))
				throw new Error(`print joint: ${label} offset self-intersects near vertices ${i} and ${j}`)
		}
	}
	return out
}

function contourRing(contour: AContour, label: string): Pt[] {
	if (!contour || typeof contour !== 'object' || typeof contour.length !== 'number')
		throw new Error(`print joint: ${label} must be a Contour`)
	if (contour.length !== 1)
		throw new Error(
			`print joint: ${label} must be a single ring (got ${contour.length} shapes); supply one cross-section contour`
		)
	const shape = contour[0]!
	if (!shape?.polygon) throw new Error(`print joint: ${label} must be a single ring with a polygon`)
	if (shape.holes && shape.holes.length > 0)
		throw new Error(
			`print joint: ${label} must not have holes (got ${shape.holes.length}); supply the outer ring only`
		)
	const ring = [...shape.polygon.array].map((p) => ({ x: p.x, y: p.y }))
	if (ring.length < 3)
		throw new Error(`print joint: ${label} needs at least 3 vertices (got ${ring.length})`)
	for (const p of ring) {
		if (!Number.isFinite(p.x) || !Number.isFinite(p.y))
			throw new Error(`print joint: ${label} vertices must be finite`)
	}
	return ring
}

function contourFromPoints(points: readonly Pt[]): Contour {
	return ContourBase.from(new Polygon(...points.map((p) => v2(p.x, p.y))))
}

// ---------------------------------------------------------------------------
// Mesh builders (direct prisms/sockets, validated against the geometry stack)
// ---------------------------------------------------------------------------

interface PrismSection {
	z: number
	ring: readonly Pt[]
}

function validateSolid(mesh: Mesh, label: string): Mesh {
	const stats = analyzeGeometry(mesh, { diagnostics: 'silent' })
	if (
		!stats.isWatertight ||
		!stats.isManifold ||
		!stats.isConsistentOrientation ||
		!(stats.signedVolume > 0)
	)
		throw new Error(
			`print joint: ${label} failed validation (watertight=${stats.isWatertight}, manifold=${stats.isManifold}, consistentOrientation=${stats.isConsistentOrientation}, signedVolume=${stats.signedVolume}, volume=${stats.volume}): ${stats.issues.join('; ') || stats.printability}`
		)
	return mesh
}

function prismMeshSections(sections: readonly PrismSection[], flip: boolean, label: string): Mesh {
	if (sections.length < 2) throw new Error(`print joint: ${label} needs at least two sections`)
	for (let i = 1; i < sections.length; i++) {
		if (!(sections[i]!.z > sections[i - 1]!.z))
			throw new Error(`print joint: ${label} sections must have strictly increasing z`)
	}
	const base = sections[0]!.ring
	for (const section of sections) {
		if (section.ring.length !== base.length)
			throw new Error(
				`print joint: ${label} section rings must have the same vertex count (${base.length}), got ${section.ring.length}`
			)
	}
	const rings = sections.map((section) => toCCW(section.ring))
	const n = rings[0]!.length
	const vectors: Vector3[] = []
	for (let s = 0; s < sections.length; s++) {
		const z = sections[s]!.z
		for (const p of rings[s]!) vectors.push(v3(p.x, p.y, z))
	}
	const faces: [number, number, number][] = []
	const tri = (a: number, b: number, c: number) => {
		faces.push(flip ? [a, c, b] : [a, b, c])
	}
	for (let s = 0; s + 1 < sections.length; s++) {
		const lo = s * n
		const hi = (s + 1) * n
		for (let i = 0; i < n; i++) {
			const j = (i + 1) % n
			tri(lo + i, lo + j, hi + i)
			tri(lo + j, hi + j, hi + i)
		}
	}
	const cap = (ring: readonly Pt[], baseIdx: number, flipCap: boolean) => {
		const flat: number[] = []
		for (const p of ring) flat.push(p.x, p.y)
		let tris: number[] | undefined
		try {
			tris = earcut(flat)
		} catch {
			tris = undefined
		}
		if (!tris || tris.length < 3 || tris.length % 3 !== 0)
			throw new Error(
				`print joint: ${label} cap triangulation failed for a ${ring.length}-vertex ring`
			)
		for (let t = 0; t + 2 < tris.length; t += 3) {
			const a = baseIdx + tris[t]!
			const b = baseIdx + tris[t + 1]!
			const c = baseIdx + tris[t + 2]!
			if (a === b || b === c || a === c) continue
			if (flipCap) faces.push([a, c, b])
			else faces.push([a, b, c])
		}
	}
	cap(rings[0]!, 0, true)
	const last = sections.length - 1
	cap(rings[last]!, last * n, false)
	return validateSolid(Mesh.preservingTopology(faces, vectors), label)
}

function socketMeshLocal(
	minX: number,
	maxX: number,
	minY: number,
	maxY: number,
	depth: number,
	boreSections: readonly PrismSection[],
	label: string
): Mesh {
	if (boreSections.length < 2)
		throw new Error(`print joint: ${label} bore needs at least two sections`)
	const firstSection = boreSections[0]!
	const lastSection = boreSections[boreSections.length - 1]!
	if (firstSection.z !== 0 || lastSection.z !== depth)
		throw new Error(
			`print joint: ${label} bore sections must span z 0..${depth} (got ${firstSection.z}..${lastSection.z})`
		)
	for (const section of boreSections) {
		if (section.ring.length !== firstSection.ring.length)
			throw new Error(
				`print joint: ${label} bore section rings must have the same vertex count (${firstSection.ring.length}), got ${section.ring.length}`
			)
	}
	const rings = boreSections.map((section) => toCCW(section.ring))
	const n = rings[0]!.length
	const vectors: Vector3[] = [
		v3(minX, minY, 0),
		v3(maxX, minY, 0),
		v3(maxX, maxY, 0),
		v3(minX, maxY, 0),
		v3(minX, minY, depth),
		v3(maxX, minY, depth),
		v3(maxX, maxY, depth),
		v3(minX, maxY, depth),
	]
	const sectionStart: number[] = []
	for (let s = 0; s < rings.length; s++) {
		sectionStart.push(vectors.length)
		const z = boreSections[s]!.z
		for (const p of rings[s]!) vectors.push(v3(p.x, p.y, z))
	}
	const faces: [number, number, number][] = []
	const quad = (a: number, b: number, c: number, d: number) => {
		faces.push([a, b, c], [a, c, d])
	}
	quad(0, 1, 5, 4)
	quad(1, 2, 6, 5)
	quad(2, 3, 7, 6)
	quad(3, 0, 4, 7)
	for (let s = 0; s + 1 < rings.length; s++) {
		const lo = sectionStart[s]!
		const hi = sectionStart[s + 1]!
		for (let i = 0; i < n; i++) {
			const j = (i + 1) % n
			faces.push([lo + i, hi + i, hi + j])
			faces.push([lo + i, hi + j, lo + j])
		}
	}
	const outerCCW: Pt[] = [
		{ x: minX, y: minY },
		{ x: maxX, y: minY },
		{ x: maxX, y: maxY },
		{ x: minX, y: maxY },
	]
	const outer = signedArea(outerCCW) >= 0 ? outerCCW : [...outerCCW].reverse()
	const annulus = (
		boreRing: readonly Pt[],
		boreBaseIdx: number,
		outerBaseIdx: number,
		flip: boolean
	) => {
		const boreCCW = signedArea(boreRing) >= 0
		const hole = boreCCW ? [...boreRing].reverse() : [...boreRing]
		const flat: number[] = []
		for (const p of outer) flat.push(p.x, p.y)
		const holeStart = flat.length / 2
		for (const p of hole) flat.push(p.x, p.y)
		let tris: number[] | undefined
		try {
			tris = earcut(flat, [holeStart])
		} catch {
			tris = undefined
		}
		if (!tris || tris.length < 3)
			throw new Error(`print joint: ${label} annulus triangulation failed`)
		const holeMeshIdx = hole.map((p) => {
			const k = boreRing.findIndex((q) => q.x === p.x && q.y === p.y)
			return boreBaseIdx + (k < 0 ? 0 : k)
		})
		for (let t = 0; t + 2 < tris.length; t += 3) {
			const mapIdx = (e: number): number => (e < 4 ? outerBaseIdx + e : holeMeshIdx[e - 4]!)
			const a = mapIdx(tris[t]!)
			const b = mapIdx(tris[t + 1]!)
			const c = mapIdx(tris[t + 2]!)
			if (a === b || b === c || a === c) continue
			if (flip) faces.push([a, c, b])
			else faces.push([a, b, c])
		}
	}
	annulus(rings[0]!, sectionStart[0]!, 0, true)
	const lastIdx = rings.length - 1
	annulus(rings[lastIdx]!, sectionStart[lastIdx]!, 4, false)
	return validateSolid(Mesh.preservingTopology(faces, vectors), label)
}

function boundsFromRings(rings: readonly (readonly Pt[])[], wall: number) {
	const xs = rings.flatMap((r) => r.map((p) => p.x))
	const ys = rings.flatMap((r) => r.map((p) => p.y))
	return {
		minX: Math.min(...xs) - wall,
		maxX: Math.max(...xs) + wall,
		minY: Math.min(...ys) - wall,
		maxY: Math.max(...ys) + wall,
	}
}

function buildSocketLocal(
	boreRing: readonly Pt[],
	nominalRing: readonly Pt[],
	depth: number,
	leadIn: number,
	wall: number,
	label: string
): Mesh {
	const boreSections: PrismSection[] = []
	if (leadIn > 0) {
		// Insertion travels along +Z from the -Z approach side: the socket
		// entry and its lead-in sit at z=0, and the nominal bore runs to the
		// stop depth at z=depth.
		const entryRing = offsetRingLocal(boreRing, leadIn, `${label} socket lead-in`)
		boreSections.push({ z: 0, ring: entryRing })
		boreSections.push({ z: leadIn, ring: boreRing })
	} else {
		boreSections.push({ z: 0, ring: boreRing })
	}
	boreSections.push({ z: depth, ring: boreRing })
	// Outer socket walls stay on the nominal profile plus wall: calibrated
	// offsets, lead-in and root relief move only the mating surfaces.
	const bounds = boundsFromRings([nominalRing], wall)
	for (const section of boreSections) {
		for (const point of section.ring) {
			if (
				point.x < bounds.minX - 1e-9 ||
				point.x > bounds.maxX + 1e-9 ||
				point.y < bounds.minY - 1e-9 ||
				point.y > bounds.maxY + 1e-9
			)
				throw new Error(
					`print joint: ${label} socket wall (${wall}mm) is too small for the bore offset at z=${section.z}mm`
				)
		}
	}
	return socketMeshLocal(
		bounds.minX,
		bounds.maxX,
		bounds.minY,
		bounds.maxY,
		depth,
		boreSections,
		label
	)
}

function buildMaleLocal(
	maleRing: readonly Pt[],
	engagement: number,
	leadIn: number,
	rootRelief: number,
	label: string
): Mesh {
	const sections: PrismSection[] = []
	const zRootEnd = rootRelief > 0 ? rootRelief : 0
	if (rootRelief > 0) {
		sections.push({ z: 0, ring: offsetRingLocal(maleRing, -rootRelief, `${label} root relief`) })
		sections.push({ z: rootRelief, ring: maleRing })
	} else {
		sections.push({ z: 0, ring: maleRing })
	}
	const tipStart = engagement - leadIn
	if (tipStart > zRootEnd) sections.push({ z: tipStart, ring: maleRing })
	if (leadIn > 0) {
		sections.push({
			z: engagement,
			ring: offsetRingLocal(maleRing, -leadIn, `${label} lead-in`),
		})
	} else if (sections[sections.length - 1]!.z < engagement) {
		sections.push({ z: engagement, ring: maleRing })
	}
	return prismMeshSections(sections, false, label)
}

// ---------------------------------------------------------------------------
// Default cross-sections
// ---------------------------------------------------------------------------

function defaultProfilePoints(
	kind: Exclude<PrintJointKind, 'snap'>,
	width: number,
	height: number
): Pt[] {
	if (kind === 'pin') {
		const radius = width / 2
		const points: Pt[] = []
		const segments = 48
		for (let i = 0; i < segments; i++) {
			const angle = (2 * Math.PI * i) / segments
			points.push({ x: radius * Math.cos(angle), y: radius * Math.sin(angle) })
		}
		return points
	}
	if (kind === 'keyed') {
		const halfW = width / 2
		const halfH = height / 2
		const keyHalf = Math.max(0.2, height * 0.15)
		const keyOut = Math.max(0.5, width * 0.2)
		return [
			{ x: -halfW, y: -halfH },
			{ x: halfW, y: -halfH },
			{ x: halfW, y: -keyHalf },
			{ x: halfW + keyOut, y: -keyHalf },
			{ x: halfW + keyOut, y: keyHalf },
			{ x: halfW, y: keyHalf },
			{ x: halfW, y: halfH },
			{ x: -halfW, y: halfH },
		]
	}
	if (kind === 'dovetail') {
		const base = width
		const neck = Math.max(width * 0.35, width - height * 0.5)
		const halfH = height / 2
		return [
			{ x: -base / 2, y: -halfH },
			{ x: base / 2, y: -halfH },
			{ x: neck / 2, y: halfH },
			{ x: -neck / 2, y: halfH },
		]
	}
	// tongue-and-groove: a T-shaped tongue cross-section.
	const halfW = width / 2
	const halfH = height / 2
	const baseThickness = height * 0.4
	const tongueHalf = Math.max(0.2, width * 0.2)
	const shoulderY = -halfH + baseThickness
	return [
		{ x: -halfW, y: -halfH },
		{ x: halfW, y: -halfH },
		{ x: halfW, y: shoulderY },
		{ x: tongueHalf, y: shoulderY },
		{ x: tongueHalf, y: halfH },
		{ x: -tongueHalf, y: halfH },
		{ x: -tongueHalf, y: shoulderY },
		{ x: -halfW, y: shoulderY },
	]
}

// ---------------------------------------------------------------------------
// Snap arm profile and extrusion
// ---------------------------------------------------------------------------

function snapArmProfile(
	engagement: number,
	thickness: number,
	rootRadius: number,
	entryChamfer: number,
	hookDepth: number,
	rootRelief: number
): Pt[] {
	const t = thickness
	const R = rootRadius
	const catchLength = Math.max(hookDepth, 0.5)
	const zCatch = engagement - entryChamfer - catchLength
	if (!(R + catchLength + entryChamfer < engagement))
		throw new Error(
			`print joint: snap rootRadius (${R}mm) + hook/catch (${catchLength}mm) + entryChamfer (${entryChamfer}mm) must fit inside engagement (${engagement}mm)`
		)
	if (rootRelief > 0) {
		if (!(rootRelief < thickness))
			throw new Error(
				`print joint: snap rootRelief (${rootRelief}mm) must be smaller than armThickness (${thickness}mm)`
			)
		if (!(R + 2 * rootRelief < zCatch))
			throw new Error(
				`print joint: snap rootRelief (${rootRelief}mm) must fit between rootRadius (${R}mm) and the hook catch (${zCatch}mm)`
			)
	}
	const points: Pt[] = []
	const arcSegments = 8
	if (R > 0) {
		for (let i = 0; i <= arcSegments; i++) {
			const theta = (Math.PI / 2) * (i / arcSegments)
			points.push({ x: R * Math.sin(theta), y: t / 2 + R * Math.cos(theta) })
		}
	} else {
		points.push({ x: 0, y: t / 2 })
	}
	points.push({ x: zCatch, y: t / 2 })
	points.push({ x: zCatch, y: t / 2 + hookDepth })
	points.push({ x: engagement - entryChamfer, y: t / 2 + hookDepth })
	points.push({ x: engagement, y: t / 2 })
	points.push({ x: engagement, y: -t / 2 })
	if (rootRelief > 0) {
		// Root relief notch on the back arm face just beyond the root fillet.
		const zGrooveStart = R + rootRelief
		const zGrooveEnd = R + 2 * rootRelief
		points.push({ x: zGrooveEnd, y: -t / 2 })
		points.push({ x: zGrooveEnd, y: -t / 2 + rootRelief })
		points.push({ x: zGrooveStart, y: -t / 2 + rootRelief })
		points.push({ x: zGrooveStart, y: -t / 2 })
	}
	if (R > 0) {
		for (let i = 0; i <= arcSegments; i++) {
			const theta = (Math.PI / 2) * (1 - i / arcSegments)
			points.push({ x: R * Math.sin(theta), y: -t / 2 - R * Math.cos(theta) })
		}
	} else {
		points.push({ x: 0, y: -t / 2 })
	}
	return points
}

/** Extrude a simple 2D (u, v) profile along the local X axis (arm width). */
function extrudeSnapArm(profile: readonly Pt[], armWidth: number): Mesh {
	const ring = toCCW(profile)
	const n = ring.length
	const wMin = -armWidth / 2
	const wMax = armWidth / 2
	// Build in (u, v, w) coordinates with a standard XY prism, then map
	// (u, v, w) -> local (x=w, y=v, z=u); the swap reverses orientation, so
	// flip the whole face list when the signed volume comes out negative.
	const vectors: Vector3[] = []
	for (const p of ring) vectors.push(v3(p.x, p.y, wMin))
	for (const p of ring) vectors.push(v3(p.x, p.y, wMax))
	const faces: [number, number, number][] = []
	for (let i = 0; i < n; i++) {
		const j = (i + 1) % n
		faces.push([i, j, n + i])
		faces.push([j, n + j, n + i])
	}
	const flat: number[] = []
	for (const p of ring) flat.push(p.x, p.y)
	let tris: number[] | undefined
	try {
		tris = earcut(flat)
	} catch {
		tris = undefined
	}
	if (!tris || tris.length < 3 || tris.length % 3 !== 0)
		throw new Error(`print joint: snap arm profile triangulation failed for ${n} vertices`)
	for (let t = 0; t + 2 < tris.length; t += 3) {
		const a = tris[t]!
		const b = tris[t + 1]!
		const c = tris[t + 2]!
		if (a === b || b === c || a === c) continue
		// Top cap (+w), bottom cap (-w).
		faces.push([n + a, n + b, n + c])
		faces.push([a, c, b])
	}
	const mapped = vectors.map((p) => v3(p[2], p[1], p[0]))
	let mesh = Mesh.preservingTopology(faces, mapped)
	let stats = analyzeGeometry(mesh, { diagnostics: 'silent' })
	if (stats.signedVolume < 0) {
		const flipped = faces.map(([a, b, c]) => [a, c, b] as [number, number, number])
		mesh = Mesh.preservingTopology(flipped, mapped)
		stats = analyzeGeometry(mesh, { diagnostics: 'silent' })
	}
	return validateSolid(mesh, 'snap arm')
}

// ---------------------------------------------------------------------------
// Reporting helpers
// ---------------------------------------------------------------------------

function frameReport(frame: LocalFrameBase): PrintJointReport['partFrame'] {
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

function resolveFrame(
	value: FrameOptions | LocalFrameBase | undefined,
	fallback?: LocalFrameBase
): LocalFrameBase {
	if (value === undefined) return fallback ?? frameBase()
	return value instanceof LocalFrameBase ? value : frameBase(value)
}

function matingOptionsFrom(
	options: PrintJointOptions,
	engagement: number,
	stopAllowance: number
): MatingPairOptions {
	return {
		length: engagement,
		seatingDepth: engagement,
		axialClearance: stopAllowance,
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
		...(options.defaultClearance !== undefined
			? { defaultClearance: options.defaultClearance }
			: {}),
		...(options.femaleShare !== undefined ? { femaleShare: options.femaleShare } : {}),
		...(options.wall !== undefined ? { wall: options.wall } : {}),
		...(options.features !== undefined ? { features: options.features } : {}),
	}
}

function normalizeKind(kind: unknown): PrintJointKind {
	if (kind === undefined) return 'pin'
	if (typeof kind !== 'string' || !(PRINT_JOINT_KINDS as readonly string[]).includes(kind))
		throw new Error(
			`print joint: unknown kind ${JSON.stringify(kind)} (expected ${PRINT_JOINT_KINDS.join(', ')})`
		)
	return kind as PrintJointKind
}

/**
 * Build a matched assembly joint from one keyed cross-section and one common
 * insertion frame. See the exported types for dimensions, snap parameters,
 * fitting/calibration options and surrounding-part approach checks.
 */
export function printJoint(options: PrintJointOptions = {}): PrintJointResult {
	if (!options || typeof options !== 'object')
		throw new Error('print joint: options must be an object')
	const kind = normalizeKind(options.kind)
	const engagement = options.engagement ?? 10
	assertPositive('engagement', engagement)
	const stopAllowance = options.stopAllowance ?? 0.2
	assertNonNegative('stopAllowance', stopAllowance)
	const leadIn = options.leadIn ?? 0.5
	assertNonNegative('leadIn', leadIn)
	const rootRelief = options.rootRelief ?? 0.3
	assertNonNegative('rootRelief', rootRelief)
	const width = options.width ?? 8
	assertPositive('width', width)
	const height = options.height ?? 8
	assertPositive('height', height)
	const wall = options.wall ?? 4
	assertPositive('wall', wall)
	const approachDistance = options.approachDistance ?? 2
	assertNonNegative('approachDistance', approachDistance)
	const frame = resolveFrame(options.frame)
	const partFrame = resolveFrame(options.partFrame, frame)
	const diagnostics = normalizeDiagnosticMode(options.diagnostics)

	let maleLocal: Mesh
	let femaleLocal: Mesh
	let mating: MatingReport
	let entryChamfer = 0
	let rootRadius = 0
	let hookDepth = 0
	let armThickness = 0
	let armWidth = 0

	if (kind === 'snap') {
		if (options.profile !== undefined)
			throw new Error(
				'print joint: snap joints build their keyed arm profile from armThickness, entryChamfer, rootRadius and hookDepth; omit profile'
			)
		entryChamfer = options.entryChamfer ?? 1
		assertNonNegative('entryChamfer', entryChamfer)
		rootRadius = options.rootRadius ?? 1
		assertNonNegative('rootRadius', rootRadius)
		armThickness = options.armThickness ?? 2
		assertPositive('armThickness', armThickness)
		armWidth = options.armWidth ?? 6
		assertPositive('armWidth', armWidth)
		hookDepth = options.hookDepth ?? 1.2
		assertPositive('hookDepth', hookDepth)
		if (leadIn + rootRelief >= engagement)
			throw new Error(
				`print joint: leadIn (${leadIn}mm) + rootRelief (${rootRelief}mm) must be smaller than engagement (${engagement}mm)`
			)
		const slotHalfHeight = armThickness / 2 + Math.max(rootRadius, hookDepth)
		const slotHeight = 2 * slotHalfHeight
		const slotProfile = contourFromPoints([
			{ x: -armWidth / 2, y: -slotHeight / 2 },
			{ x: armWidth / 2, y: -slotHeight / 2 },
			{ x: armWidth / 2, y: slotHeight / 2 },
			{ x: -armWidth / 2, y: slotHeight / 2 },
		])
		const pair = matingPair(slotProfile, matingOptionsFrom(options, engagement, stopAllowance))
		mating = pair.report
		const boreRing = contourRing(pair.femaleProfile, 'snap socket bore')
		const nominalRing = contourRing(slotProfile, 'snap socket profile')
		const socketDepth = mating.socketDepthMm
		femaleLocal = buildSocketLocal(boreRing, nominalRing, socketDepth, leadIn, wall, 'snap')
		const baseArmProfile = toCCW(
			snapArmProfile(engagement, armThickness, rootRadius, entryChamfer, hookDepth, rootRelief)
		)
		const maleOffset = mating.maleOffsetMm
		let armProfile = baseArmProfile
		if (maleOffset !== 0) {
			// Apply the male share of the resolved allowance to the lateral
			// mating surfaces only, keeping axial z (engagement, stop, hook
			// catch and chamfer positions) unchanged.
			const shifted = offsetRingLocal(baseArmProfile, maleOffset, 'snap male')
			armProfile = baseArmProfile.map((point, index) => ({
				x: point.x,
				y: shifted[index]!.y,
			}))
		}
		const effectiveArmWidth = armWidth + 2 * maleOffset
		if (!(effectiveArmWidth > 0))
			throw new Error(
				`print joint: snap armWidth (${armWidth}mm) plus twice maleOffset (${maleOffset}mm) must stay positive`
			)
		maleLocal = extrudeSnapArm(armProfile, effectiveArmWidth)
	} else {
		if (leadIn + rootRelief >= engagement)
			throw new Error(
				`print joint: leadIn (${leadIn}mm) + rootRelief (${rootRelief}mm) must be smaller than engagement (${engagement}mm)`
			)
		const profile = options.profile ?? contourFromPoints(defaultProfilePoints(kind, width, height))
		const pair = matingPair(profile, matingOptionsFrom(options, engagement, stopAllowance))
		mating = pair.report
		const nominalRing = contourRing(profile, 'joint profile')
		const maleRing = contourRing(pair.maleProfile, 'male profile')
		const boreRing = contourRing(pair.femaleProfile, 'female bore')
		const socketDepth = mating.socketDepthMm
		maleLocal = buildMaleLocal(maleRing, engagement, leadIn, rootRelief, kind)
		femaleLocal = buildSocketLocal(boreRing, nominalRing, socketDepth, leadIn, wall, kind)
	}

	const male = frame.place(maleLocal) as Mesh
	const female = frame.place(femaleLocal) as Mesh
	const socket = female

	let assembly: AssemblyCheckReport | null = null
	const obstructions: PrintJointObstruction[] = []
	if (options.obstacles && options.obstacles.length > 0) {
		const direction = frame.direction(v3(0, 0, 1))
		const approachStart = engagement + stopAllowance + approachDistance
		// Insertion travels along +Z: the male starts fully below the socket
		// entry at -Z, so its chamfered tip (z=engagement) enters z=0 first and
		// stops stopAllowance short of the far stop at z=socketDepth.
		const from: Vec3Input = [
			-direction[0] * approachStart,
			-direction[1] * approachStart,
			-direction[2] * approachStart,
		]
		const pathOptions: Parameters<typeof checkAssemblyPath>[0] = {
			moving: { id: 'joint-male', mesh: male },
			obstacles: options.obstacles,
			path: { kind: 'insert', from, to: [0, 0, 0] },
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
				obstacleId: contact.obstacleId,
				poseT: contact.poseT,
				measuredGapMm: contact.measuredGapMm,
				toleranceExtreme: contact.toleranceExtreme,
				witness: contact.witness,
			})
		}
	}

	const accessibility: PrintJointReport['accessibility'] =
		obstructions.length > 0
			? 'inaccessible'
			: assembly && assembly.status === 'unresolved'
				? 'unresolved'
				: 'accessible'
	const socketDepth = mating.socketDepthMm
	const stopGap = socketDepth - engagement
	const measurements: PrintJointMeasurements = {
		engagementMm: engagement,
		stopGapMm: stopGap,
		socketDepthMm: socketDepth,
		leadInMm: leadIn,
		rootReliefMm: rootRelief,
		...(kind === 'snap' ? { entryChamferMm: entryChamfer, rootRadiusMm: rootRadius } : {}),
		male: boundsInFrame(maleLocal, frame, partFrame),
		socket: boundsInFrame(femaleLocal, frame, partFrame),
	}
	const first = obstructions[0]
	const accessText =
		accessibility === 'accessible'
			? 'accessible'
			: accessibility === 'unresolved'
				? 'approach path unresolved'
				: `inaccessible: ${first!.obstacleId} blocks insertion at t=${first!.poseT.toFixed(3)} (${first!.measuredGapMm.toFixed(3)} mm)`
	const snapText =
		kind === 'snap'
			? `, entry chamfer ${entryChamfer.toFixed(3)} mm, root radius ${rootRadius.toFixed(3)} mm`
			: ''
	const message = `print joint (${kind}): ${accessText}; engagement ${engagement.toFixed(3)} mm, stop gap ${stopGap.toFixed(3)} mm, socket depth ${socketDepth.toFixed(3)} mm, lead-in ${leadIn.toFixed(3)} mm, root relief ${rootRelief.toFixed(3)} mm${snapText}`

	if (accessibility === 'inaccessible' && first) {
		recordAutomaticDiagnostic(diagnostics, {
			severity: 'error',
			code: 'joint-inaccessible',
			source: 'print-joints',
			message,
			details: {
				kind,
				obstruction: {
					obstacleId: first.obstacleId,
					poseT: first.poseT,
					measuredGapMm: first.measuredGapMm,
					toleranceExtreme: first.toleranceExtreme,
				},
				obstructions: obstructions.map((entry) => ({ ...entry })),
				engagementMm: engagement,
				stopGapMm: stopGap,
			},
		})
	} else if (accessibility === 'unresolved' && assembly) {
		recordAutomaticDiagnostic(diagnostics, {
			severity: 'warning',
			code: 'joint-access-unresolved',
			source: 'print-joints',
			message,
			details: {
				kind,
				unresolvedIntervals: assembly.unresolvedIntervals.map((interval) => ({ ...interval })),
				poseSpacing: assembly.poseSpacing,
				uncertaintyMm: assembly.uncertaintyMm,
			},
		})
	}

	const report: PrintJointReport = {
		kind,
		accessibility,
		accessible: accessibility === 'accessible',
		partFrame: frameReport(partFrame),
		measurements,
		mating,
		assembly,
		obstructions,
		message,
	}
	return { male, female, socket, report }
}
