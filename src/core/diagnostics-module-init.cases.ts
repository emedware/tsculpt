import { expect } from 'vitest'
import {
	assert,
	errorDiagnostics,
	errorNotes,
	note,
	type DiagnosticScope,
	withDiagnostics,
	withModuleInitialization,
} from './diagnostics'
import { generation, withGlobals, withGlobalsRoot } from './globals'

async function inHostEvaluation<T>(fn: () => Promise<T>) {
	return withDiagnostics(async (scope: DiagnosticScope) =>
		scope.withGlobals(async () => fn(), {})
	)
}

/** Shared native/fallback matrix for tracked sculpt module initialization. */
export async function checkModuleInitializationCases() {
	const previous = { ...generation }
	const events: string[] = []
	const suspended = await inHostEvaluation(async () => {
		await withModuleInitialization(async () => {
			withGlobals(
				async (scope) => {
					events.push('init-start')
					await Promise.resolve()
					// Spawn work from the awaited init callback without awaiting it:
					// the session drain must still wait until it settles.
					void scope.withGlobals(
						async () => {
							await Promise.resolve()
							events.push('spawned')
							assert(false, 'spawned init finding')
							note`spawned init note`
						},
						{ grain: 0.1 }
					)
					events.push('init-after-spawn')
					assert(false, 'suspended init finding')
				},
				{ maxEdgeLength: 0.5 }
			)
			events.push('import-done')
		})
		events.push('after-init')
	})
	expect(events).toEqual([
		'import-done',
		'init-start',
		'init-after-spawn',
		'spawned',
		'after-init',
	])
	expect(suspended.diagnostics.map((entry) => entry.message)).toEqual([
		'suspended init finding',
		'spawned init finding',
	])
	expect(suspended.notes).toEqual(['spawned init note'])
	expect(generation).toEqual(previous)

	const sync = await inHostEvaluation(async () => {
		await withModuleInitialization(() => {
			withGlobals(
				() => {
					assert(false, 'sync init finding')
					note`sync init note`
				},
				{ maxEdgeLength: 0.25 }
			)
		})
	})
	expect(sync.diagnostics.map((entry) => entry.message)).toEqual(['sync init finding'])
	expect(sync.notes).toEqual(['sync init note'])
	expect(generation).toEqual(previous)

	const siblings: string[] = []
	const serialized = await inHostEvaluation(async () => {
		await withModuleInitialization(() => {
			withGlobals(
				async () => {
					siblings.push('a-start')
					await Promise.resolve()
					siblings.push('a-end')
				},
				{ grain: 0.2 }
			)
			withGlobals(
				async () => {
					siblings.push('b-start')
					await Promise.resolve()
					siblings.push('b-end')
				},
				{ grain: 0.3 }
			)
		})
	})
	expect(serialized.diagnostics).toEqual([])
	expect(siblings).toEqual(['a-start', 'a-end', 'b-start', 'b-end'])
	expect(generation).toEqual(previous)

	const rootInit = await inHostEvaluation(async () => {
		await withModuleInitialization(async () => {
			withGlobalsRoot(
				async () => {
					await Promise.resolve()
					assert(false, 'root init finding')
					note`root init note`
				},
				{ maxEdgeLength: 0.4 }
			)
		})
	})
	expect(rootInit.diagnostics.map((entry) => entry.message)).toEqual(['root init finding'])
	expect(rootInit.notes).toEqual(['root init note'])
	expect(generation).toEqual(previous)

	const ownedInit = await inHostEvaluation(async () => {
		await withModuleInitialization(async () => {
			withGlobals(
				async (scope) => {
					await Promise.resolve()
					await scope.withDiagnostics(async () => {
						await Promise.resolve()
						assert(false, 'owned init finding')
						note`owned init note`
					})
				},
				{ maxEdgeLength: 0.45 }
			)
		})
	})
	expect(ownedInit.diagnostics.map((entry) => entry.message)).toEqual(['owned init finding'])
	expect(ownedInit.notes).toEqual(['owned init note'])
	expect(generation).toEqual(previous)

	let failure: unknown
	try {
		await inHostEvaluation(async () => {
			await withModuleInitialization(async () => {
				withGlobals(
					async () => {
						await Promise.resolve()
						assert(false, 'failing init finding')
						note`failing init note`
						throw new Error('init boom')
					},
					{ maxEdgeLength: 0.75 }
				)
			})
		})
	} catch (error) {
		failure = error
	}
	expect(failure).toBeInstanceOf(Error)
	expect((failure as Error).message).toBe('init boom')
	expect(errorDiagnostics(failure).map((entry) => entry.message)).toEqual(['failing init finding'])
	expect(errorNotes(failure)).toEqual(['failing init note'])
	expect(generation).toEqual(previous)

	// A later independent initialization does not reuse the failed session.
	const retry = await inHostEvaluation(async () => {
		await withModuleInitialization(async () => {
			withGlobals(
				async () => {
					await Promise.resolve()
					assert(false, 'retry finding')
				},
				{ maxEdgeLength: 0.35 }
			)
		})
	})
	expect(retry.diagnostics.map((entry) => entry.message)).toEqual(['retry finding'])
	expect(generation).toEqual(previous)
}
