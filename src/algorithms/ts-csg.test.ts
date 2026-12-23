import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AMesh } from '../core/types'

// Shared mock state (hoisted so vi.mock/vi.doMock factories can reach it).
const state = vi.hoisted(() => ({
	initMode: 'fail' as 'fail' | 'ok',
	initCalls: 0,
	computeThrows: false,
	jscadCalls: [] as string[],
	sentinel: { id: 'jscad-result' },
}))

function fakeCsgResult() {
	return {
		vertices: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
		faces: new Uint32Array([0, 1, 2]),
	}
}

function wasmFactory() {
	const op = () => {
		if (state.computeThrows) throw new Error('geometry exploded')
		return fakeCsgResult()
	}
	return {
		default: async () => {
			state.initCalls++
			if (state.initMode === 'fail') throw new Error('wasm init boom')
		},
		csg_union: op,
		csg_intersect: op,
		csg_subtract: op,
		csg_hull: op,
		debug_csg_union: op,
		debug_csg_subtract: op,
	}
}

function jscadFactory() {
	const record = (name: string) => () => {
		state.jscadCalls.push(name)
		return state.sentinel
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
	vi.doMock('ts-csg-wasm', wasmFactory)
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
})
