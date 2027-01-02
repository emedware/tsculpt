import type { GenerationParameters, GlobalScopeOptions } from './globals'
import type { ModuleGlobalValues } from './module-globals'

type ScopedGlobalOverrides = Partial<GenerationParameters> | ModuleGlobalValues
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

export type DiagnosticTag = (strings: TemplateStringsArray, ...values: unknown[]) => string

export interface AssertDiagnosticTags {
	info: DiagnosticTag
	warn: DiagnosticTag
	error: DiagnosticTag
}

/** Normalize a JSDoc description: CRLF to LF, common indentation removed, outer whitespace trimmed. */
export function normalizeNoteMarkdown(markdown: string): string {
	const lines = String(markdown).replace(/\r\n?/g, '\n').split('\n')
	while (lines.length > 0 && lines[0]!.trim() === '') lines.shift()
	while (lines.length > 0 && lines[lines.length - 1]!.trim() === '') lines.pop()
	if (lines.length === 0) return ''
	let common = Number.POSITIVE_INFINITY
	for (const line of lines) {
		if (line.trim() === '') continue
		const indent = line.match(/^[ \t]*/)?.[0].length ?? 0
		if (indent < common) common = indent
	}
	if (!Number.isFinite(common)) common = 0
	const dedented = lines.map((line) => (line.trim() === '' ? '' : line.slice(common)))
	return dedented.join('\n').trim()
}

/** Merge note lists after normalization, keeping the first occurrence of each note. */
export function mergeNotes(...lists: ReadonlyArray<readonly string[] | undefined>): string[] {
	const out: string[] = []
	for (const list of lists) {
		for (const entry of list ?? []) {
			const normalized = normalizeNoteMarkdown(entry)
			if (normalized && !out.includes(normalized)) out.push(normalized)
		}
	}
	return out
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
	withDiagnostics<T>(fn: (scope: DiagnosticScope) => MaybePromise<T>): Promise<DiagnosticsResult<T>>
	/**
	 * Run a child globals scope whose exact parent is this handle's generation
	 * node (or a new generation entry handle for a root handle). The callback
	 * receives a new handle bound to the child node.
	 */
	withGlobals<T>(
		fn: (scope: DiagnosticScope) => MaybePromise<T>,
		overrides: ScopedGlobalOverrides,
		options?: GlobalScopeOptions
	): Promise<T>
	/** Owner-bound root globals scope for evaluation hosts. */
	withGlobalsRoot<T>(
		fn: (scope: DiagnosticScope) => MaybePromise<T>,
		overrides: ScopedGlobalOverrides,
		options?: GlobalScopeOptions
	): Promise<T>
}

export class DiagnosticScopeExpiredError extends Error {
	constructor() {
		super('DiagnosticScope has expired')
		this.name = 'DiagnosticScopeExpiredError'
	}
}

interface ModuleInitSession {
	collector: Collector | undefined
	pending: Set<Promise<void>>
	failure?: { error: unknown }
	closed: boolean
}

export interface DiagnosticCaptureFrame {
	readonly diagnostics: ModelDiagnostic[]
	readonly collector: DiagnosticSink | undefined
	ambiguous?: boolean
	possibleParents?: readonly DiagnosticCaptureFrame[]
	consumers?: ((entry: ModelDiagnostic) => void)[]
}

interface DiagnosticStore {
	collector: Collector
	scope: DiagnosticScopeImpl
	/** Ambient module-initialization session while a sculpt module is imported. */
	moduleInit?: ModuleInitSession
	/** Active per-computation diagnostic capture frames (Node async context path). */
	diagnosticFrames?: readonly DiagnosticCaptureFrame[]
}

interface DiagnosticContext {
	getStore(): DiagnosticStore | undefined
	run<T>(store: DiagnosticStore, fn: () => T): T
}

interface CaptureContext {
	getFrames(): readonly DiagnosticCaptureFrame[] | undefined
	run<T>(frames: readonly DiagnosticCaptureFrame[], fn: () => T): T
}

// Diagnostic capture attribution uses async-local frames whenever the host
// provides them, including hosts that force the *globals* browser fallback in
// Node. Without async context (real browsers), unbound async continuations are
// treated as ambiguous instead of guessed so evaluation findings cannot
// contaminate a pending computation's cached findings.
let captureContext: CaptureContext | null | undefined
let captureContextPromise: Promise<CaptureContext | null> | undefined

function ensureDiagnosticCaptureContext(): Promise<CaptureContext | null> {
	if (captureContext !== undefined) return Promise.resolve(captureContext)
	if (!captureContextPromise) {
		captureContextPromise = (async () => {
			if (
				(globalThis as any).__TSCULPT_FORCE_DIAGNOSTIC_CAPTURE_FALLBACK__ ||
				typeof process === 'undefined' ||
				!process.versions?.node
			) {
				captureContext = null
				return null
			}
			try {
				const { AsyncLocalStorage } = await import('node:async_hooks')
				const storage = new AsyncLocalStorage<readonly DiagnosticCaptureFrame[]>()
				captureContext = {
					getFrames: () => storage.getStore(),
					run: (frames, fn) => storage.run(frames, fn),
				}
				return captureContext
			} catch {
				captureContext = null
				return null
			}
		})()
	}
	return captureContextPromise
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

// Browser fallback has no async-local context, so active module-init sessions
// are keyed by the current diagnostic owner/collector and serialized per key.
const fallbackModuleInitSessions = new Map<object, ModuleInitSession>()
const fallbackModuleInitQueues = new WeakMap<object, Promise<void>>()
const fallbackAnonymousModuleInitKey = {}
const pendingDiagnosticFrames = new Set<DiagnosticCaptureFrame>()
let fallbackDiagnosticChain: readonly DiagnosticCaptureFrame[] | undefined

// Carry the synchronous owner chain across framework-controlled awaits only.
// Never leave it installed while a promise is suspended: siblings can overlap.
function inDiagnosticChain<T>(chain: readonly DiagnosticCaptureFrame[], fn: () => T): T {
	const previous = fallbackDiagnosticChain
	fallbackDiagnosticChain = chain
	try {
		return fn()
	} finally {
		fallbackDiagnosticChain = previous
	}
}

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
	const sink = currentDiagnosticSink()
	if (!sink) return
	const entry: ModelDiagnostic = {
		severity: input.severity,
		code: input.code,
		source: input.source,
		message: input.message,
		...(input.details ? { details: { ...input.details } } : {}),
	}
	sink.record(entry)
	for (const frame of activeDiagnosticFrames()) appendFrameDiagnostic(frame, entry)
}

function activeDiagnosticFrames(): readonly DiagnosticCaptureFrame[] {
	if (captureContext) return captureContext.getFrames() ?? []
	if (activeContext) return activeContext.getStore()?.diagnosticFrames ?? []
	if (fallbackDiagnosticChain) return fallbackDiagnosticChain
	// Browser fallback has no async context. Never guess an owner for an
	// unbound continuation (even with a single pending frame: an enclosing
	// evaluation may have emitted it while the computation was suspended).
	// Keep the finding in the evaluation, but mark pending frames ambiguous so
	// their results are not cached with foreign diagnostics.
	for (const frame of pendingDiagnosticFrames) frame.ambiguous = true
	return []
}

function appendFrameDiagnostic(frame: DiagnosticCaptureFrame, entry: ModelDiagnostic): void {
	if (frame.diagnostics.includes(entry)) return
	for (const parent of frame.possibleParents ?? []) parent.ambiguous = true
	frame.diagnostics.push(entry)
	for (const consume of frame.consumers ?? []) consume(entry)
}

/** A shared run keeps its original context. Capture the joining caller now,
 * replay the prefix and forward subsequent emissions in occurrence order. */
export function joinDiagnosticCapture(source: DiagnosticCaptureFrame): void {
	const sink = currentDiagnosticSink()
	const unbound = !captureContext && !activeContext && !fallbackDiagnosticChain
	const possibleParents = unbound ? [...pendingDiagnosticFrames] : []
	const frames = unbound ? [] : activeDiagnosticFrames()
	const targetSink = sink
	const sourceSink = source.collector
	const consume = (entry: ModelDiagnostic) => {
		if (targetSink && targetSink !== sourceSink) targetSink.record(entry)
		for (const parent of possibleParents) parent.ambiguous = true
		for (const frame of frames) appendFrameDiagnostic(frame, entry)
	}
	for (const entry of source.diagnostics) consume(entry)
	source.consumers ??= []
	source.consumers.push(consume)
}

function cloneDiagnostic(entry: ModelDiagnostic): ModelDiagnostic {
	return {
		severity: entry.severity,
		code: entry.code,
		source: entry.source,
		message: entry.message,
		...(entry.details ? { details: { ...entry.details } } : {}),
	}
}

/** Replay findings previously emitted by a cached/reused computation into the active evaluation. */
export function replayDiagnostics(diagnostics: readonly ModelDiagnostic[] | undefined): void {
	const sink = currentDiagnosticSink()
	if (!sink) return
	for (const stored of diagnostics ?? []) {
		const entry = cloneDiagnostic(stored)
		sink.record(entry)
		for (const frame of activeDiagnosticFrames()) appendFrameDiagnostic(frame, entry)
	}
}

/**
 * Run a computation body while capturing the diagnostics it (and its deferred
 * continuations) emit. Findings still reach the enclosing evaluation; the
 * returned list is stored with the computation result for cache replay.
 */
export function captureDiagnostics<T>(
	fn: () => MaybePromise<T>,
	frame: DiagnosticCaptureFrame = { diagnostics: [], collector: currentDiagnosticSink() }
): Promise<{ value: T; diagnostics: ModelDiagnostic[] | undefined }> {
	if (captureContext) {
		const parent = captureContext.getFrames() ?? []
		try {
			return Promise.resolve(captureContext.run([...parent, frame], fn)).then((value) => ({
				value,
				diagnostics: frame.ambiguous ? undefined : frame.diagnostics.slice(),
			}))
		} catch (error) {
			return Promise.reject(error)
		}
	}
	if (activeContext) {
		const parent = activeContext.getStore()
		if (!parent)
			return Promise.resolve(fn()).then((value) => ({
				value,
				diagnostics: frame.ambiguous ? undefined : frame.diagnostics.slice(),
			}))
		const nested: DiagnosticStore = {
			...parent,
			diagnosticFrames: [...(parent.diagnosticFrames ?? []), frame],
		}
		try {
			return Promise.resolve(activeContext.run(nested, fn)).then((value) => ({
				value,
				diagnostics: frame.ambiguous ? undefined : frame.diagnostics.slice(),
			}))
		} catch (error) {
			return Promise.reject(error)
		}
	}
	return captureFallbackDiagnostics(frame, fn)
}

async function captureFallbackDiagnostics<T>(
	frame: DiagnosticCaptureFrame,
	fn: () => MaybePromise<T>
): Promise<{ value: T; diagnostics: ModelDiagnostic[] | undefined }> {
	if (!fallbackDiagnosticChain && pendingDiagnosticFrames.size)
		frame.possibleParents = [...pendingDiagnosticFrames]
	pendingDiagnosticFrames.add(frame)
	try {
		const value = await inDiagnosticChain([...(fallbackDiagnosticChain ?? []), frame], fn)
		return { value, diagnostics: frame.ambiguous ? undefined : frame.diagnostics.slice() }
	} finally {
		pendingDiagnosticFrames.delete(frame)
	}
}

/**
 * Track framework-managed work so the enclosing evaluation joins it before
 * final reporting, closure and globals/turn release (including on rejection).
 * `token` identifies the globals generation node that owns the work.
 */
let workOwnerProvider: (() => object | undefined) | undefined
const workTokens = new WeakMap<object, object>()

export function registerDiagnosticWorkOwnerProvider(provider: () => object | undefined): void {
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

function currentFallbackModuleInitKey(): object | undefined {
	const sink = currentDiagnosticSink()
	if (sink instanceof Collector) return sink
	return workOwnerProvider?.()
}

function currentModuleInitSession(): ModuleInitSession | undefined {
	if (activeContext) {
		const session = activeContext.getStore()?.moduleInit
		return session && !session.closed ? session : undefined
	}
	const key = currentFallbackModuleInitKey()
	const session = key ? fallbackModuleInitSessions.get(key) : undefined
	return session && !session.closed ? session : undefined
}

export function isModuleInitializationActive(): boolean {
	return currentModuleInitSession() !== undefined
}

/**
 * Register a managed scope entry started while a sculpt module initializes.
 * Hosts drain the active module-init session after the import settles, so the
 * promise is observed here to avoid unhandled rejections before that drain.
 */
export function trackModuleInitWork(promise: PromiseLike<unknown>): void {
	const session = currentModuleInitSession()
	if (!session) return
	const observed = Promise.resolve(promise).then(
		() => undefined,
		(error) => {
			if (!session.failure) session.failure = { error }
		}
	)
	session.pending.add(observed)
	void observed.then(() => {
		session.pending.delete(observed)
	})
}

function createModuleInitSession(collector: Collector | undefined): ModuleInitSession {
	return { collector, pending: new Set(), closed: false }
}

async function drainModuleInitSession(session: ModuleInitSession) {
	while (true) {
		while (session.pending.size > 0) {
			const batch = Array.from(session.pending)
			await Promise.all(batch)
			await Promise.resolve()
		}
		// A scope callback may have scheduled work in its last microtask.
		await Promise.resolve()
		if (session.pending.size === 0) break
	}
	return session.failure
}

function attachModuleInitFailure(error: unknown, session: ModuleInitSession): unknown {
	const collector = session.collector
	if (!collector) return error
	return collector.diagnostics.length > 0
		? attachErrorDiagnostics(error, collector.diagnostics.slice())
		: error
}

async function acquireFallbackModuleInitTurn(key: object): Promise<() => void> {
	let release!: () => void
	const turn = new Promise<void>((resolve) => {
		release = resolve
	})
	const previous = fallbackModuleInitQueues.get(key) ?? Promise.resolve()
	const tail = previous.then(() => turn)
	fallbackModuleInitQueues.set(key, tail)
	await previous
	return release
}

/**
 * Evaluate a sculpt module import while tracking managed scopes started
 * during module initialization, then drain that work until quiescent before
 * returning the imported module. Work started after the session closes keeps
 * the ordinary detached-callback behavior.
 */
export async function withModuleInitialization<T>(
	run: () => Promise<T> | T,
	diagnosticsOut?: ModelDiagnostic[]
): Promise<T> {
	if (!activeContext && !contextFailed && !isBrowserLike()) await getDiagnosticContext()
	await ensureDiagnosticCaptureContext()
	const collectInitDiagnostics = (collector: Collector | undefined, before: number) => {
		if (!diagnosticsOut || !collector) return
		diagnosticsOut.push(...collector.diagnostics.slice(before))
	}
	if (activeContext) {
		const current = activeContext.getStore()
		const collector = current?.collector
		const before = collector?.diagnostics.length ?? 0
		const session = createModuleInitSession(collector)
		const store = current ? { ...current, moduleInit: session } : undefined
		let value!: T
		let runFailure: { error: unknown } | undefined
		try {
			value = await (store ? activeContext.run(store, () => run()) : run())
		} catch (error) {
			runFailure = { error }
		}
		let drainFailure: { error: unknown } | undefined
		try {
			drainFailure = await drainModuleInitSession(session)
		} finally {
			session.closed = true
		}
		if (runFailure) throw runFailure.error
		if (drainFailure) throw attachModuleInitFailure(drainFailure.error, session)
		collectInitDiagnostics(collector, before)
		return value
	}

	const sink = currentDiagnosticSink()
	const key =
		(sink instanceof Collector ? sink : undefined) ??
		workOwnerProvider?.() ??
		fallbackAnonymousModuleInitKey
	const release = await acquireFallbackModuleInitTurn(key)
	const session = createModuleInitSession(sink instanceof Collector ? sink : undefined)
	fallbackModuleInitSessions.set(key, session)
	try {
		const collector = sink instanceof Collector ? sink : undefined
		const before = collector?.diagnostics.length ?? 0
		let value!: T
		let runFailure: { error: unknown } | undefined
		try {
			value = await (captureContext
				? captureContext.run([], () => run())
				: inDiagnosticChain([], () => run()))
		} catch (error) {
			runFailure = { error }
		}
		let drainFailure: { error: unknown } | undefined
		try {
			drainFailure = await drainModuleInitSession(session)
		} finally {
			session.closed = true
			if (fallbackModuleInitSessions.get(key) === session) fallbackModuleInitSessions.delete(key)
		}
		if (runFailure) throw runFailure.error
		if (drainFailure) throw attachModuleInitFailure(drainFailure.error, session)
		collectInitDiagnostics(collector, before)
		return value
	} finally {
		if (fallbackModuleInitSessions.get(key) === session) fallbackModuleInitSessions.delete(key)
		release()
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

function interpolateTag(strings: TemplateStringsArray, values: readonly unknown[]): string {
	let message = ''
	for (let index = 0; index < strings.length; index++) {
		message += strings[index] ?? ''
		if (index < values.length) message += String(values[index])
	}
	return message
}

function createTag(severity: DiagnosticSeverity, code: string, source: string): DiagnosticTag {
	return (strings, ...values) => {
		const message = interpolateTag(strings, values)
		recordDiagnostic({ severity, code, source, message })
		return message
	}
}

const noopTag: DiagnosticTag = (strings, ...values) => interpolateTag(strings, values)
const noopTags: AssertDiagnosticTags = { info: noopTag, warn: noopTag, error: noopTag }

const infoTag = createTag('info', 'model-info', 'info')
const warnTag = createTag('warning', 'model-warn', 'warn')
const errorTag = createTag('error', 'model-error', 'error')
const assertTags: AssertDiagnosticTags = { info: infoTag, warn: warnTag, error: errorTag }

/** Tagged template `info`: records an informational finding and returns its message. */
export function info(strings: TemplateStringsArray, ...values: unknown[]): string
export function info(message: string, details?: Record<string, unknown>): void
export function info(
	strings: TemplateStringsArray | string,
	...values: unknown[]
): string | undefined {
	if (typeof strings !== 'string') return infoTag(strings, ...values)
	const details = values[0] as Record<string, unknown> | undefined
	recordDiagnostic({
		severity: 'info',
		code: 'model-info',
		source: 'info',
		message: strings,
		...(details ? { details } : {}),
	})
}

/** Tagged template `warn`: records a warning finding and returns its message. */
export function warn(strings: TemplateStringsArray, ...values: unknown[]): string
export function warn(condition: unknown, message: string): boolean
export function warn(
	conditionOrStrings: TemplateStringsArray | unknown,
	...values: unknown[]
): string | boolean {
	if (Array.isArray(conditionOrStrings))
		return warnTag(conditionOrStrings as unknown as TemplateStringsArray, ...values)
	const condition = conditionOrStrings
	const message = String(values[0] ?? '')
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

/** Tagged template `error`: records an error finding and returns its message. */
export function error(strings: TemplateStringsArray, ...values: unknown[]): string {
	return errorTag(strings, ...values)
}

/**
 * Conditional diagnostic assertion. Returns the reporting tags when the
 * condition is falsy and shared no-op tags when it is truthy.
 */
export function assert(condition: unknown): AssertDiagnosticTags
export function assert(condition: unknown, message: string): boolean
export function assert(condition: unknown, message?: string): AssertDiagnosticTags | boolean {
	if (message !== undefined) {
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
	return condition ? noopTags : assertTags
}

/** Attach diagnostics to a failure so hosts can transport them with errors. */
export function attachErrorDiagnostics(err: unknown, diagnostics: ModelDiagnostic[]): unknown {
	const existing = errorDiagnostics(err)
	const merged = existing.slice()
	for (const diagnostic of diagnostics) {
		if (!merged.includes(diagnostic)) merged.push(diagnostic)
	}
	if (err && (typeof err === 'object' || typeof err === 'function')) {
		try {
			Object.defineProperty(err, 'diagnostics', {
				value: merged,
				configurable: true,
				enumerable: false,
				writable: true,
			})
			return err
		} catch {
			// Fall through to a wrapper when the error is frozen/non-extensible.
		}
	}
	const wrapped = new Error(String(err)) as Error & { diagnostics?: ModelDiagnostic[] }
	wrapped.diagnostics = merged
	return wrapped
}

export function errorDiagnostics(err: unknown): ModelDiagnostic[] {
	if (!err || (typeof err !== 'object' && typeof err !== 'function')) return []
	const diagnostics = (err as { diagnostics?: unknown }).diagnostics
	return Array.isArray(diagnostics) ? (diagnostics as ModelDiagnostic[]).slice() : []
}

function runInScopeImpl<T>(scope: DiagnosticScopeImpl, fn: () => MaybePromise<T>): MaybePromise<T> {
	if (activeContext) {
		const current = activeContext.getStore()
		const store: DiagnosticStore = {
			collector: scope.collector,
			scope,
			...(current?.diagnosticFrames ? { diagnosticFrames: current.diagnosticFrames } : {}),
			...(current?.moduleInit ? { moduleInit: current.moduleInit } : {}),
		}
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
		const current = activeContext.getStore()
		const store: DiagnosticStore = {
			collector: impl.collector,
			scope: impl,
			...(current?.diagnosticFrames ? { diagnosticFrames: current.diagnosticFrames } : {}),
			...(current?.moduleInit ? { moduleInit: current.moduleInit } : {}),
		}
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
		trackModuleInitWork(promise)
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
			} catch (err) {
				throw attachErrorDiagnostics(err, this.collector.diagnostics)
			} finally {
				child.expire()
			}
		})
	}

	withGlobals<T>(
		fn: (scope: DiagnosticScope) => MaybePromise<T>,
		overrides: ScopedGlobalOverrides,
		options?: GlobalScopeOptions
	): Promise<T> {
		if (this.isExpired()) return Promise.reject(new DiagnosticScopeExpiredError())
		const promise = this.#withGlobalsInternal(fn, overrides, false, options)
		trackDiagnosticWork(promise, { parent: this.token })
		trackModuleInitWork(promise)
		return promise
	}

	withGlobalsRoot<T>(
		fn: (scope: DiagnosticScope) => MaybePromise<T>,
		overrides: ScopedGlobalOverrides,
		options?: GlobalScopeOptions
	): Promise<T> {
		if (this.isExpired()) return Promise.reject(new DiagnosticScopeExpiredError())
		const promise = this.#withGlobalsInternal(fn, overrides, true, options)
		trackDiagnosticWork(promise, { parent: this.token })
		trackModuleInitWork(promise)
		return promise
	}

	async #withGlobalsInternal<T>(
		fn: (scope: DiagnosticScope) => MaybePromise<T>,
		overrides: ScopedGlobalOverrides,
		root: boolean,
		options?: GlobalScopeOptions
	): Promise<T> {
		const { withGlobalsForDiagnosticScope } = await import('./globals')
		this.assertActivePublic()
		return runInScopeImpl(this, async () => {
			try {
				return await withGlobalsForDiagnosticScope(this, fn, overrides, root, options)
			} catch (err) {
				throw attachErrorDiagnostics(err, this.collector.diagnostics)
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
	await ensureDiagnosticCaptureContext()
	const collector = new Collector()
	const scope = new DiagnosticScopeImpl(collector, undefined)
	// An independent root must inherit neither the caller's collector nor its cache frames.
	const runRoot = () =>
		captureContext
			? captureContext.run([], () => run(scope))
			: inDiagnosticChain([], () => run(scope))
	if (activeContext) {
		const store: DiagnosticStore = { collector, scope }
		try {
			let value!: T
			let failure: unknown
			let failed = false
			try {
				value = await activeContext.run(store, runRoot)
			} catch (err) {
				failed = true
				failure = err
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
			value = await runRoot()
		} catch (err) {
			failed = true
			failure = err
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
export function withDiagnostics<T>(
	fn: (scope: DiagnosticScope) => MaybePromise<T>
): Promise<DiagnosticsResult<T>> {
	const promise = runDiagnosticRoot(fn)
	trackModuleInitWork(promise)
	return promise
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
