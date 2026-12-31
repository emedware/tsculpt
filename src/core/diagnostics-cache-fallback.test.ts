import { describe, expect, it } from 'vitest'

// Force the browser-worker fallback path before diagnostics/globals load.
;(globalThis as any).__TSCULPT_FORCE_GLOBALS_FALLBACK__ = true
;(globalThis as any).__TSCULPT_FORCE_DIAGNOSTIC_CAPTURE_FALLBACK__ = true

function deferred() {
	let resolve!: () => void
	const promise = new Promise<void>((r) => {
		resolve = r
	})
	return { promise, resolve }
}

async function bounded<T>(promise: Promise<T>, ms = 2000): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined
	try {
		return await Promise.race([
			promise,
			new Promise<never>((_, reject) => {
				timer = setTimeout(() => reject(new Error('DEADLOCK_TIMEOUT')), ms)
			}),
		])
	} finally {
		if (timer) clearTimeout(timer)
	}
}

describe('browser-fallback diagnostic capture isolation', () => {
	it('never attributes an enclosing evaluation finding to a sole pending computation', async () => {
		const { error, withDiagnostics } = await import('./diagnostics')
		const { createComputation } = await import('./computed/base')
		const { resolveComputable } = await import('./ts/async')
		const gate = deferred()
		const started = deferred()
		let callsB = 0
		const b = createComputation(
			async () => {
				callsB += 1
				started.resolve()
				await gate.promise
				error`B own error`
				return 2
			},
			[],
			{ previewEligible: true }
		)

		const first = await bounded(
			withDiagnostics(async () => {
				const pending = b.compute()
				await started.promise
				error`Root error while B pending`
				gate.resolve()
				await pending
			})
		)
		expect(first.diagnostics.map((entry) => entry.message)).toEqual([
			'Root error while B pending',
			'B own error',
		])

		const second = await bounded(
			withDiagnostics(async () => {
				error`Second root error`
				await resolveComputable(b)
			})
		)
		expect(second.diagnostics.map((entry) => entry.message)).toEqual([
			'Second root error',
			'B own error',
		])
		expect(second.diagnostics.map((entry) => entry.message)).not.toContain(
			'Root error while B pending'
		)

		// Ambiguous findings keep B uncached, so a later reuse re-evaluates it
		// instead of replaying the earlier root finding.
		const third = await bounded(withDiagnostics(() => resolveComputable(b)))
		expect(third.diagnostics.map((entry) => entry.message)).toEqual(['B own error'])
		expect(third.diagnostics.map((entry) => entry.message)).not.toContain(
			'Root error while B pending'
		)
		expect(callsB).toBeGreaterThanOrEqual(2)
	})

	it('isolates overlapping async computation findings across later evaluations', async () => {
		const { error, withDiagnostics } = await import('./diagnostics')
		const { createComputation } = await import('./computed/base')
		const { resolveComputable } = await import('./ts/async')
		const aGate = deferred()
		const bGate = deferred()
		const aStarted = deferred()
		const bStarted = deferred()
		let callsA = 0
		let callsB = 0
		const a = createComputation(
			async () => {
				callsA += 1
				aStarted.resolve()
				await aGate.promise
				error`A finding`
				return 'a'
			},
			[],
			{ previewEligible: true }
		)
		const b = createComputation(
			async () => {
				callsB += 1
				bStarted.resolve()
				await bGate.promise
				error`B finding`
				return 'b'
			},
			[],
			{ previewEligible: true }
		)

		const bothPromise = withDiagnostics(() => Promise.all([a.compute(), b.compute()]))
		await bounded(Promise.all([aStarted.promise, bStarted.promise]))
		aGate.resolve()
		bGate.resolve()
		const both = await bounded(bothPromise)
		expect(both.value).toEqual(['a', 'b'])
		expect(both.diagnostics.map((entry) => entry.message).sort()).toEqual([
			'A finding',
			'B finding',
		])

		const onlyB = await bounded(
			withDiagnostics(async () => {
				await resolveComputable(b)
			})
		)
		expect(onlyB.diagnostics.map((entry) => entry.message)).toEqual(['B finding'])
		expect(onlyB.diagnostics.map((entry) => entry.message)).not.toContain('A finding')
		expect(callsA).toBe(1)
		expect(callsB).toBeGreaterThanOrEqual(2)
	})

	it('does not join an aborted pending frame after restoring a clean snapshot', async () => {
		const { error, withDiagnostics } = await import('./diagnostics')
		const { invalidateComputationsForParameters } = await import('./computed/base')
		const { lift } = await import('./computed/factories')
		const { generation } = await import('./globals')
		const { resolveComputable } = await import('./ts/async')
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

		const evaluate = async (grain: number) => {
			invalidateComputationsForParameters(node as never, { grain })
			return bounded(
				withDiagnostics((scope) =>
					scope.withGlobals(async () => resolveComputable(node as never), { grain })
				)
			)
		}

		const first = await evaluate(0.5)
		expect(first.diagnostics).toEqual([])
		invalidateComputationsForParameters(node as never, { grain: 0.2 })
		const pending = withDiagnostics((scope) =>
			scope.withGlobals(async () => resolveComputable(node as never), { grain: 0.2 })
		)
		await started.promise
		invalidateComputationsForParameters(node as never, { grain: 0.5 })
		gate.resolve()
		const aborted = await bounded(pending)
		expect(aborted.diagnostics.map((entry) => entry.message)).toEqual(['bad old run'])

		const restored = await evaluate(0.5)
		expect(restored.diagnostics).toEqual([])
		const reused = await evaluate(0.5)
		expect(reused.diagnostics).toEqual([])
		expect(calls).toBe(2)
	})
})
