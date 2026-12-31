import { describe, expect, it } from 'vitest'
import { withDiagnostics } from '../core/diagnostics'
import { box } from '../core/geometries'
import { analyzeGeometry } from '../core/geometry-utils'
import { frameBase } from '../core/local-coordinate-frames'
import { resolveComputable } from '../core/ts/async'
import { v3 } from '../core/types/builders'
import type { AMesh } from '../core/types/mesh'
import { exportMultipart } from '../io/multipart-export'
import { readMultipart3mf } from '../io/multipart-reader'
import { parameterizedExports } from '../meta'

/**
 * Multi-part export on real backends (task 3.2). Exercises the public writer,
 * independent 3MF readback and the multipart demo in the viewer pipeline.
 */
describe('multi-part export on real backends', () => {
	it('public workflow exports two instances of one body and a second part', async () => {
		const body = (await resolveComputable(box({ radius: v3(2, 3, 4) }))) as AMesh
		const second = (await resolveComputable(box({ radius: v3(1, 1, 5) }))) as AMesh
		const result = exportMultipart({
			parts: [
				{ id: 'bracket', name: 'Bracket body', mesh: body },
				{ id: 'spacer', name: 'Spacer body', mesh: second },
			],
			placements: [
				{
					id: 'left',
					partId: 'bracket',
					assemblyTransform: frameBase({ origin: [-10, 0, 0] }),
					printTransform: frameBase({ origin: [-10, 0, 2] }),
				},
				{
					id: 'right',
					partId: 'bracket',
					assemblyTransform: frameBase({ origin: [10, 0, 0] }),
					printTransform: frameBase({ origin: [10, 0, 2] }),
				},
				{
					id: 'spacer',
					partId: 'spacer',
					assemblyTransform: frameBase({ origin: [0, 12, 0] }),
					printTransform: frameBase({ origin: [0, 12, 3] }),
				},
			],
			format: 'both',
		})
		expect(result.package).toBeDefined()
		expect(result.partFiles).toHaveLength(3)
		const readback = readMultipart3mf(result.package!)
		expect(readback.units).toBe('millimeter')
		expect(readback.objects).toHaveLength(2)
		expect(readback.buildItems).toHaveLength(3)
		expect(readback.manifest?.placements).toHaveLength(3)
		expect(readback.objects.map((object) => object.name)).toEqual(['Bracket body', 'Spacer body'])
	})

	it('multipart demo builds valid geometry and emits viewer readback info', async () => {
		const raw = (await import('../../press/demos/multipart.sculpt')) as Record<string, unknown>
		const fn = parameterizedExports(raw).default as (args?: Record<string, unknown>) => unknown
		for (const args of [{}, { 'Assembly spacing': 10, 'Print rotation': 90 }]) {
			const outcome = await withDiagnostics(async () => fn(args))
			const mesh = (await resolveComputable(outcome.value)) as AMesh
			const stats = analyzeGeometry(mesh, { diagnostics: 'silent' })
			expect(stats.isWatertight).toBe(true)
			expect(stats.isManifold).toBe(true)
			expect(stats.isConsistentOrientation).toBe(true)
			expect(stats.signedVolume).toBeGreaterThan(0)
			const infos = outcome.diagnostics.filter((entry) => entry.severity === 'info')
			expect(infos.some((entry) => entry.message.includes('multipart export:'))).toBe(true)
			expect(infos.some((entry) => entry.message.includes('readback:'))).toBe(true)
			expect(infos.some((entry) => entry.message.includes('transforms:'))).toBe(true)
			expect(infos.some((entry) => entry.message.includes('separate files:'))).toBe(true)
		}
	})
})
