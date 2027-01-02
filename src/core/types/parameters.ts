// @ts-expect-error The type is for reflection purposes only
export type Decimal<Min = typeof Infinity, Max = typeof Infinity> = number
// @ts-expect-error The type is for reflection purposes only
export type Integer<Min = typeof Infinity, Max = typeof Infinity> = number
// @ts-expect-error The type is for reflection purposes only
export type Exponential<Range = 10> = number

export type ParameterVisibility =
	| string
	| {
			label: string
			equals?: unknown
			notEquals?: unknown
			gt?: number
			gte?: number
			lt?: number
			lte?: number
	  }

export interface ParameterDerived {
	/** Labels this derived value reads (inferred from `expression` when omitted). */
	dependsOn?: string[]
	/** Pure arithmetic/comparison expression over labels, e.g. `'Curve radius' - 'Wall thickness'`. */
	expression: string
	unit?: string
}

export interface ParameterValidation {
	dependsOn?: string[]
	/** Must evaluate truthy; a falsy result reports `message` and retains the last valid result. */
	expression: string
	message?: string
}

export type ParameterConfig = {
	default: any | { raw: string }
	type: string | 'Union' | 'Exponential' | 'Decimal' | 'Integer' | 'Vector2' | 'Vector3' | 'boolean'
	args: any[]
	/** If set, this parameter belongs to the named group (from // @group comment) */
	group?: string
	/** Optional presentation unit (e.g. "mm"); part of a shared declaration's identity. */
	unit?: string
	/** First JSDoc summary line shown by the viewer; falls back to the property identifier. */
	caption?: string
	/** Additional JSDoc prose shown as help text. */
	help?: string
	/** Owning source: 'model', 'builtin' (generation), or 'global' (registered module). */
	source?: string
	/** Module-global namespace (module identity); unset for model controls. */
	namespace?: string
	/** Conditional visibility: expression string or label comparison; hidden controls keep their values. */
	visibleWhen?: ParameterVisibility
	/** Derived value evaluated in dependency order from other labels; treated read-only in the viewer. */
	derived?: ParameterDerived
	/** Cross-field validation over pure arithmetic/comparisons. */
	validate?: ParameterValidation
	/** Post-build measurement / derived output shown read-only (e.g. mass, cost). */
	readOnly?: boolean
}
export type ParametersConfig = Record<string, ParameterConfig>

/**
 * One declared parameter leaf: the case-sensitive input property path is its
 * identity (`path`), `caption` is the display caption (first JSDoc summary
 * line, falling back to the property identifier), and `binding` is the local
 * destructured name used for reachability analysis.
 */
export interface ParameterBinding {
	/** Display caption (JSDoc summary line or property identifier). */
	label: string
	/** Identity property path segments, e.g. `['target', 'x']`. */
	path: string[]
	/** Local binding name(s) for reachability analysis. */
	binding: string
	exportName?: string
	config: ParameterConfig
	/** JSDoc caption (same as `label`). */
	caption?: string
	/** Additional local aliases referring to this field (e.g. an object receiver). */
	localAliases?: string[]
}

/** Two or more declarations of one path that do not agree or overlap. */
export interface ParameterConflict {
	label: string
	kind?: 'conflict' | 'overlap' | 'collision'
	declarations: { path: string; config: ParameterConfig }[]
}

// ---------------------------------------------------------------------------
// Runtime parameter buckets
// ---------------------------------------------------------------------------

const UNSAFE_PARAMETER_KEYS = new Set(['__proto__', 'prototype', 'constructor'])
const SAFE_IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/

/** True for a segment usable as an input property key in a parameter path. */
export function isSafeParameterKey(key: string): boolean {
	return SAFE_IDENTIFIER.test(key) && !UNSAFE_PARAMETER_KEYS.has(key)
}

/** True when a model document key is a safe path segment (no dotted collision). */
export function isSafeModelSegment(key: string): boolean {
	return key.length > 0 && !key.includes('.') && !UNSAFE_PARAMETER_KEYS.has(key)
}

export function modelPathKey(path: readonly string[]): string {
	return path.join('.')
}

export function modelPathSegments(key: string): string[] {
	return key.split('.')
}

export interface ParameterBucketDescriptor {
	/** Runtime-fallback field descriptors keyed by property name. */
	fields: Record<string, ParameterConfig>
}

/** Non-enumerable descriptor carried by bucket objects (source metadata may be erased). */
export interface ParameterBucket<T extends Record<string, unknown>> {
	(values?: Partial<T> & Record<string, unknown>): T
	readonly defaults: T
	readonly Input: Partial<T>
	pick<K extends keyof T>(...keys: K[]): ParameterBucket<Pick<T, K>>
	readonly descriptor?: ParameterBucketDescriptor
}

function cloneDefaultValue<T>(value: T): T {
	if (Array.isArray(value)) return value.map((entry) => cloneDefaultValue(entry)) as T
	if (isPlainModelRecord(value)) {
		const out: Record<string, unknown> = {}
		for (const key of Object.keys(value)) setOwnData(out, key, cloneDefaultValue(value[key]))
		return out as T
	}
	return value
}

function inferRuntimeFieldConfig(value: unknown): ParameterConfig {
	if (typeof value === 'boolean') return { default: value, type: 'boolean', args: [] }
	if (typeof value === 'number')
		return {
			default: value,
			type: 'Decimal',
			args: [],
		}
	if (typeof value === 'string') return { default: value, type: 'Union', args: [value] }
	if (Array.isArray(value)) {
		const type = value.length === 3 ? 'Vector3' : 'Vector2'
		return { default: cloneDefaultValue(value), type, args: [] }
	}
	return { default: value, type: 'Decimal', args: [] }
}

function definePrivate(target: object, key: string | symbol, value: unknown): void {
	Object.defineProperty(target, key, {
		value,
		writable: true,
		enumerable: false,
		configurable: true,
	})
}

/**
 * Declare reusable field defaults and metadata once. Calling the bucket on a
 * partial mutable object fills absent/undefined declared own fields in place
 * (preserving provided `0`, `false` and `""`), leaves unrelated properties
 * untouched, and returns the same object typed as fully resolved. Calls with
 * no argument allocate independent objects. `pick(...keys)` projects a subset
 * while carrying the same field descriptors.
 */
export function parameterBucket<T extends Record<string, unknown>>(
	defaults: T,
	descriptor?: ParameterBucketDescriptor
): ParameterBucket<T> {
	for (const key of Object.keys(defaults)) {
		if (!isSafeParameterKey(key))
			throw new Error(
				`parameterBucket key "${key}" must be a safe identifier segment (letters, digits, _ or $, no dots)`
			)
	}
	const defaultsCopy = Object.fromEntries(
		Object.keys(defaults).map((key) => [key, cloneDefaultValue(defaults[key])])
	) as T
	const fields: Record<string, ParameterConfig> = descriptor
		? { ...descriptor.fields }
		: Object.fromEntries(
				Object.keys(defaultsCopy).map((key) => [key, inferRuntimeFieldConfig(defaultsCopy[key])])
			)
	const bucket = ((values?: Partial<T>) => {
		const target = (values ?? {}) as Record<string, unknown>
		if (typeof target !== 'object' || target === null || Array.isArray(target))
			throw new TypeError('parameterBucket requires a mutable object')
		for (const key of Object.keys(defaultsCopy)) {
			if (!hasOwnRecord(target, key) || target[key] === undefined) {
				Object.defineProperty(target, key, {
					value: cloneDefaultValue(defaultsCopy[key]),
					writable: true,
					enumerable: true,
					configurable: true,
				})
			}
		}
		return target as T
	}) as ParameterBucket<T>
	Object.defineProperty(bucket, 'defaults', {
		value: defaultsCopy,
		enumerable: true,
		writable: false,
		configurable: true,
	})
	Object.defineProperty(bucket, 'Input', {
		value: undefined,
		enumerable: false,
		writable: false,
		configurable: true,
	})
	definePrivate(bucket, 'descriptor', { fields })
	Object.defineProperty(bucket, 'pick', {
		value: <K extends keyof T>(...keys: K[]): ParameterBucket<Pick<T, K>> => {
			const pickedDefaults: Record<string, unknown> = {}
			const pickedFields: Record<string, ParameterConfig> = {}
			for (const key of keys) {
				if (!Object.prototype.hasOwnProperty.call(defaultsCopy, key as string))
					throw new Error(`parameterBucket.pick: unknown field "${String(key)}"`)
				pickedDefaults[key as string] = cloneDefaultValue(defaultsCopy[key])
				if (fields[key as string]) pickedFields[key as string] = fields[key as string]!
			}
			return parameterBucket(pickedDefaults as Pick<T, K>, {
				fields: pickedFields,
			}) as ParameterBucket<Pick<T, K>>
		},
		enumerable: false,
		writable: false,
		configurable: true,
	})
	return bucket
}

// ---------------------------------------------------------------------------
// Path helpers and nested model values
// ---------------------------------------------------------------------------

function hasOwnRecord(record: object, key: string): boolean {
	return Object.prototype.hasOwnProperty.call(record, key)
}

function ownRecordValue(record: Record<string, unknown>, key: string): unknown {
	return hasOwnRecord(record, key) ? record[key] : undefined
}

function setOwnData(record: Record<string, unknown>, key: string, value: unknown): void {
	Object.defineProperty(record, key, {
		value,
		enumerable: true,
		writable: true,
		configurable: true,
	})
}

export function isPlainModelRecord(value: unknown): value is Record<string, unknown> {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
	const proto = Object.getPrototypeOf(value)
	return proto === Object.prototype || proto === null
}

/** A `{ value, unit }` object is a leaf value, never a nested model group. */
export function isUnitQualifiedValue(value: unknown): value is { value: unknown; unit: string } {
	if (!isPlainModelRecord(value)) return false
	return hasOwnRecord(value, 'unit') && hasOwnRecord(value, 'value')
}

/** Flatten a nested model object to dotted property-path keys (unit wrappers stay leaves). */
export function flattenModelValues(
	model: Record<string, unknown>,
	prefix: string[] = [],
	out: Record<string, unknown> = {}
): Record<string, unknown> {
	for (const key of Object.keys(model)) {
		const value = model[key]
		const nextPath = [...prefix, key]
		if (isPlainModelRecord(value) && !isUnitQualifiedValue(value)) {
			flattenModelValues(value, nextPath, out)
		} else {
			setOwnData(out, nextPath.join('.'), value)
		}
	}
	return out
}

/** Rebuild a nested model object from dotted property-path keys. */
export function nestModelValues(flat: Record<string, unknown>): Record<string, unknown> {
	const out: Record<string, unknown> = {}
	for (const key of Object.keys(flat)) {
		const segments = modelPathSegments(key)
		let cursor = out
		for (const segment of segments.slice(0, -1)) {
			const existing = ownRecordValue(cursor, segment)
			if (!isPlainModelRecord(existing) || isUnitQualifiedValue(existing)) {
				const created: Record<string, unknown> = {}
				setOwnData(cursor, segment, created)
				cursor = created
			} else {
				cursor = existing
			}
		}
		setOwnData(cursor, segments[segments.length - 1]!, flat[key])
	}
	return out
}

export function getModelPathValue(
	values: Record<string, unknown>,
	path: readonly string[]
): unknown {
	let current: unknown = values
	for (const segment of path) {
		if (typeof current !== 'object' || current === null || !hasOwnRecord(current, segment))
			return undefined
		current = (current as Record<string, unknown>)[segment]
	}
	return current
}

export function setModelPathValue(
	target: Record<string, unknown>,
	path: readonly string[],
	value: unknown
): void {
	if (path.length === 0) return
	let cursor = target
	for (const segment of path.slice(0, -1)) {
		const existing = ownRecordValue(cursor, segment)
		if (!isPlainModelRecord(existing)) {
			const created: Record<string, unknown> = {}
			setOwnData(cursor, segment, created)
			cursor = created
		} else cursor = existing
	}
	setOwnData(cursor, path[path.length - 1]!, value)
}

export function deleteModelPathValue(
	target: Record<string, unknown>,
	path: readonly string[]
): void {
	if (path.length === 0) return
	let cursor: Record<string, unknown> | undefined = target
	for (const segment of path.slice(0, -1)) {
		const next = ownRecordValue(cursor, segment)
		if (!isPlainModelRecord(next)) return
		cursor = next
	}
	if (!cursor) return
	if (hasOwnRecord(cursor, path[path.length - 1]!)) delete cursor[path[path.length - 1]!]
	// Prune empty parent groups.
	for (let i = path.length - 1; i > 0; i--) {
		let parent: Record<string, unknown> | undefined = target
		for (const segment of path.slice(0, i - 1)) {
			const next = ownRecordValue(parent, segment)
			if (!isPlainModelRecord(next)) {
				parent = undefined
				break
			}
			parent = next
		}
		if (!parent) break
		const child = ownRecordValue(parent, path[i - 1]!)
		if (
			hasOwnRecord(parent, path[i - 1]!) &&
			isPlainModelRecord(child) &&
			Object.keys(child).length === 0
		)
			delete parent[path[i - 1]!]
		else break
	}
}

/** Merge nested model objects leaf-wise; later leaves win, untouched groups survive. */
export function mergeModelValues(
	base: Record<string, unknown>,
	override: Record<string, unknown>
): Record<string, unknown> {
	const out: Record<string, unknown> = {}
	for (const key of Object.keys(base)) setOwnData(out, key, cloneModelLeaf(base[key]))
	for (const key of Object.keys(override)) {
		const next = override[key]
		const current = out[key]
		if (
			isPlainModelRecord(current) &&
			isPlainModelRecord(next) &&
			!isUnitQualifiedValue(current) &&
			!isUnitQualifiedValue(next)
		) {
			setOwnData(out, key, mergeModelValues(current, next))
		} else {
			setOwnData(out, key, cloneModelLeaf(next))
		}
	}
	return out
}

function cloneModelLeaf<T>(value: T): T {
	if (Array.isArray(value)) return [...value] as T
	if (isPlainModelRecord(value)) {
		const out: Record<string, unknown> = {}
		for (const key of Object.keys(value)) {
			if (key === '__proto__' || key === 'prototype' || key === 'constructor') continue
			setOwnData(out, key, cloneModelLeaf(value[key]))
		}
		return out as T
	}
	return value
}

export function isRawDefault(value: unknown): value is { raw: string } {
	return (
		typeof value === 'object' &&
		value !== null &&
		'raw' in value &&
		typeof (value as { raw: unknown }).raw === 'string' &&
		Object.keys(value).length === 1
	)
}

/**
 * Format one metadata value for diagnostics/normalization: `{raw}` sentinels
 * print their source text (never `[object Object]`), and non-finite numbers
 * keep their identity (`Infinity` ≠ JSON `null`, which JSON round-trips produce).
 */
export function formatParameterValue(value: unknown): string {
	if (isRawDefault(value)) return value.raw
	if (typeof value === 'number') return String(value)
	if (typeof value === 'string') return JSON.stringify(value)
	return JSON.stringify(value) ?? String(value)
}

/** Normalized identity of a declaration: everything except presentation (`group`, `caption`, `help`). */
export function normalizeParameterConfig(config: ParameterConfig): string {
	return JSON.stringify({
		default: formatParameterValue(config.default),
		type: config.type,
		args: (config.args ?? []).map(formatParameterValue),
		unit: config.unit,
		source: config.source,
		namespace: config.namespace,
		visibleWhen: config.visibleWhen,
		derived: config.derived,
		validate: config.validate,
		readOnly: config.readOnly,
	})
}

export function formatParameterPath(
	binding: Pick<ParameterBinding, 'exportName' | 'path'>
): string {
	const inner = binding.path.join('.')
	return binding.exportName ? `${binding.exportName} > ${inner}` : inner
}

function describeConfig(config: ParameterConfig): string {
	const type =
		config.type && config.args?.length
			? `${config.type}<${config.args.map(formatParameterValue).join(', ')}>`
			: config.type
	const def = formatParameterValue(config.default)
	return `${type} = ${def}${config.unit ? ` (${config.unit})` : ''}`
}

/** True when the default or any declared bound/choice could not be resolved statically (`{raw}` sentinel). */
export function hasUnresolvedMetadata(config: ParameterConfig): boolean {
	return isRawDefault(config.default) || (config.args ?? []).some(isRawDefault)
}

/**
 * Report declarations that conflict or overlap by exact property path:
 * - declarations of one path within a single export overlap (even if equal);
 * - scalar/group prefix collisions (`x` versus `x.y`);
 * - declarations of a shared path whose normalized metadata disagree.
 */
export function findParameterConflicts(bindings: ParameterBinding[]): ParameterConflict[] {
	const conflicts: ParameterConflict[] = []
	const byPath = new Map<string, ParameterBinding[]>()
	for (const binding of bindings) {
		const key = modelPathKey(binding.path)
		const list = byPath.get(key) ?? []
		list.push(binding)
		byPath.set(key, list)
	}
	// Duplicate declarations within one export.
	for (const [key, decls] of byPath) {
		const byExport = new Map<string, ParameterBinding[]>()
		for (const decl of decls) {
			const exportKey = decl.exportName ?? ''
			const list = byExport.get(exportKey) ?? []
			list.push(decl)
			byExport.set(exportKey, list)
		}
		let overlap = false
		for (const list of byExport.values()) if (list.length > 1) overlap = true
		if (overlap) {
			conflicts.push({
				label: key,
				kind: 'overlap',
				declarations: decls.map((d) => ({
					path: formatParameterPath(d),
					config: d.config,
				})),
			})
			continue
		}
		if (decls.length < 2) continue
		const first = normalizeParameterConfig(decls[0]!.config)
		if (
			decls.every(
				(d) => !hasUnresolvedMetadata(d.config) && normalizeParameterConfig(d.config) === first
			)
		)
			continue
		conflicts.push({
			label: key,
			kind: 'conflict',
			declarations: decls.map((d) => ({
				path: formatParameterPath(d),
				config: d.config,
			})),
		})
	}
	// Scalar/group collisions (one path is a prefix of another).
	const keys = [...byPath.keys()].sort()
	for (let i = 0; i < keys.length; i++) {
		for (let j = i + 1; j < keys.length; j++) {
			const a = keys[i]!
			const b = keys[j]!
			if (!b.startsWith(`${a}.`)) continue
			const decls = [...(byPath.get(a) ?? []), ...(byPath.get(b) ?? [])]
			conflicts.push({
				label: `${a} / ${b}`,
				kind: 'collision',
				declarations: decls.map((d) => ({
					path: formatParameterPath(d),
					config: d.config,
				})),
			})
		}
	}
	return conflicts
}

export function formatParameterConflicts(conflicts: ParameterConflict[]): string {
	return conflicts
		.map((conflict) => {
			const lines = conflict.declarations
				.map((d) => `  - ${d.path}: ${describeConfig(d.config)}`)
				.join('\n')
			const reason =
				conflict.kind === 'overlap'
					? 'Overlapping parameter declarations in one export'
					: conflict.kind === 'collision'
						? 'Scalar/group parameter path collision'
						: conflict.declarations.some(({ config }) => hasUnresolvedMetadata(config))
							? 'Cannot verify shared parameter declarations'
							: 'Conflicting parameter declarations'
			return `${reason} for "${conflict.label}":\n${lines}`
		})
		.join('\n')
}

function cloneValue<T>(value: T): T {
	return Array.isArray(value) ? ([...value] as T) : value
}

function setArgumentProperty(target: Record<string, unknown>, key: string, value: unknown): void {
	Object.defineProperty(target, key, {
		value,
		writable: true,
		enumerable: true,
		configurable: true,
	})
}

function lookupByPath(values: Record<string, unknown>, path: string[]): unknown {
	const nested = getModelPathValue(values, path)
	if (nested !== undefined) return nested
	// Managed hosts may pass flat dotted property-path keys.
	const flatKey = modelPathKey(path)
	if (hasOwnRecord(values, flatKey)) return values[flatKey]
	return undefined
}

/**
 * Reconstruct one export's declared argument object from managed model values
 * (nested property-path objects or flat dotted property-path keys). A value
 * already nested at the binding's path is honoured too. Leaves with no
 * stored value fall back to their declared default when it is a concrete
 * value; unresolved `{ raw }` defaults are omitted so the function's own
 * default expression remains the sole authority. Groups with no resolved
 * leaves are omitted entirely.
 */
export function reconstructParameterArguments(
	bindings: ParameterBinding[],
	values: Record<string, unknown>
): Record<string, any> {
	const out: Record<string, any> = {}
	for (const binding of bindings) {
		let value = lookupByPath(values, binding.path)
		if (isRawDefault(value)) value = undefined
		if (value === undefined) {
			const fallback = binding.config.default
			if (fallback !== undefined && !isRawDefault(fallback)) value = fallback
		}
		if (value === undefined) continue
		let cursor = out
		for (const segment of binding.path.slice(0, -1)) {
			if (
				!Object.prototype.hasOwnProperty.call(cursor, segment) ||
				typeof cursor[segment] !== 'object' ||
				cursor[segment] === null
			) {
				setArgumentProperty(cursor, segment, {})
			}
			cursor = cursor[segment]
		}
		setArgumentProperty(cursor, binding.path[binding.path.length - 1]!, cloneValue(value))
	}
	return out
}
