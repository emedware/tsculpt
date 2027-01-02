import {
	type ModuleGlobalValues,
	globalAddressKey,
	isRawDefault,
	parseGlobalAddressKey,
	resolveQualityParameters,
	setModelPathValue,
} from '@tsculpt'
import type {
	GeometryStats,
	ParametersConfig,
	Printability,
	QualityKind,
	QualityProfiles,
} from '@tsculpt'
import { type Ref, watch } from 'vue'

/** Viewer parameter store: flat `model:` keys plus structured global address keys. */
export type ParameterStore = Record<string, unknown>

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

/** Render read set keyed by the (module, entry) that produced it. */
export interface EntryRenderReads {
	module: string
	entry: string
	reads: readonly string[]
}

/**
 * Per-evaluation render reads apply only while the exact (module, entry) that
 * produced them is still selected. A stale set from a previous entry must
 * never widen or activate controls in the new entry.
 */
export function readsForEntry(
	state: EntryRenderReads | null | undefined,
	module: string,
	entry: string
): string[] {
	if (!state || state.module !== module || state.entry !== entry) return []
	return [...state.reads]
}

/** Stable store key for a structured global field address (canonical address key). */
export const globalParameterKey = (module: string, path: readonly string[]): string =>
	globalAddressKey({ module, path })

/** True when a store key is a structured module-global field address. */
export const isGlobalParameterKey = (key: string): boolean =>
	parseGlobalAddressKey(key) !== undefined

/**
 * Split the shared parameter store for worker dispatch: `model:` keys are
 * stripped into the model map, structured global address keys become module
 * buckets keyed by module identity, and any remaining flat generation keys
 * are placed in the built-in generation module with the requested quality
 * profile applied (`preview` for interactive previews, `final` for
 * final/export renders).
 */
export function splitDispatchParameters(
	parameters: Record<string, unknown>,
	profiles?: QualityProfiles,
	kind: QualityKind = 'preview'
): { globals: ModuleGlobalValues; model: Record<string, unknown> } {
	const globals: ModuleGlobalValues = {}
	const model: Record<string, unknown> = {}
	const legacyGeneration: Record<string, unknown> = {}
	for (const [key, value] of Object.entries(parameters)) {
		if (key.startsWith(modelParameterPrefix)) {
			setModelPathValue(model, [...key.slice(modelParameterPrefix.length).split('.')], value)
			continue
		}
		const address = parseGlobalAddressKey(key)
		if (address) {
			const bucket = globals[address.module] ?? {}
			setModelPathValue(bucket, address.path, value)
			globals[address.module] = bucket
			continue
		}
		legacyGeneration[key] = value
	}
	const generationBucket = globals['tsculpt/generation'] ?? {}
	const merged = { ...(generationBucket as Record<string, unknown>), ...legacyGeneration }
	const resolved = profiles
		? resolveQualityParameters(
				merged as ParametersConfig[string]['default'] as never,
				profiles,
				kind
			)
		: merged
	if (Object.keys(resolved).length) globals['tsculpt/generation'] = resolved
	return { globals, model }
}

/**
 * Build the viewer's dispatch/default config from the entry config, the union
 * config across exports and optional module-global configs. Model keys are
 * prefixed for the shared parameter store; structured global address keys
 * pass through unchanged.
 */
export function entryDispatchConfig(
	parametersConfig: ParametersConfig | false | null | undefined,
	allParametersConfig?: ParametersConfig,
	globalConfig?: ParametersConfig
): ParametersConfig {
	const all = allParametersConfig
	const base: ParametersConfig =
		all && Object.keys(all).length > 0
			? { ...(parametersConfig || {}), ...all }
			: parametersConfig || {}
	const out: ParametersConfig = {}
	for (const [label, config] of Object.entries(base)) {
		if (parseGlobalAddressKey(label)) out[label] = config
		else out[label.startsWith(modelParameterPrefix) ? label : modelParameterPrefix + label] = config
	}
	for (const [key, config] of Object.entries(globalConfig ?? {})) out[key] = config
	return out
}

/**
 * Convert workspace module-global field configs (`module -> fields` including
 * nested groups) into canonical structured-address-keyed viewer config
 * entries. Each entry records its source and namespace module.
 */
export function globalConfigEntries(
	globals: Record<string, ParametersConfig> | undefined
): ParametersConfig {
	const out: ParametersConfig = {}
	const visit = (moduleId: string, fields: Record<string, unknown>, prefix: string[]): void => {
		for (const [key, value] of Object.entries(fields)) {
			if (
				value &&
				typeof value === 'object' &&
				typeof (value as { type?: unknown }).type === 'string'
			) {
				const path = [...prefix, key]
				const addressKey = globalAddressKey({ module: moduleId, path })
				out[addressKey] = {
					...(value as ParametersConfig[string]),
					source: 'global',
					namespace: moduleId,
				}
			} else if (value && typeof value === 'object') {
				visit(moduleId, value as Record<string, unknown>, [...prefix, key])
			}
		}
	}
	for (const [moduleId, fields] of Object.entries(globals ?? {}))
		visit(moduleId, fields as Record<string, unknown>, [])
	return out
}

/** Defaults declared by an entry config, cloned so callers cannot mutate config arrays. */
export function configDefaults(config: ParametersConfig | null | undefined): ParameterStore {
	const defaults: ParameterStore = {} as ParameterStore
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
	globals: ParameterStore,
	config: ParametersConfig | null | undefined,
	overrides?: Partial<ParameterStore> | null
): ParameterStore {
	const merged: ParameterStore = { ...globals, ...configDefaults(config) }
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
	parameters: ParameterStore,
	globals: ParameterStore,
	config: ParametersConfig | null | undefined
): Partial<ParameterStore> {
	const defaults = mergePreviewParameters(globals, config)
	const overrides: Partial<ParameterStore> = {}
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

export class CancelledJobError extends SupersededJobError {
	constructor(message = 'Preview cancelled') {
		super(message)
		this.name = 'CancelledJobError'
	}
}

export function isCancelledPreviewError(error: unknown): boolean {
	return (
		error instanceof CancelledJobError ||
		(error instanceof Error &&
			(error.name === 'CancelledJobError' || error.name === 'WorkerCancelledError'))
	)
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

	/**
	 * Cancel the current generation: drop the pending job (waiters settle
	 * with CancelledJobError), bump generation so a late running reply is
	 * dropped by settle(), and clear busy. A running job's physical work is
	 * discarded by the caller restarting its worker; its late/restart
	 * rejection settles through the stale branch.
	 */
	cancel(message?: string): void {
		this.generationCounter++
		if (this.pending) {
			const waiters = this.pending.waiters
			this.pending = null
			const error = new CancelledJobError(message)
			for (const waiter of waiters) waiter.reject(error)
		}
		// If physically active, settle its waiters now so callers don't hang
		// waiting for a terminated worker's promise chain.
		if (this.active) {
			const job = this.active
			this.active = null
			const error = new CancelledJobError(message)
			for (const waiter of job.waiters) waiter.reject(error)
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
		const wasActive = this.active === job
		if (wasActive) this.active = null
		if (!wasActive) {
			// This job was already detached (cancel() cleared `active` and
			// settled its waiters), while a *different* job may now be active
			// with a pending successor. Settling the stale job must not steal
			// the pending job or dispatch it concurrently with the current
			// active job: reject only its own (already-settled) waiters.
			for (const waiter of job.waiters) waiter.reject(new SupersededJobError())
			return
		}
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
	/** Fired when the user cancels pending work; previous mesh/stats are kept. */
	onCancelled?: () => void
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
	private lastCompletedPack: TPack | null = null
	private lastCompletedStats: TStats | null = null
	private lastCompletedRevision = 0
	private lastNotifiedBusy = false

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
					const hostDiagnostics = (
						stats as TStats & {
							hostDiagnostics?: {
								severity: string
								code: string
								source: string
								message: string
							}[]
						}
					).hostDiagnostics
					if (hostDiagnostics?.length) {
						const pack = meta.input.pack as TPack & {
							diagnostics?: { severity: string; code: string; source: string; message: string }[]
						}
						pack.diagnostics = [...(pack.diagnostics ?? []), ...hostDiagnostics]
					}
					this.displayedStats = stats
					if (this.lastCompletedPack === meta.input.pack) this.lastCompletedStats = stats
					meta.input.pack.stats = stats
					this.handlers.onStats?.(stats, meta.input.pack, meta)
				},
				onError: (error, meta) => {
					if (meta.input.revision === this.displayedRevision) {
						this.handlers.onAnalysisError?.(error, meta.input.pack)
					}
				},
				onBusyChange: () => this.notifyBusy(),
			}
		)
		this.renderQueue = new LatestJobQueue<TInput, TPack>(runRender, {
			onBusyChange: () => this.notifyBusy(),
			onResult: (pack, meta) => {
				this.displayedRevision = meta.revision
				this.displayedPack = pack
				this.displayedStats = pack.stats ?? null
				this.lastCompletedPack = pack
				this.lastCompletedStats = pack.stats ?? null
				this.lastCompletedRevision = meta.revision
				this.handlers.onGeometry?.(pack, meta)
				if (!pack.stats) this.scheduleAnalysis(pack, meta.revision)
			},
			onError: (error, meta) => {
				// A worker-restart cancellation surfaces through the render
				// promise; the queue generation already moved on via cancel(),
				// so this is normally suppressed as stale. Guard defensively:
				// cancelled rejections must not become error UI.
				if (!isCancelledPreviewError(error)) this.handlers.onError?.(error, meta)
			},
		})
	}

	private async runRequestAnalysis(pack: TPack): Promise<TStats> {
		return pack.stats ?? (await this.runAnalysis(pack))
	}

	/** Unified busy: render OR analysis pending for the current generation. */
	get busy(): boolean {
		return this.renderQueue.busy || this.analysisQueue.busy
	}

	private notifyBusy(): void {
		const busy = this.busy
		// During construction the queues are only half-built; the initial
		// false state must not be reported, and repeated same-value
		// notifications are suppressed (DelayedIndicator.begin() would be a
		// no-op anyway, but suppressing keeps the handler trace clean).
		if (busy === this.lastNotifiedBusy) return
		this.lastNotifiedBusy = busy
		this.handlers.onBusyChange?.(busy)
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

	/**
	 * Cancel pending preview work. Keeps the previous displayed pack/stats
	 * (they are restored by the caller/viewer mirror if needed — here we
	 * preserve the session fields before submit cleared them, see cancelPending).
	 * The optional `restart` callback (wired to the worker manager) discards
	 * in-flight worker work.
	 */
	cancel(onRestart?: () => void): void {
		this.renderQueue.cancel('Preview cancelled')
		this.analysisQueue.cancel('Preview cancelled')
		try {
			onRestart?.()
		} catch {
			// Restart is best-effort; queue state is already settled.
		}
		this.notifyBusy()
		this.handlers.onCancelled?.()
	}

	/** Cancel keeping previous displayed pack/stats intact. */
	cancelPending(onRestart?: () => void): void {
		this.cancel(onRestart)
		if (this.lastCompletedPack) {
			this.displayedPack = this.lastCompletedPack
			this.displayedStats = this.lastCompletedStats
			this.displayedRevision = this.lastCompletedRevision
		}
		// Restore session accessors: the cancelled submit's
		// latestPackPromise was rejected with CancelledJobError, so without
		// this, export/repair would throw instead of using the preserved mesh.
		this.latestPackPromise = this.lastCompletedPack ? Promise.resolve(this.lastCompletedPack) : null
		if (this.lastCompletedPack) {
			// The cancelled analysis promise is rejected; drop it so export
			// computes stats on demand instead of awaiting a dead promise.
			this.latestAnalysisPromise =
				this.lastCompletedStats != null ? Promise.resolve(this.lastCompletedStats) : null
			this.latestAnalysisPack = this.lastCompletedPack
		} else {
			this.latestAnalysisPromise = null
			this.latestAnalysisPack = null
		}
		this.notifyBusy()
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
		this.notifyBusy()
	}

	dispose(): void {
		this.isDisposed = true
		this.renderQueue.dispose()
		this.analysisQueue.dispose()
		this.notifyBusy()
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
	parameters: Ref<ParameterStore>
	globals: ParameterStore
	/** Current entry config (may change identity on entry/file change). */
	config: () => ParametersConfig
	/** [module, entry, config] watch source for navigation/file changes. */
	entrySource: () => readonly [string, string, ParametersConfig]
	userOverrides: Ref<Partial<ParameterStore>>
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
	const overridesByModule = new Map<string, Partial<ParameterStore>>()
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
	setInterval?: (fn: () => void, ms: number) => unknown
	clearInterval?: (handle: unknown) => void
	now?: () => number
}

const realTimers: TimerLike = {
	setTimeout: (fn, ms) => setTimeout(fn, ms),
	clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
	setInterval: (fn, ms) => setInterval(fn, ms),
	clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
	now: () => Date.now(),
}

/**
 * One 100 ms timer per continuous wait: begin() while a wait is already in
 * progress (or the indicator is showing) does not restart the clock, so
 * replaced jobs keep the original deadline. end() clears on settle.
 */
export class DelayedIndicator {
	visible = false
	/** Elapsed seconds since the indicator became visible; 0 before 100 ms. */
	elapsedSeconds = 0
	private timer: unknown = null
	private interval: unknown = null
	private waiting = false
	private startedAt: number | null = null

	constructor(
		private readonly delayMs = 100,
		private readonly timers: TimerLike = realTimers,
		private readonly onChange?: (visible: boolean) => void,
		private readonly onElapsed?: (seconds: number) => void
	) {}

	get pending(): boolean {
		return this.waiting
	}

	get elapsedMs(): number {
		if (this.startedAt === null) return 0
		const now = this.timers.now ? this.timers.now() : Date.now()
		return Math.max(0, now - this.startedAt)
	}

	begin(): void {
		if (this.waiting || this.visible) return
		this.waiting = true
		this.elapsedSeconds = 0
		this.timer = this.timers.setTimeout(() => {
			this.timer = null
			if (!this.waiting) return
			this.visible = true
			this.startedAt = this.timers.now ? this.timers.now() : Date.now()
			this.elapsedSeconds = 0
			this.onChange?.(true)
			this.onElapsed?.(0)
			const tick = () => {
				if (!this.waiting || !this.visible) return
				const seconds = this.elapsedMs / 1000
				if (seconds !== this.elapsedSeconds) {
					this.elapsedSeconds = seconds
					this.onElapsed?.(seconds)
				}
			}
			if (this.timers.setInterval) {
				this.interval = this.timers.setInterval(tick, 100)
			} else {
				// Fallback for fake timers without intervals: chain timeouts.
				const chain = () => {
					tick()
					if (this.waiting && this.visible) {
						this.interval = this.timers.setTimeout(chain, 100)
					}
				}
				this.interval = this.timers.setTimeout(chain, 100)
			}
		}, this.delayMs)
	}

	end(): void {
		if (this.timer !== null) {
			this.timers.clearTimeout(this.timer)
			this.timer = null
		}
		if (this.interval !== null) {
			if (this.timers.clearInterval) this.timers.clearInterval(this.interval)
			else this.timers.clearTimeout(this.interval)
			this.interval = null
		}
		this.waiting = false
		this.startedAt = null
		this.elapsedSeconds = 0
		if (this.visible) {
			this.visible = false
			this.onChange?.(false)
			this.onElapsed?.(0)
		}
	}

	dispose(): void {
		this.end()
	}
}
