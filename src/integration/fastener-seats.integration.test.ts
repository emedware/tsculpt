import { describe, expect, it } from 'vitest'
import { withDiagnostics } from '../core/diagnostics'
import { box } from '../core/geometries'
import { analyzeGeometry } from '../core/geometry-utils'
import { resolveComputable } from '../core/ts/async'
import { v3 } from '../core/types/builders'
import { fastenerSeat } from '../manufacturing'
import { parameterizedExports } from '../meta'

/**
 * Fastener seats on the real backends (task 3.2). Exercises the public
 * `tsculpt/manufacturing` workflow, checks the demo geometry and verifies the
 * viewer diagnostics emitted for its blocked driver path.
 */

describe('fastener seats on real backends', () => {
	it('public manufacturing workflow updates boss recesses and checks tool access and walls', () => {
		const shallow = fastenerSeat({
			kind: 'screw-boss',
			height: 14,
			insertDepth: 4,
			pilotDepth: 4,
			diagnostics: 'silent',
		})
		const deep = fastenerSeat({
			kind: 'screw-boss',
			height: 14,
			insertDepth: 7,
			pilotDepth: 4,
			diagnostics: 'silent',
		})
		expect(shallow.report.measurements.floorThicknessMm).toBeCloseTo(6, 9)
		expect(deep.report.measurements.floorThicknessMm).toBeCloseTo(3, 9)
		expect(deep.report.wall.floorThicknessMm).toBeCloseTo(3, 9)
		for (const result of [shallow, deep]) {
			const stats = analyzeGeometry(result.part)
			expect(stats.isWatertight).toBe(true)
			expect(stats.isManifold).toBe(true)
			expect(stats.isConsistentOrientation).toBe(true)
			expect(stats.signedVolume).toBeGreaterThan(0)
		}

		const nut = fastenerSeat({
			kind: 'nut-trap',
			frame: { origin: [4, -2, 1], z: [1, 0, 0], xHint: [0, 1, 0] },
			width: 20,
			depth: 16,
			height: 12,
			pocketWidth: 6,
			pocketLength: 6,
			pocketDepth: 3,
			slot: { width: 4, side: '+x' },
			diagnostics: 'silent',
		})
		expect(nut.report.accessibility).toBe('clear')
		expect(nut.report.wall.sides?.find((side) => side.side === '+x')?.open).toBe(true)
		expect(nut.report.wall.minimumWallMm).toBeGreaterThan(0)
		expect(nut.report.toolPath.kind).toBe('lateral')
		expect(nut.report.measurements.bounds.max[0]).toBeCloseTo(10, 9)
		const nutStats = analyzeGeometry(nut.part)
		expect(nutStats.isWatertight).toBe(true)
		expect(nutStats.signedVolume).toBeGreaterThan(0)

		const rectangular = fastenerSeat({
			kind: 'nut-trap',
			width: 20,
			depth: 40,
			height: 12,
			pocketWidth: 4,
			pocketLength: 14,
			pocketDepth: 3,
			slotWidth: 4,
			entrySide: '-y',
			minWall: 8,
			diagnostics: 'silent',
		})
		expect(rectangular.report.measurements.pocketWidthMm).toBe(4)
		expect(rectangular.report.measurements.pocketLengthMm).toBe(14)
		expect(rectangular.report.wall.sides?.find((s) => s.side === '+x')?.thicknessMm).toBeCloseTo(
			8,
			9
		)
		expect(rectangular.report.wall.minimumWallMm).toBeCloseTo(8, 9)
		expect(rectangular.report.toolPath.direction).toEqual([0, 1, 0])
		const rectangularStats = analyzeGeometry(rectangular.part)
		expect(rectangularStats.isWatertight).toBe(true)
		expect(rectangularStats.signedVolume).toBeGreaterThan(0)

		const axialOnly = fastenerSeat({
			kind: 'nut-trap',
			width: 20,
			depth: 20,
			height: 12,
			pocketWidth: 6,
			pocketLength: 8,
			pocketDepth: 3,
			slot: false,
			obstacles: [
				{ id: 'entry-blocker', mesh: box({ radius: v3(1, 1, 1), center: v3(0, 0, -2) }) },
			],
			samples: 8,
			nearContact: 0.5,
			minPoseSpacing: 0.05,
			diagnostics: 'silent',
		})
		expect(axialOnly.report.toolPath.kind).toBe('axial')
		expect(axialOnly.report.toolPath.direction).toEqual([0, 0, 1])
		expect(axialOnly.report.accessibility).toBe('blocked')
		expect(axialOnly.report.obstructions[0]?.obstacleId).toBe('entry-blocker')
		expect(axialOnly.report.wall.sides?.every((side) => !side.open)).toBe(true)
		expect(analyzeGeometry(axialOnly.part).isWatertight).toBe(true)

		for (const [entrySide, closedX] of [
			['+x', -6.5],
			['-x', 6.5],
		] as const) {
			const closed = fastenerSeat({
				kind: 'nut-trap',
				width: 10,
				depth: 10,
				height: 12,
				pocketWidth: 4,
				pocketLength: 4,
				pocketDepth: 3,
				slotWidth: 4,
				entrySide,
				obstacles: [
					{
						id: 'closed-side-wall',
						mesh: box({ radius: v3(0.5, 1.5, 1.5), center: v3(closedX, 0, 1.5) }),
					},
				],
				samples: 8,
				nearContact: 0.5,
				minPoseSpacing: 0.05,
				diagnostics: 'silent',
			})
			expect(closed.report.toolPath.kind).toBe('lateral')
			expect(closed.report.accessibility).toBe('clear')
			expect(closed.report.assembly?.status).toBe('clear')
		}

		const wall = box({
			radius: v3(0.6, 1.5, 0.9),
			center: v3(3, 0, -1.1),
		})
		const blocked = fastenerSeat({
			kind: 'screw-boss',
			id: 'lid-boss',
			height: 14,
			obstacles: [{ id: 'neighboring-wall', mesh: wall }],
			samples: 8,
			nearContact: 0.5,
			minPoseSpacing: 0.05,
			diagnostics: 'silent',
		})
		expect(blocked.report.accessible).toBe(false)
		expect(blocked.report.obstructions[0]?.seatId).toBe('lid-boss')
		expect(blocked.report.obstructions[0]?.obstacleId).toBe('neighboring-wall')
		expect(blocked.report.assembly?.status).toBe('collision')
		expect(blocked.report.message).toContain('lid-boss')
		expect(blocked.report.message).toContain('neighboring-wall')
	})

	it('fasteners demo builds watertight geometry and emits viewer diagnostics', async () => {
		const raw = (await import('../../press/demos/fasteners.sculpt')) as Record<string, unknown>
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
		expect(warning?.code).toBe('fastener-tool-blocked')
		expect(warning?.source).toBe('fastener-seats')
		expect(warning?.message).toContain('screw-boss')
		expect(warning?.message).toContain('neighboring-wall')
		const infos = outcome.diagnostics.filter((entry) => entry.severity === 'info')
		expect(infos.some((entry) => entry.message.includes('fastener screw-boss'))).toBe(true)
		expect(infos.some((entry) => entry.message.includes('heat-set-insert'))).toBe(true)
		expect(infos.some((entry) => entry.message.includes('floor'))).toBe(true)
		expect(infos.some((entry) => entry.message.includes('minimum wall'))).toBe(true)
		expect(infos.some((entry) => entry.message.includes('neighboring-wall'))).toBe(true)
	})
})
