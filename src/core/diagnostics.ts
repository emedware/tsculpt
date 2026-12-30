import type { GenerationParameters } from './globals'
import type { MaybePromise } from './ts/async'

export type DiagnosticSeverity = 'error' | 'warning' | 'info'
export type DiagnosticMode = 'auto' | 'warn' | 'silent'

export interface ModelDiagnostic {
	severity: DiagnosticSeverity
	/** Stable identifier for the finding kind. */
	code: string
	/** Producer that reported the finding (for example `geometric-constraints`). */
	source: string
	message: string
	details?: Record<string, unknown>
}

export interface DiagnosticInput {
	severity: DiagnosticSeverity
	code: string
	source: string
	message: string
	details?: Record<string, unknown>
}

export interface DiagnosticSink {
	readonly diagnostics: readonly ModelDiagnostic[]
	record(input: DiagnosticInput): void
}

class Collector implements DiagnosticSink {
	readonly diagnostics: ModelDiagnostic[] = []
	readonly pending = new Map<Promise<void>, object | undefined>()
	closed = false

	record(input: DiagnosticInput): void {
		if (this.closed) return
		this.diagnostics.push({
			severity: input.severity,
			code: input.code,
			source: input.source,
			message: input.message,
			...(input.details ? { details: { ...input.details } } : {}),
		})
	}
}

export interface DiagnosticsResult<T> {
	value: T
	diagnostics: ModelDiagnostic[]
}

export interface DiagnosticScope {
	/**
	 * Run an owned child evaluation sharing this scope's report and globals
	 * binding. The child handle is distinct and expires when its callback
	 * settles; this parent handle remains active until its own settlement.
	 */
	withDiagnostics<T>(
		fn: (scope: DiagnosticScope) => MaybePromise<T>
	): Promise<DiagnosticsResult<T>>
	/**
	 * Run a child globals scope whose exact parent is this handle's generation
	 * node (or a new generation entry handle for a root handle). The callback
	 * receives a new handle bound to the child node.
	 */
	withGlobals<T>(
		fn: (scope: DiagnosticScope) => MaybePromise<T>,
		overrides: Partial<GenerationParameters>
	): Promise<T>
	/** Owner-bound root globals scope for evaluation hosts. */
	withGlobalsRoot<T>(
		fn: (scope: DiagnosticScope) => MaybePromise<T>,
		overrides: Partial<GenerationParameters>
	): Promise<T>
}

export class DiagnosticScopeExpiredError extends Error {
	constructor() {
		super('DiagnosticScope has expired')
		this.name = 'DiagnosticScopeExpiredError'
	}
}

interface DiagnosticStore {
	collector: Collector
	scope: DiagnosticScopeImpl
}

interface DiagnosticContext {
	getStore(): DiagnosticStore | undefined
	run<T>(store: DiagnosticStore, fn: () => T): T
}

function isBrowserLike(): boolean {
	return (
		(globalThis as any).__TSCULPT_FORCE_GLOBALS_FALLBACK__ ||
		typeof process === 'undefined' ||
		!process.versions?.node
	)
}

let activeContext: DiagnosticContext | null = null
let contextFailed = false
let contextPromise: Promise<DiagnosticContext | null> | undefined

function getDiagnosticContext(): Promise<DiagnosticContext | null> {
	if (isBrowserLike()) return Promise.resolve(null)
	if (!contextPromise) {
		contextPromise = (async () => {
			try {
				const { AsyncLocalStorage } = await import('node:async_hooks')
				const storage = new AsyncLocalStorage<DiagnosticStore>()
				activeContext = storage as unknown as DiagnosticContext
				return activeContext
			} catch {
				contextFailed = true
				return null
			}
		})()
	}
	return contextPromise
}

// Browser fallback: one independent evaluation turn per shared binding.
// Every independent entry acquires this turn before taking any globals lock.
// Owned children run inside the enclosing root and never reacquire the turn
// or a globals lock held by their parent.
let fallbackQueueTail: Promise<void> = Promise.resolve()
let fallbackActiveCollector: Collector | null = null

async function acquireFallbackTurn(): Promise<() => void> {
	let release!: () => void
	const turn = new Promise<void>((resolve) => {
		release = resolve
	})
	const previous = fallbackQueueTail
	fallbackQueueTail = previous.then(() => turn)
	await previous
	return release
}

export function currentDiagnosticSink(): DiagnosticSink | undefined {
	return activeContext?.getStore()?.collector ?? fallbackActiveCollector ?? undefined
}

export function currentDiagnostics(): readonly ModelDiagnostic[] {
	return currentDiagnosticSink()?.diagnostics ?? []
}

/** Raw recording for producer hosts; inactive outside a managed evaluation. */
export function recordDiagnostic(input: DiagnosticInput): void {
	currentDiagnosticSink()?.record(input)
}

/**
 * Track framework-managed work so the enclosing evaluation joins it before
 * final reporting, closure and globals/turn release (including on rejection).
 * `token` identifies the globals generation node that owns the work.
 */
let workOwnerProvider: (() => object | undefined) | undefined
const workTokens = new WeakMap<object, object>()

export function registerDiagnosticWorkOwnerProvider(
	provider: () => object | undefined
): void {
	workOwnerProvider = provider
}

export function trackDiagnosticWork(promise: PromiseLike<unknown>, token?: object): void {
	const sink = currentDiagnosticSink()
	if (!(sink instanceof Collector)) return
	let ownerToken = token
	if (ownerToken === undefined && workOwnerProvider) {
		const owner = workOwnerProvider()
		if (owner) {
			let workToken = workTokens.get(owner)
			if (!workToken) {
				workToken = { parent: owner }
				workTokens.set(owner, workToken)
			}
			ownerToken = workToken
		}
	}
	const settled = Promise.resolve(promise).then(
		() => undefined,
		() => undefined
	)
	sink.pending.set(settled, ownerToken)
	void settled.then(() => {
		sink.pending.delete(settled)
	})
}

function tokenIsDescendant(token: object, ancestor: object): boolean {
	let current: any = token
	while (current) {
		if (current === ancestor) return true
		current = current.parent
	}
	return false
}

/**
 * Drain framework work owned by a globals node (or its descendants) while
 * that node's globals, handle and turn stay live. Ancestor/sibling scope
 * promises and unowned computations are not awaited here.
 */
export async function drainDiagnosticWorkForNode(node: object): Promise<void> {
	const sink = currentDiagnosticSink()
	if (!(sink instanceof Collector)) return
	while (true) {
		const waits: Promise<void>[] = []
		for (const [settled, token] of sink.pending) {
			if (token !== undefined && token !== node && tokenIsDescendant(token, node)) {
				waits.push(settled)
			}
		}
		if (waits.length === 0) break
		await Promise.all(waits)
	}
}

async function drainCollector(collector: Collector): Promise<void> {
	while (collector.pending.size > 0) {
		await Promise.all(Array.from(collector.pending.keys()))
	}
}

export function normalizeDiagnosticMode(mode: unknown): DiagnosticMode {
	if (mode === undefined) return 'auto'
	if (mode === 'auto' || mode === 'warn' || mode === 'silent') return mode
	throw new Error(
		`diagnostics: mode must be "auto", "warn" or "silent" (got ${JSON.stringify(mode)})`
	)
}

/**
 * Record an automatic producer finding according to the per-call mode.
 * `silent` omits it, `warn` caps severity at warning, and outside a managed
 * evaluation no finding is emitted.
 */
export function recordAutomaticDiagnostic(
	mode: DiagnosticMode | undefined,
	input: DiagnosticInput
): void {
	const normalized = normalizeDiagnosticMode(mode)
	if (normalized === 'silent') return
	const severity = normalized === 'warn' && input.severity === 'error' ? 'warning' : input.severity
	recordDiagnostic({ ...input, severity })
}

/** Global `assert(condition, message)`: records an error when falsy. */
export function assert(condition: unknown, message: string): boolean {
	if (!condition) {
		recordDiagnostic({
			severity: 'error',
			code: 'model-assert',
			source: 'assert',
			message,
		})
	}
	return Boolean(condition)
}

/** Global `warn(condition, message)`: records a warning when falsy. */
export function warn(condition: unknown, message: string): boolean {
	if (!condition) {
		recordDiagnostic({
			severity: 'warning',
			code: 'model-warn',
			source: 'warn',
			message,
		})
	}
	return Boolean(condition)
}

/** Global `info(message)`: records an informational finding. */
export function info(message: string, details?: Record<string, unknown>): void {
	recordDiagnostic({
		severity: 'info',
		code: 'model-info',
		source: 'info',
		message,
		...(details ? { details } : {}),
	})
}

/** Attach diagnostics to a failure so hosts can transport them with errors. */
export function attachErrorDiagnostics(error: unknown, diagnostics: ModelDiagnostic[]): unknown {
	const existing = errorDiagnostics(error)
	const merged = existing.slice()
	for (const diagnostic of diagnostics) {
		if (!merged.includes(diagnostic)) merged.push(diagnostic)
	}
	if (error && (typeof error === 'object' || typeof error === 'function')) {
		try {
			Object.defineProperty(error, 'diagnostics', {
				value: merged,
				configurable: true,
				enumerable: false,
				writable: true,
			})
			return error
		} catch {
			// Fall through to a wrapper when the error is frozen/non-extensible.
		}
	}
	const wrapped = new Error(String(error)) as Error & { diagnostics?: ModelDiagnostic[] }
	wrapped.diagnostics = merged
	return wrapped
}

export function errorDiagnostics(error: unknown): ModelDiagnostic[] {
	if (!error || (typeof error !== 'object' && typeof error !== 'function')) return []
	const diagnostics = (error as { diagnostics?: unknown }).diagnostics
	return Array.isArray(diagnostics) ? (diagnostics as ModelDiagnostic[]).slice() : []
}

function runInScopeImpl<T>(
	scope: DiagnosticScopeImpl,
	fn: () => MaybePromise<T>
): MaybePromise<T> {
	if (activeContext) {
		const store: DiagnosticStore = { collector: scope.collector, scope }
		return activeContext.run(store, fn)
	}
	return fn()
}

/** Reject operations on an expired or closed DiagnosticScope. */
export function assertDiagnosticScopeActive(scope: DiagnosticScope): void {
	const impl = scope as DiagnosticScopeImpl
	if (!(impl instanceof DiagnosticScopeImpl)) {
		throw new TypeError('Expected a DiagnosticScope')
	}
	impl.assertActivePublic()
}

/** Internal: exact generation-node token bound to a DiagnosticScope handle. */
export function diagnosticScopeToken(scope: DiagnosticScope): object | undefined {
	const impl = scope as DiagnosticScopeImpl
	if (!(impl instanceof DiagnosticScopeImpl)) {
		throw new TypeError('Expected a DiagnosticScope')
	}
	impl.assertActivePublic()
	return impl.token
}

/** Internal: create a distinct callback-bound handle sharing a collector. */
export function createCallbackScope(
	parent: DiagnosticScope,
	token: object | undefined
): { scope: DiagnosticScope; expire: () => void } {
	const impl = parent as DiagnosticScopeImpl
	if (!(impl instanceof DiagnosticScopeImpl)) {
		throw new TypeError('Expected a DiagnosticScope')
	}
	impl.assertActivePublic()
	const child = new DiagnosticScopeImpl(impl.collector, token)
	return {
		scope: child,
		expire: () => child.expire(),
	}
}

/** Internal helper for globals ownership; binds the scope's collector. */
export function runInDiagnosticScope<T>(
	scope: DiagnosticScope,
	fn: () => MaybePromise<T>
): MaybePromise<T> {
	const impl = scope as DiagnosticScopeImpl
	if (!(impl instanceof DiagnosticScopeImpl)) {
		throw new TypeError('Expected a DiagnosticScope')
	}
	impl.assertActivePublic()
	if (activeContext) {
		const store: DiagnosticStore = { collector: impl.collector, scope: impl }
		return activeContext.run(store, fn)
	}
	return fn()
}

class DiagnosticScopeImpl implements DiagnosticScope {
	readonly collector: Collector
	readonly token: object | undefined
	active = true

	constructor(collector: Collector, token: object | undefined) {
		this.collector = collector
		this.token = token
	}

	/** Expire this handle only; its parent handle (if any) stays active. */
	expire(): void {
		this.active = false
	}

	closeRoot(): void {
		this.active = false
		this.collector.closed = true
	}

	assertActivePublic(): void {
		if (!this.active || this.collector.closed) throw new DiagnosticScopeExpiredError()
	}

	snapshot(): ModelDiagnostic[] {
		return this.collector.diagnostics.slice()
	}

	private isExpired(): boolean {
		return !this.active || this.collector.closed
	}

	withDiagnostics<T>(
		fn: (scope: DiagnosticScope) => MaybePromise<T>
	): Promise<DiagnosticsResult<T>> {
		if (this.isExpired()) return Promise.reject(new DiagnosticScopeExpiredError())
		const promise = this.#withDiagnosticsInternal(fn)
		trackDiagnosticWork(promise, { parent: this.token })
		return promise
	}

	async #withDiagnosticsInternal<T>(
		fn: (scope: DiagnosticScope) => MaybePromise<T>
	): Promise<DiagnosticsResult<T>> {
		const child = new DiagnosticScopeImpl(this.collector, this.token)
		return runInScopeImpl(this, async () => {
			try {
				const value = await fn(child)
				child.assertActivePublic()
				return { value, diagnostics: this.snapshot() }
			} catch (error) {
				throw attachErrorDiagnostics(error, this.collector.diagnostics)
			} finally {
				child.expire()
			}
		})
	}

	withGlobals<T>(
		fn: (scope: DiagnosticScope) => MaybePromise<T>,
		overrides: Partial<GenerationParameters>
	): Promise<T> {
		if (this.isExpired()) return Promise.reject(new DiagnosticScopeExpiredError())
		const promise = this.#withGlobalsInternal(fn, overrides, false)
		trackDiagnosticWork(promise, { parent: this.token })
		return promise
	}

	withGlobalsRoot<T>(
		fn: (scope: DiagnosticScope) => MaybePromise<T>,
		overrides: Partial<GenerationParameters>
	): Promise<T> {
		if (this.isExpired()) return Promise.reject(new DiagnosticScopeExpiredError())
		const promise = this.#withGlobalsInternal(fn, overrides, true)
		trackDiagnosticWork(promise, { parent: this.token })
		return promise
	}

	async #withGlobalsInternal<T>(
		fn: (scope: DiagnosticScope) => MaybePromise<T>,
		overrides: Partial<GenerationParameters>,
		root: boolean
	): Promise<T> {
		const { withGlobalsForDiagnosticScope } = await import('./globals')
		this.assertActivePublic()
		return runInScopeImpl(this, async () => {
			try {
				return await withGlobalsForDiagnosticScope(this, fn, overrides, root)
			} catch (error) {
				throw attachErrorDiagnostics(error, this.collector.diagnostics)
			}
		})
	}
}

/**
 * Start one independent diagnostic root evaluation. The root owns a fresh
 * collector; in browser fallback it acquires the shared evaluation turn
 * before taking any globals lock and releases it on every exit.
 */
export async function runDiagnosticRoot<T>(
	run: (scope: DiagnosticScope) => MaybePromise<T>
): Promise<DiagnosticsResult<T>> {
	if (!activeContext && !contextFailed && !isBrowserLike()) await getDiagnosticContext()
	const collector = new Collector()
	const scope = new DiagnosticScopeImpl(collector, undefined)
	if (activeContext) {
		const store: DiagnosticStore = { collector, scope }
		try {
			let value!: T
			let failure: unknown
			let failed = false
			try {
				value = await Promise.resolve(activeContext.run(store, () => run(scope)))
			} catch (error) {
				failed = true
				failure = error
			}
			await drainCollector(collector)
			if (failed) throw attachErrorDiagnostics(failure, collector.diagnostics)
			return { value, diagnostics: scope.snapshot() }
		} finally {
			scope.closeRoot()
		}
	}
	const release = await acquireFallbackTurn()
	fallbackActiveCollector = collector
	try {
		let value!: T
		let failure: unknown
		let failed = false
		try {
			value = await Promise.resolve(run(scope))
		} catch (error) {
			failed = true
			failure = error
		}
		await drainCollector(collector)
		if (failed) throw attachErrorDiagnostics(failure, collector.diagnostics)
		return { value, diagnostics: scope.snapshot() }
	} finally {
		if (fallbackActiveCollector === collector) fallbackActiveCollector = null
		scope.closeRoot()
		release()
	}
}

/**
 * Start a fresh independent root and supply its scope to the callback.
 * Zero-argument callbacks remain valid and ignore the scope argument.
 */
export async function withDiagnostics<T>(
	fn: (scope: DiagnosticScope) => MaybePromise<T>
): Promise<DiagnosticsResult<T>> {
	return runDiagnosticRoot(fn)
}

/**
 * Compatibility helper: bind a collector only when no managed evaluation is
 * active, otherwise run inside the current evaluation. Prefer explicit
 * `scope.withDiagnostics` for nesting.
 */
export function ensureDiagnosticsScope<T>(fn: () => MaybePromise<T>): MaybePromise<T> {
	if (currentDiagnosticSink()) return fn()
	return runDiagnosticRoot(() => fn()).then((result) => result.value)
}

export function formatDiagnostic(diagnostic: ModelDiagnostic): string {
	return `${diagnostic.severity}: ${diagnostic.message} (${diagnostic.source}/${diagnostic.code})`
}

export function formatDiagnostics(diagnostics: readonly ModelDiagnostic[]): string {
	return diagnostics.map(formatDiagnostic).join('\n')
}

export function diagnosticCounts(diagnostics: readonly ModelDiagnostic[]): {
	error: number
	warning: number
	info: number
} {
	const counts = { error: 0, warning: 0, info: 0 }
	for (const diagnostic of diagnostics) counts[diagnostic.severity]++
	return counts
}
