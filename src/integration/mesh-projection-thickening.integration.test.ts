import { describe, expect, it } from 'vitest'
import { box } from '../core/geometries'
import { projectMesh } from '../core/mesh-projection-thickening'
import { box as computedBox } from '../core/public'
import { v3 } from '../core/types/builders'
import type { APolygon } from '../core/types/contour'
import { Mesh } from '../core/types/mesh'

function signedArea(polygon: APolygon): number {
	let twice = 0
	for (let i = 0; i < polygon.length; i++) {
		const a = polygon[i]
		const b = polygon[(i + 1) % polygon.length]
		twice += a.x * b.y - b.x * a.y
	}
	return twice / 2
}
function netArea(contour: { flatPolygons: APolygon[] }): number {
	return contour.flatPolygons.reduce((sum, p) => sum + signedArea(p), 0)
}

/** Square frame patch: outer 4×4, square hole 2×2, in z=0. */
function framePatch(): Mesh {
	const outer = [v3(-2, -2, 0), v3(2, -2, 0), v3(2, 2, 0), v3(-2, 2, 0)]
	const inner = [v3(-1, -1, 0), v3(1, -1, 0), v3(1, 1, 0), v3(-1, 1, 0)]
	const tris: [(typeof outer)[0], (typeof outer)[0], (typeof outer)[0]][] = []
	for (let i = 0; i < 4; i++) {
		const j = (i + 1) % 4
		tris.push([outer[i], outer[j], inner[j]])
		tris.push([outer[i], inner[j], inner[i]])
	}
	return new Mesh(tris)
}

describe('mesh projection (real 2D backend)', () => {
	it('projects a box parallel to a face without duplicate regions', async () => {
		const result = await box({ radius: 1 }).project(v3(0, 0, 1))
		expect(result.length).toBe(1)
		expect(result[0].holes).toHaveLength(0)
		expect(netArea(result)).toBeCloseTo(4, 4)
	})

	it('unions overlapping projections (no double-counted overlap)', async () => {
		const left = box({ radius: 1 })
		const right = box({ radius: 1, center: v3(1, 0, 0) })
		const combined = Mesh.preservingTopology(
			[
				...left.faces,
				...right.faces.map(
					(f) =>
						[
							f[0] + left.vectors.length,
							f[1] + left.vectors.length,
							f[2] + left.vectors.length,
						] as [number, number, number]
				),
			],
			[...left.vectors, ...right.vectors]
		)
		const result = await combined.project(v3(0, 0, 1))
		expect(result.length).toBe(1)
		// Rectangles [-1,1]² and [0,2]×[-1,1]: union 3×2=6.
		expect(netArea(result)).toBeCloseTo(6, 4)
	})

	it('preserves a projection hole (thicken a frame, then project it)', async () => {
		const frame = framePatch().thicken(2)
		const result = await frame.project(v3(0, 0, 1))
		expect(result.length).toBe(1)
		expect(result[0].holes).toHaveLength(1)
		expect(signedArea(result[0].polygon)).toBeCloseTo(16, 4)
		expect(signedArea(result[0].holes[0])).toBeCloseTo(-4, 4)
	})

	it('projects onto an oblique plane in the deterministic section frame', async () => {
		const result = await box({ radius: 1 }).project(v3(1, 1, 0))
		expect(result.length).toBe(1)
		// u=z ∈ [−1,1], v=(x−y)/√2 ∈ [−√2,√2]: area 4√2.
		expect(Math.abs(netArea(result) - 4 * Math.SQRT2)).toBeLessThan(2e-3)
	})

	it('respects the plane origin and matches the helper', async () => {
		const src = box({ radius: 1, center: v3(3, 0, 0) })
		const viaMethod = await src.project(v3(0, 1, 0), v3(3, 0, 0))
		const viaHelper = await projectMesh(src, v3(0, 1, 0), v3(3, 0, 0))
		expect(netArea(viaMethod)).toBeCloseTo(4, 4)
		expect(netArea(viaHelper)).toBeCloseTo(netArea(viaMethod), 6)
	})

	it('projects >512 triangles through the chunked union path', async () => {
		// 40x40 grid patch (3200 triangles) in z=0, projected along z.
		const N = 40
		const vectors = []
		for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) vectors.push(v3(i, j, 0))
		const faces: [number, number, number][] = []
		const at = (i: number, j: number) => j * (N + 1) + i
		for (let j = 0; j < N; j++)
			for (let i = 0; i < N; i++) {
				faces.push([at(i, j), at(i + 1, j), at(i + 1, j + 1)])
				faces.push([at(i, j), at(i + 1, j + 1), at(i, j + 1)])
			}
		const grid = Mesh.preservingTopology(faces, vectors)
		const result = await grid.project(v3(0, 0, 1))
		expect(result.length).toBe(1)
		expect(netArea(result)).toBeCloseTo(N * N, 3)
	})

	it('computed facade resolves project() to the union footprint', async () => {
		const computed = computedBox({ radius: 1 }).project(v3(0, 0, 1))
		const resolved = await computed.compute()
		expect(netArea(resolved)).toBeCloseTo(4, 4)
	})
})
