import { describe, expect, it } from 'vitest'
import { v3 } from './types/builders'
import { Mesh } from './types/mesh'

// CI-only stress regressions: they cross V8's argument/spread limits with
// >150k elements and spend several seconds in one test. The smoke tier skips
// `*.ci.test.ts` files; the CI tier and plain `npm test` run them.
describe('mesh projection and thickening stress (CI-only)', () => {
	it('handles >150k projected triangles without spreading into one call', async () => {
		const faces = Array.from({ length: 200_000 }, () => [0, 1, 2] as [number, number, number])
		const many = Mesh.preservingTopology(faces, [v3(0, 0, 0), v3(2, 0, 0), v3(0, 2, 0)])
		const result = await many.project(v3(0, 0, 1))
		expect(result).toBeDefined()
		expect(result.length).toBe(1)
	})

	it('thickens a >150k-vertex grid patch without spreading into Math.max', () => {
		const N = 400
		const vectors: ReturnType<typeof v3>[] = []
		for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) vectors.push(v3(i, j, 0))
		const faces: [number, number, number][] = []
		const at = (i: number, j: number) => j * (N + 1) + i
		for (let j = 0; j < N; j++)
			for (let i = 0; i < N; i++) {
				faces.push([at(i, j), at(i + 1, j), at(i + 1, j + 1)])
				faces.push([at(i, j), at(i + 1, j + 1), at(i, j + 1)])
			}
		const grid = Mesh.preservingTopology(faces, vectors)
		const out = grid.thicken(0.5)
		expect(out.analyze().isWatertight).toBe(true)
		expect(out.analyze().volume).toBeCloseTo(N * N * 0.5, 3)
	}, 120_000)
})
