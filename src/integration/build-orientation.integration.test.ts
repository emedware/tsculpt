import { describe, expect, it } from 'vitest'
import { subtract } from '../core/algorithms'
import { withDiagnostics } from '../core/diagnostics'
import { box, cylinder } from '../core/geometries'
import { analyzeGeometry } from '../core/geometry-utils'
import { resolveComputable } from '../core/ts/async'
import { v3 } from '../core/types/builders'
import type { AMesh } from '../core/types/mesh'
import { analyzeBuildOrientation, generateBuildSupports } from '../manufacturing'
import { parameterizedExports } from '../meta'

/**
 * Build orientation and supports on the real backends (task 3.2). Exercises
 * the public `tsculpt/manufacturing` workflow, validates the demo geometry,
 * and checks the viewer diagnostics emitted for a protected fit-surface
 * support conflict.
 */
describe('build orientation and supports on real backends', () => {
	it('public manufacturing workflow compares a horizontal-bore plate in two orientations', async () => {
		const base = box({ radius: v3(10, 10, 5), center: v3(0, 0, 5) })
		const cutter = cylinder({ radius: 2, height: 30, segments: 24 })
			.rotateY(Math.PI / 2)
			.translate(v3(0, 0, 5))
		const plate = (await resolveComputable(subtract(base, cutter))) as AMesh
		const stats = analyzeGeometry(plate)
		expect(stats.isWatertight).toBe(true)
		expect(stats.signedVolume).toBeGreaterThan(0)
		const before = JSON.stringify([plate.faces, plate.vectors])
		const orientations = [
			{ id: 'flat', buildDirection: [0, 0, 1] as [number, number, number] },
			{ id: 'edge', buildDirection: [1, 0, 0] as [number, number, number] },
		]
		const report = analyzeBuildOrientation(plate, {
			orientations,
			maxCells: 900,
			diagnostics: 'silent',
		})
		const flat = report.orientations.find((orientation) => orientation.id === 'flat')!
		const edge = report.orientations.find((orientation) => orientation.id === 'edge')!
		expect(flat.bedContactAreaMm2).toBeCloseTo(400, 1)
		expect(edge.bedContactAreaMm2).toBeGreaterThan(0)
		expect(edge.bedContactAreaMm2).toBeLessThan(flat.bedContactAreaMm2)
		expect(flat.bridgeSpans.length + flat.unsupportedSpans.length).toBeGreaterThan(0)
		expect(flat.overhangAreaMm2).toBeGreaterThan(0)
		expect(edge.bridgeSpans).toHaveLength(0)
		expect(edge.unsupportedSpans).toHaveLength(0)
		expect(edge.overhangAreaMm2).toBeLessThan(1e-6)
		expect(JSON.stringify([plate.faces, plate.vectors])).toBe(before)

		const matingFaces = [
			{
				id: 'bore-ceiling',
				normal: [0, 0, -1] as [number, number, number],
				point: [0, 0, 7] as [number, number, number],
			},
		]
		const blocked = generateBuildSupports(plate, {
			orientations,
			orientation: 'flat',
			matingFaces,
			maxCells: 900,
			diagnostics: 'silent',
		})
		expect(blocked.ok).toBe(false)
		expect(blocked.status).toBe('conflict')
		expect(blocked.supports).toHaveLength(0)
		expect(blocked.conflicts[0]?.fitFaceId).toBe('bore-ceiling')

		const supports = generateBuildSupports(plate, {
			orientations,
			orientation: 'flat',
			maxCells: 900,
			diagnostics: 'silent',
		})
		expect(supports.ok).toBe(true)
		expect(supports.supports.length).toBeGreaterThan(0)
		for (const body of supports.supports) {
			const bodyStats = analyzeGeometry(body.mesh)
			expect(bodyStats.isWatertight).toBe(true)
			expect(bodyStats.isManifold).toBe(true)
			expect(bodyStats.signedVolume).toBeGreaterThan(0)
		}
		expect(JSON.stringify([plate.faces, plate.vectors])).toBe(before)
	})

	it('orientation demo builds valid geometry and emits viewer diagnostics', async () => {
		const raw = (await import('../../press/demos/orientation.sculpt')) as Record<string, unknown>
		const fn = parameterizedExports(raw).default as (args?: Record<string, unknown>) => unknown
		const outcome = await withDiagnostics(async () => fn({}))
		const mesh = (await resolveComputable(outcome.value)) as AMesh
		const stats = analyzeGeometry(mesh, { diagnostics: 'silent' })
		expect(stats.isWatertight).toBe(true)
		expect(stats.signedVolume).toBeGreaterThan(0)
		expect(
			outcome.diagnostics.some(
				(entry) =>
					entry.source === 'build-orientation' &&
					entry.code === 'build-orientation-support-conflict'
			)
		).toBe(true)
		const infos = outcome.diagnostics.filter((entry) => entry.severity === 'info')
		expect(infos.some((entry) => entry.message.includes('orientation flat:'))).toBe(true)
		expect(infos.some((entry) => entry.message.includes('orientation on-edge:'))).toBe(true)
		expect(infos.some((entry) => entry.message.includes('detachable body'))).toBe(true)
		expect(infos.some((entry) => entry.message.includes('self-supporting hole:'))).toBe(true)
	})
})
