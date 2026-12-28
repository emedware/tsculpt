import { describe, expect, expectTypeOf, it } from 'vitest'
import { isComputed, lift } from './computed'
import { invalidateComputationsForParameters } from './computed/base'
import type { Computed } from './computed/types'
import { analyzeGeometry } from './geometry-utils'
import { generation, withGlobals } from './globals'
import { type PlanarFaceOptions, planarFaceBase } from './planar-face'
import { planarFace } from './public'
import { v3 } from './types/builders'
import { MeshBase } from './types/mesh'

type P = [number, number, number]
const outerSq = (z = 0): P[] => [
	[0, 0, z],
	[4, 0, z],
	[4, 4, z],
	[0, 4, z],
]
const holeSq = (cx = 2, cy = 2, h = 0.5, reverse = false): P[] => {
	const pts: P[] = [
		[cx - h, cy - h, 0],
		[cx + h, cy - h, 0],
		[cx + h, cy + h, 0],
		[cx - h, cy + h, 0],
	]
	return reverse ? [...pts].reverse() : pts
}

function boundaryCounts(mesh: MeshBase) {
	const counts = new Map<string, number>()
	for (const f of mesh.faces)
		for (let i = 0; i < 3; i++) {
			const a = f[i]
			const b = f[(i + 1) % 3]
			const k = a < b ? `${a}-${b}` : `${b}-${a}`
			counts.set(k, (counts.get(k) ?? 0) + 1)
		}
	return counts
}
function expectBoundaryOnce(mesh: MeshBase, loops: P[][]) {
	const counts = boundaryCounts(mesh)
	let off = 0
	for (const loop of loops) {
		for (let i = 0; i < loop.length; i++) {
			const a = off + i
			const b = off + ((i + 1) % loop.length)
			const k = a < b ? `${a}-${b}` : `${b}-${a}`
			expect(counts.get(k), `segment ${k}`).toBe(1)
		}
		off += loop.length
	}
}
function faceNormalDots(mesh: MeshBase, n: P): number[] {
	return mesh.faces.map((f) => {
		const [a, b, c] = f.map((i) => mesh.vectors[i])
		const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
		const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]
		const cr = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
		return cr[0] * n[0] + cr[1] * n[1] + cr[2] * n[2]
	})
}

describe('planarFace (concrete)', () => {
	it('type-level: planarFace() is computed for concrete and computed callers; planarFaceBase is direct', () => {
		expectTypeOf(planarFace({ outer: outerSq() })).toEqualTypeOf<Computed<MeshBase>>()
		const outer = lift(() => outerSq())()
		expectTypeOf(planarFace({ outer })).toEqualTypeOf<Computed<MeshBase>>()
		expectTypeOf(planarFaceBase({ outer: outerSq() })).toEqualTypeOf<Promise<MeshBase>>()
	})

	it('flat square with a hole: area = outer - hole, boundary once, vertices in input order', async () => {
		const outer = outerSq()
		const hole = holeSq()
		const mesh = await planarFaceBase({ outer, holes: [hole] })
		expect(mesh).toBeInstanceOf(MeshBase)
		expect(mesh.vectors.map((v) => [...v])).toEqual([...outer, ...hole])
		expect(analyzeGeometry(mesh).surfaceArea).toBeCloseTo(16 - 1, 9)
		expect(analyzeGeometry(mesh).isManifold).toBe(true)
		expect(analyzeGeometry(mesh).isConsistentOrientation).toBe(true)
		expect(analyzeGeometry(mesh).nonManifoldEdges).toBe(0)
		expect(faceNormalDots(mesh, [0, 0, 1]).every((d) => d > 0)).toBe(true)
		expectBoundaryOnce(mesh, [outer, hole])
	})

	it('tilted concave plate with two disjoint cutouts of mixed winding: area, normals, boundary once', async () => {
		// Concave (L) outer in local (u,v), tilted plane z = 0.3u - 0.2v + 1, normal (-0.3, 0.2, 1)/|..|
		const to3d = (u: number, v: number): P => [u, v, 0.3 * u - 0.2 * v + 1]
		const outer2: [number, number][] = [
			[0, 0],
			[6, 0],
			[6, 3],
			[3, 3],
			[3, 6],
			[0, 6],
		]
		const outer = outer2.map(([u, v]) => to3d(u, v))
		// outer area = 6*3 + 3*3 = 27
		const holeA2: [number, number][] = [
			[1, 1],
			[2, 1],
			[2, 2],
			[1, 2],
		] // area 1, CCW
		const holeB2: [number, number][] = [
			[4, 0.5],
			[4, 2.5],
			[5, 2.5],
			[5, 0.5],
		] // area 2, CW (mixed)
		const holeA = holeA2.map(([u, v]) => to3d(u, v))
		const holeB = holeB2.map(([u, v]) => to3d(u, v))
		const mesh = await planarFaceBase({ outer, holes: [holeA, holeB] })
		const expectedArea = (27 - 1 - 2) * Math.hypot(-0.3, 0.2, 1)
		expect(analyzeGeometry(mesh).surfaceArea).toBeCloseTo(expectedArea, 8)
		const n: P = [-0.3, 0.2, 1]
		expect(faceNormalDots(mesh, n).every((d) => d > 0)).toBe(true)
		expectBoundaryOnce(mesh, [outer, holeA, holeB])
		expect(mesh.vectors.map((v) => [...v])).toEqual([...outer, ...holeA, ...holeB])
	})

	it('without normal outer winding orients; with opposite parallel normal faces flip; with same normal unchanged', async () => {
		const cwOuter: P[] = [...outerSq()].reverse()
		const cw = await planarFaceBase({ outer: cwOuter })
		expect(faceNormalDots(cw, [0, 0, -1]).every((d) => d > 0)).toBe(true)
		const flipped = await planarFaceBase({ outer: outerSq(), normal: [0, 0, -2] })
		expect(faceNormalDots(flipped, [0, 0, -1]).every((d) => d > 0)).toBe(true)
		const unflipped = await planarFaceBase({ outer: outerSq() })
		expect(analyzeGeometry(flipped).surfaceArea).toBeCloseTo(
			analyzeGeometry(unflipped).surfaceArea,
			9
		)
		expect(flipped.faces).toHaveLength(unflipped.faces.length)
		const same = await planarFaceBase({ outer: outerSq(), normal: v3(0, 0, 3) })
		expect(faceNormalDots(same, [0, 0, 1]).every((d) => d > 0)).toBe(true)
	})

	it('keeps every boundary segment with a long diagonal opposite a finely split edge', async () => {
		const outer: P[] = Array.from({ length: 128 }, (_, i) => [i / 32, 0, 0])
		outer.push([4, 0, 0], [4, 4, 0])
		const mesh = await planarFaceBase({ outer })
		expect(analyzeGeometry(mesh).surfaceArea).toBeCloseTo(8, 9)
		expectBoundaryOnce(mesh, [outer])
	})

	it('subdivided straight edge: every input segment occurs once (collinear splits restored)', async () => {
		const outer: P[] = [
			[0, 0, 0],
			[1, 0, 0],
			[2, 0, 0],
			[4, 0, 0],
			[4, 4, 0],
			[0, 4, 0],
		]
		const hole: P[] = [
			[1.5, 1.5, 0],
			[2.5, 1.5, 0],
			[2.5, 2.5, 0],
			[1.5, 2.5, 0],
		]
		const mesh = await planarFaceBase({ outer, holes: [hole] })
		expect(analyzeGeometry(mesh).surfaceArea).toBeCloseTo(16 - 1, 9)
		expectBoundaryOnce(mesh, [outer, hole])
		// subdivided vertices are actually used
		const used = new Set(mesh.faces.flat())
		expect(used.has(1)).toBe(true)
		expect(used.has(2)).toBe(true)
	})

	it('shared edges: subdivided patch + matching walls + bottom assembles to watertight solid with zero unmatched edges', async () => {
		const top: P[] = [
			[0, 0, 4],
			[2, 0, 4],
			[4, 0, 4],
			[4, 4, 4],
			[0, 4, 4],
		]
		const bottom: P[] = top.map(([x, y]) => [x, y, 0])
		const topMesh = await planarFaceBase({ outer: top })
		const botMesh = await planarFaceBase({ outer: bottom, normal: [0, 0, -1] })
		// Merge by exact coordinate identity (test harness stitching reusable boundary vertices), add side quads.
		const vectors: P[] = [...top]
		const indexByKey = new Map(top.map((p, i) => [p.join(','), i]))
		const remap = (mesh: MeshBase) =>
			mesh.faces.map((f) =>
				f.map((idx) => {
					const p = [...mesh.vectors[idx]]
					const k = p.join(',')
					let id = indexByKey.get(k)
					if (id === undefined) {
						id = vectors.length
						vectors.push(p as P)
						indexByKey.set(k, id)
					}
					return id
				})
			)
		const faces: [number, number, number][] = []
		for (const f of topMesh.faces) faces.push(f.map((i) => i) as [number, number, number])
		for (const f of remap(botMesh)) faces.push(f as [number, number, number])
		// side walls between top loop (indices 0..4) and bottom loop (remapped), each segment incl. subdivided
		const botIdx = bottom.map(
			(p) => indexByKey.get(p.join(',')) ?? remapIndex(p, vectors, indexByKey)
		)
		for (let i = 0; i < top.length; i++) {
			const j = (i + 1) % top.length
			const t0 = i
			const t1 = j
			const b0 = botIdx[i]
			const b1 = botIdx[j]
			// outward winding for a +z top / bottom -z solid: top CCW viewed from above
			faces.push([t0, b0, t1], [t1, b0, b1])
		}
		const solid = MeshBase.preservingTopology(
			faces,
			vectors.map((p) => v3(p[0], p[1], p[2]))
		)
		const stats = analyzeGeometry(solid)
		expect(stats.boundaryEdges).toBe(0)
		expect(stats.nonManifoldEdges).toBe(0)
		expect(stats.isWatertight).toBe(true)
		expect(stats.printability).toBe('printable')
		expect(stats.volume).toBeCloseTo(64, 6)
	})

	it('rejects every invalid scenario naming the loop, leaving source buffers unchanged', async () => {
		const cases: { opts: PlanarFaceOptions; pattern: RegExp }[] = [
			{
				opts: {
					outer: [
						[0, 0, 0],
						[1, 0, 0],
					] as P[],
				},
				pattern: /outer loop 0.*at least 3/,
			},
			{
				opts: {
					outer: [
						[0, 0, 0],
						[2, 0, 0],
						[1, 0, 0],
						[0, 2, 0],
					] as P[],
				},
				pattern: /outer loop 0/,
			}, // collinear/zero-area-ish (duplicate direction spike)
			{
				opts: {
					outer: [
						[0, 0, 0],
						[1, 0, 1],
						[2, 0, 0],
						[1, 1, 0],
					] as P[],
				},
				pattern: /non-coplanar|outer loop 0/,
			},
			{
				opts: { outer: outerSq(), holes: [holeSq(10, 2)] },
				pattern: /hole loop 1.*strictly inside outer loop 0/,
			},
			{
				opts: { outer: outerSq(), holes: [holeSq(0.5, 2, 0.5)] }, // touches x=0 edge
				pattern: /hole loop 1/,
			},
			{
				opts: { outer: outerSq(), holes: [holeSq(3.5, 2, 0.5)] }, // touches x=4 edge
				pattern: /hole loop 1/,
			},
			{
				opts: { outer: outerSq(), holes: [holeSq(2, 2, 1), holeSq(2, 2, 0.5)] },
				pattern: /nested|hole loop/,
			},
			{
				opts: { outer: outerSq(), holes: [holeSq(1.5, 2, 0.6), holeSq(2.5, 2, 0.6)] },
				pattern: /hole loop 1 and hole loop 2|nested/,
			},
			{
				opts: { outer: outerSq(), normal: [1, 1, 0] },
				pattern: /normal.*not parallel/,
			},
			{
				opts: { outer: outerSq(), normal: [0, 0, 0] },
				pattern: /normal.*non-zero/,
			},
			{
				opts: {
					outer: [
						[0, 0, 0],
						[4, 0, 0],
						[4, 4, 0],
						[0, 0, 0],
						[0, 4, 0],
					] as P[],
				},
				pattern: /outer loop 0/,
			},
			{
				// bow-tie self-intersecting outer
				opts: {
					outer: [
						[0, 0, 0],
						[4, 4, 0],
						[4, 0, 0],
						[0, 4, 0],
					],
				},
				pattern: /outer loop 0.*(not simple|degenerate)/,
			},
			{
				opts: {
					outer: outerSq(),
					holes: [
						[
							[1, 1, 0],
							[2, 1, 0],
							[1.5, 1, 0],
						] as P[],
					],
				},
				pattern: /hole loop 1/,
			},
			{
				opts: {
					outer: outerSq(),
					holes: [
						[
							[1, 1, 1],
							[3, 1, 1],
							[3, 3, 1],
							[1, 3, 1],
						] as P[],
					],
				},
				pattern: /hole loop 1.*non-coplanar/,
			},
		]
		for (const { opts, pattern } of cases) {
			const snapshotOuter = opts.outer?.map((p) => [...(p as P)])
			const snapshotHoles = opts.holes?.map((h) => h.map((p) => [...(p as P)]))
			await expect(planarFaceBase(opts)).rejects.toThrow(pattern)
			expect(opts.outer?.map((p) => [...(p as P)])).toEqual(snapshotOuter)
			expect(opts.holes?.map((h) => h.map((p) => [...(p as P)]))).toEqual(snapshotHoles)
		}
		// non-finite / malformed
		await expect(
			planarFaceBase({
				outer: [
					[0, 0, 0],
					[1, Number.NaN, 0],
					[0, 1, 0],
				] as P[],
			})
		).rejects.toThrow(/outer loop 0 vertex 1.*finite/)
		await expect(planarFaceBase(null as never)).rejects.toThrow(/planarFace: options/)
		await expect(planarFaceBase({} as never)).rejects.toThrow(/outer loop 0/)
		await expect(planarFaceBase({ outer: outerSq(), holes: holeSq() as never })).rejects.toThrow(
			/holes must be/
		)
	})

	it('works at very small and very large scales', async () => {
		for (const s of [1e-4, 1e4]) {
			const outer: P[] = outerSq().map(([x, y, z]) => [x * s, y * s, z * s])
			const hole: P[] = holeSq().map(([x, y, z]) => [x * s, y * s, z * s])
			const mesh = await planarFaceBase({ outer, holes: [hole] })
			expect(analyzeGeometry(mesh).surfaceArea).toBeCloseTo(15 * s * s, 12 - Math.log10(s))
			expectBoundaryOnce(mesh, [outer, hole])
		}
	})

	it('aligned holes in a row/grid, with and without subdivision: every segment restored once', async () => {
		const square = (x0: number, y0: number, x1: number, y1: number, sub: boolean): P[] => {
			const mx = (x0 + x1) / 2
			const my = (y0 + y1) / 2
			const pts: P[] = sub
				? [
						[x0, y0, 0],
						[mx, y0, 0],
						[x1, y0, 0],
						[x1, my, 0],
						[x1, y1, 0],
						[mx, y1, 0],
						[x0, y1, 0],
						[x0, my, 0],
					]
				: [
						[x0, y0, 0],
						[x1, y0, 0],
						[x1, y1, 0],
						[x0, y1, 0],
					]
			return pts
		}
		for (const sub of [false, true]) {
			const outer = square(0, 0, 10, 10, sub)
			// 2x2 grid of holes; the lower row is centred on y=2-ish lines and
			// hole corners/midpoints align with bridge directions.
			const holes = [
				square(1, 1, 3, 3, sub),
				square(5, 1, 7, 3, sub),
				square(1, 5, 3, 7, sub),
				square(5, 5, 7, 7, sub),
			]
			const mesh = await planarFaceBase({ outer, holes })
			expect(analyzeGeometry(mesh).surfaceArea).toBeCloseTo(100 - 4 * 4, 9)
			expectBoundaryOnce(mesh, [outer, ...holes])
		}
		// Two holes on the y=2 row sharing the bridge line y=2.
		for (const sub of [false, true]) {
			const outer = square(0, 0, 10, 10, sub)
			const holes = [square(1, 1, 3, 3, sub), square(6, 1, 8, 3, sub)]
			const mesh = await planarFaceBase({ outer, holes })
			expect(analyzeGeometry(mesh).surfaceArea).toBeCloseTo(100 - 8, 9)
			expectBoundaryOnce(mesh, [outer, ...holes])
		}
	})

	it('far-translated patches keep orientation, closure and tiny edges (relative tolerances)', async () => {
		for (const t of [
			[2000, -3000, 5000],
			[1e9, 1e9, -1e9],
			[1e5, 1e5, 1e5],
		] as P[]) {
			const outer: P[] = outerSq().map(([x, y, z]) => [x + t[0], y + t[1], z + t[2]])
			const hole: P[] = holeSq().map(([x, y, z]) => [x + t[0], y + t[1], z + t[2]])
			const mesh = await planarFaceBase({ outer, holes: [hole] })
			expect(analyzeGeometry(mesh).surfaceArea).toBeCloseTo(15, 6)
			expect(faceNormalDots(mesh, [0, 0, 1]).every((d) => d > 0)).toBe(true)
			expectBoundaryOnce(mesh, [outer, hole])
		}
		// A 5e-8-long edge at a 1e5 translation is valid (extent-relative tol).
		const t = 1e5
		const outer: P[] = [
			[t, t, 0],
			[t + 4, t, 0],
			[t + 4, t + 4, 0],
			[t + 5e-8, t + 4, 0],
			[t, t + 4, 0],
		]
		const mesh = await planarFaceBase({ outer })
		expect(analyzeGeometry(mesh).surfaceArea).toBeCloseTo(16, 6)
		expectBoundaryOnce(mesh, [outer])
	})

	it('far-translated rotated subdivided loops restore all boundary segments at 1e8/1e9', async () => {
		const angles = [0.3, ...Array.from({ length: 20 }, (_, k) => (k / 20) * Math.PI * 2)]
		for (const t of [1e8, 1e9]) {
			for (const angle of angles) {
				const c = Math.cos(angle)
				const s = Math.sin(angle)
				const to3d = (x: number, y: number): P => [t + c * x - s * y, t + s * x + c * y, 0]
				const subdivSquare = (x0: number, y0: number, x1: number, y1: number, ccw = true) => {
					const mx = (x0 + x1) / 2
					const my = (y0 + y1) / 2
					const pts2: [number, number][] = [
						[x0, y0],
						[mx, y0],
						[x1, y0],
						[x1, my],
						[x1, y1],
						[mx, y1],
						[x0, y1],
						[x0, my],
					]
					const pts = pts2.map(([x, y]) => to3d(x, y))
					return ccw ? pts : [...pts].reverse()
				}
				const outer = subdivSquare(0, 0, 4, 4)
				const hole = subdivSquare(1.5, 1.5, 2.5, 2.5, false)
				const mesh = await planarFaceBase({ outer, holes: [hole] })
				expect(mesh.faces, `t=${t} angle=${angle}`).toHaveLength(16)
				expect(new Set(mesh.faces.flat()).size, `t=${t} angle=${angle}`).toBe(16)
				expect(analyzeGeometry(mesh).surfaceArea).toBeCloseTo(15, 4)
				expectBoundaryOnce(mesh, [outer, hole])
			}
		}
	})

	it('tilted+translated rotated subdivided loops restore all boundary segments at offset 1e5', async () => {
		const offsets = [1e5]
		for (const t of offsets) {
			for (let k = 0; k < 40; k++) {
				const angle = (k / 40) * Math.PI * 2
				const c = Math.cos(angle)
				const s = Math.sin(angle)
				const to3d = (x: number, y: number): P => {
					const rx = c * x - s * y
					const ry = s * x + c * y
					return [t + rx, t + ry, t + (0.3 * rx - 0.2 * ry + 1)]
				}
				const subdivSquare = (x0: number, y0: number, x1: number, y1: number, ccw = true) => {
					const mx = (x0 + x1) / 2
					const my = (y0 + y1) / 2
					const pts2: [number, number][] = [
						[x0, y0],
						[mx, y0],
						[x1, y0],
						[x1, my],
						[x1, y1],
						[mx, y1],
						[x0, y1],
						[x0, my],
					]
					const pts = pts2.map(([x, y]) => to3d(x, y))
					return ccw ? pts : [...pts].reverse()
				}
				const outer = subdivSquare(0, 0, 4, 4)
				const plain = await planarFaceBase({ outer })
				expect(plain.faces, `outer t=${t} angle=${angle}`).toHaveLength(6)
				expect(new Set(plain.faces.flat()).size).toBe(8)
				expect(analyzeGeometry(plain).surfaceArea).toBeCloseTo(16 * Math.sqrt(1.13), 5)
				expectBoundaryOnce(plain, [outer])

				const hole = subdivSquare(1.5, 1.5, 2.5, 2.5, false)
				const mesh = await planarFaceBase({ outer, holes: [hole] })
				expect(mesh.faces, `hole t=${t} angle=${angle}`).toHaveLength(16)
				expect(new Set(mesh.faces.flat()).size).toBe(16)
				expect(analyzeGeometry(mesh).surfaceArea).toBeCloseTo(15 * Math.sqrt(1.13), 5)
				expectBoundaryOnce(mesh, [outer, hole])
			}
		}
	})

	it('docs perforated electronics panel example is exactly coplanar and runnable', async () => {
		const onPanel = (x: number, y: number): P => [x, y, (9 * x + 8 * y) / 60]
		const outer = [onPanel(0, 0), onPanel(40, 0), onPanel(40, 30), onPanel(0, 30)]
		const socket = [onPanel(8, 8), onPanel(16, 8), onPanel(16, 14), onPanel(8, 14)]
		const second = [onPanel(24, 18), onPanel(32, 18), onPanel(32, 24), onPanel(24, 24)]
		const mesh = await planarFaceBase({ outer, holes: [socket, second] })
		const scale = Math.sqrt(1 + (9 / 60) ** 2 + (8 / 60) ** 2)
		const expectedArea = (40 * 30 - 8 * 6 - 8 * 6) * scale
		expect(mesh.faces).toHaveLength(14)
		expect(analyzeGeometry(mesh).surfaceArea).toBeCloseTo(expectedArea, 5)
		expectBoundaryOnce(mesh, [outer, socket, second])
		const solid = mesh.thicken(2)
		const stats = analyzeGeometry(solid)
		expect(stats.boundaryEdges).toBe(0)
		expect(stats.nonManifoldEdges).toBe(0)
		expect(stats.volume).toBeCloseTo(expectedArea * 2, 3)
	})

	it('far-outside hole is blamed as outside, not degenerate', async () => {
		const far: P[] = [
			[10004, 1, 0],
			[10006, 1, 0],
			[10006, 3, 0],
			[10004, 3, 0],
		]
		await expect(planarFaceBase({ outer: outerSq(), holes: [far] })).rejects.toThrow(
			/hole loop 1.*not strictly inside outer loop 0/
		)
		await expect(planarFaceBase({ outer: outerSq(), holes: [far] })).rejects.not.toThrow(
			/degenrate|degenerate/
		)
	})

	it('outside hole at 1e8/1e9 is blamed as outside (per-loop relative signed area)', async () => {
		for (const off of [1e8, 1e9]) {
			const far: P[] = outerSq(0).map(([x, y]) => [x + off, y, 0] as P)
			// holeSq-sized loop far outside the 4x4 outer at the origin
			const hole: P[] = [
				[off, 1, 0],
				[off + 2, 1, 0],
				[off + 2, 3, 0],
				[off, 3, 0],
			]
			void far
			await expect(planarFaceBase({ outer: outerSq(), holes: [hole] })).rejects.toThrow(
				/hole loop 1.*not strictly inside outer loop 0/
			)
			await expect(planarFaceBase({ outer: outerSq(), holes: [hole] })).rejects.not.toThrow(
				/degenerate/
			)
		}
	})

	it('valid tiny (1e-8) and acute (1e-5) holes inside a 10x10 outer succeed', async () => {
		const outer: P[] = [
			[0, 0, 0],
			[10, 0, 0],
			[10, 10, 0],
			[0, 10, 0],
		]
		const tiny: P[] = [
			[5, 5, 0],
			[5 + 1e-8, 5, 0],
			[5 + 1e-8, 5 + 1e-8, 0],
			[5, 5 + 1e-8, 0],
		]
		const mesh = await planarFaceBase({ outer, holes: [tiny] })
		expect(analyzeGeometry(mesh).surfaceArea).toBeCloseTo(100, 6)
		expectBoundaryOnce(mesh, [outer, tiny])

		const acute: P[] = [
			[2, 2, 0],
			[2 + 1e-5, 2, 0],
			[2, 2 + 1e-5, 0],
		]
		const mesh2 = await planarFaceBase({ outer, holes: [acute] })
		expect(analyzeGeometry(mesh2).surfaceArea).toBeCloseTo(100 - (1e-5 * 1e-5) / 2, 6)
		expectBoundaryOnce(mesh2, [outer, acute])
	})

	it('valid subdivided tiny holes (h=5e-8/2e-8/1e-8 with midpoints) in a 10x10 outer succeed', async () => {
		const outer: P[] = [
			[0, 0, 0],
			[10, 0, 0],
			[10, 10, 0],
			[0, 10, 0],
		]
		// Flat: catches outer-tolerance restoration margins swallowing half-edges
		// and outer-area triangle filtering dropping O(h²) local triangles.
		for (const h of [5e-8, 2e-8, 1e-8]) {
			const corners: P[] = [
				[5, 5, 0],
				[5 + h, 5, 0],
				[5 + h, 5 + h, 0],
				[5, 5 + h, 0],
			]
			const hole: P[] = []
			for (let i = 0; i < corners.length; i++) {
				const a = corners[i]
				const b = corners[(i + 1) % corners.length]
				hole.push(a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 0])
			}
			const mesh = await planarFaceBase({ outer, holes: [hole] })
			expect(mesh.faces).toHaveLength(12)
			expect(new Set(mesh.faces.flat()).size).toBe(12)
			expect(analyzeGeometry(mesh).surfaceArea).toBeCloseTo(100, 6)
			expect(faceNormalDots(mesh, [0, 0, 1]).every((d) => d > 0)).toBe(true)
			expectBoundaryOnce(mesh, [outer, hole])
		}
		// Tilted: projected collinearity rounding must still restore the tiny
		// midpoints without treating the near-degenerate local sliver as a face.
		const to3d = (x: number, y: number): P => [x, y, 0.3 * x - 0.2 * y + 1]
		const outerT: P[] = [
			[0, 0],
			[10, 0],
			[10, 10],
			[0, 10],
		].map(([x, y]) => to3d(x, y))
		const h = 1e-8
		const corners: P[] = [
			[5, 5],
			[5 + h, 5],
			[5 + h, 5 + h],
			[5, 5 + h],
		].map(([x, y]) => to3d(x, y))
		const holeT: P[] = []
		for (let i = 0; i < corners.length; i++) {
			const a = corners[i]
			const b = corners[(i + 1) % corners.length]
			holeT.push(a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2])
		}
		const meshT = await planarFaceBase({ outer: outerT, holes: [holeT] })
		expect(meshT.faces).toHaveLength(12)
		expect(analyzeGeometry(meshT).surfaceArea).toBeCloseTo(100 * Math.sqrt(1.13), 6)
		expectBoundaryOnce(meshT, [outerT, holeT])
	})

	it('225-hole grid builds fast (indexed boundary-split restoration, no quadratic rescan)', async () => {
		const outer: P[] = [
			[0, 0, 0],
			[170, 0, 0],
			[170, 170, 0],
			[0, 170, 0],
		]
		const holes: P[][] = []
		for (let r = 0; r < 15; r++)
			for (let c = 0; c < 15; c++) {
				const x = 5 + c * 11
				const y = 5 + r * 11
				holes.push([
					[x, y, 0],
					[x + 4, y, 0],
					[x + 4, y + 4, 0],
					[x, y + 4, 0],
				])
			}
		const start = performance.now()
		const mesh = await planarFaceBase({ outer, holes })
		const elapsed = performance.now() - start
		expect(analyzeGeometry(mesh).surfaceArea).toBeCloseTo(170 * 170 - 225 * 16, 6)
		expectBoundaryOnce(mesh, [outer, ...holes])
		// Regression was ~30s at 225 holes from rescanning every face per split.
		expect(elapsed).toBeLessThan(10000)
	})

	it('closing duplicate point is accepted as implicit closure', async () => {
		const outer: P[] = [...outerSq(), [0, 0, 0]]
		const mesh = await planarFaceBase({ outer })
		expect(mesh.vectors).toHaveLength(4)
		expectBoundaryOnce(mesh, [outerSq()])
	})
})

function remapIndex(p: P, vectors: P[], indexByKey: Map<string, number>): number {
	const k = p.join(',')
	let id = indexByKey.get(k)
	if (id === undefined) {
		id = vectors.length
		vectors.push(p)
		indexByKey.set(k, id)
	}
	return id
}

describe('planarFace computed facade', () => {
	it('resolves concrete inputs identically to eager planarFaceBase', async () => {
		const outer = outerSq()
		const hole = holeSq()
		const computed = planarFace({ outer, holes: [hole] })
		expect(isComputed(computed)).toBe(true)
		const resolved = await computed.compute()
		const eager = await planarFaceBase({ outer, holes: [hole] })
		expect(resolved).toBeInstanceOf(MeshBase)
		expect(resolved.vectors.map((v) => [...v])).toEqual(eager.vectors.map((v) => [...v]))
		expect(resolved.faces).toEqual(eager.faces)
	})

	it('resolves computed outer, hole and normal like eager evaluation', async () => {
		const outerC = lift(() => outerSq())()
		const holeC = lift(() => holeSq(2, 2, 0.5, true))()
		const normalC = lift(() => v3(0, 0, -1))()
		const computed = planarFace({ outer: outerC, holes: [holeC], normal: normalC })
		const resolved = await computed.compute()
		const eager = await planarFaceBase({
			outer: outerSq(),
			holes: [holeSq(2, 2, 0.5, true)],
			normal: [0, 0, -1],
		})
		expect(resolved.faces).toEqual(eager.faces)
		expect(faceNormalDots(resolved, [0, 0, -1]).every((d) => d > 0)).toBe(true)
		// whole-options computed
		const optsC = lift(() => ({ outer: outerSq(), holes: [holeSq()] }))()
		const resolved2 = await planarFace(optsC).compute()
		const eager2 = await planarFaceBase({ outer: outerSq(), holes: [holeSq()] })
		expect(resolved2.faces).toEqual(eager2.faces)
	})

	it('changing a parameter twice matches eager evaluation (cache invalidation)', async () => {
		const outerC = lift(
			() => {
				const s = generation.grain * 8 // grain .5 -> 4 ; grain 1 -> 8
				return outerSq().map(([x, y, z]) => [x * (s / 4), y * (s / 4), z] as P)
			},
			{ previewEligible: true }
		)()
		const face = planarFace({ outer: outerC })
		const render = async (grain: number) =>
			withGlobals(
				() => {
					invalidateComputationsForParameters(face as never, { grain })
					return face.compute()
				},
				{ grain }
			)
		const first = await render(0.5)
		const eagerFirst = await planarFaceBase({ outer: outerSq() })
		expect(first.faces).toEqual(eagerFirst.faces)
		expect(first.vectors.map((v) => [...v])).toEqual(eagerFirst.vectors.map((v) => [...v]))
		const second = await render(1)
		const eagerSecond = await planarFaceBase({
			outer: outerSq().map(([x, y, z]) => [x * 2, y * 2, z]),
		})
		expect(second.vectors.map((v) => [...v])).toEqual(eagerSecond.vectors.map((v) => [...v]))
		expect(second.faces).toEqual(eagerSecond.faces)
		const third = await render(0.5)
		expect(third.vectors.map((v) => [...v])).toEqual(eagerFirst.vectors.map((v) => [...v]))
	})

	it('computed invalid input rejects on compute naming the loop', async () => {
		const badOuter = lift(() => outerSq())()
		const badHole = lift(() => holeSq(10, 2))()
		await expect(planarFace({ outer: badOuter, holes: [badHole] }).compute()).rejects.toThrow(
			/hole loop 1/
		)
		expect(() => planarFace(null as never)).toThrow(/planarFace: options/)
		expect(() => planarFace([] as never)).toThrow(/planarFace: options/)
	})

	it('computed facade rejects invalid non-array holes like the concrete form (never silently drops them)', async () => {
		for (const holes of [null, 42, 'x', {}]) {
			expect(() => planarFace({ outer: outerSq(), holes: holes as never })).toThrow(
				/planarFace: holes must be an array of loops/
			)
			await expect(planarFaceBase({ outer: outerSq(), holes: holes as never })).rejects.toThrow(
				/holes must be an array of loops/
			)
		}
		for (const bad of [null, 42, 'x', {}]) {
			expect(() => planarFace({ outer: outerSq(), holes: [bad] as never })).toThrow(
				/hole loop 1 must be an array of 3D points/
			)
			await expect(planarFaceBase({ outer: outerSq(), holes: [bad] as never })).rejects.toThrow(
				/hole loop 1 must be an array of 3D points|holes must be an array/
			)
		}
	})
})
