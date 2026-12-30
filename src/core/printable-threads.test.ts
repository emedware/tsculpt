import { describe, expect, it } from 'vitest'
import { withDiagnostics } from './diagnostics'
import { analyzeGeometry } from './geometry-utils'
import { createCalibrationRecord } from './manufacturing'
import { printThread } from './printable-threads'

const TAU = 2 * Math.PI

function sliceVertices(mesh: { vectors: { x: number; y: number; z: number }[] }, z: number) {
	return mesh.vectors.filter((v) => Math.abs(v.z - z) < 1e-6)
}

function crestAngles(
	mesh: { vectors: { x: number; y: number; z: number }[] },
	z: number
): number[] {
	const slice = sliceVertices(mesh, z)
	expect(slice.length).toBeGreaterThan(0)
	const radii = slice.map((v) => Math.hypot(v.x, v.y))
	const max = Math.max(...radii)
	const isCrest = radii.map((r) => r >= max - 1e-7)
	const angles: number[] = []
	const n = slice.length
	let start = 0
	while (start < n && isCrest[start]) start++
	// If the first index is inside a crest that wraps, shift the search so a
	// non-crest vertex starts the scan.
	for (let k = 0; k < n; k++) {
		const i = (start + k) % n
		if (isCrest[i] && !isCrest[(i - 1 + n) % n]) {
			let j = i
			let sum = 0
			let count = 0
			while (isCrest[j % n] && count < n) {
				sum += Math.atan2(slice[j % n]!.y, slice[j % n]!.x)
				count++
				j++
			}
			const mean = sum / count
			angles.push(((mean % TAU) + TAU) % TAU)
		}
	}
	return angles
}

function nearestCrestShift(from: number[], to: number[], period: number): number {
	let best = Number.POSITIVE_INFINITY
	for (const a of from) {
		for (const b of to) {
			let diff = (b - a) % period
			if (diff > period / 2) diff -= period
			if (diff < -period / 2) diff += period
			if (Math.abs(diff) < Math.abs(best)) best = diff
		}
	}
	return best
}

interface MatchedMeshGap {
	theta: number
	rMale: number
	rFemale: number
	diff: number
}

/** Pair built male ring vertices with built female inner-bore vertices at matching z/angle. */
function matchedMeshGaps(
	male: { vectors: { x: number; y: number; z: number }[] },
	female: { vectors: { x: number; y: number; z: number }[] },
	z: number,
	outerRadius: number,
	segments: number
): MatchedMeshGap[] {
	const ring = (mesh: { vectors: { x: number; y: number; z: number }[] }) =>
		sliceVertices(mesh, z)
			.map((v) => ({
				theta: Math.atan2(v.y, v.x),
				radius: Math.hypot(v.x, v.y),
			}))
			.sort((a, b) => a.theta - b.theta)
	const maleRing = ring(male).filter((v) => v.radius > 1e-6)
	const femaleRing = ring(female).filter((v) => v.radius > 1e-6 && v.radius < outerRadius - 1e-6)
	expect(maleRing.length).toBe(segments)
	expect(femaleRing.length).toBe(segments)
	return maleRing.map((m, i) => {
		const f = femaleRing[i]!
		expect(Math.abs(m.theta - f.theta)).toBeLessThan(1e-6)
		return {
			theta: m.theta,
			rMale: m.radius,
			rFemale: f.radius,
			diff: f.radius - m.radius,
		}
	})
}

/** Verify the built mesh pair retains the requested normal flank gap past the lead-in. */
function expectRetainedMeshGap(
	result: ReturnType<typeof printThread>,
	z: number,
	clearance: number,
	segments: number
): MatchedMeshGap[] {
	const m = result.report.measurements
	const pairs = matchedMeshGaps(result.male, result.female, z, m.outerDiameterMm / 2, segments)
	const alpha = (m.flankAngleDegrees * Math.PI) / 180
	const cosBeta = Math.sin(alpha)
	const maleTopHalf = m.maleCrestWidthMm / 2
	const femaleTopHalf = m.crestWidthMm - m.maleCrestWidthMm / 2
	const flankRun = m.threadDepthMm * Math.tan(alpha)
	const crestLimit = Math.min(maleTopHalf, femaleTopHalf)
	const flankStart = Math.max(maleTopHalf, femaleTopHalf)
	const flankEnd = crestLimit + flankRun
	const rootStart = flankStart + flankRun
	let flats = 0
	let flanks = 0
	for (const pair of pairs) {
		const phase = (m.starts * pair.theta) / TAU - (m.handednessSign * z) / m.pitchMm
		let u = (phase - Math.floor(phase)) * m.pitchMm
		if (u < -m.pitchMm / 2) u += m.pitchMm
		if (u >= m.pitchMm / 2) u -= m.pitchMm
		const ax = Math.abs(u)
		if (ax <= crestLimit + 1e-6 || ax >= rootStart - 1e-6) {
			expect(pair.diff).toBeCloseTo(clearance, 5)
			flats++
		} else if (ax > flankStart + 1e-6 && ax < flankEnd - 1e-6) {
			expect(pair.diff).toBeCloseTo(clearance / cosBeta, 5)
			flanks++
		}
	}
	expect(flats).toBeGreaterThan(0)
	expect(flanks).toBeGreaterThan(0)
	return pairs
}

describe('printable threads (tasks 2.1 / 2.3)', () => {
	it('two-start thread with pitch 1.5 advances 3 mm per turn and keeps the flank gap', () => {
		const clearance = 0.18
		const result = printThread({
			pitch: 1.5,
			starts: 2,
			engagement: 6,
			leadIn: 0.5,
			flankClearance: clearance,
			segments: 64,
			pitchSegments: 12,
			diagnostics: 'silent',
		})
		const m = result.report.measurements
		expect(m.pitchMm).toBe(1.5)
		expect(m.starts).toBe(2)
		expect(m.leadMm).toBeCloseTo(3, 9)
		expect(m.turnAdvanceMm).toBeCloseTo(3, 9)
		expect(m.handedness).toBe('right')
		expect(m.handednessSign).toBe(1)
		expect(m.measuredFlankGapMm).toBeCloseTo(clearance, 6)
		expect(m.flankClearanceMm).toBeCloseTo(clearance, 9)
		expect(m.maleCrestWidthMm).toBeGreaterThan(0)
		expect(m.femaleCrestWidthMm).toBeGreaterThan(0)

		for (const mesh of [result.male, result.female]) {
			const stats = analyzeGeometry(mesh, { diagnostics: 'silent' })
			expect(stats.isWatertight).toBe(true)
			expect(stats.isManifold).toBe(true)
			expect(stats.isConsistentOrientation).toBe(true)
			expect(stats.signedVolume).toBeGreaterThan(0)
		}

		// Geometry check: track crests between two full-thread slices and
		// infer the axial advance of one complete turn.
		const z1 = 1.5
		const z2 = 1.75
		const a1 = crestAngles(result.male, z1)
		const a2 = crestAngles(result.male, z2)
		expect(a1.length).toBe(2)
		expect(a2.length).toBe(2)
		// Starts are evenly phased: crests are half a turn apart.
		const gap = Math.abs(a1[0]! - a1[1]!)
		const spacing = Math.min(gap, TAU - gap)
		expect(spacing).toBeCloseTo(Math.PI, 1)
		const shift = nearestCrestShift(a1, a2, Math.PI)
		expect(shift).toBeGreaterThan(0)
		const inferredLead = (TAU * (z2 - z1)) / shift
		expect(inferredLead).toBeCloseTo(3, 0)

		// The male outer radius is the nominal major radius minus half the gap.
		const maxRadius = Math.max(...sliceVertices(result.male, 1.5).map((v) => Math.hypot(v.x, v.y)))
		expect(maxRadius).toBeCloseTo(10 / 2 - clearance / 2, 6)

		// Measure the actual built male/female mesh vertices at matching
		// angles and split phases past the lead-in.
		const builtGaps = expectRetainedMeshGap(result, 1.5, clearance, 64)
		for (const gap of builtGaps) expect(gap.diff).toBeGreaterThan(0)
		expectRetainedMeshGap(result, 1.75, clearance, 64)
	})

	it('left-handed pair with a lead-in advances opposite and keeps clearance past the lead-in', () => {
		const clearance = 0.16
		const right = printThread({
			pitch: 1.5,
			starts: 1,
			engagement: 6,
			leadIn: 0.6,
			flankClearance: clearance,
			segments: 64,
			pitchSegments: 10,
			diagnostics: 'silent',
		})
		const left = printThread({
			pitch: 1.5,
			starts: 1,
			engagement: 6,
			leadIn: 0.6,
			flankClearance: clearance,
			handedness: 'left',
			segments: 64,
			pitchSegments: 10,
			diagnostics: 'silent',
		})
		expect(left.report.handedness).toBe('left')
		expect(left.report.handednessSign).toBe(-1)
		expect(left.report.measurements.measuredFlankGapMm).toBeCloseTo(clearance, 6)
		expect(left.report.measurements.measuredFlankGapMm).toBeCloseTo(
			right.report.measurements.measuredFlankGapMm,
			6
		)

		const period = TAU
		const z1 = 1.2
		const z2 = 1.5
		const rightShift = nearestCrestShift(
			crestAngles(right.male, z1),
			crestAngles(right.male, z2),
			period
		)
		const leftShift = nearestCrestShift(
			crestAngles(left.male, z1),
			crestAngles(left.male, z2),
			period
		)
		expect(rightShift).toBeGreaterThan(0)
		expect(leftShift).toBeLessThan(0)
		expect(leftShift).toBeCloseTo(-rightShift, 6)

		// Entry is trimmed to the core; past the lead-in the crest is full depth.
		const entryRadius = Math.max(...sliceVertices(left.male, 0).map((v) => Math.hypot(v.x, v.y)))
		const fullRadius = Math.max(...sliceVertices(left.male, 1.2).map((v) => Math.hypot(v.x, v.y)))
		expect(entryRadius).toBeLessThan(fullRadius - 0.5)
		expect(fullRadius).toBeCloseTo(5 - clearance / 2, 6)

		// The female bore lead-in is trimmed to the root radius; past the
		// lead-in the built mesh pair keeps the matched flank gap.
		const entryPairs = matchedMeshGaps(
			left.male,
			left.female,
			0,
			left.report.measurements.outerDiameterMm / 2,
			64
		)
		for (const pair of entryPairs) {
			expect(pair.rMale).toBeCloseTo(8.2 / 2 - clearance / 2, 6)
			expect(pair.rFemale).toBeCloseTo(5 + clearance / 2, 6)
		}
		const fullPairs = expectRetainedMeshGap(left, 1.2, clearance, 64)
		const minFemaleFull = Math.min(...fullPairs.map((pair) => pair.rFemale))
		expect(minFemaleFull).toBeLessThan(5 + clearance / 2 - 0.5)
	})
})

describe('printable threads (task 2.2 invalid inputs)', () => {
	it('reports conflicting profile dimensions and rejects the pair when clearance erases the crest', () => {
		expect(() =>
			printThread({
				pitch: 1.5,
				starts: 2,
				flankClearance: 0.4,
				diagnostics: 'silent',
			})
		).toThrow(
			/erases the crest.*pitch 1\.5mm.*majorDiameter 10mm.*minorDiameter 8\.2mm.*crestWidth 0\.1875mm.*flankAngleDegrees 30.*flankClearance 0\.4mm.*maleCrestWidth.*femaleCrestWidth/
		)
	})

	it('rejects profiles whose dimensions do not fit the pitch', () => {
		expect(() =>
			printThread({
				pitch: 0.6,
				profile: { majorDiameter: 10, minorDiameter: 9 },
				diagnostics: 'silent',
			})
		).toThrow(/conflicting profile dimensions/)
		expect(() =>
			printThread({
				pitch: 1.5,
				profile: {
					majorDiameter: 10,
					minorDiameter: 9,
					crestWidth: 0.2,
					rootWidth: 0.4,
					flankAngleDegrees: 30,
				},
				diagnostics: 'silent',
			})
		).toThrow(/conflicting profile dimensions/)
	})

	it('rejects negative clearance that collapses the female bore through the axis', () => {
		const pitch = 5 + 5 + 2 * 4.5 * Math.tan(Math.PI / 6)
		const profile = {
			majorDiameter: 10,
			minorDiameter: 1,
			crestWidth: 5,
			rootWidth: 5,
			flankAngleDegrees: 30,
		}
		expect(() =>
			printThread({
				pitch,
				profile,
				flankClearance: -1.5,
				diagnostics: 'silent',
			})
		).toThrow(
			/collapses the female bore through the axis.*conflicting profile dimensions.*pitch .*majorDiameter 10mm.*minorDiameter 1mm.*crestWidth 5mm.*rootWidth 5mm.*flankAngleDegrees 30.*flankClearance -1\.5mm.*female bore minRadius -0\.25mm/
		)
		expect(() =>
			printThread({
				pitch,
				profile,
				flankClearance: -1,
				diagnostics: 'silent',
			})
		).toThrow(/conflicting profile dimensions.*female bore minRadius 0mm/)
	})

	it('rejects non-finite, non-positive and malformed options', () => {
		expect(() => printThread({ pitch: 0 })).toThrow(/pitch must be positive/)
		expect(() => printThread({ starts: 1.5 })).toThrow(/starts must be a positive integer/)
		expect(() => printThread({ handedness: 'sideways' as never })).toThrow(/unknown handedness/)
		expect(() => printThread({ engagement: 1, leadIn: 1 })).toThrow(
			/must be smaller than engagement/
		)
		expect(() => printThread({ profile: { majorDiameter: 8, minorDiameter: 9 } })).toThrow(
			/must be smaller than/
		)
		expect(() =>
			printThread({
				flankClearance: 0.2,
				fit: 'bogus' as never,
				diagnostics: 'silent',
			})
		).toThrow(/unknown fit "bogus"/)
	})
})

describe('printable threads (task 1.4 frame and calibration scope)', () => {
	it('reports measurements in the part frame under a rotated build frame', () => {
		const common = {
			pitch: 1.5,
			starts: 2,
			engagement: 6,
			leadIn: 0.5,
			flankClearance: 0.15,
			segments: 48,
			pitchSegments: 8,
			diagnostics: 'silent' as const,
		}
		const identity = printThread(common)
		const rotated = printThread({
			...common,
			frame: { origin: [10, -4, 3], z: [0, 1, 0], xHint: [0, 0, 1] },
		})
		expect(rotated.report.partFrame.origin).toEqual([10, -4, 3])
		expect(rotated.report.partFrame.zAxis).toEqual([0, 1, 0])
		const { bounds: identityBounds, ...identityScalars } = identity.report.measurements
		const { bounds: rotatedBounds, ...rotatedScalars } = rotated.report.measurements
		expect(rotatedScalars).toEqual(identityScalars)
		for (const key of ['male', 'female'] as const) {
			for (const edge of ['min', 'max'] as const) {
				for (let k = 0; k < 3; k++) {
					expect(rotatedBounds[key][edge][k]).toBeCloseTo(identityBounds[key][edge][k]!, 6)
				}
			}
		}
		// The build geometry is actually placed in the rotated frame.
		const buildYs = rotated.male.vectors.map((v) => v.y)
		expect(Math.max(...buildYs) - Math.min(...buildYs)).toBeGreaterThan(5)
	})

	it('resolves calibrated flank clearance per call without reusing earlier records', async () => {
		const record = createCalibrationRecord({
			printerId: 'bambu-a1',
			materialId: 'pla',
			process: 'fdm',
			orientation: 'vertical',
			featureClass: 'thread',
			fit: 'sliding',
			nominalGapMm: 0.3,
			correctionPerSideMm: 0.15,
		})
		const calibrated = printThread({
			pitch: 1.5,
			fit: 'sliding',
			printerId: 'bambu-a1',
			materialId: 'pla',
			process: 'fdm',
			orientation: 'vertical',
			calibrationRecords: [record],
			diagnostics: 'silent',
		})
		expect(calibrated.report.allowance.source).toBe('calibration')
		expect(calibrated.report.allowance.requestedFlankGapMm).toBeCloseTo(0.3, 9)
		expect(calibrated.report.measurements.measuredFlankGapMm).toBeCloseTo(0.3, 6)

		const missing = await withDiagnostics(() =>
			printThread({
				pitch: 1.5,
				fit: 'sliding',
				printerId: 'bambu-a1',
				materialId: 'pla',
				process: 'fdm',
				orientation: 'vertical',
				calibrationRecords: [],
			})
		)
		expect(missing.value.report.allowance.source).toBe('none')
		expect(missing.value.report.allowance.requestedFlankGapMm).toBe(0)
		expect(missing.value.report.allowance.diagnostic).toContain('missing calibration')
		const warning = missing.diagnostics.find((entry) => entry.code === 'thread-calibration-missing')
		expect(warning?.severity).toBe('warning')
		expect(warning?.source).toBe('printable-threads')

		const silent = await withDiagnostics(() =>
			printThread({ pitch: 1.5, fit: 'sliding', calibrationRecords: [], diagnostics: 'silent' })
		)
		expect(silent.diagnostics).toEqual([])

		const explicit = printThread({
			pitch: 1.5,
			flankClearance: 0.2,
			fit: 'sliding',
			calibrationRecords: [record],
			diagnostics: 'silent',
		})
		expect(explicit.report.allowance.source).toBe('explicit')
		expect(explicit.report.measurements.measuredFlankGapMm).toBeCloseTo(0.2, 6)
	})

	it('rejects a negative calibrated allowance that would collapse the female bore', () => {
		const pitch = 5 + 5 + 2 * 4.5 * Math.tan(Math.PI / 6)
		const record = createCalibrationRecord({
			printerId: 'bambu-a1',
			materialId: 'pla',
			process: 'fdm',
			orientation: 'vertical',
			featureClass: 'thread',
			fit: 'press',
			nominalGapMm: 0,
			correctionPerSideMm: -0.75,
		})
		expect(() =>
			printThread({
				pitch,
				profile: {
					majorDiameter: 10,
					minorDiameter: 1,
					crestWidth: 5,
					rootWidth: 5,
					flankAngleDegrees: 30,
				},
				fit: 'press',
				printerId: 'bambu-a1',
				materialId: 'pla',
				process: 'fdm',
				orientation: 'vertical',
				calibrationRecords: [record],
				diagnostics: 'silent',
			})
		).toThrow(/collapses the female bore through the axis.*conflicting profile dimensions/)
	})
})
