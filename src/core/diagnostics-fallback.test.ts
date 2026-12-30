import { describe, expect, it } from 'vitest'

// Force the browser fallback path before diagnostics/globals load lazily.
;(globalThis as any).__TSCULPT_FORCE_GLOBALS_FALLBACK__ = true

function deferred() {
	let resolve!: () => void
	const promise = new Promise<void>((r) => {
		resolve = r
	})
	return { promise, resolve }
}

async function bounded<T>(promise: Promise<T>, ms = 1500): Promise<T> {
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

async function freshIsolated(label: string, expected: string) {
	const { assert, withDiagnostics } = await import('./diagnostics')
	const result = await bounded(
		withDiagnostics(async () => {
			await Promise.resolve()
			assert(false, expected)
			return label
		})
	)
	expect(result.value).toBe(label)
	expect(result.diagnostics.map((entry) => entry.message)).toEqual([expected])
}

describe('model diagnostics browser fallback', () => {
	it('tracks scoped work started during module initialization until quiescent', async () => {
		const { checkModuleInitializationCases } = await import('./diagnostics-module-init.cases')
		await bounded(checkModuleInitializationCases())
	})
	it('isolates overlapping async notes on later direct and snapshot reuse', async () => {
		const { note, withDiagnostics } = await import('./diagnostics')
		const { createComputation, runtimeComputationOf } = await import('./computed/base')
		const gate = deferred()
		let calls = 0
		const a = createComputation(async () => {
			await gate.promise
			note`A note`
		})
		const b = createComputation(
			async () => {
				calls++
				gate.resolve()
				await gate.promise
				note`B note`
				return 2
			},
			[],
			{ previewEligible: true }
		)
		const both = await bounded(withDiagnostics(() => Promise.all([a.compute(), b.compute()])))
		expect(both.notes).toEqual(['A note', 'B note'])
		const onlyB = () => withDiagnostics(() => b.compute())
		expect((await onlyB()).notes).toEqual(['B note'])
		const settledCalls = calls
		expect((await onlyB()).notes).toEqual(['B note'])
		expect(calls).toBe(settledCalls)
		runtimeComputationOf(b)!.invalidateForParameters()
		expect((await onlyB()).notes).toEqual(['B note'])
		expect(calls).toBe(settledCalls)
	})

	it('reuses independent lifted branches without caching sibling notes', async () => {
		const { note, withDiagnostics } = await import('./diagnostics')
		const { lift } = await import('./computed/factories')
		let calls = 0
		const branch = lift(
			(name: string) => {
				calls++
				note`${name}`
				return name
			},
			{ previewEligible: true }
		)
		const a = branch('A')
		const b = branch('B')
		await withDiagnostics(() => Promise.all([a.compute(), b.compute()]))
		expect((await withDiagnostics(() => b.compute())).notes).toEqual(['B'])
		expect((await withDiagnostics(() => a.compute())).notes).toEqual(['A'])
		expect(calls).toBe(2)
	})

	it('captures both earlier and later notes when joining a pending dependency', async () => {
		const { note, withDiagnostics } = await import('./diagnostics')
		const { createComputation } = await import('./computed/base')
		const gate = deferred()
		const started = deferred()
		let calls = 0
		const shared = createComputation(async () => {
			calls++
			note`Before join`
			started.resolve()
			await gate.promise
			note`After join`
			return 10
		})
		const b = createComputation(
			async () => {
				const pending = shared.compute()
				note`B joined`
				gate.resolve()
				return pending
			},
			[shared],
			{ previewEligible: true }
		)
		await bounded(
			withDiagnostics(async () => {
				const first = shared.compute()
				await started.promise
				return Promise.all([first, b.compute()])
			})
		)
		expect((await withDiagnostics(() => b.compute())).notes).toEqual([
			'Before join',
			'B joined',
			'After join',
		])
		expect(calls).toBe(1)
	})

	it('does not attribute evaluation notes to a sole pending async computation', async () => {
		const { note, withDiagnostics } = await import('./diagnostics')
		const { createComputation } = await import('./computed/base')
		const gate = deferred()
		let callsB = 0
		const b = createComputation(
			async () => {
				callsB++
				await gate.promise
				note`B own note`
				return 2
			},
			[],
			{ previewEligible: true }
		)
		const first = await bounded(
			withDiagnostics(async () => {
				const pending = b.compute()
				await Promise.resolve()
				note`Root note while B pending`
				gate.resolve()
				await pending
			})
		)
		expect(first.notes).toEqual(['Root note while B pending', 'B own note'])

		const second = await bounded(
			withDiagnostics(async () => {
				note`Second root`
				await b.compute()
			})
		)
		expect(second.notes).toEqual(['Second root', 'B own note'])
		expect(second.notes).not.toContain('Root note while B pending')
		expect(callsB).toBe(1)
	})
	for (const kind of ['root throw', 'child throw', 'late child'] as const) {
		it(`drains computations under their original settings: ${kind}`, async () => {
			const { checkPendingLifetime } = await import('./diagnostics-pending.cases')
			await bounded(checkPendingLifetime(kind))
		})
	}

	it('supports explicit awaited nesting and rejects expired handles', async () => {
		const { DiagnosticScopeExpiredError, assert, withDiagnostics } = await import('./diagnostics')
		let captured: import('./diagnostics').DiagnosticScope | undefined
		const outer = await bounded(
			withDiagnostics(async (scope) => {
				captured = scope
				assert(false, 'outer before await')
				await Promise.resolve()
				const inner = await scope.withDiagnostics(async (nested) => {
					expect(nested).not.toBe(scope)
					expect(typeof nested.withGlobals).toBe('function')
					await Promise.resolve()
					assert(false, 'inner after await')
					return 'nested-value'
				})
				expect(inner.value).toBe('nested-value')
				expect(inner.diagnostics.map((entry) => entry.message)).toEqual([
					'outer before await',
					'inner after await',
				])
				assert(false, 'outer after inner')
				return inner.value
			})
		)
		expect(outer.value).toBe('nested-value')
		expect(outer.diagnostics.map((entry) => entry.message)).toEqual([
			'outer before await',
			'inner after await',
			'outer after inner',
		])
		expect(captured).toBeDefined()
		for (const call of [
			() => captured!.withDiagnostics(async () => 'expired'),
			() => captured!.withGlobals(async () => 'expired', {}),
			() => captured!.withGlobalsRoot(async () => 'expired', {}),
		]) {
			await expect(call()).rejects.toBeInstanceOf(DiagnosticScopeExpiredError)
		}
		await freshIsolated('fresh', 'fresh finding')
	})

	it.each(['withGlobals', 'withGlobalsRoot'] as const)(
		'owner-bound %s supplies the scope, preserves overrides and shares findings after awaits',
		async (method) => {
			const { assert, withDiagnostics } = await import('./diagnostics')
			const { generation, withGlobals } = await import('./globals')
			const previous = { ...generation }
			const outcome = await bounded(
				withDiagnostics(async (scope) => {
					assert(false, 'root before')
					await Promise.resolve()
					const value = await scope[method](
						async (owned) => {
							expect(typeof owned.withDiagnostics).toBe('function')
							expect(generation.maxEdgeLength).toBe(0.25)
							assert(false, `${method} finding`)
							await Promise.resolve()
							const inner = await owned.withDiagnostics(async (nested) => {
								expect(nested).not.toBe(owned)
								expect(typeof nested.withGlobals).toBe('function')
								await Promise.resolve()
								assert(false, 'inner')
								return 7
							})
							expect(inner.value).toBe(7)
							expect(inner.diagnostics.map((entry) => entry.message)).toEqual([
								'root before',
								`${method} finding`,
								'inner',
							])
							const ordinary = await withGlobals(
								async () => {
									await Promise.resolve()
									assert(false, 'ordinary override')
									return generation.maxEdgeLength
								},
								{ maxEdgeLength: 0.5 }
							)
							expect(ordinary).toBe(0.5)
							expect(generation.maxEdgeLength).toBe(0.25)
							return inner.value
						},
						{ maxEdgeLength: 0.25 }
					)
					expect(value).toBe(7)
					expect(generation.maxEdgeLength).toBe(previous.maxEdgeLength)
					assert(false, 'root after')
					return value
				})
			)
			expect(outcome.value).toBe(7)
			expect(outcome.diagnostics.map((entry) => entry.message)).toEqual([
				'root before',
				`${method} finding`,
				'inner',
				'ordinary override',
				'root after',
			])
			expect(generation).toEqual(previous)
			await freshIsolated('after owner', 'after owner finding')
		}
	)

	it('allows ordinary public withGlobals during module initialization under an owned root', async () => {
		const { assert, withDiagnostics } = await import('./diagnostics')
		const { generation, withGlobals } = await import('./globals')
		const previous = { ...generation }
		const outcome = await bounded(
			withDiagnostics(async (scope) => {
				return scope.withGlobalsRoot(async () => {
					await Promise.resolve()
					const value = await withGlobals(
						async () => {
							await Promise.resolve()
							assert(false, 'module init override finding')
							return generation.maxEdgeLength
						},
						{ maxEdgeLength: 0.5 }
					)
					expect(generation.maxEdgeLength).toBe(previous.maxEdgeLength)
					return value
				}, {})
			})
		)
		expect(outcome.value).toBe(0.5)
		expect(outcome.diagnostics.map((entry) => entry.message)).toEqual([
			'module init override finding',
		])
		expect(generation).toEqual(previous)
		await freshIsolated('after module init', 'after module init finding')
	})

	it.each(['public', 'owned'] as const)(
		'supports multiple post-await descendants using immediate callback handles under %s roots',
		async (kind) => {
			const { assert, withDiagnostics } = await import('./diagnostics')
			const { generation, withGlobals } = await import('./globals')
			const previous = { ...generation }
			const exercise = async (parent: import('./diagnostics').DiagnosticScope) => {
				expect(generation.maxEdgeLength).toBe(0.5)
				await Promise.resolve()
				const value = await parent.withGlobals(
					async (child) => {
						expect(generation.maxEdgeLength).toBe(0.2)
						assert(false, 'child one finding')
						await Promise.resolve()
						const grandValue = await child.withGlobals(
							async () => {
								expect(generation.maxEdgeLength).toBe(0.3)
								assert(false, 'grandchild two finding')
								await Promise.resolve()
								return generation.maxEdgeLength
							},
							{ maxEdgeLength: 0.3 }
						)
						expect(generation.maxEdgeLength).toBe(0.2)
						return grandValue
					},
					{ maxEdgeLength: 0.2 }
				)
				expect(generation.maxEdgeLength).toBe(0.5)
				const snapshot = await parent.withDiagnostics(async () => 'done')
				return {
					value,
					messages: snapshot.diagnostics.map((entry) => entry.message),
				}
			}
			const expected =
				kind === 'public'
					? ['root public finding', 'child one finding', 'grandchild two finding']
					: ['root owned finding', 'child one finding', 'grandchild two finding']
			let value: number
			let messages: string[]
			if (kind === 'public') {
				const result = await bounded(
					withGlobals(
						async (parent) => {
							assert(false, 'root public finding')
							return exercise(parent)
						},
						{ maxEdgeLength: 0.5 }
					)
				)
				value = result.value
				messages = result.messages
			} else {
				const outcome = await bounded(
					withDiagnostics(async (root) => {
						assert(false, 'root owned finding')
						return root.withGlobalsRoot(async (parent) => exercise(parent), { maxEdgeLength: 0.5 })
					})
				)
				value = outcome.value.value
				messages = outcome.value.messages
				expect(outcome.diagnostics.map((entry) => entry.message)).toEqual(expected)
			}
			expect(value).toBe(0.3)
			expect(messages).toEqual(expected)
			expect(generation).toEqual(previous)
			await freshIsolated(`after ${kind} descendants`, `after ${kind} descendants finding`)
		}
	)

	it('serializes delayed bound siblings and expires child handles while the parent lives', async () => {
		const { DiagnosticScopeExpiredError, assert } = await import('./diagnostics')
		const { generation, withGlobals } = await import('./globals')
		const previous = { ...generation }
		const started = deferred()
		const release = deferred()
		const events: string[] = []
		let completedChild: import('./diagnostics').DiagnosticScope | undefined
		const result = await bounded(
			withGlobals(
				async (parent) => {
					assert(false, 'root sibling finding')
					const first = parent.withGlobals(
						async (child) => {
							completedChild = child
							events.push('first-start')
							assert(false, 'first sibling finding')
							started.resolve()
							await release.promise
							events.push('first-end')
							assert(false, 'first sibling end finding')
							return generation.maxEdgeLength
						},
						{ maxEdgeLength: 0.2 }
					)
					await bounded(started.promise)
					const second = parent.withGlobals(
						async () => {
							events.push('second-start')
							assert(false, 'second sibling finding')
							return generation.maxEdgeLength
						},
						{ maxEdgeLength: 0.3 }
					)
					for (let i = 0; i < 4; i++) await Promise.resolve()
					expect(events).toEqual(['first-start'])
					expect(generation.maxEdgeLength).toBe(0.2)
					release.resolve()
					const values = await bounded(Promise.all([first, second]))
					expect(values).toEqual([0.2, 0.3])
					expect(generation.maxEdgeLength).toBe(0.5)
					let ran = false
					await expect(
						completedChild!.withGlobals(
							async () => {
								ran = true
							},
							{ maxEdgeLength: 0.4 }
						)
					).rejects.toBeInstanceOf(DiagnosticScopeExpiredError)
					await expect(
						completedChild!.withDiagnostics(async () => {
							ran = true
							return 'late'
						})
					).rejects.toBeInstanceOf(DiagnosticScopeExpiredError)
					expect(ran).toBe(false)
					expect(generation.maxEdgeLength).toBe(0.5)
					const snapshot = await parent.withDiagnostics(async () => 'done')
					return snapshot.diagnostics.map((entry) => entry.message)
				},
				{ maxEdgeLength: 0.5 }
			)
		)
		expect(result).toEqual([
			'root sibling finding',
			'first sibling finding',
			'first sibling end finding',
			'second sibling finding',
		])
		expect(events).toEqual(['first-start', 'first-end', 'second-start'])
		expect(generation).toEqual(previous)
		await freshIsolated('after bound siblings', 'after bound siblings finding')
	})

	it('rejects expired child handles while parent and later roots are active', async () => {
		const { DiagnosticScopeExpiredError, assert, withDiagnostics } = await import('./diagnostics')
		const { generation } = await import('./globals')
		const previous = { ...generation }
		let globalsHandle: import('./diagnostics').DiagnosticScope | undefined
		let diagnosticsHandle: import('./diagnostics').DiagnosticScope | undefined
		let ran = false
		const outcome = await bounded(
			withDiagnostics(async (scope) => {
				assert(false, 'root finding')
				await scope.withGlobalsRoot(
					async (child) => {
						globalsHandle = child
						assert(false, 'globals child finding')
						const nested = await child.withDiagnostics(async (diagnosticChild) => {
							diagnosticsHandle = diagnosticChild
							assert(false, 'diagnostics child finding')
							return 4
						})
						expect(nested.value).toBe(4)
						await expect(
							diagnosticsHandle!.withDiagnostics(async () => {
								ran = true
								return 'late'
							})
						).rejects.toBeInstanceOf(DiagnosticScopeExpiredError)
						await expect(
							diagnosticsHandle!.withGlobals(
								async () => {
									ran = true
								},
								{ maxEdgeLength: 0.5 }
							)
						).rejects.toBeInstanceOf(DiagnosticScopeExpiredError)
						expect(generation.maxEdgeLength).toBe(0.25)
						expect(ran).toBe(false)
					},
					{ maxEdgeLength: 0.25 }
				)
				await expect(
					globalsHandle!.withGlobals(
						async () => {
							ran = true
						},
						{ maxEdgeLength: 0.5 }
					)
				).rejects.toBeInstanceOf(DiagnosticScopeExpiredError)
				expect(generation.maxEdgeLength).toBe(previous.maxEdgeLength)
				expect(ran).toBe(false)
				return 'ok'
			})
		)
		expect(outcome.value).toBe('ok')
		expect(outcome.diagnostics.map((entry) => entry.message)).toEqual([
			'root finding',
			'globals child finding',
			'diagnostics child finding',
		])
		expect(generation).toEqual(previous)
		// Expired root handle while a later evaluation is active.
		let expiredRoot: import('./diagnostics').DiagnosticScope | undefined
		await bounded(
			withDiagnostics(async (scope) => {
				expiredRoot = scope
				assert(false, 'first root')
			})
		)
		const later = await bounded(
			withDiagnostics(async () => {
				assert(false, 'later root')
				await expect(
					expiredRoot!.withDiagnostics(async () => {
						ran = true
						return 'late'
					})
				).rejects.toBeInstanceOf(DiagnosticScopeExpiredError)
				expect(ran).toBe(false)
				return 'later'
			})
		)
		expect(later.diagnostics.map((entry) => entry.message)).toEqual(['later root'])
		await freshIsolated('after expired handles', 'after expired handles finding')
	})

	it.each(['withGlobals', 'withGlobalsRoot'] as const)(
		'timer callbacks through scope.%s share the live root and restore globals',
		async (method) => {
			const { assert, withDiagnostics } = await import('./diagnostics')
			const { generation } = await import('./globals')
			const previous = { ...generation }
			const outcome = await bounded(
				withDiagnostics(async (scope) => {
					assert(false, 'before timer')
					const value = await new Promise<number>((resolve, reject) => {
						setTimeout(() => {
							scope[method](
								async () => {
									await Promise.resolve()
									assert(false, `${method} timer child`)
									return generation.maxEdgeLength
								},
								{ maxEdgeLength: 0.25 }
							).then((result) => {
								expect(generation.maxEdgeLength).toBe(previous.maxEdgeLength)
								resolve(result)
							}, reject)
						}, 0)
					})
					assert(false, 'after timer')
					return value
				})
			)
			expect(outcome.value).toBe(0.25)
			expect(outcome.diagnostics.map((entry) => entry.message)).toEqual([
				'before timer',
				`${method} timer child`,
				'after timer',
			])
			expect(generation).toEqual(previous)
			await freshIsolated('after method timer', 'after method timer finding')
		}
	)

	it('collects deferred lazy Computed findings and drains framework branches in fallback', async () => {
		const { assert, errorDiagnostics, withDiagnostics } = await import('./diagnostics')
		const { generation } = await import('./globals')
		const { lift } = await import('./computed/factories')
		const { box } = await import('./geometries')
		const { createConstraintSystem } = await import('./geometric-constraints')
		const { resolveComputable } = await import('./ts/async')
		const { v3 } = await import('./types/builders')
		type AMesh = import('./types/mesh').AMesh
		const previous = { ...generation }
		const conflict = createConstraintSystem({
			variables: { radius: 5 },
			constraints: [
				{ name: 'shaft diameter', kind: 'linear', terms: { radius: 2 }, value: 10 },
				{ name: 'shaft radius', kind: 'dimension', variable: 'radius', value: 5 },
			],
		})
		conflict.solve()
		const seed = box({ radius: v3(3, 4, 5) })
		const stage = lift(async (mesh: AMesh) => {
			await Promise.resolve()
			assert(false, `fallback deferred helper maxEdge=${generation.maxEdgeLength}`)
			conflict.setConstraintValue('shaft diameter', 14)
			conflict.solve()
			return mesh
		})(seed)
		const chain = lift((mesh: AMesh) => mesh)(stage)
		const outcome = await bounded(
			withDiagnostics(async (root) =>
				root.withGlobalsRoot(async () => resolveComputable(chain), { maxEdgeLength: 0.25 })
			)
		)
		expect(outcome.value).toBeTruthy()
		expect(outcome.diagnostics.map((entry) => entry.message)).toEqual([
			'fallback deferred helper maxEdge=0.25',
			'constraints: conflict (shaft diameter, shaft radius); kept last valid solution',
		])
		expect(generation).toEqual(previous)
		await freshIsolated('after fallback deferred', 'after fallback deferred finding')

		let releasePending: () => void = () => {}
		const pendingGate = new Promise<void>((resolve) => {
			releasePending = resolve
		})
		let pendingFinished = false
		setTimeout(() => releasePending(), 20)
		let thrown: unknown
		try {
			await bounded(
				withDiagnostics(async (root) => {
					assert(false, 'fallback root failure setup')
					const pending = root.withGlobals(
						async () => {
							await pendingGate
							pendingFinished = true
							assert(false, 'fallback pending branch')
							return generation.maxEdgeLength
						},
						{ maxEdgeLength: 0.5 }
					)
					void pending
					await Promise.resolve()
					assert(false, 'fallback deferred failure')
					throw new Error('fallback boom')
				})
			)
		} catch (error) {
			thrown = error
		}
		expect(pendingFinished).toBe(true)
		expect((thrown as Error).message).toBe('fallback boom')
		expect(errorDiagnostics(thrown).map((entry) => entry.message)).toEqual([
			'fallback root failure setup',
			'fallback deferred failure',
			'fallback pending branch',
		])
		expect(generation).toEqual(previous)
		await freshIsolated('after fallback drain', 'after fallback drain finding')
	})

	it('keeps enclosing globals live for pending framework work on success and rejection in fallback', async () => {
		const { assert, errorDiagnostics, withDiagnostics } = await import('./diagnostics')
		const { generation, withGlobals } = await import('./globals')
		const { lift } = await import('./computed/factories')
		const { box } = await import('./geometries')
		const { v3 } = await import('./types/builders')
		type AMesh = import('./types/mesh').AMesh
		const previous = { ...generation }
		for (const reject of [false, true]) {
			const seen: unknown[] = []
			let thrown: unknown
			let diagnostics: string[] = []
			try {
				const outcome = await bounded(
					withDiagnostics(async (root) =>
						root.withGlobalsRoot(
							async () => {
								const pending = lift(async (mesh: AMesh) => {
									await new Promise((resolve) => setTimeout(resolve, 15))
									seen.push(['read', generation.maxEdgeLength])
									const grain = await withGlobals(async () => generation.grain, { grain: 0.1 })
									seen.push(['override', grain, generation.maxEdgeLength])
									assert(false, `fallback pending ${reject ? 'reject' : 'success'} finding`)
									return mesh
								})(box({ radius: v3(1, 1, 1) })).compute()
								void pending
								await Promise.resolve()
								if (reject) throw new Error('fallback main rejection')
								return box({ radius: v3(2, 2, 2) })
							},
							{ maxEdgeLength: 0.25 }
						)
					)
				)
				diagnostics = outcome.diagnostics.map((entry) => entry.message)
			} catch (error) {
				thrown = error
				diagnostics = errorDiagnostics(error).map((entry) => entry.message)
			}
			if (reject) expect((thrown as Error).message).toBe('fallback main rejection')
			expect(seen).toEqual([
				['read', 0.25],
				['override', 0.1, 0.25],
			])
			expect(diagnostics).toEqual([`fallback pending ${reject ? 'reject' : 'success'} finding`])
			expect(generation).toEqual(previous)
		}
		await freshIsolated('after fallback pending lifetime', 'after fallback pending lifetime')
	})

	it('attributes timer callback nesting to the live root and rejects after expiry', async () => {
		const { DiagnosticScopeExpiredError, assert, withDiagnostics } = await import('./diagnostics')
		const outcome = await bounded(
			withDiagnostics(async (scope) => {
				assert(false, 'before timer')
				const value = await new Promise<string>((resolve, reject) => {
					setTimeout(() => {
						scope
							.withDiagnostics(async () => {
								await Promise.resolve()
								assert(false, 'timer child')
								return 'ticks'
							})
							.then((result) => resolve(result.value), reject)
					}, 0)
				})
				assert(false, 'after timer')
				return value
			})
		)
		expect(outcome.value).toBe('ticks')
		expect(outcome.diagnostics.map((entry) => entry.message)).toEqual([
			'before timer',
			'timer child',
			'after timer',
		])

		let expiredScope: import('./diagnostics').DiagnosticScope | undefined
		await bounded(
			withDiagnostics(async (scope) => {
				expiredScope = scope
			})
		)
		const expired = await new Promise<unknown>((resolve) => {
			setTimeout(() => {
				expiredScope!
					.withDiagnostics(async () => 'late')
					.then(
						() => resolve('resolved'),
						(error) => resolve(error)
					)
			}, 0)
		})
		expect(expired).toBeInstanceOf(DiagnosticScopeExpiredError)
		await freshIsolated('after timer expiry', 'after timer expiry finding')
	})

	it.each(['withGlobals', 'withGlobalsRoot'] as const)(
		'preserves findings and restores globals on sync throw and async rejection in %s',
		async (method) => {
			const { assert, errorDiagnostics, withDiagnostics } = await import('./diagnostics')
			const { generation } = await import('./globals')
			const previous = { ...generation }
			const outcome = await bounded(
				withDiagnostics(async (scope) => {
					assert(false, 'root start')
					let syncError: unknown
					try {
						await scope[method](
							() => {
								assert(false, 'sync child')
								throw new Error('sync boom')
							},
							{ maxEdgeLength: 0.25 }
						)
					} catch (error) {
						syncError = error
					}
					expect((syncError as Error).message).toBe('sync boom')
					expect(errorDiagnostics(syncError).map((entry) => entry.message)).toEqual([
						'root start',
						'sync child',
					])
					expect(generation.maxEdgeLength).toBe(previous.maxEdgeLength)

					let asyncError: unknown
					try {
						await scope[method](
							async () => {
								await Promise.resolve()
								assert(false, 'async child')
								throw new Error('async boom')
							},
							{ maxEdgeLength: 0.25 }
						)
					} catch (error) {
						asyncError = error
					}
					expect((asyncError as Error).message).toBe('async boom')
					expect(errorDiagnostics(asyncError).map((entry) => entry.message)).toEqual([
						'root start',
						'sync child',
						'async child',
					])
					expect(generation.maxEdgeLength).toBe(previous.maxEdgeLength)
					assert(false, 'root after')
					return 'ok'
				})
			)
			expect(outcome.diagnostics.map((entry) => entry.message)).toEqual([
				'root start',
				'sync child',
				'async child',
				'root after',
			])
			expect(generation).toEqual(previous)
			await freshIsolated('after scope errors', 'after scope errors finding')
		}
	)

	it.each(['withGlobals', 'withGlobalsRoot'] as const)(
		'standalone %s preserves findings on sync throw and async rejection and restores globals',
		async (wrapperName) => {
			const { assert, errorDiagnostics } = await import('./diagnostics')
			const { generation, withGlobals, withGlobalsRoot } = await import('./globals')
			const wrapper = wrapperName === 'withGlobals' ? withGlobals : withGlobalsRoot
			const previous = { ...generation }
			const events: string[] = []
			let syncError: unknown
			try {
				await bounded(
					wrapper(
						() => {
							events.push('sync-start')
							assert(false, `${wrapperName} sync finding`)
							throw new Error('sync boom')
						},
						{ maxEdgeLength: 0.25 }
					)
				)
			} catch (error) {
				syncError = error
			}
			expect((syncError as Error).message).toBe('sync boom')
			expect(errorDiagnostics(syncError).map((entry) => entry.message)).toEqual([
				`${wrapperName} sync finding`,
			])
			expect(generation).toEqual(previous)
			expect(events).toEqual(['sync-start'])

			let asyncError: unknown
			try {
				await bounded(
					wrapper(
						async () => {
							await Promise.resolve()
							assert(false, `${wrapperName} async finding`)
							throw new Error('async boom')
						},
						{ maxEdgeLength: 0.25 }
					)
				)
			} catch (error) {
				asyncError = error
			}
			expect((asyncError as Error).message).toBe('async boom')
			expect(errorDiagnostics(asyncError).map((entry) => entry.message)).toEqual([
				`${wrapperName} async finding`,
			])
			expect(generation).toEqual(previous)
			await freshIsolated('after standalone error', 'after standalone error finding')
		}
	)

	it.each([
		['withGlobals', 'withDiagnostics'],
		['withGlobalsRoot', 'withDiagnostics'],
		['withDiagnostics', 'withGlobals'],
		['withDiagnostics', 'withGlobalsRoot'],
	] as const)('isolates standalone overlap: %s first, then %s', async (firstKind, secondKind) => {
		const { assert, withDiagnostics } = await import('./diagnostics')
		const { generation, withGlobals, withGlobalsRoot } = await import('./globals')
		const previous = { ...generation }
		const started = deferred()
		const release = deferred()
		const events: string[] = []

		const firstPromise =
			firstKind === 'withDiagnostics'
				? withDiagnostics(async () => {
						events.push('first-start')
						assert(false, 'first-before')
						started.resolve()
						await release.promise
						events.push('first-end')
						assert(false, 'first-after')
						return { messages: undefined as string[] | undefined }
					})
				: (firstKind === 'withGlobals' ? withGlobals : withGlobalsRoot)(
						async (scope) => {
							events.push('first-start')
							assert(false, 'first-before')
							started.resolve()
							await release.promise
							events.push('first-end')
							const child = await scope.withDiagnostics(async () => {
								await Promise.resolve()
								return 'child-value'
							})
							expect(child.value).toBe('child-value')
							expect(child.diagnostics.map((entry) => entry.message)).toEqual(['first-before'])
							assert(false, 'first-after')
							return {
								messages: child.diagnostics.map((entry) => entry.message),
								maxEdgeLength: generation.maxEdgeLength,
							}
						},
						{ maxEdgeLength: 0.25 }
					)

		await bounded(started.promise)
		const secondPromise =
			secondKind === 'withDiagnostics'
				? withDiagnostics(async () => {
						events.push('second-start')
						await Promise.resolve()
						assert(false, 'second-finding')
						return 'second-done'
					})
				: (secondKind === 'withGlobals' ? withGlobals : withGlobalsRoot)(
						async (scope) => {
							events.push('second-start')
							assert(false, 'second-before')
							await Promise.resolve()
							const child = await scope.withDiagnostics(async () => {
								assert(false, 'second-inner')
								return 'second-inner-value'
							})
							return {
								messages: child.diagnostics.map((entry) => entry.message),
								value: child.value,
							}
						},
						{ maxEdgeLength: 0.5 }
					)

		for (let i = 0; i < 4; i++) await Promise.resolve()
		expect(events).toEqual(['first-start'])
		expect(generation.maxEdgeLength).toBe(
			firstKind === 'withDiagnostics' ? previous.maxEdgeLength : 0.25
		)

		release.resolve()
		if (firstKind === 'withDiagnostics') {
			const firstResult = await bounded(firstPromise as Promise<any>)
			expect(firstResult.diagnostics.map((entry: any) => entry.message)).toEqual([
				'first-before',
				'first-after',
			])
		} else {
			const firstResult = await bounded(firstPromise as Promise<any>)
			expect(firstResult.messages).toEqual(['first-before'])
			expect(firstResult.maxEdgeLength).toBe(0.25)
		}

		if (secondKind === 'withDiagnostics') {
			const secondResult = await bounded(secondPromise as Promise<any>)
			expect(secondResult.diagnostics.map((entry: any) => entry.message)).toEqual([
				'second-finding',
			])
		} else {
			const secondResult = await bounded(secondPromise as Promise<any>)
			expect(secondResult.messages).toEqual(['second-before', 'second-inner'])
			expect(secondResult.value).toBe('second-inner-value')
		}
		expect(events).toEqual(['first-start', 'first-end', 'second-start'])
		expect(generation).toEqual(previous)
		await freshIsolated('after overlap', 'after overlap finding')
	})
})
