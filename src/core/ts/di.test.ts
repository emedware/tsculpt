import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { algorithmModules } from '../../algorithms/registry'
import {
	DOCUMENTED_BACKEND_PREFERENCE,
	RUNTIME_ALGORITHMS,
	TEST_ALGORITHMS,
} from './algorithmOrder'
// Registration is process-global in di.ts and cannot be reset, so each test
// that needs a functioning registry runs in its own module instance.
function freshDI() {
	vi.resetModules()
	return import('./di')
}

describe('documented backend preference (algorithm-selection)', () => {
	it('prefers the ts-csg WASM backend over JSCAD for equivalent 3D capabilities', () => {
		expect(DOCUMENTED_BACKEND_PREFERENCE).toContain('ts-csg')
		expect(DOCUMENTED_BACKEND_PREFERENCE).toContain('jscad')
		expect(DOCUMENTED_BACKEND_PREFERENCE.indexOf('ts-csg')).toBeLessThan(
			DOCUMENTED_BACKEND_PREFERENCE.indexOf('jscad')
		)
	})

	it('the runtime order is exactly the documented preference', () => {
		expect(RUNTIME_ALGORITHMS).toEqual(DOCUMENTED_BACKEND_PREFERENCE)
	})

	it('the module registry provides exactly the runtime order, and ts-csg wins union3', () => {
		expect(Object.keys(algorithmModules).sort()).toEqual([...RUNTIME_ALGORITHMS].sort())
		const declares = (name: string) => Object.keys(algorithmModules[name as never] as object)
		// Both equivalent 3D backends provide the capability the spec compares.
		expect(declares('ts-csg')).toContain('union3')
		expect(declares('jscad')).toContain('union3')
		// First-wins: the earliest backend declaring the capability is the winner.
		const winner = RUNTIME_ALGORITHMS.find((name) => {
			const service = algorithmModules[name] as object
			return 'union3' in service
		})
		expect(winner).toBe('ts-csg')
	})

	it('keeps fake test services out of the runtime order', () => {
		expect(TEST_ALGORITHMS).toEqual(['op3.tester', 'op2.tester'])
		for (const fake of TEST_ALGORITHMS) expect(RUNTIME_ALGORITHMS).not.toContain(fake)
	})

	it('every runtime entry point registers through the shared order, not a hard-coded list', () => {
		const root = join(__dirname, '../../..')
		const read = (rel: string) => readFileSync(join(root, rel), 'utf-8')

		// Browser and CLI dev hand the order to the Vite DI plugin.
		for (const file of ['vite.config.ts', 'src/cli/commands/dev.ts']) {
			const source = read(file)
			expect(source, file).toMatch(/RUNTIME_ALGORITHMS/)
			expect(source, file).not.toMatch(
				/\['ecmaPoly',\s*'earcut',\s*'(?:ts-csg|jscad|clipper2|ts-extrude)'/
			)
		}
		// Worker and bundled CLI iterate the shared order over the registry; a
		// positional register() call here is what previously put jscad first.
		for (const file of ['src/worker/vite.worker.ts', 'src/cli/compiler.ts']) {
			const source = read(file)
			expect(source, file).toMatch(/registerRuntimeAlgorithms\(algorithmModules\)/)
			expect(source, file).not.toMatch(
				/register(?:Once)?\(\s*(?:ecmaPoly|earcut|tsCsg|clipper2|tsExtrude|jscad)/
			)
		}
	})
})

describe('register() duplicate initialization', () => {
	it('allows a retry after a service factory throws synchronously', async () => {
		const mod = await freshDI()
		expect(() =>
			mod.register(() => {
				throw new Error('factory failed')
			})
		).toThrow('factory failed')
		mod.register({ union3: () => 'corrected' as never })
		expect((mod.default() as unknown as { union3: () => unknown }).union3()).toBe('corrected')
	})

	it('does not swallow factory DI errors mentioning already', async () => {
		const mod = await freshDI()
		const { registerOnce } = await import('./algorithmOrder')
		const error = new mod.DIError('Resource already disposed')
		expect(() =>
			registerOnce(() => {
				throw error
			})
		).toThrow(error)
		mod.register({ union3: () => 'corrected' as never })
		expect((mod.default() as unknown as { union3: () => unknown }).union3()).toBe('corrected')
	})

	it('does not commit services if reading a later service throws', async () => {
		const mod = await freshDI()
		const broken = {
			get hull3(): never {
				throw new Error('service failed')
			},
		}
		expect(() => mod.register({ union3: () => 'stale' as never }, broken)).toThrow('service failed')
		mod.register({ union3: () => 'corrected' as never })
		expect((mod.default() as unknown as { union3: () => unknown }).union3()).toBe('corrected')
	})

	it('is idempotent for a second registration and keeps the first winner', async () => {
		const mod = await freshDI()
		const wasm = { union3: () => 'wasm' as never }
		const jscad = { union3: () => 'jscad' as never }
		mod.register(wasm)
		expect(() => mod.register(jscad)).not.toThrow()
		expect((mod.default() as unknown as { union3: () => unknown }).union3()).toBe('wasm')
	})

	it('duplicate initialization does not swallow unrelated DI failures', async () => {
		const mod = await freshDI()
		mod.register({ union3: () => 'wasm' as never })
		// A second register() with invalid services must not be silently
		// accepted as "already registered": it is ignored only as a duplicate
		// of the *registration*, and the original winner still serves.
		expect(() => mod.register({ union3: () => 'other' as never })).not.toThrow()
		expect((mod.default() as unknown as { union3: () => unknown }).union3()).toBe('wasm')
		// Non-registration DI errors (e.g. unknown function) still surface.
		const algos = mod.default()
		expect(() => (algos as never as Record<string, () => unknown>).hull3()).toThrow(mod.DIError)
	})

	it('throws when no registration has happened', async () => {
		vi.resetModules()
		const mod = await import('./di')
		expect(() => (mod.default() as unknown as { union3: () => unknown }).union3()).toThrow(
			mod.DIError
		)
	})

	it('the shared registrar tolerates a preceding register() and stays idempotent', async () => {
		const mod = await freshDI()
		const { registerRuntimeAlgorithms } = await import('./algorithmOrder')
		// The shared registrar itself must tolerate being called after register().
		mod.register({ union3: () => 'wasm' as never })
		const modules = Object.fromEntries(
			RUNTIME_ALGORITHMS.map((name) => [name, { union3: () => 'jscad' as never }])
		) as never
		expect(() => registerRuntimeAlgorithms(modules)).not.toThrow()
		expect(() => registerRuntimeAlgorithms(modules)).not.toThrow()
		expect((mod.default() as unknown as { union3: () => unknown }).union3()).toBe('wasm')
	})

	it('refuses a runtime order naming a backend with no module', async () => {
		const mod = await freshDI()
		const { registerRuntimeAlgorithms } = await import('./algorithmOrder')
		const partial = { ecmaPoly: { union3: () => 'wasm' as never } } as never
		expect(() => registerRuntimeAlgorithms(partial)).toThrow(mod.DIError)
		expect(() => registerRuntimeAlgorithms(partial)).toThrow(/earcut/)
	})

	it('a failed registration leaves no stale dependencies for a corrected retry', async () => {
		const mod = await freshDI()
		// First service is valid, second is not: nothing from the valid service
		// may be committed, or it would still win after a corrected retry.
		expect(() => mod.register({ union3: () => 'stale' as never }, null as never)).toThrow(
			mod.DIError
		)
		mod.register({ union3: () => 'corrected' as never })
		expect((mod.default() as unknown as { union3: () => unknown }).union3()).toBe('corrected')
	})

	it('an async service failure rejects pending forwarders and allows a retry', async () => {
		const mod = await freshDI()
		// clipper2-style service: a factory returning a rejecting promise.
		mod.register(async () => {
			throw new Error('wasm init failed')
		})
		// A forwarder issued while registration is pending must reject with
		// the failure, not hang or report 'No registration done/pending'.
		await expect((mod.default() as unknown as { union3: () => unknown }).union3()).rejects.toThrow(
			'wasm init failed'
		)
		// And the registry must be usable again afterwards.
		mod.register({ union3: () => 'wasm' as never })
		expect((mod.default() as unknown as { union3: () => unknown }).union3()).toBe('wasm')
	})

	it('an invalid first registration still raises DIError and can be retried', async () => {
		const mod = await freshDI()
		expect(() => mod.register('nope' as never)).toThrow(mod.DIError)
		// Registry was left unregistered, so a corrected retry succeeds.
		mod.register({ union3: () => 'wasm' as never })
		expect((mod.default() as unknown as { union3: () => unknown }).union3()).toBe('wasm')
	})

	it('a duplicate register() while pending is a no-op and keeps the first winner', async () => {
		const mod = await freshDI()
		let resolvePending!: (service: { union3: () => never }) => void
		const pending = new Promise<{ union3: () => never }>((resolve) => {
			resolvePending = resolve
		})
		mod.register(pending as never)
		expect(() => mod.register({ union3: () => 'second' as never })).not.toThrow()
		resolvePending({ union3: () => 'first' as never })
		await expect((mod.default() as unknown as { union3: () => unknown }).union3()).resolves.toBe(
			'first'
		)
	})

	it('an async resolved invalid service resets registration and can be retried', async () => {
		const mod = await freshDI()
		mod.register(Promise.resolve(null as never))
		// A forwarder issued while registration is pending sees the validation error.
		await expect((mod.default() as unknown as { union3: () => unknown }).union3()).rejects.toThrow(
			mod.DIError
		)
		mod.register({ union3: () => 'corrected' as never })
		expect((mod.default() as unknown as { union3: () => unknown }).union3()).toBe('corrected')
	})

	it('does not leave an unhandled rejection when a later factory throws', async () => {
		const mod = await freshDI()
		const rejected = Promise.reject(new Error('async init failed'))
		expect(() =>
			mod.register(rejected as never, () => {
				throw new Error('factory failed')
			})
		).toThrow('factory failed')
		mod.register({ union3: () => 'corrected' as never })
		expect((mod.default() as unknown as { union3: () => unknown }).union3()).toBe('corrected')
	})
})
