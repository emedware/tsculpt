import { describe, expect, it } from 'vitest'
import { captiveMechanism } from '../core/captive-mechanisms'
import { withDiagnostics } from '../core/diagnostics'
import { box } from '../core/geometries'
import { analyzeGeometry } from '../core/geometry-utils'
import { resolveComputable } from '../core/ts/async'
import { v3 } from '../core/types/builders'
import { parameterizedExports } from '../meta'

/**
 * Captive mechanisms on the real backends (task 3.2). Exercises the public
 * `tsculpt/manufacturing` workflow, validates the demo geometry, and checks
 * the viewer diagnostics emitted for first-layer fusion and a trapped support.
 */

describe('captive mechanisms on real backends', () => {
	it('public manufacturing workflow sweeps a captive hinge through 90 degrees with separate bodies', () => {
		const result = captiveMechanism({
			kind: 'hinge',
			clearance: 0.2,
			leafGap: 0.4,
			gapSamples: 9,
			diagnostics: 'silent',
		})
		expect(result.report.ok).toBe(true)
		expect(result.report.movingBodyId).toBe('leaf-b')
		expect(result.report.fixedBodyIds).toEqual(['pin', 'leaf-a'])
		expect(result.report.measurements.pinCaptive).toBe(true)
		expect(result.report.measurements.leavesSeparate).toBe(true)
		expect(result.report.gapSweep).toHaveLength(9)
		expect(result.report.gapSweep[0]?.angleRadians).toBeCloseTo(0, 9)
		expect(result.report.gapSweep[8]?.angleRadians).toBeCloseTo(Math.PI / 2, 9)
		for (const sample of result.report.gapSweep) {
			expect(sample.status).toBe('clear')
			expect(sample.minimumGapMm!).toBeGreaterThan(0)
		}
		for (const body of result.bodies) {
			const stats = analyzeGeometry(body.mesh)
			expect(stats.isWatertight).toBe(true)
			expect(stats.isManifold).toBe(true)
			expect(stats.isConsistentOrientation).toBe(true)
			expect(stats.signedVolume).toBeGreaterThan(0)
		}
	})

	it('public manufacturing workflow flags slider first-layer fusion and blocked support removal', async () => {
		const support = box({ radius: v3(1, 2, 1), center: v3(7, 0, 3.5) })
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
				supports: [
					{ id: 'support', mesh: support, removal: { direction: [0, 0, 1], distance: 20 } },
				],
				diagnostics: 'warn',
			})
		)
		const report = outcome.value.report
		expect(report.ok).toBe(false)
		expect(report.firstLayer.fused).toBe(true)
		expect(report.firstLayer.affectedLayers.length).toBeGreaterThan(0)
		expect(report.trappedSupports).toEqual(['support'])
		expect(report.supports[0]?.removalPath.to).toEqual([0, 0, 20])
		expect(report.supports[0]?.obstructions[0]?.obstacleId).toBe('rail')
		const codes = outcome.diagnostics.map((entry) => entry.code)
		expect(codes).toContain('first-layer-fusion')
		expect(codes).toContain('support-removal-blocked')
		for (const entry of outcome.diagnostics) {
			expect(entry.severity).toBe('warning')
			expect(entry.source).toBe('captive-mechanisms')
		}
	})

	it('print-in-place demo builds watertight geometry and emits viewer diagnostics', async () => {
		const raw = (await import('../../press/demos/print-in-place.sculpt')) as Record<string, unknown>
		const fn = parameterizedExports(raw).default as (args?: Record<string, unknown>) => unknown
		const outcome = await withDiagnostics(async () => fn({}))
		const mesh = (await resolveComputable(outcome.value)) as {
			analyze(options?: { diagnostics?: 'silent' }): {
				isWatertight: boolean
				signedVolume: number
				volume: number
			}
		}
		expect(mesh).toBeTruthy()
		const stats = mesh.analyze()
		expect(stats.isWatertight).toBe(true)
		expect(stats.signedVolume).toBeGreaterThan(0)
		expect(stats.volume).toBeGreaterThan(0)

		const warnings = outcome.diagnostics.filter((entry) => entry.severity === 'warning')
		expect(warnings.map((entry) => entry.code)).toContain('first-layer-fusion')
		expect(warnings.map((entry) => entry.code)).toContain('support-removal-blocked')
		for (const warning of warnings) expect(warning.source).toBe('captive-mechanisms')
		const fusion = warnings.find((entry) => entry.code === 'first-layer-fusion')!
		expect(fusion.message).toContain('first-layer fusion')
		expect(fusion.message).toContain('layer')
		const trapped = warnings.find((entry) => entry.code === 'support-removal-blocked')!
		expect(trapped.message).toContain('sacrificial-support')
		expect(trapped.message).toContain('rail')
		const infos = outcome.diagnostics.filter((entry) => entry.severity === 'info')
		expect(infos.some((entry) => entry.message.includes('hinge:'))).toBe(true)
		expect(infos.some((entry) => entry.message.includes('pin captive=true'))).toBe(true)
		expect(infos.some((entry) => entry.message.includes('leaves separate=true'))).toBe(true)
		expect(infos.some((entry) => entry.message.includes('captive pin:'))).toBe(true)
		expect(infos.some((entry) => entry.message.includes('slider:'))).toBe(true)
		expect(infos.some((entry) => entry.message.includes('sacrificial-support: blocked'))).toBe(true)
	})
})
