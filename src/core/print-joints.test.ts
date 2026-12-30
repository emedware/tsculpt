import { describe, expect, it } from 'vitest'
import { checkAssemblyPath } from './assembly-checks'
import { withDiagnostics } from './diagnostics'
import { box } from './geometries'
import { analyzeGeometry } from './geometry-utils'
import { frameBase } from './local-coordinate-frames'
import { createCalibrationRecord } from './manufacturing'
import { PRINT_JOINT_KINDS, printJoint } from './print-joints'
import { Contour, Polygon } from './types/contour'
import { v2, v3 } from './types/builders'

function block(half: [number, number, number], center: [number, number, number] = [0, 0, 0]) {
	return box({
		radius: v3(half[0], half[1], half[2]),
		center: v3(center[0], center[1], center[2]),
	})
}

function seatedFit(result: ReturnType<typeof printJoint>) {
	return checkAssemblyPath({
		moving: { id: 'joint-male', mesh: result.male },
		obstacles: [{ id: 'joint-socket', mesh: result.socket }],
		path: { kind: 'translate', from: [0, 0, 0], to: [0, 0, 0] },
		samples: 1,
		diagnostics: 'silent',
	})
}

describe('print joints', () => {
	it('generates matched watertight members for every joint kind from one insertion frame', () => {
		for (const kind of PRINT_JOINT_KINDS) {
			const result = printJoint({
				kind,
				engagement: 10,
				stopAllowance: 0.4,
				leadIn: 0.4,
				rootRelief: 0.2,
				clearance: 0.1,
				...(kind === 'snap'
					? { entryChamfer: 0.8, rootRadius: 0.9, armThickness: 2, armWidth: 5 }
					: {}),
				diagnostics: 'silent',
			})
			expect(result.report.kind).toBe(kind)
			expect(result.report.accessible).toBe(true)
			expect(result.report.accessibility).toBe('accessible')
			expect(result.report.obstructions).toEqual([])
			expect(result.report.assembly).toBeNull()
			expect(result.report.measurements.leadInMm).toBe(0.4)
			expect(result.report.measurements.rootReliefMm).toBe(0.2)
			expect(result.report.measurements.male.max[2]).toBeCloseTo(10, 6)
			expect(result.report.measurements.socket.max[2]).toBeCloseTo(10.4, 6)
			for (const mesh of [result.male, result.female, result.socket]) {
				const stats = analyzeGeometry(mesh, { diagnostics: 'silent' })
				expect(stats.isWatertight).toBe(true)
				expect(stats.isManifold).toBe(true)
				expect(stats.isConsistentOrientation).toBe(true)
				expect(stats.signedVolume).toBeGreaterThan(0)
			}
			expect(result.female).toBe(result.socket)
		}
	})

	it('updates both dovetail members together and retains the fixed stop gap when lengthened', () => {
		const short = printJoint({
			kind: 'dovetail',
			engagement: 10,
			stopAllowance: 0.5,
			clearance: 0.2,
			diagnostics: 'silent',
		})
		const long = printJoint({
			kind: 'dovetail',
			engagement: 16,
			stopAllowance: 0.5,
			clearance: 0.2,
			diagnostics: 'silent',
		})
		expect(short.report.measurements.stopGapMm).toBeCloseTo(0.5, 9)
		expect(long.report.measurements.stopGapMm).toBeCloseTo(0.5, 9)
		expect(short.report.measurements.male.max[2]).toBeCloseTo(10, 6)
		expect(long.report.measurements.male.max[2]).toBeCloseTo(16, 6)
		expect(short.report.measurements.socket.max[2]).toBeCloseTo(10.5, 6)
		expect(long.report.measurements.socket.max[2]).toBeCloseTo(16.5, 6)
		const maleGrowth =
			long.report.measurements.male.max[2] - short.report.measurements.male.max[2]
		const socketGrowth =
			long.report.measurements.socket.max[2] - short.report.measurements.socket.max[2]
		expect(maleGrowth).toBeCloseTo(6, 6)
		expect(socketGrowth).toBeCloseTo(maleGrowth, 6)
		expect(long.report.measurements.socket.max[2] - long.report.measurements.male.max[2]).toBeCloseTo(
			0.5,
			6
		)
		for (const mesh of [short.male, short.female, long.male, long.female]) {
			const stats = analyzeGeometry(mesh, { diagnostics: 'silent' })
			expect(stats.isWatertight).toBe(true)
			expect(stats.signedVolume).toBeGreaterThan(0)
		}
	})

	it('locates a blocking obstruction and flags the joint as inaccessible', () => {
		const blocker = block([1.5, 1.5, 0.4], [0, 0, -1])
		const blocked = printJoint({
			kind: 'keyed',
			engagement: 10,
			stopAllowance: 0.4,
			approachDistance: 2,
			obstacles: [{ id: 'bracket', mesh: blocker }],
			samples: 8,
			nearContact: 0.5,
			minPoseSpacing: 0.05,
			diagnostics: 'silent',
		})
		expect(blocked.report.accessible).toBe(false)
		expect(blocked.report.accessibility).toBe('inaccessible')
		expect(blocked.report.obstructions.length).toBeGreaterThan(0)
		const obstruction = blocked.report.obstructions[0]!
		expect(obstruction.obstacleId).toBe('bracket')
		expect(obstruction.poseT).toBeGreaterThan(0)
		expect(obstruction.poseT).toBeLessThan(1)
		expect(obstruction.measuredGapMm).toBeLessThan(0)
		expect(obstruction.witness.movingPartFrame).toHaveLength(3)
		expect(obstruction.witness.fixedPartFrame).toHaveLength(3)
		expect(blocked.report.assembly?.status).toBe('collision')
		expect(blocked.report.message).toContain('inaccessible')
		expect(blocked.report.message).toContain('bracket')

		const clear = printJoint({
			kind: 'keyed',
			engagement: 10,
			stopAllowance: 0.4,
			obstacles: [{ id: 'far', mesh: block([1, 1, 1], [40, 0, 0]) }],
			samples: 4,
			diagnostics: 'silent',
		})
		expect(clear.report.accessible).toBe(true)
		expect(clear.report.accessibility).toBe('accessible')
		expect(clear.report.obstructions).toEqual([])
		expect(clear.report.assembly?.status).toBe('clear')

		// Insertion travels along +Z from the -Z approach side, so an obstacle
		// beyond the +Z stop face is not on the approach path.
		const exitSide = printJoint({
			kind: 'keyed',
			engagement: 10,
			stopAllowance: 0.4,
			obstacles: [{ id: 'exit-side', mesh: block([1.5, 1.5, 0.4], [0, 0, 11.4]) }],
			samples: 8,
			nearContact: 0.5,
			minPoseSpacing: 0.05,
			diagnostics: 'silent',
		})
		expect(exitSide.report.accessible).toBe(true)
		expect(exitSide.report.accessibility).toBe('accessible')
	})

	it('applies calibrated offsets only to mating surfaces and scopes calibration per evaluation', () => {
		const record = createCalibrationRecord({
			printerId: 'bambu-a1',
			materialId: 'pla',
			process: 'fdm',
			orientation: 'vertical',
			featureClass: 'bore',
			fit: 'sliding',
			nominalGapMm: 0.3,
			correctionPerSideMm: 0.15,
		})
		const calibrated = printJoint({
			kind: 'keyed',
			fit: 'sliding',
			calibrationRecords: [record],
			printerId: 'bambu-a1',
			materialId: 'pla',
			process: 'fdm',
			orientation: 'vertical',
			featureClass: 'bore',
			engagement: 10,
			stopAllowance: 0.3,
			diagnostics: 'silent',
		})
		expect(calibrated.report.mating.allowanceSource).toBe('calibration')
		expect(calibrated.report.mating.requestedClearancePerSideMm).toBeCloseTo(0.15, 9)
		expect(calibrated.report.mating.femaleOffsetMm).toBeCloseTo(0.15, 9)
		expect(calibrated.report.mating.maleOffsetMm).toBeCloseTo(0, 9)
		expect(calibrated.report.mating.measuredClearancePerSideMm).toBeCloseTo(0.15, 6)

		const nominal = printJoint({
			kind: 'keyed',
			engagement: 10,
			stopAllowance: 0.3,
			diagnostics: 'silent',
		})
		expect(nominal.report.mating.allowanceSource).toBe('none')
		expect(nominal.report.mating.requestedClearancePerSideMm).toBe(0)
		for (const axis of ['min', 'max'] as const) {
			for (let i = 0; i < 3; i++) {
				expect(calibrated.report.measurements.socket[axis][i]).toBeCloseTo(
					nominal.report.measurements.socket[axis][i],
					9
				)
			}
		}
		const scoped = printJoint({
			kind: 'keyed',
			fit: 'sliding',
			printerId: 'bambu-a1',
			materialId: 'pla',
			process: 'fdm',
			orientation: 'vertical',
			featureClass: 'bore',
			engagement: 10,
			stopAllowance: 0.3,
			diagnostics: 'silent',
		})
		expect(scoped.report.mating.allowanceSource).toBe('none')
		expect(scoped.report.mating.requestedClearancePerSideMm).toBe(0)
		expect(scoped.report.mating.allowanceDiagnostic).toBeTruthy()
	})

	it('reports the same part-frame measurements and obstructions in a rotated build frame', () => {
		const rotated = frameBase({ origin: [5, -2, 3], z: [0, 1, 0], xHint: [1, 0, 0] })
		const base = printJoint({
			kind: 'dovetail',
			engagement: 12,
			stopAllowance: 0.5,
			clearance: 0.2,
			diagnostics: 'silent',
		})
		const moved = printJoint({
			kind: 'dovetail',
			engagement: 12,
			stopAllowance: 0.5,
			clearance: 0.2,
			frame: rotated,
			diagnostics: 'silent',
		})
		expect(moved.report.measurements).toEqual(base.report.measurements)
		expect(moved.report.partFrame.origin).toEqual([5, -2, 3])
		const baseStats = analyzeGeometry(base.male, { diagnostics: 'silent' })
		const movedStats = analyzeGeometry(moved.male, { diagnostics: 'silent' })
		expect(movedStats.volume).toBeCloseTo(baseStats.volume, 6)

		const blockerLocal = block([1.5, 1.5, 0.4], [0, 0, -1])
		const baseBlocked = printJoint({
			kind: 'dovetail',
			engagement: 12,
			stopAllowance: 0.5,
			approachDistance: 2,
			obstacles: [{ id: 'bracket', mesh: blockerLocal }],
			samples: 8,
			nearContact: 0.5,
			minPoseSpacing: 0.05,
			diagnostics: 'silent',
		})
		const movedBlocked = printJoint({
			kind: 'dovetail',
			engagement: 12,
			stopAllowance: 0.5,
			approachDistance: 2,
			frame: rotated,
			obstacles: [{ id: 'bracket', mesh: rotated.place(blockerLocal) }],
			samples: 8,
			nearContact: 0.5,
			minPoseSpacing: 0.05,
			diagnostics: 'silent',
		})
		expect(baseBlocked.report.accessibility).toBe('inaccessible')
		expect(movedBlocked.report.accessibility).toBe('inaccessible')
		const a = baseBlocked.report.obstructions[0]!
		const b = movedBlocked.report.obstructions[0]!
		expect(b.obstacleId).toBe(a.obstacleId)
		expect(b.poseT).toBeGreaterThan(0)
		expect(b.poseT).toBeLessThan(1)
		expect(b.measuredGapMm).toBeCloseTo(a.measuredGapMm, 5)
		for (const key of ['movingPartFrame', 'fixedPartFrame'] as const) {
			for (let i = 0; i < 3; i++) {
				expect(Number.isFinite(b.witness[key][i])).toBe(true)
				expect(Number.isFinite(a.witness[key][i])).toBe(true)
			}
		}
	})

	it('keeps the snap entry chamfer and root radius in the geometry and limits travel to the stop gap', () => {
		const snap = printJoint({
			kind: 'snap',
			engagement: 12,
			stopAllowance: 0.4,
			leadIn: 0.3,
			rootRelief: 0.2,
			entryChamfer: 1.25,
			rootRadius: 1.5,
			armThickness: 2,
			armWidth: 5,
			hookDepth: 1.2,
			clearance: 0.1,
			diagnostics: 'silent',
		})
		expect(snap.report.measurements.entryChamferMm).toBe(1.25)
		expect(snap.report.measurements.rootRadiusMm).toBe(1.5)
		expect(snap.report.measurements.stopGapMm).toBeCloseTo(0.4, 9)
		expect(snap.report.measurements.male.max[2]).toBeCloseTo(12, 6)
		expect(snap.report.measurements.socket.max[2]).toBeCloseTo(12.4, 6)
		const vectors = snap.male.vectors
		const hasVertex = (z: number, y: number) =>
			vectors.some((v) => Math.abs(v[2] - z) < 1e-6 && Math.abs(v[1] - y) < 1e-6)
		// Entry chamfer: tip face at z=engagement, hook corner at z=engagement-chamfer.
		expect(hasVertex(12, 1)).toBe(true)
		expect(hasVertex(12, -1)).toBe(true)
		expect(hasVertex(12 - 1.25, 1 + 1.2)).toBe(true)
		// Root radius: foot corners and quarter-circle samples on both sides.
		expect(hasVertex(0, 1 + 1.5)).toBe(true)
		expect(hasVertex(0, -(1 + 1.5))).toBe(true)
		expect(hasVertex(1.5, 1)).toBe(true)
		expect(hasVertex(1.5, -1)).toBe(true)
		const mid = 1.5 * Math.sin(Math.PI / 4)
		const midY = 1 + 1.5 * Math.cos(Math.PI / 4)
		expect(hasVertex(mid, midY)).toBe(true)
		expect(hasVertex(mid, -midY)).toBe(true)
		// Root relief notch sits on the back arm face just beyond the root fillet.
		expect(hasVertex(1.5 + 0.2, -1 + 0.2)).toBe(true)
		expect(hasVertex(1.5 + 0.4, -1 + 0.2)).toBe(true)
		for (const mesh of [snap.male, snap.female]) {
			const stats = analyzeGeometry(mesh, { diagnostics: 'silent' })
			expect(stats.isWatertight).toBe(true)
			expect(stats.isManifold).toBe(true)
			expect(stats.isConsistentOrientation).toBe(true)
			expect(stats.signedVolume).toBeGreaterThan(0)
		}
		const fit = seatedFit(snap)
		expect(fit.status).toBe('clear')
		expect(fit.minimumGapMm).toBeCloseTo(0.1, 2)

		// The demo's maximum root radius still fits inside the same socket slot.
		const wideRoot = printJoint({
			kind: 'snap',
			engagement: 12,
			stopAllowance: 0.4,
			leadIn: 0.3,
			rootRelief: 0.2,
			entryChamfer: 1.25,
			rootRadius: 2,
			armThickness: 2,
			armWidth: 5,
			hookDepth: 1.2,
			clearance: 0.1,
			diagnostics: 'silent',
		})
		const wideFit = seatedFit(wideRoot)
		expect(wideFit.status).toBe('clear')
		expect(wideFit.minimumGapMm).toBeCloseTo(0.1, 2)
	})

	it('accepts an explicit keyed cross-section and rejects malformed configurations', () => {
		const profile = Contour.from(new Polygon(v2(-3, -3), v2(3, -3), v2(3, 3), v2(-3, 3)))
		const custom = printJoint({
			kind: 'keyed',
			profile,
			engagement: 8,
			stopAllowance: 0.3,
			diagnostics: 'silent',
		})
		expect(custom.report.measurements.socket.max[2]).toBeCloseTo(8.3, 6)
		expect(analyzeGeometry(custom.male, { diagnostics: 'silent' }).isWatertight).toBe(true)

		expect(() => printJoint({ kind: 'nope' as never })).toThrow(/unknown kind/)
		expect(() => printJoint({ engagement: 0 })).toThrow(/engagement/)
		expect(() => printJoint({ stopAllowance: -0.1 })).toThrow(/stopAllowance/)
		expect(() => printJoint({ engagement: 2, leadIn: 1.5, rootRelief: 1 })).toThrow(
			/smaller than engagement/
		)
		expect(() =>
			printJoint({ kind: 'snap', engagement: 3, rootRadius: 1, entryChamfer: 1, hookDepth: 1 })
		).toThrow(/fit inside engagement/)
		expect(() => printJoint({ kind: 'snap', profile })).toThrow(/omit profile/)
	})

	it('places the socket lead-in at the -Z entry and the male tip chamfer at +Z engagement', () => {
		const profile = Contour.from(new Polygon(v2(-4, -4), v2(4, -4), v2(4, 4), v2(-4, 4)))
		const joint = printJoint({
			kind: 'keyed',
			profile,
			engagement: 10,
			stopAllowance: 0.4,
			leadIn: 0.8,
			rootRelief: 0.3,
			clearance: 0,
			diagnostics: 'silent',
		})
		const hasMaleVertex = (z: number, x: number) =>
			joint.male.vectors.some(
				(v) => Math.abs(v[2] - z) < 1e-6 && Math.abs(Math.abs(v[0]) - x) < 1e-6
			)
		// Male root relief is at z=0; the lead-in chamfer narrows the tip at z=engagement.
		expect(hasMaleVertex(0, 4 - 0.3)).toBe(true)
		expect(hasMaleVertex(10, 4 - 0.8)).toBe(true)
		const hasSocketVertex = (z: number, x: number) =>
			joint.socket.vectors.some(
				(v) => Math.abs(v[2] - z) < 1e-6 && Math.abs(Math.abs(v[0]) - x) < 1e-6
			)
		// Socket entry at z=0 carries the expanded lead-in; nominal bore runs to depth.
		expect(hasSocketVertex(0, 4 + 0.8)).toBe(true)
		expect(hasSocketVertex(0.8, 4)).toBe(true)
		expect(hasSocketVertex(10.4, 4)).toBe(true)
		expect(hasSocketVertex(10.4, 4 + 0.8)).toBe(false)
	})

	it('splits snap clearance with femaleShare and keeps the male socket fit', () => {
		for (const femaleShare of [1, 0.5, 0]) {
			const joint = printJoint({
				kind: 'snap',
				engagement: 12,
				stopAllowance: 0.4,
				rootRelief: 0.3,
				entryChamfer: 1.25,
				rootRadius: 1.5,
				armThickness: 2,
				armWidth: 5,
				hookDepth: 1.2,
				clearance: 0.2,
				femaleShare,
				diagnostics: 'silent',
			})
			expect(joint.report.mating.femaleOffsetMm).toBeCloseTo(0.2 * femaleShare, 9)
			expect(joint.report.mating.maleOffsetMm).toBeCloseTo(-0.2 * (1 - femaleShare), 9)
			expect(joint.report.mating.measuredClearancePerSideMm).toBeCloseTo(0.2, 6)
			const fit = seatedFit(joint)
			expect(fit.status).toBe('clear')
			expect(fit.minimumGapMm).toBeCloseTo(0.2, 2)
		}
	})

	it('realizes snap rootRelief in the male arm geometry', () => {
		const common = {
			kind: 'snap' as const,
			engagement: 12,
			stopAllowance: 0.4,
			entryChamfer: 1.25,
			rootRadius: 1.5,
			armThickness: 2,
			armWidth: 5,
			hookDepth: 1.2,
			clearance: 0.1,
			diagnostics: 'silent' as const,
		}
		const shallow = printJoint({ ...common, rootRelief: 0.2 })
		const deep = printJoint({ ...common, rootRelief: 0.6 })
		expect(shallow.report.measurements.rootReliefMm).toBe(0.2)
		expect(deep.report.measurements.rootReliefMm).toBe(0.6)
		const shallowVolume = analyzeGeometry(shallow.male, { diagnostics: 'silent' }).volume
		const deepVolume = analyzeGeometry(deep.male, { diagnostics: 'silent' }).volume
		expect(Math.abs(deepVolume - shallowVolume)).toBeGreaterThan(0.05)
		expect(
			deep.male.vectors.some(
				(v) =>
					Math.abs(v[2] - (1.5 + 0.6)) < 1e-6 && Math.abs(v[1] - (-1 + 0.6)) < 1e-6
			)
		).toBe(true)
		expect(
			shallow.male.vectors.some(
				(v) =>
					Math.abs(v[2] - (1.5 + 0.6)) < 1e-6 && Math.abs(v[1] - (-1 + 0.6)) < 1e-6
			)
		).toBe(false)
	})

	it('flags unresolved approach paths and records joint-access-unresolved warnings', async () => {
		// The obstacle sits inside the swept AABB but outside the dovetail
		// cross-section, so no sampled pose collides and the swept-overlap
		// refinement is cut short by the exact initial sampling budget.
		const cornerSliver = block([0.2, 0.2, 0.4], [3.5, 3.5, -1])
		const outcome = await withDiagnostics(() =>
			printJoint({
				kind: 'dovetail',
				engagement: 10,
				stopAllowance: 0.4,
				approachDistance: 2,
				obstacles: [{ id: 'corner-sliver', mesh: cornerSliver }],
				samples: 4,
				samplingBudget: 5,
				nearContact: 0.25,
				minPoseSpacing: 0.01,
			})
		)
		expect(outcome.value.report.accessibility).toBe('unresolved')
		expect(outcome.value.report.accessible).toBe(false)
		expect(outcome.value.report.obstructions).toEqual([])
		expect(outcome.value.report.assembly?.status).toBe('unresolved')
		expect(outcome.value.report.message).toContain('unresolved')
		expect(outcome.diagnostics).toHaveLength(1)
		expect(outcome.diagnostics[0]).toMatchObject({
			severity: 'warning',
			code: 'joint-access-unresolved',
			source: 'print-joints',
		})
	})

	it('records viewer diagnostics for an inaccessible joint with auto, warn and silent modes', async () => {
		const blocker = block([1.5, 1.5, 0.4], [0, 0, -1])
		const options = {
			kind: 'keyed' as const,
			engagement: 10,
			stopAllowance: 0.4,
			approachDistance: 2,
			obstacles: [{ id: 'bracket', mesh: blocker }],
			samples: 8,
			nearContact: 0.5,
			minPoseSpacing: 0.05,
		}
		const auto = await withDiagnostics(() => printJoint(options))
		expect(auto.diagnostics).toHaveLength(1)
		expect(auto.diagnostics[0]).toMatchObject({
			severity: 'error',
			code: 'joint-inaccessible',
			source: 'print-joints',
		})
		expect(auto.diagnostics[0]?.message).toContain('bracket')
		expect(auto.diagnostics[0]?.message).toContain('inaccessible')
		expect(auto.diagnostics[0]?.details?.obstruction).toMatchObject({ obstacleId: 'bracket' })

		const warned = await withDiagnostics(() => printJoint({ ...options, diagnostics: 'warn' }))
		expect(warned.diagnostics).toHaveLength(1)
		expect(warned.diagnostics[0]?.severity).toBe('warning')

		const silent = await withDiagnostics(() => printJoint({ ...options, diagnostics: 'silent' }))
		expect(silent.diagnostics).toEqual([])

		const accessible = await withDiagnostics(() =>
			printJoint({ ...options, obstacles: [{ id: 'far', mesh: block([1, 1, 1], [40, 0, 0]) }] })
		)
		expect(accessible.diagnostics).toEqual([])
	})
})
