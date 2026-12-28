import {
	type ParameterDocumentFormat,
	type ParameterSnapshot,
	type ParametersConfig,
	decodeParameterDocument,
	encodeParameterDocument,
	normalizeParameterSnapshot,
	parseParameterDocumentText,
} from '@tsculpt'
import { isLibraryParameterKey, modelParameterPrefix } from './preview-controller'

function hasOwn(record: object, key: string): boolean {
	return Object.prototype.hasOwnProperty.call(record, key)
}

/** Assign as an own data property (document/store keys must never hit setters). */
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

function isParameterConfigLike(value: unknown): boolean {
	return isPlainRecord(value) && hasOwn(value, 'type') && typeof value.type === 'string'
}

/** True for a flat `ParametersConfig` (every value is a declared config). */
function looksLikeParametersConfig(value: unknown): value is ParametersConfig {
	return isPlainRecord(value) && Object.values(value).every((entry) => isParameterConfigLike(entry))
}

/** True for a library config: flat `lib:`-keyed configs or a per-package map. */
function looksLikeLibraryConfig(value: unknown): boolean {
	if (!isPlainRecord(value)) return false
	return Object.values(value).every(
		(entry) =>
			isParameterConfigLike(entry) ||
			(isPlainRecord(entry) && Object.values(entry).every((cfg) => isParameterConfigLike(cfg)))
	)
}

/**
 * Viewer parameter-file save/load (add-parameter-files).
 *
 * The shared store mixes generation keys, `model:<label>` keys and
 * `lib:<pkg>:<label>` keys. A portable document splits them back into the
 * version-1 buckets (`model` / `generation` / `libraries`) so YAML/JSON
 * round trips preserve inactive values (labels belonging to other exports)
 * and library namespaces byte-for-byte at the value level.
 *
 * Loading is atomic: the document is strictly decoded first; only a valid
 * document replaces store values (merged over the current store so
 * unspecified labels keep their current/default values). On any error the
 * current store is returned untouched and the error names the document
 * path — mirroring the CLI's no-output-replacement rule.
 */

export type ParameterBucket = 'full' | 'model' | 'generation' | 'libraries'

/** Declared configs and options for semantic validation on viewer load. */
export interface DecodeStoreParametersOptions {
	/** Model config keyed by bare label (viewer `model:`-prefixed keys are also accepted and stripped). */
	modelConfig?: ParametersConfig
	/** Alias for `modelConfig`. */
	config?: ParametersConfig
	/**
	 * Library config: flat viewer keys (`lib:<pkg>:<label>`) or a per-package
	 * map (`package -> label -> config`). When supplied, unknown library
	 * packages/labels and invalid library values reject the load.
	 */
	libraryConfig?: ParametersConfig | Record<string, ParametersConfig>
	/** Alias for `libraryConfig`. */
	librariesConfig?: ParametersConfig | Record<string, ParametersConfig>
	/** Generation (builtin) config; defaults to `globalsConfig` in the core normalizer. */
	generationConfig?: ParametersConfig
	/** Alias for `generationConfig`. */
	globalConfig?: ParametersConfig
	/** Alias for `generationConfig`. */
	globalsConfig?: ParametersConfig
	/** Alias for `generationConfig`. */
	globals?: ParametersConfig
	/** Alias migrations for renamed model labels. */
	aliases?: Record<string, string>
	/** Set false to skip model validation (generation/library validation still runs). */
	validateModel?: boolean
}

const OPTION_KEYS = [
	'modelConfig',
	'config',
	'libraryConfig',
	'librariesConfig',
	'generationConfig',
	'globalConfig',
	'globalsConfig',
	'globals',
	'aliases',
	'validateModel',
] as const

function looksLikeOptions(value: unknown): value is DecodeStoreParametersOptions {
	return isPlainRecord(value) && OPTION_KEYS.some((key) => hasOwn(value, key))
}

/**
 * Strip viewer store prefixes from a combined config: `model:<label>` keys
 * become bare model labels; `lib:<pkg>:<label>` keys move to the library
 * config (unless one was supplied explicitly).
 */
function splitCombinedConfig(options: DecodeStoreParametersOptions): DecodeStoreParametersOptions {
	const combined = options.modelConfig ?? options.config
	if (!combined) return options
	const modelConfig: ParametersConfig = {}
	const derivedLibrary: ParametersConfig = {}
	for (const [key, cfg] of Object.entries(combined)) {
		if (key.startsWith(modelParameterPrefix)) {
			modelConfig[key.slice(modelParameterPrefix.length)] = cfg
		} else if (key.startsWith('lib:')) {
			derivedLibrary[key] = cfg
		} else {
			modelConfig[key] = cfg
		}
	}
	const out: DecodeStoreParametersOptions = { ...options, modelConfig }
	if (
		options.libraryConfig === undefined &&
		options.librariesConfig === undefined &&
		Object.keys(derivedLibrary).length
	)
		out.libraryConfig = derivedLibrary
	return out
}

/** Split the viewer's shared parameter store into portable buckets. */
export function snapshotFromStore(store: Record<string, unknown>): ParameterSnapshot {
	const model: Record<string, unknown> = {}
	const generation: Record<string, unknown> = {}
	const libraries: Record<string, Record<string, unknown>> = {}
	for (const [key, value] of Object.entries(store)) {
		if (key.startsWith(modelParameterPrefix)) {
			setOwn(model, key.slice(modelParameterPrefix.length), value)
		} else if (isLibraryParameterKey(key)) {
			const rest = key.slice('lib:'.length)
			const sep = rest.indexOf(':')
			if (sep > 0) {
				const pkg = rest.slice(0, sep)
				const label = rest.slice(sep + 1)
				const bucketForPkg = hasOwn(libraries, pkg) ? libraries[pkg]! : {}
				setOwn(bucketForPkg, label, value)
				setOwn(libraries, pkg, bucketForPkg)
			} else {
				setOwn(generation, key, value)
			}
		} else {
			setOwn(generation, key, value)
		}
	}
	return { model, generation, libraries }
}

/** Merge portable buckets back into the shared store shape (inverse of `snapshotFromStore`). */
export function applySnapshotToStore(
	store: Record<string, unknown>,
	snapshot: ParameterSnapshot,
	bucket: ParameterBucket = 'full'
): Record<string, unknown> {
	const next: Record<string, unknown> = { ...store }
	if (bucket === 'full' || bucket === 'model') {
		for (const [label, value] of Object.entries(snapshot.model))
			setOwn(next, modelParameterPrefix + label, value)
	}
	if (bucket === 'full' || bucket === 'generation') {
		for (const [key, value] of Object.entries(snapshot.generation)) setOwn(next, key, value)
	}
	if (bucket === 'full' || bucket === 'libraries') {
		for (const [pkg, values] of Object.entries(snapshot.libraries))
			for (const [label, value] of Object.entries(values))
				setOwn(next, `lib:${pkg}:${label}`, value)
	}
	return next
}

/**
 * Encode the store (or one bucket) as a portable YAML/JSON document.
 * Partial documents carry only the selected bucket, so loading them leaves
 * the other buckets' current values intact.
 */
export function encodeStoreParameters(
	store: Record<string, unknown>,
	format: ParameterDocumentFormat = 'yaml',
	bucket: ParameterBucket = 'full'
): string {
	const snapshot = snapshotFromStore(store)
	const partial: ParameterSnapshot = {
		model: bucket === 'generation' || bucket === 'libraries' ? {} : snapshot.model,
		generation: bucket === 'model' || bucket === 'libraries' ? {} : snapshot.generation,
		libraries: bucket === 'model' || bucket === 'generation' ? {} : snapshot.libraries,
	}
	return encodeParameterDocument(partial, format)
}

/**
 * Decode a portable document, validate it semantically, and merge it into
 * the store atomically. Throws (naming `path`) before touching the store on
 * any invalid document; the caller keeps its prior settings.
 *
 * Semantic validation runs through `normalizeParameterSnapshot` before
 * anything is applied: unknown model/generation/library labels, invalid
 * types, unit mismatches and out-of-range values (including `Exponential`
 * generation bounds such as `grain ∈ 0.05..20`) reject the whole load.
 *
 * Call forms (all equivalent for the common cases):
 * - `decodeStoreParameters(text, path, store)` — generation validation only.
 * - `decodeStoreParameters(text, path, store, bucket)`
 * - `decodeStoreParameters(text, path, store, bucket, { modelConfig, libraryConfig, generationConfig, aliases })`
 * - `decodeStoreParameters(text, path, store, bucket, modelConfig, libraryConfig?)`
 * - `decodeStoreParameters(text, path, store, { modelConfig, ... })`
 * - `decodeStoreParameters(text, path, store, modelConfig, libraryConfig?)`
 */
export function decodeStoreParameters(
	text: string,
	path: string,
	currentStore: Record<string, unknown>,
	bucketOrOptions: ParameterBucket | ParametersConfig | DecodeStoreParametersOptions = 'full',
	optionsOrConfig?:
		| DecodeStoreParametersOptions
		| ParametersConfig
		| Record<string, ParametersConfig>,
	maybeLibraryConfig?: ParametersConfig | Record<string, ParametersConfig>
): Record<string, unknown> {
	// Decoding and validation are pure — no store mutation happens here; the
	// caller only adopts the returned store on success, so prior settings
	// survive any invalid document (atomic load).
	let bucket: ParameterBucket = 'full'
	let options: DecodeStoreParametersOptions = {}
	const mergeOptions = (extra: DecodeStoreParametersOptions): void => {
		options = { ...options, ...extra }
	}
	const absorbConfigArg = (arg: unknown): void => {
		if (arg === undefined) return
		if (looksLikeOptions(arg)) {
			mergeOptions(arg)
			return
		}
		if (looksLikeParametersConfig(arg)) {
			// A bare config is the model config, unless a model config is
			// already set — then it is the library config.
			if (options.modelConfig === undefined && options.config === undefined)
				options.modelConfig = arg
			else if (options.libraryConfig === undefined) options.libraryConfig = arg
			return
		}
		if (looksLikeLibraryConfig(arg)) {
			if (options.libraryConfig === undefined) options.libraryConfig = arg as ParametersConfig
			return
		}
		if (isPlainRecord(arg) && Object.keys(arg).length === 0) {
			// An explicit empty config: model config if unset, else library config.
			if (options.modelConfig === undefined && options.config === undefined)
				options.modelConfig = {}
			else if (options.libraryConfig === undefined) options.libraryConfig = {}
		}
	}
	if (typeof bucketOrOptions === 'string') bucket = bucketOrOptions
	else absorbConfigArg(bucketOrOptions)
	absorbConfigArg(optionsOrConfig)
	if (maybeLibraryConfig !== undefined) {
		if (looksLikeOptions(maybeLibraryConfig)) mergeOptions(maybeLibraryConfig)
		else options.libraryConfig = maybeLibraryConfig
	}
	options = splitCombinedConfig(options)

	const document = decodeParameterDocument(parseParameterDocumentText(text, path), path)
	const snapshot: ParameterSnapshot = {
		model: document.model,
		generation: document.generation,
		libraries: document.libraries,
	}
	const hasModelConfig = options.modelConfig !== undefined || options.config !== undefined
	const libraryConfig = options.libraryConfig ?? options.librariesConfig
	const generationConfig =
		options.generationConfig ?? options.globalConfig ?? options.globalsConfig ?? options.globals
	// With no explicit configs, preserve the legacy pass-through for model
	// and library values while still validating generation bounds/types via
	// the shared normalizer (validateModel: false). With configs, unknown
	// labels, wrong types, unit mismatches and out-of-range values in every
	// supplied bucket reject the load before any state changes.
	const normalized = normalizeParameterSnapshot(
		snapshot,
		options.modelConfig ?? options.config ?? {},
		{
			path,
			aliases: options.aliases,
			validateModel: options.validateModel ?? hasModelConfig,
			libraryConfig,
			generationConfig,
		}
	)
	return applySnapshotToStore(currentStore, normalized, bucket)
}

/** Download helper: save `text` as a file without navigating (geometry and settings stay on separate paths). */
export function downloadParameterText(text: string, filename: string): void {
	const blob = new Blob([text], { type: 'text/plain;charset=utf-8' })
	const url = URL.createObjectURL(blob)
	try {
		const anchor = document.createElement('a')
		anchor.href = url
		anchor.download = filename
		document.body.appendChild(anchor)
		anchor.click()
		anchor.remove()
	} finally {
		URL.revokeObjectURL(url)
	}
}

/** Read a picked file's text (viewer load path); rejects with the filename on read failure. */
export async function readParameterFile(file: File): Promise<string> {
	try {
		return await file.text()
	} catch (error) {
		throw new Error(
			`${file.name}: failed to read parameter file: ${error instanceof Error ? error.message : String(error)}`
		)
	}
}
