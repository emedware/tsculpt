import { describe, expect, it } from 'vitest'
import { lift } from './computed'
import { invalidateComputationsForParameters } from './computed/base'
import { generation, withGlobals } from './globals'
import { loftSolid } from './public'
import { square } from './shapes'
import {
	type LoftSection,
	LoftTopologyError,
	type LoftTopologySection,
	loftSolidBase,
} from './solid-loft'
import { v2, v3 } from './types/builders'
import { MeshBase } from './types/mesh'

function sq(size: number, cx = 0, cy = 0) {
	return square({ size, center: v2(cx, cy) })
}

const classic = (
	z: number,
	holes: { id: string; contour: ReturnType<typeof sq> }[] = []
): LoftSection => ({
	contour: sq(20),
	origin: v3(0, 0, z),
	xAxis: v3(1, 0, 0),
	yAxis: v3(0, 1, 0),
	holes,
})

const inletAt = (z = 0): LoftSection => ({
	contour: sq(16),
	loopId: 'inlet',
	origin: v3(0, 0, z),
	xAxis: v3(1, 0, 0),
	yAxis: v3(0, 1, 0),
	holes: [{ id: 'inlet-bore', contour: sq(4) }],
})

const outletsAt = (z = 4): LoftTopologySection => ({
	loops: [
		{ id: 'left', role: 'outer', contour: sq(8, -5, 0) },
		{ id: 'left-bore', role: 'hole', parent: 'left', contour: sq(2, -5, 0) },
		{ id: 'right', role: 'outer', contour: sq(8, 5, 0) },
		{ id: 'right-bore', role: 'hole', parent: 'right', contour: sq(2, 5, 0) },
	],
	origin: v3(0, 0, z),
	xAxis: v3(1, 0, 0),
	yAxis: v3(0, 1, 0),
})

const splitEvents = [
	{ kind: 'split' as const, pair: 0, from: 'inlet', to: ['left', 'right'] },
	{ kind: 'split' as const, pair: 0, from: 'inlet-bore', to: ['left-bore', 'right-bore'] },
]

function edgeCounts(mesh: MeshBase): Map<string, number[]> {
	const edges = new Map<string, number[]>()
	for (let fi = 0; fi < mesh.faces.length; fi++) {
		const f = mesh.faces[fi]
		for (let k = 0; k < 3; k++) {
			const a = f[k]
			const b = f[(k + 1) % 3]
			const key = a < b ? `${a}:${b}` : `${b}:${a}`
			const list = edges.get(key)
			if (list) list.push(fi)
			else edges.set(key, [fi])
		}
	}
	return edges
}

function faceComponentCount(mesh: MeshBase): number {
	const edges = edgeCounts(mesh)
	const adj: number[][] = mesh.faces.map(() => [])
	for (const faces of edges.values()) {
		for (let i = 0; i < faces.length; i++)
			for (let j = i + 1; j < faces.length; j++) {
				adj[faces[i]].push(faces[j])
				adj[faces[j]].push(faces[i])
			}
	}
	const seen = new Array(mesh.faces.length).fill(false)
	let components = 0
	for (let start = 0; start < mesh.faces.length; start++) {
		if (seen[start]) continue
		components++
		const stack = [start]
		seen[start] = true
		while (stack.length) {
			const cur = stack.pop()!
			for (const next of adj[cur]) {
				if (seen[next]) continue
				seen[next] = true
				stack.push(next)
			}
		}
	}
	return components
}

function connectedThroughHoleVertices(mesh: MeshBase): boolean {
	const near = (i: number, values: readonly number[]) =>
		values.some((value) => Math.abs(mesh.vectors[i][2] - value) < 1e-6)
	const holeVertex = (i: number) => {
		const [x, y, z] = mesh.vectors[i]
		if (Math.abs(z) < 1e-6) return Math.abs(x) <= 2 + 1e-6 && Math.abs(y) <= 2 + 1e-6
		if (Math.abs(z - 4) < 1e-6)
			return (
				(Math.abs(x + 5) <= 1 + 1e-6 && Math.abs(y) <= 1 + 1e-6) ||
				(Math.abs(x - 5) <= 1 + 1e-6 && Math.abs(y) <= 1 + 1e-6)
			)
		return false
	}
	const edges = new Map<number, Set<number>>()
	for (const f of mesh.faces)
		for (let k = 0; k < 3; k++) {
			const a = f[k]
			const b = f[(k + 1) % 3]
			if (!holeVertex(a) || !holeVertex(b)) continue
			if (!edges.has(a)) edges.set(a, new Set())
			if (!edges.has(b)) edges.set(b, new Set())
			edges.get(a)!.add(b)
			edges.get(b)!.add(a)
		}
	const starts = [...edges.keys()].filter((i) => near(i, [0]))
	const targets = [...edges.keys()].filter((i) => near(i, [4]))
	const reached = new Set<number>(starts)
	const stack = [...starts]
	while (stack.length) {
		const cur = stack.pop()!
		for (const next of edges.get(cur) ?? []) {
			if (reached.has(next)) continue
			reached.add(next)
			stack.push(next)
		}
	}
	return targets.length > 0 && targets.every((t) => reached.has(t))
}

describe('branching lofts', () => {
	it('splits one hollow inlet into two hollow outlets with connected closed manifold walls', async () => {
		const mesh = await loftSolidBase([inletAt(), outletsAt()], { events: splitEvents })
		const stats = mesh.analyze()
		expect(stats.printability).toBe('printable')
		expect(stats.isWatertight).toBe(true)
		expect(stats.isManifold).toBe(true)
		expect(stats.isConsistentOrientation).toBe(true)
		expect(stats.boundaryEdges).toBe(0)
		expect(stats.nonManifoldEdges).toBe(0)
		expect(stats.volume).toBeCloseTo(732.8, 6)
		expect(stats.vertexCount).toBe(50)
		expect(stats.faceCount).toBe(104)
		expect(faceComponentCount(mesh)).toBe(1)
		expect(connectedThroughHoleVertices(mesh)).toBe(true)
	})

	it('splits then merges consecutive junctions through shared station loops', async () => {
		const outerOnly = await loftSolidBase(
			[
				{ ...inletAt(0), holes: [] },
				{
					loops: [
						{ id: 'left', role: 'outer', contour: sq(8, -5, 0) },
						{ id: 'right', role: 'outer', contour: sq(8, 5, 0) },
					],
					origin: v3(0, 0, 4),
					xAxis: v3(1, 0, 0),
					yAxis: v3(0, 1, 0),
				},
				{ ...inletAt(8), loopId: 'outlet', holes: [] },
			],
			{
				events: [
					{ kind: 'split', pair: 0, from: 'inlet', to: ['left', 'right'] },
					{ kind: 'merge', pair: 1, from: ['left', 'right'], to: 'outlet' },
				],
			}
		)
		const outerStats = outerOnly.analyze()
		expect(outerStats.printability).toBe('printable')
		expect(outerStats.isManifold).toBe(true)
		expect(outerStats.boundaryEdges).toBe(0)
		expect(outerStats.nonManifoldEdges).toBe(0)
		expect(faceComponentCount(outerOnly)).toBe(1)

		const hollow = await loftSolidBase(
			[
				inletAt(0),
				outletsAt(4),
				{ ...inletAt(8), loopId: 'outlet', holes: [{ id: 'outlet-bore', contour: sq(4) }] },
			],
			{
				events: [
					{ kind: 'split', pair: 0, from: 'inlet', to: ['left', 'right'] },
					{ kind: 'split', pair: 0, from: 'inlet-bore', to: ['left-bore', 'right-bore'] },
					{ kind: 'merge', pair: 1, from: ['left', 'right'], to: 'outlet' },
					{ kind: 'merge', pair: 1, from: ['left-bore', 'right-bore'], to: 'outlet-bore' },
				],
			}
		)
		const hollowStats = hollow.analyze()
		expect(hollowStats.volume).toBeCloseTo(1465.6, 6)
		expect(hollowStats.printability).toBe('printable')
		expect(hollowStats.isWatertight).toBe(true)
		expect(hollowStats.isManifold).toBe(true)
		expect(hollowStats.isConsistentOrientation).toBe(true)
		expect(hollowStats.boundaryEdges).toBe(0)
		expect(hollowStats.nonManifoldEdges).toBe(0)
		expect(faceComponentCount(hollow)).toBe(1)
		expect(hollowStats.volume).toBeLessThan(outerStats.volume)
	})

	it('merges two hollow inlets into one hollow outlet', async () => {
		const mesh = await loftSolidBase([outletsAt(0), inletAt(4)], {
			events: [
				{ kind: 'merge', pair: 0, from: ['left', 'right'], to: 'inlet' },
				{ kind: 'merge', pair: 0, from: ['left-bore', 'right-bore'], to: 'inlet-bore' },
			],
		})
		const stats = mesh.analyze()
		expect(stats.printability).toBe('printable')
		expect(stats.isWatertight).toBe(true)
		expect(stats.isManifold).toBe(true)
		expect(stats.boundaryEdges).toBe(0)
		expect(stats.nonManifoldEdges).toBe(0)
		expect(stats.volume).toBeCloseTo(732.8, 6)
		expect(faceComponentCount(mesh)).toBe(1)
	})

	it('matches keyed outlets, computed loop entries and computed collections by name', async () => {
		const loops = {
			right: { contour: sq(8, 5) },
			'right-bore': { role: 'hole' as const, parent: 'right', contour: sq(2, 5) },
			left: { contour: sq(8, -5) },
			'left-bore': { role: 'hole' as const, parent: 'left', contour: sq(2, -5) },
		}
		const options = { events: splitEvents }
		const expected = await loftSolidBase([inletAt(), outletsAt()], options)
		const outlet = { ...outletsAt(), loops }
		const direct = await loftSolidBase([inletAt(), outlet], options)
		const computed = loftSolid(
			[
				inletAt(),
				{
					...outlet,
					loops: {
						...loops,
						left: { contour: lift(() => sq(8, -5))() },
						right: lift(() => loops.right)(),
					},
				},
			],
			options
		)
		const whole = loftSolid([inletAt(), { ...outlet, loops: lift(() => loops)() }], options)
		for (const result of [direct, await computed.compute(), await whole.compute()]) {
			expect(result.analyze().printability).toBe('printable')
			expect(result.analyze().volume).toBeCloseTo(expected.analyze().volume, 6)
		}
		await expect(
			loftSolidBase(
				[
					inletAt(),
					{
						...outlet,
						loops: {
							left: { ...loops.left, id: 'left' },
						} as unknown as LoftTopologySection['loops'],
					},
				],
				options
			)
		).rejects.toThrow(/loops.*left.*inline/)
	})

	it('infers event station pairs from loop ids and supports computed public inputs', async () => {
		const concrete = await loftSolidBase([inletAt(), outletsAt()], {
			events: splitEvents.map(({ kind, from, to }) => ({ kind, from, to })),
		})
		expect(concrete.analyze().printability).toBe('printable')

		const leftOuter = lift(() => sq(generation.grain * 8, -5, 0))()
		const leftBore = lift(() => sq(generation.grain * 2, -5, 0))()
		const rightOuter = lift(() => sq(generation.grain * 8, 5, 0))()
		const rightBore = lift(() => sq(generation.grain * 2, 5, 0))()
		const computedOutlets: LoftTopologySection = {
			loops: [
				{ id: 'left', role: 'outer', contour: leftOuter as never },
				{ id: 'left-bore', role: 'hole', parent: 'left', contour: leftBore as never },
				{ id: 'right', role: 'outer', contour: rightOuter as never },
				{ id: 'right-bore', role: 'hole', parent: 'right', contour: rightBore as never },
			],
			origin: v3(0, 0, 4),
			xAxis: v3(1, 0, 0),
			yAxis: v3(0, 1, 0),
		}
		const eventsComputed = lift(() => splitEvents)()
		const loft = loftSolid([inletAt(), computedOutlets], {
			events: eventsComputed as never,
		})
		const render = async (grain: number) =>
			withGlobals(
				() => {
					invalidateComputationsForParameters(loft as never, { grain })
					return loft.compute()
				},
				{ grain }
			)
		const fine = (await render(1)) as MeshBase
		const coarse = (await render(0.5)) as MeshBase
		const third = (await render(1)) as MeshBase
		expect(fine.analyze().printability).toBe('printable')
		expect(coarse.analyze().printability).toBe('printable')
		expect(fine.analyze().volume).toBeCloseTo(concrete.analyze().volume, 6)
		expect(coarse.analyze().volume).toBeLessThan(fine.analyze().volume)
		expect(third.faces).toEqual(fine.faces)
	})

	it('seals a terminated hole and a later restarted hole without connecting tunnel', async () => {
		const sections = [
			classic(0),
			classic(4, [{ id: 'a', contour: sq(4, -5, 0) }]),
			classic(8, [{ id: 'a', contour: sq(4, -5, 0) }]),
			classic(12),
			classic(16, [{ id: 'b', contour: sq(4, 5, 0) }]),
			classic(20, [{ id: 'b', contour: sq(4, 5, 0) }]),
			classic(24),
		]
		const mesh = await loftSolidBase(sections, {
			events: [
				{ kind: 'hole-start', pair: 0, loop: 'a' },
				{ kind: 'hole-stop', pair: 2, loop: 'a' },
				{ kind: 'hole-start', pair: 3, loop: 'b' },
				{ kind: 'hole-stop', pair: 5, loop: 'b' },
			],
		})
		const stats = mesh.analyze()
		expect(stats.printability).toBe('printable')
		expect(stats.isWatertight).toBe(true)
		expect(stats.isManifold).toBe(true)
		expect(stats.boundaryEdges).toBe(0)
		expect(stats.nonManifoldEdges).toBe(0)
		// Outer 20x20x24 minus two sealed 4x4x4 cavities.
		expect(stats.volume).toBeCloseTo(20 * 20 * 24 - 2 * 4 * 4 * 4, 4)
		expect(stats.faceCount).toBe(76)
		// No face bridges the two sealed cavity regions.
		for (const f of mesh.faces) {
			const p = f.map((i) => mesh.vectors[i])
			const inA = p.some(
				(v) => Math.abs(v[0] + 5) <= 2 + 1e-6 && Math.abs(v[1]) <= 2 + 1e-6 && v[2] > 0 && v[2] < 24
			)
			const inB = p.some(
				(v) => Math.abs(v[0] - 5) <= 2 + 1e-6 && Math.abs(v[1]) <= 2 + 1e-6 && v[2] > 0 && v[2] < 24
			)
			expect(inA && inB).toBe(false)
		}
	})

	it('reports invalid or unresolved topology before meshing with the event and unmatched loop', async () => {
		const expectTopologyError = async (
			sections: readonly (LoftSection | LoftTopologySection)[],
			events: readonly unknown[],
			loop: string
		) => {
			try {
				await loftSolidBase(sections, { events: events as never })
				expect.fail('expected topology error')
			} catch (e) {
				expect(e).toBeInstanceOf(LoftTopologyError)
				const err = e as LoftTopologyError
				expect(err.unmatchedLoops).toContain(loop)
				expect(err.message).toMatch(/topology event/)
				expect(err.message).toMatch(/unmatched loop/)
				expect(err.message).toContain(JSON.stringify(loop))
				expect(err.message).toMatch(/before meshing/)
			}
		}
		// Upper bore loops have no parent event ("branch has no assigned parent").
		await expectTopologyError(
			[{ ...inletAt(), holes: [] }, outletsAt()],
			[splitEvents[0]],
			'left-bore'
		)
		// Lower bore loop disappears without a matching topology event.
		await expectTopologyError([inletAt(), outletsAt()], [splitEvents[0]], 'inlet-bore')
		// Event names a loop that is absent from the station.
		await expectTopologyError(
			[inletAt(), outletsAt()],
			[{ kind: 'split', pair: 0, from: 'inlet', to: ['left', 'missing'] }],
			'missing'
		)
		// Hole appears without a hole-start event.
		await expectTopologyError(
			[classic(0), classic(4, [{ id: 'late', contour: sq(4) }])],
			[],
			'late'
		)
		// Invalid second section: loops and contour both supplied.
		await expect(
			loftSolidBase([inletAt(), { ...outletsAt(), contour: sq(8) } as never], {
				events: splitEvents,
			})
		).rejects.toThrow(/supplies both 'loops' and contour\/holes/)
	})

	it('splits non-opposite two-outlet layouts without folding hollow or outer strips', async () => {
		const upper = (withHoles: boolean): LoftTopologySection => ({
			loops: [
				{ id: 'a', role: 'outer', contour: sq(4, -5, 0) },
				...(withHoles
					? [{ id: 'a-bore', role: 'hole' as const, parent: 'a', contour: sq(1, -5, 0) }]
					: []),
				{ id: 'b', role: 'outer', contour: sq(4, 0, 5) },
				...(withHoles
					? [{ id: 'b-bore', role: 'hole' as const, parent: 'b', contour: sq(1, 0, 5) }]
					: []),
			],
			origin: v3(0, 0, 4),
			xAxis: v3(1, 0, 0),
			yAxis: v3(0, 1, 0),
		})
		const hollow = await loftSolidBase([inletAt(), upper(true)], {
			events: [
				{ kind: 'split', pair: 0, from: 'inlet', to: ['a', 'b'] },
				{ kind: 'split', pair: 0, from: 'inlet-bore', to: ['a-bore', 'b-bore'] },
			],
		})
		const hollowStats = hollow.analyze()
		expect(hollowStats.printability).toBe('printable')
		expect(hollowStats.isManifold).toBe(true)
		expect(hollowStats.isConsistentOrientation).toBe(true)
		expect(hollowStats.boundaryEdges).toBe(0)
		expect(hollowStats.nonManifoldEdges).toBe(0)
		expect(faceComponentCount(hollow)).toBe(1)

		const outer = await loftSolidBase([{ ...inletAt(), holes: [] }, upper(false)], {
			events: [{ kind: 'split', pair: 0, from: 'inlet', to: ['a', 'b'] }],
		})
		const outerStats = outer.analyze()
		expect(outerStats.printability).toBe('printable')
		expect(outerStats.isManifold).toBe(true)
		expect(outerStats.boundaryEdges).toBe(0)
		expect(outerStats.nonManifoldEdges).toBe(0)
		expect(faceComponentCount(outer)).toBe(1)
	})

	it('splits a square hub into three branches (Y junction)', async () => {
		const radius = 5
		const centers = [0, 1, 2].map((i) => {
			const angle = (i * 2 * Math.PI) / 3
			return { x: radius * Math.cos(angle), y: radius * Math.sin(angle) }
		})
		const mesh = await loftSolidBase(
			[
				{ ...inletAt(0), holes: [] },
				{
					loops: centers.map((c, i) => ({
						id: `branch-${i}`,
						role: 'outer' as const,
						contour: sq(4, c.x, c.y),
					})),
					origin: v3(0, 0, 4),
					xAxis: v3(1, 0, 0),
					yAxis: v3(0, 1, 0),
				},
			],
			{
				events: [
					{
						kind: 'split',
						pair: 0,
						from: 'inlet',
						to: ['branch-0', 'branch-1', 'branch-2'],
					},
				],
			}
		)
		const stats = mesh.analyze()
		expect(stats.printability).toBe('printable')
		expect(stats.isManifold).toBe(true)
		expect(stats.isConsistentOrientation).toBe(true)
		expect(stats.boundaryEdges).toBe(0)
		expect(stats.nonManifoldEdges).toBe(0)
		expect(faceComponentCount(mesh)).toBe(1)
	})

	it('preserves original seam-anchor indices on subdivided junction loops', async () => {
		const twoLoops = (z: number, shiftedLeft: boolean): LoftTopologySection => ({
			loops: [
				shiftedLeft
					? {
							id: 'left',
							role: 'outer',
							points: [
								{ x: -1, y: -4 },
								{ x: -1, y: 4 },
								{ x: -9, y: 4 },
								{ x: -9, y: -4 },
							],
						}
					: { id: 'left', role: 'outer', contour: sq(8, -5, 0) },
				{ id: 'right', role: 'outer', contour: sq(8, 5, 0) },
			],
			origin: v3(0, 0, z),
			xAxis: v3(1, 0, 0),
			yAxis: v3(0, 1, 0),
		})
		const mesh = await loftSolidBase(
			[{ ...inletAt(0), holes: [] }, twoLoops(4, false), twoLoops(8, true)],
			{
				events: [{ kind: 'split', pair: 0, from: 'inlet', to: ['left', 'right'] }],
				// Lower vertex 1 is the geometric corner (-1, -4); upper vertex 0
				// is the same corner after its contour order was shifted.
				anchors: [{ pair: 1, a: 1, b: 0 }],
			}
		)
		expect(mesh.analyze().printability).toBe('printable')
		const find = (x: number, y: number, z: number) =>
			mesh.vectors.findIndex(
				(v) => Math.abs(v[0] - x) < 1e-9 && Math.abs(v[1] - y) < 1e-9 && Math.abs(v[2] - z) < 1e-9
			)
		const lower = find(-1, -4, 4)
		const upper = find(-1, -4, 8)
		expect(lower).toBeGreaterThanOrEqual(0)
		expect(upper).toBeGreaterThanOrEqual(0)
		expect(mesh.faces.some((f) => f.includes(lower) && f.includes(upper))).toBe(true)
	})

	it('caps:false leaves outer ends open while retaining closed branch junctions', async () => {
		const mesh = await loftSolidBase([inletAt(), outletsAt()], {
			events: splitEvents,
			caps: false,
		})
		const stats = mesh.analyze()
		expect(stats.isManifold).toBe(true)
		expect(stats.isConsistentOrientation).toBe(true)
		expect(stats.boundaryEdges).toBeGreaterThan(0)
	})
})
