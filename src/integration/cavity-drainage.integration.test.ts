import { describe, expect, it } from 'vitest'
import { subtract } from '../core/algorithms'
import { withDiagnostics } from '../core/diagnostics'
import { box } from '../core/geometries'
import { analyzeGeometry } from '../core/geometry-utils'
import { resolveComputable } from '../core/ts/async'
import { v3 } from '../core/types/builders'
import type { AMesh } from '../core/types/mesh'
import { drainCavities } from '../manufacturing'
import { parameterizedExports } from '../meta'

/**
 * Cavity drainage on the real backends (task 3.2). Exercises the public
 * `tsculpt/manufacturing` workflow, validates the drainage demo geometry, and
 * checks the viewer diagnostics emitted for a trapped chamber.
 */
describe('cavity drainage on real backends', () => {
	it('public manufacturing workflow drains two isolated chambers in a hollow body', async () => {
		const outer = box({ radius: v3(20, 12, 6) })
		const cavityA = box({ radius: v3(6, 6, 4), center: v3(-8, 0, 0) })
		const cavityB = box({ radius: v3(6, 6, 4), center: v3(8, 0, 0) })
		const first = (await resolveComputable(subtract(outer, cavityA))) as AMesh
		const shell = (await resolveComputable(subtract(first, cavityB))) as AMesh
		const before = JSON.stringify([shell.faces, shell.vectors])
		const statsBefore = analyzeGeometry(shell, { diagnostics: 'silent' })
		expect(statsBefore.isWatertight).toBe(true)
		expect(statsBefore.isManifold).toBe(true)
		expect(statsBefore.signedVolume).toBeGreaterThan(0)

		const result = await drainCavities(shell, {
			drainDiameterMm: 3,
			ventDiameterMm: 3,
			minWallMm: 0.8,
			diagnostics: 'silent',
		})
		expect(result.ok).toBe(true)
		expect(result.status).toBe('drained')
		expect(JSON.stringify([shell.faces, shell.vectors])).toBe(before)
		expect(result.report.cavities).toHaveLength(2)
		expect(result.report.openings).toHaveLength(4)
		for (const chamber of result.report.cavities) {
			expect(chamber.drain?.verified).toBe(true)
			expect(chamber.vent?.verified).toBe(true)
			expect(chamber.drain?.wallThicknessMm).toBeCloseTo(2, 2)
			expect(chamber.vent?.wallThicknessMm).toBeCloseTo(2, 2)
			expect(chamber.drain?.locationBuildFrame[2]).toBeCloseTo(-4, 2)
			expect(chamber.vent?.locationBuildFrame[2]).toBeCloseTo(4, 2)
		}
		const output = analyzeGeometry(result.mesh, { diagnostics: 'silent' })
		expect(output.isWatertight).toBe(true)
		expect(output.isManifold).toBe(true)
		expect(output.isConsistentOrientation).toBe(true)
		expect(output.signedVolume).toBeGreaterThan(0)
		expect(output.volume).toBeLessThan(statsBefore.volume)

		// Reversed build frame on the same assembly swaps low and high roles.
		const rotated = await drainCavities(shell, {
			buildFrame: { z: [0, 0, -1], xHint: [1, 0, 0] },
			drainDiameterMm: 3,
			ventDiameterMm: 3,
			diagnostics: 'silent',
		})
		expect(rotated.ok).toBe(true)
		for (let i = 0; i < result.report.cavities.length; i++) {
			const turned = rotated.report.cavities[i]!
			expect(turned.drain?.locationPartFrame[2]).toBeCloseTo(
				result.report.cavities[i]!.vent!.locationPartFrame[2],
				2
			)
			expect(turned.vent?.locationPartFrame[2]).toBeCloseTo(
				result.report.cavities[i]!.drain!.locationPartFrame[2],
				2
			)
		}

		// A strict wall limit retains the source and reports localized warnings.
		const outcome = await withDiagnostics(async () =>
			drainCavities(shell, { minWallMm: 5, diagnostics: 'auto' })
		)
		expect(outcome.value.ok).toBe(false)
		expect(outcome.value.status).toBe('trapped')
		expect(outcome.value.mesh).toBe(shell)
		expect(JSON.stringify([shell.faces, shell.vectors])).toBe(before)
		const warnings = outcome.diagnostics.filter(
			(entry) =>
				entry.severity === 'warning' &&
				entry.source === 'cavity-drainage' &&
				entry.code === 'cavity-trapped'
		)
		expect(warnings).toHaveLength(2)
		expect(warnings.map((entry) => entry.details?.chamberId).sort()).toEqual([
			'chamber-1',
			'chamber-2',
		])
	})

	it('drainage demo builds valid geometry and emits viewer diagnostics', async () => {
		const raw = (await import('../../press/demos/drainage.sculpt')) as Record<string, unknown>
		const fn = parameterizedExports(raw).default as (args?: Record<string, unknown>) => unknown
		const outcome = await withDiagnostics(async () => fn({}))
		const mesh = (await resolveComputable(outcome.value)) as AMesh
		const stats = analyzeGeometry(mesh, { diagnostics: 'silent' })
		expect(stats.isWatertight).toBe(true)
		expect(stats.isManifold).toBe(true)
		expect(stats.isConsistentOrientation).toBe(true)
		expect(stats.signedVolume).toBeGreaterThan(0)
		expect(
			outcome.diagnostics.some(
				(entry) =>
					entry.severity === 'warning' &&
					entry.source === 'cavity-drainage' &&
					entry.code === 'cavity-trapped'
			)
		).toBe(true)
		const infos = outcome.diagnostics.filter((entry) => entry.severity === 'info')
		expect(infos.some((entry) => entry.message.includes('chamber-1 drained:'))).toBe(true)
		expect(infos.some((entry) => entry.message.includes('chamber-2 drained:'))).toBe(true)
		expect(infos.some((entry) => entry.message.includes('remaining'))).toBe(true)
		expect(infos.some((entry) => entry.message.includes('strict wall probe:'))).toBe(true)
	})
})
