import { describe, expect, it } from 'vitest'
import { generalSubtractStats, planarSubtractStats } from '../algorithms/ts-csg'
import { lift } from '../core/computed/factories'
import { analyzeGeometry } from '../core/geometry-utils'
import { loftSolid } from '../core/public'
import { square } from '../core/shapes'
import { type LoftSection, type LoftTopologySection, loftSolidBase } from '../core/solid-loft'
import { v2, v3 } from '../core/types/builders'
import { MeshBase } from '../core/types/mesh'

const sq = (size: number, cx = 0, cy = 0) => square({ size, center: v2(cx, cy) })

function splitSections() {
	const lower: LoftSection = {
		contour: sq(16),
		loopId: 'inlet',
		origin: v3(0, 0, 0),
		xAxis: v3(1, 0, 0),
		yAxis: v3(0, 1, 0),
		holes: [{ id: 'inlet-bore', contour: sq(4) }],
	}
	const upper: LoftTopologySection = {
		loops: [
			{ id: 'left', role: 'outer', contour: sq(8, -5, 0) },
			{ id: 'left-bore', role: 'hole', parent: 'left', contour: sq(2, -5, 0) },
			{ id: 'right', role: 'outer', contour: sq(8, 5, 0) },
			{ id: 'right-bore', role: 'hole', parent: 'right', contour: sq(2, 5, 0) },
		],
		origin: v3(0, 0, 4),
		xAxis: v3(1, 0, 0),
		yAxis: v3(0, 1, 0),
	}
	return { lower, upper }
}

describe('branching lofts public workflow', () => {
	it('splits a hollow inlet into two hollow outlets through the computed facade with zero Boolean calls', async () => {
		const { lower, upper } = splitSections()
		const events = lift(() => [
			{ kind: 'split' as const, pair: 0, from: 'inlet', to: ['left', 'right'] },
			{ kind: 'split' as const, pair: 0, from: 'inlet-bore', to: ['left-bore', 'right-bore'] },
		])()
		const before = generalSubtractStats.calls + planarSubtractStats.accelerated
		const computed = (await loftSolid([lower, upper], {
			events: events as never,
		}).compute()) as MeshBase
		const after = generalSubtractStats.calls + planarSubtractStats.accelerated
		expect(after - before, 'branching loft Boolean calls').toBe(0)
		const stats = analyzeGeometry(computed)
		expect(stats.printability).toBe('printable')
		expect(stats.isWatertight).toBe(true)
		expect(stats.isManifold).toBe(true)
		expect(stats.isConsistentOrientation).toBe(true)
		expect(stats.boundaryEdges).toBe(0)
		expect(stats.nonManifoldEdges).toBe(0)
		expect(stats.volume).toBeCloseTo(732.8, 6)
		expect(stats.vertexCount).toBe(50)
		expect(stats.faceCount).toBe(104)
		expect(stats.vertexCount).toBe(50)
		expect(stats.faceCount).toBe(104)

		const eager = await loftSolidBase([lower, upper], {
			events: [
				{ kind: 'split', pair: 0, from: 'inlet', to: ['left', 'right'] },
				{ kind: 'split', pair: 0, from: 'inlet-bore', to: ['left-bore', 'right-bore'] },
			],
		})
		expect(eager.analyze().volume).toBeCloseTo(stats.volume, 8)
		expect(eager.faces.length).toBe(computed.faces.length)
		expect(eager.vectors.length).toBe(computed.vectors.length)
	})

	it('seals a terminated interior hole and a later restart through public computed inputs', async () => {
		const section = (z: number, holeId?: string) => ({
			contour: sq(20),
			origin: v3(0, 0, z),
			xAxis: v3(1, 0, 0),
			yAxis: v3(0, 1, 0),
			holes: holeId ? [{ id: holeId, contour: sq(4, holeId === 'a' ? -5 : 5, 0) }] : [],
		})
		const events = lift(() => [
			{ kind: 'hole-start' as const, pair: 0, loop: 'a' },
			{ kind: 'hole-stop' as const, pair: 2, loop: 'a' },
			{ kind: 'hole-start' as const, pair: 3, loop: 'b' },
			{ kind: 'hole-stop' as const, pair: 5, loop: 'b' },
		])()
		const mesh = (await loftSolid(
			[
				section(0),
				section(4, 'a'),
				section(8, 'a'),
				section(12),
				section(16, 'b'),
				section(20, 'b'),
				section(24),
			],
			{ events: events as never }
		).compute()) as MeshBase
		const stats = analyzeGeometry(mesh)
		expect(stats.printability).toBe('printable')
		expect(stats.isManifold).toBe(true)
		expect(stats.boundaryEdges).toBe(0)
		expect(stats.volume).toBeCloseTo(20 * 20 * 24 - 2 * 4 * 4 * 4, 4)
	})
})
