import { describe, expect, it } from 'vitest'
import { invalidateComputationsForParameters } from './computed/base'
import { lift } from './computed/factories'
import { error, withDiagnostics } from './diagnostics'
import { generation } from './globals'
import { resolveComputable } from './ts/async'

async function evaluate<T>(
	node: { compute(): Promise<T> },
	parameters: Parameters<typeof invalidateComputationsForParameters>[1]
) {
	invalidateComputationsForParameters(node as never, parameters)
	return withDiagnostics((scope) =>
		scope.withGlobals(async () => resolveComputable(node as never), parameters)
	)
}

function deferred() {
	let resolve!: () => void
	const promise = new Promise<void>((r) => {
		resolve = r
	})
	return { promise, resolve }
}

describe('cached computation diagnostic replay', () => {
	it('keeps independent root errors out of the enclosing computation cache', async () => {
		let calls = 0
		const node = lift(
			async () => {
				calls += 1
				const inner = await withDiagnostics(async () => {
					await Promise.resolve()
					error`inner root finding`
				})
				expect(inner.diagnostics.map((entry) => entry.message)).toEqual(['inner root finding'])
				return 'mesh'
			},
			{ previewEligible: true }
		)()

		const first = await evaluate(node, { grain: 0.5 })
		const reused = await evaluate(node, { grain: 0.1 })
		expect(calls).toBe(1)
		expect(first.diagnostics).toEqual([])
		expect(reused.diagnostics).toEqual([])
	})

	it('replays findings when a settled computation is reused after invalidation', async () => {
		let calls = 0
		const node = lift(
			() => {
				calls += 1
				error`bad geometry`
				return 'mesh'
			},
			{ previewEligible: true }
		)()

		const first = await evaluate(node, { grain: 0.5 })
		expect(first.diagnostics.map((entry) => [entry.severity, entry.message])).toEqual([
			['error', 'bad geometry'],
		])
		expect(calls).toBe(1)

		// Same pattern as a module-level constant export: the final evaluation
		// invalidates the branch for changed parameters, then reuses the cached
		// computation because it has no tracked generation reads.
		const second = await evaluate(node, { grain: 0.1 })
		expect(calls).toBe(1)
		expect(second.diagnostics.map((entry) => [entry.severity, entry.message])).toEqual([
			['error', 'bad geometry'],
		])
	})

	it('replays findings from preview snapshots restored after parameter changes', async () => {
		let calls = 0
		const node = lift(
			() => {
				calls += 1
				error`snapshot grain ${generation.grain}`
				return generation.grain
			},
			{ previewEligible: true }
		)()

		const first = await evaluate(node, { grain: 0.5 })
		expect(first.diagnostics.map((entry) => entry.message)).toEqual(['snapshot grain 0.5'])
		const second = await evaluate(node, { grain: 0.1 })
		expect(second.diagnostics.map((entry) => entry.message)).toEqual(['snapshot grain 0.1'])
		expect(calls).toBe(2)

		// Back to 0.5 restores the preview snapshot without re-running the computer.
		const third = await evaluate(node, { grain: 0.5 })
		expect(calls).toBe(2)
		expect(third.diagnostics.map((entry) => entry.message)).toEqual(['snapshot grain 0.5'])
	})

	it('replays a dependency finding once through a cached parent computation', async () => {
		let childCalls = 0
		let parentCalls = 0
		const child = lift(
			() => {
				childCalls += 1
				error`child finding`
				return 2
			},
			{ previewEligible: true }
		)()
		const parent = lift(
			(value: number) => {
				parentCalls += 1
				return value + 1
			},
			{ previewEligible: true }
		)(child)

		const first = await evaluate(parent, { grain: 0.5 })
		expect(first.value).toBe(3)
		expect(first.diagnostics.map((entry) => entry.message)).toEqual(['child finding'])
		expect([childCalls, parentCalls]).toEqual([1, 1])

		const second = await evaluate(parent, { grain: 0.1 })
		expect(second.value).toBe(3)
		expect(second.diagnostics.map((entry) => entry.message)).toEqual(['child finding'])
		expect([childCalls, parentCalls]).toEqual([1, 1])
	})

	it('does not join an aborted pending frame after restoring a clean snapshot', async () => {
		const gate = deferred()
		const started = deferred()
		let calls = 0
		const node = lift(
			async () => {
				calls += 1
				const grain = generation.grain
				if (grain === 0.2) {
					started.resolve()
					await gate.promise
					error`bad old run`
				}
				return grain
			},
			{ previewEligible: true }
		)()

		const first = await evaluate(node, { grain: 0.5 })
		expect(first.value).toBe(0.5)
		expect(first.diagnostics).toEqual([])

		invalidateComputationsForParameters(node as never, { grain: 0.2 })
		const pending = withDiagnostics((scope) =>
			scope.withGlobals(async () => resolveComputable(node as never), { grain: 0.2 })
		)
		await started.promise
		// Invalidate the in-flight run while it is suspended.
		invalidateComputationsForParameters(node as never, { grain: 0.5 })
		gate.resolve()
		const aborted = await pending
		expect(aborted.diagnostics.map((entry) => entry.message)).toEqual(['bad old run'])

		const restored = await evaluate(node, { grain: 0.5 })
		expect(restored.value).toBe(0.5)
		expect(restored.diagnostics).toEqual([])
		const reused = await evaluate(node, { grain: 0.5 })
		expect(reused.value).toBe(0.5)
		expect(reused.diagnostics).toEqual([])
		expect(calls).toBe(2)
	})
})
