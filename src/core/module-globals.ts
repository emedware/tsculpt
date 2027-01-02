import type { MaybePromise } from './ts/async'
import type { ParameterConfig, ParametersConfig } from './types/parameters'
import {
	deleteModelPathValue,
	getModelPathValue,
	isPlainModelRecord,
	isUnitQualifiedValue,
	mergeModelValues,
	setModelPathValue,
} from './types/parameters'

export interface GlobalParameterAddress {
	scope: 'global'
	module: string
	path: string[]
}

export interface ModelParameterAddress {
	scope: 'model'
	path: string[]
}

export type ParameterAddress = ModelParameterAddress | GlobalParameterAddress
export type ModuleGlobalValues = Record<string, Record<string, unknown>>

/** Type witness carried by registered readers; never a parameter field. */
export const GLOBAL_PARAMETER_READER = Symbol.for('tsculpt.module-global-reader')
export type GlobalParameterReader<T extends object> = Readonly<T> & {
	readonly [GLOBAL_PARAMETER_READER]: { readonly module: string; readonly values: T }
}
type PartialGlobalValues<T> = T extends readonly unknown[]
	? T
	: T extends object
		? { [K in keyof T]?: PartialGlobalValues<T[K]> }
		: T
export type GlobalParameterOverrides<R extends GlobalParameterReader<any>> = PartialGlobalValues<
	R[typeof GLOBAL_PARAMETER_READER]['values']
>

export function readerGlobalOverrides<R extends GlobalParameterReader<any>>(
	reader: R,
	values: GlobalParameterOverrides<R>
): ModuleGlobalValues {
	const identity = reader[GLOBAL_PARAMETER_READER]
	if (!identity) throw new Error('Expected a registered module-global reader')
	return { [identity.module]: values as Record<string, unknown> }
}

export interface ModuleGlobalDescriptor {
	fields: ParametersConfig | Record<string, unknown>
}

export interface ModuleGlobalRegistration<T extends object = Record<string, unknown>> {
	module: string
	defaults: Readonly<T>
	fields: ParametersConfig
	descriptor: ModuleGlobalDescriptor
	reader: Readonly<T>
	origin: string
}

type AnyDescriptor =
	| ModuleGlobalDescriptor
	| { fields: ParametersConfig | Record<string, unknown> }
	| ParametersConfig

const SAFE_IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/
const UNSAFE_KEYS = new Set(['__proto__', 'prototype', 'constructor'])

function assertSafeKey(key: string): void {
	if (!SAFE_IDENTIFIER.test(key) || UNSAFE_KEYS.has(key))
		throw new Error(
			`module global key "${key}" must be a safe identifier segment (letters, digits, _ or $, no dots)`
		)
}

function cloneValue<T>(value: T): T {
	if (Array.isArray(value)) return value.map((entry) => cloneValue(entry)) as T
	if (isPlainModelRecord(value)) {
		const out: Record<string, unknown> = {}
		for (const key of Object.keys(value)) {
			if (UNSAFE_KEYS.has(key)) continue
			Object.defineProperty(out, key, {
				value: cloneValue(value[key]),
				enumerable: true,
				writable: true,
				configurable: true,
			})
		}
		return out as T
	}
	return value
}

function deepFreeze<T>(value: T): T {
	if (value && typeof value === 'object') {
		for (const key of Object.keys(value)) deepFreeze((value as Record<string, unknown>)[key])
		Object.freeze(value)
	}
	return value
}

function isConfigLike(value: unknown): value is ParameterConfig {
	return (
		typeof value === 'object' &&
		value !== null &&
		!Array.isArray(value) &&
		'type' in value &&
		typeof (value as { type?: unknown }).type === 'string'
	)
}

function inferFieldConfig(value: unknown): ParameterConfig {
	if (typeof value === 'boolean') return { default: value, type: 'boolean', args: [] }
	if (typeof value === 'number') return { default: value, type: 'Decimal', args: [] }
	if (typeof value === 'string') return { default: value, type: 'Union', args: [value] }
	if (Array.isArray(value)) {
		const type = value.length === 3 ? 'Vector3' : 'Vector2'
		return { default: cloneValue(value), type, args: [] }
	}
	return { default: cloneValue(value), type: 'Decimal', args: [] }
}

function flattenFieldConfigs(
	input: Record<string, unknown>,
	prefix: string[] = [],
	out: ParametersConfig = {}
): ParametersConfig {
	for (const [key, value] of Object.entries(input)) {
		if (UNSAFE_KEYS.has(key)) throw new Error(`unsafe module global field key "${key}"`)
		if (isConfigLike(value)) {
			assertSafeKey(key)
			out[[...prefix, key].join('.')] = value
		} else if (isPlainModelRecord(value)) {
			assertSafeKey(key)
			flattenFieldConfigs(value, [...prefix, key], out)
		} else {
			throw new Error(`invalid module global field descriptor for "${[...prefix, key].join('.')}"`)
		}
	}
	return out
}

function inferFieldsFromDefaults(defaults: Record<string, unknown>): ParametersConfig {
	const out: ParametersConfig = {}
	const visit = (value: Record<string, unknown>, prefix: string[]) => {
		for (const [key, child] of Object.entries(value)) {
			assertSafeKey(key)
			const path = [...prefix, key]
			if (isPlainModelRecord(child) && !isUnitQualifiedValue(child)) visit(child, path)
			else out[path.join('.')] = inferFieldConfig(child)
		}
	}
	visit(defaults, [])
	return out
}

function descriptorFields(
	descriptor: AnyDescriptor | undefined,
	defaults: Record<string, unknown>
): ParametersConfig {
	if (!descriptor) return inferFieldsFromDefaults(defaults)
	const raw =
		'fields' in descriptor && descriptor.fields !== undefined
			? (descriptor.fields as Record<string, unknown>)
			: (descriptor as Record<string, unknown>)
	return flattenFieldConfigs(raw)
}

function callerOrigin(): string {
	const stack = new Error().stack ?? ''
	const frames = stack.split('\n').slice(1)
	for (const frame of frames) {
		if (
			frame.includes('/module-globals.ts') ||
			frame.includes('/module-globals.js') ||
			frame.includes('registerGlobalParameters') ||
			frame.includes('callerOrigin')
		)
			continue
		const match = frame.match(/\(?((?:file:\/\/)?[^()\s]+):(\d+):(\d+)\)?/)
		if (match) return `${match[1]!.replace(/\?.*$/, '')}:${match[2]}:${match[3]}`
	}
	return 'unknown-origin'
}

interface SharedModuleGlobalState {
	registrations: Map<string, ModuleGlobalRegistration>
	declarations: Map<string, ModuleGlobalRegistration[]>
	providers: Array<() => ModuleGlobalValues | undefined>
	globalReadCollectors: Array<Map<string, unknown>>
}

// Provider packages may resolve their own copy of `tsculpt` (e.g. packaged
// CLI vs installed provider module); registrations, active evaluation values
// and read collectors must still be shared within the realm.
const sharedStateKey = Symbol.for('tsculpt.module-globals.shared-state.v1')
const globalScope = globalThis as unknown as Record<symbol, SharedModuleGlobalState | undefined>
function loadSharedState(): SharedModuleGlobalState {
	const existing = globalScope[sharedStateKey]
	if (existing) return existing
	const created: SharedModuleGlobalState = {
		registrations: new Map(),
		declarations: new Map(),
		providers: [],
		globalReadCollectors: [],
	}
	globalScope[sharedStateKey] = created
	return created
}

const sharedState = loadSharedState()

const registrations = sharedState.registrations
const declarations = sharedState.declarations

function allRegistrationsFor(moduleId: string): ModuleGlobalRegistration[] {
	const list = declarations.get(moduleId)
	if (list?.length) return list
	const latest = registrations.get(moduleId)
	return latest ? [latest] : []
}

function fieldsFromConfigMap(
	moduleId: string,
	configs: Record<string, ParametersConfig | { fields: ParametersConfig | Record<string, unknown> }>
): ParametersConfig | undefined {
	if (!Object.prototype.hasOwnProperty.call(configs, moduleId)) return undefined
	const rawInput = configs[moduleId]!
	const raw =
		'fields' in rawInput && rawInput.fields && isPlainModelRecord(rawInput.fields)
			? (rawInput.fields as Record<string, unknown>)
			: (rawInput as Record<string, unknown>)
	const out: ParametersConfig = {}
	const visit = (value: Record<string, unknown>, prefix: string[]): void => {
		for (const [key, child] of Object.entries(value)) {
			if (isConfigLike(child)) {
				out[[...prefix, key].join('.')] = child
			} else if (isPlainModelRecord(child)) {
				visit(child, [...prefix, key])
			}
		}
	}
	visit(raw, [])
	return out
}

function fieldsForModule(moduleId: string): ParametersConfig | undefined {
	const list = allRegistrationsFor(moduleId)
	const fields: ParametersConfig = {}
	let found = false
	for (const registration of list) {
		found = true
		for (const [key, config] of Object.entries(registration.fields)) fields[key] = config
	}
	return found ? fields : undefined
}

export function setModuleGlobalValuesProvider(
	provider: () => ModuleGlobalValues | undefined
): void {
	if (!sharedState.providers.includes(provider)) sharedState.providers.push(provider)
}

export function currentModuleGlobalValues(): ModuleGlobalValues | undefined {
	let merged: ModuleGlobalValues | undefined
	for (const provider of sharedState.providers) {
		const values = provider()
		if (!values) continue
		merged = merged ? mergeModuleGlobalValues(merged, values) : values
	}
	return merged
}

/** Active evaluation overrides for one module (declaration defaults excluded). */
export function currentModuleGlobalOverrides(module: string): Record<string, unknown> {
	return currentModuleGlobalValues()?.[module] ?? {}
}

export function getModuleGlobalRegistration(module: string): ModuleGlobalRegistration | undefined {
	return registrations.get(module)
}

export function listModuleGlobalRegistrations(): ModuleGlobalRegistration[] {
	return [...registrations.values()]
}

export function readModuleGlobalValue(module: string, path: readonly string[]): unknown {
	const registration = registrations.get(module)
	if (!registration) return undefined
	const active = currentModuleGlobalValues()?.[module]
	const fromActive = active ? getModelPathValue(active, path) : undefined
	if (fromActive !== undefined) return fromActive
	return getModelPathValue(registration.defaults as Record<string, unknown>, path)
}

export function hasModuleGlobalField(module: string, path: readonly string[]): boolean {
	const fields = fieldsForModule(module)
	if (!fields) return false
	return Object.prototype.hasOwnProperty.call(fields, path.join('.'))
}

export function snapshotModuleGlobalValues(module: string): Record<string, unknown> {
	const registration = registrations.get(module)
	if (!registration) return {}
	const active = currentModuleGlobalValues()?.[module]
	const base = cloneValue(registration.defaults) as Record<string, unknown>
	return active ? (mergeModelValues(base, active) as Record<string, unknown>) : base
}

export function globalAddress(module: string, path: readonly string[]): GlobalParameterAddress {
	return { scope: 'global', module, path: [...path] }
}

export function globalAddressKey(address: { module: string; path: readonly string[] }): string {
	return JSON.stringify({ scope: 'global', module: address.module, path: [...address.path] })
}

export function parseGlobalAddressKey(key: string): GlobalParameterAddress | undefined {
	try {
		const parsed = JSON.parse(key) as Partial<GlobalParameterAddress>
		if (
			parsed &&
			parsed.scope === 'global' &&
			typeof parsed.module === 'string' &&
			Array.isArray(parsed.path) &&
			parsed.path.every((segment) => typeof segment === 'string')
		)
			return parsed as GlobalParameterAddress
	} catch {
		// not a structured address key
	}
	return undefined
}

const globalReadCollectors = sharedState.globalReadCollectors

export function recordGlobalRead(module: string, path: readonly string[], value: unknown): void {
	if (globalReadCollectors.length === 0) return
	const key = globalAddressKey({ module, path })
	for (const collector of globalReadCollectors) collector.set(key, value)
}

export function trackGlobalReads<T>(
	fn: () => MaybePromise<T>
): Promise<{ value: T; reads: Map<string, unknown> }> {
	const reads = new Map<string, unknown>()
	globalReadCollectors.push(reads)
	const remove = () => {
		const index = globalReadCollectors.lastIndexOf(reads)
		if (index >= 0) globalReadCollectors.splice(index, 1)
	}
	let result: Promise<T>
	try {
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

function globalValuesEqual(a: unknown, b: unknown): boolean {
	if (Object.is(a, b)) return true
	if (Array.isArray(a) || Array.isArray(b)) {
		if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
		return a.every((item, index) => globalValuesEqual(item, b[index]))
	}
	if (isPlainModelRecord(a) && isPlainModelRecord(b)) {
		const aKeys = Object.keys(a)
		const bKeys = Object.keys(b)
		if (aKeys.length !== bKeys.length) return false
		return aKeys.every(
			(key) => Object.prototype.hasOwnProperty.call(b, key) && globalValuesEqual(a[key], b[key])
		)
	}
	return false
}

export function globalReadsChanged(
	reads: ReadonlyMap<string, unknown>,
	overrides: ModuleGlobalValues = {}
): boolean {
	for (const [key, recorded] of reads) {
		const address = parseGlobalAddressKey(key)
		if (!address) continue
		const registration = registrations.get(address.module)
		if (!registration) {
			if (!Object.is(recorded, undefined)) return true
			continue
		}
		const merged = mergeModuleGlobalValues(
			{ [address.module]: cloneValue(registration.defaults) },
			{ [address.module]: overrides[address.module] ?? {} }
		)
		const candidate = merged[address.module]
			? getModelPathValue(merged[address.module]!, address.path)
			: getModelPathValue(registration.defaults as Record<string, unknown>, address.path)
		if (!globalValuesEqual(recorded, candidate)) return true
	}
	return false
}

export function globalReadsMatchCurrent(reads: ReadonlyMap<string, unknown>): boolean {
	for (const [key, recorded] of reads) {
		const address = parseGlobalAddressKey(key)
		if (!address) continue
		if (!globalValuesEqual(recorded, readModuleGlobalValue(address.module, address.path)))
			return false
	}
	return true
}

export function globalReadKeysForModule(
	reads: ReadonlyMap<string, unknown> | readonly string[],
	module: string
): string[] {
	const out = new Set<string>()
	for (const entry of reads as Iterable<string | [string, unknown]>) {
		const key = typeof entry === 'string' ? entry : entry[0]
		const address = parseGlobalAddressKey(key)
		if (address?.module === module) out.add(address.path.join('.'))
	}
	return [...out]
}

function matchesType(expected: string, value: unknown): boolean {
	switch (expected) {
		case 'boolean':
			return typeof value === 'boolean'
		case 'Integer':
			return typeof value === 'number' && Number.isInteger(value)
		case 'Decimal':
		case 'Exponential':
			return typeof value === 'number' && Number.isFinite(value)
		case 'Vector2':
			return (
				Array.isArray(value) &&
				value.length === 2 &&
				value.every((v) => typeof v === 'number' && Number.isFinite(v))
			)
		case 'Vector3':
			return (
				Array.isArray(value) &&
				value.length === 3 &&
				value.every((v) => typeof v === 'number' && Number.isFinite(v))
			)
		default:
			return true
	}
}

function exponentialRange(config: ParameterConfig): number {
	const raw = config.args?.[0]
	const range = typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : 10
	return range || 10
}

export function validateModuleGlobalValue(
	module: string,
	path: readonly string[],
	config: ParameterConfig,
	value: unknown
): unknown {
	const where = `global ${module}.${path.join('.')}`
	const declaredUnit =
		typeof config.unit === 'string' && config.unit !== '' ? config.unit : undefined
	if (isPlainModelRecord(value) && Object.prototype.hasOwnProperty.call(value, 'unit')) {
		if (!Object.prototype.hasOwnProperty.call(value, 'value'))
			throw new Error(`${where} is a malformed unit-qualified value; expected {value, unit}`)
		const unit = value.unit
		if (typeof unit !== 'string' || unit === '')
			throw new Error(`${where} unit must be a non-empty string`)
		if (declaredUnit === undefined)
			throw new Error(`${where} carries unit "${unit}" but no unit is declared`)
		if (unit !== declaredUnit)
			throw new Error(
				`${where} unit mismatch: document unit "${unit}" does not match declared unit "${declaredUnit}"`
			)
		return validateModuleGlobalValue(module, path, config, value.value)
	}
	if (typeof value === 'number' && !Number.isFinite(value))
		throw new Error(`${where} must be a finite number`)
	if (!matchesType(config.type, value)) {
		const got = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value
		throw new Error(
			`${where} must be ${config.type === 'boolean' ? 'a boolean' : config.type === 'Integer' ? 'an integer' : config.type === 'Vector2' || config.type === 'Vector3' ? `a ${config.type}` : 'a number'}, got ${got}`
		)
	}
	if (config.type === 'Decimal' || config.type === 'Integer') {
		const [min, max] = config.args ?? []
		if (typeof min === 'number' && Number.isFinite(min) && (value as number) < min)
			throw new Error(`${where} ${value} is below the declared minimum ${min}`)
		if (typeof max === 'number' && Number.isFinite(max) && (value as number) > max)
			throw new Error(`${where} ${value} exceeds the declared maximum ${max}`)
	}
	if (config.type === 'Exponential') {
		const range = exponentialRange(config)
		const min = Math.min(range, 1 / range)
		const max = Math.max(range, 1 / range)
		const numeric = value as number
		if (!(numeric > 0))
			throw new Error(
				`${where} ${value} must be positive (Exponential values lie in ${min}..${max})`
			)
		if (numeric < min) throw new Error(`${where} ${value} is below the declared minimum ${min}`)
		if (numeric > max) throw new Error(`${where} ${value} exceeds the declared maximum ${max}`)
	}
	if (config.type === 'Union' && config.args?.length) {
		if (!config.args.some((choice) => Object.is(choice, value)))
			throw new Error(
				`${where} must be one of ${config.args.map((c) => JSON.stringify(c)).join(', ')}, got ${JSON.stringify(value)}`
			)
	}
	return value
}

export function validateModuleGlobalOverrides(
	overrides: ModuleGlobalValues,
	options: {
		allowUnknownModule?: boolean
		moduleConfigs?: Record<
			string,
			ParametersConfig | { fields: ParametersConfig | Record<string, unknown> }
		>
	} = {}
): ModuleGlobalValues {
	if (!isPlainModelRecord(overrides))
		throw new Error('module global overrides must be a mapping of module identity to field values')
	const out: ModuleGlobalValues = {}
	for (const [module, values] of Object.entries(overrides)) {
		if (UNSAFE_KEYS.has(module)) throw new Error(`unsafe module identity "${module}"`)
		const fields =
			options.moduleConfigs !== undefined
				? fieldsFromConfigMap(module, options.moduleConfigs)
				: fieldsForModule(module)
		if (!fields) {
			if (options.allowUnknownModule) {
				out[module] = cloneValue(values) as Record<string, unknown>
				continue
			}
			throw new Error(`unknown module "${module}" in global overrides`)
		}
		if (!isPlainModelRecord(values))
			throw new Error(`global overrides for module "${module}" must be a mapping`)
		out[module] = validateTree(module, values, fields, [])
	}
	return out
}

function validateTree(
	module: string,
	values: Record<string, unknown>,
	fields: ParametersConfig,
	prefix: string[]
): Record<string, unknown> {
	const out: Record<string, unknown> = {}
	for (const [key, raw] of Object.entries(values)) {
		if (UNSAFE_KEYS.has(key)) throw new Error(`unsafe global key "${key}" in module "${module}"`)
		assertSafeKey(key)
		const path = [...prefix, key]
		const dotted = path.join('.')
		const config = fields[dotted]
		if (config) {
			out[key] = validateModuleGlobalValue(module, path, config, raw)
			continue
		}
		if (isPlainModelRecord(raw)) {
			out[key] = validateTree(module, raw, fields, path)
			continue
		}
		throw new Error(`unknown global field "${dotted}" in module "${module}"`)
	}
	return out
}

export function mergeModuleGlobalValues(
	base: ModuleGlobalValues,
	override: ModuleGlobalValues
): ModuleGlobalValues {
	const out: ModuleGlobalValues = {}
	for (const module of Object.keys(base)) out[module] = cloneValue(base[module]!)
	for (const [module, values] of Object.entries(override)) {
		const current = out[module]
		out[module] = current
			? (mergeModelValues(current, values) as Record<string, unknown>)
			: (cloneValue(values) as Record<string, unknown>)
	}
	return out
}

export function setModuleGlobalPathValue(
	target: ModuleGlobalValues,
	module: string,
	path: readonly string[],
	value: unknown
): void {
	const bucket = target[module] ?? {}
	setModelPathValue(bucket, path, value)
	target[module] = bucket
}

export function deleteModuleGlobalPathValue(
	target: ModuleGlobalValues,
	module: string,
	path: readonly string[]
): void {
	const bucket = target[module]
	if (!bucket) return
	deleteModelPathValue(bucket, path)
	if (Object.keys(bucket).length === 0) delete target[module]
}

function createReader(
	module: string,
	rootDefaults: Readonly<Record<string, unknown>>,
	fields: ParametersConfig,
	path: string[] = [],
	localDefaults: Readonly<Record<string, unknown>> = rootDefaults
): Readonly<Record<string, unknown>> {
	// The proxy target must stay configurable/writable so the get trap can
	// return evaluation-scoped values without violating proxy invariants; the
	// frozen declaration snapshot lives in the registration.
	const target = cloneValue(localDefaults) as Record<string, unknown>
	return new Proxy(target, {
		get(proxyTarget, property) {
			if (property === GLOBAL_PARAMETER_READER) return { module }
			if (typeof property !== 'string') return Reflect.get(proxyTarget, property)
			const nextPath = [...path, property]
			const dotted = nextPath.join('.')
			const hasField = Object.prototype.hasOwnProperty.call(fields, dotted)
			const defaultValue = Reflect.get(proxyTarget, property)
			if (!hasField && isPlainModelRecord(defaultValue)) {
				return createReader(module, rootDefaults, fields, nextPath, defaultValue)
			}
			const active = currentModuleGlobalValues()?.[module]
			const fromActive = active ? getModelPathValue(active, nextPath) : undefined
			const value =
				fromActive !== undefined ? fromActive : getModelPathValue(rootDefaults, nextPath)
			recordGlobalRead(module, nextPath, value)
			return value
		},
		has(proxyTarget, property) {
			if (typeof property !== 'string') return Reflect.has(proxyTarget, property)
			return Object.prototype.hasOwnProperty.call(proxyTarget, property)
		},
		ownKeys(proxyTarget) {
			return Reflect.ownKeys(proxyTarget)
		},
		getOwnPropertyDescriptor(proxyTarget, property) {
			if (
				typeof property === 'string' &&
				Object.prototype.hasOwnProperty.call(proxyTarget, property)
			)
				return { enumerable: true, configurable: true, writable: false }
			return Reflect.getOwnPropertyDescriptor(proxyTarget, property)
		},
		set() {
			return false
		},
		deleteProperty() {
			return false
		},
		defineProperty() {
			return false
		},
	})
}

/**
 * Register a module's typed global defaults and metadata at module load.
 * Returns a readonly reader resolving the active evaluation's validated
 * values, falling back to frozen declaration defaults outside evaluation.
 */
export function registerGlobalParameters<T extends object>(
	moduleId: string,
	defaults: T,
	descriptor?: AnyDescriptor
): GlobalParameterReader<T> {
	if (typeof moduleId !== 'string' || moduleId.trim() === '')
		throw new Error('registerGlobalParameters requires a non-empty module identity')
	if (!isPlainModelRecord(defaults))
		throw new Error(
			`registerGlobalParameters(${JSON.stringify(moduleId)}) requires a plain defaults object`
		)
	const snapshot = deepFreeze(cloneValue(defaults))
	const fields = descriptorFields(descriptor, snapshot as Record<string, unknown>)
	for (const [dotted, config] of Object.entries(fields)) {
		const value = getModelPathValue(snapshot as Record<string, unknown>, dotted.split('.'))
		if (value === undefined)
			throw new Error(
				`module global "${moduleId}" field "${dotted}" is declared in metadata but missing from defaults`
			)
		validateModuleGlobalValue(moduleId, dotted.split('.'), config, value)
	}
	const origin = callerOrigin()
	const originFile = (value: string) => value.replace(/:\d+:\d+$/, '')
	const owner = originFile(origin)
	// Canonical reload/dedupe:
	// - the same module identity declared again from the same source file
	//   replaces its previous revision, even if the registration line shifted;
	// - a registration at the same canonical call origin (file:line:column)
	//   with a different module identity replaces the stale declaration there;
	// - independent module identities declared at different call sites in one
	//   file coexist.
	for (const [previousModuleId, list] of [...declarations.entries()]) {
		const remaining = list.filter((entry) => {
			const entryOwner = originFile(entry.origin)
			if (previousModuleId === moduleId && entryOwner === owner) return false
			if (entry.origin === origin && previousModuleId !== moduleId) return false
			return true
		})
		if (remaining.length === list.length) continue
		if (remaining.length === 0) {
			declarations.delete(previousModuleId)
			if (registrations.get(previousModuleId) === list[list.length - 1])
				registrations.delete(previousModuleId)
		} else {
			declarations.set(previousModuleId, remaining)
			registrations.set(previousModuleId, remaining[remaining.length - 1]!)
		}
	}
	const registration: ModuleGlobalRegistration<T> = {
		module: moduleId,
		defaults: snapshot,
		fields,
		descriptor: { fields: cloneValue(fields) as Record<string, unknown> },
		reader: undefined as unknown as Readonly<T>,
		origin,
	}
	const reader = createReader(moduleId, snapshot as Record<string, unknown>, fields) as Readonly<T>
	;(registration as { reader: Readonly<T> }).reader = reader
	registrations.set(moduleId, registration as unknown as ModuleGlobalRegistration)
	const list = declarations.get(moduleId) ?? []
	list.push(registration as unknown as ModuleGlobalRegistration)
	declarations.set(moduleId, list)
	return reader as GlobalParameterReader<T>
}

export function resetModuleGlobalRegistrationsForTests(): void {
	registrations.clear()
	declarations.clear()
}
