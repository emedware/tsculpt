import { describe, expect, it } from 'vitest'
import { captiveMechanism } from './captive-mechanisms'
import { withDiagnostics } from './diagnostics'
import { box } from './geometries'
import { analyzeGeometry } from './geometry-utils'
import { frameBase } from './local-coordinate-frames'
import { createCalibrationRecord } from './manufacturing'
import { v3 } from './types/builders'

function block(half: [number, number, number], center: [number, number, number] = [0, 0, 0]) {
	return box({
		radius: v3(half[0], half[1], half[2]),
		center: v3(center[0], center[1], center[2]),
	})
}

function expectValidBody(mesh: ReturnType<typeof captiveMechanism>['moving']) {
	const stats = analyzeGeometry(mesh, { diagnostics: 'silent' })
	expect(stats.isWatertight).toBe(true)
	expect(stats.isManifold).toBe(true)
	expect(stats.isConsistentOrientation).toBe(true)
	expect(stats.signedVolume).toBeGreaterThan(0)
	expect(stats.volume).toBeGreaterThan(0)
}

describe('captive mechanisms', () => {
	it('opens a print-in-place hinge through 90 degrees with independent bodies and a captive pin', () => {
		const result = captiveMechanism({
			kind: 'hinge',
			clearance: 0.2,
			leafGap: 0.4,
			gapSamples: 9,
			diagnostics: 'silent',
		})
		const report = result.report
		expect(report.kind).toBe('hinge')
		expect(report.ok).toBe(true)
		expect(report.movingBodyId).toBe('leaf-b')
		expect(report.fixedBodyIds).toEqual(['pin', 'leaf-a'])
		expect(report.bodies.map((body) => body.id)).toEqual(['pin', 'leaf-a', 'leaf-b'])
		expect(new Set(report.bodies.map((body) => body.id)).size).toBe(3)
		for (const body of result.bodies) {
			expectValidBody(body.mesh)
		}
		expect(result.leaves?.map((leaf) => leaf.id)).toEqual(['leaf-a', 'leaf-b'])
		expect(report.measurements.pinCaptive).toBe(true)
		expect(report.measurements.leavesSeparate).toBe(true)
		expect(report.measurements.leafSeparationMm).toBeCloseTo(0.4, 9)
		expect(report.measurements.clearanceMm).toBeCloseTo(0.2, 9)
		expect(report.measurements.travel).toEqual({
			kind: 'rotation',
			from: 0,
			to: Math.PI / 2,
			unit: 'radians',
		})

		// The gap sweep covers the full 0..90° arc at uniform spacing with a
		// clear envelope throughout.
		expect(report.gapSweep).toHaveLength(9)
		expect(report.gapSweep[0]?.angleRadians).toBeCloseTo(0, 9)
		expect(report.gapSweep[report.gapSweep.length - 1]?.angleRadians).toBeCloseTo(Math.PI / 2, 9)
		for (let i = 1; i < report.gapSweep.length; i++) {
			expect(report.gapSweep[i]!.angleRadians!).toBeGreaterThan(
				report.gapSweep[i - 1]!.angleRadians!
			)
		}
		for (const sample of report.gapSweep) {
			expect(sample.status).toBe('clear')
			expect(sample.minimumGapMm).not.toBeNull()
			expect(sample.minimumGapMm!).toBeGreaterThan(0.05)
		}
		expect(report.travel.status).toBe('clear')
		expect(report.firstLayer.fused).toBe(false)
	})

	it('keeps a captive pin retained in its collar across the rotation interval', () => {
		const result = captiveMechanism({
			kind: 'captive',
			clearance: 0.15,
			diagnostics: 'silent',
		})
		expect(result.report.ok).toBe(true)
		expect(result.report.bodies.map((body) => body.id)).toEqual(['collar', 'pin'])
		expect(result.report.movingBodyId).toBe('pin')
		expect(result.report.measurements.pinCaptive).toBe(true)
		expect(result.report.gapSweep[0]?.minimumGapMm).toBeGreaterThan(0)
		expect(result.report.gapSweep[result.report.gapSweep.length - 1]?.angleRadians).toBeCloseTo(
			Math.PI / 2,
			9
		)
		for (const body of result.bodies) expectValidBody(body.mesh)
	})

	it('flags the affected build layers and potential fusion when compensation removes the slider first-layer gap', async () => {
		const base = captiveMechanism({
			kind: 'slider',
			clearance: 0.15,
			carriageLength: 10,
			travel: 8,
			floorThickness: 0.05,
			layerHeight: 0.2,
			firstLayerHeight: 0.5,
			diagnostics: 'silent',
		})
		expect(base.report.ok).toBe(true)
		expect(base.report.firstLayer.fused).toBe(false)
		expect(base.report.firstLayer.effectiveGapMm).toBeCloseTo(0.15, 3)
		expect(base.report.gapSweep[0]?.travelMm).toBeCloseTo(0, 9)
		expect(base.report.gapSweep[base.report.gapSweep.length - 1]?.travelMm).toBeCloseTo(8, 9)

		const outcome = await withDiagnostics(() =>
			captiveMechanism({
				kind: 'slider',
				clearance: 0.15,
				carriageLength: 10,
				travel: 8,
				floorThickness: 0.05,
				layerHeight: 0.2,
				firstLayerHeight: 0.5,
				compensation: { firstLayerExpansionMm: 0.1 },
				diagnostics: 'auto',
			})
		)
		const fused = outcome.value.report
		expect(fused.ok).toBe(false)
		expect(fused.firstLayer.fused).toBe(true)
		expect(fused.firstLayer.effectiveGapMm).toBeCloseTo(-0.05, 3)
		expect(fused.firstLayer.potentialFusionLayers.length).toBeGreaterThan(0)
		expect(fused.firstLayer.affectedLayers.length).toBe(
			fused.firstLayer.potentialFusionLayers.length
		)
		for (const layer of fused.firstLayer.affectedLayers) {
			expect(layer.fused).toBe(true)
			expect(layer.gapMm!).toBeLessThanOrEqual(0)
			expect(layer.movingPresent).toBe(true)
			expect(layer.fixedPresent).toBe(true)
		}
		const diagnostic = outcome.diagnostics.find((entry) => entry.code === 'first-layer-fusion')
		expect(diagnostic?.severity).toBe('error')
		expect(diagnostic?.source).toBe('captive-mechanisms')
		expect(diagnostic?.message).toContain('first-layer fusion')
		expect(diagnostic?.details?.potentialFusionLayers).toEqual(
			fused.firstLayer.potentialFusionLayers
		)
	})

	it('flags a trapped sacrificial support with its location and blocked removal path', async () => {
		const outcome = await withDiagnostics(() =>
			captiveMechanism({
				kind: 'slider',
				clearance: 0.2,
				diagnostics: 'auto',
				removalDirection: [0, 0, 1],
				removalDistance: 20,
				supports: [
					{
						id: 'trapped',
						// Wider than the 1.7mm slot half-width and under the 1.5mm lip.
						mesh: block([1, 2, 1], [7, 0, 3.5]),
					},
					{
						id: 'clear',
						mesh: block([0.5, 0.5, 0.5], [7, 0, 3]),
					},
				],
			})
		)
		const report = outcome.value.report
		expect(report.ok).toBe(false)
		expect(report.trappedSupports).toEqual(['trapped'])
		const trapped = report.supports.find((support) => support.id === 'trapped')!
		const clear = report.supports.find((support) => support.id === 'clear')!
		expect(trapped.trapped).toBe(true)
		expect(trapped.status).toBe('blocked')
		expect(trapped.removalPath.direction).toEqual([0, 0, 1])
		expect(trapped.removalPath.distanceMm).toBe(20)
		expect(trapped.removalPath.to).toEqual([0, 0, 20])
		expect(trapped.location.min[1]).toBeCloseTo(-2, 9)
		expect(trapped.location.max[1]).toBeCloseTo(2, 9)
		expect(trapped.obstructions[0]?.obstacleId).toBe('rail')
		expect(trapped.obstructions[0]?.poseT).toBeGreaterThan(0)
		expect(trapped.obstructions[0]?.witness.movingPartFrame).toHaveLength(3)
		expect(clear.trapped).toBe(false)
		expect(clear.status).toBe('clear')

		const diagnostic = outcome.diagnostics.find((entry) => entry.code === 'support-removal-blocked')
		expect(diagnostic?.severity).toBe('error')
		expect(diagnostic?.source).toBe('captive-mechanisms')
		expect(diagnostic?.message).toContain('trapped')
		expect(diagnostic?.message).toContain('rail')
		expect(diagnostic?.details?.supportId).toBe('trapped')
		expect(diagnostic?.details?.location).toEqual(trapped.location)
		expect(diagnostic?.details?.removalPath).toEqual(trapped.removalPath)
	})

	it('reports the same part-frame measurements in a rotated build frame', () => {
		const rotated = frameBase({ origin: [5, -2, 3], z: [0, 1, 0], xHint: [1, 0, 0] })
		const base = captiveMechanism({
			kind: 'hinge',
			clearance: 0.2,
			leafGap: 0.4,
			diagnostics: 'silent',
		})
		const moved = captiveMechanism({
			kind: 'hinge',
			clearance: 0.2,
			leafGap: 0.4,
			frame: rotated,
			diagnostics: 'silent',
		})
		expect(moved.report.allowance.appliedPerSideMm).toBeCloseTo(
			base.report.allowance.appliedPerSideMm,
			9
		)
		expect(moved.report.measurements.kind).toBe(base.report.measurements.kind)
		expect(moved.report.measurements.pinCaptive).toBe(base.report.measurements.pinCaptive)
		expect(moved.report.measurements.leafSeparationMm).toBeCloseTo(
			base.report.measurements.leafSeparationMm!,
			9
		)
		expect(moved.report.measurements.bounds['leaf-b'].max[0]).toBeCloseTo(
			base.report.measurements.bounds['leaf-b'].max[0],
			9
		)
		expect(moved.report.measurements.bounds.pin.max[2]).toBeCloseTo(
			base.report.measurements.bounds.pin.max[2],
			9
		)
		expect(moved.report.partFrame.origin).toEqual([5, -2, 3])
		expect(moved.report.gapSweep).toHaveLength(base.report.gapSweep.length)
		for (let i = 0; i < base.report.gapSweep.length; i++) {
			expect(moved.report.gapSweep[i]!.angleRadians).toBeCloseTo(
				base.report.gapSweep[i]!.angleRadians!,
				9
			)
			expect(moved.report.gapSweep[i]!.minimumGapMm).toBeCloseTo(
				base.report.gapSweep[i]!.minimumGapMm!,
				9
			)
		}
		for (const body of moved.bodies) {
			const baseBody = base.bodies.find((candidate) => candidate.id === body.id)!
			expect(analyzeGeometry(body.mesh, { diagnostics: 'silent' }).volume).toBeCloseTo(
				analyzeGeometry(baseBody.mesh, { diagnostics: 'silent' }).volume,
				6
			)
		}
	})

	it('scopes calibration per call', () => {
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
		const calibrated = captiveMechanism({
			kind: 'slider',
			fit: 'sliding',
			calibrationRecords: [record],
			printerId: 'bambu-a1',
			materialId: 'pla',
			process: 'fdm',
			orientation: 'vertical',
			featureClass: 'bore',
			diagnostics: 'silent',
		})
		expect(calibrated.report.allowance.source).toBe('calibration')
		expect(calibrated.report.allowance.appliedPerSideMm).toBeCloseTo(0.15, 9)
		expect(calibrated.report.measurements.clearanceMm).toBeCloseTo(0.15, 9)

		const nominal = captiveMechanism({ kind: 'slider', diagnostics: 'silent' })
		expect(nominal.report.allowance.source).toBe('default')
		expect(nominal.report.allowance.appliedPerSideMm).toBeCloseTo(0.2, 9)
		expect(nominal.report.allowance.calibrationKey).toBeUndefined()

		const missing = captiveMechanism({
			kind: 'slider',
			fit: 'sliding',
			printerId: 'bambu-a1',
			materialId: 'pla',
			process: 'fdm',
			orientation: 'vertical',
			featureClass: 'bore',
			diagnostics: 'silent',
		})
		expect(missing.report.allowance.source).toBe('default')
		expect(missing.report.allowance.appliedPerSideMm).toBeCloseTo(0.2, 9)
		expect(missing.report.allowance.diagnostic).toBeTruthy()
	})

	it('keeps unresolved travel and support corridors unresolved rather than reporting them clear', async () => {
		const travelOutcome = await withDiagnostics(() =>
			captiveMechanism({
				kind: 'hinge',
				clearance: 0.2,
				leafGap: 0.4,
				gapSamples: 9,
				samplingBudget: 10,
				diagnostics: 'auto',
			})
		)
		const travel = travelOutcome.value.report
		expect(travel.ok).toBe(false)
		expect(travel.travel.status).toBe('unresolved')
		expect(travel.travel.ok).toBe(false)
		expect(travel.travel.assembly.status).toBe('unresolved')
		const travelDiagnostic = travelOutcome.diagnostics.find(
			(entry) => entry.code === 'captive-path-unresolved'
		)
		expect(travelDiagnostic?.severity).toBe('warning')
		expect(travelDiagnostic?.source).toBe('captive-mechanisms')
		expect(travelDiagnostic?.message).toContain('unresolved')

		const supportOutcome = await withDiagnostics(() =>
			captiveMechanism({
				kind: 'slider',
				clearance: 0.2,
				samples: 1,
				gapSamples: 2,
				samplingBudget: 12,
				supports: [{ id: 'clear-support', mesh: block([0.5, 0.5, 0.5], [7, 0, 3]) }],
				diagnostics: 'auto',
			})
		)
		const supportReport = supportOutcome.value.report
		expect(supportReport.ok).toBe(false)
		const support = supportReport.supports[0]!
		expect(support.trapped).toBe(false)
		expect(support.status).toBe('unresolved')
		const supportDiagnostic = supportOutcome.diagnostics.find(
			(entry) => entry.code === 'support-removal-unresolved'
		)
		expect(supportDiagnostic?.severity).toBe('warning')
		expect(supportDiagnostic?.source).toBe('captive-mechanisms')
		expect(supportDiagnostic?.message).toContain('unresolved')
	})

	it('reports non-captive pins and touching leaves with diagnostics instead of throwing', async () => {
		for (const kind of ['hinge', 'captive'] as const) {
			const outcome = await withDiagnostics(() =>
				captiveMechanism({
					kind,
					clearance: 0.5,
					pinRadius: 2,
					headRadius: 2.2,
					samples: 2,
					minPoseSpacing: 0.1,
					nearContact: 0.05,
					diagnostics: 'auto',
				})
			)
			const report = outcome.value.report
			expect(report.ok).toBe(false)
			expect(report.measurements.pinCaptive).toBe(false)
			const diagnostic = outcome.diagnostics.find((entry) => entry.code === 'pin-not-captive')
			expect(diagnostic?.severity).toBe('error')
			expect(diagnostic?.source).toBe('captive-mechanisms')
			for (const body of outcome.value.bodies) expectValidBody(body.mesh)
		}

		const leavesOutcome = await withDiagnostics(() =>
			captiveMechanism({
				kind: 'hinge',
				clearance: 0.2,
				leafGap: 0,
				samples: 2,
				minPoseSpacing: 0.1,
				nearContact: 0.05,
				diagnostics: 'auto',
			})
		)
		expect(leavesOutcome.value.report.ok).toBe(false)
		expect(leavesOutcome.value.report.measurements.leavesSeparate).toBe(false)
		const diagnostic = leavesOutcome.diagnostics.find(
			(entry) => entry.code === 'leaves-not-separate'
		)
		expect(diagnostic?.severity).toBe('error')
		expect(diagnostic?.source).toBe('captive-mechanisms')
		for (const body of leavesOutcome.value.bodies) expectValidBody(body.mesh)
	})

	it('propagates unresolved sampling-resolution external obstacles and preserves fallback corridor geometry', async () => {
		const angle = (12.656 * Math.PI) / 180
		const radius = 14.048
		const tinyTravelObstacle = block(
			[0.001, 0.001, 0.001],
			[radius * Math.cos(angle), radius * Math.sin(angle), 2]
		)
		const travelOutcome = await withDiagnostics(() =>
			captiveMechanism({
				kind: 'hinge',
				clearance: 0.2,
				leafGap: 0.4,
				gapSamples: 9,
				samples: 8,
				obstacles: [{ id: 'pin-obstacle', mesh: tinyTravelObstacle }],
				diagnostics: 'auto',
			})
		)
		const travel = travelOutcome.value.report
		expect(travel.ok).toBe(false)
		expect(travel.travel.status).toBe('unresolved')
		expect(travel.travel.assembly.status).toBe('unresolved')
		const travelDiagnostic = travelOutcome.diagnostics.find(
			(entry) => entry.code === 'captive-path-unresolved'
		)
		expect(travelDiagnostic?.severity).toBe('warning')
		expect(travelDiagnostic?.details?.fullTravelExternalUnresolved).toBe(true)

		const tinySupportObstacle = block([0.001, 0.001, 0.001], [0, 0, 20.6])
		const supportOutcome = await withDiagnostics(() =>
			captiveMechanism({
				kind: 'slider',
				clearance: 0.2,
				samples: 8,
				gapSamples: 2,
				minPoseSpacing: 1,
				maxRefinementDepth: 0,
				obstacles: [{ id: 'tiny-support-obstacle', mesh: tinySupportObstacle }],
				supports: [
					{
						id: 'support',
						mesh: block([0.5, 0.5, 0.5], [0, 0, 20]),
						removal: { direction: [0, 0, 1], distance: 20 },
					},
				],
				diagnostics: 'auto',
			})
		)
		const support = supportOutcome.value.report.supports[0]!
		expect(supportOutcome.value.report.ok).toBe(false)
		expect(support.trapped).toBe(false)
		expect(support.status).toBe('unresolved')
		const supportDiagnostic = supportOutcome.diagnostics.find(
			(entry) => entry.code === 'support-removal-unresolved'
		)
		expect(supportDiagnostic?.severity).toBe('warning')

		const blockObstacle = block([0.25, 0.25, 0.25], [0, 0, 23.75])
		const blockOutcome = await withDiagnostics(() =>
			captiveMechanism({
				kind: 'slider',
				clearance: 0.2,
				samples: 8,
				gapSamples: 2,
				minPoseSpacing: 1,
				maxRefinementDepth: 0,
				partFrame: { origin: [10, 0, 0] },
				obstacles: [{ id: 'bracket', mesh: blockObstacle }],
				supports: [
					{
						id: 'support',
						mesh: block([0.25, 0.25, 0.25], [0, 0, 20]),
						removal: { direction: [0, 0, 1], distance: 20 },
					},
				],
				diagnostics: 'auto',
			})
		)
		const blocked = blockOutcome.value.report.supports[0]!
		expect(blocked.status).toBe('blocked')
		expect(blocked.trapped).toBe(true)
		expect(blocked.obstructions[0]?.poseT).toBeCloseTo(0.1875, 9)
		expect(blocked.assembly.partFrame.origin).toEqual([10, 0, 0])
		const obstruction = blocked.obstructions[0]!
		expect(obstruction.witness.fixedPartFrame[0]).toBeCloseTo(
			obstruction.witness.fixedBuildFrame[0] - 10,
			9
		)
	})

	it('warns rather than fails when diagnostics are set to warn, and rejects malformed options', async () => {
		const outcome = await withDiagnostics(() =>
			captiveMechanism({
				kind: 'slider',
				clearance: 0.15,
				floorThickness: 0.05,
				layerHeight: 0.2,
				firstLayerHeight: 0.5,
				firstLayerExpansion: 0.1,
				diagnostics: 'warn',
			})
		)
		const warning = outcome.diagnostics.find((entry) => entry.code === 'first-layer-fusion')
		expect(warning?.severity).toBe('warning')
		expect(outcome.value.report.firstLayer.fused).toBe(true)

		const silent = await withDiagnostics(() =>
			captiveMechanism({
				kind: 'slider',
				clearance: 0.15,
				floorThickness: 0.05,
				layerHeight: 0.2,
				firstLayerHeight: 0.5,
				firstLayerExpansion: 0.1,
				diagnostics: 'silent',
			})
		)
		expect(silent.diagnostics).toHaveLength(0)

		expect(() => captiveMechanism({ kind: 'bogus' as never })).toThrow(/unknown kind/)
		expect(() => captiveMechanism({ kind: 'hinge', pinLength: 0.5, leafGap: 0.4 })).toThrow(
			/pinLength/
		)
		expect(() => captiveMechanism({ kind: 'hinge', clearance: -3 })).toThrow(/bore/)
		expect(() =>
			captiveMechanism({ kind: 'slider', carriageLength: 12, travel: 10, railLength: 20 })
		).toThrow(/railLength/)
		expect(() =>
			captiveMechanism({
				kind: 'slider',
				supports: [
					{ id: 'dup', mesh: block([1, 1, 1]) },
					{ id: 'dup', mesh: block([1, 1, 1]) },
				],
			})
		).toThrow(/duplicate support id/)
		expect(() =>
			captiveMechanism({
				kind: 'slider',
				supports: [{ id: 'bad', mesh: block([1, 1, 1]), removal: { direction: [0, 0, 0] } }],
			})
		).toThrow(/non-zero vector/)
	})
})
