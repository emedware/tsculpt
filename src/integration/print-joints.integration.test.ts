import { describe, expect, it } from 'vitest'
import { withDiagnostics } from '../core/diagnostics'
import { box } from '../core/geometries'
import { analyzeGeometry } from '../core/geometry-utils'
import { resolveComputable } from '../core/ts/async'
import { v3 } from '../core/types/builders'
import { printJoint } from '../manufacturing'
import { parameterizedExports } from '../meta'

/**
 * Print joints on the real backends (task 3.2). Exercises the public
 * `tsculpt/manufacturing` workflow, validates the demo geometry, and checks
 * the viewer diagnostics emitted by the joints demo for its blocked
 * dovetail approach path.
 */

describe('print joints on real backends', () => {
	it('public manufacturing workflow lengthens both dovetail members and keeps the stop gap', () => {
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
		for (const mesh of [short.male, short.female, long.male, long.female]) {
			const stats = analyzeGeometry(mesh)
			expect(stats.isWatertight).toBe(true)
			expect(stats.isManifold).toBe(true)
			expect(stats.isConsistentOrientation).toBe(true)
			expect(stats.signedVolume).toBeGreaterThan(0)
			expect(stats.volume).toBeGreaterThan(0)
		}
	})

	it('locates a blocking surrounding part and exposes part-frame measurements under rotation', () => {
		const blocker = box({ radius: v3(1.5, 1.5, 0.4), center: v3(0, 0, -1) })
		const report = printJoint({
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
		expect(report.report.accessible).toBe(false)
		expect(report.report.accessibility).toBe('inaccessible')
		expect(report.report.obstructions[0]?.obstacleId).toBe('bracket')
		expect(report.report.assembly?.status).toBe('collision')
		expect(report.report.message).toContain('bracket')
		const rotated = printJoint({
			kind: 'keyed',
			engagement: 10,
			stopAllowance: 0.4,
			frame: { origin: [4, 2, -1], z: [1, 0, 0], xHint: [0, 1, 0] },
			diagnostics: 'silent',
		})
		expect(rotated.report.measurements).toEqual(
			printJoint({ kind: 'keyed', engagement: 10, stopAllowance: 0.4, diagnostics: 'silent' }).report
				.measurements
		)
	})

	it('joints demo builds watertight geometry and emits viewer diagnostics', async () => {
		const raw = (await import('../../press/demos/joints.sculpt')) as Record<string, unknown>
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

		const warning = outcome.diagnostics.find((entry) => entry.severity === 'warning')
		expect(warning?.code).toBe('joint-inaccessible')
		expect(warning?.source).toBe('print-joints')
		expect(warning?.message).toContain('inaccessible')
		expect(warning?.message).toContain('surrounding-bracket')
		expect(warning?.message).toContain('mm')
		const infos = outcome.diagnostics.filter((entry) => entry.severity === 'info')
		expect(infos.some((entry) => entry.message.includes('pin joint'))).toBe(true)
		expect(infos.some((entry) => entry.message.includes('snap joint'))).toBe(true)
		expect(infos.some((entry) => entry.message.includes('entry chamfer'))).toBe(true)
		expect(infos.some((entry) => entry.message.includes('root radius'))).toBe(true)
		expect(infos.some((entry) => entry.message.includes('stop gap'))).toBe(true)
		expect(infos.some((entry) => entry.message.includes('dovetail approach: inaccessible'))).toBe(
			true
		)
	})
})
