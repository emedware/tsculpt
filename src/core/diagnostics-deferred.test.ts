import { describe, expect, it } from 'vitest'
import { lift } from './computed/factories'
import {
	assert,
	errorDiagnostics,
	withDiagnostics,
} from './diagnostics'
import { generation, withGlobals } from './globals'
import { box } from './geometries'
import { createConstraintSystem } from './geometric-constraints'
import { resolveComputable } from './ts/async'
import { v3 } from './types/builders'
import type { AMesh } from './types/mesh'

describe('deferred evaluation diagnostics', () => {
	for (const kind of ['root throw', 'child throw', 'late child'] as const) {
		it(`drains computations under their original settings: ${kind}`, async () => {
			const { checkPendingLifetime } = await import('./diagnostics-pending.cases')
			await checkPendingLifetime(kind)
		}, 2000)
	}

	it('collects helper and automatic findings during implicit lazy Computed resolution under model settings', async () => {
		const conflict = createConstraintSystem({
			variables: { radius: 5 },
			constraints: [
				{ name: 'shaft diameter', kind: 'linear', terms: { radius: 2 }, value: 10 },
				{ name: 'shaft radius', kind: 'dimension', variable: 'radius', value: 5 },
			],
		})
		conflict.solve()
		const previous = { ...generation }
		const seed = box({ radius: v3(3, 5, 3) })
		const stage = lift(async (mesh: AMesh) => {
			await Promise.resolve()
			assert(false, `deferred helper maxEdge=${generation.maxEdgeLength}`)
			conflict.setConstraintValue('shaft diameter', 14)
			conflict.solve()
			return mesh
		})(seed)
		const chain = lift((mesh: AMesh) => mesh)(stage)

		const outcome = await withDiagnostics(async (scope) => {
			return scope.withGlobals(async () => resolveComputable(chain), { maxEdgeLength: 0.25 })
		})
		expect(outcome.value).toBeTruthy()
		expect(outcome.diagnostics.map((entry) => entry.message)).toEqual([
			'deferred helper maxEdge=0.25',
			conflictSystemMessage(),
		])
		expect(outcome.diagnostics.map((entry) => entry.code)).toEqual([
			'model-assert',
			'constraint-conflict',
		])
		expect(generation).toEqual(previous)

		const clean = await withDiagnostics(async () => {
			assert(false, 'clean overlapping root')
			return 'clean'
		})
		expect(clean.diagnostics.map((entry) => entry.message)).toEqual(['clean overlapping root'])
	})

	it('keeps enclosing globals live for pending framework work on success and rejection', async () => {
		const previous = { ...generation }
		for (const reject of [false, true]) {
			const seen: unknown[] = []
			let thrown: unknown
			let diagnostics: string[] = []
			try {
				const outcome = await withDiagnostics(async (root) =>
					root.withGlobalsRoot(
						async () => {
							const pending = lift(async (mesh: AMesh) => {
								await new Promise((resolve) => setTimeout(resolve, 15))
								seen.push(['read', generation.maxEdgeLength])
								const grain = await withGlobals(
									async () => generation.grain,
									{ grain: 0.1 }
								)
								seen.push(['override', grain, generation.maxEdgeLength])
								assert(false, `pending ${reject ? 'reject' : 'success'} finding`)
								return mesh
							})(box({ radius: v3(1, 1, 1) })).compute()
							void pending
							await Promise.resolve()
							if (reject) throw new Error('main rejection')
							return box({ radius: v3(2, 2, 2) })
						},
						{ maxEdgeLength: 0.25 }
					)
				)
				diagnostics = outcome.diagnostics.map((entry) => entry.message)
			} catch (error) {
				thrown = error
				diagnostics = errorDiagnostics(error).map((entry) => entry.message)
			}
			if (reject) expect((thrown as Error).message).toBe('main rejection')
			expect(seen).toEqual([
				['read', 0.25],
				['override', 0.1, 0.25],
			])
			expect(diagnostics).toEqual([
				`pending ${reject ? 'reject' : 'success'} finding`,
			])
			expect(generation).toEqual(previous)
		}
		const clean = await withDiagnostics(async () => {
			assert(false, 'clean after pending lifetime')
			return 'ok'
		})
		expect(clean.diagnostics.map((entry) => entry.message)).toEqual([
			'clean after pending lifetime',
		])
	})

	it('drains pending framework branches before releasing ownership on rejection', async () => {
		const previous = { ...generation }
		let releasePending: () => void = () => {}
		const pendingGate = new Promise<void>((resolve) => (releasePending = resolve))
		let pendingFinished = false
		setTimeout(() => releasePending(), 20)
		let thrown: unknown
		try {
			await withDiagnostics(async (scope) => {
				assert(false, 'root setup finding')
				const pending = scope.withGlobals(
					async () => {
						await pendingGate
						pendingFinished = true
						assert(false, 'pending framework branch finding')
						return generation.maxEdgeLength
					},
					{ maxEdgeLength: 0.25 }
				)
				void pending
				await Promise.resolve()
				assert(false, 'failure finding')
				throw new Error('deferred failure')
			})
		} catch (error) {
			thrown = error
		}
		expect(pendingFinished).toBe(true)
		expect((thrown as Error).message).toBe('deferred failure')
		expect(errorDiagnostics(thrown).map((entry) => entry.message)).toEqual([
			'root setup finding',
			'failure finding',
			'pending framework branch finding',
		])
		expect(generation).toEqual(previous)
		const clean = await withDiagnostics(async () => {
			assert(false, 'clean next root')
			return 'ok'
		})
		expect(clean.diagnostics.map((entry) => entry.message)).toEqual(['clean next root'])
	})
})

function conflictSystemMessage(): string {
	return 'constraints: conflict (shaft diameter, shaft radius); kept last valid solution'
}
