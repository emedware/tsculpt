import {
	type DiagnosticScope,
	DiagnosticScopeExpiredError,
	assertDiagnosticScopeActive,
	createCallbackScope,
	diagnosticScopeToken,
	drainDiagnosticWorkForNode,
	isModuleInitializationActive,
	registerDiagnosticWorkOwnerProvider,
	runDiagnosticRoot,
	runInDiagnosticScope,
	trackDiagnosticWork,
	trackModuleInitWork,
} from './diagnostics'
import { MaybePromise } from './ts/async'
import { Semaphore } from './ts/semaphore'
import { ParametersConfig } from './types/parameters'
export type GenerationParameters = {
	/**
	 * The grain of the generated geometry.
	 * Curves are approximated by smallest straight lines bigger than this value.
	 * @default 0.5
	 */
	grain: number
	/**
	 * Maximum edge length for automatic sampling.
	 * Positive finite values cap consecutive sampled chords on automatically
	 * sampled curved constructors (primitives, contours and curves) and the
	 * distance between consecutive sampled path origins in adaptive extrusion
	 * sampling; they win over `minEdgeLength` when the two conflict. Flat
	 * interior edges of flat faces are outside this sampled-chord guarantee.
	 * 0 (or non-positive/non-finite) disables the control and preserves legacy
	 * grain sampling. Explicit per-constructor `segments` always win.
	 * @default 0
	 */
	maxEdgeLength: number
	/**
	 * Chordal deviation (sagitta) bound for tessellation.
	 * Positive finite values raise segment counts so straight segments stay
	 * within this distance of the curve/surface approximated; 0 (or
	 * non-positive/non-finite) disables the control.
	 * @default 0
	 */
	tolerance: number
	/**
	 * Maximum angle (radians) between adjacent facets/segments around a
	 * curved direction. Positive finite values raise segment counts;
	 * 0 (or non-positive/non-finite) disables the control.
	 * @default 0
	 */
	angleTolerance: number
	/**
	 * Minimum sampled edge length. Positive finite values cap segment counts
	 * so sampled edges are not shorter than this, down to each constructor's
	 * structural minimum; 0 (or non-positive/non-finite) disables the control.
	 * @default 0
	 */
	minEdgeLength: number
	[key: string]: any
}

export const globalsConfig: ParametersConfig = {
	grain: {
		default: 0.5,
		type: 'Exponential',
		args: [20],
	},
	tolerance: {
		default: 0,
		type: 'Decimal',
		args: [0, 1],
	},
	angleTolerance: {
		default: 0,
		type: 'Decimal',
		args: [0, 3.14],
	},
	maxEdgeLength: {
		default: 0,
		type: 'Decimal',
		args: [0, 100],
	},
	minEdgeLength: {
		default: 0,
		type: 'Decimal',
		args: [0, 100],
	},
}

export const defaultGlobals: GenerationParameters = {
	grain: 0.5,
	tolerance: 0,
	angleTolerance: 0,
	maxEdgeLength: 0,
	minEdgeLength: 0,
}
const generationTarget: GenerationParameters = { ...defaultGlobals }

/**
 * Scoped generation-read tracking (see computed/preview cache).
 *
 * Every active collector receives every read. Attributing only to the
 * innermost collector misattributes reads when concurrent async
 * computations interleave across awaits (a resumed computation's reads
 * would land on whichever sibling collector is currently on top, and its
 * own read set would miss them — a stale-reuse hazard). Recording on all
 * active collectors can only over-invalidate (a parent inherits its
 * children's reads, overlapping siblings share reads), never miss a read.
 * Collectors are removed by identity, so overlapping executions that
 * finish out of order cannot pop each other's collector.
 */
const generationReadCollectors: Array<Map<string, unknown>> = []

export function trackGenerationReads<T>(
	fn: () => MaybePromise<T>
): Promise<{ value: T; reads: Map<string, unknown> }> {
	const reads = new Map<string, unknown>()
	generationReadCollectors.push(reads)
	const remove = () => {
		const index = generationReadCollectors.lastIndexOf(reads)
		if (index >= 0) generationReadCollectors.splice(index, 1)
	}
	let result: Promise<T>
	try {
		// Invoke synchronously so the synchronous segment of the computer
		// (where built-in operations read generation) is attributed to this
		// collector before any sibling computation starts.
		result = Promise.resolve(fn())
	} catch (error) {
		result = Promise.reject(error)
	}
	return result.then(
		(value) => {
			remove()
			return { value, reads }
		},
		(error: unknown) => {
			remove()
			throw error
		}
	)
}

/** True when any recorded read differs from the given (partial) parameters. */
export function generationReadsChanged(
	reads: ReadonlyMap<string, unknown>,
	parameters: Partial<GenerationParameters>
): boolean {
	const next: GenerationParameters = { ...defaultGlobals, ...parameters }
	for (const [key, value] of reads) {
		if (!Object.is(value, next[key])) return true
	}
	return false
}

/** True when the current generation values still match every recorded read. */
export function generationReadsMatchCurrent(reads: ReadonlyMap<string, unknown>): boolean {
	for (const [key, value] of reads) {
		if (!Object.is(value, generationTarget[key])) return false
	}
	return true
}

export const generation: GenerationParameters = new Proxy(generationTarget, {
	get(target, property, receiver) {
		if (typeof property === 'string') {
			for (const collector of generationReadCollectors) {
				collector.set(property, target[property])
			}
		}
		return Reflect.get(target, property, receiver)
	},
	has(target, property) {
		if (typeof property === 'string') {
			for (const collector of generationReadCollectors) {
				collector.set(property, target[property])
			}
		}
		return Reflect.has(target, property)
	},
})

const globalUsage = new Semaphore()
function replaceGlobals(next: Partial<GenerationParameters>) {
	for (const key of Object.keys(generationTarget)) delete generationTarget[key]
	Object.assign(generationTarget, next)
}
function useGlobals(usedGlobals: Partial<GenerationParameters>) {
	Object.assign(generationTarget, { ...defaultGlobals, ...generationTarget, ...usedGlobals })
}

interface ScopeNode {
	parent: ScopeNode | undefined
	active: boolean
	children: Semaphore
	/** Callback-bound handle for this exact generation node. */
	handle: DiagnosticScope
	/** Stable generation entry node for ordinary post-await overrides. */
	generationEntry: ScopeNode
	isGenerationEntry: boolean
}
interface ScopeContext {
	getStore(): ScopeNode | undefined
	run<T>(store: ScopeNode, fn: () => T): T
}

/**
 * Async-local nesting context, available under Node. Browser hosts have no
 * async-context primitive, so they use the explicit fallback below.
 * Loading is lazy so browser bundles never pull in `node:async_hooks`.
 */
let scopeContextPromise: Promise<ScopeContext | null> | undefined
let loadedScopeContext: ScopeContext | null | undefined
function getScopeContext(): Promise<ScopeContext | null> {
	if ((globalThis as any).__TSCULPT_FORCE_GLOBALS_FALLBACK__) return Promise.resolve(null)
	if (!scopeContextPromise) {
		scopeContextPromise = (async () => {
			if (typeof process === 'undefined' || !process.versions?.node) {
				loadedScopeContext = null
				return null
			}
			try {
				const { AsyncLocalStorage } = await import('node:async_hooks')
				const context = new AsyncLocalStorage<ScopeNode>() as ScopeContext
				loadedScopeContext = context
				return context
			} catch {
				loadedScopeContext = null
				return null
			}
		})()
	}
	return scopeContextPromise
}

/** Current globals node owning newly tracked framework work. */
function currentDiagnosticOwnerNode(): ScopeNode | undefined {
	if ((globalThis as any).__TSCULPT_FORCE_GLOBALS_FALLBACK__ || loadedScopeContext === null) {
		return fallbackSettingsOwner
	}
	if (loadedScopeContext) {
		return nearestActiveScope(loadedScopeContext.getStore())
	}
	return undefined
}

function nearestActiveScope(scope: ScopeNode | undefined): ScopeNode | undefined {
	let current = scope
	while (current) {
		if (current.active) return current
		current = current.parent
	}
	return undefined
}

/**
 * Fallback scope tracking without async context.
 *
 * - `fallbackSyncScopes` captures the immediate parent while a callback's
 *   synchronous invocation segment runs, preserving synchronous implicit
 *   nesting.
 * - `fallbackCurrentEntry` is the stable generation entry for the active
 *   evaluation. Ordinary free overrides after await target this entry, never
 *   the most recently active override. Advanced deeper overrides use the
 *   immediate parent's callback handle (`parent.withGlobals`), which targets
 *   that exact node's child semaphore.
 * - Each parent node has its own child semaphore; siblings serialize on it,
 *   and descendants acquire their own parent's semaphore rather than an
 *   ancestor-held one.
 */
const fallbackSyncScopes: ScopeNode[] = []
let fallbackCurrentEntry: ScopeNode | undefined
// Computations pin the settings installed when compute() starts, even after
// suspension. This binding must never select the parent of an override.
let fallbackSettingsOwner: ScopeNode | undefined

async function runWithGlobalsImpl<T>(
	fn: (scope: DiagnosticScope) => MaybePromise<T>,
	usedGlobals: Partial<GenerationParameters>,
	handle: DiagnosticScope,
	drainNode: ScopeNode,
	fallbackSync: boolean
): Promise<T> {
	const previousGlobals = { ...generation }
	const previousOwner = fallbackSettingsOwner
	useGlobals(usedGlobals)
	if (fallbackSync) fallbackSettingsOwner = drainNode
	try {
		if (fallbackSync) fallbackSyncScopes.push(drainNode)
		let result: MaybePromise<T>
		try {
			result = fn(handle)
		} finally {
			if (fallbackSync) fallbackSyncScopes.pop()
		}
		return await result
	} finally {
		// Even a synchronous throw can leave computations in flight.
		try {
			await drainDiagnosticWorkForNode(drainNode)
		} finally {
			if (fallbackSync) fallbackSettingsOwner = previousOwner
			replaceGlobals(previousGlobals)
		}
	}
}

function makeScopeNode(
	parentNode: ScopeNode | undefined,
	parentHandle: DiagnosticScope
): { node: ScopeNode; expire: () => void } {
	const node = {
		parent: parentNode,
		active: true,
		children: new Semaphore(),
		handle: undefined as unknown as DiagnosticScope,
		generationEntry: undefined as unknown as ScopeNode,
		isGenerationEntry: parentNode === undefined,
	}
	node.generationEntry = parentNode ? parentNode.generationEntry : node
	const created = createCallbackScope(parentHandle, node)
	node.handle = created.scope
	return { node, expire: created.expire }
}

function assertParentAvailable(
	parentNode: ScopeNode | undefined,
	parentHandle: DiagnosticScope
): void {
	assertDiagnosticScopeActive(parentHandle)
	if (parentNode) {
		if (!parentNode.active) throw new DiagnosticScopeExpiredError()
		assertDiagnosticScopeActive(parentNode.handle)
	}
}

async function executeNativeNode<T>(
	context: ScopeContext,
	node: ScopeNode,
	expire: () => void,
	fn: (scope: DiagnosticScope) => MaybePromise<T>,
	usedGlobals: Partial<GenerationParameters>
): Promise<T> {
	const execution = context.run(node, async () => {
		try {
			return await runInDiagnosticScope(node.handle, () =>
				runWithGlobalsImpl(fn, usedGlobals, node.handle, node, false)
			)
		} finally {
			node.active = false
			expire()
		}
	})
	trackDiagnosticWork(execution, node)
	return execution
}

async function executeFallbackNode<T>(
	node: ScopeNode,
	expire: () => void,
	fn: (scope: DiagnosticScope) => MaybePromise<T>,
	usedGlobals: Partial<GenerationParameters>
): Promise<T> {
	const execution = (async () => {
		const previousEntry = fallbackCurrentEntry
		if (node.isGenerationEntry) fallbackCurrentEntry = node
		try {
			return await runInDiagnosticScope(node.handle, () =>
				runWithGlobalsImpl(fn, usedGlobals, node.handle, node, true)
			)
		} finally {
			node.active = false
			expire()
			if (fallbackCurrentEntry === node) fallbackCurrentEntry = previousEntry
		}
	})()
	trackDiagnosticWork(execution, node)
	return execution
}

/**
 * Ordinary free globals entry.
 *
 * Native hosts inherit the immediate ALS parent; a standalone root creates a
 * fresh diagnostic owner. Fallback captures the synchronous parent at
 * invocation, otherwise targets the stable generation entry; a standalone
 * root creates a fresh diagnostic owner and enters a generation entry.
 */
async function runScopedEntry<T>(
	fn: (scope: DiagnosticScope) => MaybePromise<T>,
	usedGlobals: Partial<GenerationParameters>,
	root: boolean
): Promise<T> {
	// Unbound withGlobalsRoot always enters as an independent root entry;
	// only ordinary public withGlobals participates in implicit nesting.
	// During sculpt module initialization a root override belongs to the
	// module's tracked owner so its diagnostics/notes remain file-wide rather
	// than being discarded with a fresh collector.
	const independentRoot = root && !isModuleInitializationActive()
	const syncParentAtEntry = independentRoot
		? undefined
		: fallbackSyncScopes[fallbackSyncScopes.length - 1]
	const stableEntryAtEntry = independentRoot ? undefined : fallbackCurrentEntry
	const context = await getScopeContext()
	if (context) {
		const parent = independentRoot ? undefined : nearestActiveScope(context.getStore())
		if (parent) {
			return parent.children.execute(async () => {
				assertParentAvailable(parent, parent.handle)
				const { node, expire } = makeScopeNode(parent, parent.handle)
				return executeNativeNode(context, node, expire, fn, usedGlobals)
			})
		}
		const outcome = await runDiagnosticRoot(async (rootHandle) =>
			globalUsage.execute(async () => {
				assertDiagnosticScopeActive(rootHandle)
				const { node, expire } = makeScopeNode(undefined, rootHandle)
				return executeNativeNode(context, node, expire, fn, usedGlobals)
			})
		)
		return outcome.value
	}
	const fallbackParent = syncParentAtEntry ?? stableEntryAtEntry
	if (fallbackParent) {
		return fallbackParent.children.execute(async () => {
			assertParentAvailable(fallbackParent, fallbackParent.handle)
			const { node, expire } = makeScopeNode(fallbackParent, fallbackParent.handle)
			return executeFallbackNode(node, expire, fn, usedGlobals)
		})
	}
	const outcome = await runDiagnosticRoot(async (rootHandle) =>
		globalUsage.execute(async () => {
			assertDiagnosticScopeActive(rootHandle)
			const { node, expire } = makeScopeNode(undefined, rootHandle)
			return executeFallbackNode(node, expire, fn, usedGlobals)
		})
	)
	return outcome.value
}

/**
 * Owner-bound globals entry for `DiagnosticScope.withGlobals*`. The exact
 * parent is the handle's generation node token (or a new generation entry for
 * a root handle). Never starts a new diagnostic root or reacquires the turn;
 * takes the parent node's child semaphore or `globalUsage` for an entry.
 */
async function runOwnedScoped<T>(
	parentHandle: DiagnosticScope,
	fn: (scope: DiagnosticScope) => MaybePromise<T>,
	usedGlobals: Partial<GenerationParameters>,
	_root: boolean
): Promise<T> {
	const token = diagnosticScopeToken(parentHandle) as ScopeNode | undefined
	assertDiagnosticScopeActive(parentHandle)
	const context = await getScopeContext()
	if (context) {
		const invoke = async () => {
			assertParentAvailable(token, parentHandle)
			const { node, expire } = makeScopeNode(token, parentHandle)
			return executeNativeNode(context, node, expire, fn, usedGlobals)
		}
		return token ? token.children.execute(invoke) : globalUsage.execute(invoke)
	}
	const invoke = async () => {
		assertParentAvailable(token, parentHandle)
		const { node, expire } = makeScopeNode(token, parentHandle)
		return executeFallbackNode(node, expire, fn, usedGlobals)
	}
	return token ? token.children.execute(invoke) : globalUsage.execute(invoke)
}

/** Internal owner-bound entry used by `DiagnosticScope.withGlobals*`. */
export function withGlobalsForDiagnosticScope<T>(
	parentHandle: DiagnosticScope,
	fn: (scope: DiagnosticScope) => MaybePromise<T>,
	usedGlobals: Partial<GenerationParameters>,
	root: boolean
): Promise<T> {
	return runOwnedScoped(parentHandle, fn, usedGlobals, root)
}

export function withGlobals<T>(
	fn: (scope: DiagnosticScope) => MaybePromise<T>,
	usedGlobals: Partial<GenerationParameters>
): Promise<T> {
	const promise = runScopedEntry(fn, usedGlobals, false)
	trackModuleInitWork(promise)
	return promise
}

/**
 * Root-scope entry for hosts that already own a serialized render scope.
 * Nested public `withGlobals` calls inside the callback run reentrantly in
 * browsers too, where no async-local context exists.
 */
export function withGlobalsRoot<T>(
	fn: (scope: DiagnosticScope) => MaybePromise<T>,
	usedGlobals: Partial<GenerationParameters>
): Promise<T> {
	const promise = runScopedEntry(fn, usedGlobals, true)
	trackModuleInitWork(promise)
	return promise
}

registerDiagnosticWorkOwnerProvider(currentDiagnosticOwnerNode)
