import { ComputedObject, createDerivedComputation, isComputation, isPromiseLike } from './base'
import {
	type ComputedMethodMetadata,
	type ComputedReturnMode,
	listComputedMethodMetadata,
} from './decorators'
import { computedRegistry, wrapComputedValue } from './registry'
import {
	type Computation,
	type ComputedClass,
	type ComputedFunction,
	type Constructor,
	type InternalComputedClass,
	computedClassFactorySymbol,
} from './types'

export interface ComputedClassOptions {
	name?: string
	autoRegister?: boolean
	/**
	 * Opt in to cross-parameter preview reuse for this class's constructor
	 * and decorated methods. Defaults to false: user classes may close over
	 * mutable state that read tracking cannot see, so their nodes are
	 * re-evaluated conservatively. Only built-in geometry facades (whose
	 * methods are pure in resolved inputs + generation reads) enable this.
	 */
	previewEligible?: boolean
}

export interface LiftOptions {
	name?: string
	/**
	 * Opt in to cross-parameter preview reuse. Only for built-in pure
	 * functions of their resolved arguments and generation reads.
	 */
	previewEligible?: boolean
}

const internalComputationSymbol = Symbol('internalComputation')

interface InternalConstruction<T> {
	readonly [internalComputationSymbol]: Computation<T>
}

function getInternalConstruction<T>(args: readonly unknown[]): Computation<T> | undefined {
	if (args.length !== 1) {
		return undefined
	}

	const [candidate] = args
	if (typeof candidate !== 'object' || candidate === null) {
		return undefined
	}

	return internalComputationSymbol in candidate
		? (candidate as InternalConstruction<T>)[internalComputationSymbol]
		: undefined
}

function setFunctionName(value: Function, name: string | undefined): void {
	if (!name) {
		return
	}

	Object.defineProperty(value, 'name', {
		value: name,
		configurable: true,
	})
}

function callResolvedMethod(
	target: object | Function,
	property: string,
	args: readonly unknown[]
): unknown {
	const method = Reflect.get(target, property)
	if (typeof method !== 'function') {
		throw new Error(`Property "${property}" is not a function on the resolved value`)
	}

	return Reflect.apply(method, target, args)
}

interface ExpandedMethodArguments {
	readonly deps: readonly unknown[]
	rebuild(resolved: readonly unknown[]): readonly unknown[]
}

const isPlainOptionsObject = (value: unknown): value is Record<string, unknown> => {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
	const proto = Object.getPrototypeOf(value)
	if (proto !== Object.prototype && proto !== null) return false
	// A selection handle is a plain object too; it is a value, not options.
	return !(
		'kind' in (value as object) &&
		'snapshot' in (value as object) &&
		'lineage' in (value as object)
	)
}

type OptionEntryPlan =
	| { readonly kind: 'plain'; readonly key: string }
	| { readonly kind: 'value'; readonly key: string }
	| { readonly kind: 'array'; readonly key: string; readonly arrayLength: number }

type ArgumentPlan =
	| { readonly kind: 'argument' }
	| {
			readonly kind: 'options'
			readonly source: Record<string, unknown>
			readonly entries: readonly OptionEntryPlan[]
			readonly trackPlainOptions: boolean
	  }

const isComputedInput = (value: unknown): boolean => isComputation(value) || isPromiseLike(value)

function expandMethodArguments(
	args: readonly unknown[],
	metadata: ComputedMethodMetadata | undefined
): ExpandedMethodArguments {
	const optionFields = metadata?.optionFields
	if (!optionFields || optionFields.length === 0) {
		return { deps: args, rebuild: (resolved) => resolved }
	}
	const fieldSet = new Set(optionFields)
	const trackPlainOptions = metadata?.trackPlainOptions === true
	const deps: unknown[] = []
	const plans: ArgumentPlan[] = []
	for (const arg of args) {
		if (!isPlainOptionsObject(arg)) {
			deps.push(arg)
			plans.push({ kind: 'argument' })
			continue
		}
		if (!trackPlainOptions) {
			const entries: OptionEntryPlan[] = []
			for (const [key, value] of Object.entries(arg)) {
				if (fieldSet.has(key) && Array.isArray(value)) {
					for (const entry of value) deps.push(entry)
					entries.push({ kind: 'array', key, arrayLength: value.length })
				} else {
					deps.push(value)
					entries.push({ kind: 'value', key })
				}
			}
			plans.push({ kind: 'options', source: arg, entries, trackPlainOptions: false })
			continue
		}
		// Live tracking: classify fields so computed inputs still resolve through
		// dependencies while plain fields are fingerprinted from the captured
		// options object on each evaluation (observing scalar/array/object
		// mutations between calls).
		const keys: string[] = []
		const seenKeys = new Set<string>()
		for (const key of Object.keys(arg)) {
			if (seenKeys.has(key)) continue
			seenKeys.add(key)
			keys.push(key)
		}
		for (const key of optionFields) {
			if (seenKeys.has(key)) continue
			seenKeys.add(key)
			keys.push(key)
		}
		const entries: OptionEntryPlan[] = []
		const kinds = new Map<string, 'plain' | 'value' | 'array'>()
		for (const key of keys) {
			const value = (arg as Record<string, unknown>)[key]
			if (isComputedInput(value)) {
				deps.push(value)
				entries.push({ kind: 'value', key })
				kinds.set(key, 'value')
			} else if (
				Array.isArray(value) &&
				fieldSet.has(key) &&
				value.some((entry) => isComputedInput(entry))
			) {
				for (const entry of value) deps.push(entry)
				entries.push({ kind: 'array', key, arrayLength: value.length })
				kinds.set(key, 'array')
			} else {
				entries.push({ kind: 'plain', key })
				kinds.set(key, 'plain')
			}
		}
		const liveView: Record<string, unknown> = {}
		for (const key of keys) {
			const kind = kinds.get(key)
			Object.defineProperty(liveView, key, {
				enumerable: true,
				configurable: true,
				get: () => {
					if (kind !== 'plain') return undefined
					const current = (arg as Record<string, unknown>)[key]
					return isComputedInput(current) ? undefined : current
				},
			})
		}
		// Consume computed/array entry deps first, then the live plain view; the
		// rebuild skips the live view and reads plain fields from the source.
		deps.push(liveView)
		plans.push({ kind: 'options', source: arg, entries, trackPlainOptions: true })
	}
	return {
		deps,
		rebuild: (resolved) => {
			let cursor = 0
			const out: unknown[] = []
			for (const plan of plans) {
				if (plan.kind === 'argument') {
					out.push(resolved[cursor++])
					continue
				}
				const rebuilt: Record<string, unknown> = {}
				for (const entry of plan.entries) {
					if (entry.kind === 'plain') {
						if (Object.prototype.hasOwnProperty.call(plan.source, entry.key))
							rebuilt[entry.key] = plan.source[entry.key]
						continue
					}
					if (entry.kind === 'array') {
						rebuilt[entry.key] = resolved.slice(cursor, cursor + entry.arrayLength)
						cursor += entry.arrayLength
					} else {
						rebuilt[entry.key] = resolved[cursor++]
					}
				}
				if (plan.trackPlainOptions) cursor++ // skip the live view dependency
				out.push(rebuilt)
			}
			return out
		},
	}
}

function wrapMethodResult<Base extends Constructor>(
	computedClass: InternalComputedClass<Base>,
	computation: Computation<unknown>,
	returns: ComputedReturnMode
) {
	if (returns === 'self') {
		return computedClass[computedClassFactorySymbol](computation as Computation<InstanceType<Base>>)
	}

	if (returns === 'value') {
		return wrapComputedValue(computation)
	}

	return computedRegistry.wrap(computation)
}

export function computedClass<Base extends Constructor>(
	BaseClass: Base,
	options: ComputedClassOptions = {}
): ComputedClass<Base> {
	type BaseInstance = InstanceType<Base>
	const decoratedMethods = listComputedMethodMetadata(BaseClass.prototype)

	class RuntimeComputed extends ComputedObject<BaseInstance> {
		public static readonly Base = BaseClass

		public static [computedClassFactorySymbol](
			computation: Computation<BaseInstance>
		): ReturnType<InternalComputedClass<Base>[typeof computedClassFactorySymbol]> {
			const internalConstruction: InternalConstruction<BaseInstance> = {
				[internalComputationSymbol]: computation,
			}

			return new RuntimeComputed(internalConstruction) as unknown as ReturnType<
				InternalComputedClass<Base>[typeof computedClassFactorySymbol]
			>
		}

		public constructor(...args: readonly unknown[]) {
			const computation: Computation<BaseInstance> =
				getInternalConstruction<BaseInstance>(args) ??
				(createDerivedComputation(
					args,
					(resolvedArgs) => {
						return new BaseClass(...(resolvedArgs as ConstructorParameters<Base>))
					},
					{ previewEligible: options.previewEligible ?? false }
				) as Computation<BaseInstance>)

			super(computation, {
				getMethod: (property) => {
					const metadata = decoratedMethods.get(property)
					if (!metadata) {
						return undefined
					}

					return (...methodArgs: readonly unknown[]) => {
						const expanded = expandMethodArguments(methodArgs, metadata)
						const resultComputation = createDerivedComputation(
							[computation, ...expanded.deps],
							(resolvedInputs) => {
								const [self, ...resolvedArgs] = resolvedInputs
								const callArgs = expanded.rebuild(resolvedArgs)

								if ((typeof self !== 'object' && typeof self !== 'function') || self === null) {
									throw new Error(
										`Cannot call computed method "${property}" on a non-object resolved value`
									)
								}

								return callResolvedMethod(self, property, callArgs)
							},
							{ previewEligible: options.previewEligible ?? false }
						)

						return wrapMethodResult(internalComputedClass, resultComputation, metadata.returns)
					}
				},
			})
		}
	}

	const internalComputedClass = RuntimeComputed as unknown as InternalComputedClass<Base>
	setFunctionName(
		internalComputedClass,
		options.name ?? (BaseClass.name ? `Computed${BaseClass.name}` : undefined)
	)

	if (options.autoRegister !== false) {
		computedRegistry.register(BaseClass, internalComputedClass)
	}

	return internalComputedClass
}

export function lift<F extends (...args: never[]) => unknown>(
	fn: F,
	options: LiftOptions = {}
): ComputedFunction<F> {
	const lifted = (...args: readonly unknown[]) =>
		computedRegistry.wrap(
			createDerivedComputation(
				args,
				(resolvedArgs) => {
					return fn(...(resolvedArgs as Parameters<F>))
				},
				{ previewEligible: options.previewEligible ?? false }
			)
		)

	setFunctionName(lifted, options.name ?? (fn.name || undefined))
	return lifted as ComputedFunction<F>
}
