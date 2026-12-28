import { afterEach, describe, expect, it, vi } from 'vitest'
import { box } from '../core/geometries'
import type { AMesh } from '../core/types'
import { v3 } from '../core/types/builders'

// Shared mock state (hoisted so vi.mock/vi.doMock factories can reach it).
const state = vi.hoisted(() => ({
	initMode: 'fail' as 'fail' | 'ok',
	initCalls: 0,
	computeThrows: false,
	jscadCalls: [] as string[],
	jscadResult: null as unknown,
	sentinel: { id: 'jscad-result' },
	unionCalls: 0,
	subtractCalls: 0,
	hullCalls: [] as { vertices: number[]; faces: unknown }[],
	overrideResult: null as { vertices: Float32Array; faces: Uint32Array } | null,
}))

function fakeCsgResult() {
	return {
		vertices: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
		faces: new Uint32Array([0, 1, 2]),
	}
}

/**
 * WASM `MeshResult.vertices` / `.faces` are getters that clone the whole
 * array on every read (see crates/ts-csg/src/lib.rs). Build a result whose
 * getters count reads so tests can pin the number of copies per operation.
 */
function countingResult(vertices: Float32Array, faces: Uint32Array) {
	const reads = { vertices: 0, faces: 0 }
	const result = Object.defineProperties(
		{},
		{
			vertices: {
				enumerable: true,
				get() {
					reads.vertices++
					return vertices
				},
			},
			faces: {
				enumerable: true,
				get() {
					reads.faces++
					return faces
				},
			},
		}
	) as { vertices: Float32Array; faces: Uint32Array }
	return { result, reads }
}

function wasmFactory() {
	const op = () => {
		if (state.computeThrows) throw new Error('geometry exploded')
		return state.overrideResult ?? fakeCsgResult()
	}
	const unionOp = () => {
		state.unionCalls++
		return op()
	}
	const hullOp = (vertices: Float32Array, faces: Uint32Array) => {
		// Round to 6dp: values pass through Float32Array storage in the adapter.
		const rounded = Array.from(vertices, (v) => Math.round(v * 1e6) / 1e6)
		state.hullCalls.push({ vertices: rounded, faces })
		return op()
	}
	return {
		default: async () => {
			state.initCalls++
			if (state.initMode === 'fail') throw new Error('wasm init boom')
		},
		csg_union: unionOp,
		csg_intersect: op,
		csg_subtract: () => {
			state.subtractCalls++
			return op()
		},
		csg_hull: hullOp,
		debug_csg_union: op,
		debug_csg_subtract: op,
	}
}

function jscadFactory() {
	const record = (name: string) => () => {
		state.jscadCalls.push(name)
		return state.jscadResult ?? state.sentinel
	}
	return {
		default: {
			union3: record('union3'),
			intersect3: record('intersect3'),
			subtract3: record('subtract3'),
			hull3: record('hull3'),
		},
	}
}

const mesh = { verticed: [] } as unknown as AMesh

async function loadTsCsg() {
	vi.resetModules()
	vi.doMock('../../public/ts-csg-wasm/ts_csg.js', wasmFactory)
	vi.doMock('./jscad', jscadFactory)
	return (await import('./ts-csg')).default
}

/** Let the module-load pre-initialization settle. */
async function settle() {
	await new Promise((resolve) => setTimeout(resolve, 0))
}

describe('ts-csg fallback to JSCAD (fix-algorithm-fallback)', () => {
	const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

	afterEach(() => {
		warn.mockClear()
		state.initMode = 'fail'
		state.computeThrows = false
		state.initCalls = 0
		state.jscadCalls.length = 0
		state.jscadResult = null
		state.unionCalls = 0
		state.subtractCalls = 0
		state.hullCalls.length = 0
		state.overrideResult = null
	})

	it('executes booleans via JSCAD when WASM initialization fails, warning once', async () => {
		const tsCsg = await loadTsCsg()
		await settle()

		const result = await tsCsg.union3!(mesh, mesh)
		const second = await tsCsg.union3!(mesh, mesh)

		expect(result).toBe(state.sentinel)
		expect(second).toBe(state.sentinel)
		expect(state.jscadCalls).toEqual(['union3', 'union3'])
		// The failed initialization is latched, not retried on the second call.
		expect(state.initCalls).toBe(1)
		const fallbackWarnings = warn.mock.calls.filter(([msg]) =>
			String(msg).includes('falling back to JSCAD')
		)
		expect(fallbackWarnings).toHaveLength(1)
	})

	it('routes every 3D boolean to JSCAD after an init failure, still warning only once', async () => {
		const tsCsg = await loadTsCsg()
		await settle()

		await tsCsg.intersect3!(mesh, mesh)
		await tsCsg.subtract3!(mesh, mesh)
		await tsCsg.hull3!(mesh, mesh)

		expect(state.jscadCalls).toEqual(['intersect3', 'subtract3', 'hull3'])
		// Reaching hull3 through the same latched fallback does not retry init.
		expect(state.initCalls).toBe(1)
		const fallbackWarnings = warn.mock.calls.filter(([msg]) =>
			String(msg).includes('falling back to JSCAD')
		)
		expect(fallbackWarnings).toHaveLength(1)
	})

	it('runs JSCAD fallback results through cleanup and the unresolved-count diagnostic', async () => {
		// WASM init fails; JSCAD returns an open single-triangle mesh. The
		// fallback path must clean it and log unresolved counts (not return
		// it silently), exactly like a WASM boolean result.
		const p0 = v3(0, 0, 0)
		const p1 = v3(1, 0, 0)
		const p2 = v3(0, 1, 0)
		state.jscadResult = { faces: [[0, 1, 2]], vectors: [p0, p1, p2], verticed: [[p0, p1, p2]] }
		const tsCsg = await loadTsCsg()
		await settle()
		const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})
		try {
			const result: any = await tsCsg.union3!(mesh, mesh)
			expect(result).not.toBe(state.sentinel)
			expect(result.faces).toHaveLength(1)
			const messages = warn.mock.calls.map(([msg]) => String(msg)).join('\n')
			expect(messages).toContain(
				'union (JSCAD fallback) result has unresolved counts after cleanup'
			)
			expect(messages).toContain('boundaryEdges=3')
			expect(result.analyze().boundaryEdges).toBe(3)
		} finally {
			debug.mockRestore()
		}
	})

	it('uses the WASM backend and caches initialization when init succeeds', async () => {
		state.initMode = 'ok'
		const tsCsg = await loadTsCsg()
		await settle()

		const first = await tsCsg.union3!(mesh, mesh)
		const second = await tsCsg.union3!(mesh, mesh)

		expect(first).not.toBe(state.sentinel)
		expect(second).not.toBe(state.sentinel)
		expect(first.faces).toHaveLength(1)
		expect(state.jscadCalls).toEqual([])
		// Pre-init plus both calls share one initialization.
		expect(state.initCalls).toBe(1)
	})

	it('hull3 collects vertices directly and never calls the union op', async () => {
		state.initMode = 'ok'
		const tsCsg = await loadTsCsg()
		await settle()
		// Mock console.debug noise from CsgResultMesh accessors.
		const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})
		try {
			// Distinct coordinate markers per mesh so collection can be checked
			// exactly: a() spans x∈{10,11}, b() x∈{20,21}, contained c() x∈{10.5}.
			const tri = (pts: [number, number, number][]): AMesh =>
				({ verticed: [pts.map((p) => v3(p[0], p[1], p[2]))] }) as unknown as AMesh
			const a = tri([
				[10, 0, 0],
				[11, 0, 0],
				[10, 1, 0],
			])
			const b = tri([
				[20, 0, 0],
				[21, 0, 0],
				[20, 1, 0],
			])
			const contained = tri([
				[10.5, 0.1, 0],
				[10.6, 0.1, 0],
				[10.5, 0.2, 0],
			])
			// Genuinely overlapping a(): shares a's x range and extends in +y.
			const overlapping = tri([
				[10.5, 0, 0],
				[11, 0, 0],
				[10.5, 1.5, 0],
			])

			// Single mesh: one hull call, its vertices verbatim.
			await tsCsg.hull3!(a)
			expect(state.hullCalls).toHaveLength(1)
			expect(state.hullCalls[0].vertices).toEqual([10, 0, 0, 11, 0, 0, 10, 1, 0])
			expect(state.hullCalls[0].faces).toBeInstanceOf(Uint32Array)
			expect((state.hullCalls[0].faces as Uint32Array).length).toBe(0)

			// Disjoint meshes: both meshes' vertices reach WASM in one call.
			await tsCsg.hull3!(a, b)
			expect(state.hullCalls).toHaveLength(2)
			expect(state.hullCalls[1].vertices).toEqual([
				10, 0, 0, 11, 0, 0, 10, 1, 0, 20, 0, 0, 21, 0, 0, 20, 1, 0,
			])

			// Overlapping mesh: exact concatenation in argument order.
			await tsCsg.hull3!(a, overlapping)
			expect(state.hullCalls).toHaveLength(3)
			expect(state.hullCalls[2].vertices).toEqual([
				10, 0, 0, 11, 0, 0, 10, 1, 0, 10.5, 0, 0, 11, 0, 0, 10.5, 1.5, 0,
			])

			// Contained mesh: its vertices are collected verbatim too (the
			// Rust hull ignores interior points; nothing is filtered here).
			await tsCsg.hull3!(a, contained, b)
			expect(state.hullCalls).toHaveLength(4)
			expect(state.hullCalls[3].vertices).toEqual([
				10, 0, 0, 11, 0, 0, 10, 1, 0, 10.5, 0.1, 0, 10.6, 0.1, 0, 10.5, 0.2, 0, 20, 0, 0, 21, 0, 0,
				20, 1, 0,
			])

			expect(state.unionCalls).toBe(0)
			expect(state.jscadCalls).toEqual([])
		} finally {
			debug.mockRestore()
		}
	})

	it('does not mask geometry computation errors as initialization failures', async () => {
		state.initMode = 'ok'
		state.computeThrows = true
		const tsCsg = await loadTsCsg()
		await settle()

		await expect(tsCsg.union3!(mesh, mesh)).rejects.toThrow('geometry exploded')
		await expect(tsCsg.intersect3!(mesh, mesh)).rejects.toThrow('geometry exploded')
		await expect(tsCsg.subtract3!(mesh, mesh)).rejects.toThrow('geometry exploded')
		await expect(tsCsg.hull3!(mesh, mesh)).rejects.toThrow('geometry exploded')
		// Computation errors are never rerouted to JSCAD, for any operation.
		expect(state.jscadCalls).toEqual([])
		const fallbackWarnings = warn.mock.calls.filter(([msg]) =>
			String(msg).includes('falling back to JSCAD')
		)
		expect(fallbackWarnings).toHaveLength(0)
	})

	it('drops degenerate faces from boolean results before building the mesh', async () => {
		state.initMode = 'ok'
		// Face [0,1,2] is a valid triangle; face [0,1,3] is collinear
		// (vertices 0,1,3 lie on the X axis) and must not reach the result.
		state.overrideResult = {
			vertices: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 2, 0, 0]),
			faces: new Uint32Array([0, 1, 2, 0, 1, 3]),
		}
		const tsCsg = await loadTsCsg()
		await settle()
		const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})
		try {
			const result = await tsCsg.union3!(mesh, mesh)
			expect(result.faces).toEqual([[0, 1, 2]])
			// Raw faces are cleaned once, so chained operations and exports
			// never see the degenerate face either.
			expect(Array.from((result as unknown as { rawFaces: Uint32Array }).rawFaces)).toEqual([
				0, 1, 2,
			])
		} finally {
			debug.mockRestore()
		}
	})

	it('logs unresolved counts and returns the mesh for an open result instead of throwing', async () => {
		state.initMode = 'ok'
		// The mocked kernel returns a single open triangle: cleanup cannot
		// close it, so the adapter must diagnose the remaining counts and
		// hand back an analyzable mesh rather than throwing or staying silent.
		const tsCsg = await loadTsCsg()
		await settle()
		const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})
		try {
			const result: any = await tsCsg.union3!(mesh, mesh)
			expect(result.faces).toHaveLength(1)
			const messages = warn.mock.calls.map(([msg]) => String(msg)).join('\n')
			expect(messages).toContain('unresolved counts after cleanup')
			expect(messages).toContain('boundaryEdges=3')
			expect(messages).toContain('nonManifoldEdges=0')
			expect(messages).toContain('degenerateFaces=0')
			// Still analyzable by callers.
			expect(result.analyze().boundaryEdges).toBe(3)
		} finally {
			debug.mockRestore()
		}
	})

	it('accelerates a proven spanning-box subtraction into a plane cut', async () => {
		state.initMode = 'ok'
		const tsCsg = await loadTsCsg()
		await settle()
		const mod = await import('./ts-csg')
		const before = { ...mod.planarSubtractStats }
		const operand = box({ radius: 1 })
		const cutter = box([v3(-10, -10, -10), v3(10, 10, 0)])
		const result: any = await tsCsg.subtract3!(operand, cutter)
		// Bypasses general CSG entirely and keeps the side above z=0.
		expect(state.subtractCalls).toBe(0)
		expect(mod.planarSubtractStats.accelerated).toBe(before.accelerated + 1)
		expect(result.analyze().volume).toBeCloseTo(4, 6)
		expect(result.analyze().isWatertight).toBe(true)
	})

	it('accelerates only from the low face symmetrically (retains the low side)', async () => {
		state.initMode = 'ok'
		const tsCsg = await loadTsCsg()
		await settle()
		const operand = box({ radius: 1 })
		const cutter = box([v3(-10, -10, 0), v3(10, 10, 10)])
		const result: any = await tsCsg.subtract3!(operand, cutter)
		expect(state.subtractCalls).toBe(0)
		expect(result.analyze().volume).toBeCloseTo(4, 6)
		expect(Math.min(...result.vectors.map((p: any) => p.z))).toBeCloseTo(-1, 9)
		expect(Math.max(...result.vectors.map((p: any) => p.z))).toBeCloseTo(0, 9)
	})

	it('falls back to general CSG for partial coverage', async () => {
		state.initMode = 'ok'
		const tsCsg = await loadTsCsg()
		await settle()
		const operand = box({ radius: 1 })
		// Cutter does not span x: material outside its x footprint survives
		// only via the general kernel (mocked sentinel result).
		const cutter = box([v3(-0.5, -10, -10), v3(0.5, 10, 0)])
		const result = await tsCsg.subtract3!(operand, cutter)
		expect(state.subtractCalls).toBe(1)
		expect((result as any).faces).toHaveLength(1) // mocked general kernel result
	})

	it('falls back to general CSG for an impostor box (box bounds, wrong vertices)', async () => {
		state.initMode = 'ok'
		const tsCsg = await loadTsCsg()
		await settle()
		const operand = box({ radius: 1 })
		// Same axis-aligned bounds as a spanning box, but one corner pulled
		// inward: bounds alone must never prove equivalence.
		const impostor = box([v3(-10, -10, -10), v3(10, 10, 0)])
		const moved = impostor.vectors.map((p) =>
			p.x === 10 && p.y === 10 && p.z === 0 ? v3(5, 5, 0) : p
		)
		const { Mesh } = await import('../core/types/mesh')
		const cutter = new Mesh(
			impostor.faces.map((f) => [...f] as [number, number, number]),
			moved
		)
		const result = await tsCsg.subtract3!(operand, cutter)
		expect(state.subtractCalls).toBe(1)
		expect((result as any).faces).toHaveLength(1) // mocked general kernel result
	})

	it('falls back to general CSG for ambiguous (coplanar) contact', async () => {
		state.initMode = 'ok'
		const tsCsg = await loadTsCsg()
		await settle()
		const operand = box({ radius: 1 })
		// Cutting face coincides with the operand's top vertices (z=1).
		const cutter = box([v3(-10, -10, -10), v3(10, 10, 1)])
		const result = await tsCsg.subtract3!(operand, cutter)
		expect(state.subtractCalls).toBe(1)
		expect((result as any).faces).toHaveLength(1) // mocked general kernel result
	})

	it('preserves ordered multi-cutter subtraction through the accelerated dispatch', async () => {
		state.initMode = 'ok'
		const tsCsg = await loadTsCsg()
		await settle()
		const mod = await import('./ts-csg')
		const before = { ...mod.planarSubtractStats }
		let result: any = box({ radius: 2 })
		// First cutter keeps z >= 0, second keeps x >= 0.5: applied in order.
		result = await tsCsg.subtract3!(result, box([v3(-10, -10, -10), v3(10, 10, 0)]))
		result = await tsCsg.subtract3!(result, box([v3(-10, -10, -10), v3(0.5, 10, 10)]))
		expect(state.subtractCalls).toBe(0)
		expect(mod.planarSubtractStats.accelerated).toBe(before.accelerated + 2)
		// (2 - 0.5) * 4 * 2 = 12
		expect(result.analyze().volume).toBeCloseTo(12, 6)
		expect(result.analyze().isWatertight).toBe(true)
	})
})

describe('ts-csg general subtract result reads', () => {
	afterEach(() => {
		state.initMode = 'fail'
		state.overrideResult = null
		state.subtractCalls = 0
	})

	it('snapshots each WASM result array once regardless of face count', async () => {
		state.initMode = 'ok'
		const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})
		try {
			for (const faceCount of [1, 1024]) {
				const { result, reads } = countingResult(
					new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
					new Uint32Array(faceCount * 3).map((_, i) => [0, 1, 2][i % 3])
				)
				state.overrideResult = result
				const tsCsg = await loadTsCsg()
				await settle()
				const out = await tsCsg.subtract3!(mesh, mesh)
				expect(reads.vertices).toBe(1)
				expect(reads.faces).toBe(1)
				expect(out.faces).toHaveLength(faceCount)
				expect((out as unknown as { rawFaces: Uint32Array }).rawFaces.length).toBe(faceCount * 3)
			}
		} finally {
			debug.mockRestore()
		}
	})

	it('snapshots each array once on the out-of-bounds diagnostic path', async () => {
		state.initMode = 'ok'
		const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})
		const error = vi.spyOn(console, 'error').mockImplementation(() => {})
		try {
			const { result, reads } = countingResult(
				new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
				new Uint32Array([0, 1, 2, 0, 1, 99, 0, 1, 2])
			)
			state.overrideResult = result
			const tsCsg = await loadTsCsg()
			await settle()
			const out = await tsCsg.subtract3!(mesh, mesh)
			expect(reads.vertices).toBe(1)
			expect(reads.faces).toBe(1)
			expect(error).toHaveBeenCalledTimes(1)
			const message = String(error.mock.calls[0][0])
			expect(message).toContain('subtract OOB: 1/3 faces')
			expect(message).toContain('First at face 1: [0, 1, 99]')
			// The out-of-bounds face never reaches the result mesh.
			expect(out.faces).toHaveLength(2)
		} finally {
			debug.mockRestore()
			error.mockRestore()
		}
	})
})
