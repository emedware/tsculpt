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
 * finish out of order cannot pop each other's collector. Top-level
 * `withGlobals` scopes additionally serialize preview renders; a scope
 * nested in the active async execution merges into the enclosing scope
 * instead of re-acquiring that serialization (see `runScoped` below).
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
function getScopeContext(): Promise<ScopeContext | null> {
	if ((globalThis as any).__TSCULPT_FORCE_GLOBALS_FALLBACK__) return Promise.resolve(null)
	if (!scopeContextPromise) {
		scopeContextPromise = (async () => {
			if (typeof process === 'undefined' || !process.versions?.node) return null
			try {
				const { AsyncLocalStorage } = await import('node:async_hooks')
				return new AsyncLocalStorage<ScopeNode>() as ScopeContext
			} catch {
				return null
			}
		})()
	}
	return scopeContextPromise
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
 * Browser fallback scope tracking. Without async-local context, nested scopes
 * entered synchronously from an executing callback attach to that callback's
 * scope node; scopes entered after an await attach to the active top-level
 * root/public scope (there is at most one because top-level scopes hold
 * `globalUsage`). Nested scopes serialize through their parent's child
 * semaphore (the parent itself does not hold it), so simultaneous and delayed
 * nested siblings under the same top-level scope cannot mutate the shared
 * globals concurrently. Root and independent top-level host renders still
 * acquire `globalUsage`. Limitations: a browser fallback cannot identify the
 * async chain of a scope entered after an await, so deeper nesting entered
 * after an await is not supported (it attaches to the top-level scope), and
 * an independent public scope started while a root or public scope is active
 * is treated as nested. Hosts must start independent work through
 * `withGlobalsRoot` (root renders still queue on `globalUsage`) or serialize
 * public scopes outside `withGlobals`.
 */
let fallbackRootDepth = 0
let fallbackPublicDepth = 0
let fallbackTopScope: ScopeNode | undefined
const fallbackSyncScopes: ScopeNode[] = []

function fallbackParentNode(): ScopeNode | undefined {
	return fallbackSyncScopes[fallbackSyncScopes.length - 1] ?? fallbackTopScope
}

async function runWithGlobals<T>(
	fn: () => MaybePromise<T>,
	usedGlobals: Partial<GenerationParameters>,
	fallbackScope?: ScopeNode
): Promise<T> {
	const previousGlobals = { ...generation }
	useGlobals(usedGlobals)
	try {
		// Mark the synchronous invocation segment so fallback can recognize
		// scopes entered directly from an executing callback (including
		// nested scopes whose parent is on the synchronous call stack).
		if (fallbackScope) fallbackSyncScopes.push(fallbackScope)
		let result: MaybePromise<T>
		try {
			result = fn()
		} finally {
			if (fallbackScope) fallbackSyncScopes.pop()
		}
		return await result
	} finally {
		replaceGlobals(previousGlobals)
	}
}

/**
 * Top-level scopes acquire `globalUsage`, so independent concurrent scopes
 * are serialized and each restores the globals just as it found them. A
 * truly nested scope (the same async execution chain already inside a
 * `withGlobals` call, e.g. a sculpt's own scope inside the preview worker's
 * render scope) merges its overrides over the enclosing scope for its
 * duration and restores them on exit instead of deadlocking on that
 * semaphore. Nested scopes under the same active parent serialize through
 * that parent's child semaphore (the parent itself does not hold it), so
 * concurrent nested siblings cannot mutate the shared globals at the same
 * time. An inactive scope token (for example a detached callback that runs
 * after its scope completed) is skipped, so it re-enters as top-level and
 * queues on `globalUsage` instead of bypassing it.
 *
 * The generation-read collectors above are untouched either way, so nested
 * reads are attributed to every active collector with the nested (effective)
 * values.
 */
async function runScoped<T>(
	fn: () => MaybePromise<T>,
	usedGlobals: Partial<GenerationParameters>,
	root: boolean
): Promise<T> {
	const fallbackNestedAtEntry =
		!root && (fallbackSyncScopes.length > 0 || fallbackRootDepth > 0 || fallbackPublicDepth > 0)
	const fallbackParentAtEntry = fallbackNestedAtEntry ? fallbackParentNode() : undefined
	const context = await getScopeContext()
	if (context) {
		const parent = nearestActiveScope(context.getStore())
		const execute = () => {
			const scope: ScopeNode = { parent, active: true, children: new Semaphore() }
			const body = async () => {
				try {
					return await runWithGlobals(fn, usedGlobals)
				} finally {
					scope.active = false
				}
			}
			return context.run(scope, body)
		}
		return parent ? parent.children.execute(execute) : globalUsage.execute(execute)
	}
	const scope: ScopeNode = {
		parent: fallbackParentAtEntry,
		active: true,
		children: new Semaphore(),
	}
	const execute = async () => {
		if (fallbackParentAtEntry) {
			fallbackPublicDepth++
		} else {
			fallbackTopScope = scope
			if (root) fallbackRootDepth++
			else fallbackPublicDepth++
		}
		try {
			return await runWithGlobals(fn, usedGlobals, scope)
		} finally {
			scope.active = false
			if (fallbackParentAtEntry) {
				fallbackPublicDepth--
			} else {
				if (root) fallbackRootDepth--
				else fallbackPublicDepth--
				if (fallbackTopScope === scope) fallbackTopScope = undefined
			}
		}
	}
	if (fallbackParentAtEntry) return fallbackParentAtEntry.children.execute(execute)
	return globalUsage.execute(execute)
}

export function withGlobals<T>(
	fn: () => MaybePromise<T>,
	usedGlobals: Partial<GenerationParameters>
): Promise<T> {
	return runScoped(fn, usedGlobals, false)
}

/**
 * Internal root-scope entry for hosts that already own a serialized render
 * scope (the preview worker). Nested public `withGlobals` calls inside the
 * callback run reentrantly in browsers too, where no async-local context
 * exists.
 */
export function withGlobalsRoot<T>(
	fn: () => MaybePromise<T>,
	usedGlobals: Partial<GenerationParameters>
): Promise<T> {
	return runScoped(fn, usedGlobals, true)
}
