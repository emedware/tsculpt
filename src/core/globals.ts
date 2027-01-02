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
import {
	type GlobalParameterAddress,
	type GlobalParameterOverrides,
	type GlobalParameterReader,
	type ModuleGlobalValues,
	globalAddressKey,
	globalReadsChanged,
	globalReadsMatchCurrent,
	mergeModuleGlobalValues,
	parseGlobalAddressKey,
	readModuleGlobalValue,
	readerGlobalOverrides,
	registerGlobalParameters,
	setModuleGlobalValuesProvider,
	trackGlobalReads,
	validateModuleGlobalOverrides,
} from './module-globals'
import { MaybePromise } from './ts/async'
import { Semaphore } from './ts/semaphore'
import type { ParametersConfig } from './types/parameters'

export type { GlobalParameterAddress, ModuleGlobalValues } from './module-globals'

export const GENERATION_MODULE = 'tsculpt/generation'

/**
 * Built-in generation defaults. Module inputs are never passed as sculpt
 * arguments: operations read the registered globals from the active
 * evaluation (or declaration defaults outside managed evaluation).
 */
export const defaultGlobals = {
	/**
	 * The grain of the generated geometry.
	 * Curves are approximated by smallest straight lines bigger than this value.
	 * @default 0.5
	 */
	grain: 0.5,
	/**
	 * Maximum edge length for automatic sampling.
	 * @default 0
	 */
	maxEdgeLength: 0,
	/**
	 * Chordal deviation (sagitta) bound for tessellation.
	 * @default 0
	 */
	tolerance: 0,
	/**
	 * Maximum angle (radians) between adjacent facets/segments.
	 * @default 0
	 */
	angleTolerance: 0,
	/**
	 * Minimum sampled edge length.
	 * @default 0
	 */
	minEdgeLength: 0,
}

export type GenerationParameters = typeof defaultGlobals

export const globalsConfig: ParametersConfig = {
	grain: {
		default: defaultGlobals.grain,
		type: 'Exponential',
		args: [20],
		caption: 'Grain',
		help: 'The grain of the generated geometry. Curves are approximated by smallest straight lines bigger than this value.',
		group: 'Generation',
	},
	tolerance: {
		default: defaultGlobals.tolerance,
		type: 'Decimal',
		args: [0, 1],
		caption: 'Tolerance',
		help: 'Chordal deviation (sagitta) bound for tessellation. 0 disables the control.',
		group: 'Generation',
	},
	angleTolerance: {
		default: defaultGlobals.angleTolerance,
		type: 'Decimal',
		args: [0, 3.14],
		caption: 'Angle tolerance',
		help: 'Maximum angle (radians) between adjacent facets/segments. 0 disables the control.',
		group: 'Generation',
	},
	maxEdgeLength: {
		default: defaultGlobals.maxEdgeLength,
		type: 'Decimal',
		args: [0, 100],
		caption: 'Max edge length',
		help: 'Maximum edge length for automatic sampling. 0 disables the control.',
		group: 'Generation',
	},
	minEdgeLength: {
		default: defaultGlobals.minEdgeLength,
		type: 'Decimal',
		args: [0, 100],
		caption: 'Min edge length',
		help: 'Minimum sampled edge length. 0 disables the control.',
		group: 'Generation',
	},
}

const generationRegistration = registerGlobalParameters(GENERATION_MODULE, defaultGlobals, {
	fields: globalsConfig,
})

/** Typed readonly generation reader (evaluation-scoped). */
export const generation = generationRegistration

function usesLegacyGenerationShape(overrides: Record<string, unknown>): boolean {
	const keys = Object.keys(overrides)
	if (keys.length === 0) return false
	// Structured module overrides map module identities to field buckets
	// (plain objects). Legacy generation partials map bare field names to
	// scalar values. Module identities need not contain '/'.
	return keys.every((key) => {
		const value = overrides[key]
		return !(value && typeof value === 'object' && !Array.isArray(value))
	})
}

export type GlobalScopeOverrides = Partial<GenerationParameters> | ModuleGlobalValues

export function normalizeGlobalScopeOverrides(
	overrides: GlobalScopeOverrides | undefined
): ModuleGlobalValues {
	if (!overrides) return {}
	if (
		typeof overrides === 'object' &&
		'globals' in (overrides as Record<string, unknown>) &&
		typeof (overrides as { globals?: unknown }).globals === 'object'
	) {
		return (overrides as { globals: ModuleGlobalValues }).globals
	}
	const record = overrides as Record<string, unknown>
	if (usesLegacyGenerationShape(record)) {
		return { [GENERATION_MODULE]: record as Record<string, unknown> }
	}
	return record as ModuleGlobalValues
}

export function trackGenerationReads<T>(
	fn: () => MaybePromise<T>
): Promise<{ value: T; reads: Map<string, unknown> }> {
	return trackGlobalReads(fn)
}

export { trackGlobalReads }

/** True when any recorded read differs from the given (partial) generation parameters. */
export function generationReadsChanged(
	reads: ReadonlyMap<string, unknown>,
	parameters: Partial<GenerationParameters>,
	otherGlobals: ModuleGlobalValues = {}
): boolean {
	return globalReadsChanged(reads, {
		...otherGlobals,
		[GENERATION_MODULE]: {
			...(otherGlobals[GENERATION_MODULE] ?? {}),
			...parameters,
		},
	})
}

/** True when the current generation values still match every recorded read. */
export function generationReadsMatchCurrent(reads: ReadonlyMap<string, unknown>): boolean {
	return globalReadsMatchCurrent(reads)
}

export function globalReadKeysForModule(
	reads: ReadonlyMap<string, unknown> | readonly string[],
	module: string
): string[] {
	const out = new Set<string>()
	const entries = Symbol.iterator in Object(reads) ? reads : []
	for (const entry of entries as Iterable<string | [string, unknown]>) {
		const key = typeof entry === 'string' ? entry : entry[0]
		const address = parseGlobalAddressKey(key)
		if (address?.module === module) out.add(address.path.join('.'))
	}
	return [...out]
}

export function globalAddressValue(address: GlobalParameterAddress): unknown {
	return readModuleGlobalValue(address.module, address.path)
}

export { globalAddressKey }

// ---------------------------------------------------------------------------
// Evaluation-scoped diagnostics/nesting
// ---------------------------------------------------------------------------

const globalUsage = new Semaphore()
const syncGlobalsStack: ModuleGlobalValues[] = []

interface ScopeNode {
	parent: ScopeNode | undefined
	active: boolean
	children: Semaphore
	/** Callback-bound handle for this exact generation node. */
	handle: DiagnosticScope
	/** Stable generation entry node for ordinary post-await overrides. */
	generationEntry: ScopeNode
	isGenerationEntry: boolean
	/** Effective module-global overrides for this node. */
	moduleGlobals: ModuleGlobalValues
}

interface ScopeContext {
	getStore(): ScopeNode | undefined
	run<T>(store: ScopeNode, fn: () => T): T
}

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

function currentDiagnosticOwnerNode(): ScopeNode | undefined {
	if ((globalThis as any).__TSCULPT_FORCE_GLOBALS_FALLBACK__ || loadedScopeContext === null) {
		return fallbackSettingsOwner
	}
	if (loadedScopeContext) {
		return nearestActiveScope(loadedScopeContext.getStore())
	}
	return undefined
}

let testGenerationOverrides: ModuleGlobalValues = {}

function currentModuleGlobalsForRead(): ModuleGlobalValues | undefined {
	let merged: ModuleGlobalValues | undefined = testGenerationOverrides
	const nodeGlobals = currentDiagnosticOwnerNode()?.moduleGlobals
	if (nodeGlobals) merged = merged ? mergeModuleGlobalValues(merged, nodeGlobals) : nodeGlobals
	for (const layer of syncGlobalsStack)
		merged = merged ? mergeModuleGlobalValues(merged, layer) : layer
	return merged
}

/** Test-only helper: merge generation overrides outside managed evaluation scopes. */
export function setGenerationForTests(values: Partial<GenerationParameters>): void {
	const validated = validateModuleGlobalOverrides({
		[GENERATION_MODULE]: values as Record<string, unknown>,
	})
	testGenerationOverrides = mergeModuleGlobalValues(testGenerationOverrides, validated)
}

export function resetGenerationForTests(): void {
	testGenerationOverrides = {}
}

setModuleGlobalValuesProvider(currentModuleGlobalsForRead)

function nearestActiveScope(scope: ScopeNode | undefined): ScopeNode | undefined {
	let current = scope
	while (current) {
		if (current.active) return current
		current = current.parent
	}
	return undefined
}

const fallbackSyncScopes: ScopeNode[] = []
let fallbackCurrentEntry: ScopeNode | undefined
let fallbackSettingsOwner: ScopeNode | undefined

async function runWithGlobalsImpl<T>(
	fn: (scope: DiagnosticScope) => MaybePromise<T>,
	handle: DiagnosticScope,
	drainNode: ScopeNode,
	fallbackSync: boolean
): Promise<T> {
	const previousOwner = fallbackSettingsOwner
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
		try {
			await drainDiagnosticWorkForNode(drainNode)
		} finally {
			if (fallbackSync) fallbackSettingsOwner = previousOwner
		}
	}
}

function makeScopeNode(
	parentNode: ScopeNode | undefined,
	parentHandle: DiagnosticScope,
	overrides: ModuleGlobalValues
): { node: ScopeNode; expire: () => void } {
	const moduleGlobals: ModuleGlobalValues = parentNode
		? mergeModuleGlobalValues(parentNode.moduleGlobals, overrides)
		: { ...overrides }
	const node: ScopeNode = {
		parent: parentNode,
		active: true,
		children: new Semaphore(),
		handle: undefined as unknown as DiagnosticScope,
		generationEntry: undefined as unknown as ScopeNode,
		isGenerationEntry: parentNode === undefined,
		moduleGlobals,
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
	fn: (scope: DiagnosticScope) => MaybePromise<T>
): Promise<T> {
	const execution = context.run(node, async () => {
		try {
			return await runInDiagnosticScope(node.handle, () =>
				runWithGlobalsImpl(fn, node.handle, node, false)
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
	fn: (scope: DiagnosticScope) => MaybePromise<T>
): Promise<T> {
	const execution = (async () => {
		const previousEntry = fallbackCurrentEntry
		if (node.isGenerationEntry) fallbackCurrentEntry = node
		try {
			return await runInDiagnosticScope(node.handle, () =>
				runWithGlobalsImpl(fn, node.handle, node, true)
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

async function runScopedEntry<T>(
	fn: (scope: DiagnosticScope) => MaybePromise<T>,
	usedGlobals: ModuleGlobalValues,
	root: boolean
): Promise<T> {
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
				const { node, expire } = makeScopeNode(parent, parent.handle, usedGlobals)
				return executeNativeNode(context, node, expire, fn)
			})
		}
		const outcome = await runDiagnosticRoot(async (rootHandle) =>
			globalUsage.execute(async () => {
				assertDiagnosticScopeActive(rootHandle)
				const { node, expire } = makeScopeNode(undefined, rootHandle, usedGlobals)
				return executeNativeNode(context, node, expire, fn)
			})
		)
		return outcome.value
	}
	const fallbackParent = syncParentAtEntry ?? stableEntryAtEntry
	if (fallbackParent) {
		return fallbackParent.children.execute(async () => {
			assertParentAvailable(fallbackParent, fallbackParent.handle)
			const { node, expire } = makeScopeNode(fallbackParent, fallbackParent.handle, usedGlobals)
			return executeFallbackNode(node, expire, fn)
		})
	}
	const outcome = await runDiagnosticRoot(async (rootHandle) =>
		globalUsage.execute(async () => {
			assertDiagnosticScopeActive(rootHandle)
			const { node, expire } = makeScopeNode(undefined, rootHandle, usedGlobals)
			return executeFallbackNode(node, expire, fn)
		})
	)
	return outcome.value
}

async function runOwnedScoped<T>(
	parentHandle: DiagnosticScope,
	fn: (scope: DiagnosticScope) => MaybePromise<T>,
	usedGlobals: ModuleGlobalValues,
	_root: boolean
): Promise<T> {
	const token = diagnosticScopeToken(parentHandle) as ScopeNode | undefined
	assertDiagnosticScopeActive(parentHandle)
	const context = await getScopeContext()
	if (context) {
		const invoke = async () => {
			assertParentAvailable(token, parentHandle)
			const { node, expire } = makeScopeNode(token, parentHandle, usedGlobals)
			return executeNativeNode(context, node, expire, fn)
		}
		return token ? token.children.execute(invoke) : globalUsage.execute(invoke)
	}
	const invoke = async () => {
		assertParentAvailable(token, parentHandle)
		const { node, expire } = makeScopeNode(token, parentHandle, usedGlobals)
		return executeFallbackNode(node, expire, fn)
	}
	return token ? token.children.execute(invoke) : globalUsage.execute(invoke)
}

export interface GlobalScopeOptions {
	/** Explicit entry-local module descriptors used for validation instead of the process registry. */
	moduleConfigs?: Record<
		string,
		ParametersConfig | { fields: ParametersConfig | Record<string, unknown> }
	>
	/** Defer unknown-module errors until the host can supply module metadata (worker import path). */
	allowUnknownModule?: boolean
}

function prepareOverrides(
	overrides: GlobalScopeOverrides | undefined,
	options?: GlobalScopeOptions
): ModuleGlobalValues {
	return validateModuleGlobalOverrides(normalizeGlobalScopeOverrides(overrides), {
		moduleConfigs: options?.moduleConfigs,
		allowUnknownModule: options?.allowUnknownModule,
	})
}

/** Internal owner-bound entry used by `DiagnosticScope.withGlobals*`. */
export function withGlobalsForDiagnosticScope<T>(
	parentHandle: DiagnosticScope,
	fn: (scope: DiagnosticScope) => MaybePromise<T>,
	usedGlobals: GlobalScopeOverrides,
	root: boolean,
	options?: GlobalScopeOptions
): Promise<T> {
	const normalized = prepareOverrides(usedGlobals, options)
	return runOwnedScoped(parentHandle, fn, normalized, root)
}

export function withGlobals<T>(
	fn: (scope: DiagnosticScope) => MaybePromise<T>,
	usedGlobals: GlobalScopeOverrides,
	options?: GlobalScopeOptions
): Promise<T> {
	let promise: Promise<T>
	try {
		const normalized = prepareOverrides(usedGlobals, options)
		promise = runScopedEntry(fn, normalized, false)
	} catch (error) {
		promise = Promise.reject(error)
	}
	trackModuleInitWork(promise)
	return promise
}

export function withGlobalsRoot<T>(
	fn: (scope: DiagnosticScope) => MaybePromise<T>,
	usedGlobals: GlobalScopeOverrides,
	options?: GlobalScopeOptions
): Promise<T> {
	let promise: Promise<T>
	try {
		const normalized = prepareOverrides(usedGlobals, options)
		promise = runScopedEntry(fn, normalized, true)
	} catch (error) {
		promise = Promise.reject(error)
	}
	trackModuleInitWork(promise)
	return promise
}

/** Typed explicit scope for one registered module. Nest scopes to override more modules. */
export function withGlobalParameters<R extends GlobalParameterReader<any>, T>(
	reader: R,
	overrides: GlobalParameterOverrides<R>,
	fn: (scope: DiagnosticScope) => MaybePromise<T>
): Promise<T> {
	return withGlobals(fn, readerGlobalOverrides(reader, overrides))
}

/** Synchronous scope for direct callers; restored in finally. */
export function withGlobalParametersSync<R extends GlobalParameterReader<any>, T>(
	reader: R,
	overrides: GlobalParameterOverrides<R>,
	fn: () => T
): T {
	const validated = validateModuleGlobalOverrides(readerGlobalOverrides(reader, overrides))
	syncGlobalsStack.push(validated)
	try {
		return fn()
	} finally {
		syncGlobalsStack.pop()
	}
}

/** Independent root scope, without inheriting an outer evaluation's values. */
export function withGlobalParametersRoot<R extends GlobalParameterReader<any>, T>(
	reader: R,
	overrides: GlobalParameterOverrides<R>,
	fn: (scope: DiagnosticScope) => MaybePromise<T>
): Promise<T> {
	return withGlobalsRoot(fn, readerGlobalOverrides(reader, overrides))
}

registerDiagnosticWorkOwnerProvider(currentDiagnosticOwnerNode)
