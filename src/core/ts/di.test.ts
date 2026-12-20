import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
	DOCUMENTED_BACKEND_PREFERENCE,
	RUNTIME_ALGORITHMS,
	TEST_ALGORITHMS,
	isDuplicateRegistrationError,
	selectBackendWinner,
} from './algorithmOrder'
import di, { DIError, register } from './di'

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

	it('first registration wins, so the earliest backend providing a capability wins', () => {
		const winner = selectBackendWinner([
			{ name: 'jscad', provides: ['union3'] },
			{ name: 'ts-csg', provides: ['union3'] },
		])
		expect(winner).toBe('jscad') // illustrates the old worker/CLI order bug

		const documented = selectBackendWinner(
			[...RUNTIME_ALGORITHMS].map((name) => ({
				name,
				provides: name === 'ts-csg' || name === 'jscad' ? ['union3'] : [],
			})),
			'union3'
		)
		expect(documented).toBe('ts-csg')
	})

	it('keeps fake test services out of the runtime order', () => {
		expect(TEST_ALGORITHMS).toEqual(['op3.tester', 'op2.tester'])
		for (const fake of TEST_ALGORITHMS) expect(RUNTIME_ALGORITHMS).not.toContain(fake)
	})

	it('every runtime consumer uses the shared order instead of a hard-coded list', () => {
		const root = join(__dirname, '../../..')
		const read = (rel: string) => readFileSync(join(root, rel), 'utf-8')

		const viteConfig = read('vite.config.ts')
		const worker = read('src/worker/vite.worker.ts')
		const cliDev = read('src/cli/commands/dev.ts')
		const cliCompile = read('src/cli/compiler.ts')

		for (const [file, source] of [
			['vite.config.ts', viteConfig],
			['src/worker/vite.worker.ts', worker],
			['src/cli/commands/dev.ts', cliDev],
		] as const) {
			expect(source, file).toMatch(/RUNTIME_ALGORITHMS/)
			expect(source, file).not.toMatch(
				/\['ecmaPoly',\s*'earcut',\s*'(?:ts-csg|jscad|clipper2|ts-extrude)'/
			)
			expect(source, file).not.toMatch(/'(?:ts-csg|jscad)',\s*'(?:clipper2|jscad|ts-csg)'/)
		}
		// CLI compile must initialize geometry services through the same policy.
		expect(cliCompile).toMatch(
			/registerOnce\(ecmaPoly,\s*earcut,\s*tsCsg,\s*clipper2,\s*tsExtrude,\s*jscad\)/
		) // static imports: no dynamic computed import (fails in esbuild bundle)
		expect(cliCompile).toMatch(/rewriteTsculptImports/) // sculpt shares the bundle DI instance
		expect(cliCompile).not.toMatch(/import\(`\.\.\/algorithms\//)
		// Worker imports the shared registrar rather than hand-listing services
		// (which previously put jscad before tsCsg).
		expect(worker).toMatch(/registerOnce\(ecmaPoly,\s*earcut,\s*tsCsg/) // shared order: ts-csg before jscad
		expect(worker).not.toMatch(/register\(ecmaPoly,\s*earcut,\s*jscad/)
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
		expect(mod.default().union3()).toBe('corrected')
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
		expect(mod.default().union3()).toBe('corrected')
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
		expect(mod.default().union3()).toBe('corrected')
	})

	it('is idempotent for a second registration and keeps the first winner', async () => {
		const mod = await freshDI()
		const wasm = { union3: () => 'wasm' as never }
		const jscad = { union3: () => 'jscad' as never }
		mod.register(wasm)
		expect(() => mod.register(jscad)).not.toThrow()
		expect(mod.default().union3()).toBe('wasm')
	})

	it('duplicate initialization does not swallow unrelated DI failures', async () => {
		const mod = await freshDI()
		mod.register({ union3: () => 'wasm' as never })
		// A second register() with invalid services must not be silently
		// accepted as "already registered": it is ignored only as a duplicate
		// of the *registration*, and the original winner still serves.
		expect(() => mod.register({ union3: () => 'other' as never })).not.toThrow()
		expect(mod.default().union3()).toBe('wasm')
		// Non-registration DI errors (e.g. unknown function) still surface.
		const algos = mod.default()
		expect(() => (algos as never as Record<string, () => unknown>).hull3()).toThrow(mod.DIError)
	})

	it('recognises only the duplicate-registration DIError', () => {
		expect(isDuplicateRegistrationError(new DIError('Registration already in progress'))).toBe(true)
		expect(isDuplicateRegistrationError(new DIError('Function x not found in service'))).toBe(false)
		expect(isDuplicateRegistrationError(new Error('Registration already in progress'))).toBe(false)
		expect(isDuplicateRegistrationError('Registration already in progress')).toBe(false)
	})

	it('throws when no registration has happened', async () => {
		vi.resetModules()
		const mod = await import('./di')
		expect(() => mod.default().union3()).toThrow(mod.DIError)
	})

	it('the shared runtime registrar tolerates a preceding register()', async () => {
		const mod = await freshDI()
		const { registerRuntimeAlgorithms } = await import('./algorithmOrder')
		// The shared registrar itself must tolerate being called after register().
		mod.register({ union3: () => 'wasm' as never })
		await expect(
			registerRuntimeAlgorithms(async () => ({ union3: () => 'jscad' as never }))
		).resolves.toBeUndefined()
		expect(mod.default().union3()).toBe('wasm')
	})

	it('a failed registration leaves no stale dependencies for a corrected retry', async () => {
		const mod = await freshDI()
		// First service is valid, second is not: nothing from the valid service
		// may be committed, or it would still win after a corrected retry.
		expect(() => mod.register({ union3: () => 'stale' as never }, null as never)).toThrow(
			mod.DIError
		)
		mod.register({ union3: () => 'corrected' as never })
		expect(mod.default().union3()).toBe('corrected')
	})

	it('an async service failure rejects pending forwarders and allows a retry', async () => {
		const mod = await freshDI()
		// clipper2-style service: a factory returning a rejecting promise.
		mod.register(async () => {
			throw new Error('wasm init failed')
		})
		// A forwarder issued while registration is pending must reject with
		// the failure, not hang or report 'No registration done/pending'.
		await expect(mod.default().union3()).rejects.toThrow('wasm init failed')
		// And the registry must be usable again afterwards.
		mod.register({ union3: () => 'wasm' as never })
		expect(mod.default().union3()).toBe('wasm')
	})

	it('an invalid first registration still raises DIError and can be retried', async () => {
		const mod = await freshDI()
		expect(() => mod.register('nope' as never)).toThrow(mod.DIError)
		// Registry was left unregistered, so a corrected retry succeeds.
		mod.register({ union3: () => 'wasm' as never })
		expect(mod.default().union3()).toBe('wasm')
	})
})
