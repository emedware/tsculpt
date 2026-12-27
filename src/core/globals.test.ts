import { describe, expect, it } from 'vitest'
import { defaultGlobals, generation, globalsConfig, withGlobals } from './globals'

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
