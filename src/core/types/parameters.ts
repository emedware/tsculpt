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
	/** Owning bucket: 'model', 'builtin', or a library package name. */
	source?: string
	/** Library namespace (`lib:<package>:` key prefix); unset for model/builtin controls. */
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
 * One declared parameter leaf: an exact, case-sensitive label (`label`), the
 * structural destructuring path from the function's first argument to that
 * leaf (e.g. `['Dimensions', 'Rod diameter']`), and the local binding name.
 * Identity is the label alone — group, path and binding are presentation /
 * reconstruction details, so a saved value survives group moves and renames.
 */
export interface ParameterBinding {
	label: string
	path: string[]
	binding: string
	exportName?: string
	config: ParameterConfig
}

/** Two or more declarations of one label that do not agree on normalized metadata. */
export interface ParameterConflict {
	label: string
	declarations: { path: string; config: ParameterConfig }[]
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

/** Normalized identity of a declaration: everything except presentation (`group`). */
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
	const inner = binding.path.join(' > ')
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
 * Group bindings by exact label and report every label whose declarations
 * disagree on normalized type/args/default/unit. Neither declaration wins by
 * order: managed evaluation must stop and surface both paths.
 */
export function findParameterConflicts(bindings: ParameterBinding[]): ParameterConflict[] {
	const byLabel = new Map<string, ParameterBinding[]>()
	for (const binding of bindings) {
		const list = byLabel.get(binding.label) ?? []
		list.push(binding)
		byLabel.set(binding.label, list)
	}
	const conflicts: ParameterConflict[] = []
	for (const [label, decls] of byLabel) {
		if (decls.length < 2) continue
		const first = normalizeParameterConfig(decls[0]!.config)
		if (
			decls.every(
				(d) => !hasUnresolvedMetadata(d.config) && normalizeParameterConfig(d.config) === first
			)
		)
			continue
		conflicts.push({
			label,
			declarations: decls.map((d) => ({
				path: formatParameterPath(d),
				config: d.config,
			})),
		})
	}
	return conflicts
}

export function formatParameterConflicts(conflicts: ParameterConflict[]): string {
	return conflicts
		.map((conflict) => {
			const lines = conflict.declarations
				.map((d) => `  - ${d.path}: ${describeConfig(d.config)}`)
				.join('\n')
			const reason = conflict.declarations.some(({ config }) => hasUnresolvedMetadata(config))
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
	let current: unknown = values
	for (const segment of path) {
		if (
			typeof current !== 'object' ||
			current === null ||
			!Object.prototype.hasOwnProperty.call(current, segment)
		)
			return undefined
		current = (current as Record<string, unknown>)[segment]
	}
	return current
}

/**
 * Reconstruct one export's declared argument object from a flat label→value
 * map (the shared store). A value already nested at the binding's path is
 * also honoured, so direct nested calls keep working. Leaves with no stored
 * value fall back to their declared default when it is a concrete value;
 * unresolved `{ raw }` defaults are omitted so the function's own default
 * expression remains the sole authority ("executable only in the original
 * function"). Groups with no resolved leaves are omitted entirely.
 */
export function reconstructParameterArguments(
	bindings: ParameterBinding[],
	values: Record<string, unknown>
): Record<string, any> {
	const out: Record<string, any> = {}
	for (const binding of bindings) {
		let value: unknown
		if (Object.prototype.hasOwnProperty.call(values, binding.label)) value = values[binding.label]
		else value = lookupByPath(values, binding.path)
		// An unresolved {raw} sentinel stored in the value map (e.g. seeded
		// from a config default) is treated as absent, never passed through.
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
