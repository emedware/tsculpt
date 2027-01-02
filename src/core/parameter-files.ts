import { type Document, isAlias, isSeq, parseDocument, stringify as yamlStringify } from 'yaml'
import { getModuleGlobalRegistration, listModuleGlobalRegistrations } from './module-globals'
import {
	type ParameterConfig,
	type ParametersConfig,
	flattenModelValues,
	isSafeModelSegment,
	isUnitQualifiedValue,
	nestModelValues,
} from './types/parameters'

/**
 * Portable parameter documents (version 2): one value per model identifier
 * path, plus module-global buckets keyed by module identity.
 *
 * ```yaml
 * version: 2
 * model:
 *   rodDiameter: 19
 *   showRods: true
 * globals:
 *   tsculpt/generation:
 *     grain: 0.25
 * ```
 *
 * YAML and JSON share one strict decoder. Duplicate keys are detected while
 * parsing (before any object construction), custom tags, anchors/aliases,
 * non-finite numbers and unsafe keys are rejected, and every failure names
 * the document path so callers can leave prior state and output files
 * untouched (atomic load). Missing buckets default to empty maps (partial
 * documents); unspecified fields keep their declaration defaults. Values
 * are bare numbers/booleans in the unit declared by the config; an optional
 * unit-qualified `{value, unit}` object is accepted only when its unit
 * exactly matches the declared unit and normalizes to the bare value.
 */

export const PARAMETER_DOCUMENT_VERSION = 2

export interface ParameterDocument {
	version: typeof PARAMETER_DOCUMENT_VERSION
	/** Model values keyed by identifier path. */
	model: Record<string, unknown>
	/** Module-global buckets: module identity -> identifier path -> value. */
	globals: Record<string, Record<string, unknown>>
}

/** Typed value buckets before validation against a declaration config. */
export interface ParameterSnapshot {
	model: Record<string, unknown>
	globals: Record<string, Record<string, unknown>>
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

/** Keys that must never become object properties from a document. */
const UNSAFE_KEYS = new Set(['__proto__', 'prototype', 'constructor'])

const TOP_LEVEL_KEYS = new Set(['version', 'model', 'globals'])

/** Removed caption spellings for built-in module-global fields (diagnostic only; never accepted). */
const LEGACY_CAPTION_FIELDS: Record<string, string> = {
	Printer: 'printer',
	'Printer model': 'printerModel',
	'Nozzle diameter': 'nozzleDiameter',
	'Layer height': 'layerHeight',
	'Build volume X': 'buildVolumeX',
	'Build volume Y': 'buildVolumeY',
	'Build volume Z': 'buildVolumeZ',
	Material: 'material',
	'Material density': 'materialDensity',
	'Material shrinkage XY': 'materialShrinkageXy',
	'Material shrinkage Z': 'materialShrinkageZ',
	'Minimum wall guidance': 'minimumWallGuidance',
	Fit: 'fit',
	'Input allowance mode': 'inputAllowanceMode',
	'Input allowance per side': 'inputAllowancePerSide',
	Orientation: 'orientation',
	'Feature class': 'featureClass',
	'Compensation enabled': 'compensationEnabled',
	'XY shrinkage': 'xyShrinkage',
	'Z shrinkage': 'zShrinkage',
	'Hole correction per side': 'holeCorrectionPerSide',
	'First-layer relief': 'firstLayerRelief',
	'Effective XY shrinkage': 'effectiveXyShrinkage',
	'Effective Z shrinkage': 'effectiveZShrinkage',
	'Minimum wall': 'minimumWall',
	'Minimum feature size': 'minimumFeatureSize',
	'Overhang threshold': 'overhangThreshold',
	Grain: 'grain',
	Tolerance: 'tolerance',
	'Angle tolerance': 'angleTolerance',
	'Max edge length': 'maxEdgeLength',
	'Min edge length': 'minEdgeLength',
}

function legacyGlobalModuleMessage(moduleId: string): string | undefined {
	if (!moduleId.startsWith('lib:')) return undefined
	const rest = moduleId.slice('lib:'.length)
	const sep = rest.lastIndexOf(':')
	if (sep > 0) {
		const moduleName = rest.slice(0, sep)
		const caption = rest.slice(sep + 1)
		const identifier = LEGACY_CAPTION_FIELDS[caption]
		return identifier
			? `removed encoded library module "${moduleId}"; use globals.${moduleName}.${identifier} (module "${moduleName}", identifier "${identifier}")`
			: `removed encoded library module "${moduleId}"; use globals keyed by module "${moduleName}" with identifier field paths`
	}
	return `removed encoded library module "${moduleId}"; use globals keyed by module "${rest}" with identifier field paths`
}

function legacyCaptionFieldMessage(moduleId: string, fieldPath: string): string | undefined {
	const identifier = LEGACY_CAPTION_FIELDS[fieldPath]
	if (!identifier) return undefined
	return `legacy caption-keyed global field "${fieldPath}" in module "${moduleId}"; use identifier "${identifier}" at globals.${moduleId}.${identifier}`
}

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

function assertSafeModelKeys(value: unknown, path: string, prefix: string[] = []): void {
	if (!isPlainRecord(value)) return
	for (const [key, child] of Object.entries(value)) {
		if (UNSAFE_KEYS.has(key) || !isSafeModelSegment(key))
			throw documentError(path, `unsafe model key "${key}" at ${[...prefix, key].join('.')}`)
		if (isPlainRecord(child) && !isUnitQualifiedValue(child))
			assertSafeModelKeys(child, path, [...prefix, key])
	}
}

function requireBucket(
	root: Record<string, unknown>,
	key: 'model' | 'globals',
	path: string
): Record<string, unknown> {
	const value = root[key]
	if (value === undefined) return {}
	if (!isPlainRecord(value))
		throw documentError(path, `"${key}" must be a mapping of property path to value`)
	return value
}

/** Decode plain parsed data into a version-2 document, rejecting unknown keys. */
export function decodeParameterDocument(parsed: unknown, path: string): ParameterDocument {
	if (!isPlainRecord(parsed)) throw documentError(path, 'parameter document must be a mapping')
	if (hasOwn(parsed, 'generation') || hasOwn(parsed, 'libraries'))
		throw documentError(
			path,
			`removed version 1 parameter buckets (${['generation', 'libraries']
				.filter((key) => hasOwn(parsed, key))
				.map((key) => `"${key}"`)
				.join('/')}); use version 2 "globals" keyed by module identity with identifier field paths`
		)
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
	assertSafeModelKeys(model, path)
	const rawGlobals = parsed.globals === undefined ? {} : parsed.globals
	if (!isPlainRecord(rawGlobals))
		throw documentError(path, '"globals" must be a mapping of module identity to bucket')
	const globals: Record<string, Record<string, unknown>> = {}
	for (const [moduleId, bucket] of Object.entries(rawGlobals)) {
		if (UNSAFE_KEYS.has(moduleId)) throw documentError(path, `unsafe module identity "${moduleId}"`)
		const legacyModule = legacyGlobalModuleMessage(moduleId)
		if (legacyModule) throw documentError(path, legacyModule)
		if (moduleId.trim() === '') throw documentError(path, 'module identity must not be empty')
		if (!isPlainRecord(bucket))
			throw documentError(
				path,
				`global module "${moduleId}" must be a mapping of identifier path to value`
			)
		assertSafeModelKeys(bucket, path, [`globals.${moduleId}`])
		setOwn(globals, moduleId, bucket)
	}
	const checkFinite = (value: unknown, where: string): void => {
		if (typeof value === 'number' && !Number.isFinite(value))
			throw documentError(path, `non-finite value at ${where}`)
		if (Array.isArray(value)) value.forEach((v, i) => checkFinite(v, `${where}[${i}]`))
		else if (isPlainRecord(value))
			for (const [k, v] of Object.entries(value)) checkFinite(v, `${where}.${k}`)
	}
	for (const [key, value] of Object.entries(model)) checkFinite(value, `model.${key}`)
	for (const [moduleId, bucket] of Object.entries(globals))
		for (const [key, value] of Object.entries(bucket))
			checkFinite(value, `globals.${moduleId}.${key}`)
	return { version: PARAMETER_DOCUMENT_VERSION, model, globals }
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
	for (const key of Object.keys(values).sort()) {
		const value = values[key]
		setOwn(
			out,
			key,
			typeof value === 'object' &&
				value !== null &&
				!Array.isArray(value) &&
				!isUnitQualifiedValue(value)
				? sortedRecord(value as Record<string, unknown>)
				: value
		)
	}
	return out
}

/** Encode a snapshot as a complete version-2 document (empty buckets omitted for readability, always decodable). */
export function encodeParameterDocument(
	snapshot: ParameterSnapshot,
	format: ParameterDocumentFormat = 'yaml'
): string {
	const path = format === 'json' ? '<json>' : '<yaml>'
	assertSafeModelKeys(snapshot.model, path)
	assertPortableValue(snapshot.model, 'model', path)
	for (const [moduleId, bucket] of Object.entries(snapshot.globals ?? {})) {
		if (UNSAFE_KEYS.has(moduleId)) throw documentError(path, `unsafe module identity "${moduleId}"`)
		assertSafeModelKeys(bucket, path, [`globals.${moduleId}`])
		assertPortableValue(bucket, `globals.${moduleId}`, path)
	}
	const doc: Record<string, unknown> = { version: PARAMETER_DOCUMENT_VERSION }
	if (Object.keys(snapshot.model).length) doc.model = sortedRecord(snapshot.model)
	const globals = snapshot.globals ?? {}
	if (Object.keys(globals).length) {
		const out: Record<string, unknown> = {}
		for (const moduleId of Object.keys(globals).sort())
			setOwn(out, moduleId, sortedRecord(globals[moduleId]!))
		doc.globals = out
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
			globals: document.globals ?? {},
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
	/** Document path named in every error. */
	path?: string
	/**
	 * Declared module-global field configs keyed by module identity. When
	 * omitted, the active runtime registration for each module is used;
	 * unknown modules are always rejected.
	 */
	moduleConfigs?: Record<
		string,
		ParametersConfig | { fields: ParametersConfig | Record<string, unknown> }
	>
	/** Alias for `moduleConfigs`. */
	globalsConfig?: Record<
		string,
		ParametersConfig | { fields: ParametersConfig | Record<string, unknown> }
	>
	/** Alias for `moduleConfigs`. */
	globalConfigs?: Record<
		string,
		ParametersConfig | { fields: ParametersConfig | Record<string, unknown> }
	>
	/**
	 * When false, model values are not checked against `config` (unsafe keys
	 * and non-finite/non-portable values are still refused); globals
	 * validation still applies. Used by the viewer load path when no model
	 * config is available.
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

function declaredConfig(config: ParametersConfig, key: string): ParameterConfig | undefined {
	if (!hasOwn(config, key)) return undefined
	const declared = config[key]
	return declared && typeof declared === 'object' ? declared : undefined
}

function normalizeModuleFieldConfigs(
	input: ParametersConfig | { fields: ParametersConfig | Record<string, unknown> }
): ParametersConfig {
	const raw =
		'fields' in input && isPlainRecord(input.fields)
			? (input.fields as Record<string, unknown>)
			: (input as Record<string, unknown>)
	const out: ParametersConfig = {}
	const visit = (value: Record<string, unknown>, prefix: string[]) => {
		for (const [key, child] of Object.entries(value)) {
			if (isParameterConfigLike(child)) {
				setOwn(out, [...prefix, key].join('.'), child)
			} else if (isPlainRecord(child)) {
				visit(child, [...prefix, key])
			}
		}
	}
	visit(raw, [])
	return out
}

function moduleFieldConfigs(
	moduleId: string,
	options: NormalizeParameterSnapshotOptions
): ParametersConfig | undefined {
	const supplied = options.moduleConfigs ?? options.globalsConfig ?? options.globalConfigs
	if (supplied !== undefined) {
		if (hasOwn(supplied, moduleId)) return normalizeModuleFieldConfigs(supplied[moduleId]!)
		return undefined
	}
	const registration = getModuleGlobalRegistration(moduleId)
	return registration?.fields
}

/**
 * Normalize a document/snapshot into one typed snapshot before any export:
 * unknown identifiers/keys, type/unit/bound violations throw with the
 * document path and nothing is partially applied. Every global bucket is
 * validated by identifier path against its registered/supplied module
 * declaration; unknown modules and fields are rejected.
 */
export function normalizeParameterSnapshot(
	snapshot: ParameterSnapshot | ParameterDocument,
	config: ParametersConfig,
	options: NormalizeParameterSnapshotOptions = {}
): ParameterSnapshot {
	const path = options.path ?? '<document>'
	const rawSnapshot = snapshot as unknown as Record<string, unknown>
	if (hasOwn(rawSnapshot, 'generation') || hasOwn(rawSnapshot, 'libraries'))
		throw documentError(
			path,
			'version 1 parameter buckets ("generation"/"libraries") are not supported; use version 2 "globals" keyed by module identity'
		)
	const rawModel = snapshot.model ?? {}
	const checkNestedModel = (value: Record<string, unknown>, prefix: string[]): void => {
		for (const [key, child] of Object.entries(value)) {
			if (key.startsWith('lib:') || key.startsWith('libraries:') || key.startsWith('generation:'))
				throw documentError(
					path,
					`removed encoded parameter key "${key}" is not supported; use a model identifier or a structured global module/field path`
				)
			if (UNSAFE_KEYS.has(key) || !isSafeModelSegment(key))
				throw documentError(path, `unsafe model key "${key}" at ${[...prefix, key].join('.')}`)
			if (isPlainRecord(child) && !isUnitQualifiedValue(child)) {
				checkNestedModel(child, [...prefix, key])
			}
		}
	}
	checkNestedModel(rawModel, [])
	const flatModel = flattenModelValues(rawModel)
	const validateModel = options.validateModel ?? true
	const validatedFlat: Record<string, unknown> = {}
	for (const key of Object.keys(flatModel)) {
		const value = flatModel[key]
		if (!validateModel) {
			assertPortableValue(value, `model.${key}`, path)
			setOwn(validatedFlat, key, value)
			continue
		}
		const declared = declaredConfig(config, key)
		if (!declared) throw documentError(path, `unknown model parameter "${key}"`)
		setOwn(validatedFlat, key, validateValue(key, declared, value, path, `model.${key}`))
	}
	const model = nestModelValues(validatedFlat)
	const globals: Record<string, Record<string, unknown>> = {}
	const rawGlobals = snapshot.globals ?? {}
	if (!isPlainRecord(rawGlobals))
		throw documentError(path, '"globals" must be a mapping of module identity to bucket')
	for (const [moduleId, bucket] of Object.entries(rawGlobals)) {
		if (UNSAFE_KEYS.has(moduleId)) throw documentError(path, `unsafe module identity "${moduleId}"`)
		const legacyModule = legacyGlobalModuleMessage(moduleId)
		if (legacyModule) throw documentError(path, legacyModule)
		if (!isPlainRecord(bucket))
			throw documentError(
				path,
				`global module "${moduleId}" must be a mapping of identifier path to value`
			)
		const fields = moduleFieldConfigs(moduleId, options)
		if (!fields)
			throw documentError(
				path,
				`unknown global module "${moduleId}" (declared module identities are used for structured globals; module identities do not need a slash)`
			)
		const checkBucket = (value: Record<string, unknown>, prefix: string[]): void => {
			for (const [key, child] of Object.entries(value)) {
				if (key.startsWith('lib:'))
					throw documentError(
						path,
						`removed encoded library key "${key}" is not supported; use globals with module "${moduleId}" and identifier field paths`
					)
				if (UNSAFE_KEYS.has(key) || !isSafeModelSegment(key))
					throw documentError(
						path,
						`unsafe global key "${key}" at globals.${moduleId}.${[...prefix, key].join('.')}`
					)
				if (isPlainRecord(child) && !isUnitQualifiedValue(child))
					checkBucket(child, [...prefix, key])
			}
		}
		checkBucket(bucket, [])
		const validatedBucketFlat: Record<string, unknown> = {}
		for (const [fieldPath, value] of Object.entries(flattenModelValues(bucket))) {
			const declared = declaredConfig(fields, fieldPath)
			if (!declared) {
				const legacy = legacyCaptionFieldMessage(moduleId, fieldPath)
				throw documentError(
					path,
					legacy ??
						`unknown global field "${fieldPath}" in module "${moduleId}" (expected a registered identifier path)`
				)
			}
			setOwn(
				validatedBucketFlat,
				fieldPath,
				validateValue(fieldPath, declared, value, path, `globals.${moduleId}.${fieldPath}`)
			)
		}
		setOwn(globals, moduleId, nestModelValues(validatedBucketFlat))
	}
	return { model, globals }
}

/**
 * Merge ordered value layers (lowest first): declaration defaults, project
 * `defaultParams`, ordered profiles, document values, explicit `--params`.
 * Later layers win per key; the winning source is retained for display.
 */
export function resolveParameterLayers(entries: ParameterFileEntry[]): ResolvedParameterLayer {
	const values: Record<string, unknown> = {}
	const sources: Record<string, string> = {}
	for (const entry of entries) {
		// Reject literal dotted/unsafe keys on the raw nested model before
		// flattening so they can never alias a nested property path.
		assertSafeModelKeys(entry.values, entry.source)
		const flatEntry = flattenModelValues(entry.values)
		for (const [key, value] of Object.entries(flatEntry)) {
			if (value === undefined) continue
			setOwn(values, key, value)
			setOwn(sources, key, entry.source)
		}
	}
	return { values, sources }
}

/** Per-key winning value + source, for resolution display (`--save-params`, viewer). */
export function resolveParameterSources(
	entries: ParameterFileEntry[]
): Record<string, ResolvedParameterSource> {
	const { values, sources } = resolveParameterLayers(entries)
	const out: Record<string, ResolvedParameterSource> = {}
	for (const key of Object.keys(values))
		setOwn(out, key, { value: values[key], source: sources[key]! })
	return out
}

/** Known registered module-global identities (documented in the format reference). */
export function knownGlobalModules(): string[] {
	return listModuleGlobalRegistrations().map((registration) => registration.module)
}
