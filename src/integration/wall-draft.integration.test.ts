import { describe, expect, it } from 'vitest'
import { generalSubtractStats, planarSubtractStats } from '../algorithms/ts-csg'
import { lift } from '../core/computed/factories'
import { analyzeGeometry } from '../core/geometry-utils'
import { box as publicBox, draftWalls } from '../core/public'
import { MeshBase, v3 } from '../core/types'

const BOX_RADIUS = 10
const DEG = Math.PI / 36

function booleanCalls(): number {
	return generalSubtractStats.calls + planarSubtractStats.accelerated
}

function hasVertex(mesh: MeshBase, point: readonly number[], tolerance = 1e-7): boolean {
	return mesh.vectors.some(
		(v) => Math.hypot(v[0] - point[0], v[1] - point[1], v[2] - point[2]) <= tolerance
	)
}

describe('wall draft public workflow', () => {
	it('drafts a computed selected wall with zero Boolean calls and retrims neighbors', async () => {
		const body = publicBox({
			radius: v3(BOX_RADIUS, BOX_RADIUS, BOX_RADIUS),
			center: v3(0, 0, BOX_RADIUS),
		})
		const wall = body.select('right wall', {
			kind: 'face',
			predicate: (face) => face.normal[0] > 0.99,
		})
		const before = booleanCalls()
		const result = await draftWalls(body, {
			selection: wall,
			pull: v3(0, 0, 1),
			neutral: lift(() => v3(0, 0, 0))(),
			angle: lift(() => DEG)(),
		}).compute()
		const after = booleanCalls()
		expect(after - before, 'draftWalls Boolean calls').toBe(0)
		expect(result.report.ok).toBe(true)
		expect(result.report.status).toBe('drafted')
		expect(result.mesh).toBeDefined()
		const mesh = result.mesh!
		const movement = 20 * Math.tan(DEG)
		expect(hasVertex(mesh, [BOX_RADIUS, -BOX_RADIUS, 0])).toBe(true)
		expect(hasVertex(mesh, [BOX_RADIUS - movement, BOX_RADIUS, 20])).toBe(true)
		const stats = analyzeGeometry(mesh)
		expect(stats.boundaryEdges).toBe(0)
		expect(stats.nonManifoldEdges).toBe(0)
		expect(stats.isConsistentOrientation).toBe(true)
		expect(stats.printability).toBe('printable')
		expect(stats.volume).toBeCloseTo(((20 + (20 - movement)) / 2) * 20 * 20, 6)
		expect(result.report.volume).toBeCloseTo(stats.volume, 10)
		expect(result.report.selectedFaces).toHaveLength(2)
		expect(result.report.walls).toHaveLength(1)
	})

	it('reverses the slope through the public API when the pull axis reverses', async () => {
		const make = async (pull: [number, number, number]) => {
			const body = publicBox({
				radius: v3(BOX_RADIUS, BOX_RADIUS, BOX_RADIUS),
				center: v3(0, 0, BOX_RADIUS),
			})
			const wall = body.select('right wall', {
				kind: 'face',
				predicate: (face) => face.normal[0] > 0.99,
			})
			return (
				await draftWalls(body, {
					selection: wall,
					pull,
					neutral: v3(0, 0, 0),
					angle: DEG,
				}).compute()
			).mesh!
		}
		const forward = await make([0, 0, 1])
		const reverse = await make([0, 0, -1])
		const movement = 20 * Math.tan(DEG)
		expect(hasVertex(forward, [BOX_RADIUS - movement, BOX_RADIUS, 20])).toBe(true)
		expect(hasVertex(reverse, [BOX_RADIUS + movement, BOX_RADIUS, 20])).toBe(true)
		for (const mesh of [forward, reverse]) {
			expect(hasVertex(mesh, [BOX_RADIUS, BOX_RADIUS, 0])).toBe(true)
			expect(analyzeGeometry(mesh).printability).toBe('printable')
		}
	})

	it('returns no mesh and identifies the face when displacement collapses a wall through the public API', async () => {
		const body = publicBox({
			radius: v3(BOX_RADIUS, BOX_RADIUS, BOX_RADIUS),
			center: v3(0, 0, BOX_RADIUS),
		})
		const wall = body.select('right wall', {
			kind: 'face',
			predicate: (face) => face.normal[0] > 0.99,
		})
		const result = await draftWalls(body, {
			selection: wall,
			pull: v3(0, 0, 1),
			neutral: v3(0, 0, 0),
			angle: (50 * Math.PI) / 180,
		}).compute()
		expect(result.report.ok).toBe(false)
		expect(result.report.status).toBe('collapsed')
		expect(result.report.failedName).toBe('right wall')
		expect(result.report.failedFace).toBeTypeOf('number')
		expect(result.mesh).toBeUndefined()
	})
})
