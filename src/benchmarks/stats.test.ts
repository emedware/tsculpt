import { describe, expect, it } from 'vitest'
import { median, percentile95, summarize, summarizeStages } from './stats'

describe('benchmark stats', () => {
	it('median handles odd/even counts without mutating input', () => {
		const xs = [3, 1, 2]
		expect(median(xs)).toBe(2)
		expect(xs).toEqual([3, 1, 2])
		expect(median([4, 1, 3, 2])).toBe(2.5)
		expect(median([])).toBeNaN()
	})

	it('percentile95 uses the nearest rank', () => {
		expect(percentile95([1])).toBe(1)
		expect(percentile95(Array.from({ length: 20 }, (_, i) => i + 1))).toBe(19)
		expect(percentile95([])).toBeNaN()
	})

	it('summarize drops non-finite samples and reports the empty case', () => {
		const s = summarize([10, 20, Number.NaN, 30])
		expect(s).toMatchObject({ count: 3, minMs: 10, maxMs: 30, meanMs: 20, medianMs: 20 })
		expect(summarize([]).count).toBe(0)
		expect(summarize([]).medianMs).toBeNaN()
	})

	it('summarizeStages groups by stage name in sorted order', () => {
		const out = summarizeStages([{ compute: 2, pack: 1 }, { compute: 4 }])
		expect(Object.keys(out)).toEqual(['compute', 'pack'])
		expect(out.compute.medianMs).toBe(3)
		expect(out.pack.count).toBe(1)
	})
})
