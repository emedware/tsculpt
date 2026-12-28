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
	reduceCalls: [] as {
		operation: number
		operands: number
		positions: Float32Array
		indices: Uint32Array
	}[],
	rawCalls: 0,
	hullCalls: [] as { vertices: number[]; faces: unknown }[],
	reads: { diagnostics: 0, vertices: 0, faces: 0, free: 0 },
	reduction: null as {
		vertices: Float32Array
		faces: Uint32Array
		diagnostics: string
	} | null,
	rawResult: null as { vertices: Float32Array; faces: Uint32Array } | null,
	hullResult: null as { vertices: Float32Array; faces: Uint32Array } | null,
}))

function fakeCsgResult() {
	return {
		vertices: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
		faces: new Uint32Array([0, 1, 2]),
	}
}

/** Compact diagnostics JSON matching the `csg_reduce` schema. */
function fakeDiagnostics(
	overrides: {
		defects?: Partial<{
			degenerateFaces: number
			duplicateFaces: number
			boundaryEdges: number
			nonManifoldEdges: number
			orientationEdges: number
		}>
		bspTruncations?: number
		faces?: number
	} = {}
): string {
	return JSON.stringify({
		operation: 'union',
		strategy: 'grouped',
		peakTriangles: 0,
		bspTruncations: overrides.bspTruncations ?? 0,
		stepTriangles: [],
		finalTriangles: overrides.faces ?? 1,
		area: 0.5,
		signedVolume: 0,
		bounds: null,
		defects: {
			degenerateFaces: 0,
			duplicateFaces: 0,
			boundaryEdges: 0,
			nonManifoldEdges: 0,
			orientationEdges: 0,
			...overrides.defects,
		},
		repair: {
			passes: 1,
			weldedVertices: 0,
			removedDuplicateFaces: 0,
			simplifiedFaces: 0,
			rejections: [],
		},
	})
}

function fakeReduction() {
	const result = fakeCsgResult()
	return { ...result, diagnostics: fakeDiagnostics({ faces: result.faces.length / 3 }) }
}

function wasmFactory() {
	const op = () => {
		state.rawCalls++
		if (state.computeThrows) throw new Error('geometry exploded')
		return state.rawResult ?? fakeCsgResult()
	}
	const reduceOp = (
		positions: Float32Array,
		indices: Uint32Array,
		offsets: Uint32Array,
		operation: number
	) => {
		state.reduceCalls.push({ operation, operands: offsets.length - 1, positions, indices })
		if (state.computeThrows) throw new Error('geometry exploded')
		const reduction = state.reduction ?? fakeReduction()
		return {
			take_diagnostics() {
				state.reads.diagnostics++
				return reduction.diagnostics
			},
			take_vertices() {
				state.reads.vertices++
				return reduction.vertices
			},
			take_faces() {
				state.reads.faces++
				return reduction.faces
			},
			free() {
				state.reads.free++
			},
		}
	}
	const hullOp = (vertices: Float32Array, faces: Uint32Array) => {
		// Round to 6dp: values pass through Float32Array storage in the adapter.
		const rounded = Array.from(vertices, (v) => Math.round(v * 1e6) / 1e6)
		state.hullCalls.push({ vertices: rounded, faces })
		if (state.computeThrows) throw new Error('geometry exploded')
		return state.hullResult ?? fakeCsgResult()
	}
	return {
		default: async () => {
			state.initCalls++
			if (state.initMode === 'fail') throw new Error('wasm init boom')
		},
		csg_reduce: reduceOp,
		csg_union: op,
		csg_intersect: op,
		csg_subtract: op,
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
		state.reduceCalls.length = 0
		state.rawCalls = 0
		state.hullCalls.length = 0
		state.reads = { diagnostics: 0, vertices: 0, faces: 0, free: 0 }
		state.reduction = null
		state.rawResult = null
		state.hullResult = null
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

			expect(state.reduceCalls).toHaveLength(0)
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

	it('packs multi-operand booleans into one production call and reads each buffer once', async () => {
		state.initMode = 'ok'
		const tsCsg = await loadTsCsg()
		await settle()
		const tri = (x: number): AMesh =>
			({
				verticed: [[v3(x, 0, 0), v3(x + 1, 0, 0), v3(x, 1, 0)]],
			}) as unknown as AMesh
		const a = tri(0)
		const b = tri(2)
		const c = tri(4)

		// union3: one call carrying all three operands, operation code 0.
		await tsCsg.union3!(a, b, c)
		expect(state.reduceCalls).toHaveLength(1)
		expect(state.reduceCalls[0].operation).toBe(0)
		expect(state.reduceCalls[0].operands).toBe(3)
		// 3 operands x 3 vertices; indices rebased per operand.
		expect(Array.from(state.reduceCalls[0].positions)).toEqual([
			0, 0, 0, 1, 0, 0, 0, 1, 0, 2, 0, 0, 3, 0, 0, 2, 1, 0, 4, 0, 0, 5, 0, 0, 4, 1, 0,
		])
		expect(Array.from(state.reduceCalls[0].indices)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8])
		expect(state.reads).toEqual({ diagnostics: 1, vertices: 1, faces: 1, free: 1 })
		expect(state.rawCalls).toBe(0)

		// intersect3: operation code 1; single mesh is returned unchanged.
		await tsCsg.intersect3!(a, b)
		expect(state.reduceCalls[1].operation).toBe(1)
		expect(state.reduceCalls[1].operands).toBe(2)
		expect(await tsCsg.intersect3!(a)).toBe(a)
		expect(state.reduceCalls).toHaveLength(2)

		// generalSubtract3: operation code 2, order preserved (a then b).
		const mod = await import('./ts-csg')
		const generalBefore = mod.generalSubtractStats.calls
		await mod.generalSubtract3(a, b)
		expect(state.reduceCalls[2].operation).toBe(2)
		expect(state.reduceCalls[2].operands).toBe(2)
		expect(Array.from(state.reduceCalls[2].positions)).toEqual([
			0, 0, 0, 1, 0, 0, 0, 1, 0, 2, 0, 0, 3, 0, 0, 2, 1, 0,
		])
		expect(Array.from(state.reduceCalls[2].indices)).toEqual([0, 1, 2, 3, 4, 5])
		expect(mod.generalSubtractStats.calls).toBe(generalBefore + 1)
		expect(state.reads).toEqual({ diagnostics: 3, vertices: 3, faces: 3, free: 3 })
	})

	it('returns the Rust-cleaned buffers unchanged without running TypeScript cleanup', async () => {
		state.initMode = 'ok'
		// Face [0,1,2] is a valid triangle; face [0,1,3] is collinear. Rust
		// owns cleanup on this path, so the adapter must not filter it again
		// (nor re-weld/re-merge the buffers): the result is what WASM returned.
		state.reduction = {
			vertices: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 2, 0, 0]),
			faces: new Uint32Array([0, 1, 2, 0, 1, 3]),
			diagnostics: fakeDiagnostics({ faces: 2 }),
		}
		const tsCsg = await loadTsCsg()
		await settle()
		const result = await tsCsg.union3!(mesh, mesh)
		expect(result.faces).toEqual([
			[0, 1, 2],
			[0, 1, 3],
		])
		expect(Array.from((result as unknown as { rawFaces: Uint32Array }).rawFaces)).toEqual([
			0, 1, 2, 0, 1, 3,
		])
		expect(state.reads).toEqual({ diagnostics: 1, vertices: 1, faces: 1, free: 1 })
	})

	it('logs unresolved counts from the Rust diagnostics and returns the mesh instead of throwing', async () => {
		state.initMode = 'ok'
		// Rust reports an open result in its diagnostics: the adapter must
		// surface the same warning and hand back an analyzable mesh.
		state.reduction = {
			vertices: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
			faces: new Uint32Array([0, 1, 2]),
			diagnostics: fakeDiagnostics({ faces: 1, defects: { boundaryEdges: 3 } }),
		}
		const tsCsg = await loadTsCsg()
		await settle()
		const result: any = await tsCsg.union3!(mesh, mesh)
		expect(result.faces).toHaveLength(1)
		const messages = warn.mock.calls.map(([msg]) => String(msg)).join('\n')
		expect(messages).toContain('Rust cleanup left unresolved defects')
		expect(messages).toContain('unresolved counts after cleanup')
		expect(messages).toContain('boundaryEdges=3')
		expect(messages).toContain('nonManifoldEdges=0')
		expect(messages).toContain('degenerateFaces=0')
		expect(messages).not.toContain('BSP subtree')
		// Still analyzable by callers.
		expect(result.analyze().boundaryEdges).toBe(3)
	})

	it('returns the Rust result with a warning instead of recomputing when diagnostics report defects', async () => {
		state.initMode = 'ok'
		// Rust left a duplicate face (diagnostics report it). The adapter must
		// keep the single packed result, report the unresolved counts and never
		// recompute through the pairwise kernels or TypeScript cleanup.
		state.reduction = {
			vertices: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]),
			faces: new Uint32Array([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3, 0, 2, 1]),
			diagnostics: fakeDiagnostics({
				faces: 5,
				defects: { duplicateFaces: 1, nonManifoldEdges: 6 },
			}),
		}
		const tsCsg = await loadTsCsg()
		await settle()
		const result: any = await tsCsg.union3!(mesh, mesh)
		expect(result.faces).toHaveLength(5)
		const messages = warn.mock.calls.map(([msg]) => String(msg)).join('\n')
		expect(messages).toContain('Rust cleanup left unresolved defects')
		expect(messages).toContain('returning mesh with unresolved counts after cleanup')
		expect(messages).toContain('duplicateFaces=1')
		expect(state.reduceCalls).toHaveLength(1)
		expect(state.rawCalls).toBe(0)
		expect(state.reads).toEqual({ diagnostics: 1, vertices: 1, faces: 1, free: 1 })
	})

	it('rejects a result when the Rust diagnostics report a BSP depth-cap truncation', async () => {
		state.initMode = 'ok'
		state.reduction = {
			vertices: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
			faces: new Uint32Array([0, 1, 2]),
			diagnostics: fakeDiagnostics({ faces: 1, bspTruncations: 2 }),
		}
		const tsCsg = await loadTsCsg()
		await settle()
		await expect(tsCsg.union3!(mesh, mesh)).rejects.toThrow(
			'BSP depth cap truncated 2 subtree(s); result rejected'
		)
		expect(state.reduceCalls).toHaveLength(1)
		expect(state.rawCalls).toBe(0)
		expect(state.reads).toEqual({ diagnostics: 1, vertices: 1, faces: 1, free: 1 })
		expect(warn.mock.calls.map(([msg]) => String(msg)).join('\n')).not.toContain(
			'unresolved counts'
		)
	})

	it('routes a proven spanning-box subtraction through one packed Rust call', async () => {
		state.initMode = 'ok'
		const tsCsg = await loadTsCsg()
		await settle()
		const mod = await import('./ts-csg')
		const before = { ...mod.planarSubtractStats }
		const generalBefore = mod.generalSubtractStats.calls
		const operand = box({ radius: 1 })
		const cutter = box([v3(-10, -10, -10), v3(10, 10, 0)])
		const result: any = await tsCsg.subtract3!(operand, cutter)
		// The planar cut itself runs inside the single packed compute call.
		expect(state.reduceCalls).toHaveLength(1)
		expect(state.reduceCalls[0].operation).toBe(2)
		expect(state.reduceCalls[0].operands).toBe(2)
		expect(state.rawCalls).toBe(0)
		expect(mod.planarSubtractStats.accelerated).toBe(before.accelerated + 1)
		expect(mod.generalSubtractStats.calls).toBe(generalBefore)
		expect(result.faces).toHaveLength(1) // mocked packed reduction result
	})

	it('recognizes a low-face spanning cut symmetrically through the packed call', async () => {
		state.initMode = 'ok'
		const tsCsg = await loadTsCsg()
		await settle()
		const mod = await import('./ts-csg')
		const before = { ...mod.planarSubtractStats }
		const operand = box({ radius: 1 })
		const cutter = box([v3(-10, -10, 0), v3(10, 10, 10)])
		await tsCsg.subtract3!(operand, cutter)
		expect(state.reduceCalls).toHaveLength(1)
		expect(state.reduceCalls[0].operation).toBe(2)
		expect(mod.planarSubtractStats.accelerated).toBe(before.accelerated + 1)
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
		expect(state.reduceCalls).toHaveLength(1)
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
		expect(state.reduceCalls).toHaveLength(1)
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
		expect(state.reduceCalls).toHaveLength(1)
		expect((result as any).faces).toHaveLength(1) // mocked general kernel result
	})

	it('preserves ordered multi-cutter subtraction through the packed call', async () => {
		state.initMode = 'ok'
		const tsCsg = await loadTsCsg()
		await settle()
		const mod = await import('./ts-csg')
		const before = { ...mod.planarSubtractStats }
		let result: any = box({ radius: 2 })
		// First cutter keeps z >= 0, second keeps x >= 0.5: applied in order.
		result = await tsCsg.subtract3!(result, box([v3(-10, -10, -10), v3(10, 10, 0)]))
		result = await tsCsg.subtract3!(result, box([v3(-10, -10, -10), v3(0.5, 10, 10)]))
		expect(state.reduceCalls).toHaveLength(2)
		expect(state.reduceCalls.every((call) => call.operation === 2)).toBe(true)
		expect(state.rawCalls).toBe(0)
		expect(mod.planarSubtractStats.accelerated).toBe(before.accelerated + 2)
		expect(result.faces).toHaveLength(1) // mocked packed reduction result
	})
})

describe('ts-csg packed result reads and release', () => {
	afterEach(() => {
		state.initMode = 'fail'
		state.reduction = null
		state.reduceCalls.length = 0
		state.reads = { diagnostics: 0, vertices: 0, faces: 0, free: 0 }
	})

	it('reads each result buffer once and frees the handle regardless of face count', async () => {
		state.initMode = 'ok'
		for (const faceCount of [1, 1024]) {
			state.reduction = {
				vertices: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
				faces: new Uint32Array(faceCount * 3).map((_, i) => [0, 1, 2][i % 3]),
				diagnostics: fakeDiagnostics({ faces: faceCount }),
			}
			state.reads = { diagnostics: 0, vertices: 0, faces: 0, free: 0 }
			const tsCsg = await loadTsCsg()
			await settle()
			const out = await tsCsg.subtract3!(mesh, mesh)
			expect(state.reads).toEqual({ diagnostics: 1, vertices: 1, faces: 1, free: 1 })
			expect(out.faces).toHaveLength(faceCount)
			expect((out as unknown as { rawFaces: Uint32Array }).rawFaces.length).toBe(faceCount * 3)
		}
	})

	it('frees the result handle when the diagnostics cannot be parsed', async () => {
		state.initMode = 'ok'
		state.reduction = {
			vertices: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
			faces: new Uint32Array([0, 1, 2]),
			diagnostics: 'not json',
		}
		const tsCsg = await loadTsCsg()
		await settle()
		await expect(tsCsg.subtract3!(mesh, mesh)).rejects.toThrow()
		expect(state.reads.free).toBe(1)
		expect(state.reads.vertices).toBe(1)
		expect(state.reads.faces).toBe(1)
	})
})
