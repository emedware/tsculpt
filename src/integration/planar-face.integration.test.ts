import { describe, expect, it } from 'vitest'
import { analyzeGeometry } from '../core/geometry-utils'
import { planarFaceBase } from '../core/planar-face'
import { planarFace } from '../core/public'
import { v3 } from '../core/types/builders'
import { MeshBase } from '../core/types/mesh'

// add-planar-face-with-holes (2.2): coat-rack-style inclined socket facets built
// through planarFace only (no manual triangle loops). A perforated facet sits
// on a tilted plane like a socket mouth plate; thickening it yields a
// printable panel whose socket cutouts run through.
describe('planarFace on a coat-rack socket facet fixture', () => {
	// Tilted facet plane: z = 0.3x + 0.1y (normal (-0.3, -0.1, 1)).
	const onPlane = (x: number, y: number) => v3(x, y, 0.3 * x + 0.1 * y)
	const outer = [onPlane(0, 0), onPlane(20, 0), onPlane(20, 16), onPlane(0, 16)]
	const socket = [onPlane(4, 4), onPlane(8, 4), onPlane(8, 8), onPlane(4, 8)]
	const vent = [onPlane(12, 10), onPlane(17, 10), onPlane(17, 14), onPlane(12, 14)]
	const normal = [-0.3, -0.1, 1] as const
	const expectedArea = (20 * 16 - 4 * 4 - 5 * 4) * Math.hypot(-0.3, -0.1, 1)

	it('builds the perforated facet directly: area, normals, boundary-once, input-order vertices', async () => {
		const facet = await planarFaceBase({ outer, holes: [socket, vent] })
		const stats = analyzeGeometry(facet)
		expect(stats.surfaceArea).toBeCloseTo(expectedArea, 8)
		expect(stats.isManifold).toBe(true)
		expect(stats.isConsistentOrientation).toBe(true)
		expect(stats.nonManifoldEdges).toBe(0)
		expect(facet.vectors.map((v) => [...v])).toEqual(
			[...outer, ...socket, ...vent].map((v) => [...v])
		)
		for (const d of facet.faceNormals()) {
			const dot = d[0] * normal[0] + d[1] * normal[1] + d[2] * normal[2]
			expect(dot).toBeGreaterThan(0.99)
		}
		// every boundary segment (outer + both cutouts) occurs exactly once
		const counts = new Map<string, number>()
		for (const f of facet.faces)
			for (let i = 0; i < 3; i++) {
				const a = f[i]
				const b = f[(i + 1) % 3]
				const k = a < b ? `${a}-${b}` : `${b}-${a}`
				counts.set(k, (counts.get(k) ?? 0) + 1)
			}
		let off = 0
		for (const loop of [outer, socket, vent]) {
			for (let i = 0; i < loop.length; i++) {
				const a = off + i
				const b = off + ((i + 1) % loop.length)
				expect(counts.get(a < b ? `${a}-${b}` : `${b}-${a}`)).toBe(1)
			}
			off += loop.length
		}
	})

	it('thickens to a printable perforated panel with through cutouts (volume = area x thickness)', async () => {
		const facet = await planarFaceBase({ outer, holes: [socket, vent] })
		const panel = facet.thicken(2)
		const stats = analyzeGeometry(panel)
		expect(stats.printability).toBe('printable')
		expect(stats.volume).toBeCloseTo(expectedArea * 2, 6)
		expect(stats.boundaryEdges).toBe(0)
		expect(stats.nonManifoldEdges).toBe(0)
	})

	it('resolves the computed facade to the same facet geometry', async () => {
		const facet = planarFace({ outer, holes: [socket, vent] })
		const resolved = (await facet.compute()) as MeshBase
		const eager = await planarFaceBase({ outer, holes: [socket, vent] })
		expect(resolved.vectors.map((v) => [...v])).toEqual(eager.vectors.map((v) => [...v]))
		expect(resolved.faces).toEqual(eager.faces)
		expect(analyzeGeometry(resolved).surfaceArea).toBeCloseTo(expectedArea, 8)
	})
})
