import { describe, expect, it } from 'vitest'
import { VectorMap, dicotomic } from './optimizations'
import { Vector3 } from './types/bunches'

describe('VectorMap', () => {
	it('adopt registers existing vectors verbatim and keeps size/index in sync', () => {
		const map = new VectorMap<Vector3>()
		const vectors = [new Vector3(0.1, 0.2, 0.3), new Vector3(1, 2, 3)]
		map.adopt(vectors)

		expect(map.size()).toBe(2)
		expect(map.vectors.map((v) => [...v])).toEqual([
			[0.1, 0.2, 0.3],
			[1, 2, 3],
		])
		expect(map.index(vectors[1])).toBe(1)
		expect(map.vectors).toHaveLength(2)
	})

	// evaluate-geometry-backend-optimizations: the numeric nested-map key
	// replaced the string key; these pin the old string key's semantics.
	it('quantizes to the epsilon grid and merges cell neighbours', () => {
		const map = new VectorMap<Vector3>()
		const a = map.index(new Vector3(1, 2, 3))
		expect(map.index(new Vector3(1 + 0.4e-6, 2, 3))).toBe(a)
		expect(map.index(new Vector3(1 + 0.6e-6, 2, 3))).not.toBe(a)
		expect(map.vectors[a]).toEqual(new Vector3(1, 2, 3))
	})

	it('merges -0 with 0', () => {
		const map = new VectorMap<Vector3>()
		expect(map.index(new Vector3(-0, -0, -0))).toBe(map.index(new Vector3(0, 0, 0)))
		expect(map.size()).toBe(1)
	})

	it('keeps large coordinates distinct (no packed-key range limit)', () => {
		const map = new VectorMap<Vector3>()
		const a = map.index(new Vector3(1e7, -1e7, 123456.789))
		const b = map.index(new Vector3(1e7, -1e7, 123456.789 + 1))
		const c = map.index(new Vector3(-1e7, 1e7, -3))
		expect(new Set([a, b, c]).size).toBe(3)
		expect(map.index(new Vector3(1e7, -1e7, 123456.789))).toBe(a)
	})
})

describe('dicotomic (floor index)', () => {
	it('exact matches in ascending array', () => {
		const items = [0, 0.25, 0.5, 0.75, 1]
		expect(dicotomic(items, 0)).toBe(0)
		expect(dicotomic(items, 0.25)).toBe(1)
		expect(dicotomic(items, 0.5)).toBe(2)
		expect(dicotomic(items, 0.75)).toBe(3)
		expect(dicotomic(items, 1)).toBe(4)
	})

	it('in-between values in ascending array', () => {
		const items = [0, 0.25, 0.5, 0.75, 1]
		expect(dicotomic(items, -0.1)).toBe(-1) // all items > x
		expect(dicotomic(items, 0.1)).toBe(0)
		expect(dicotomic(items, 0.3)).toBe(1)
		expect(dicotomic(items, 0.74)).toBe(2)
		expect(dicotomic(items, 0.76)).toBe(3)
		expect(dicotomic(items, 1.2)).toBe(4) // floor to last index
	})

	it('handles duplicates by returning last duplicate index', () => {
		const items = [0, 0.25, 0.25, 0.25, 0.5, 1]
		expect(dicotomic(items, 0.25)).toBe(3)
		expect(dicotomic(items, 0.26)).toBe(3)
		expect(dicotomic(items, 0.5)).toBe(4)
	})

	it('monotonic property: items[idx] <= x and next is > x (or end)', () => {
		const items = [0, 0.1, 0.2, 0.4, 0.8]
		const queries = [-1, 0, 0.05, 0.15, 0.39, 0.4, 0.79, 0.81, 2]
		for (const x of queries) {
			const idx = dicotomic(items, x)
			if (idx === -1) {
				expect(x).toBeLessThan(items[0])
				continue
			}
			expect(idx).toBeGreaterThanOrEqual(0)
			expect(idx).toBeLessThanOrEqual(items.length - 1)
			expect(items[idx]).toBeLessThanOrEqual(x)
			if (idx < items.length - 1) expect(items[idx + 1]).toBeGreaterThan(x)
		}
	})
})
