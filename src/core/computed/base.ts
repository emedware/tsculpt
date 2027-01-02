import {
	type DiagnosticCaptureFrame,
	captureDiagnostics,
	currentDiagnosticSink,
	joinDiagnosticCapture,
	replayDiagnostics,
	trackDiagnosticWork,
} from '../diagnostics'
import {
	generationReadsChanged,
	generationReadsMatchCurrent,
	trackGenerationReads,
} from '../globals'
import type { GenerationParameters } from '../globals'
import { type ModuleGlobalValues, globalReadsChanged } from '../module-globals'
import {
	Matrix,
	Matrix2,
	Matrix3,
	Matrix4,
	Vector,
	Vector2,
	Vector3,
	Vector4,
} from '../types/bunches'
import type { Computable, Computation, Computed, InvalidationListener, MaybeAsync } from './types'

export interface ComputationOptions {
	/**
	 * Explicit eligibility for cross-parameter preview reuse. Only built-in
	 * computations whose result is a function of their resolved inputs and
	 * the generation values they read should opt in; arbitrary user
	 * functions may close over mutable state that read tracking cannot see,
	 * so they are re-evaluated conservatively on parameter changes.
	 */
	previewEligible?: boolean
	/**
	 * Internal: synchronous fingerprint of the direct inputs, captured at
	 * run/settle time and re-checked on reuse. Mutable plain inputs (e.g. a
	 * spec object mutated between renders) change the fingerprint and defeat
	 * snapshot/cache reuse instead of going stale. It MUST be synchronous
	 * and side-effect free: it must never resolve dependency computations,
	 * since validation runs inside compute() and may be invoked re-entrantly
	 * from dependency listeners.
	 */
	previewInputKey?: () => string
	/**
	 * Internal: reconciles a pre-run input key captured while bare promise
	 * inputs were still pending with the resolution-time fingerprint recorded
	 * by resolveInputs, so ordinary promise resolution is not mistaken for a
	 * mid-run input mutation while real mutations are still detected.
	 */
	previewReconcileInputKey?: (beforeKey: string) => string
}

/** Bounded per-node snapshot cache for slider back-and-forth sequences. */
const MAX_PREVIEW_SNAPSHOTS = 8

interface PreviewSnapshot<T> {
	readonly key: string
	readonly reads: ReadonlyMap<string, unknown>
	readonly dependencyVersions: readonly number[]
	readonly inputKey: string | undefined
	readonly epoch: number
	readonly value: T
	readonly diagnostics: readonly import('../diagnostics').ModelDiagnostic[]
}

function snapshotKeyOf(
	reads: ReadonlyMap<string, unknown>,
	inputKey: string | undefined,
	dependencyVersions: readonly number[]
): string {
	const readEntries = Array.from(reads.entries())
		.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
		.map(([key, value]) => [key, typeof value, String(value)])
	// Structured array: JSON escaping keeps reads/inputKey/dependency
	// segments distinct even when an input string contains delimiters.
	return JSON.stringify([readEntries, inputKey ?? null, dependencyVersions])
}

/**
 * Bumped on module reload / backend re-registration. Snapshots taken under
 * an older epoch are never restored, so stale geometry from a previous
 * module or backend cannot leak into a later render.
 */
let previewCacheEpoch = 0
export function invalidatePreviewCache(): void {
	previewCacheEpoch += 1
}

/**
 * Structured fingerprint segment. Segments are JSON-serialized together, so
 * arbitrary user strings can never alias an internal marker (such as an
 * opaque token) and no regex rewriting is ever applied to user data.
 */
type FingerprintSegment = readonly unknown[]

let opaqueInputNonce = 0
const resolvedIdentityIds = new WeakMap<object, number>()
let nextResolvedIdentityId = 1
/**
 * Resolved value of bare PromiseLike inputs, recorded by resolveInputs. A
 * promise resolves once, so re-fingerprinting the resolved value on later
 * captures detects mutation of plain resolved objects without awaiting the
 * promise or invoking any computation.
 */
const resolvedPromiseValues = new WeakMap<object, unknown>()
/**
 * Fingerprint of a bare PromiseLike input's resolved value captured at the
 * moment resolveInputs observed it. Used to reconcile a run's pending pre-key
 * against its post-key: a plain resolved value mutated later during the run
 * fingerprints differently, while an unchanged one matches.
 */
const resolvedPromiseFingerprints = new WeakMap<object, FingerprintSegment>()

const safeVectorPrototypes = new Set<object>([
	Vector.prototype,
	Vector2.prototype,
	Vector3.prototype,
	Vector4.prototype,
])
const safeArraySubclassPrototypes = new Set<object>([
	...safeVectorPrototypes,
	Matrix.prototype,
	Matrix2.prototype,
	Matrix3.prototype,
	Matrix4.prototype,
])
const safeVectorCachedProps = new Set(['size', 'normalized'])

function identityId(value: object | Function): number {
	const existing = resolvedIdentityIds.get(value as object)
	if (existing !== undefined) return existing
	const id = nextResolvedIdentityId++
	resolvedIdentityIds.set(value as object, id)
	return id
}

/**
 * Fresh opaque token: a new nonce on every capture, so it never matches a
 * later capture. Opaque inputs (custom class instances, functions, symbols,
 * cycles) cannot be proven unchanged, so reuse is defeated and the node is
 * evaluated afresh rather than serving stale state.
 */
function opaqueFingerprint(): FingerprintSegment {
	return ['opaque', ++opaqueInputNonce]
}

function isTruePlainObject(value: object): boolean {
	const prototype = Object.getPrototypeOf(value)
	if (prototype !== Object.prototype && prototype !== null) return false
	if (Object.getOwnPropertySymbols(value).length > 0) return false
	// Non-enumerable own properties are invisible to Object.keys: opaque.
	if (Object.getOwnPropertyNames(value).length !== Object.keys(value).length) return false
	return true
}

/** True when the object has no symbols and no own names outside `allowed`. */
function hasOnlyOwnProperties(value: object, allowed: readonly string[]): boolean {
	if (Object.getOwnPropertySymbols(value).length > 0) return false
	return Object.getOwnPropertyNames(value).every((name) => allowed.includes(name))
}

function numberKey(value: number): string {
	if (Object.is(value, -0)) return '-0'
	return String(value)
}

function scalarFingerprint(value: unknown): FingerprintSegment {
	if (value === null) return ['null']
	switch (typeof value) {
		case 'undefined':
			return ['undefined']
		case 'boolean':
			return ['boolean', value]
		case 'number':
			return ['number', numberKey(value)]
		case 'string':
			return ['string', value]
		case 'bigint':
			return ['bigint', value.toString()]
		default:
			return opaqueFingerprint()
	}
}

/**
 * Structured key for true plain data (primitives, arrays, plain objects with
 * Object.prototype/null prototype and no own symbols), with content keys for
 * Map/Set/RegExp/Date and the built-in Vector/Matrix array subclasses.
 * Everything else — arbitrary array/class subclasses (including private-field
 * classes whose Object.keys is empty and custom arrays with hidden state),
 * functions, symbols, cycles, oversized graphs — gets a fresh opaque segment
 * that never matches a later capture, so reuse is defeated instead of
 * silently treating a mutated opaque input as unchanged.
 */
function plainFingerprint(
	value: unknown,
	seen: Set<object>,
	budget: { remaining: number } = { remaining: 500 }
): FingerprintSegment {
	if (value === null) return scalarFingerprint(value)
	const valueType = typeof value
	if (valueType !== 'object' && valueType !== 'function') return scalarFingerprint(value)
	if (valueType === 'function') return opaqueFingerprint()
	const object = value as object
	if (seen.has(object) || budget.remaining-- <= 0) return opaqueFingerprint()
	seen.add(object)
	try {
		if (Array.isArray(object)) {
			const prototype = Object.getPrototypeOf(object)
			const isSafeSubclass = safeArraySubclassPrototypes.has(prototype)
			if (prototype !== Array.prototype && !isSafeSubclass) return opaqueFingerprint()
			if (Object.getOwnPropertySymbols(object).length > 0) return opaqueFingerprint()
			const isCanonicalIndex = (name: string) => /^(0|[1-9]\d*)$/.test(name)
			// Reject hidden/non-index own properties and non-enumerable or
			// accessor indices, mirroring the true-plain-object rules. Only
			// exact built-in Vector/Matrix instances may carry their known
			// cached getter properties; arbitrary subclasses are opaque
			// because they can hold private/hidden state.
			for (const name of Object.getOwnPropertyNames(object)) {
				if (name === 'length') continue
				if (isCanonicalIndex(name) && Number(name) < object.length) continue
				if (
					isSafeSubclass &&
					safeVectorPrototypes.has(prototype) &&
					safeVectorCachedProps.has(name)
				) {
					// @cached defines a non-enumerable, non-writable,
					// non-configurable data property. Any other own shape (e.g.
					// a mutable custom `size`) is hidden state: opaque.
					const descriptor = Object.getOwnPropertyDescriptor(object, name)
					if (
						descriptor &&
						'value' in descriptor &&
						descriptor.enumerable === false &&
						descriptor.writable === false &&
						descriptor.configurable === false
					) {
						continue
					}
				}
				return opaqueFingerprint()
			}
			const entries: FingerprintSegment[] = []
			for (let index = 0; index < object.length; index += 1) {
				if (!Object.prototype.hasOwnProperty.call(object, index)) {
					entries.push(['hole'])
					continue
				}
				const descriptor = Object.getOwnPropertyDescriptor(object, index)
				if (!descriptor || !descriptor.enumerable || !('value' in descriptor)) {
					return opaqueFingerprint()
				}
				entries.push(plainFingerprint(descriptor.value, seen, budget))
			}
			return ['array', entries]
		}
		if (object instanceof Map) {
			if (Object.getPrototypeOf(object) !== Map.prototype || !hasOnlyOwnProperties(object, []))
				return opaqueFingerprint()
			const entries = Array.from(object.entries()).map(([key, entry]) => [
				plainFingerprint(key, seen, budget),
				plainFingerprint(entry, seen, budget),
			])
			return ['map', entries]
		}
		if (object instanceof Set) {
			if (Object.getPrototypeOf(object) !== Set.prototype || !hasOnlyOwnProperties(object, []))
				return opaqueFingerprint()
			return [
				'set',
				Array.from(object.values()).map((entry) => plainFingerprint(entry, seen, budget)),
			]
		}
		if (object instanceof RegExp) {
			if (
				Object.getPrototypeOf(object) !== RegExp.prototype ||
				!hasOnlyOwnProperties(object, ['lastIndex'])
			)
				return opaqueFingerprint()
			return ['regexp', object.source, object.flags, object.lastIndex]
		}
		if (object instanceof Date) {
			if (Object.getPrototypeOf(object) !== Date.prototype || !hasOnlyOwnProperties(object, []))
				return opaqueFingerprint()
			return ['date', numberKey(object.getTime())]
		}
		if (!isTruePlainObject(object)) return opaqueFingerprint()
		const entries = Object.keys(object as Record<string, unknown>)
			.sort()
			.map((key) => [key, plainFingerprint((object as Record<string, unknown>)[key], seen, budget)])
		return ['object', entries]
	} finally {
		seen.delete(object)
	}
}

function inputFingerprint(input: unknown, index: number): FingerprintSegment {
	if (isComputation(input)) {
		// Dependency value identity is irrelevant here: dependency versions
		// are recorded separately and the dependency validates its own plain
		// inputs. Never resolve/invoke the dependency from a fingerprint.
		if (!runtimeComputationOf(input)) {
			// A non-runtime computation has no validated input/version state we
			// can inspect, so treat it conservatively as opaque.
			return opaqueFingerprint()
		}
		return ['dependency', identityId(input)]
	}
	if (isPromiseLike(input)) {
		if (typeof input === 'object' || typeof input === 'function') {
			if (resolvedPromiseValues.has(input as object)) {
				return ['promise', plainFingerprint(resolvedPromiseValues.get(input as object), new Set())]
			}
		}
		// Not resolved yet: stable pending marker tied to this input slot.
		// At settle it is reconciled against the resolution-time fingerprint
		// instead of comparing a pre-resolution nonce to the resolved content.
		return ['promisePending', index]
	}
	return plainFingerprint(input, new Set())
}

function fingerprintInputs(inputs: readonly unknown[]): string {
	return JSON.stringify(inputs.map((input, index) => inputFingerprint(input, index)))
}

function reconcilePromiseInputKey(beforeKey: string, inputs: readonly unknown[]): string {
	let segments: unknown
	try {
		segments = JSON.parse(beforeKey)
	} catch {
		return beforeKey
	}
	if (!Array.isArray(segments)) return beforeKey
	let changed = false
	const reconciled = segments.map((segment: unknown) => {
		if (
			Array.isArray(segment) &&
			segment.length === 2 &&
			segment[0] === 'promisePending' &&
			typeof segment[1] === 'number'
		) {
			const input = inputs[segment[1]]
			if ((typeof input === 'object' && input !== null) || typeof input === 'function') {
				const fingerprint = resolvedPromiseFingerprints.get(input as object)
				if (fingerprint !== undefined) {
					changed = true
					return ['promise', fingerprint]
				}
			}
		}
		return segment
	})
	return changed ? JSON.stringify(reconciled) : beforeKey
}

/** Internal input-fingerprinting callbacks for a computation's direct inputs. */
export function previewInputKeyCallbacks(inputs: readonly unknown[]): {
	previewInputKey: () => string
	previewReconcileInputKey: (beforeKey: string) => string
} {
	return {
		previewInputKey: () => fingerprintInputs(inputs),
		previewReconcileInputKey: (beforeKey) => reconcilePromiseInputKey(beforeKey, inputs),
	}
}

function fallbackInputKey(): string {
	return JSON.stringify([opaqueFingerprint()])
}

const computedFacadeMarker = Symbol('computedFacadeMarker')
const forbiddenSyntheticMethods = new Set(['then', 'catch', 'finally'])

export interface ComputedProxyOptions {
	getMethod?: (property: string) => ((...args: readonly unknown[]) => unknown) | undefined
}

export function isPromiseLike<T>(value: unknown): value is PromiseLike<T> {
	return (
		(typeof value === 'object' || typeof value === 'function') &&
		value !== null &&
		'then' in value &&
		typeof value.then === 'function'
	)
}

function uniqueComputations(
	dependencies: readonly Computation<unknown>[]
): readonly Computation<unknown>[] {
	return Array.from(new Set(dependencies))
}

export function isComputation(value: unknown): value is Computation<unknown> {
	return (
		typeof value === 'object' &&
		value !== null &&
		'compute' in value &&
		'invalidate' in value &&
		'onInvalidate' in value &&
		typeof value.compute === 'function' &&
		typeof value.invalidate === 'function' &&
		typeof value.onInvalidate === 'function'
	)
}

export function isComputed(value: unknown): value is Computed<unknown> {
	return (
		isComputation(value) &&
		(typeof value === 'object' || typeof value === 'function') &&
		value !== null &&
		computedFacadeMarker in value
	)
}

export function resolveComputable<T>(value: Computable<T>): Promise<Awaited<T>> {
	if (isComputation(value)) {
		return value.compute() as Promise<Awaited<T>>
	}

	return Promise.resolve(value) as Promise<Awaited<T>>
}

export async function resolveInputs(inputs: readonly unknown[]): Promise<readonly unknown[]> {
	// Sequential on purpose: generation-read tracking attributes reads to the
	// innermost active collector, which is only sound when sibling
	// computations do not interleave. Geometry computers are mostly
	// synchronous CPU work, so this costs little parallelism while keeping
	// attribution (and therefore selective reuse) correct.

	const resolved: unknown[] = []
	for (const input of inputs) {
		if (isComputation(input)) {
			resolved.push(await resolveComputable(input))
		} else if (isPromiseLike(input)) {
			const value = await resolveComputable(input)
			if (typeof input === 'object' || typeof input === 'function') {
				resolvedPromiseValues.set(input as object, value)
				resolvedPromiseFingerprints.set(input as object, plainFingerprint(value, new Set()))
			}
			resolved.push(value)
		} else {
			resolved.push(input)
		}
	}
	return resolved
}

export function collectComputations(inputs: readonly unknown[]): readonly Computation<unknown>[] {
	const dependencies: Computation<unknown>[] = []

	for (const input of inputs) {
		if (isComputation(input)) {
			dependencies.push(input)
		}
	}

	return uniqueComputations(dependencies)
}

function dependenciesOf(computation: Computation<unknown>): readonly Computation<unknown>[] {
	const dependencies = Reflect.get(computation, 'dependencies')
	return Array.isArray(dependencies) ? (dependencies as readonly Computation<unknown>[]) : []
}

/**
 * Invalidate a computation and every computation it depends on.
 *
 * Invalidating a node clears its own cache and notifies dependents, but leaves
 * its inputs cached. That is right when a node's own inputs changed, yet wrong
 * when an external value the whole chain reads implicitly (such as the
 * `generation` globals) changed: cached leaves would keep returning values
 * computed from the previous input. Walking the dependency edges clears the
 * whole chain so the next compute re-reads the new external input.
 */
export function invalidateComputations(root: Computation<unknown>): void {
	const seen = new Set<Computation<unknown>>()
	const visit = (node: Computation<unknown>) => {
		if (seen.has(node)) return
		seen.add(node)
		for (const dependency of dependenciesOf(node)) visit(dependency)
	}
	visit(root)
	for (const node of seen) node.invalidate()
}

/** The underlying runtime computation, unwrapping computed facades. */
export function runtimeComputationOf(
	node: Computation<unknown>
): RuntimeComputation<unknown> | undefined {
	if (node instanceof RuntimeComputation) return node
	const inner = Reflect.get(node, 'computation') as Computation<unknown> | undefined
	if (inner && inner !== node) return runtimeComputationOf(inner)
	return undefined
}

function computationVersionOf(node: Computation<unknown>): number {
	const runtime = runtimeComputationOf(node)
	return runtime ? runtime.previewVersion : -1
}

/**
 * Parameter-driven selective invalidation (preview path).
 *
 * Walks the reachable dependency tree and invalidates only nodes whose
 * recorded generation reads changed under `parameters`, plus ineligible
 * (opaque) nodes conservatively. Eligible nodes whose reads are unchanged
 * keep their cached result; invalidating a dependency still notifies its
 * dependents through the normal subscription path, so a parent of a changed
 * branch recomputes while an unchanged sibling branch is reused. Explicit
 * `invalidateComputations(root)` keeps its blanket semantics.
 */
export function invalidateComputationsForGlobalValues(
	root: Computation<unknown>,
	globals: ModuleGlobalValues
): void {
	const seen = new Set<Computation<unknown>>()
	const visit = (node: Computation<unknown>) => {
		if (seen.has(node)) return
		seen.add(node)
		for (const dependency of dependenciesOf(node)) visit(dependency)
	}
	visit(root)
	for (const node of seen) {
		const runtime = runtimeComputationOf(node)
		if (!runtime) {
			node.invalidate()
			continue
		}
		if (!runtime.previewHasCache) {
			if (runtime.previewPending) runtime.invalidateForParameters()
			continue
		}
		const reads = runtime.previewReads
		if (reads) {
			if (globalReadsChanged(reads, globals) || !runtime.previewEligible)
				runtime.invalidateForParameters()
		} else if (!runtime.previewEligible) runtime.invalidateForParameters()
	}
}

export function invalidateComputationsForParameters(
	root: Computation<unknown>,
	parameters: Partial<GenerationParameters>
): void {
	const seen = new Set<Computation<unknown>>()
	const visit = (node: Computation<unknown>) => {
		if (seen.has(node)) return
		seen.add(node)
		for (const dependency of dependenciesOf(node)) visit(dependency)
	}
	visit(root)

	for (const node of seen) {
		const runtime = runtimeComputationOf(node)
		// Facade wrappers delegate to their runtime computation; nodes we
		// cannot inspect have no safe reuse information.
		if (!runtime) {
			node.invalidate()
			continue
		}
		if (!runtime.previewHasCache) {
			// A pending promise is not a reusable cache entry: its reads are
			// not yet recorded, so no reuse decision can be based on it.
			// Invalidate (retaining snapshots) so its result is not cached;
			// the pending caller still receives its own outcome.
			if (runtime.previewPending) runtime.invalidateForParameters()
			continue
		}
		const reads = runtime.previewReads
		if (reads) {
			const changed = generationReadsChanged(reads, parameters)
			// Ineligible nodes may close over untracked mutable state, so an
			// unchanged read set is not enough to reuse them on a parameter
			// change. Eligible nodes are pure in (resolved inputs, reads).
			// Parameter-driven invalidation retains snapshots for slider
			// back-and-forth reuse; explicit invalidate() drops them.
			if (changed || !runtime.previewEligible) runtime.invalidateForParameters()
		} else if (!runtime.previewEligible) {
			// No recorded reads and no explicit eligibility: opaque input.
			runtime.invalidateForParameters()
		}
		// Eligible with no direct reads: freshness is governed by its
		// dependencies, whose own invalidation notifies this node.
	}
}

function createComputedProxy<T>(
	target: ComputedValue<T>,
	options: ComputedProxyOptions
): Computed<T> {
	const methodCache = new Map<string, unknown>()

	Object.defineProperty(target, computedFacadeMarker, {
		value: true,
		enumerable: false,
		configurable: false,
	})

	return new Proxy(target, {
		get(original, property, receiver) {
			if (property === computedFacadeMarker) {
				return true
			}

			const existing = Reflect.get(original, property, receiver)
			if (existing !== undefined || typeof property !== 'string') {
				return typeof existing === 'function' ? existing.bind(original) : existing
			}

			if (forbiddenSyntheticMethods.has(property)) {
				return undefined
			}

			const cached = methodCache.get(property)
			if (cached !== undefined) {
				return cached
			}

			const method = options.getMethod?.(property)
			if (!method) {
				return undefined
			}

			const wrappedMethod = (...args: readonly unknown[]) => method(...args)
			methodCache.set(property, wrappedMethod)
			return wrappedMethod
		},
		has(original, property) {
			if (Reflect.has(original, property)) {
				return true
			}

			if (typeof property !== 'string' || forbiddenSyntheticMethods.has(property)) {
				return false
			}

			return options.getMethod?.(property) !== undefined
		},
	}) as unknown as Computed<T>
}

export abstract class AbstractComputation<T> implements Computation<T> {
	public abstract compute(): Promise<T>
	public abstract invalidate(): void
	public abstract onInvalidate(listener: InvalidationListener): () => void
}

export class RuntimeComputation<T> extends AbstractComputation<T> {
	readonly #computer: () => MaybeAsync<T>
	readonly #dependencies: readonly Computation<unknown>[]
	readonly #listeners = new Set<InvalidationListener>()
	readonly previewEligible: boolean
	readonly #previewInputKey: (() => string) | undefined
	readonly #previewReconcileInputKey: ((beforeKey: string) => string) | undefined

	#version = 0
	#cacheVersion = -1
	#currentPromise: Promise<T> | undefined
	#settled = false
	#cacheEpoch = -1
	#generationReads: ReadonlyMap<string, unknown> | undefined
	#lastInputKey: string | undefined
	#diagnostics: readonly import('../diagnostics').ModelDiagnostic[] = []
	#pendingDiagnostics?: DiagnosticCaptureFrame
	readonly #snapshots = new Map<string, PreviewSnapshot<T>>()

	public constructor(
		computer: () => MaybeAsync<T>,
		dependencies: readonly Computation<unknown>[] = [],
		options: ComputationOptions = {}
	) {
		super()
		this.#computer = computer
		this.previewEligible = options.previewEligible ?? false
		this.#previewInputKey = options.previewInputKey
		this.#previewReconcileInputKey = options.previewReconcileInputKey
		this.#dependencies = uniqueComputations(dependencies)
		// Dependencies are fixed for the lifetime of this computation.
		for (const dependency of this.#dependencies) {
			dependency.onInvalidate(() => this.invalidate())
		}
	}

	/** Generation reads recorded by the last successful run, if any. */
	public get previewReads(): ReadonlyMap<string, unknown> | undefined {
		return this.#generationReads
	}

	/** True only for a settled cache entry from the current preview epoch. */
	public get previewHasCache(): boolean {
		return (
			this.#settled &&
			this.#cacheVersion === this.#version &&
			this.#cacheEpoch === previewCacheEpoch
		)
	}

	/** A run is in flight at the current version; its reads are not yet known. */
	public get previewPending(): boolean {
		return (
			!this.#settled && this.#currentPromise !== undefined && this.#cacheVersion === this.#version
		)
	}

	#captureInputKey(): string | undefined {
		if (!this.previewEligible || !this.#previewInputKey) return undefined
		try {
			return this.#previewInputKey()
		} catch {
			// Unfingerprintable inputs: a fresh opaque token never matches.
			return fallbackInputKey()
		}
	}

	#reconcileInputKey(beforeKey: string | undefined): string | undefined {
		if (beforeKey === undefined || !this.#previewReconcileInputKey) return beforeKey
		try {
			return this.#previewReconcileInputKey(beforeKey)
		} catch {
			return undefined
		}
	}

	public get previewVersion(): number {
		return this.#version
	}

	#dependencyVersions(): readonly number[] {
		return this.#dependencies.map((dependency) => computationVersionOf(dependency))
	}

	#findSnapshot(inputKey: string | undefined): PreviewSnapshot<T> | undefined {
		if (!this.previewEligible || this.#snapshots.size === 0) return undefined
		const dependencyVersions = this.#dependencyVersions()
		for (const snapshot of this.#snapshots.values()) {
			if (snapshot.epoch !== previewCacheEpoch) continue
			if (
				snapshot.dependencyVersions.length !== dependencyVersions.length ||
				snapshot.dependencyVersions.some((version, index) => version !== dependencyVersions[index])
			) {
				continue
			}
			if (snapshot.inputKey !== inputKey) continue
			if (!generationReadsMatchCurrent(snapshot.reads)) continue
			return snapshot
		}
		return undefined
	}

	#storeSnapshot(
		value: T,
		reads: ReadonlyMap<string, unknown>,
		inputKey: string | undefined,
		diagnostics: readonly import('../diagnostics').ModelDiagnostic[]
	): void {
		if (!this.previewEligible) return
		// Drop snapshots from a previous epoch/backend generation.
		for (const [key, snapshot] of this.#snapshots) {
			if (snapshot.epoch !== previewCacheEpoch) this.#snapshots.delete(key)
		}
		const dependencyVersions = this.#dependencyVersions()
		const key = snapshotKeyOf(reads, inputKey, dependencyVersions)
		this.#snapshots.delete(key)
		this.#snapshots.set(key, {
			key,
			reads,
			dependencyVersions,
			inputKey,
			epoch: previewCacheEpoch,
			value,
			diagnostics,
		})
		while (this.#snapshots.size > MAX_PREVIEW_SNAPSHOTS) {
			const oldest = this.#snapshots.keys().next().value
			if (oldest === undefined) break
			this.#snapshots.delete(oldest)
		}
	}

	/** Inner computer run; does not install #currentPromise (the miss wrapper does). */
	#executeRun(
		runVersion: number,
		runEpoch: number,
		inputKeyBefore: string | undefined
	): Promise<T> {
		const frame: DiagnosticCaptureFrame = {
			diagnostics: [],
			collector: currentDiagnosticSink(),
		}
		this.#pendingDiagnostics = frame
		return captureDiagnostics(() => trackGenerationReads(() => this.#computer()), frame).then(
			({ value: { value, reads }, diagnostics }) => {
				if (this.#version === runVersion) {
					this.#pendingDiagnostics = undefined
					const inputKeyAfter = this.#captureInputKey()
					const expectedInputKeyBefore = this.#reconcileInputKey(inputKeyBefore)
					if (
						diagnostics !== undefined &&
						previewCacheEpoch === runEpoch &&
						expectedInputKeyBefore === inputKeyAfter
					) {
						this.#cacheVersion = runVersion
						this.#settled = true
						this.#cacheEpoch = runEpoch
						this.#generationReads = reads
						this.#lastInputKey = inputKeyAfter
						this.#diagnostics = diagnostics
						this.#storeSnapshot(value, reads, inputKeyAfter, diagnostics)
					} else {
						// Diagnostic attribution was ambiguous, the epoch changed or a
						// plain input mutated while this run was in flight: the result
						// no longer corresponds to the current input fingerprint, so
						// leave it uncached and invalidate dependents that may have
						// observed it instead of tagging it under the new key.
						this.invalidateForParameters()
						this.#generationReads = undefined
						this.#lastInputKey = undefined
						this.#diagnostics = []
					}
				}
				return value
			},
			(error: unknown) => {
				if (this.#version === runVersion) {
					this.#pendingDiagnostics = undefined
					this.#currentPromise = undefined
					this.#cacheVersion = -1
					this.#settled = false
					// Failures are never cached or snapshotted: the next
					// compute retries the computer from scratch.
					this.#generationReads = undefined
					this.#lastInputKey = undefined
					this.#diagnostics = []
				}
				throw error
			}
		)
	}

	#reuse(promise: Promise<T>): Promise<T> {
		if (this.#pendingDiagnostics) joinDiagnosticCapture(this.#pendingDiagnostics)
		else replayDiagnostics(this.#diagnostics)
		return promise
	}

	#computeMiss(): Promise<T> {
		if (this.#currentPromise && this.#cacheVersion === this.#version) {
			return this.#reuse(this.#currentPromise)
		}
		// Snapshots can only be trusted when transitive dependency plain
		// inputs are still unchanged: dependency versions only bump once a
		// dependency validates, so validate the dependency input tree first
		// (synchronously, without running computers).
		let snapshot: PreviewSnapshot<T> | undefined
		if (this.previewEligible && this.#snapshots.size > 0) {
			const dependenciesValid = this.#validateDependencyInputs()
			if (dependenciesValid && this.#snapshots.size > 0) {
				const inputKey = this.#captureInputKey()
				snapshot = this.#findSnapshot(inputKey)
			}
		}
		// Install a single in-flight promise synchronously, before any await,
		// so concurrent compute() calls after invalidation share this one
		// miss (and its eventual computer run) instead of racing restores/runs.
		if (snapshot) {
			// LRU touch under the snapshot's own composite key.
			this.#snapshots.delete(snapshot.key)
			this.#snapshots.set(snapshot.key, snapshot)
			const runVersion = this.#version
			const runEpoch = previewCacheEpoch
			const promise = Promise.resolve(snapshot.value) as Promise<T>
			this.#currentPromise = promise
			this.#cacheVersion = runVersion
			this.#settled = true
			this.#cacheEpoch = runEpoch
			this.#generationReads = snapshot.reads
			this.#lastInputKey = snapshot.inputKey
			this.#diagnostics = snapshot.diagnostics
			this.#pendingDiagnostics = undefined
			replayDiagnostics(snapshot.diagnostics)
			return promise
		}
		const runVersion = this.#version
		const runEpoch = previewCacheEpoch
		// Capture the input fingerprint before the computer starts so a plain
		// input mutated while an async run is in flight is detected by
		// comparing pre/post fingerprints at settle.
		const inputKeyBefore = this.#captureInputKey()
		let resolveRun!: (value: T | PromiseLike<T>) => void
		let rejectRun!: (reason?: unknown) => void
		const promise = new Promise<T>((resolve, reject) => {
			resolveRun = resolve
			rejectRun = reject
		})
		this.#currentPromise = promise
		this.#cacheVersion = runVersion
		this.#settled = false
		this.#cacheEpoch = runEpoch
		this.#executeRun(runVersion, runEpoch, inputKeyBefore).then(resolveRun, rejectRun)
		return promise
	}

	/**
	 * Synchronously validate this node's direct input fingerprint (and,
	 * recursively, its dependencies' fingerprints) against the keys captured
	 * when each node last settled. A mismatch invalidates that node
	 * (notifying dependents through the normal subscription path), so a
	 * mutated plain input or opaque input defeats reuse. Never resolves
	 * dependencies or invokes computers, so it cannot re-enter compute().
	 */
	#validateSettledInputs(visited: Set<RuntimeComputation<unknown>>): boolean {
		if (visited.has(this)) return true
		visited.add(this)
		const versionBefore = this.#version
		for (const dependency of this.#dependencies) {
			const runtime = runtimeComputationOf(dependency)
			if (runtime) runtime.#validateSettledInputs(visited)
			// Dependency invalidation notifies this node via its subscription.
			if (this.#version !== versionBefore) return false
		}
		if (!this.previewEligible || !this.#previewInputKey || this.#lastInputKey === undefined) {
			return true
		}
		const currentKey = this.#captureInputKey()
		if (currentKey !== this.#lastInputKey) {
			this.invalidateForParameters()
			return false
		}
		return true
	}

	/**
	 * Validate this node's transitive dependency input tree without
	 * validating this node's own key or invoking any computer.
	 */
	#validateDependencyInputs(): boolean {
		const visited = new Set<RuntimeComputation<unknown>>([this])
		const versionBefore = this.#version
		for (const dependency of this.#dependencies) {
			const runtime = runtimeComputationOf(dependency)
			if (runtime) runtime.#validateSettledInputs(visited)
			if (this.#version !== versionBefore) return false
		}
		return true
	}

	public compute(): Promise<T> {
		const promise = this.#computeInternal()
		trackDiagnosticWork(promise)
		return promise
	}

	#computeInternal(): Promise<T> {
		if (this.#currentPromise && this.#cacheVersion === this.#version) {
			if (this.#cacheEpoch !== previewCacheEpoch) {
				// Epoch (reload/backend) changed since this entry began/settled:
				// it is not reusable even at unchanged parameters.
				this.invalidateForParameters()
				return this.#computeMiss()
			}
			if (this.#settled) {
				if (!this.#validateSettledInputs(new Set())) {
					// Validation invalidated this node (its own input changed) or
					// a dependency listener did. Never return a cleared promise:
					// fall back to a fresh miss (or a still-valid promise).
					return this.#computeMiss()
				}
				// Recheck after validation: state may have changed through a
				// dependency's invalidation listener.
				if (this.#cacheVersion !== this.#version || !this.#currentPromise) {
					return this.#computeMiss()
				}
			}
			return this.#reuse(this.#currentPromise)
		}

		return this.#computeMiss()
	}

	#invalidateCache(): void {
		this.#version += 1
		this.#currentPromise = undefined
		this.#cacheVersion = -1
		this.#settled = false
		this.#diagnostics = []
		this.#pendingDiagnostics = undefined
		for (const listener of this.#listeners) {
			listener()
		}
	}

	/**
	 * Explicit invalidation: clears the cache AND any preview snapshots, so
	 * the next compute always re-runs the computer. (Parameter-driven
	 * invalidation, by contrast, retains snapshots for slider reuse.)
	 */
	public invalidate(): void {
		this.#snapshots.clear()
		this.#generationReads = undefined
		this.#lastInputKey = undefined
		this.#invalidateCache()
	}

	/** Parameter-driven invalidation used by the preview path: snapshots retained. */
	public invalidateForParameters(): void {
		this.#invalidateCache()
	}

	public onInvalidate(listener: InvalidationListener): () => void {
		this.#listeners.add(listener)
		return () => {
			this.#listeners.delete(listener)
		}
	}

	/** The computations this node was created from (used for subtree invalidation). */
	public get dependencies(): readonly Computation<unknown>[] {
		return this.#dependencies
	}
}

export function createComputation<T>(
	computer: () => MaybeAsync<T>,
	dependencies: readonly unknown[] = [],
	options: ComputationOptions = {}
): Computation<T> {
	return new RuntimeComputation(computer, collectComputations(dependencies), options)
}

export function createDerivedComputation<T>(
	inputs: readonly unknown[],
	computer: (resolvedInputs: readonly unknown[]) => MaybeAsync<T>,
	options: ComputationOptions = {}
): Computation<T> {
	const run = async () => {
		const resolved = await resolveInputs(inputs)
		return computer(resolved)
	}
	return createComputation(run, inputs, {
		...options,
		// Fingerprint direct inputs synchronously: computation inputs by
		// dependency identity (their versions are tracked separately and they
		// validate their own plain inputs), plain inputs by deep structured
		// value so a mutated spec object defeats reuse. Never resolves
		// dependencies here, which keeps settled validation side-effect free.
		...previewInputKeyCallbacks(inputs),
	})
}

export abstract class AbstractComputed<T> extends AbstractComputation<T> {}

export class ComputedValue<T> extends AbstractComputed<T> {
	protected readonly computation: Computation<T>

	public constructor(computation: Computation<T>, options: ComputedProxyOptions = {}) {
		super()
		this.computation = computation

		if (options.getMethod) {
			// biome-ignore lint/correctness/noConstructorReturn: returning a proxy preserves the existing computed facade API.
			return createComputedProxy(this, options) as unknown as ComputedValue<T>
		}
	}

	public compute(): Promise<T> {
		return this.computation.compute()
	}

	public invalidate(): void {
		this.computation.invalidate()
	}

	public onInvalidate(listener: InvalidationListener): () => void {
		return this.computation.onInvalidate(listener)
	}

	/** The computations this value was computed from (empty when unknown). */
	public get dependencies(): readonly Computation<unknown>[] {
		return dependenciesOf(this.computation)
	}
}

export class ComputedObject<T extends object> extends ComputedValue<T> {}
