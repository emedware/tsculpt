import { type Document, isAlias, isSeq, parseDocument, stringify as yamlStringify } from 'yaml'
import { globalsConfig } from './globals'
import type { ParameterConfig, ParametersConfig } from './types/parameters'

/**
 * Portable parameter documents (version 1): one value per exact label,
 * generation keys, and library buckets namespaced by package then label.
 *
 * ```yaml
 * version: 1
 * model:
 *   Rod diameter: 19
 *   Show rods: true
 * generation:
 *   grain: 0.25
 * libraries:
 *   gear-lib:
 *     Tooth count: 12
 * ```
 *
 * YAML and JSON share one strict decoder. Duplicate keys are detected while
 * parsing (before any object construction), custom tags, anchors/aliases,
 * non-finite numbers and unsafe keys are rejected, and every failure names
 * the document path so callers can leave prior state and output files
 * untouched (atomic load). Missing buckets default to empty maps (partial
 * documents); unspecified labels keep their declaration defaults. Values
 * are bare numbers/booleans in the unit declared by the config; an optional
 * unit-qualified `{value, unit}` object is accepted only when its unit
 * exactly matches the declared unit and normalizes to the bare value.
 */

export const PARAMETER_DOCUMENT_VERSION = 1

export interface ParameterDocument {
	version: typeof PARAMETER_DOCUMENT_VERSION
	/** Model values keyed by exact label. */
	model: Record<string, unknown>
	/** Built-in generation keys (see `globalsConfig`). */
	generation: Record<string, unknown>
	/** Library buckets: package -> label -> value. */
	libraries: Record<string, Record<string, unknown>>
}

/** Typed value buckets before validation against a declaration config. */
export interface ParameterSnapshot {
	model: Record<string, unknown>
	generation: Record<string, unknown>
	libraries: Record<string, Record<string, unknown>>
}

export type ParameterDocumentFormat = 'yaml' | 'json'

/** One ordered layer of values with its source name, lowest first. */
export interface ParameterFileEntry {
	values: Record<string, unknown>
	source: 'declaration defaults' | 'project defaultParams' | string
}

export interface ResolvedParameterLayer {
	values: Record<string, unknown>
	sources: Record<string, string>
}

export interface ResolvedParameterSource {
	value: unknown
	source: string
}

/** Declared generation keys validated against `globalsConfig`. */
const GENERATION_KEYS = new Set(Object.keys(globalsConfig))

/** Keys that must never become object properties from a document. */
const UNSAFE_KEYS = new Set(['__proto__', 'prototype', 'constructor'])

const TOP_LEVEL_KEYS = new Set(['version', 'model', 'generation', 'libraries'])

function documentError(path: string, detail: string): Error {
	return new Error(`${path}: ${detail}`)
}

function hasOwn(record: object, key: string): boolean {
	return Object.prototype.hasOwnProperty.call(record, key)
}

/** Assign as an own data property so document keys such as `__proto__` or
 * `toString` can never invoke setters or shadow through the prototype chain. */
function setOwn(record: Record<string, unknown>, key: string, value: unknown): void {
	Object.defineProperty(record, key, {
		value,
		enumerable: true,
		writable: true,
		configurable: true,
	})
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Convert a parsed YAML document to plain data without constructing objects
 * from document keys directly into risky shapes: duplicate keys already
 * reported by the parser, custom tags and anchor merges are rejected, and
 * non-finite scalars are refused (they cannot be written back portably).
 */
function yamlNodeToPlain(node: unknown, path: string, seenAnchors: Set<unknown>): unknown {
	if (node === null || node === undefined) return null
	if (typeof node === 'string' || typeof node === 'boolean') return node
	if (typeof node === 'number') {
		if (!Number.isFinite(node)) throw documentError(path, 'non-finite numbers are not allowed')
		return node
	}
	if (typeof node !== 'object') throw documentError(path, `unsupported YAML value: ${String(node)}`)
	// Aliases (`*x`) must be rejected before any fallback: the `yaml` package's
	// `Alias` node carries no string `.type` (its type lives behind a symbol),
	// so a `(node).type === 'ALIAS'` check misses it and the node would fall
	// through to the plain-record walk, leaking `{ source, range }` metadata
	// as a parameter value. `isAlias` (and an `instanceof Alias` equivalent
	// via the constructor name check in `isAlias`) recognizes the real node.
	if (isAlias(node) || (node as { type?: unknown }).type === 'ALIAS') {
		// Aliases resolve to anchored subtrees; reject to keep decode linear
		// and free of shared-reference surprises. Anchored scalars are
		// written out literally by the encoder, so no round trip needs them.
		throw documentError(path, 'anchors and aliases are not allowed in parameter files')
	}
	const nodeAnchor = (node as { anchor?: unknown }).anchor
	if (nodeAnchor !== undefined && nodeAnchor !== null)
		throw documentError(path, 'anchors and aliases are not allowed in parameter files')
	const tag = (node as { tag?: unknown }).tag
	// Custom tags (!foo) are rejected; core-schema tags (!!str/!!int/…) also
	// change the value's type silently, so the data-only decoder rejects
	// every explicit tag rather than guessing the author's intent.
	if (tag !== undefined && tag !== null)
		throw documentError(path, `tags are not allowed in parameter files (found "${String(tag)}")`)
	// Scalar nodes carry their resolved value in `.value`; unwrap before the
	// map/sequence checks below (a scalar must never be treated as a record).
	if ('value' in node && !('items' in node)) {
		const scalar = (node as { value: unknown }).value
		if (typeof scalar === 'number' && !Number.isFinite(scalar))
			throw documentError(path, 'non-finite numbers are not allowed')
		if (
			scalar === null ||
			typeof scalar === 'string' ||
			typeof scalar === 'boolean' ||
			typeof scalar === 'number'
		)
			return scalar
		throw documentError(path, 'unsupported YAML scalar in parameter file')
	}
	if (Array.isArray(node)) {
		if (seenAnchors.has(node)) throw documentError(path, 'recursive YAML value')
		seenAnchors.add(node)
		const out = node.map((item) => yamlNodeToPlain(item, path, seenAnchors))
		seenAnchors.delete(node)
		return out
	}
	if (isSeq(node)) {
		// YAML sequences (flow `[a, b]` and block `- a` alike): items are
		// value nodes, not pairs — walk them as a plain array. Without this
		// branch a sequence fell into the map walk below and crashed on the
		// missing pair key.
		if (seenAnchors.has(node)) throw documentError(path, 'recursive YAML value')
		seenAnchors.add(node)
		const out = node.items.map((item) => yamlNodeToPlain(item, path, seenAnchors))
		seenAnchors.delete(node)
		return out
	}
	// YAMLMap from the `yaml` package: walk its items directly so pair
	// order, duplicate reporting and merge keys (`<<`) stay visible.
	const items = (node as { items?: unknown }).items
	if (Array.isArray(items)) {
		const out: Record<string, unknown> = {}
		const seen = new Set<string>()
		for (const pair of items as { key: unknown; value: unknown }[]) {
			const keyNode = pair.key as { value?: unknown; tag?: unknown; type?: unknown }
			if (isAlias(pair.key) || (pair.key as { type?: unknown })?.type === 'ALIAS')
				throw documentError(path, 'anchors and aliases are not allowed in parameter files')
			const keyAnchor = (pair.key as { anchor?: unknown })?.anchor
			if (keyAnchor !== undefined && keyAnchor !== null)
				throw documentError(path, 'anchors and aliases are not allowed in parameter files')
			const keyTag = (pair.key as { tag?: unknown }).tag
			if (keyTag !== undefined && keyTag !== null)
				throw documentError(
					path,
					`tags are not allowed in parameter files (found "${String(keyTag)}")`
				)
			const rawKey =
				keyNode && typeof keyNode === 'object' && 'value' in keyNode ? keyNode.value : pair.key
			if (typeof rawKey !== 'string')
				throw documentError(path, `parameter keys must be strings, got ${typeof rawKey}`)
			if (rawKey === '<<')
				throw documentError(path, 'YAML merge keys (<<) are not allowed in parameter files')
			if (UNSAFE_KEYS.has(rawKey))
				throw documentError(path, `unsafe key "${rawKey}" is not allowed`)
			if (seen.has(rawKey)) throw documentError(path, `duplicate key "${rawKey}"`)
			seen.add(rawKey)
			// defineProperty so even a slipped-through dangerous key cannot
			// mutate prototypes (constructor/prototype handled above too).
			Object.defineProperty(out, rawKey, {
				value: yamlNodeToPlain(pair.value, path, seenAnchors),
				enumerable: true,
				writable: true,
				configurable: true,
			})
		}
		return out
	}
	// Fallback for plain JS values the parser may already have resolved.
	if (isPlainRecord(node)) {
		const out: Record<string, unknown> = {}
		for (const [key, value] of Object.entries(node)) {
			if (UNSAFE_KEYS.has(key)) throw documentError(path, `unsafe key "${key}" is not allowed`)
			Object.defineProperty(out, key, {
				value: yamlNodeToPlain(value, path, seenAnchors),
				enumerable: true,
				writable: true,
				configurable: true,
			})
		}
		return out
	}
	throw documentError(path, 'unsupported YAML value in parameter file')
}

/**
 * Parse document text into plain data. Format is inferred from the file
 * extension (`.json` -> JSON, otherwise YAML); JSON text is also valid YAML,
 * so both go through the same duplicate/tag/nonfinite checks — JSON
 * duplicates are therefore refused exactly like YAML duplicates instead of
 * silently overwriting via `JSON.parse`.
 */
export function parseParameterDocumentText(
	text: string,
	path: string,
	format?: ParameterDocumentFormat
): unknown {
	const fmt = format ?? (path.toLowerCase().endsWith('.json') ? 'json' : 'yaml')
	if (fmt === 'json') {
		// Validate JSON syntax strictly first (gives precise JSON errors),
		// then re-parse through the YAML data-only walker for duplicate
		// detection. Flow-style JSON is a YAML subset.
		try {
			JSON.parse(text)
		} catch (error) {
			throw documentError(
				path,
				`invalid JSON: ${error instanceof Error ? error.message : String(error)}`
			)
		}
	}
	let parsed: Document
	try {
		parsed = parseDocument(text, { uniqueKeys: true })
	} catch (error) {
		throw documentError(
			path,
			`invalid ${fmt.toUpperCase()}: ${error instanceof Error ? error.message : String(error)}`
		)
	}
	if (parsed.errors.length > 0) {
		const first = parsed.errors[0]!
		throw documentError(
			path,
			`${fmt.toUpperCase()} parse failed: ${first.message.split('\n')[0] ?? first.message}`
		)
	}
	if (parsed.contents === null || parsed.contents === undefined)
		throw documentError(path, 'empty parameter document')
	return yamlNodeToPlain(parsed.contents, path, new Set())
}

function requireBucket(
	root: Record<string, unknown>,
	key: 'model' | 'generation',
	path: string
): Record<string, unknown> {
	const value = root[key]
	if (value === undefined) return {}
	if (!isPlainRecord(value))
		throw documentError(path, `"${key}" must be a mapping of label to value`)
	return value
}

/** Decode plain parsed data into a version-1 document, rejecting unknown keys. */
export function decodeParameterDocument(parsed: unknown, path: string): ParameterDocument {
	if (!isPlainRecord(parsed)) throw documentError(path, 'parameter document must be a mapping')
	for (const key of Object.keys(parsed)) {
		if (!TOP_LEVEL_KEYS.has(key) && !UNSAFE_KEYS.has(key))
			throw documentError(path, `unknown key "${key}"`)
		if (UNSAFE_KEYS.has(key)) throw documentError(path, `unsafe key "${key}" is not allowed`)
	}
	const version = parsed.version
	if (version === undefined)
		throw documentError(path, `missing "version"; expected version ${PARAMETER_DOCUMENT_VERSION}`)
	if (version !== PARAMETER_DOCUMENT_VERSION)
		throw documentError(
			path,
			`incompatible version ${JSON.stringify(version)}; expected version ${PARAMETER_DOCUMENT_VERSION}`
		)
	const model = requireBucket(parsed, 'model', path)
	const generation = requireBucket(parsed, 'generation', path)
	// `libraries` uses an explicit undefined check (not `?? {}`) so an
	// explicit null (YAML `libraries:` or JSON `"libraries": null`) is
	// rejected like `model: null` / `generation: null` instead of silently
	// becoming an empty map.
	const rawLibraries = parsed.libraries === undefined ? {} : parsed.libraries
	if (!isPlainRecord(rawLibraries))
		throw documentError(path, '"libraries" must be a mapping of package to bucket')
	const libraries: Record<string, Record<string, unknown>> = {}
	for (const [pkg, bucket] of Object.entries(rawLibraries)) {
		if (UNSAFE_KEYS.has(pkg)) throw documentError(path, `unsafe library package "${pkg}"`)
		if (!isPlainRecord(bucket))
			throw documentError(path, `library "${pkg}" must be a mapping of label to value`)
		setOwn(libraries, pkg, bucket)
	}
	// Non-finite values can also arrive via JSON.parse overflow (1e999 ->
	// Infinity); the YAML walker rejects literal .inf/.nan, so check the
	// decoded plain values again for both formats.
	const checkFinite = (value: unknown, where: string): void => {
		if (typeof value === 'number' && !Number.isFinite(value))
			throw documentError(path, `non-finite value at ${where}`)
		if (Array.isArray(value)) value.forEach((v, i) => checkFinite(v, `${where}[${i}]`))
		else if (isPlainRecord(value))
			for (const [k, v] of Object.entries(value)) checkFinite(v, `${where}.${k}`)
	}
	for (const [key, value] of Object.entries(model)) checkFinite(value, `model.${key}`)
	for (const [key, value] of Object.entries(generation)) checkFinite(value, `generation.${key}`)
	for (const [pkg, bucket] of Object.entries(libraries))
		for (const [key, value] of Object.entries(bucket)) checkFinite(value, `libraries.${pkg}.${key}`)
	return { version: PARAMETER_DOCUMENT_VERSION, model, generation, libraries }
}

function assertPortableValue(value: unknown, where: string, path: string): void {
	if (typeof value === 'number' && !Number.isFinite(value))
		throw documentError(path, `non-finite value at ${where}`)
	if (Array.isArray(value)) value.forEach((v, i) => assertPortableValue(v, `${where}[${i}]`, path))
	else if (isPlainRecord(value))
		for (const [k, v] of Object.entries(value)) {
			if (UNSAFE_KEYS.has(k)) throw documentError(path, `unsafe key "${k}" at ${where}`)
			assertPortableValue(v, `${where}.${k}`, path)
		}
	else if (value !== null && typeof value === 'object')
		throw documentError(path, `unsupported value at ${where}`)
}

function sortedRecord(values: Record<string, unknown>): Record<string, unknown> {
	const out: Record<string, unknown> = {}
	for (const key of Object.keys(values).sort()) setOwn(out, key, values[key])
	return out
}

/** Encode a snapshot as a complete version-1 document (empty buckets omitted for readability, always decodable). */
export function encodeParameterDocument(
	snapshot: ParameterSnapshot,
	format: ParameterDocumentFormat = 'yaml'
): string {
	const path = format === 'json' ? '<json>' : '<yaml>'
	assertPortableValue(snapshot.model, 'model', path)
	assertPortableValue(snapshot.generation, 'generation', path)
	assertPortableValue(snapshot.libraries, 'libraries', path)
	const doc: Record<string, unknown> = { version: PARAMETER_DOCUMENT_VERSION }
	if (Object.keys(snapshot.model).length) doc.model = sortedRecord(snapshot.model)
	if (Object.keys(snapshot.generation).length) doc.generation = sortedRecord(snapshot.generation)
	if (Object.keys(snapshot.libraries).length) {
		const libs: Record<string, unknown> = {}
		for (const pkg of Object.keys(snapshot.libraries).sort())
			setOwn(libs, pkg, sortedRecord(snapshot.libraries[pkg]!))
		doc.libraries = libs
	}
	return format === 'json' ? `${JSON.stringify(doc, null, 2)}\n` : yamlStringify(doc)
}

/** Format a full document object as YAML or JSON text. */
export function formatParameterDocument(
	document: ParameterDocument,
	format: ParameterDocumentFormat = 'yaml'
): string {
	const path = format === 'json' ? '<json>' : '<yaml>'
	if (document.version !== PARAMETER_DOCUMENT_VERSION)
		throw documentError(
			path,
			`incompatible version ${JSON.stringify(document.version)}; expected version ${PARAMETER_DOCUMENT_VERSION}`
		)
	return encodeParameterDocument(
		{
			model: document.model ?? {},
			generation: document.generation ?? {},
			libraries: document.libraries ?? {},
		},
		format
	)
}

/** Format parsed text (or an already-decoded document) back out; helper for `--save-params`. */
export function stringifyParameterDocument(
	document: ParameterDocument,
	format: ParameterDocumentFormat = 'yaml'
): string {
	return formatParameterDocument(document, format)
}

/**
 * Rename legacy labels through an alias map (old -> new). When both spellings
 * are present the pair is ambiguous and rejected — neither value silently wins.
 */
export function applyAliases(
	values: Record<string, unknown>,
	aliases: Record<string, string>,
	path = '<document>'
): Record<string, unknown> {
	const out: Record<string, unknown> = {}
	for (const [key, value] of Object.entries(values)) {
		// Own-property lookup only: an inherited `Object.prototype` member
		// (`toString`, `constructor`, …) must never be mistaken for an alias
		// target, and `in` must never treat prototype members as present keys.
		const target = hasOwn(aliases, key) ? aliases[key] : undefined
		if (target === undefined) {
			if (hasOwn(out, key))
				throw documentError(path, `duplicate key "${key}" after alias migration`)
			setOwn(out, key, value)
			continue
		}
		if (typeof target !== 'string' || target === '')
			throw documentError(path, `invalid migration alias target for "${key}"`)
		if (hasOwn(values, target) || hasOwn(out, target))
			throw documentError(
				path,
				`conflicting migration aliases for "${target}" ("${key}" and "${target}" both present)`
			)
		setOwn(out, target, value)
	}
	return out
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
		case 'Union':
			return true
		default:
			return true
	}
}

/**
 * Effective `Exponential<R>` range, matching `Parameter.vue`: the slider
 * works in log space between `-log(R)` and `+log(R)` with `R` falling back
 * to 10 for missing, non-finite, non-positive or unresolved (`{raw}`)
 * arguments, so admissible values are `exp(slider) ∈ [1/R, R]` (for
 * `grain = Exponential<20>`, approximately `0.05..20`) and always positive.
 */
function exponentialRange(config: ParameterConfig): number {
	const raw = config.args?.[0]
	const range = typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : 10
	return range || 10
}

function exponentialBounds(config: ParameterConfig): readonly [number, number] {
	const range = exponentialRange(config)
	return [Math.min(range, 1 / range), Math.max(range, 1 / range)]
}

/**
 * Validate one value against its declared config and return the bare value
 * to store: type, finite number, Decimal/Integer bounds, Exponential range
 * and union choices are checked, and a unit-qualified object
 * (`{ value, unit }`) is unwrapped to its bare value.
 *
 * Units: document values are bare numbers in the unit declared by the
 * config (`config.unit` is a presentation label such as `"mm"`). The only
 * accepted unit-bearing representation is `{ value: <number>, unit: "<u>" }`
 * whose `unit` exactly matches the declared unit; a mismatched unit, a unit
 * where none is declared, a malformed unit object, or a unit-suffixed
 * string such as `"19mm"` is rejected with the document path. On success
 * the normalized value is the bare number (the declared unit is implied by
 * the config, so re-encoding writes the bare form).
 */
function validateValue(
	label: string,
	config: ParameterConfig,
	value: unknown,
	path: string,
	where = `model.${label}`
): unknown {
	const declaredUnit =
		typeof config.unit === 'string' && config.unit !== '' ? config.unit : undefined
	const unitSuffix = declaredUnit ? ` (${declaredUnit})` : ''
	if (isPlainRecord(value) && hasOwn(value, 'unit')) {
		const keys = Object.keys(value)
		if (!hasOwn(value, 'value') || keys.some((k) => k !== 'value' && k !== 'unit'))
			throw documentError(
				path,
				`${where} is a malformed unit-qualified value; expected {value, unit}`
			)
		const unit = value.unit
		if (typeof unit !== 'string' || unit === '')
			throw documentError(path, `${where} unit must be a non-empty string`)
		if (declaredUnit === undefined)
			throw documentError(
				path,
				`${where} carries unit "${unit}" but no unit is declared for "${label}"; unit mismatch (values are bare numbers in the declared unit)`
			)
		if (unit !== declaredUnit)
			throw documentError(
				path,
				`${where} unit mismatch: document unit "${unit}" does not match declared unit "${declaredUnit}"`
			)
		return validateValue(label, config, value.value, path, where)
	}
	if (typeof value === 'number' && !Number.isFinite(value))
		throw documentError(path, `non-finite value for "${label}"`)
	if (
		typeof value === 'string' &&
		(config.type === 'Decimal' || config.type === 'Integer' || config.type === 'Exponential') &&
		/^\s*[-+]?(?:\d|\.\d)/.test(value) &&
		/[a-zA-Z%°µ]/.test(value)
	)
		throw documentError(
			path,
			`${where} must be a bare number${declaredUnit ? ` in ${declaredUnit}` : ''}; unit-qualified strings are not allowed (got ${JSON.stringify(value)})`
		)
	if (!matchesType(config.type, value)) {
		const got = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value
		throw documentError(
			path,
			`${where} must be ${config.type === 'boolean' ? 'a boolean' : config.type === 'Integer' ? 'an integer' : config.type === 'Vector2' || config.type === 'Vector3' ? `a ${config.type}` : 'a number'}, got ${got}`
		)
	}
	if (config.type === 'Decimal' || config.type === 'Integer') {
		const [min, max] = config.args ?? []
		if (typeof min === 'number' && Number.isFinite(min) && (value as number) < min)
			throw documentError(
				path,
				`${where} ${value} is below the declared minimum ${min}${unitSuffix}`
			)
		if (typeof max === 'number' && Number.isFinite(max) && (value as number) > max)
			throw documentError(
				path,
				`${where} ${value} exceeds the declared maximum ${max}${unitSuffix}`
			)
	}
	if (config.type === 'Exponential') {
		const numeric = value as number
		const [min, max] = exponentialBounds(config)
		if (!(numeric > 0))
			throw documentError(
				path,
				`${where} ${value} must be positive (Exponential values lie in ${min}..${max})${unitSuffix}`
			)
		if (numeric < min)
			throw documentError(
				path,
				`${where} ${value} is below the declared minimum ${min} (Exponential range ${min}..${max})${unitSuffix}`
			)
		if (numeric > max)
			throw documentError(
				path,
				`${where} ${value} exceeds the declared maximum ${max} (Exponential range ${min}..${max})${unitSuffix}`
			)
	}
	if (config.type === 'Union' && config.args?.length) {
		if (!config.args.some((choice) => Object.is(choice, value)))
			throw documentError(
				path,
				`${where} must be one of ${config.args.map((c) => JSON.stringify(c)).join(', ')}, got ${JSON.stringify(value)}`
			)
	}
	return value
}

/** Options for `normalizeParameterSnapshot`. */
export interface NormalizeParameterSnapshotOptions {
	/** Alias migrations for renamed labels (old -> new), applied to the model map. */
	aliases?: Record<string, string>
	/** Document path named in every error. */
	path?: string
	/**
	 * Declared library configs used to validate library buckets. Either a
	 * per-package map (`package -> label -> config`, bare labels) or a flat
	 * viewer-style config keyed by `lib:<package>:<label>`. When omitted,
	 * library buckets pass through (only unsafe keys / non-finite values are
	 * refused); when supplied (even `{}`), unknown packages/labels reject.
	 */
	libraryConfig?: Record<string, ParametersConfig> | ParametersConfig
	/** Alias for `libraryConfig`. */
	librariesConfig?: Record<string, ParametersConfig> | ParametersConfig
	/** Generation config (defaults to `globalsConfig`). */
	generationConfig?: ParametersConfig
	/** Alias for `generationConfig`. */
	globalConfig?: ParametersConfig
	/** Alias for `generationConfig`. */
	globalsConfig?: ParametersConfig
	/** Alias for `generationConfig`. */
	globals?: ParametersConfig
	/**
	 * When false, model values are not checked against `config` (unsafe keys
	 * and non-finite/non-portable values are still refused); generation and
	 * library validation still apply. Used by the viewer load path when no
	 * model config is available.
	 */
	validateModel?: boolean
}

function isParameterConfigLike(value: unknown): value is ParameterConfig {
	return (
		isPlainRecord(value) &&
		hasOwn(value, 'type') &&
		typeof (value as { type?: unknown }).type === 'string'
	)
}

/** Normalize a library config (per-package or flat `lib:` keys) to per-package bare-label configs. */
function normalizeLibraryConfig(
	input: Record<string, ParametersConfig> | ParametersConfig
): Record<string, ParametersConfig> {
	const out: Record<string, ParametersConfig> = {}
	const wildcard: ParametersConfig = {}
	let hasWildcard = false
	for (const [key, value] of Object.entries(input)) {
		if (isParameterConfigLike(value)) {
			// Flat viewer key `lib:<pkg>:<label>`, or a bare label applying to any package.
			if (key.startsWith('lib:')) {
				const rest = key.slice('lib:'.length)
				const sep = rest.indexOf(':')
				if (sep > 0) {
					const pkg = rest.slice(0, sep)
					const label = rest.slice(sep + 1)
					const bucket = hasOwn(out, pkg) ? out[pkg]! : {}
					setOwn(bucket as Record<string, unknown>, label, value)
					out[pkg] = bucket
					continue
				}
			}
			setOwn(wildcard as Record<string, unknown>, key, value)
			hasWildcard = true
			continue
		}
		if (isPlainRecord(value)) {
			// Per-package bucket: package -> label -> config.
			const bucket: ParametersConfig = {}
			for (const [label, cfg] of Object.entries(value)) {
				if (isParameterConfigLike(cfg)) bucket[label] = cfg
			}
			out[key] = bucket
		}
	}
	if (hasWildcard) out['*'] = wildcard
	return out
}

function declaredConfig(config: ParametersConfig, key: string): ParameterConfig | undefined {
	if (!hasOwn(config, key)) return undefined
	const declared = config[key]
	return declared && typeof declared === 'object' ? declared : undefined
}

/**
 * Normalize a document/snapshot into one typed snapshot before any export:
 * unknown labels/keys, type/unit/bound violations throw with the document
 * path and nothing is partially applied. Generation keys are checked
 * against `globalsConfig` (or a supplied generation config); library
 * buckets are checked against a supplied library config, or pass through
 * (unsafe keys and non-finite values are still refused) when none is given.
 *
 * `aliases` migrates renamed labels; ambiguous old/new pairs are rejected.
 * `path` names the document in every error.
 */
export function normalizeParameterSnapshot(
	snapshot: ParameterSnapshot | ParameterDocument,
	config: ParametersConfig,
	options: NormalizeParameterSnapshotOptions = {}
): ParameterSnapshot {
	const path = options.path ?? '<document>'
	const rawModel = snapshot.model ?? {}
	const model: Record<string, unknown> = options.aliases
		? applyAliases(rawModel, options.aliases, path)
		: {}
	if (!options.aliases) for (const [k, v] of Object.entries(rawModel)) setOwn(model, k, v)
	const validateModel = options.validateModel ?? true
	for (const key of Object.keys(model)) {
		if (UNSAFE_KEYS.has(key)) throw documentError(path, `unsafe key "${key}" is not allowed`)
		if (!validateModel) {
			assertPortableValue(model[key], `model.${key}`, path)
			continue
		}
		// Own-property lookup only: inherited members such as `toString` must
		// never resolve to a declared config and accept arbitrary values.
		const declared = declaredConfig(config, key)
		if (!declared) throw documentError(path, `unknown model parameter "${key}"`)
		setOwn(model, key, validateValue(key, declared, model[key], path, `model.${key}`))
	}
	const generationConfig =
		options.generationConfig ??
		options.globalConfig ??
		options.globalsConfig ??
		options.globals ??
		globalsConfig
	const generation: Record<string, unknown> = {}
	for (const [key, value] of Object.entries(snapshot.generation ?? {})) {
		if (UNSAFE_KEYS.has(key)) throw documentError(path, `unsafe key "${key}" is not allowed`)
		const declared = declaredConfig(generationConfig, key)
		if (!declared) throw documentError(path, `unknown generation key "${key}"`)
		// Delegates type, Decimal/Integer bounds, Exponential range and unit
		// handling to the shared validator (e.g. `grain` must lie in 0.05..20).
		setOwn(generation, key, validateValue(key, declared, value, path, `generation.${key}`))
	}
	const libraryConfigInput = options.libraryConfig ?? options.librariesConfig
	const perPackageLibraryConfig =
		libraryConfigInput !== undefined ? normalizeLibraryConfig(libraryConfigInput) : undefined
	const libraries: Record<string, Record<string, unknown>> = {}
	for (const [pkg, bucket] of Object.entries(snapshot.libraries ?? {})) {
		if (UNSAFE_KEYS.has(pkg)) throw documentError(path, `unsafe library package "${pkg}"`)
		// A library package is validated whenever a library config is supplied,
		// even when its bucket is empty: an empty bucket must not bypass the
		// unknown-package check (typos stay errors, not silently accepted).
		let pkgConfig: ParametersConfig | undefined
		if (perPackageLibraryConfig !== undefined) {
			const known = hasOwn(perPackageLibraryConfig, pkg) || hasOwn(perPackageLibraryConfig, '*')
			if (!known) throw documentError(path, `unknown library "${pkg}"`)
			pkgConfig = hasOwn(perPackageLibraryConfig, pkg)
				? perPackageLibraryConfig[pkg]
				: perPackageLibraryConfig['*']
		}
		const copy: Record<string, unknown> = {}
		if (pkg === 'tsculpt/manufacturing' && !hasOwn(bucket, 'Input allowance mode')) {
			const allowance = bucket['Input allowance per side']
			const modeDeclared =
				pkgConfig !== undefined && declaredConfig(pkgConfig, 'Input allowance mode') !== undefined
			if (
				typeof allowance === 'number' &&
				Number.isFinite(allowance) &&
				(pkgConfig === undefined || modeDeclared)
			) {
				// Legacy saved printing settings used zero for automatic and
				// non-zero values for explicit overrides.
				setOwn(copy, 'Input allowance mode', allowance === 0 ? 'automatic' : 'explicit')
			}
		}
		for (const [key, value] of Object.entries(bucket)) {
			if (UNSAFE_KEYS.has(key)) throw documentError(path, `unsafe key "${key}" in library "${pkg}"`)
			if (pkgConfig !== undefined) {
				// Own-property lookup only (see model above).
				const declared = declaredConfig(pkgConfig, key)
				if (!declared)
					throw documentError(path, `unknown library parameter "${key}" in library "${pkg}"`)
				setOwn(copy, key, validateValue(key, declared, value, path, `libraries.${pkg}.${key}`))
				continue
			}
			assertPortableValue(value, `libraries.${pkg}.${key}`, path)
			setOwn(copy, key, value)
		}
		setOwn(libraries, pkg, copy)
	}
	return { model, generation, libraries }
}

/**
 * Merge ordered value layers (lowest first): declaration defaults, project
 * `defaultParams`, ordered profiles, document values, explicit `--params`.
 * Later layers win per key; the winning source is retained for display.
 *
 * When `aliases` (or `{ aliases }`) is supplied, migration is applied
 * **per layer before merging**: an old spelling in a later layer overrides
 * the canonical spelling from an earlier layer instead of conflicting with
 * it, ambiguous old/new pairs *within one layer* still reject, and sources
 * are keyed by the canonical label that won.
 */
export function resolveParameterLayers(
	entries: ParameterFileEntry[],
	aliasesOrOptions?: Record<string, string> | { aliases?: Record<string, string> }
): ResolvedParameterLayer {
	let aliases: Record<string, string> | undefined
	if (aliasesOrOptions !== undefined) {
		if (
			isPlainRecord(aliasesOrOptions) &&
			hasOwn(aliasesOrOptions, 'aliases') &&
			isPlainRecord((aliasesOrOptions as { aliases?: unknown }).aliases) &&
			Object.keys(aliasesOrOptions).length === 1
		)
			aliases = (aliasesOrOptions as { aliases: Record<string, string> }).aliases
		else aliases = aliasesOrOptions as Record<string, string>
	}
	const values: Record<string, unknown> = {}
	const sources: Record<string, string> = {}
	for (const entry of entries) {
		const layerValues = aliases ? applyAliases(entry.values, aliases, entry.source) : entry.values
		for (const [key, value] of Object.entries(layerValues)) {
			if (value === undefined) continue
			setOwn(values, key, value)
			setOwn(sources, key, entry.source)
		}
	}
	return { values, sources }
}

/** Per-key winning value + source, for resolution display (`--save-params`, viewer). */
export function resolveParameterSources(
	entries: ParameterFileEntry[],
	aliasesOrOptions?: Record<string, string> | { aliases?: Record<string, string> }
): Record<string, ResolvedParameterSource> {
	const { values, sources } = resolveParameterLayers(entries, aliasesOrOptions)
	const out: Record<string, ResolvedParameterSource> = {}
	for (const key of Object.keys(values))
		setOwn(out, key, { value: values[key], source: sources[key]! })
	return out
}

/** Known generation keys (documented in the format reference). */
export const KNOWN_GENERATION_KEYS = [...GENERATION_KEYS]
