import { describe, expect, it } from 'vitest'
import {
	defaultGlobals,
	generation,
	globalsConfig,
	resetGenerationForTests,
	setGenerationForTests,
	trackGenerationReads,
	withGlobals,
	withGlobalsRoot,
} from './globals'

const tick = async () => {
	await Promise.resolve()
	await Promise.resolve()
}

describe('generation globals', () => {
	it('exposes registered config metadata and immutable defaults', () => {
		expect(globalsConfig.maxEdgeLength).toMatchObject({
			default: 0,
			type: 'Decimal',
			args: [0, 100],
		})
		expect(defaultGlobals).toEqual({
			grain: 0.5,
			maxEdgeLength: 0,
			tolerance: 0,
			angleTolerance: 0,
			minEdgeLength: 0,
		})
		expect(generation.grain).toBe(0.5)
	})

	it('scopes overrides, restores after success/throw, and is invisible outside', async () => {
		const inside = await withGlobals(
			async () => {
				expect(generation.grain).toBe(0.25)
				expect(generation.maxEdgeLength).toBe(0.5)
				await Promise.resolve()
				return generation.grain
			},
			{ grain: 0.25, maxEdgeLength: 0.5 }
		)
		expect(inside).toBe(0.25)
		expect(generation.grain).toBe(0.5)
		expect(generation.maxEdgeLength).toBe(0)
		await expect(
			withGlobals(
				() => {
					throw new Error('boom')
				},
				{ grain: 0.25 }
			)
		).rejects.toThrow('boom')
	})

	it('nested public scopes overlay and restore the enclosing values', async () => {
		const seen: number[] = []
		await withGlobals(
			async () => {
				seen.push(generation.maxEdgeLength)
				await withGlobals(
					async () => {
						seen.push(generation.maxEdgeLength)
						await withGlobals(
							() => {
								seen.push(generation.maxEdgeLength)
								seen.push(generation.tolerance)
							},
							{ tolerance: 0.05 }
						)
						seen.push(generation.maxEdgeLength)
					},
					{ maxEdgeLength: 0.25 }
				)
				seen.push(generation.maxEdgeLength)
			},
			{ maxEdgeLength: 0.5 }
		)
		expect(seen).toEqual([0.5, 0.25, 0.25, 0.05, 0.25, 0.5])
	})

	it('serializes independent roots and allows nested scopes within a root', async () => {
		const events: string[] = []
		let release!: () => void
		const gate = new Promise<void>((resolve) => {
			release = resolve
		})
		let started!: () => void
		const isStarted = new Promise<void>((resolve) => {
			started = resolve
		})
		const first = withGlobalsRoot(
			async () => {
				events.push(`root1:${generation.maxEdgeLength}`)
				const inner = await withGlobals(
					async () => {
						events.push(`inner:${generation.maxEdgeLength}`)
						return generation.maxEdgeLength
					},
					{ maxEdgeLength: 0.25 }
				)
				events.push(`root1-restored:${generation.maxEdgeLength}`)
				started()
				await gate
				return inner
			},
			{ maxEdgeLength: 0.5 }
		)
		await isStarted
		const second = withGlobalsRoot(
			async () => {
				events.push(`root2:${generation.maxEdgeLength}`)
				return generation.maxEdgeLength
			},
			{ maxEdgeLength: 0.75 }
		)
		await tick()
		expect(events).toEqual(['root1:0.5', 'inner:0.25', 'root1-restored:0.5'])
		release()
		expect(await first).toBe(0.25)
		expect(await second).toBe(0.75)
		expect(events).toEqual(['root1:0.5', 'inner:0.25', 'root1-restored:0.5', 'root2:0.75'])
	})

	it('serializes sibling nested scopes under the same parent', async () => {
		const events: string[] = []
		let release!: () => void
		const gate = new Promise<void>((resolve) => {
			release = resolve
		})
		let started!: () => void
		const isStarted = new Promise<void>((resolve) => {
			started = resolve
		})
		const result = await withGlobals(
			async () => {
				events.push(`outer:${generation.maxEdgeLength}`)
				const first = withGlobals(
					async () => {
						events.push(`first:${generation.maxEdgeLength}`)
						started()
						await gate
						events.push(`first-end:${generation.maxEdgeLength}`)
						return generation.maxEdgeLength
					},
					{ maxEdgeLength: 0.1 }
				)
				await isStarted
				const second = withGlobals(
					async () => {
						events.push(`second:${generation.maxEdgeLength}`)
						await Promise.resolve()
						return generation.maxEdgeLength
					},
					{ maxEdgeLength: 0.2 }
				)
				await tick()
				expect(events).toEqual(['outer:0.5', 'first:0.1'])
				release()
				const values = await Promise.all([first, second])
				events.push(`outer-restored:${generation.maxEdgeLength}`)
				return values
			},
			{ maxEdgeLength: 0.5 }
		)
		expect(result).toEqual([0.1, 0.2])
		expect(events).toEqual([
			'outer:0.5',
			'first:0.1',
			'first-end:0.1',
			'second:0.2',
			'outer-restored:0.5',
		])
	})

	it('attributes tracked reads per serialized scope with structured keys', async () => {
		let release!: () => void
		const gate = new Promise<void>((resolve) => {
			release = resolve
		})
		const first = withGlobals(
			() =>
				trackGenerationReads(async () => {
					void generation.maxEdgeLength
					await gate
					void generation.maxEdgeLength
				}),
			{ maxEdgeLength: 0.1 }
		)
		await tick()
		const second = withGlobals(
			() =>
				trackGenerationReads(async () => {
					await Promise.resolve()
					void generation.maxEdgeLength
				}),
			{ maxEdgeLength: 0.5 }
		)
		release()
		const [a, b] = await Promise.all([first, second])
		expect([...a.reads.values()]).toEqual([0.1])
		expect([...b.reads.values()]).toEqual([0.5])
	})

	it('supports browser fallback mode with nested overlays and serialization', async () => {
		const previous = (globalThis as any).__TSCULPT_FORCE_GLOBALS_FALLBACK__
		;(globalThis as any).__TSCULPT_FORCE_GLOBALS_FALLBACK__ = true
		try {
			const nested = await withGlobals(
				async () => {
					const inner = await withGlobals(async () => generation.maxEdgeLength, {
						maxEdgeLength: 0.25,
					})
					return [generation.maxEdgeLength, inner]
				},
				{ maxEdgeLength: 0.5 }
			)
			expect(nested).toEqual([0.5, 0.25])
			await expect(
				withGlobals(
					() => {
						throw new Error('fallback boom')
					},
					{ maxEdgeLength: 0.4 }
				)
			).rejects.toThrow('fallback boom')
			expect(generation.maxEdgeLength).toBe(0)
		} finally {
			;(globalThis as any).__TSCULPT_FORCE_GLOBALS_FALLBACK__ = previous
		}
	})

	it('validates bounds/types/unknown fields and supports test overrides reset', async () => {
		await expect(withGlobals(() => 1, { grain: 100 } as never)).rejects.toThrow(
			/exceeds the declared maximum/
		)
		await expect(withGlobals(() => 1, { bogus: 1 } as never)).rejects.toThrow(
			/unknown global field/
		)
		setGenerationForTests({ grain: 2 })
		expect(generation.grain).toBe(2)
		resetGenerationForTests()
		expect(generation.grain).toBe(0.5)
	})
})
