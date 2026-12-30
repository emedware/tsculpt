import { describe, expect, it } from 'vitest'
import { invalidateComputationsForParameters, runtimeComputationOf } from './computed/base'
import { lift } from './computed/factories'
import { note, withDiagnostics } from './diagnostics'
import { generation } from './globals'
import type { GenerationParameters } from './globals'
import { resolveComputable } from './ts/async'

async function evaluate<T>(
	node: { compute(): Promise<T> },
	parameters: Partial<GenerationParameters>
): Promise<{ value: T; notes: string[] }> {
	return withDiagnostics(async (scope) =>
		scope.withGlobals(async () => {
			invalidateComputationsForParameters(node as never, parameters)
			const value = await resolveComputable(node as never)
			return value
		}, parameters)
	)
}

describe('computation note replay and invalidation', () => {
	it('replays emitted notes on cache hits without executing the body again', async () => {
		let calls = 0
		const node = lift(
			() => {
				calls += 1
				note`Cached instruction`
				return generation.grain
			},
			{ previewEligible: true }
		)()
		const first = await evaluate(node, { grain: 0.5, maxEdgeLength: 0 })
		expect(first.notes).toEqual(['Cached instruction'])
		expect(calls).toBe(1)
		const second = await evaluate(node, { grain: 0.5, maxEdgeLength: 0 })
		expect(second.value).toBe(0.5)
		expect(second.notes).toEqual(['Cached instruction'])
		expect(calls).toBe(1)
	})

	it('replays shared dependency notes on partial cache hits and drops stale branch notes', async () => {
		let sharedCalls = 0
		let edgeCalls = 0
		const shared = lift(
			() => {
				sharedCalls += 1
				note`Shared note`
				return 10
			},
			{ previewEligible: true }
		)()
		const edge = lift(
			() => {
				edgeCalls += 1
				note`Edge ${generation.maxEdgeLength}`
				return generation.maxEdgeLength
			},
			{ previewEligible: true }
		)()
		const root = lift(
			(a: number, b: number) => {
				note`Root ${a + b}`
				return a + b
			},
			{ previewEligible: true }
		)(shared, edge)

		const first = await evaluate(root, { grain: 0.5, maxEdgeLength: 0 })
		expect(first.notes).toEqual(['Shared note', 'Edge 0', 'Root 10'])
		expect([sharedCalls, edgeCalls]).toEqual([1, 1])

		const second = await evaluate(root, { grain: 0.5, maxEdgeLength: 2 })
		expect(second.value).toBe(12)
		expect(second.notes).toEqual(['Shared note', 'Edge 2', 'Root 12'])
		expect(second.notes).not.toContain('Edge 0')
		expect([sharedCalls, edgeCalls]).toEqual([1, 2])
	})

	it('retains an in-flight shared dependency in both sibling caches and snapshots', async () => {
		let sharedCalls = 0
		let branchCalls = 0
		const options = { previewEligible: true }
		const shared = lift(() => {
			sharedCalls++
			note`Shared dependency note`
			return 10
		}, options)()
		const branch = lift((name: string, value: number) => {
			branchCalls++
			note`${name} ${value}`
			return value
		}, options)
		const a = branch('A', shared)
		const b = branch('B', shared)
		const first = await withDiagnostics(() => Promise.all([a.compute(), b.compute()]))
		expect(first.notes).toEqual(['Shared dependency note', 'A 10', 'B 10'])
		for (const [node, label] of [
			[a, 'A'],
			[b, 'B'],
		] as const) {
			const expected = ['Shared dependency note', `${label} 10`]
			expect((await withDiagnostics(() => node.compute())).notes).toEqual(expected)
			runtimeComputationOf(node)!.invalidateForParameters()
			expect((await withDiagnostics(() => node.compute())).notes).toEqual(expected)
		}
		expect([sharedCalls, branchCalls]).toEqual([1, 2])
	})

	it('does not cache failures and keeps notes attached across retries', async () => {
		let calls = 0
		const node = lift(
			() => {
				calls += 1
				note`Attempt ${calls}`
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
		expect((failure as Error & { notes?: string[] }).notes).toEqual(['Attempt 1'])
		const next = await evaluate(node, { grain: 0.5, maxEdgeLength: 0 })
		expect(next.notes).toEqual(['Attempt 2'])
	})
})
