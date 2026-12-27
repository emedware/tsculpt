import { describe, expect, it } from 'vitest'
import { recursiveToRaw } from './worker-manager'

describe('recursiveToRaw', () => {
	it('passes typed arrays through untouched so packs survive worker dispatch', () => {
		const pack = { vertices: new Float32Array([1, 2, 3]), indices: new Uint32Array([0, 1, 2]) }
		const out = recursiveToRaw([pack])
		expect(out[0].vertices).toBe(pack.vertices)
		expect(out[0].indices).toBe(pack.indices)
	})
})
