import { describe, expect, it } from 'vitest'
import { withDiagnostics } from '../core/diagnostics'
import { analyzeGeometry } from '../core/geometry-utils'
import { resolveComputable } from '../core/ts/async'
import { printThread, threadPair } from '../manufacturing'
import { parameterizedExports } from '../meta'

/**
 * Printable threads on the real backends (task 3.2). Exercises the public
 * `tsculpt/manufacturing` workflow and the demo geometry/viewer diagnostics.
 */

describe('printable threads on real backends', () => {
	it('public manufacturing workflow generates matched two-start and left-handed pairs', () => {
		const right = printThread({
			pitch: 1.5,
			starts: 2,
			engagement: 6,
			leadIn: 0.5,
			flankClearance: 0.18,
			diagnostics: 'silent',
		})
		expect(right.report.measurements.leadMm).toBeCloseTo(3, 9)
		expect(right.report.measurements.measuredFlankGapMm).toBeCloseTo(0.18, 6)
		expect(right.report.measurements.handedness).toBe('right')
		for (const mesh of [right.male, right.female, right.socket]) {
			const stats = analyzeGeometry(mesh)
			expect(stats.isWatertight).toBe(true)
			expect(stats.isManifold).toBe(true)
			expect(stats.isConsistentOrientation).toBe(true)
			expect(stats.signedVolume).toBeGreaterThan(0)
			expect(stats.volume).toBeGreaterThan(0)
		}

		const left = threadPair({
			pitch: 1.5,
			starts: 2,
			engagement: 6,
			leadIn: 0.5,
			flankClearance: 0.18,
			handedness: 'left',
			frame: { origin: [8, -3, 2], z: [0, 1, 0], xHint: [0, 0, 1] },
			diagnostics: 'silent',
		})
		expect(left.report.measurements.handednessSign).toBe(-1)
		expect(left.report.measurements.measuredFlankGapMm).toBeCloseTo(0.18, 6)
		expect(left.report.partFrame.origin).toEqual([8, -3, 2])
		expect(left.report.measurements.bounds.male.min[2]).toBeCloseTo(0, 6)
		expect(left.report.measurements.bounds.male.max[2]).toBeCloseTo(6, 6)
		const leftStats = analyzeGeometry(left.male)
		expect(leftStats.isWatertight).toBe(true)
		expect(leftStats.signedVolume).toBeGreaterThan(0)
	})

	it('threads demo builds watertight geometry and emits viewer diagnostics', async () => {
		const raw = (await import('../../press/demos/threads.sculpt')) as Record<string, unknown>
		const fn = parameterizedExports(raw).default as (args?: Record<string, unknown>) => unknown
		const outcome = await withDiagnostics(async () => fn({}))
		const mesh = (await resolveComputable(outcome.value)) as {
			analyze(options?: { diagnostics?: 'silent' }): {
				isWatertight: boolean
				signedVolume: number
				volume: number
				nonManifoldEdges?: number
			}
		}
		expect(mesh).toBeTruthy()
		const stats = mesh.analyze()
		expect(stats.isWatertight).toBe(true)
		expect(stats.nonManifoldEdges).toBe(0)
		expect(stats.signedVolume).toBeGreaterThan(0)
		expect(stats.volume).toBeGreaterThan(0)

		const infos = outcome.diagnostics.filter((entry) => entry.severity === 'info')
		expect(infos.some((entry) => entry.message.includes('thread right-handed'))).toBe(true)
		expect(infos.some((entry) => entry.message.includes('thread left-handed'))).toBe(true)
		expect(infos.some((entry) => entry.message.includes('one turn advances'))).toBe(true)
		expect(infos.some((entry) => entry.message.includes('flank gap'))).toBe(true)
		expect(infos.some((entry) => entry.message.includes('lead-in'))).toBe(true)
	})
})
