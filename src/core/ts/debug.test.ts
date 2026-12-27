import { describe, expect, it } from 'vitest'
import { assert } from './debug'

type Ctor = new (...args: any[]) => any

function withIntegrity<T extends Ctor>(
	Base: T,
	rules: Record<string, (this: InstanceType<T>) => unknown>
): T {
	const decorator = assert.integrity(rules as never) as unknown as (base: T) => T
	return decorator(Base)
}

describe('assert.integrity', () => {
	it('throws a construction error when a check fails', () => {
		class Base {
			value = 1
		}
		const Broken = withIntegrity(Base, {
			valid() {
				return false
			},
		})
		let constructedAfterFailure = false
		expect(() => {
			new Broken()
			constructedAfterFailure = true
		}).toThrowError(/Integrity check failed: valid/)
		expect(constructedAfterFailure).toBe(false)
	})

	it('allows passing and void checks', () => {
		class Base {}
		const Good = withIntegrity(Base, {
			valid() {
				return true
			},
			silent() {},
		})
		expect(new Good()).toBeInstanceOf(Good)
	})

	it('rejects async checks as construction errors without leaving an unhandled rejection', async () => {
		class Base {}
		const AsyncCheck = withIntegrity(Base, {
			async late() {
				return false
			},
		})
		expect(() => new AsyncCheck()).toThrowError(/Integrity check must be synchronous: late/)
		await Promise.resolve()
		await new Promise((resolve) => setTimeout(resolve, 0))
	})
})
