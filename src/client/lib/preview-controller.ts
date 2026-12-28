import { isRawDefault } from '@tsculpt'
import type { GenerationParameters, GeometryStats, ParametersConfig, Printability } from '@tsculpt'
import { type Ref, watch } from 'vue'

function cloneParamValue<T>(value: T): T {
	return Array.isArray(value) ? ([...value] as T) : value
}

function paramEquals(a: unknown, b: unknown): boolean {
	if (Array.isArray(a) && Array.isArray(b)) {
		return a.length === b.length && a.every((value, index) => paramEquals(value, b[index]))
	}
	return Object.is(a, b)
}

// Model values have their own keys while controls share a single form.
export const modelParameterPrefix = 'model:'

/** Defaults declared by an entry config, cloned so callers cannot mutate config arrays. */
export function configDefaults(config: ParametersConfig | null | undefined): GenerationParameters {
	const defaults: GenerationParameters = {} as GenerationParameters
	for (const [name, entry] of Object.entries(config ?? {})) {
		// Unresolved {raw} defaults are skipped: seeding the store with the
		// sentinel would corrupt reconstruction and the control itself.
		if (entry && typeof entry === 'object' && 'default' in entry && !isRawDefault(entry.default)) {
			defaults[name] = cloneParamValue(entry.default)
		}
	}
	return defaults
}

/**
 * Resolve the parameters for dispatch in one step: globals, then entry
 * config defaults, then saved/user overrides. Resolving before dispatch is
 * what allows the viewer to submit once with the complete defaults.
 */
export function mergePreviewParameters(
	globals: GenerationParameters,
	config: ParametersConfig | null | undefined,
	overrides?: Partial<GenerationParameters> | null
): GenerationParameters {
	const merged: GenerationParameters = { ...globals, ...configDefaults(config) }
	for (const [name, value] of Object.entries(overrides ?? {})) {
		if (
			value !== undefined &&
			!isRawDefault(value) &&
			(Object.prototype.hasOwnProperty.call(globals, name) ||
				Object.prototype.hasOwnProperty.call(config ?? {}, name))
		) {
			merged[name] = cloneParamValue(value)
		}
	}
	return merged
}

/** Overrides = values that differ from the resolved defaults for `config`. */
export function overridesFromParameters(
	parameters: GenerationParameters,
	globals: GenerationParameters,
	config: ParametersConfig | null | undefined
): Partial<GenerationParameters> {
	const defaults = mergePreviewParameters(globals, config)
	const overrides: Partial<GenerationParameters> = {}
	for (const [name, value] of Object.entries(parameters)) {
		if (!paramEquals(value, defaults[name])) overrides[name] = cloneParamValue(value)
	}
	return overrides
}

export interface JobMeta<TInput> {
	input: TInput
	revision: number
	generation: number
}

interface Waiter<TResult> {
	resolve: (value: TResult) => void
	reject: (reason: unknown) => void
}

interface Job<TInput, TResult> {
	input: TInput
	revision: number
	generation: number
	waiters: Waiter<TResult>[]
}

export interface LatestJobQueueHandlers<TInput, TResult> {
	onResult?: (result: TResult, meta: JobMeta<TInput>) => void
	onError?: (error: unknown, meta: JobMeta<TInput>) => void
	/** Fires on every busy/idle transition (busy = active or pending). */
	onBusyChange?: (busy: boolean) => void
}

export class SupersededJobError extends Error {
	constructor(message = 'Preview superseded') {
		super(message)
		this.name = 'SupersededJobError'
	}
}

/**
 * One running + one replaceable pending job.
 *
 * - Idle submissions dispatch immediately (no debounce latency).
 * - A submission while busy replaces the pending job; the replaced job's
 *   waiters follow the replacement, so e.g. export awaited on a superseded
 *   revision still settles with the latest result.
 * - A running job that finishes while a newer job is pending has its result
 *   (or error) dropped — never delivered — and the pending job starts.
 * - invalidate() (navigation/teardown) drops the pending job, settles its
 *   waiters with SupersededJobError, and drops the running job's late reply.
 */
export class LatestJobQueue<TInput, TResult> {
	private active: Job<TInput, TResult> | null = null
	private pending: Job<TInput, TResult> | null = null
	private revisionCounter = 0
	private generationCounter = 0
	private isDisposed = false

	constructor(
		private readonly run: (input: TInput) => Promise<TResult>,
		private readonly handlers: LatestJobQueueHandlers<TInput, TResult> = {}
	) {}

	get generation(): number {
		return this.generationCounter
	}
	/**
	 * Busy for the *current* generation only. A stale active job (previous
	 * generation, still running after invalidate()) does not count: navigation
	 * is an idle transition even though the old job physically continues, so
	 * the cog clears and the next job starts a fresh wait.
	 */
	get busy(): boolean {
		const current = (job: Job<TInput, TResult> | null) =>
			job !== null && !this.isDisposed && job.generation === this.generationCounter
		return current(this.active) || current(this.pending)
	}
	/** True while a disposed queue still has a physically running job. */
	get disposed(): boolean {
		return this.isDisposed
	}
	get latestRevision(): number {
		return this.pending?.revision ?? this.active?.revision ?? this.revisionCounter
	}

	submit(input: TInput): Promise<TResult> {
		if (this.isDisposed) return Promise.reject(new SupersededJobError('Preview queue disposed'))
		const job: Job<TInput, TResult> = {
			input,
			revision: ++this.revisionCounter,
			generation: this.generationCounter,
			waiters: [],
		}
		const promise = new Promise<TResult>((resolve, reject) => {
			job.waiters.push({ resolve, reject })
		})
		if (this.active) {
			// Replace pending; its waiters follow the new latest job.
			if (this.pending) job.waiters.push(...this.pending.waiters)
			this.pending = job
			// Re-notify: after invalidate() the current-generation busy state
			// went false while the stale job is still physically running, so
			// this submit is a fresh idle→busy transition for the indicator.
			this.notifyBusy()
		} else {
			this.dispatch(job)
		}
		return promise
	}

	invalidate(message?: string): void {
		this.generationCounter++
		if (this.pending) {
			const waiters = this.pending.waiters
			this.pending = null
			const error = new SupersededJobError(message ? `Preview superseded: ${message}` : undefined)
			for (const waiter of waiters) waiter.reject(error)
		}
		this.notifyBusy()
	}

	dispose(message?: string): void {
		this.isDisposed = true
		this.invalidate(message)
		// The running job (if any) is dropped by the generation check in settle().
		this.notifyBusy()
	}

	private dispatch(job: Job<TInput, TResult>): void {
		this.active = job
		this.notifyBusy()
		let result: Promise<TResult>
		try {
			result = this.run(job.input)
		} catch (error) {
			result = Promise.reject(error)
		}
		result.then(
			(value) => this.settle(job, true, value),
			(error) => this.settle(job, false, error)
		)
	}

	private settle(job: Job<TInput, TResult>, ok: boolean, value: unknown): void {
		if (this.active === job) this.active = null
		const stale = job.generation !== this.generationCounter || this.isDisposed
		const next = this.pending
		this.pending = null
		if (stale) {
			// Navigated away / disposed while running: drop the reply. Waiters
			// only follow a pending job from the same generation; anything
			// else was already settled by invalidate(), so settle defensively.
			if (next && next.generation === job.generation && !this.isDisposed) {
				next.waiters.push(...job.waiters)
			} else {
				for (const waiter of job.waiters) waiter.reject(new SupersededJobError())
			}
		} else if (next) {
			// Superseded while running: never deliver this result/error.
			next.waiters.push(...job.waiters)
		} else if (ok) {
			for (const waiter of job.waiters) waiter.resolve(value as TResult)
			this.handlers.onResult?.(value as TResult, {
				input: job.input,
				revision: job.revision,
				generation: job.generation,
			})
		} else {
			for (const waiter of job.waiters) waiter.reject(value)
			this.handlers.onError?.(value, {
				input: job.input,
				revision: job.revision,
				generation: job.generation,
			})
		}
		if (next) this.dispatch(next)
		else this.notifyBusy()
	}

	private notifyBusy(): void {
		this.handlers.onBusyChange?.(this.busy)
	}
}

const printabilitySummary: Record<Printability, string> = {
	printable: 'This mesh is printable (watertight, manifold, positive volume).',
	'not-watertight':
		'This mesh is NOT watertight — it has holes. The slicer may fail or produce unexpected results.',
	'non-manifold': 'This mesh has non-manifold edges. 3D printing will likely fail.',
	'inconsistent-orientation':
		'This mesh has inconsistently oriented faces (neighbouring faces traverse a shared edge in the same direction). 3D printing will likely fail.',
	degenerate: 'This mesh is degenerate. It cannot be 3D printed.',
}

export function printabilityWarning(stats: GeometryStats): string {
	if (stats.printability === 'printable') return ''
	if (stats.printability === 'degenerate') return stats.issues.join(' ')
	return printabilitySummary[stats.printability]
}

export interface PreviewSessionHandlers<TPack, TStats> {
	onGeometry?: (pack: TPack, meta: JobMeta<unknown>) => void
	onStats?: (stats: TStats, pack: TPack, meta: JobMeta<{ pack: TPack; revision: number }>) => void
	onError?: (error: unknown, meta: JobMeta<unknown>) => void
	onAnalysisError?: (error: unknown, pack: TPack) => void
	onBusyChange?: (busy: boolean) => void
}

interface AnalysisRequest<TPack> {
	pack: TPack
	revision: number
}

/**
 * Framework-agnostic preview session: owns the render + analysis queues and
 * the displayed pack/stats/repaired state so EntryViewer only mirrors refs.
 *
 * - Geometry is delivered (onGeometry) before any analysis; stats are then
 *   scheduled on the analysis queue and delivered (onStats) only when their
 *   revision is still the displayed one — late stats for A after B appeared
 *   stay hidden (session and queue both drop them).
 * - A new submit reverts repair and clears the displayed pack/stats.
 * - resolveExport follows the latest revision, awaits the *matching*
 *   analysis, computes stats on demand when analysis failed, and throws
 *   (never loops) once disposed or when the awaited promise is superseded
 *   by teardown rather than by a newer submit.
 */
export class PreviewSession<
	TInput,
	TPack extends { stats?: TStats | null },
	TStats,
	TRepaired = unknown,
> {
	readonly renderQueue: LatestJobQueue<TInput, TPack>
	readonly analysisQueue: LatestJobQueue<AnalysisRequest<TPack>, TStats>
	displayedPack: TPack | null = null
	displayedStats: TStats | null = null
	displayedRevision = 0
	isDisposed = false
	private repairedValue: TRepaired | null = null
	private latestPackPromise: Promise<TPack> | null = null
	private latestAnalysisPromise: Promise<TStats> | null = null
	private latestAnalysisPack: TPack | null = null

	constructor(
		runRender: (input: TInput) => Promise<TPack>,
		private readonly runAnalysis: (pack: TPack) => Promise<TStats>,
		private readonly handlers: PreviewSessionHandlers<TPack, TStats> = {}
	) {
		this.analysisQueue = new LatestJobQueue<AnalysisRequest<TPack>, TStats>(
			({ pack }) => this.runRequestAnalysis(pack),
			{
				onResult: (stats, meta) => {
					if (meta.input.revision !== this.displayedRevision) return // late stats stay hidden
					this.displayedStats = stats
					meta.input.pack.stats = stats
					this.handlers.onStats?.(stats, meta.input.pack, meta)
				},
				onError: (error, meta) => {
					if (meta.input.revision === this.displayedRevision) {
						this.handlers.onAnalysisError?.(error, meta.input.pack)
					}
				},
			}
		)
		this.renderQueue = new LatestJobQueue<TInput, TPack>(runRender, {
			onBusyChange: (busy) => this.handlers.onBusyChange?.(busy),
			onResult: (pack, meta) => {
				this.displayedRevision = meta.revision
				this.displayedPack = pack
				this.displayedStats = pack.stats ?? null
				this.handlers.onGeometry?.(pack, meta)
				if (!pack.stats) this.scheduleAnalysis(pack, meta.revision)
			},
			onError: (error, meta) => this.handlers.onError?.(error, meta),
		})
	}

	private async runRequestAnalysis(pack: TPack): Promise<TStats> {
		return pack.stats ?? (await this.runAnalysis(pack))
	}

	get repaired(): TRepaired | null {
		return this.repairedValue
	}
	/** What the viewer should show: repaired mesh if present, else the pack. */
	get displayedSource(): TRepaired | TPack | null {
		return this.repairedValue ?? this.displayedPack
	}

	submit(input: TInput): Promise<TPack> {
		this.repairedValue = null
		this.displayedPack = null
		this.displayedStats = null
		this.latestPackPromise = this.renderQueue.submit(input)
		this.latestPackPromise.catch(() => {})
		return this.latestPackPromise
	}

	scheduleAnalysis(pack: TPack, revision: number): Promise<TStats> {
		this.latestAnalysisPack = pack
		this.latestAnalysisPromise = this.analysisQueue.submit({ pack, revision })
		this.latestAnalysisPromise.catch(() => {})
		return this.latestAnalysisPromise
	}

	setRepaired(repaired: TRepaired): void {
		this.repairedValue = repaired
	}

	revertRepair(): void {
		this.repairedValue = null
	}

	invalidate(message?: string): void {
		this.renderQueue.invalidate(message)
		this.analysisQueue.invalidate(message)
		this.displayedStats = null
	}

	dispose(): void {
		this.isDisposed = true
		this.renderQueue.dispose()
		this.analysisQueue.dispose()
	}

	/** Latest pack, following superseded submits; throws after dispose. */
	async latestPack(): Promise<TPack> {
		for (;;) {
			if (this.isDisposed) throw new SupersededJobError('Preview session disposed')
			const promise = this.latestPackPromise
			if (!promise) throw new Error('No preview render in flight')
			try {
				const pack = await promise
				if (this.latestPackPromise !== promise) continue
				if (this.isDisposed) throw new SupersededJobError('Preview session disposed')
				return pack
			} catch (error) {
				// Retry only when a *newer* submit superseded this one; teardown
				// supersedes it with the very same promise — rethrow instead of
				// looping forever on the same rejected promise.
				if (this.latestPackPromise !== promise) continue
				throw error
			}
		}
	}

	/** Repaired mesh if present, otherwise the unpacked latest pack. */
	async latestMesh<TMesh>(unpack: (pack: TPack) => TMesh): Promise<TMesh | TRepaired> {
		if (this.repairedValue) return this.repairedValue
		return unpack(await this.latestPack())
	}

	async resolveExport<TMesh>(
		unpack: (pack: TPack) => TMesh,
		analyzeMesh: (mesh: TMesh) => TStats
	): Promise<{ mesh: TMesh; stats: TStats; pack: TPack }> {
		for (;;) {
			if (this.isDisposed) throw new SupersededJobError('Preview session disposed')
			if (this.repairedValue) {
				const mesh = this.repairedValue as unknown as TMesh
				return { mesh, stats: analyzeMesh(mesh), pack: this.displayedPack as TPack }
			}
			const packPromise = this.latestPackPromise
			if (!packPromise) throw new Error('No preview render in flight')
			let pack: TPack
			try {
				pack = await packPromise
			} catch (error) {
				if (this.latestPackPromise !== packPromise) continue
				throw error
			}
			if (this.isDisposed) throw new SupersededJobError('Preview session disposed')
			if (this.latestPackPromise !== packPromise) continue
			const mesh = unpack(pack)
			let stats: TStats | null =
				pack === this.displayedPack
					? (this.displayedStats ?? pack.stats ?? null)
					: (pack.stats ?? null)
			if (!stats) {
				try {
					stats =
						this.latestAnalysisPack === pack && this.latestAnalysisPromise
							? await this.latestAnalysisPromise
							: await this.scheduleAnalysis(pack, this.displayedRevision)
				} catch {
					stats = null // failed analysis → compute on demand below
				}
				if (this.isDisposed) throw new SupersededJobError('Preview session disposed')
				if (this.latestPackPromise !== packPromise) continue
				stats ??= analyzeMesh(mesh)
			}
			return { mesh, stats, pack }
		}
	}
}

export interface PreviewDispatchWiring {
	parameters: Ref<GenerationParameters>
	globals: GenerationParameters
	/** Current entry config (may change identity on entry/file change). */
	config: () => ParametersConfig
	/** [module, entry, config] watch source for navigation/file changes. */
	entrySource: () => readonly [string, string, ParametersConfig]
	userOverrides: Ref<Partial<GenerationParameters>>
	submit: () => void
	invalidate: () => void
	onEntryChanged?: () => void
}

/**
 * The exact dispatch wiring EntryViewer uses: immediate submit on the
 * (pre-merged) parameters ref, overrides tracked from user edits, and on
 * entry/config change: invalidate, re-merge (new defaults + preserved
 * overrides) — which triggers exactly one further submit via the parameters
 * watch. Extracted so mount/initial-render counts are testable without a DOM.
 */
export function wirePreviewDispatch(wiring: PreviewDispatchWiring): void {
	const overridesByModule = new Map<string, Partial<GenerationParameters>>()
	let snapshot = { module: wiring.entrySource()[0], entry: wiring.entrySource()[1] }
	watch(
		wiring.parameters,
		(value) => {
			const overrides = { ...wiring.userOverrides.value }
			for (const key of [...Object.keys(wiring.globals), ...Object.keys(wiring.config() ?? {})]) {
				delete overrides[key]
			}
			Object.assign(overrides, overridesFromParameters(value, wiring.globals, wiring.config()))
			wiring.userOverrides.value = overrides
			wiring.submit()
		},
		{ immediate: true }
	)
	watch(wiring.entrySource, ([module, entry]) => {
		if (module !== snapshot.module || entry !== snapshot.entry) wiring.onEntryChanged?.()
		if (module !== snapshot.module) {
			overridesByModule.set(snapshot.module, wiring.userOverrides.value)
			wiring.userOverrides.value = overridesByModule.get(module) ?? {}
		}
		snapshot = { module, entry }
		wiring.invalidate()
		wiring.parameters.value = mergePreviewParameters(
			wiring.globals,
			wiring.config(),
			wiring.userOverrides.value
		)
	})
}

export interface TimerLike {
	setTimeout: (fn: () => void, ms: number) => unknown
	clearTimeout: (handle: unknown) => void
}

const realTimers: TimerLike = {
	setTimeout: (fn, ms) => setTimeout(fn, ms),
	clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

/**
 * One 100 ms timer per continuous wait: begin() while a wait is already in
 * progress (or the indicator is showing) does not restart the clock, so
 * replaced jobs keep the original deadline. end() clears on settle.
 */
export class DelayedIndicator {
	visible = false
	private timer: unknown = null
	private waiting = false

	constructor(
		private readonly delayMs = 100,
		private readonly timers: TimerLike = realTimers,
		private readonly onChange?: (visible: boolean) => void
	) {}

	get pending(): boolean {
		return this.waiting
	}

	begin(): void {
		if (this.waiting || this.visible) return
		this.waiting = true
		this.timer = this.timers.setTimeout(() => {
			this.timer = null
			if (!this.waiting) return
			this.visible = true
			this.onChange?.(true)
		}, this.delayMs)
	}

	end(): void {
		if (this.timer !== null) {
			this.timers.clearTimeout(this.timer)
			this.timer = null
		}
		this.waiting = false
		if (this.visible) {
			this.visible = false
			this.onChange?.(false)
		}
	}

	dispose(): void {
		this.end()
	}
}
