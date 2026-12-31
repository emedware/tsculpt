import { describe, expect, it } from 'vitest'
import { invalidateComputationsForParameters, runtimeComputationOf } from './computed/base'
import { lift } from './computed/factories'
import { withDiagnostics } from './diagnostics'
import { generation } from './globals'
import type { GenerationParameters } from './globals'
import { resolveComputable } from './ts/async'

async function evaluate<T>(
	node: { compute(): Promise<T> },
	parameters: Partial<GenerationParameters>
): Promise<T> {
	return withDiagnostics(async (scope) =>
		scope.withGlobals(async () => {
			invalidateComputationsForParameters(node as never, parameters)
			return await resolveComputable(node as never)
		}, parameters)
	).then((outcome) => outcome.value)
}

describe('computation caching and invalidation', () => {
	it('reuses cached values without executing the body again', async () => {
		let calls = 0
		const node = lift(
			() => {
				calls += 1
				return generation.grain
			},
			{ previewEligible: true }
		)()
		expect(await evaluate(node, { grain: 0.5, maxEdgeLength: 0 })).toBe(0.5)
		expect(calls).toBe(1)
		expect(await evaluate(node, { grain: 0.5, maxEdgeLength: 0 })).toBe(0.5)
		expect(calls).toBe(1)
	})

	it('reuses shared dependencies on partial cache hits and drops stale branches', async () => {
		let sharedCalls = 0
		let edgeCalls = 0
		const shared = lift(
			() => {
				sharedCalls += 1
				return 10
			},
			{ previewEligible: true }
		)()
		const edge = lift(
			() => {
				edgeCalls += 1
				return generation.maxEdgeLength
			},
			{ previewEligible: true }
		)()
		const root = lift((a: number, b: number) => a + b, { previewEligible: true })(shared, edge)

		expect(await evaluate(root, { grain: 0.5, maxEdgeLength: 0 })).toBe(10)
		expect([sharedCalls, edgeCalls]).toEqual([1, 1])
		expect(await evaluate(root, { grain: 0.5, maxEdgeLength: 2 })).toBe(12)
		expect([sharedCalls, edgeCalls]).toEqual([1, 2])
	})

	it('retains an in-flight shared dependency in both sibling caches and snapshots', async () => {
		let sharedCalls = 0
		let branchCalls = 0
		const options = { previewEligible: true }
		const shared = lift(() => {
			sharedCalls++
			return 10
		}, options)()
		const branch = lift((name: string, value: number) => {
			branchCalls++
			return `${name}:${value}`
		}, options)
		const a = branch('A', shared)
		const b = branch('B', shared)
		const first = await withDiagnostics(() => Promise.all([a.compute(), b.compute()]))
		expect(first.value).toEqual(['A:10', 'B:10'])
		for (const [node, label] of [
			[a, 'A'],
			[b, 'B'],
		] as const) {
			expect((await withDiagnostics(() => node.compute())).value).toBe(`${label}:10`)
			runtimeComputationOf(node)!.invalidateForParameters()
			expect((await withDiagnostics(() => node.compute())).value).toBe(`${label}:10`)
		}
		expect([sharedCalls, branchCalls]).toEqual([1, 2])
	})

	it('does not cache failures across retries', async () => {
		let calls = 0
		const node = lift(
			() => {
				calls += 1
				if (calls === 1) throw new Error('expected failure')
				return 'ok'
			},
			{ previewEligible: true }
		)()
		let failure: unknown
		try {
			await evaluate(node, { grain: 0.5, maxEdgeLength: 0 })
		} catch (error) {
			failure = error
		}
		expect((failure as Error).message).toBe('expected failure')
		expect(await evaluate(node, { grain: 0.5, maxEdgeLength: 0 })).toBe('ok')
		expect(calls).toBe(2)
	})
})
