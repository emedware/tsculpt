import { describe, expect, it } from 'vitest'
import {
	crossProduct,
	distance,
	dotProduct,
	normalize,
	transformVector,
} from '../algorithms/ts-math'

// Real ts-math WASM under Node. Before this suite these functions were
// untested in JS (and failed under Node: web glue needs fetch()), and the
// array-returning ops returned the raw retptr instead of a Float32Array.

describe('real ts-math WASM (add-geometry-integration-tests)', () => {
	it('dotProduct is exact for integers', async () => {
		await expect(dotProduct(1, 2, 3, 4, 5, 6)).resolves.toBe(32)
	})

	it('distance is exact for a 3-4-5 triangle', async () => {
		await expect(distance(0, 0, 0, 3, 4, 0)).resolves.toBe(5)
	})

	it('normalize returns a unit vector (3-4-5)', async () => {
		const [x, y, z] = await normalize(3, 4, 0)
		expect(x).toBeCloseTo(0.6, 5)
		expect(y).toBeCloseTo(0.8, 5)
		expect(z).toBeCloseTo(0, 5)
	})

	it('normalize of the zero vector is zero, not NaN', async () => {
		const result = await normalize(0, 0, 0)
		// Rust returns [0,0,0] for zero length (see crates/ts-math tests).
		expect(result[0]).toBeCloseTo(0, 5)
		expect(result[1]).toBeCloseTo(0, 5)
		expect(result[2]).toBeCloseTo(0, 5)
	})

	it('crossProduct of X and Y is Z', async () => {
		const result = await crossProduct(1, 0, 0, 0, 1, 0)
		expect(result[0]).toBeCloseTo(0, 5)
		expect(result[1]).toBeCloseTo(0, 5)
		expect(result[2]).toBeCloseTo(1, 5)
	})

	it('transformVector applies translation (row-major 4×4)', async () => {
		const result = await transformVector(
			1,
			2,
			3,
			[1, 0, 0, 10, 0, 1, 0, 20, 0, 0, 1, 30, 0, 0, 0, 1]
		)
		expect(result[0]).toBeCloseTo(11, 5)
		expect(result[1]).toBeCloseTo(22, 5)
		expect(result[2]).toBeCloseTo(33, 5)
	})

	it('transformVector applies rotation + translation', async () => {
		// Rz(90°) then translate (1,2,3): (1,0,0) → (0,1,0) → (1,3,3).
		const result = await transformVector(1, 0, 0, [0, -1, 0, 1, 1, 0, 0, 2, 0, 0, 1, 3, 0, 0, 0, 1])
		expect(result[0]).toBeCloseTo(1, 5)
		expect(result[1]).toBeCloseTo(3, 5)
		expect(result[2]).toBeCloseTo(3, 5)
	})
})
