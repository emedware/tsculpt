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

export interface NoteCaptureFrame {
	readonly notes: string[]
	ambiguous?: boolean
	possibleParents?: readonly NoteCaptureFrame[]
	consumers?: ((entry: string) => void)[]
}

/** Normalize an author note: CRLF to LF, common indentation removed, outer whitespace trimmed. */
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
	readonly notes: string[] = []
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

	recordNote(note: string): void {
		if (this.closed) return
		if (note && !this.notes.includes(note)) this.notes.push(note)
	}
}

export interface DiagnosticsResult<T> {
	value: T
	diagnostics: ModelDiagnostic[]
	notes: string[]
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

interface ModuleInitSession {
	collector: Collector | undefined
	pending: Set<Promise<void>>
	failure?: { error: unknown }
	closed: boolean
}

interface DiagnosticStore {
	collector: Collector
	scope: DiagnosticScopeImpl
	/** Active computation note capture frames (async-local per capture). */
	noteFrames?: readonly NoteCaptureFrame[]
	/** Ambient module-initialization session while a sculpt module is imported. */
	moduleInit?: ModuleInitSession
}

interface DiagnosticContext {
	getStore(): DiagnosticStore | undefined
	run<T>(store: DiagnosticStore, fn: () => T): T
}

interface NoteContext {
	getFrames(): readonly NoteCaptureFrame[] | undefined
	run<T>(frames: readonly NoteCaptureFrame[], fn: () => T): T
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

// Note capture attribution uses async-local frames whenever the host provides
// them, including hosts that force the *globals* browser fallback in Node.
// Without async context (real browsers), unbound async continuations are
// treated as ambiguous instead of guessed so evaluation notes cannot
// contaminate a pending computation's cached notes.
let noteContext: NoteContext | null | undefined
let noteContextPromise: Promise<NoteContext | null> | undefined

function ensureNoteContext(): Promise<NoteContext | null> {
	if (noteContext !== undefined) return Promise.resolve(noteContext)
	if (!noteContextPromise) {
		noteContextPromise = (async () => {
			if (typeof process === 'undefined' || !process.versions?.node) {
				noteContext = null
				return null
			}
			try {
				const { AsyncLocalStorage } = await import('node:async_hooks')
				const storage = new AsyncLocalStorage<readonly NoteCaptureFrame[]>()
				noteContext = {
					getFrames: () => storage.getStore(),
					run: (frames, fn) => storage.run(frames, fn),
				}
				return noteContext
			} catch {
				noteContext = null
				return null
			}
		})()
	}
	return noteContextPromise
}

// Browser fallback: one independent evaluation turn per shared binding.
// Every independent entry acquires this turn before taking any globals lock.
// Owned children run inside the enclosing root and never reacquire the turn
// or a globals lock held by their parent.
let fallbackQueueTail: Promise<void> = Promise.resolve()
let fallbackActiveCollector: Collector | null = null
const pendingNoteFrames = new Set<NoteCaptureFrame>()
let fallbackChain: readonly NoteCaptureFrame[] | undefined

// Browser fallback has no async-local context, so active module-init sessions
// are keyed by the current diagnostic owner/collector and serialized per key.
const fallbackModuleInitSessions = new Map<object, ModuleInitSession>()
const fallbackModuleInitQueues = new WeakMap<object, Promise<void>>()
const fallbackAnonymousModuleInitKey = {}

// Carry the synchronous owner chain across framework-controlled awaits only.
// Never leave it installed while a promise is suspended: siblings can overlap.
function inNoteChain<T>(chain: readonly NoteCaptureFrame[], fn: () => T): T {
	const previous = fallbackChain
	fallbackChain = chain
	try {
		return fn()
	} finally {
		fallbackChain = previous
	}
}

export function bindNoteOwner(): <T>(fn: () => T) => T {
	const chain = fallbackChain
	return (fn) => (chain ? inNoteChain(chain, fn) : fn())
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
	currentDiagnosticSink()?.record(input)
}

function activeNoteFrames(): readonly NoteCaptureFrame[] {
	if (noteContext) return noteContext.getFrames() ?? []
	if (activeContext) return activeContext.getStore()?.noteFrames ?? []
	if (fallbackChain) return fallbackChain
	// Without async context there is no sound way to attribute an unbound
	// continuation to a pending computation. Keep the emission in the
	// evaluation, but never cache a guessed owner.
	for (const frame of pendingNoteFrames) frame.ambiguous = true
	return []
}

function recordNormalizedNote(normalized: string): void {
	if (!normalized) return
	const sink = currentDiagnosticSink()
	if (!sink) return
	if (sink instanceof Collector) sink.recordNote(normalized)
	for (const frame of activeNoteFrames()) appendFrameNote(frame, normalized)
}

function appendFrameNote(frame: NoteCaptureFrame, entry: string): void {
	if (frame.notes.includes(entry)) return
	for (const parent of frame.possibleParents ?? []) parent.ambiguous = true
	frame.notes.push(entry)
	for (const consume of frame.consumers ?? []) consume(entry)
}

/** A shared run keeps its original context. Capture the joining caller now,
 * replay the prefix and forward subsequent emissions in occurrence order. */
export function joinNoteCapture(source: NoteCaptureFrame): void {
	const sink = currentDiagnosticSink()
	if (!sink) return
	const unbound = !noteContext && !activeContext && !fallbackChain
	const possibleParents = unbound ? [...pendingNoteFrames] : []
	const frames = unbound ? [] : activeNoteFrames()
	const consume = (entry: string) => {
		if (sink instanceof Collector) sink.recordNote(entry)
		for (const parent of possibleParents) parent.ambiguous = true
		for (const frame of frames) appendFrameNote(frame, entry)
	}
	for (const entry of source.notes) consume(entry)
	source.consumers ??= []
	source.consumers.push(consume)
}

/**
 * Record author Markdown. Normalizes indentation and surrounding whitespace,
 * ignores empty notes, dedupes identical Markdown within one evaluation, and
 * is harmless outside a managed evaluation.
 */
export function recordNote(markdown: string): void {
	recordNormalizedNote(normalizeNoteMarkdown(markdown))
}

/** Replay notes previously emitted by a cached/reused computation into the active evaluation. */
export function replayNotes(notes: readonly string[] | undefined): void {
	for (const entry of notes ?? []) recordNormalizedNote(normalizeNoteMarkdown(entry))
}

/**
 * Markdown tagged template for model and file-wide notes. Supports
 * interpolation; returns normalized Markdown even outside an evaluation.
 */
export function note(strings: TemplateStringsArray, ...values: unknown[]): string {
	let markdown = ''
	for (let index = 0; index < strings.length; index++) {
		markdown += strings[index] ?? ''
		if (index < values.length) markdown += String(values[index])
	}
	const normalized = normalizeNoteMarkdown(markdown)
	recordNormalizedNote(normalized)
	return normalized
}

export function currentNotes(): readonly string[] {
	const sink = currentDiagnosticSink()
	return sink instanceof Collector ? sink.notes : []
}

/**
 * Run a computation body while capturing the notes it (and its deferred
 * continuations) emit. Notes still reach the enclosing evaluation; the
 * returned list is stored with the computation result for cache replay.
 */
export function captureNotes<T>(
	fn: () => MaybePromise<T>,
	frame: NoteCaptureFrame = { notes: [] }
): Promise<{ value: T; notes: string[] | undefined }> {
	if (noteContext) {
		const parent = noteContext.getFrames() ?? []
		try {
			return Promise.resolve(noteContext.run([...parent, frame], fn)).then((value) => ({
				value,
				notes: frame.notes.slice(),
			}))
		} catch (error) {
			return Promise.reject(error)
		}
	}
	if (activeContext) {
		const parent = activeContext.getStore()
		if (!parent)
			return Promise.resolve(fn()).then((value) => ({ value, notes: frame.notes.slice() }))
		const nested: DiagnosticStore = {
			...parent,
			noteFrames: [...(parent.noteFrames ?? []), frame],
		}
		try {
			return Promise.resolve(activeContext.run(nested, fn)).then((value) => ({
				value,
				notes: frame.notes.slice(),
			}))
		} catch (error) {
			return Promise.reject(error)
		}
	}
	return captureFallbackNotes(frame, fn)
}

async function captureFallbackNotes<T>(frame: NoteCaptureFrame, fn: () => MaybePromise<T>) {
	if (!fallbackChain && pendingNoteFrames.size) frame.possibleParents = [...pendingNoteFrames]
	pendingNoteFrames.add(frame)
	try {
		const value = await inNoteChain([...(fallbackChain ?? []), frame], fn)
		return { value, notes: frame.ambiguous ? undefined : frame.notes.slice() }
	} finally {
		pendingNoteFrames.delete(frame)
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
	const reported =
		collector.notes.length > 0 ? attachErrorNotes(error, collector.notes.slice()) : error
	return collector.diagnostics.length > 0
		? attachErrorDiagnostics(reported, collector.diagnostics.slice())
		: reported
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
export async function withModuleInitialization<T>(run: () => Promise<T> | T): Promise<T> {
	if (!activeContext && !contextFailed && !isBrowserLike()) await getDiagnosticContext()
	if (activeContext) {
		const current = activeContext.getStore()
		const session = createModuleInitSession(current?.collector)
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
		let value!: T
		let runFailure: { error: unknown } | undefined
		try {
			value = await (noteContext ? noteContext.run([], () => run()) : inNoteChain([], () => run()))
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

/** Attach collected notes to a failure so hosts can transport them with errors. */
export function attachErrorNotes(error: unknown, notes: string[]): unknown {
	const existing = errorNotes(error)
	const merged = mergeNotes(existing, notes)
	if (error && (typeof error === 'object' || typeof error === 'function')) {
		try {
			Object.defineProperty(error, 'notes', {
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
	const wrapped = new Error(String(error)) as Error & { notes?: string[] }
	wrapped.notes = merged
	return wrapped
}

export function errorNotes(error: unknown): string[] {
	if (!error || (typeof error !== 'object' && typeof error !== 'function')) return []
	const notes = (error as { notes?: unknown }).notes
	return Array.isArray(notes) ? (notes as string[]).slice() : []
}

function runInScopeImpl<T>(scope: DiagnosticScopeImpl, fn: () => MaybePromise<T>): MaybePromise<T> {
	if (activeContext) {
		const current = activeContext.getStore()
		const store: DiagnosticStore = {
			collector: scope.collector,
			scope,
			...(current?.noteFrames ? { noteFrames: current.noteFrames } : {}),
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
			...(current?.noteFrames ? { noteFrames: current.noteFrames } : {}),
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

	snapshotNotes(): string[] {
		return this.collector.notes.slice()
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
				return { value, diagnostics: this.snapshot(), notes: this.snapshotNotes() }
			} catch (error) {
				const reported = attachErrorNotes(error, this.collector.notes)
				throw attachErrorDiagnostics(reported, this.collector.diagnostics)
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
		trackModuleInitWork(promise)
		return promise
	}

	withGlobalsRoot<T>(
		fn: (scope: DiagnosticScope) => MaybePromise<T>,
		overrides: Partial<GenerationParameters>
	): Promise<T> {
		if (this.isExpired()) return Promise.reject(new DiagnosticScopeExpiredError())
		const promise = this.#withGlobalsInternal(fn, overrides, true)
		trackDiagnosticWork(promise, { parent: this.token })
		trackModuleInitWork(promise)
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
				const reported = attachErrorNotes(error, this.collector.notes)
				throw attachErrorDiagnostics(reported, this.collector.diagnostics)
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
	await ensureNoteContext()
	const collector = new Collector()
	const scope = new DiagnosticScopeImpl(collector, undefined)
	if (activeContext) {
		const store: DiagnosticStore = { collector, scope }
		try {
			let value!: T
			let failure: unknown
			let failed = false
			try {
				value = await Promise.resolve(
					activeContext.run(store, () =>
						noteContext ? noteContext.run([], () => run(scope)) : run(scope)
					)
				)
			} catch (error) {
				failed = true
				failure = error
			}
			await drainCollector(collector)
			if (failed) {
				const reported = attachErrorNotes(failure, collector.notes)
				throw attachErrorDiagnostics(reported, collector.diagnostics)
			}
			return { value, diagnostics: scope.snapshot(), notes: scope.snapshotNotes() }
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
			value = await (noteContext
				? noteContext.run([], () => run(scope))
				: inNoteChain([], () => run(scope)))
		} catch (error) {
			failed = true
			failure = error
		}
		await drainCollector(collector)
		if (failed) {
			const reported = attachErrorNotes(failure, collector.notes)
			throw attachErrorDiagnostics(reported, collector.diagnostics)
		}
		return { value, diagnostics: scope.snapshot(), notes: scope.snapshotNotes() }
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
