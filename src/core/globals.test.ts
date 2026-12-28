import { describe, expect, it } from 'vitest'
import {
	defaultGlobals,
	generation,
	globalsConfig,
	trackGenerationReads,
	withGlobals,
	withGlobalsRoot,
} from './globals'

describe('control parameters (maxEdgeLength)', () => {
	it('exposes maxEdgeLength in config with Decimal bounds compatible with Parameter.vue', () => {
		expect(globalsConfig.maxEdgeLength).toEqual({ default: 0, type: 'Decimal', args: [0, 100] })
		expect(defaultGlobals.maxEdgeLength).toBe(0)
	})

	it('scopes maxEdgeLength through withGlobals and restores the previous value', async () => {
		const previous = generation.maxEdgeLength
		const inside = await withGlobals(() => generation.maxEdgeLength, {
			grain: 0.5,
			maxEdgeLength: 0.25,
		})
		expect(inside).toBe(0.25)
		expect(generation.maxEdgeLength).toBe(previous)
	})

	it('merges partial overrides over existing globals and restores them afterwards', async () => {
		const previous = { ...generation }
		const inside = await withGlobals(
			() => ({ grain: generation.grain, maxEdgeLength: generation.maxEdgeLength }),
			{ maxEdgeLength: 0.25 }
		)
		expect(inside).toEqual({ grain: previous.grain, maxEdgeLength: 0.25 })
		expect(generation).toEqual(previous)
	})

	it('keeps maxEdgeLength when only grain is overridden', async () => {
		const previous = { ...generation }
		const inside = await withGlobals(
			() => ({ grain: generation.grain, maxEdgeLength: generation.maxEdgeLength }),
			{ grain: 0.125 }
		)
		expect(inside).toEqual({ grain: 0.125, maxEdgeLength: previous.maxEdgeLength })
		expect(generation).toEqual(previous)
	})

	it('restores globals when the scoped function throws', async () => {
		const previous = { ...generation }
		await expect(
			withGlobals(
				() => {
					throw new Error('boom')
				},
				{ maxEdgeLength: 0.25 }
			)
		).rejects.toThrow('boom')
		expect(generation).toEqual(previous)
	})

	it('runs nested scopes reentrantly inside an outer (worker-style) scope without deadlocking', async () => {
		// Mirrors the preview worker: render() already wraps evaluation in
		// withGlobals(...viewer parameters), and a sculpt evaluated inside it
		// may scope its own overrides with a nested withGlobals call. The
		// inner call must merge over the outer values and restore them on
		// exit, not queue behind the outer scope's semaphore permit.
		const previous = { ...generation }
		const seen: Array<Partial<typeof previous>> = []
		const result = await withGlobals(
			async () => {
				seen.push({ grain: generation.grain, maxEdgeLength: generation.maxEdgeLength })
				const inner = await withGlobals(
					async () => {
						// Overrides only maxEdgeLength; grain inherits the outer scope.
						seen.push({ grain: generation.grain, maxEdgeLength: generation.maxEdgeLength })
						const innermost = await withGlobals(
							() => {
								seen.push({
									grain: generation.grain,
									maxEdgeLength: generation.maxEdgeLength,
									tolerance: generation.tolerance,
								})
								return 'innermost'
							},
							{ tolerance: 0.05 }
						)
						// Innermost exit restores the middle scope's values.
						seen.push({ grain: generation.grain, maxEdgeLength: generation.maxEdgeLength })
						return innermost
					},
					{ maxEdgeLength: 0.25 }
				)
				// Inner exit restores the outer scope's values.
				seen.push({ grain: generation.grain, maxEdgeLength: generation.maxEdgeLength })
				return inner
			},
			{ grain: 0.125, maxEdgeLength: 0.5 }
		)
		expect(result).toBe('innermost')
		expect(seen).toEqual([
			{ grain: 0.125, maxEdgeLength: 0.5 },
			{ grain: 0.125, maxEdgeLength: 0.25 },
			{ grain: 0.125, maxEdgeLength: 0.25, tolerance: 0.05 },
			{ grain: 0.125, maxEdgeLength: 0.25 },
			{ grain: 0.125, maxEdgeLength: 0.5 },
		])
		expect(generation).toEqual(previous)
	})

	it('restores the enclosing scope when a nested scope throws', async () => {
		const previous = { ...generation }
		const seen: number[] = []
		await withGlobals(
			async () => {
				await expect(
					withGlobals(
						() => {
							throw new Error('inner boom')
						},
						{ maxEdgeLength: 0.25 }
					)
				).rejects.toThrow('inner boom')
				seen.push(generation.maxEdgeLength)
			},
			{ maxEdgeLength: 0.5 }
		)
		expect(seen).toEqual([0.5])
		expect(generation).toEqual(previous)
	})

	it('serializes a second top-level scope started while the first is active', async () => {
		const previous = { ...generation }
		const events: string[] = []
		let releaseFirst!: () => void
		const firstGate = new Promise<void>((resolve) => {
			releaseFirst = resolve
		})
		let signalFirstStarted!: () => void
		const firstStarted = new Promise<void>((resolve) => {
			signalFirstStarted = resolve
		})

		const first = withGlobals(
			async () => {
				events.push(`first-start:${generation.maxEdgeLength}`)
				signalFirstStarted()
				await firstGate
				events.push(`first-end:${generation.maxEdgeLength}`)
				return generation.maxEdgeLength
			},
			{ maxEdgeLength: 0.1 }
		)
		await firstStarted

		// Started after the first scope is already active from an independent
		// async task: this is a separate top-level scope, so it must queue on
		// the semaphore rather than run reentrantly and corrupt the globals.
		const second = withGlobals(
			async () => {
				events.push(`second-start:${generation.maxEdgeLength}`)
				await Promise.resolve()
				events.push(`second-read:${generation.maxEdgeLength}`)
				return generation.maxEdgeLength
			},
			{ maxEdgeLength: 0.5 }
		)
		// Let the second call's async setup run; it must still be waiting.
		await Promise.resolve()
		await Promise.resolve()
		expect(events).toEqual(['first-start:0.1'])
		expect(generation.maxEdgeLength).toBe(0.1)

		releaseFirst()
		expect(await first).toBe(0.1)
		expect(await second).toBe(0.5)
		expect(events).toEqual([
			'first-start:0.1',
			'first-end:0.1',
			'second-start:0.5',
			'second-read:0.5',
		])
		expect(generation).toEqual(previous)
	})

	it('attributes generation reads per serialized top-level scope', async () => {
		let releaseFirst!: () => void
		const firstGate = new Promise<void>((resolve) => {
			releaseFirst = resolve
		})
		let signalFirstStarted!: () => void
		const firstStarted = new Promise<void>((resolve) => {
			signalFirstStarted = resolve
		})

		const first = withGlobals(
			() =>
				trackGenerationReads(async () => {
					void generation.maxEdgeLength
					signalFirstStarted()
					await firstGate
					void generation.maxEdgeLength
				}),
			{ maxEdgeLength: 0.1 }
		)
		await firstStarted
		const second = withGlobals(
			() =>
				trackGenerationReads(async () => {
					await Promise.resolve()
					void generation.maxEdgeLength
				}),
			{ maxEdgeLength: 0.5 }
		)
		releaseFirst()
		const [firstResult, secondResult] = await Promise.all([first, second])
		expect(firstResult.reads.get('maxEdgeLength')).toBe(0.1)
		expect(secondResult.reads.get('maxEdgeLength')).toBe(0.5)
	})

	it('serializes independent root scopes while allowing nested public scopes', async () => {
		const previous = { ...generation }
		const events: string[] = []
		let releaseFirst!: () => void
		const gate = new Promise<void>((resolve) => {
			releaseFirst = resolve
		})
		let signalFirstStarted!: () => void
		const firstStarted = new Promise<void>((resolve) => {
			signalFirstStarted = resolve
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
				signalFirstStarted()
				await gate
				return inner
			},
			{ maxEdgeLength: 0.5 }
		)
		await firstStarted
		const second = withGlobalsRoot(
			async () => {
				events.push(`root2:${generation.maxEdgeLength}`)
				return generation.maxEdgeLength
			},
			{ maxEdgeLength: 0.75 }
		)
		await Promise.resolve()
		await Promise.resolve()
		expect(events).toEqual(['root1:0.5', 'inner:0.25', 'root1-restored:0.5'])
		expect(generation.maxEdgeLength).toBe(0.5)

		releaseFirst()
		expect(await first).toBe(0.25)
		expect(await second).toBe(0.75)
		expect(events).toEqual(['root1:0.5', 'inner:0.25', 'root1-restored:0.5', 'root2:0.75'])
		expect(generation).toEqual(previous)
	})

	it('serializes concurrent nested sibling scopes under the same parent', async () => {
		const previous = { ...generation }
		const events: string[] = []
		let releaseFirst!: () => void
		const firstGate = new Promise<void>((resolve) => {
			releaseFirst = resolve
		})
		let signalFirstStarted!: () => void
		const firstStarted = new Promise<void>((resolve) => {
			signalFirstStarted = resolve
		})

		const result = await withGlobals(
			async () => {
				events.push(`outer:${generation.maxEdgeLength}`)
				const first = withGlobals(
					async () => {
						events.push(`first:${generation.maxEdgeLength}`)
						signalFirstStarted()
						await firstGate
						events.push(`first-end:${generation.maxEdgeLength}`)
						return generation.maxEdgeLength
					},
					{ maxEdgeLength: 0.1 }
				)
				await firstStarted
				const second = withGlobals(
					async () => {
						events.push(`second:${generation.maxEdgeLength}`)
						await Promise.resolve()
						events.push(`second-read:${generation.maxEdgeLength}`)
						return generation.maxEdgeLength
					},
					{ maxEdgeLength: 0.2 }
				)
				await Promise.resolve()
				await Promise.resolve()
				expect(events).toEqual(['outer:0.5', 'first:0.1'])
				expect(generation.maxEdgeLength).toBe(0.1)
				releaseFirst()
				const [firstValue, secondValue] = await Promise.all([first, second])
				events.push(`outer-restored:${generation.maxEdgeLength}`)
				return { firstValue, secondValue, outerGrain: generation.maxEdgeLength }
			},
			{ maxEdgeLength: 0.5 }
		)
		expect(result).toEqual({ firstValue: 0.1, secondValue: 0.2, outerGrain: 0.5 })
		expect(events).toEqual([
			'outer:0.5',
			'first:0.1',
			'first-end:0.1',
			'second:0.2',
			'second-read:0.2',
			'outer-restored:0.5',
		])
		expect(generation).toEqual(previous)
	})

	it('re-enters as top-level when a detached continuation outlives its async scope', async () => {
		const previous = { ...generation }
		const events: string[] = []
		let detached: Promise<number> | undefined
		const outer = withGlobals(
			() => {
				setTimeout(() => {
					detached = withGlobals(
						async () => {
							events.push(`detached-start:${generation.maxEdgeLength}`)
							await Promise.resolve()
							events.push(`detached-read:${generation.maxEdgeLength}`)
							return generation.maxEdgeLength
						},
						{ maxEdgeLength: 0.2 }
					)
				}, 0)
				return 'outer-done'
			},
			{ maxEdgeLength: 0.1 }
		)
		expect(await outer).toBe('outer-done')

		let releaseIndependent!: () => void
		const independentGate = new Promise<void>((resolve) => {
			releaseIndependent = resolve
		})
		let signalIndependentStarted!: () => void
		const independentStarted = new Promise<void>((resolve) => {
			signalIndependentStarted = resolve
		})
		const independent = withGlobals(
			async () => {
				events.push(`independent-start:${generation.maxEdgeLength}`)
				signalIndependentStarted()
				await independentGate
				events.push(`independent-read:${generation.maxEdgeLength}`)
				return generation.maxEdgeLength
			},
			{ maxEdgeLength: 0.5 }
		)
		await independentStarted
		// Let the detached timer callback run while the independent scope is
		// active. Its inherited async context is now inactive, so it must not
		// bypass globalUsage as a nested scope.
		await new Promise<void>((resolve) => setTimeout(resolve, 0))
		expect(detached).toBeDefined()
		await Promise.resolve()
		await Promise.resolve()
		expect(events).toEqual(['independent-start:0.5'])
		expect(generation.maxEdgeLength).toBe(0.5)

		releaseIndependent()
		expect(await independent).toBe(0.5)
		expect(await detached).toBe(0.2)
		expect(events).toEqual([
			'independent-start:0.5',
			'independent-read:0.5',
			'detached-start:0.2',
			'detached-read:0.2',
		])
		expect(generation).toEqual(previous)
	})

	it('serializes three overlapping scopes and restores the original globals', async () => {
		const previous = { ...generation }
		const events: string[] = []
		let releaseSecond!: () => void
		const secondGate = new Promise<void>((resolve) => {
			releaseSecond = resolve
		})
		let signalSecondStarted!: () => void
		const secondStarted = new Promise<void>((resolve) => {
			signalSecondStarted = resolve
		})

		const first = withGlobals(
			() => {
				events.push(`first:${generation.maxEdgeLength}`)
			},
			{ maxEdgeLength: 0.1 }
		)
		const second = withGlobals(
			async () => {
				events.push(`second:${generation.maxEdgeLength}`)
				signalSecondStarted()
				await secondGate
			},
			{ maxEdgeLength: 0.2 }
		)
		const third = withGlobals(
			() => {
				events.push(`third:${generation.maxEdgeLength}`)
			},
			{ maxEdgeLength: 0.3 }
		)

		await first
		await secondStarted
		// The third scope must not overlap the blocked second scope.
		expect(events).toEqual(['first:0.1', 'second:0.2'])
		expect(generation.maxEdgeLength).toBe(0.2)

		releaseSecond()
		await second
		await third
		expect(events).toEqual(['first:0.1', 'second:0.2', 'third:0.3'])
		expect(generation).toEqual(previous)
	})
})

describe('control parameters (tessellation controls)', () => {
	it('exposes tolerance, angleTolerance and minEdgeLength with default 0 and non-negative bounds', () => {
		expect(globalsConfig.tolerance).toEqual({ default: 0, type: 'Decimal', args: [0, 1] })
		expect(globalsConfig.angleTolerance).toEqual({ default: 0, type: 'Decimal', args: [0, 3.14] })
		expect(globalsConfig.minEdgeLength).toEqual({ default: 0, type: 'Decimal', args: [0, 100] })
		expect(defaultGlobals.tolerance).toBe(0)
		expect(defaultGlobals.angleTolerance).toBe(0)
		expect(defaultGlobals.minEdgeLength).toBe(0)
	})

	it('scopes the three controls through withGlobals and restores them', async () => {
		const previous = { ...generation }
		const inside = await withGlobals(
			() => ({
				tolerance: generation.tolerance,
				angleTolerance: generation.angleTolerance,
				minEdgeLength: generation.minEdgeLength,
			}),
			{ tolerance: 0.05, angleTolerance: 0.1, minEdgeLength: 1 }
		)
		expect(inside).toEqual({ tolerance: 0.05, angleTolerance: 0.1, minEdgeLength: 1 })
		expect(generation.tolerance).toBe(previous.tolerance)
		expect(generation.angleTolerance).toBe(previous.angleTolerance)
		expect(generation.minEdgeLength).toBe(previous.minEdgeLength)
	})
})

describe('browser fallback scope handling', () => {
	function forcedFallback<T>(run: () => Promise<T>): Promise<T> {
		;(globalThis as any).__TSCULPT_FORCE_GLOBALS_FALLBACK__ = true
		return run().finally(() => {
			;(globalThis as any).__TSCULPT_FORCE_GLOBALS_FALLBACK__ = undefined
		})
	}

	it('allows nested public scopes without deadlocking', async () => {
		await forcedFallback(async () => {
			const previous = { ...generation }
			const result = await withGlobals(
				async () => {
					await Promise.resolve()
					return withGlobals(
						async () => {
							await Promise.resolve()
							return generation.maxEdgeLength
						},
						{ maxEdgeLength: 0.25 }
					)
				},
				{ maxEdgeLength: 0.5 }
			)
			expect(result).toBe(0.25)
			expect(generation).toEqual(previous)
		})
	})

	it('serializes independent root scopes and supports nested public scopes inside a root', async () => {
		await forcedFallback(async () => {
			const previous = { ...generation }
			const events: string[] = []
			let releaseFirst!: () => void
			const gate = new Promise<void>((resolve) => {
				releaseFirst = resolve
			})
			let signalFirstStarted!: () => void
			const firstStarted = new Promise<void>((resolve) => {
				signalFirstStarted = resolve
			})

			const first = withGlobalsRoot(
				async () => {
					events.push(`root1:${generation.maxEdgeLength}`)
					const inner = await withGlobals(
						async () => {
							events.push(`inner:${generation.maxEdgeLength}`)
							await Promise.resolve()
							return generation.maxEdgeLength
						},
						{ maxEdgeLength: 0.25 }
					)
					events.push(`root1-restored:${generation.maxEdgeLength}`)
					signalFirstStarted()
					await gate
					return inner
				},
				{ maxEdgeLength: 0.5 }
			)
			await firstStarted
			const second = withGlobalsRoot(
				async () => {
					events.push(`root2:${generation.maxEdgeLength}`)
					return generation.maxEdgeLength
				},
				{ maxEdgeLength: 0.75 }
			)
			await Promise.resolve()
			await Promise.resolve()
			expect(events).toEqual(['root1:0.5', 'inner:0.25', 'root1-restored:0.5'])
			expect(generation.maxEdgeLength).toBe(0.5)

			releaseFirst()
			expect(await first).toBe(0.25)
			expect(await second).toBe(0.75)
			expect(events).toEqual(['root1:0.5', 'inner:0.25', 'root1-restored:0.5', 'root2:0.75'])
			expect(generation).toEqual(previous)
		})
	})

	it('merges and restores nested public scopes entered after awaits inside a root', async () => {
		await forcedFallback(async () => {
			const previous = { ...generation }
			const result = await withGlobalsRoot(
				async () => {
					await Promise.resolve()
					const value = await withGlobals(
						async () => {
							await Promise.resolve()
							return generation.maxEdgeLength
						},
						{ maxEdgeLength: 0.25 }
					)
					return { value, restored: generation.maxEdgeLength }
				},
				{ maxEdgeLength: 0.5 }
			)
			expect(result).toEqual({ value: 0.25, restored: 0.5 })
			expect(generation).toEqual(previous)
		})
	})

	it('serializes concurrent nested siblings and restores the outer scope', async () => {
		await forcedFallback(async () => {
			const previous = { ...generation }
			const events: string[] = []
			const result = await withGlobals(
				async () => {
					events.push(`outer:${generation.maxEdgeLength}`)
					const [first, second] = await Promise.all([
						withGlobals(
							async () => {
								events.push(`first:${generation.maxEdgeLength}`)
								await Promise.resolve()
								events.push(`first-read:${generation.maxEdgeLength}`)
								return generation.maxEdgeLength
							},
							{ maxEdgeLength: 0.1 }
						),
						withGlobals(
							async () => {
								events.push(`second:${generation.maxEdgeLength}`)
								await Promise.resolve()
								events.push(`second-read:${generation.maxEdgeLength}`)
								return generation.maxEdgeLength
							},
							{ maxEdgeLength: 0.2 }
						),
					])
					events.push(`outer-restored:${generation.maxEdgeLength}`)
					return { first, second, outer: generation.maxEdgeLength }
				},
				{ maxEdgeLength: 0.5 }
			)
			expect(result).toEqual({ first: 0.1, second: 0.2, outer: 0.5 })
			expect(events).toEqual([
				'outer:0.5',
				'first:0.1',
				'first-read:0.1',
				'second:0.2',
				'second-read:0.2',
				'outer-restored:0.5',
			])
			expect(generation).toEqual(previous)
		})
	})

	it('serializes a delayed sibling started after another nested sibling is active', async () => {
		await forcedFallback(async () => {
			const previous = { ...generation }
			const events: string[] = []
			let releaseFirst!: () => void
			const firstGate = new Promise<void>((resolve) => {
				releaseFirst = resolve
			})
			let signalFirstStarted!: () => void
			const firstStarted = new Promise<void>((resolve) => {
				signalFirstStarted = resolve
			})
			const result = await withGlobals(
				async () => {
					events.push(`outer:${generation.maxEdgeLength}`)
					const first = withGlobals(
						async () => {
							events.push(`first:${generation.maxEdgeLength}`)
							signalFirstStarted()
							await firstGate
							events.push(`first-end:${generation.maxEdgeLength}`)
							return generation.maxEdgeLength
						},
						{ maxEdgeLength: 0.1 }
					)
					await firstStarted
					const second = withGlobals(
						async () => {
							events.push(`second:${generation.maxEdgeLength}`)
							await Promise.resolve()
							events.push(`second-read:${generation.maxEdgeLength}`)
							return generation.maxEdgeLength
						},
						{ maxEdgeLength: 0.2 }
					)
					await Promise.resolve()
					await Promise.resolve()
					expect(events).toEqual(['outer:0.5', 'first:0.1'])
					expect(generation.maxEdgeLength).toBe(0.1)
					releaseFirst()
					const [firstValue, secondValue] = await Promise.all([first, second])
					return { firstValue, secondValue, outerAfter: generation.maxEdgeLength }
				},
				{ maxEdgeLength: 0.5 }
			)
			expect(result).toEqual({ firstValue: 0.1, secondValue: 0.2, outerAfter: 0.5 })
			expect(events).toEqual([
				'outer:0.5',
				'first:0.1',
				'first-end:0.1',
				'second:0.2',
				'second-read:0.2',
			])
			expect(generation).toEqual(previous)
		})
	})

	it('releases fallback nested locks and restores values after a throw', async () => {
		await forcedFallback(async () => {
			const previous = { ...generation }
			const outer = await withGlobalsRoot(
				async () => {
					await Promise.resolve()
					await expect(
						withGlobals(
							() => {
								throw new Error('inner boom')
							},
							{ maxEdgeLength: 0.25 }
						)
					).rejects.toThrow('inner boom')
					return generation.maxEdgeLength
				},
				{ maxEdgeLength: 0.5 }
			)
			expect(outer).toBe(0.5)
			const after = await withGlobals(() => generation.maxEdgeLength, { maxEdgeLength: 0.1 })
			expect(after).toBe(0.1)
			expect(generation).toEqual(previous)
		})
	})
})
