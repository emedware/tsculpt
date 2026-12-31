import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { withDiagnostics } from '../core/diagnostics'
import { box } from '../core/geometries'
import { analyzeGeometry } from '../core/geometry-utils'
import { resolveComputable } from '../core/ts/async'
import { v3 } from '../core/types/builders'
import type { AMesh } from '../core/types/mesh'
import { splitToBuildVolume } from '../manufacturing'
import { parameterizedExports } from '../meta'

/**
 * Build-volume splitting on the real backends (task 3.2). Exercises the
 * public `tsculpt/manufacturing` workflow, validates the demo geometry and
 * checks the viewer diagnostics emitted for the protected-region conflict.
 */
describe('build volume splitting on real backends', () => {
	it('splits a 300 mm beam for a 200 mm bed and reconstructs the assembly', () => {
		const beam = box({ radius: v3(150, 10, 10) })
		const result = splitToBuildVolume(beam, {
			buildVolumeMm: [200, 200, 200],
			clearance: 0.2,
			diagnostics: 'silent',
		})
		expect(result.ok).toBe(true)
		expect(result.status).toBe('split')
		expect(result.pieces.length).toBeGreaterThanOrEqual(2)
		expect(result.keys.length).toBe(result.report.cutPlanes.length)
		for (const piece of result.pieces) {
			const stats = analyzeGeometry(piece.mesh)
			expect(stats.isWatertight).toBe(true)
			expect(stats.isManifold).toBe(true)
			expect(stats.isConsistentOrientation).toBe(true)
			expect(stats.signedVolume).toBeGreaterThan(0)
			expect(piece.fitsBuildVolume).toBe(true)
			for (let axis = 0; axis < 3; axis++) {
				expect(piece.printBounds.min[axis]).toBeGreaterThanOrEqual(2 - 1e-6)
				expect(piece.printBounds.max[axis]).toBeLessThanOrEqual(198 + 1e-6)
			}
			const source = piece.mesh.vectors[0]!
			const print = piece.printTransform
			const printed = print.origin.map(
				(o, i) =>
					o +
					print.xAxis[i]! * source[0] +
					print.yAxis[i]! * source[1] +
					print.zAxis[i]! * source[2]
			)
			const inverse = piece.inverseAssemblyTransform
			const recovered = inverse.origin.map(
				(o, i) =>
					o +
					inverse.xAxis[i]! * printed[0]! +
					inverse.yAxis[i]! * printed[1]! +
					inverse.zAxis[i]! * printed[2]!
			)
			expect(recovered[0]).toBeCloseTo(source[0], 6)
			expect(recovered[1]).toBeCloseTo(source[1], 6)
			expect(recovered[2]).toBeCloseTo(source[2], 6)
		}
		const points = result.pieces.flatMap((piece) => piece.mesh.vectors)
		expect(Math.min(...points.map((p) => p[0]))).toBeCloseTo(-150, 6)
		expect(Math.max(...points.map((p) => p[0]))).toBeCloseTo(150, 6)
		const assembledVolume = result.pieces.reduce(
			(sum, piece) => sum + analyzeGeometry(piece.mesh).volume,
			0
		)
		const sourceVolume = analyzeGeometry(beam).volume
		expect(Math.abs(assembledVolume - sourceVolume)).toBeLessThan(100)
	})

	it('registers the build-volume-splitting page in the VitePress sidebar', () => {
		const config = readFileSync(
			new URL('../../press/.vitepress/config.mts', import.meta.url),
			'utf8'
		)
		expect(config).toContain("'build-volume-splitting'")
	})

	it('split demo builds valid geometry and emits viewer diagnostics', async () => {
		const raw = (await import('../../press/demos/split.sculpt')) as Record<string, unknown>
		const fn = parameterizedExports(raw).default as (args?: Record<string, unknown>) => unknown
		const outcome = await withDiagnostics(async () => fn({}))
		const mesh = (await resolveComputable(outcome.value)) as AMesh
		const stats = analyzeGeometry(mesh, { diagnostics: 'silent' })
		expect(stats.isWatertight).toBe(true)
		expect(stats.isManifold).toBe(true)
		expect(stats.isConsistentOrientation).toBe(true)
		expect(stats.signedVolume).toBeGreaterThan(0)
		const conflict = outcome.diagnostics.find(
			(entry) => entry.source === 'build-volume-splitting' && entry.code === 'build-split-conflict'
		)
		expect(conflict).toBeDefined()
		expect(conflict?.severity).toBe('warning')
		expect(conflict?.message).toContain('beam-mating-region')
		const infos = outcome.diagnostics.filter((entry) => entry.severity === 'info')
		expect(infos.some((entry) => entry.message.includes('build volume split:'))).toBe(true)
		expect(infos.some((entry) => entry.message.includes('reassembled:'))).toBe(true)
		expect(infos.some((entry) => entry.message.includes('blocked split probe:'))).toBe(true)
	})
})
