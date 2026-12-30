import { describe, expect, it } from 'vitest'
import { withDiagnostics } from '../core/diagnostics'
import { box } from '../core/geometries'
import { analyzeGeometry } from '../core/geometry-utils'
import { checkAssemblyPath } from '../manufacturing'
import { parameterizedExports } from '../meta'
import { resolveComputable } from '../core/ts/async'
import { v3 } from '../core/types/builders'

/**
 * Assembly checks on the real backends (task 3.2). Exercises the public
 * `tsculpt/manufacturing` workflow on real meshes, validates the demo
 * geometry, and verifies the viewer diagnostics emitted by the travel demo.
 */

function block(
	half: [number, number, number],
	center: [number, number, number] = [0, 0, 0]
) {
	return box({
		radius: v3(half[0], half[1], half[2]),
		center: v3(center[0], center[1], center[2]),
	})
}

describe('assembly checks on real backends', () => {
	it('public manufacturing workflow reports a midway collision and valid witnesses', () => {
		const pin = block([2, 2, 2])
		const rib = block([1, 1, 1])
		for (const mesh of [pin, rib]) {
			const stats = analyzeGeometry(mesh)
			expect(stats.isWatertight).toBe(true)
			expect(stats.isManifold).toBe(true)
			expect(stats.isConsistentOrientation).toBe(true)
		}
		const report = checkAssemblyPath({
			moving: { id: 'pin', mesh: pin },
			obstacles: [{ id: 'rib', mesh: rib }],
			path: { kind: 'slide', from: v3(-6, 0, 0), to: v3(6, 0, 0) },
			samples: 4,
			nearContact: 0.5,
			minPoseSpacing: 0.05,
		})
		expect(report.status).toBe('collision')
		expect(report.minimumGap?.obstacleId).toBe('rib')
		expect(report.minimumGap?.poseT).toBeGreaterThan(0.25)
		expect(report.minimumGap?.poseT).toBeLessThan(0.75)
		expect(report.minimumGap?.measuredGapMm).toBeLessThan(-1)
		// Witness points lie on the moving pin and fixed rib bounds at the
		// reported pose (within the pin/rib faces).
		const pose = report.minimumGap!.pose
		const tx = pose.translation?.[0] ?? 0
		const moving = report.minimumGap!.witness.movingBuildFrame
		const fixed = report.minimumGap!.witness.fixedBuildFrame
		expect(Math.max(Math.abs(moving[0] - tx), Math.abs(moving[1]), Math.abs(moving[2]))).toBeCloseTo(
			2,
			5
		)
		expect(Math.max(Math.abs(fixed[0]), Math.abs(fixed[1]), Math.abs(fixed[2]))).toBe(1)
		expect(report.message).toContain('collision')
		expect(report.sampling.evaluations).toBeLessThanOrEqual(report.sampling.budget)
	})

	it('travel demo builds watertight geometry and emits viewer diagnostics', async () => {
		const raw = (await import('../../press/demos/travel.sculpt')) as Record<string, unknown>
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
		expect(outcome.diagnostics.length).toBeGreaterThan(0)
		const warning = outcome.diagnostics.find((entry) => entry.severity === 'warning')
		expect(warning?.code).toBe('assembly-collision')
		expect(warning?.source).toBe('assembly-checks')
		expect(warning?.message).toContain('collision')
		expect(warning?.message).toContain('rib')
		expect(warning?.message).toContain('t=0.')
		const info = outcome.diagnostics.find((entry) => entry.severity === 'info')
		expect(info?.message).toContain('tolerance extremes [min, nominal, max]')
		expect(info?.message).toContain('unresolved interval(s)')
	})
})
