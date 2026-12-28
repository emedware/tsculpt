import { describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import {
	DelayedIndicator,
	LatestJobQueue,
	PreviewSession,
	type TimerLike,
	configDefaults,
	mergePreviewParameters,
	overridesFromParameters,
	printabilityWarning,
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

interface TestPack {
	id: string
	stats?: TestStats | null
}
interface TestStats {
	for: string
	printability: 'printable' | 'not-watertight'
	issues: string[]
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
