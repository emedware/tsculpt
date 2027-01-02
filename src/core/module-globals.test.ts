import { describe, expect, it } from 'vitest'
import {
	generation,
	trackGenerationReads,
	withGlobalParameters,
	withGlobalParametersRoot,
	withGlobalParametersSync,
	withGlobals,
} from './globals'
import {
	getModuleGlobalRegistration,
	globalAddressKey,
	globalReadsChanged,
	registerGlobalParameters,
	trackGlobalReads,
} from './module-globals'

describe('module globals registration and scopes', () => {
	it('checks reader-bound partial overrides at compile time', async () => {
		interface NamedGlobals {
			width: number
			nested: { enabled: boolean }
		}
		const defaults: NamedGlobals = { width: 20, nested: { enabled: false } }
		const reader = registerGlobalParameters('test/typed-review', defaults)
		expect(
			withGlobalParametersSync(reader, { nested: { enabled: true } }, () => reader.nested.enabled)
		).toBe(true)
		await withGlobalParametersRoot(reader, { width: 25 }, async () => {
			expect(reader.width).toBe(25)
		})
		// These calls are checked by check:type, never executed.
		const typeOnlyChecks = (): void => {
			// @ts-expect-error Registered numeric fields reject strings.
			void withGlobalParameters(reader, { width: 'wrong' }, () => 1)
			// @ts-expect-error Unknown fields are rejected.
			withGlobalParametersSync(reader, { typo: true }, () => 1)
			// @ts-expect-error Nested field types are preserved.
			void withGlobalParametersRoot(reader, { nested: { enabled: 1 } }, () => 1)
			// @ts-expect-error Unbound maps do not carry a registered reader's type.
			withGlobalParametersSync({ 'test/typed-review': { width: 'wrong' } }, () => 1)
		}
		void typeOnlyChecks
	})

	it('uses immutable defaults and tracks reads across scopes', async () => {
		const reader = registerGlobalParameters(
			'test/fixture-a',
			{ width: 20, enabled: false, nested: { inset: 0, mode: 'auto' } },
			{
				fields: {
					width: { default: 20, type: 'Decimal', args: [10, 40] },
					enabled: { default: false, type: 'boolean', args: [] },
					nested: {
						inset: { default: 0, type: 'Decimal', args: [0, 5] },
						mode: { default: 'auto', type: 'Union', args: ['auto', 'manual'] },
					},
				},
			}
		)
		expect(reader.width).toBe(20)
		expect(reader.enabled).toBe(false)
		expect(reader.nested.inset).toBe(0)
		expect(() => {
			;(reader as { width?: number }).width = 1
		}).toThrow()

		await withGlobalParameters(
			reader,
			{ width: 30, enabled: true, nested: { inset: 0 } },
			async () => {
				expect(reader.width).toBe(30)
				expect(reader.enabled).toBe(true)
				expect(reader.nested.inset).toBe(0)
				expect(reader.nested.mode).toBe('auto')
				const tracked = await trackGlobalReads(() => reader.width)
				expect(tracked.value).toBe(30)
				expect(
					tracked.reads.get(globalAddressKey({ module: 'test/fixture-a', path: ['width'] }))
				).toBe(30)
			}
		)

		expect(() =>
			withGlobalParametersSync(reader, { width: 5 } as never, () => reader.width)
		).toThrow(/minimum|below/i)
		expect(() =>
			withGlobalParametersSync(reader, { width: 'wide' } as never, () => reader.width)
		).toThrow(/number/i)
		expect(() =>
			withGlobalParametersSync(reader, { nope: 1 } as never, () => reader.width)
		).toThrow(/unknown global field/i)
		expect(() => withGlobalParametersSync({} as never, { x: 1 } as never, () => 1)).toThrow(
			/registered module-global reader/i
		)
		expect(() =>
			withGlobalParametersSync(reader, { enabled: false }, () => reader.enabled)
		).not.toThrow()
	})

	it('isolates independent roots and overlays nested scopes', async () => {
		const reader = registerGlobalParameters(
			'test/fixture-b',
			{ value: 1 },
			{ fields: { value: { default: 1, type: 'Integer', args: [0, 10] } } }
		)
		await withGlobalParameters(reader, { value: 2 }, async () => {
			expect(reader.value).toBe(2)
			await withGlobalParameters(reader, { value: 3 }, async () => {
				expect(reader.value).toBe(3)
			})
			expect(reader.value).toBe(2)
		})
		expect(reader.value).toBe(1)
	})

	it('treats structured module identities without a slash as globals, not generation', async () => {
		const reader = registerGlobalParameters(
			'gear-lib',
			{ toothCount: 12 },
			{ fields: { toothCount: { default: 12, type: 'Integer', args: [1, 100] } } }
		)
		await withGlobalParameters(reader, { toothCount: 30 }, async () => {
			expect(reader.toothCount).toBe(30)
		})
		expect(() =>
			withGlobalParametersSync(reader, { toothCount: 30 }, () => reader.toothCount)
		).not.toThrow()
		expect(withGlobalParametersSync(reader, { toothCount: 30 }, () => reader.toothCount)).toBe(30)
	})

	it('compares array-valued reads by value so unchanged vectors do not invalidate', async () => {
		const reader = registerGlobalParameters(
			'test/vector-global',
			{ origin: [1, 2, 3] },
			{
				fields: {
					origin: {
						default: [1, 2, 3],
						type: 'Vector3',
						args: [],
					},
				},
			}
		)
		const tracked = await trackGlobalReads(() => [...(reader.origin as number[])])
		expect(tracked.reads.size).toBe(1)
		expect(
			globalReadsChanged(tracked.reads, {
				'test/vector-global': { origin: [1, 2, 3] },
			})
		).toBe(false)
		expect(
			globalReadsChanged(tracked.reads, {
				'test/vector-global': { origin: [1, 2, 4] },
			})
		).toBe(true)
	})

	it('lets an inner synchronous overlay override an outer async scope', async () => {
		const reader = registerGlobalParameters(
			'test/overlay-order',
			{ value: 1 },
			{ fields: { value: { default: 1, type: 'Integer', args: [0, 10] } } }
		)
		await withGlobalParameters(reader, { value: 2 }, async () => {
			expect(reader.value).toBe(2)
			const inner = withGlobalParametersSync(reader, { value: 3 }, () => reader.value)
			expect(inner).toBe(3)
			expect(reader.value).toBe(2)
		})
	})

	it('replaces reloaded module revisions while retaining other same-file modules', () => {
		const first = registerGlobalParameters('test/reload-a', { a: 1 })
		registerGlobalParameters('test/reload-b', { b: 3 })
		expect(getModuleGlobalRegistration('test/reload-a')?.defaults).toEqual({ a: 1 })
		expect(getModuleGlobalRegistration('test/reload-b')?.defaults).toEqual({ b: 3 })

		// Editing/shifting the same module declaration replaces its revision.
		registerGlobalParameters('test/reload-a', { a: 2 })
		expect(getModuleGlobalRegistration('test/reload-a')?.defaults).toEqual({ a: 2 })
		expect(getModuleGlobalRegistration('test/reload-b')?.defaults).toEqual({ b: 3 })
		void first
	})

	it('generation reader participates in generation scopes and tracking', async () => {
		expect(generation.grain).toBe(0.5)
		await withGlobals(
			async () => {
				expect(generation.grain).toBe(0.25)
				const tracked = await trackGenerationReads(() => generation.grain)
				expect(tracked.value).toBe(0.25)
				expect(tracked.reads.size).toBe(1)
			},
			{ grain: 0.25 }
		)
		await withGlobalParameters(generation, { grain: 0.1 }, async () => {
			expect(generation.grain).toBe(0.1)
		})
	})
})
