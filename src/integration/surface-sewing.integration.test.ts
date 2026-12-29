import { describe, expect, it } from 'vitest'
import { generalSubtractStats, planarSubtractStats } from '../algorithms/ts-csg'
import { analyzeGeometry } from '../core/geometry-utils'
import { planarFaceBase } from '../core/planar-face'
import { planarFace, sewSurfaces } from '../core/public'
import { sewSurfacesBase } from '../core/surface-sewing'
import { v3 } from '../core/types/builders'

type P3 = [number, number, number]

function cubeLoops(side = 10, lidSegments = 4): P3[][] {
	const s = side
	const lid: P3[] = []
	for (let i = 0; i <= lidSegments; i++) lid.push([(s * i) / lidSegments, 0, s])
	lid.push([s, s, s], [0, s, s])
	return [
		[
			[0, 0, 0],
			[0, s, 0],
			[s, s, 0],
			[s, 0, 0],
		],
		lid,
		[
			[0, 0, 0],
			[s, 0, 0],
			[s, 0, s],
			[0, 0, s],
		],
		[
			[0, s, 0],
			[0, s, s],
			[s, s, s],
			[s, s, 0],
		],
		[
			[s, 0, 0],
			[s, s, 0],
			[s, s, s],
			[s, 0, s],
		],
		[
			[0, 0, 0],
			[0, 0, s],
			[0, s, s],
			[0, s, 0],
		],
	]
}

describe('surface sewing public workflow', () => {
	it('sews six planarFace panels through the computed facade with zero Boolean calls', async () => {
		const side = 10
		const loops = cubeLoops(side, 4).map((outer) => outer.map(([x, y, z]) => v3(x, y, z)))
		const panels = loops.map((outer) => planarFace({ outer }))
		const before = generalSubtractStats.calls + planarSubtractStats.accelerated
		const result = await sewSurfaces(panels, { tolerance: 1e-6 }).compute()
		const after = generalSubtractStats.calls + planarSubtractStats.accelerated
		expect(after - before, 'sewSurfaces Boolean calls').toBe(0)
		expect(result.report.ok).toBe(true)
		expect(result.report.unmatchedEdges).toBe(0)
		expect(result.report.seams.length).toBe(12)
		const subdivided = result.report.seams.find((seam) => seam.vertices.length === 5)
		expect(subdivided).toBeDefined()
		expect(subdivided!.surfaces).toEqual([1, 2])
		const stats = analyzeGeometry(result.mesh)
		expect(stats.volume).toBeCloseTo(side ** 3, 6)
		expect(stats.surfaceArea).toBeCloseTo(6 * side ** 2, 6)
		expect(stats.boundaryEdges).toBe(0)
		expect(stats.nonManifoldEdges).toBe(0)
		expect(stats.isConsistentOrientation).toBe(true)
		expect(stats.printability).toBe('printable')
		// Concrete eager path and the mesh method agree with the computed facade.
		const concretePanels = await Promise.all(loops.map((outer) => planarFaceBase({ outer })))
		const eager = sewSurfacesBase(concretePanels, { tolerance: 1e-6 })
		const viaMethod = concretePanels[0].sew(concretePanels.slice(1), { tolerance: 1e-6 })
		for (const variant of [eager, viaMethod]) {
			expect(variant.report.ok).toBe(true)
			expect(variant.report.unmatchedEdges).toBe(0)
			expect(analyzeGeometry(variant.mesh).volume).toBeCloseTo(side ** 3, 6)
			expect(analyzeGeometry(variant.mesh).boundaryEdges).toBe(0)
		}
		expect(result.mesh.faces.length).toBe(eager.mesh.faces.length)
		expect(result.mesh.vectors.length).toBe(eager.mesh.vectors.length)
	})

	it('reports competing seam edge IDs through the public workflow without Boolean calls', async () => {
		const loops: P3[][] = [
			[
				[0, 0, 0],
				[10, 0, 0],
				[10, 10, 0],
				[0, 10, 0],
			],
			[
				[10, 0, 0],
				[0, 0, 0],
				[0, 0, 10],
				[10, 0, 10],
			],
			[
				[10, 0, 0],
				[0, 0, 0],
				[0, -10, 0],
				[10, -10, 0],
			],
		]
		const panels = loops.map((outer) =>
			planarFace({ outer: outer.map(([x, y, z]) => v3(x, y, z)) })
		)
		const before = generalSubtractStats.calls + planarSubtractStats.accelerated
		const result = await sewSurfaces(panels, { tolerance: 1e-6 }).compute()
		const after = generalSubtractStats.calls + planarSubtractStats.accelerated
		expect(after - before).toBe(0)
		expect(result.report.ok).toBe(false)
		expect(result.report.ambiguous).toHaveLength(1)
		expect(result.report.ambiguous[0].edgeIds).toHaveLength(3)
		expect(result.report.seams).toEqual([])
	})
})
