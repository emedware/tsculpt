import { describe, expect, it } from 'vitest'
import { checkAssemblyPath } from './assembly-checks'
import {
	attachErrorDiagnostics,
	diagnosticCounts,
	errorDiagnostics,
	withDiagnostics,
} from './diagnostics'
import { createConstraintSystem } from './geometric-constraints'
import { box } from './geometries'
import { analyzeGeometry } from './geometry-utils'
import { repairMesh } from './geometry-utils'
import { applyManufacturingCompensation } from './manufacturing'
import { v3 } from './types/builders'
import type { AMesh } from './types/mesh'

function block(half: [number, number, number], center: [number, number, number] = [0, 0, 0]) {
	return box({
		radius: v3(half[0], half[1], half[2]),
		center: v3(center[0], center[1], center[2]),
	})
}

const openTriangle = {
	vectors: [v3(0, 0, 0), v3(1, 0, 0), v3(0, 1, 0)],
	faces: [[0, 1, 2]],
} as unknown as AMesh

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
	const result = await bounded(
		withDiagnostics(async () => {
			await Promise.resolve()
			;(await import('./diagnostics')).assert(false, expected)
			return label
		})
	)
	expect(result.value).toBe(label)
	expect(result.diagnostics.map((entry) => entry.message)).toEqual([expected])
}

function conflictSystem() {
	return createConstraintSystem({
		variables: { radius: 5 },
		constraints: [
			{ name: 'shaft diameter', kind: 'linear', terms: { radius: 2 }, value: 10 },
			{ name: 'shaft radius', kind: 'dimension', variable: 'radius', value: 5 },
		],
	})
}

describe('model diagnostics evaluation scope', () => {
	it('tracks scoped work started during module initialization until quiescent', async () => {
		const { checkModuleInitializationCases } = await import('./diagnostics-module-init.cases')
		await bounded(checkModuleInitializationCases())
	})
	it('collects assert, warn and info in order and stays quiet when conditions are true', async () => {
		const outcome = await withDiagnostics(async () => {
			await Promise.resolve()
			const assertResult = (await import('./diagnostics')).assert(true, 'true assert')
			const warnResult = (await import('./diagnostics')).warn(true, 'true warn')
			const { assert, warn, info } = await import('./diagnostics')
			assert(false, 'first failure')
			warn(false, 'first warning')
			info('measurement', { value: 3 })
			assert(false, 'second failure')
			return { assertResult, warnResult }
		})
		expect(outcome.value).toEqual({ assertResult: true, warnResult: true })
		expect(outcome.diagnostics.map((entry) => entry.message)).toEqual([
			'first failure',
			'first warning',
			'measurement',
			'second failure',
		])
		expect(outcome.diagnostics.map((entry) => entry.severity)).toEqual([
			'error',
			'warning',
			'info',
			'error',
		])
		expect(outcome.diagnostics[2]?.details).toEqual({ value: 3 })
	})

	it('isolates concurrent async evaluations and cleans up after exceptions', async () => {
		const { assert, warn } = await import('./diagnostics')
		let releaseA!: () => void
		let releaseB!: () => void
		const gateA = new Promise<void>((resolve) => {
			releaseA = resolve
		})
		const gateB = new Promise<void>((resolve) => {
			releaseB = resolve
		})
		const a = withDiagnostics(async () => {
			assert(false, 'A early')
			await gateA
			warn(false, 'A late')
		})
		const b = withDiagnostics(async () => {
			await gateB
			assert(false, 'B only')
		})
		releaseB()
		releaseA()
		const [outcomeA, outcomeB] = await bounded(Promise.all([a, b]))
		expect(outcomeA.diagnostics.map((entry) => entry.message)).toEqual(['A early', 'A late'])
		expect(outcomeB.diagnostics.map((entry) => entry.message)).toEqual(['B only'])

		let thrown: unknown
		try {
			await withDiagnostics(async () => {
				assert(false, 'before throw')
				throw new Error('boom')
			})
		} catch (error) {
			thrown = error
		}
		expect(thrown).toBeInstanceOf(Error)
		expect((thrown as Error).message).toBe('boom')
		expect(errorDiagnostics(thrown).map((entry) => entry.message)).toEqual(['before throw'])

		const clean = await withDiagnostics(async () => 'ok')
		expect(clean.diagnostics).toEqual([])
	})

	it('shares the enclosing collector only for explicit scope children and keeps free roots independent', async () => {
		const { DiagnosticScopeExpiredError, assert, warn, withDiagnostics } = await import(
			'./diagnostics'
		)
		let capturedScope: import('./diagnostics').DiagnosticScope | undefined
		const nested = await withDiagnostics(async (scope) => {
			capturedScope = scope
			assert(false, 'outer before')
			const inner = await scope.withDiagnostics(async (nestedScope) => {
				expect(nestedScope).not.toBe(scope)
				expect(typeof nestedScope.withGlobals).toBe('function')
				warn(false, 'nested warning')
				return 'inner-value'
			})
			expect(inner.diagnostics.map((entry) => entry.message)).toEqual([
				'outer before',
				'nested warning',
			])
			assert(false, 'outer after')
			return inner.value
		})
		expect(nested.value).toBe('inner-value')
		expect(nested.diagnostics.map((entry) => entry.message)).toEqual([
			'outer before',
			'nested warning',
			'outer after',
		])

		// A free withDiagnostics call is an independent root even inside a root.
		const independent = await withDiagnostics(async () => {
			assert(false, 'root only')
			const fresh = await withDiagnostics(async () => {
				await Promise.resolve()
				assert(false, 'fresh root only')
				return 'fresh'
			})
			expect(fresh.diagnostics.map((entry) => entry.message)).toEqual(['fresh root only'])
			return fresh.value
		})
		expect(independent.value).toBe('fresh')
		expect(independent.diagnostics.map((entry) => entry.message)).toEqual(['root only'])

		let thrown: unknown
		try {
			await withDiagnostics(async (scope) => {
				assert(false, 'outer error finding')
				await scope.withDiagnostics(async () => {
					assert(false, 'inner error finding')
					throw new Error('nested boom')
				})
			})
		} catch (error) {
			thrown = error
		}
		expect((thrown as Error).message).toBe('nested boom')
		expect(errorDiagnostics(thrown).map((entry) => entry.message)).toEqual([
			'outer error finding',
			'inner error finding',
		])

		// Expired handles reject and cannot touch a later evaluation's report.
		await expect(capturedScope!.withDiagnostics(async () => 'late')).rejects.toBeInstanceOf(
			DiagnosticScopeExpiredError
		)
		await expect(capturedScope!.withGlobals(async () => 'late', {})).rejects.toBeInstanceOf(
			DiagnosticScopeExpiredError
		)
		await expect(capturedScope!.withGlobalsRoot(async () => 'late', {})).rejects.toBeInstanceOf(
			DiagnosticScopeExpiredError
		)
		const later = await withDiagnostics(async () => {
			assert(false, 'later finding')
			return 'later'
		})
		expect(later.diagnostics.map((entry) => entry.message)).toEqual(['later finding'])
	})

	it.each(['withGlobals', 'withGlobalsRoot'] as const)(
		'owner-bound %s shares findings after awaits and supports ordinary model overrides',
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
							return ordinary
						},
						{ maxEdgeLength: 0.25 }
					)
					expect(value).toBe(0.5)
					assert(false, 'root after')
					return value
				})
			)
			expect(outcome.diagnostics.map((entry) => entry.message)).toEqual([
				'root before',
				`${method} finding`,
				'ordinary override',
				'root after',
			])
			expect(generation).toEqual(previous)
			await freshIsolated('after owner', 'fresh after owner')
		}
	)

	it('attributes timer callback nesting and cleanly handles sync throws and async rejection', async () => {
		const { assert, errorDiagnostics, withDiagnostics } = await import('./diagnostics')
		const { generation } = await import('./globals')
		const previous = { ...generation }
		const timerRoot = await bounded(
			withDiagnostics(async (scope) => {
				assert(false, 'before timer')
				const value = await new Promise<string>((resolve, reject) => {
					setTimeout(() => {
						scope
							.withGlobalsRoot(
								async () => {
									await Promise.resolve()
									assert(false, 'timer globals')
									return generation.maxEdgeLength
								},
								{ maxEdgeLength: 0.25 }
							)
							.then(() => resolve('timer-done'), reject)
					}, 0)
				})
				expect(generation.maxEdgeLength).toBe(previous.maxEdgeLength)
				assert(false, 'after timer')
				return value
			})
		)
		expect(timerRoot.diagnostics.map((entry) => entry.message)).toEqual([
			'before timer',
			'timer globals',
			'after timer',
		])

		let syncError: unknown
		try {
			await withDiagnostics(async (scope) => {
				assert(false, 'root sync')
				await scope.withGlobals(
					() => {
						assert(false, 'globals sync')
						throw new Error('sync boom')
					},
					{ maxEdgeLength: 0.25 }
				)
			})
		} catch (error) {
			syncError = error
		}
		expect((syncError as Error).message).toBe('sync boom')
		expect(errorDiagnostics(syncError).map((entry) => entry.message)).toEqual([
			'root sync',
			'globals sync',
		])
		expect(generation).toEqual(previous)

		let asyncError: unknown
		try {
			await withDiagnostics(async (scope) => {
				assert(false, 'root async')
				await scope.withGlobalsRoot(
					async () => {
						await Promise.resolve()
						assert(false, 'globals async')
						throw new Error('async boom')
					},
					{ maxEdgeLength: 0.25 }
				)
			})
		} catch (error) {
			asyncError = error
		}
		expect((asyncError as Error).message).toBe('async boom')
		expect(errorDiagnostics(asyncError).map((entry) => entry.message)).toEqual([
			'root async',
			'globals async',
		])
		expect(generation).toEqual(previous)
		await freshIsolated('after errors', 'fresh after errors')
	})

	it.each([
		['withGlobals', 'withDiagnostics'],
		['withGlobalsRoot', 'withDiagnostics'],
		['withDiagnostics', 'withGlobals'],
		['withDiagnostics', 'withGlobalsRoot'],
	] as const)(
		'keeps native standalone overlap isolated: %s then %s',
		async (firstKind, secondKind) => {
			const { assert, withDiagnostics } = await import('./diagnostics')
			const { generation, withGlobals, withGlobalsRoot } = await import('./globals')
			const previous = { ...generation }
			let releaseFirst: () => void = () => {}
			let markStarted: () => void = () => {}
			const gate = new Promise<void>((resolve) => {
				releaseFirst = resolve
			})
			const started = new Promise<void>((resolve) => {
				markStarted = resolve
			})

			const runKind = async (kind: string, label: string, waitForStart: boolean) => {
				if (kind === 'withDiagnostics') {
					const outcome = await withDiagnostics(async (scope) => {
						assert(false, `${label}-before`)
						if (waitForStart) {
							markStarted()
							await gate
						}
						await Promise.resolve()
						const child = await scope.withDiagnostics(async () => {
							assert(false, `${label}-inner`)
							return 'child'
						})
						assert(false, `${label}-after`)
						return child.value
					})
					return outcome.diagnostics.map((entry) => entry.message)
				}
				const wrapper = kind === 'withGlobals' ? withGlobals : withGlobalsRoot
				return wrapper(
					async (scope) => {
						assert(false, `${label}-before`)
						if (waitForStart) {
							markStarted()
							await gate
						}
						await Promise.resolve()
						const child = await scope.withDiagnostics(async () => {
							assert(false, `${label}-inner`)
							return 'child'
						})
						assert(false, `${label}-after`)
						const snapshot = await scope.withDiagnostics(async () => 'done')
						expect(child.value).toBe('child')
						return snapshot.diagnostics.map((entry) => entry.message)
					},
					{ maxEdgeLength: waitForStart ? 0.25 : 0.5 }
				)
			}

			const firstPromise = runKind(firstKind, 'first', true)
			await bounded(started)
			const secondPromise = runKind(secondKind, 'second', false)
			// Native async-context hosts allow independent roots to overlap.
			const secondMessages = await bounded(secondPromise)
			expect(secondMessages).toEqual(['second-before', 'second-inner', 'second-after'])
			releaseFirst()
			const firstMessages = await bounded(firstPromise)
			expect(firstMessages).toEqual(['first-before', 'first-inner', 'first-after'])
			expect(generation).toEqual(previous)
			await freshIsolated('after native overlap', 'fresh native')
		}
	)

	it('supports attaching diagnostics to errors and counting severities', () => {
		const error = attachErrorDiagnostics(new Error('failure'), [
			{ severity: 'error', code: 'a', source: 's', message: 'm' },
			{ severity: 'warning', code: 'b', source: 's', message: 'n' },
			{ severity: 'info', code: 'c', source: 's', message: 'o' },
		])
		expect(diagnosticCounts(errorDiagnostics(error))).toEqual({ error: 1, warning: 1, info: 1 })
	})
})

describe('automatic producer diagnostics', () => {
	it('reports constraint conflict and underconstrained findings with per-call modes', async () => {
		const system = conflictSystem()
		system.solve()
		system.setConstraintValue('shaft diameter', 14)
		system.solve()

		const auto = await withDiagnostics(() => system.solve())
		expect(auto.diagnostics).toHaveLength(1)
		expect(auto.diagnostics[0]).toMatchObject({
			severity: 'error',
			code: 'constraint-conflict',
			source: 'geometric-constraints',
		})
		expect(auto.diagnostics[0]?.message).toContain('shaft diameter')
		expect(auto.diagnostics[0]?.message).toContain('last valid')
		expect(auto.value.values.radius).toBeCloseTo(5, 9)
		expect(auto.diagnostics[0]?.details).toMatchObject({
			conflictingConstraints: ['shaft diameter', 'shaft radius'],
			committed: false,
		})

		const warned = await withDiagnostics(() => system.solve({ diagnostics: 'warn' }))
		expect(warned.diagnostics[0]?.severity).toBe('warning')
		expect(warned.value.values.radius).toBeCloseTo(5, 9)

		const silent = await withDiagnostics(() => system.solve({ diagnostics: 'silent' }))
		expect(silent.diagnostics).toEqual([])

		const free = createConstraintSystem({
			variables: { point: [0, 2] },
			constraints: [{ name: 'line', kind: 'align', a: 'point', axis: 'y', value: 0 }],
		})
		const freeOutcome = await withDiagnostics(() => free.solve())
		expect(freeOutcome.diagnostics).toHaveLength(1)
		expect(freeOutcome.diagnostics[0]).toMatchObject({
			severity: 'warning',
			code: 'constraint-underconstrained',
		})
		expect(freeOutcome.diagnostics[0]?.message).toContain('1 degree of freedom')
		expect(freeOutcome.diagnostics[0]?.details).toEqual({
			status: 'underconstrained',
			degreesOfFreedom: 1,
		})

		const solved = createConstraintSystem({
			variables: { radius: 5 },
			constraints: [{ name: 'diameter', kind: 'linear', terms: { radius: 2 }, value: 10 }],
		})
		expect((await withDiagnostics(() => solved.solve())).diagnostics).toEqual([])

		expect(() => system.solve({ diagnostics: 'loud' as never })).toThrow(/diagnostics/)
		const malformed = await withDiagnostics(async () => {
			let message = ''
			try {
				createConstraintSystem({} as never)
			} catch (error) {
				message = error instanceof Error ? error.message : String(error)
			}
			return message
		})
		expect(malformed.value).toContain('variables')
		expect(malformed.diagnostics).toEqual([])
	})

	it('reports assembly collision and unresolved findings, remaining quiet for clear travel', async () => {
		const pin = block([2, 2, 2])
		const rib = block([1, 1, 1])
		const collision = await withDiagnostics(() =>
			checkAssemblyPath({
				moving: { id: 'pin', mesh: pin },
				obstacles: [{ id: 'rib', mesh: rib }],
				path: { kind: 'slide', from: v3(-6, 0, 0), to: v3(6, 0, 0) },
				samples: 8,
				nearContact: 0.25,
				minPoseSpacing: 0.02,
				samplingBudget: 2048,
			})
		)
		expect(collision.diagnostics).toHaveLength(1)
		expect(collision.diagnostics[0]).toMatchObject({
			severity: 'error',
			code: 'assembly-collision',
			source: 'assembly-checks',
		})
		expect(collision.diagnostics[0]?.message).toContain('rib')
		expect(collision.diagnostics[0]?.message).toContain('mm')
		const details = collision.diagnostics[0]?.details
		expect(details?.obstacleId).toBe('rib')
		expect(typeof details?.poseT).toBe('number')
		expect(details?.pose).toBeTruthy()
		expect(collision.value.status).toBe('collision')

		const warned = await withDiagnostics(() =>
			checkAssemblyPath({
				moving: { id: 'pin', mesh: pin },
				obstacles: [{ id: 'rib', mesh: rib }],
				path: { kind: 'slide', from: v3(-6, 0, 0), to: v3(6, 0, 0) },
				samples: 8,
				diagnostics: 'warn',
			})
		)
		expect(warned.diagnostics[0]?.severity).toBe('warning')

		const silent = await withDiagnostics(() =>
			checkAssemblyPath({
				moving: { id: 'pin', mesh: pin },
				obstacles: [{ id: 'rib', mesh: rib }],
				path: { kind: 'slide', from: v3(-6, 0, 0), to: v3(6, 0, 0) },
				samples: 8,
				diagnostics: 'silent',
			})
		)
		expect(silent.diagnostics).toEqual([])

		const clear = await withDiagnostics(() =>
			checkAssemblyPath({
				moving: { id: 'pin', mesh: pin },
				obstacles: [{ id: 'wall', mesh: block([1, 1, 1], [20, 0, 0]) }],
				path: { kind: 'slide', from: v3(-6, 0, 0), to: v3(6, 0, 0) },
				samples: 4,
			})
		)
		expect(clear.value.status).toBe('clear')
		expect(clear.diagnostics).toEqual([])

		const intentional = await withDiagnostics(() =>
			checkAssemblyPath({
				moving: { id: 'pin', mesh: block([1, 1, 1]) },
				obstacles: [
					{
						id: 'socket',
						mesh: block([1, 1, 1], [1.5, 0, 0]),
						pressFit: { id: 'press', label: 'press' },
					},
				],
				path: { kind: 'slide', from: v3(0, 0, 0), to: v3(0, 0, 0) },
				samples: 1,
			})
		)
		expect(intentional.value.status).toBe('clear')
		expect(intentional.diagnostics).toEqual([])

		const unresolved = await withDiagnostics(() =>
			checkAssemblyPath({
				moving: { id: 'pin', mesh: block([0.5, 0.5, 0.5]) },
				obstacles: [{ id: 'sliver', mesh: block([0.005, 0.5, 0.5], [-97.5, 0, 0]) }],
				path: { kind: 'slide', from: v3(-100, 0, 0), to: v3(100, 0, 0) },
			})
		)
		expect(unresolved.value.status).toBe('unresolved')
		expect(unresolved.diagnostics).toHaveLength(1)
		expect(unresolved.diagnostics[0]).toMatchObject({
			severity: 'warning',
			code: 'assembly-unresolved',
		})
		expect(unresolved.diagnostics[0]?.message).toContain('unresolved')
		expect(unresolved.diagnostics[0]?.message).toContain('uncertainty')
		const unresolvedDetails = unresolved.diagnostics[0]?.details
		expect(Array.isArray(unresolvedDetails?.unresolvedIntervals)).toBe(true)

		expect(() =>
			checkAssemblyPath({
				moving: { mesh: pin },
				obstacles: [{ mesh: rib }],
				path: { kind: 'slide', from: v3(0, 0, 0), to: v3(1, 0, 0) },
				samples: 0,
			})
		).toThrow()
	})

	it('reports mesh validation invalidity with auto, warn, silent and clean behavior', async () => {
		const invalid = await withDiagnostics(() => analyzeGeometry(openTriangle))
		expect(invalid.diagnostics).toHaveLength(1)
		expect(invalid.diagnostics[0]).toMatchObject({
			severity: 'error',
			code: 'mesh-invalid',
			source: 'mesh-validation',
		})
		expect(invalid.diagnostics[0]?.message).toContain('not watertight')
		expect(invalid.value.boundaryEdges).toBe(3)

		const warned = await withDiagnostics(() =>
			analyzeGeometry(openTriangle, { diagnostics: 'warn' })
		)
		expect(warned.diagnostics[0]?.severity).toBe('warning')

		const silent = await withDiagnostics(() =>
			analyzeGeometry(openTriangle, { diagnostics: 'silent' })
		)
		expect(silent.diagnostics).toEqual([])

		const clean = await withDiagnostics(() => analyzeGeometry(box({ radius: v3(1, 1, 1) })))
		expect(clean.value.printability).toBe('printable')
		expect(clean.diagnostics).toEqual([])

		const internalProbe = await withDiagnostics(() => repairMesh(openTriangle, {}))
		expect(internalProbe.value.repaired).toBeTruthy()
		expect(internalProbe.diagnostics).toEqual([])
	})

	it('reports manufacturing warnings once per report and supports suppression', async () => {
		const mesh = box({ radius: v3(10, 10, 5), center: v3(0, 0, 5) })
		const compensation = {
			xyShrinkage: 0.01,
			slicerDeclared: { xyCompensationMm: 0.1 },
		}
		const freshOutcome = await withDiagnostics(() => {
			const first = applyManufacturingCompensation(mesh, compensation)
			const cached = applyManufacturingCompensation(mesh, compensation)
			const reused = applyManufacturingCompensation(first.mesh, compensation)
			return { first, cached, reused }
		})
		expect(freshOutcome.diagnostics).toHaveLength(1)
		expect(freshOutcome.diagnostics[0]).toMatchObject({
			severity: 'warning',
			code: 'duplicate-slicer-compensation',
			source: 'manufacturing',
		})
		expect(freshOutcome.diagnostics[0]?.message).toContain('remove one')
		expect(freshOutcome.value.reused.report.alreadyApplied).toBe(true)

		// A separate evaluation with the same cached report reports again.
		const secondEvaluation = await withDiagnostics(() =>
			applyManufacturingCompensation(mesh, compensation)
		)
		expect(secondEvaluation.diagnostics).toHaveLength(1)
		expect(secondEvaluation.diagnostics[0]?.code).toBe('duplicate-slicer-compensation')

		const secondMesh = box({ radius: v3(4, 4, 2), center: v3(0, 0, 1) })
		const separate = await withDiagnostics(() =>
			applyManufacturingCompensation(secondMesh, compensation)
		)
		expect(separate.diagnostics).toHaveLength(1)

		const silent = await withDiagnostics(() => {
			const another = box({ radius: v3(5, 5, 2), center: v3(0, 0, 1) })
			return applyManufacturingCompensation(another, compensation, { diagnostics: 'silent' })
		})
		expect(silent.diagnostics).toEqual([])

		const clean = await withDiagnostics(() => {
			const another = box({ radius: v3(6, 6, 2), center: v3(0, 0, 1) })
			return applyManufacturingCompensation(another, { xyShrinkage: 0.01 })
		})
		expect(clean.value.report.warnings).toEqual([])
		expect(clean.diagnostics).toEqual([])
	})

	it('collects nested producer calls without duplicates and stays inert standalone', async () => {
		const system = conflictSystem()
		system.solve()
		system.setConstraintValue('shaft diameter', 14)
		const outcome = await withDiagnostics(async () => {
			const report = await import('./diagnostics')
			system.solve()
			report.assert(false, 'nested failure')
			system.solve()
		})
		expect(outcome.diagnostics.map((entry) => entry.code)).toEqual([
			'constraint-conflict',
			'model-assert',
			'constraint-conflict',
		])

		// Outside a managed evaluation nothing is recorded or thrown.
		const standalone = system.solve()
		expect(standalone.status).toBe('conflict')
		expect(errorDiagnostics(new Error('plain'))).toEqual([])
	})
})
