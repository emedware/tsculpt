import { globalAddressKey } from '@tsculpt'
import { describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import {
	DelayedIndicator,
	LatestJobQueue,
	PreviewSession,
	type TimerLike,
	configDefaults,
	entryDispatchConfig,
	mergePreviewParameters,
	overridesFromParameters,
	printabilityWarning,
	readsForEntry,
	splitDispatchParameters,
	wirePreviewDispatch,
} from './preview-controller'

function deferred<T>() {
	let resolve!: (v: T) => void
	let reject!: (e: unknown) => void
	const promise = new Promise<T>((res, rej) => {
		resolve = res
		reject = rej
	})
	return { promise, resolve, reject }
}

const tick = () => Promise.resolve()

describe('mergePreviewParameters (single initial render gate)', () => {
	const globals = {
		grain: 0.5,
		maxEdgeLength: 0,
		tolerance: 0,
		angleTolerance: 0,
		minEdgeLength: 0,
	}
	const config = {
		Width: { default: 10, type: 'Decimal', args: [] },
		Tags: { default: ['a'], type: 'Decimal', args: [] },
	}

	it('resolves defaults + entry defaults + saved overrides in one object', () => {
		const merged = mergePreviewParameters(globals, config, { Width: 26 })
		expect(merged).toEqual({
			grain: 0.5,
			maxEdgeLength: 0,
			tolerance: 0,
			angleTolerance: 0,
			minEdgeLength: 0,
			Width: 26,
			Tags: ['a'],
		})
	})

	it('parameterless entry still yields the globals (one render, no waiting on config)', () => {
		expect(mergePreviewParameters(globals, {})).toEqual(globals)
		expect(mergePreviewParameters(globals, undefined)).toEqual(globals)
	})

	it('clones array defaults/overrides so config cannot be mutated through the result', () => {
		const merged = mergePreviewParameters(globals, config, { Tags: ['x'] })
		;(merged.Tags as string[]).push('y')
		expect(config.Tags.default).toEqual(['a'])
		expect(configDefaults(config).Tags).toEqual(['a'])
	})

	it('skips unresolved {raw} defaults and overrides instead of seeding the sentinel', () => {
		const rawConfig = {
			Width: { default: 10, type: 'Decimal', args: [] },
			Center: { default: { raw: 'v3(0, 0, 0)' }, type: 'Decimal', args: [] },
		}
		expect(configDefaults(rawConfig)).toEqual({ Width: 10 })
		const merged = mergePreviewParameters(globals, rawConfig, {
			Center: { raw: 'v3(0, 0, 0)' },
		} as never)
		expect(merged).not.toHaveProperty('Center')
		expect(merged.Width).toBe(10)
	})

	it('overridesFromParameters keeps user values, drops values back at default', () => {
		const params = mergePreviewParameters(globals, config, { Width: 26 })
		expect(overridesFromParameters(params, globals, config)).toEqual({ Width: 26 })
		expect(
			overridesFromParameters(mergePreviewParameters(globals, config), globals, config)
		).toEqual({})
		// Switching entry: preserved override applies where the new entry declares it.
		const other = { Width: { default: 1, type: 'Decimal', args: [] } }
		expect(mergePreviewParameters(globals, other, { Width: 26 }).Width).toBe(26)
	})
})

describe('LatestJobQueue coalescing', () => {
	it('A/B/C: B never runs, C runs next, superseded waiters follow C (export of C)', async () => {
		const runs: string[] = []
		const gates = new Map<string, ReturnType<typeof deferred<string>>>()
		const results: string[] = []
		const queue = new LatestJobQueue<string, string>(
			(input) => {
				runs.push(input)
				const gate = deferred<string>()
				gates.set(input, gate)
				return gate.promise
			},
			{ onResult: (value) => results.push(value) }
		)

		const pA = queue.submit('A')
		const pB = queue.submit('B')
		const pC = queue.submit('C')
		expect(runs).toEqual(['A']) // idle dispatch is immediate; B/C queued

		gates.get('A')!.resolve('a-result')
		await tick()
		await tick()
		expect(runs).toEqual(['A', 'C']) // B never started
		expect(results).toEqual([]) // A's superseded result never delivered

		gates.get('C')!.resolve('c-result')
		await expect(pC).resolves.toBe('c-result')
		await expect(pB).resolves.toBe('c-result') // export following latest revision
		await expect(pA).resolves.toBe('c-result')
		expect(results).toEqual(['c-result'])
		expect(queue.busy).toBe(false)
	})

	it('stale errors are dropped when a newer job is pending; latest error is delivered', async () => {
		const gates = new Map<string, ReturnType<typeof deferred<string>>>()
		const errors: unknown[] = []
		const queue = new LatestJobQueue<string, string>(
			(input) => {
				const gate = deferred<string>()
				gates.set(input, gate)
				return gate.promise
			},
			{ onError: (error) => errors.push(error) }
		)
		const pA = queue.submit('A')
		const pB = queue.submit('B')
		gates.get('A')!.reject(new Error('A failed'))
		await tick()
		await tick()
		expect(errors).toEqual([])
		const boom = new Error('B failed')
		gates.get('B')!.reject(boom)
		await expect(pB).rejects.toBe(boom)
		await expect(pA).rejects.toBe(boom)
		expect(errors).toEqual([boom])
	})

	it('navigation (invalidate) drops pending, settles waiters, ignores the late running reply', async () => {
		const gates = new Map<string, ReturnType<typeof deferred<string>>>()
		const delivered: string[] = []
		const queue = new LatestJobQueue<string, string>(
			(input) => {
				const gate = deferred<string>()
				gates.set(input, gate)
				return gate.promise
			},
			{ onResult: (value) => delivered.push(value) }
		)
		const pA = queue.submit('A')
		const pB = queue.submit('B')
		const bSettled = expect(pB).rejects.toThrowError(/superseded/i)
		queue.invalidate('navigated')
		await bSettled
		// New entry's job queued behind the still-running A.
		const pC = queue.submit('C')
		gates.get('A')!.resolve('a-result')
		await expect(pA).rejects.toThrowError(/superseded/i)
		await tick()
		expect(delivered).toEqual([])
		gates.get('C')!.resolve('c-result')
		await expect(pC).resolves.toBe('c-result')
		expect(delivered).toEqual(['c-result'])
	})

	it('cleanup (dispose) settles pending waiters and ignores late replies', async () => {
		const gate = deferred<string>()
		const queue = new LatestJobQueue<string, string>(() => gate.promise)
		const pA = queue.submit('A')
		const pB = queue.submit('B')
		const aSettled = expect(pA).rejects.toThrowError()
		const bSettled = expect(pB).rejects.toThrowError()
		queue.dispose()
		await bSettled
		gate.resolve('late')
		await aSettled
		await expect(queue.submit('C')).rejects.toThrowError()
	})

	it('busy notifications bracket the whole continuous wait', async () => {
		const busy: boolean[] = []
		const gate = deferred<string>()
		const queue = new LatestJobQueue<string, string>(() => gate.promise, {
			onBusyChange: (value) => busy.push(value),
		})
		const p = queue.submit('A')
		queue.submit('B') // replacement must not flap busy to false
		gate.resolve('x')
		await tick()
		await tick()
		await expect(p).resolves.toBeTypeOf('string')
		// No idle flap between A settling and B dispatching; only the final idle.
		expect(busy.slice(0, -1)).not.toContain(false)
		expect(busy.at(-1)).toBe(false)
	})

	it('stale settle after cancel never preempts a new active job (cancel A, submit B and C, resolve A)', async () => {
		const runs: string[] = []
		const gates = new Map<string, ReturnType<typeof deferred<string>>>()
		const results: string[] = []
		const queue = new LatestJobQueue<string, string>(
			(input) => {
				runs.push(input)
				const gate = deferred<string>()
				gates.set(input, gate)
				return gate.promise
			},
			{ onResult: (value) => results.push(value) }
		)

		const pA = queue.submit('A')
		const aSettled = expect(pA).rejects.toThrowError(/cancelled/i)
		expect(runs).toEqual(['A'])

		queue.cancel('Preview cancelled')
		await aSettled

		const pB = queue.submit('B') // dispatches immediately (idle)
		const pC = queue.submit('C') // pending behind B
		expect(runs).toEqual(['A', 'B'])

		// The stale A job settles now: it must not steal/dispatch C while B
		// is active, nor clobber B's pending waiter followership.
		gates.get('A')!.resolve('a-result')
		await tick()
		await tick()
		await tick()
		expect(runs).toEqual(['A', 'B']) // C still pending, never preempted by B's slot
		expect(results).toEqual([]) // A's stale result never delivered

		gates.get('B')!.resolve('b-result')
		await tick()
		await tick()
		// B superseded by C: result dropped, C dispatched exactly once.
		expect(runs).toEqual(['A', 'B', 'C'])
		expect(results).toEqual([])

		gates.get('C')!.resolve('c-result')
		await expect(pC).resolves.toBe('c-result')
		await expect(pB).resolves.toBe('c-result') // B's waiters follow C
		expect(results).toEqual(['c-result'])
		expect(queue.busy).toBe(false)
	})

	it('stale rejection after cancel does not disturb a new active+pending pair', async () => {
		const runs: string[] = []
		const gates = new Map<string, ReturnType<typeof deferred<string>>>()
		const errors: unknown[] = []
		const queue = new LatestJobQueue<string, string>(
			(input) => {
				runs.push(input)
				const gate = deferred<string>()
				gates.set(input, gate)
				return gate.promise
			},
			{ onError: (error) => errors.push(error) }
		)
		const pA = queue.submit('A')
		const aSettled = pA.catch((e) => e)
		queue.cancel()
		await aSettled

		const pB = queue.submit('B')
		const pC = queue.submit('C')
		gates.get('A')!.reject(new Error('stale worker error'))
		await tick()
		await tick()
		await tick()
		expect(runs).toEqual(['A', 'B']) // C untouched
		expect(errors).toEqual([]) // stale error never delivered

		gates.get('B')!.resolve('b-result')
		await tick()
		await tick()
		expect(runs).toEqual(['A', 'B', 'C'])
		gates.get('C')!.resolve('c-result')
		await expect(pB).resolves.toBe('c-result')
		await expect(pC).resolves.toBe('c-result')
	})
})

describe('DelayedIndicator (100 ms cog)', () => {
	function fakeTimers() {
		let now = 0
		const scheduled = new Map<number, { fn: () => void; at: number }>()
		let nextId = 1
		const timers: TimerLike = {
			setTimeout: (fn, ms) => {
				const id = nextId++
				scheduled.set(id, { fn, at: now + ms })
				return id
			},
			clearTimeout: (handle) => {
				scheduled.delete(handle as number)
			},
		}
		const advance = (ms: number) => {
			now += ms
			for (const [id, entry] of [...scheduled].sort((a, b) => a[1].at - b[1].at)) {
				if (entry.at <= now) {
					scheduled.delete(id)
					entry.fn()
				}
			}
		}
		return { timers, advance }
	}

	it('99 ms: hidden, 100 ms: shown; end() before deadline keeps it hidden (short render)', () => {
		const { timers, advance } = fakeTimers()
		const changes: boolean[] = []
		const indicator = new DelayedIndicator(100, timers, (v) => changes.push(v))
		indicator.begin()
		advance(99)
		expect(indicator.visible).toBe(false)
		advance(1)
		expect(indicator.visible).toBe(true)
		indicator.end()
		expect(indicator.visible).toBe(false)
		expect(changes).toEqual([true, false])

		indicator.begin()
		advance(60) // geometry arrives at 60 ms while stats still pending
		indicator.end()
		advance(200)
		expect(indicator.visible).toBe(false)
	})

	it('replacement does not restart the timer; unmount end() clears it', () => {
		const { timers, advance } = fakeTimers()
		const indicator = new DelayedIndicator(100, timers)
		indicator.begin()
		advance(80)
		indicator.begin() // replaced job: continuous wait, original deadline
		advance(20)
		expect(indicator.visible).toBe(true)
		indicator.end()

		indicator.begin()
		advance(50)
		indicator.dispose() // unmount
		advance(200)
		expect(indicator.visible).toBe(false)
		expect(indicator.pending).toBe(false)
	})

	it('job failure before 100 ms: error settles the queue, cog never appears', async () => {
		const { timers, advance } = fakeTimers()
		const gate = deferred<string>()
		const changes: boolean[] = []
		const errors: unknown[] = []
		const indicator = new DelayedIndicator(100, timers, (v) => changes.push(v))
		const queue = new LatestJobQueue<string, string>(() => gate.promise, {
			onBusyChange: (busy) => (busy ? indicator.begin() : indicator.end()),
			onError: (error) => errors.push(error),
		})
		const pending = queue.submit('A')
		const settled = expect(pending).rejects.toThrowError('render boom')
		expect(queue.busy).toBe(true)
		expect(indicator.pending).toBe(true)

		advance(60) // toward the 100 ms deadline, cog not yet shown
		expect(indicator.visible).toBe(false)

		const boom = new Error('render boom')
		gate.reject(boom)
		await settled
		await tick()

		// settle() error branch: busy goes idle and the indicator is ended.
		expect(errors).toEqual([boom])
		expect(queue.busy).toBe(false)
		expect(indicator.visible).toBe(false)
		expect(indicator.pending).toBe(false)

		advance(200) // past the original deadline: timer was cleared, cog never shows
		expect(indicator.visible).toBe(false)
		expect(changes).toEqual([])
	})

	it('queue busy changes drive the indicator across A/B/C as one continuous wait', async () => {
		const gateA = deferred<string>()
		const gateC = deferred<string>()
		const changes: boolean[] = []
		const indicator = new DelayedIndicator(100, undefined, (v) => changes.push(v))
		vi.useFakeTimers()
		try {
			const queue = new LatestJobQueue<string, string>(
				(input) => (input === 'A' ? gateA.promise : gateC.promise),
				{ onBusyChange: (busy) => (busy ? indicator.begin() : indicator.end()) }
			)
			queue.submit('A')
			vi.advanceTimersByTime(90)
			queue.submit('B')
			queue.submit('C')
			vi.advanceTimersByTime(10) // 100 ms from A, not from C
			expect(indicator.visible).toBe(true)
			gateA.resolve('a')
			await vi.waitFor(() => expect(queue.busy).toBe(true))
			gateC.resolve('c')
			await vi.waitFor(() => expect(queue.busy).toBe(false))
			expect(indicator.visible).toBe(false)
			expect(changes).toEqual([true, false])
		} finally {
			vi.useRealTimers()
		}
	})
})

describe('cog on navigation (invalidate while a render is active)', () => {
	it('clears the cog at navigation and starts a fresh 100 ms wait for the new entry', async () => {
		vi.useFakeTimers()
		try {
			const gates = new Map<string, ReturnType<typeof deferred<string>>>()
			const busyLog: boolean[] = []
			const indicator = new DelayedIndicator(100, undefined, (v) => busyLog.push(v))
			const queue = new LatestJobQueue<string, string>(
				(input) => {
					const gate = deferred<string>()
					gates.set(input, gate)
					return gate.promise
				},
				{ onBusyChange: (busy) => (busy ? indicator.begin() : indicator.end()) }
			)
			const pA = queue.submit('A')
			const aSettled = expect(pA).rejects.toThrowError(/superseded/i)
			vi.advanceTimersByTime(150) // old entry's cog is showing
			expect(indicator.visible).toBe(true)

			queue.invalidate('navigated') // A still physically running
			expect(indicator.visible).toBe(false) // cleared on navigation
			expect(indicator.pending).toBe(false)
			expect(queue.busy).toBe(false) // current-generation busy is idle

			const pC = queue.submit('C') // queued behind stale A, not yet dispatched
			vi.advanceTimersByTime(99)
			expect(indicator.visible).toBe(false) // fresh wait, not the old deadline
			vi.advanceTimersByTime(1)
			expect(indicator.visible).toBe(true)

			gates.get('A')!.resolve('a-result') // stale reply dropped, C dispatched
			await aSettled
			expect(queue.busy).toBe(true)
			gates.get('C')!.resolve('c-result')
			await expect(pC).resolves.toBe('c-result')
			expect(indicator.visible).toBe(false)
			expect(busyLog).toEqual([true, false, true, false])
		} finally {
			vi.useRealTimers()
		}
	})

	it('invalidate with no new job leaves the indicator ended (no late show)', async () => {
		vi.useFakeTimers()
		try {
			const gate = deferred<string>()
			const indicator = new DelayedIndicator(100)
			const queue = new LatestJobQueue<string, string>(() => gate.promise, {
				onBusyChange: (busy) => (busy ? indicator.begin() : indicator.end()),
			})
			const p = queue.submit('A')
			const settled = expect(p).rejects.toThrowError(/superseded/i)
			vi.advanceTimersByTime(50)
			queue.invalidate()
			gate.resolve('late')
			await settled
			vi.advanceTimersByTime(500)
			expect(indicator.visible).toBe(false)
		} finally {
			vi.useRealTimers()
		}
	})
})

describe('DelayedIndicator elapsed progress', () => {
	it('no display before 100 ms, increasing seconds after, clears on end', () => {
		vi.useFakeTimers()
		try {
			const elapsed: number[] = []
			const indicator = new DelayedIndicator(100, undefined, undefined, (s) => elapsed.push(s))
			indicator.begin()
			vi.advanceTimersByTime(99)
			expect(indicator.visible).toBe(false)
			expect(indicator.elapsedSeconds).toBe(0)
			vi.advanceTimersByTime(1)
			expect(indicator.visible).toBe(true)
			expect(indicator.elapsedSeconds).toBe(0)
			vi.advanceTimersByTime(1000)
			expect(indicator.elapsedSeconds).toBeGreaterThanOrEqual(0.9)
			const first = indicator.elapsedSeconds
			vi.advanceTimersByTime(1400)
			expect(indicator.elapsedSeconds).toBeGreaterThan(first)
			expect(Math.max(...elapsed)).toBeGreaterThan(first)
			indicator.end()
			expect(indicator.visible).toBe(false)
			expect(indicator.elapsedSeconds).toBe(0)
		} finally {
			vi.useRealTimers()
		}
	})

	it('fake-timer TimerLike without intervals still ticks elapsed', () => {
		let now = 0
		const scheduled = new Map<number, { fn: () => void; at: number }>()
		let nextId = 1
		const timers: TimerLike = {
			setTimeout: (fn, ms) => {
				const id = nextId++
				scheduled.set(id, { fn, at: now + ms })
				return id
			},
			clearTimeout: (h) => scheduled.delete(h as number),
			now: () => now,
		}
		const advance = (ms: number) => {
			const target = now + ms
			for (;;) {
				const due = [...scheduled.entries()]
					.filter(([, e]) => e.at <= target)
					.sort((a, b) => a[1].at - b[1].at)[0]
				if (!due) break
				now = due[1].at
				scheduled.delete(due[0])
				due[1].fn()
			}
			now = target
		}
		const indicator = new DelayedIndicator(100, timers)
		indicator.begin()
		advance(99)
		expect(indicator.visible).toBe(false)
		expect(indicator.elapsedSeconds).toBe(0)
		advance(1)
		expect(indicator.visible).toBe(true)
		advance(2400)
		expect(indicator.elapsedSeconds).toBeGreaterThan(2)
		indicator.dispose()
		expect(indicator.elapsedSeconds).toBe(0)
		expect(indicator.visible).toBe(false)
		advance(5000)
		expect(indicator.visible).toBe(false)
	})
})

describe('PreviewSession cancel', () => {
	it('cancel supersedes running+pending, keeps previous mesh/stats, next edit renders with own stats', async () => {
		const { session, renderGates, analysisGates, seen, flush } = makeSession()
		const cancelled = 0
		// wire onCancelled via session handlers is fixed in makeSession; use
		// cancelPending restart callback as observable instead.
		const packA: TestPack = { id: 'A' }
		session.submit('A')
		renderGates.get('A')!.resolve(packA)
		await flush()
		analysisGates.get('A')!.resolve({ for: 'A', printability: 'printable', issues: [] })
		await flush()
		expect(session.displayedPack?.id).toBe('A')
		expect(session.displayedStats?.for).toBe('A')

		// B running, C pending, then cancel.
		const pB = session.submit('B')
		const bSettled = expect(pB).rejects.toThrowError(/cancelled/i)
		session.submit('C')
		let restarted = 0
		session.cancelPending(() => restarted++)
		expect(restarted).toBe(1)
		await bSettled
		// Previous mesh/stats restored and kept visible.
		expect(session.displayedPack?.id).toBe('A')
		expect(session.displayedStats?.for).toBe('A')
		expect(seen.geometry).toEqual(['A'])

		// Late B reply is dropped.
		renderGates.get('B')!.resolve({ id: 'B' })
		await flush()
		expect(session.displayedPack?.id).toBe('A')
		expect(seen.geometry).toEqual(['A'])

		// Next edit renders normally with its own stats.
		const pD = session.submit('D')
		renderGates.get('D')!.resolve({ id: 'D' })
		await expect(pD).resolves.toMatchObject({ id: 'D' })
		await flush()
		analysisGates.get('D')!.resolve({
			for: 'D',
			printability: 'not-watertight',
			issues: [],
		})
		await flush()
		expect(session.displayedPack?.id).toBe('D')
		expect(session.displayedStats?.for).toBe('D')
		expect(cancelled).toBe(0)
	})

	it('keeps diagnostics on cancel, ignores stale replies and replaces them on clean reruns', async () => {
		const { session, renderGates, flush } = makeSession()
		const diag = (message: string) => ({
			severity: 'warning' as const,
			code: 'model-warn',
			source: 'warn',
			message,
		})
		const stats = (id: string): TestStats => ({
			for: id,
			printability: 'printable',
			issues: [],
		})
		const packA: TestPack = {
			id: 'A',
			stats: stats('A'),
			diagnostics: [diag('finding A')],
		}
		session.submit('A')
		renderGates.get('A')!.resolve(packA)
		await flush()
		expect(session.displayedPack?.diagnostics?.map((d) => d.message)).toEqual(['finding A'])

		// Cancel while B is running and C is pending restores A's findings.
		const pB = session.submit('B')
		const bSettled = expect(pB).rejects.toThrowError(/cancelled/i)
		session.submit('C')
		session.cancelPending()
		await bSettled
		expect(session.displayedPack?.diagnostics?.map((d) => d.message)).toEqual(['finding A'])
		// A late superseded B reply must not alter the displayed findings.
		renderGates.get('B')!.resolve({
			id: 'B',
			stats: stats('B'),
			diagnostics: [diag('stale B')],
		})
		await flush()
		expect(session.displayedPack?.id).toBe('A')
		expect(session.displayedPack?.diagnostics?.map((d) => d.message)).toEqual(['finding A'])

		// Navigation invalidation keeps the preserved pack until a new render.
		session.invalidate('navigated')
		expect(session.displayedPack?.diagnostics?.map((d) => d.message)).toEqual(['finding A'])

		// Clean rerun replaces the displayed findings with its own (empty) set.
		const pD = session.submit('D')
		renderGates.get('D')!.resolve({ id: 'D', stats: stats('D'), diagnostics: [] })
		await pD
		await flush()
		expect(session.displayedPack?.id).toBe('D')
		expect(session.displayedPack?.diagnostics ?? []).toEqual([])

		// Stale superseded result carries its own findings only for its own id.
		const pE = session.submit('E')
		const pF = session.submit('F')
		renderGates.get('E')!.resolve({
			id: 'E',
			stats: stats('E'),
			diagnostics: [diag('stale E')],
		})
		await flush()
		// The superseded E reply never publishes its findings while F waits.
		expect(session.displayedPack).toBeNull()
		renderGates.get('F')!.resolve({
			id: 'F',
			stats: stats('F'),
			diagnostics: [diag('finding F')],
		})
		await expect(pF).resolves.toMatchObject({ id: 'F' })
		await expect(pE).resolves.toMatchObject({ id: 'F' })
		await flush()
		expect(session.displayedPack?.id).toBe('F')
		expect(session.displayedPack?.diagnostics?.map((d) => d.message)).toEqual(['finding F'])
	})

	it('export/repair after cancel uses the preserved mesh and its stats (regression: latestPackPromise was rejected)', async () => {
		const { session, renderGates, analysisGates, flush } = makeSession()
		const packA: TestPack = { id: 'A' }
		const statsA: TestStats = { for: 'A', printability: 'printable', issues: [] }
		session.submit('A')
		renderGates.get('A')!.resolve(packA)
		await flush()
		analysisGates.get('A')!.resolve(statsA)
		await flush()
		expect(session.displayedPack).toBe(packA)
		expect(session.displayedStats).toBe(statsA)

		// Start a long edit, then cancel it.
		const pB = session.submit('B')
		const bSettled = expect(pB).rejects.toThrowError(/cancelled/i)
		session.cancelPending()
		await bSettled
		expect(session.displayedPack).toBe(packA)

		// Export must resolve with the preserved mesh + stats, not throw the
		// CancelledJobError left in latestPackPromise.
		await expect(session.latestPack()).resolves.toBe(packA)
		const exported = await session.resolveExport(
			(p) => `mesh:${p.id}`,
			() => {
				throw new Error('analyzeMesh must not run: stats already known')
			}
		)
		expect(exported).toEqual({ mesh: 'mesh:A', stats: statsA, pack: packA })

		// Repair path likewise uses the preserved mesh.
		await expect(session.latestMesh((p) => `mesh:${p.id}`)).resolves.toBe('mesh:A')
		session.setRepaired('repairedA' as never)
		expect(session.displayedSource).toBe('repairedA')
		await expect(session.latestMesh((p) => `mesh:${p.id}`)).resolves.toBe('repairedA')
		session.revertRepair()
	})

	it('export after cancel when the preserved pack has no stats awaits matching analysis', async () => {
		const { session, renderGates, analysisGates, flush } = makeSession()
		const packA: TestPack = { id: 'A' }
		session.submit('A')
		renderGates.get('A')!.resolve(packA)
		await flush()
		// Analysis for A still pending when the edit is submitted + cancelled.
		const pB = session.submit('B')
		const bSettled = expect(pB).rejects.toThrowError(/cancelled/i)
		session.cancelPending()
		await bSettled
		expect(session.displayedPack).toBe(packA)
		expect(session.displayedStats).toBeNull()

		// Export re-schedules analysis for the preserved pack (the cancelled
		// analysis promise is dropped); resolving it completes the export.
		const statsA: TestStats = { for: 'A', printability: 'printable', issues: [] }
		const exported = session.resolveExport(
			(p) => `mesh:${p.id}`,
			() => {
				throw new Error('on-demand analyze must not run while analysis is pending')
			}
		)
		await flush()
		analysisGates.get('A')!.resolve(statsA)
		await expect(exported).resolves.toEqual({ mesh: 'mesh:A', stats: statsA, pack: packA })
	})

	it('analysis-only stall is busy: elapsed/cancel reachable and cancel clears it', async () => {
		const busyLog: boolean[] = []
		const renderGates = new Map<string, ReturnType<typeof deferred<TestPack>>>()
		const analysisGates = new Map<string, ReturnType<typeof deferred<TestStats>>>()
		const session = new PreviewSession<string, TestPack, TestStats, string>(
			(input) => {
				const gate = deferred<TestPack>()
				renderGates.set(input, gate)
				return gate.promise
			},
			(pack) => {
				const gate = deferred<TestStats>()
				analysisGates.set(pack.id, gate)
				return gate.promise
			},
			{ onBusyChange: (busy) => busyLog.push(busy) }
		)
		const flush = async () => {
			await tick()
			await tick()
			await tick()
		}

		session.submit('A')
		expect(session.busy).toBe(true)
		renderGates.get('A')!.resolve({ id: 'A' })
		await flush()
		// Geometry settled but analysis is still pending: busy must remain
		// true so the viewer keeps elapsed/Cancel reachable for the stall.
		expect(session.renderQueue.busy).toBe(false)
		expect(session.analysisQueue.busy).toBe(true)
		expect(session.busy).toBe(true)
		expect(busyLog.at(-1)).toBe(true)

		// Cancel during an analysis-only stall clears busy and keeps the mesh.
		session.cancelPending()
		expect(session.busy).toBe(false)
		expect(session.displayedPack?.id).toBe('A')
		await flush()
		expect(busyLog.at(-1)).toBe(false)

		// A later edit still renders and analyses normally.
		session.submit('B')
		renderGates.get('B')!.resolve({ id: 'B' })
		await flush()
		analysisGates.get('B')!.resolve({ for: 'B', printability: 'printable', issues: [] })
		await flush()
		expect(session.displayedStats?.for).toBe('B')
		expect(session.busy).toBe(false)
	})

	it('timeout/worker error leaves busy idle with error handler; next edit renders', async () => {
		const gates = new Map<string, ReturnType<typeof deferred<TestPack>>>()
		const errors: unknown[] = []
		const session = new PreviewSession<string, TestPack, TestStats, string>(
			(input) => {
				const gate = deferred<TestPack>()
				gates.set(input, gate)
				return gate.promise
			},
			async (pack) => ({ for: pack.id, printability: 'printable' as const, issues: [] }),
			{ onError: (e) => errors.push(e) }
		)
		const pA = session.submit('A')
		const aSettled = pA.catch((e) => e)
		const boom = new Error('Worker request render timed out after 120000ms')
		gates.get('A')!.reject(boom)
		await aSettled
		expect(errors).toEqual([boom])
		expect(session.renderQueue.busy).toBe(false)

		const packB: TestPack = { id: 'B' }
		const pB = session.submit('B')
		gates.get('B')!.resolve(packB)
		await expect(pB).resolves.toBe(packB)
		expect(session.displayedPack).toBe(packB)
	})
})

interface TestPack {
	id: string
	stats?: TestStats | null
	diagnostics?: Array<{
		severity: 'error' | 'warning' | 'info'
		code: string
		source: string
		message: string
	}>
}
interface TestStats {
	for: string
	printability: 'printable' | 'not-watertight'
	issues: string[]
	hostDiagnostics?: TestPack['diagnostics']
}

function makeSession() {
	const renderGates = new Map<string, ReturnType<typeof deferred<TestPack>>>()
	const analysisGates = new Map<string, ReturnType<typeof deferred<TestStats>>>()
	const seen: {
		geometry: string[]
		stats: TestStats[]
		warnings: string[]
		analysisErrors: string[]
	} = {
		geometry: [],
		stats: [],
		warnings: [],
		analysisErrors: [],
	}
	const session = new PreviewSession<string, TestPack, TestStats, string>(
		(input) => {
			const gate = deferred<TestPack>()
			renderGates.set(input, gate)
			return gate.promise
		},
		(pack) => {
			const gate = deferred<TestStats>()
			analysisGates.set(pack.id, gate)
			return gate.promise
		},
		{
			onGeometry: (pack) => seen.geometry.push(pack.id),
			onStats: (stats) => {
				seen.stats.push(stats)
				// Mirrors EntryViewer's open-dialog refresh from matching stats.
				seen.warnings.push(
					printabilityWarning(stats as never) ||
						(stats.printability === 'printable' ? '' : `warn:${stats.for}`)
				)
			},
			onAnalysisError: (error, pack) => seen.analysisErrors.push(`${pack.id}:${String(error)}`),
			onError: () => {},
		}
	)
	const flush = async () => {
		await tick()
		await tick()
		await tick()
	}
	return { session, renderGates, analysisGates, seen, flush }
}

describe('PreviewSession deferred statistics / export / repair', () => {
	it('attaches deferred host diagnostics only to the matching displayed render', async () => {
		const { session, renderGates, analysisGates, flush } = makeSession()
		const packA: TestPack = { id: 'A', diagnostics: [] }
		const packB: TestPack = { id: 'B', diagnostics: [] }
		session.submit('A')
		renderGates.get('A')!.resolve(packA)
		await flush()
		session.submit('B')
		renderGates.get('B')!.resolve(packB)
		await flush()
		analysisGates.get('A')!.resolve({
			for: 'A',
			printability: 'printable',
			issues: [],
			hostDiagnostics: [
				{ severity: 'info', code: 'print-feature-report', source: 'host', message: 'A' },
			],
		})
		await flush()
		expect(packA.diagnostics).toEqual([])
		analysisGates.get('B')!.resolve({
			for: 'B',
			printability: 'printable',
			issues: [],
			hostDiagnostics: [
				{ severity: 'info', code: 'print-feature-report', source: 'host', message: 'B' },
			],
		})
		await flush()
		expect(packB.diagnostics?.map((entry) => entry.message)).toEqual(['B'])
	})

	it('analysis of A finishing after B appeared stays hidden; B gets its own stats + dialog warning', async () => {
		const { session, renderGates, analysisGates, seen, flush } = makeSession()
		const packA: TestPack = { id: 'A' }
		const packB: TestPack = { id: 'B' }
		session.submit('A')
		renderGates.get('A')!.resolve(packA)
		await flush()
		expect(seen.geometry).toEqual(['A']) // geometry displayed before analysis
		expect(session.displayedStats).toBeNull()

		session.submit('B')
		renderGates.get('B')!.resolve(packB)
		await flush()
		expect(seen.geometry).toEqual(['A', 'B'])

		// A's analysis was still running when B appeared: resolving it must not
		// publish A's stats/warning; B's analysis then runs and wins.
		analysisGates.get('A')!.resolve({ for: 'A', printability: 'printable', issues: [] })
		await flush()
		expect(seen.stats).toEqual([])
		expect(session.displayedStats).toBeNull()

		analysisGates.get('B')!.resolve({ for: 'B', printability: 'not-watertight', issues: [] })
		await flush()
		expect(seen.stats.map((s) => s.for)).toEqual(['B'])
		expect(session.displayedStats?.for).toBe('B')
		expect(packB.stats?.for).toBe('B')
		expect(seen.warnings).toHaveLength(1)
		expect(seen.warnings[0]).toContain('NOT watertight')
	})

	it('failed analysis: stats omitted (error surfaced), export falls back to on-demand analyze', async () => {
		const { session, renderGates, analysisGates, seen, flush } = makeSession()
		const pack: TestPack = { id: 'A' }
		session.submit('A')
		renderGates.get('A')!.resolve(pack)
		await flush()
		analysisGates.get('A')!.reject(new Error('analysis boom'))
		await flush()
		expect(seen.analysisErrors).toEqual(['A:Error: analysis boom'])
		expect(session.displayedStats).toBeNull()
		expect(pack.stats).toBeUndefined()

		const fallback: TestStats = { for: 'fallback', printability: 'printable', issues: [] }
		const result = await session.resolveExport(
			(p) => `mesh:${p.id}`,
			() => fallback
		)
		expect(result).toEqual({ mesh: 'mesh:A', stats: fallback, pack })
	})

	it('export + dispose: rejects instead of looping on the superseded promise', async () => {
		const { session, renderGates, flush } = makeSession()
		session.submit('A')
		const exported = session.resolveExport(
			(p) => `mesh:${p.id}`,
			() => ({ for: 'x', printability: 'printable' as const, issues: [] })
		)
		const assertion = expect(exported).rejects.toThrowError(/superseded|disposed/i)
		session.dispose()
		renderGates.get('A')!.resolve({ id: 'A' })
		await flush()
		await assertion
		await expect(session.latestPack()).rejects.toThrowError(/disposed/i)
	})

	it('export awaiting analysis + dispose: rejects, no on-demand fallback after teardown', async () => {
		const { session, renderGates, analysisGates, flush } = makeSession()
		session.submit('A')
		renderGates.get('A')!.resolve({ id: 'A' })
		await flush()
		const exported = session.resolveExport(
			(p) => `mesh:${p.id}`,
			() => {
				throw new Error('analyze must not run after dispose')
			}
		)
		const assertion = expect(exported).rejects.toThrowError(/disposed/i)
		session.dispose()
		analysisGates.get('A')!.resolve({ for: 'A', printability: 'printable', issues: [] })
		await flush()
		await assertion
	})

	it('repair: setRepaired displays the repaired source, revert restores the pack, new submit reverts', async () => {
		const { session, renderGates, flush } = makeSession()
		const packA: TestPack = { id: 'A' }
		session.submit('A')
		renderGates.get('A')!.resolve(packA)
		await flush()
		expect(session.displayedSource).toBe(packA)

		session.setRepaired('repairedA')
		expect(session.displayedSource).toBe('repairedA')
		await expect(session.latestMesh((p) => `mesh:${p.id}`)).resolves.toBe('repairedA')

		session.revertRepair()
		expect(session.displayedSource).toBe(packA)

		session.setRepaired('repairedA')
		session.submit('B') // a new edit reverts repair
		expect(session.repaired).toBeNull()
		expect(session.displayedSource).toBeNull()
		const packB: TestPack = { id: 'B' }
		renderGates.get('B')!.resolve(packB)
		await flush()
		expect(session.displayedSource).toBe(packB)
	})
})

describe('wirePreviewDispatch (mount/initial-render counts)', () => {
	const globals = {
		grain: 0.5,
		maxEdgeLength: 0,
		tolerance: 0,
		angleTolerance: 0,
		minEdgeLength: 0,
	}
	const configWith = (widthDefault: number, extra: Record<string, unknown> = {}) => ({
		Width: { default: widthDefault, type: 'Decimal', args: [] },
		...extra,
	})

	it('parameterized entry: exactly one initial submit with resolved defaults', async () => {
		const parameters = ref(mergePreviewParameters(globals, configWith(10)))
		const submissions: unknown[] = []
		const invalidations = { count: 0 }
		wirePreviewDispatch({
			parameters,
			globals,
			config: () => configWith(10),
			entrySource: () => ['mod', 'entry', configWith(10)] as const,
			userOverrides: ref({}),
			submit: () => submissions.push(JSON.parse(JSON.stringify(parameters.value))),
			invalidate: () => invalidations.count++,
		})
		await nextTick()
		// Parameters.vue's ensureDefaults is a no-op here (all defaults present),
		// so still exactly one submission after mount settling.
		expect(submissions).toEqual([
			{
				grain: 0.5,
				maxEdgeLength: 0,
				tolerance: 0,
				angleTolerance: 0,
				minEdgeLength: 0,
				Width: 10,
			},
		])
		expect(invalidations.count).toBe(0)
	})

	it('parameterless entry: exactly one initial submit with globals only', async () => {
		const parameters = ref(mergePreviewParameters(globals, {}))
		const submissions: unknown[] = []
		wirePreviewDispatch({
			parameters,
			globals,
			config: () => ({}),
			entrySource: () => ['mod', 'entry', {}] as const,
			userOverrides: ref({}),
			submit: () => submissions.push(JSON.parse(JSON.stringify(parameters.value))),
			invalidate: () => {},
		})
		await nextTick()
		expect(submissions).toEqual([
			{ grain: 0.5, maxEdgeLength: 0, tolerance: 0, angleTolerance: 0, minEdgeLength: 0 },
		])
	})

	it('entry switch preserves overrides over the new entry defaults, submitting once', async () => {
		const entry = ref('first')
		const cfg = ref(configWith(10))
		const parameters = ref(mergePreviewParameters(globals, cfg.value))
		const submissions: Array<Record<string, unknown>> = []
		let invalidations = 0
		let resets = 0
		wirePreviewDispatch({
			parameters,
			globals,
			config: () => cfg.value,
			entrySource: () => ['mod', entry.value, cfg.value] as const,
			userOverrides: ref({}),
			submit: () =>
				submissions.push(JSON.parse(JSON.stringify(parameters.value)) as Record<string, unknown>),
			invalidate: () => invalidations++,
			onEntryChanged: () => resets++,
		})
		await nextTick()
		expect(submissions).toHaveLength(1)

		// User edit (Width 10 -> 26) submits the override.
		parameters.value = { ...parameters.value, Width: 26 }
		await nextTick()
		expect(submissions).toHaveLength(2)
		expect(submissions[1].Width).toBe(26)

		// Switch entry: new defaults (Width 1, Height 5) + preserved Width override.
		entry.value = 'second'
		cfg.value = configWith(1, { Height: { default: 5, type: 'Decimal', args: [] } })
		await nextTick()
		await nextTick()
		expect(invalidations).toBe(1)
		expect(resets).toBe(1)
		expect(submissions).toHaveLength(3)
		expect(submissions[2]).toEqual({
			grain: 0.5,
			maxEdgeLength: 0,
			tolerance: 0,
			angleTolerance: 0,
			minEdgeLength: 0,
			Width: 26,
			Height: 5,
		})
	})
})

describe('entry render read keys', () => {
	it('reads apply only to the exact (module, entry) that produced them and clear on change', () => {
		const state = { module: 'mod', entry: 'block', reads: ['grain'] }
		expect(readsForEntry(state, 'mod', 'block')).toEqual(['grain'])
		// Switching entry or module never exposes the previous entry's reads.
		expect(readsForEntry(state, 'mod', 'withCurve')).toEqual([])
		expect(readsForEntry(state, 'other-mod', 'block')).toEqual([])
		// submitPreview/entry-change clear the stored reads.
		expect(readsForEntry(null, 'mod', 'block')).toEqual([])
	})
})

describe('entryDispatchConfig (merged library config)', () => {
	const globals = {
		grain: 0.5,
		maxEdgeLength: 0,
		tolerance: 0,
		angleTolerance: 0,
		minEdgeLength: 0,
	}
	it('keeps structured global address keys merged into parametersConfig', () => {
		const teethKey = globalAddressKey({ module: 'gear-lib', path: ['teeth'] })
		const parametersConfig = {
			Width: { default: 10, type: 'Decimal' as const, args: [] },
			[teethKey]: { default: 12, type: 'Decimal' as const, args: [] },
		}
		const dispatch = entryDispatchConfig(parametersConfig)
		expect(dispatch).toHaveProperty('model:Width')
		expect(dispatch).toHaveProperty(teethKey)
		expect(dispatch).not.toHaveProperty('Width')
		const merged = mergePreviewParameters(globals, dispatch)
		expect(merged['model:Width']).toBe(10)
		expect(merged[teethKey]).toBe(12)
	})

	it('accepts structured globals from the union config and prefers separate globalConfig values', () => {
		const teethKey = globalAddressKey({ module: 'gear-lib', path: ['teeth'] })
		const gapKey = globalAddressKey({ module: 'other', path: ['gap'] })
		const parametersConfig = {
			Width: { default: 10, type: 'Decimal' as const, args: [] },
			[teethKey]: { default: 12, type: 'Decimal' as const, args: [] },
		}
		const allParametersConfig = {
			Height: { default: 5, type: 'Decimal' as const, args: [] },
			[teethKey]: { default: 14, type: 'Decimal' as const, args: [] },
		}
		const globalConfig = {
			[teethKey]: { default: 16, type: 'Decimal' as const, args: [] },
			[gapKey]: { default: 2, type: 'Decimal' as const, args: [] },
		}
		const dispatch = entryDispatchConfig(parametersConfig, allParametersConfig, globalConfig)
		expect(dispatch['model:Width']?.default).toBe(10)
		expect(dispatch['model:Height']?.default).toBe(5)
		expect(dispatch[teethKey]?.default).toBe(16)
		expect(dispatch[gapKey]?.default).toBe(2)
		const merged = mergePreviewParameters(globals, dispatch)
		expect(merged['model:Height']).toBe(5)
		expect(merged[teethKey]).toBe(16)
		expect(merged[gapKey]).toBe(2)
	})
})

describe('splitDispatchParameters (globals + quality wiring)', () => {
	it('strips model: keys, builds structured globals, and applies the requested profile', () => {
		const teethKey = globalAddressKey({ module: 'gear-lib', path: ['teeth'] })
		const { globals, model } = splitDispatchParameters(
			{
				grain: 0.5,
				'model:Width': 10,
				[teethKey]: 24,
			} as never,
			{ preview: { grain: 0.25 }, final: { grain: 0.05 } }
		)
		expect(globals).toEqual({
			'tsculpt/generation': { grain: 0.25 },
			'gear-lib': { teeth: 24 },
		})
		expect(model).toEqual({ Width: 10 })
		const final = splitDispatchParameters(
			{ grain: 0.5, 'model:Width': 10 } as never,
			{ preview: { grain: 0.25 }, final: { grain: 0.05 } },
			'final'
		)
		expect(final.globals['tsculpt/generation']).toEqual({ grain: 0.05 })
	})
})
