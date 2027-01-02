import {
	type ParameterDocumentFormat,
	type ParameterSnapshot,
	type ParametersConfig,
	decodeParameterDocument,
	encodeParameterDocument,
	flattenModelValues,
	globalAddressKey,
	nestModelValues,
	normalizeParameterSnapshot,
	parseGlobalAddressKey,
	parseParameterDocumentText,
} from '@tsculpt'
import { modelParameterPrefix } from './preview-controller'

function hasOwn(record: object, key: string): boolean {
	return Object.prototype.hasOwnProperty.call(record, key)
}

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

function looksLikeParametersConfig(value: unknown): value is ParametersConfig {
	return isPlainRecord(value) && Object.values(value).every((entry) => isParameterConfigLike(entry))
}

export type ParameterBucket = 'full' | 'model' | 'globals'

export interface DecodeStoreParametersOptions {
	/** Model config keyed by bare label (viewer `model:`-prefixed keys also accepted and stripped). */
	modelConfig?: ParametersConfig
	/** Alias for `modelConfig`. */
	config?: ParametersConfig
	/** Declared module-global field configs keyed by module identity. */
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
	/** Set false to skip model validation (globals validation still runs). */
	validateModel?: boolean
}

const OPTION_KEYS = [
	'modelConfig',
	'config',
	'moduleConfigs',
	'globalsConfig',
	'globalConfigs',
	'validateModel',
] as const

function looksLikeOptions(value: unknown): value is DecodeStoreParametersOptions {
	return isPlainRecord(value) && OPTION_KEYS.some((key) => hasOwn(value, key))
}

function splitCombinedConfig(options: DecodeStoreParametersOptions): DecodeStoreParametersOptions {
	const combined = options.modelConfig ?? options.config
	if (!combined) return options
	const modelConfig: ParametersConfig = {}
	const derivedGlobals: Record<string, ParametersConfig> = {}
	for (const [key, cfg] of Object.entries(combined)) {
		const address = parseGlobalAddressKey(key)
		if (address) {
			const fields = derivedGlobals[address.module] ?? {}
			fields[address.path.join('.')] = cfg
			derivedGlobals[address.module] = fields
		} else if (key.startsWith(modelParameterPrefix)) {
			modelConfig[key.slice(modelParameterPrefix.length)] = cfg
		} else {
			modelConfig[key] = cfg
		}
	}
	const out: DecodeStoreParametersOptions = { ...options, modelConfig }
	if (
		options.moduleConfigs === undefined &&
		options.globalsConfig === undefined &&
		options.globalConfigs === undefined &&
		Object.keys(derivedGlobals).length
	)
		out.moduleConfigs = derivedGlobals
	return out
}

/** Split the viewer's shared parameter store into portable buckets. */
export function snapshotFromStore(store: Record<string, unknown>): ParameterSnapshot {
	const flatModel: Record<string, unknown> = {}
	const flatGlobals: Record<string, Record<string, unknown>> = {}
	for (const [key, value] of Object.entries(store)) {
		if (key.startsWith(modelParameterPrefix)) {
			setOwn(flatModel, key.slice(modelParameterPrefix.length), value)
		} else {
			const address = parseGlobalAddressKey(key)
			if (!address) continue
			const bucket = flatGlobals[address.module] ?? {}
			setOwn(bucket, address.path.join('.'), value)
			setOwn(flatGlobals, address.module, bucket)
		}
	}
	const globals: Record<string, Record<string, unknown>> = {}
	for (const [moduleId, bucket] of Object.entries(flatGlobals))
		globals[moduleId] = nestModelValues(bucket)
	return { model: nestModelValues(flatModel), globals }
}

/** Merge portable buckets back into the shared store shape (inverse of `snapshotFromStore`). */
export function applySnapshotToStore(
	store: Record<string, unknown>,
	snapshot: ParameterSnapshot,
	bucket: ParameterBucket = 'full'
): Record<string, unknown> {
	const next: Record<string, unknown> = { ...store }
	if (bucket === 'full' || bucket === 'model') {
		for (const [label, value] of Object.entries(flattenModelValues(snapshot.model)))
			setOwn(next, modelParameterPrefix + label, value)
	}
	if (bucket === 'full' || bucket === 'globals') {
		for (const [moduleId, values] of Object.entries(snapshot.globals ?? {}))
			for (const [path, value] of Object.entries(flattenModelValues(values)))
				setOwn(next, globalAddressKey({ module: moduleId, path: path.split('.') }), value)
	}
	return next
}

export function encodeStoreParameters(
	store: Record<string, unknown>,
	format: ParameterDocumentFormat = 'yaml',
	bucket: ParameterBucket = 'full'
): string {
	const snapshot = snapshotFromStore(store)
	const partial: ParameterSnapshot = {
		model: bucket === 'globals' ? {} : snapshot.model,
		globals: bucket === 'model' ? {} : snapshot.globals,
	}
	return encodeParameterDocument(partial, format)
}

/**
 * Decode a portable document, validate it, and merge it into the store
 * atomically. Throws (naming `path`) before touching the store on any invalid
 * document; the caller keeps its prior settings.
 */
export function decodeStoreParameters(
	text: string,
	path: string,
	currentStore: Record<string, unknown>,
	bucketOrOptions: ParameterBucket | ParametersConfig | DecodeStoreParametersOptions = 'full',
	optionsOrConfig?: DecodeStoreParametersOptions | ParametersConfig
): Record<string, unknown> {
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
		if (looksLikeParametersConfig(arg) || (isPlainRecord(arg) && Object.keys(arg).length === 0)) {
			if (options.modelConfig === undefined && options.config === undefined)
				options.modelConfig = arg as ParametersConfig
			else if (options.moduleConfigs === undefined)
				options.moduleConfigs = arg as Record<string, ParametersConfig>
		}
	}
	if (typeof bucketOrOptions === 'string') bucket = bucketOrOptions
	else absorbConfigArg(bucketOrOptions)
	absorbConfigArg(optionsOrConfig)
	options = splitCombinedConfig(options)

	const document = decodeParameterDocument(parseParameterDocumentText(text, path), path)
	const snapshot: ParameterSnapshot = {
		model: document.model,
		globals: document.globals,
	}
	const hasModelConfig = options.modelConfig !== undefined || options.config !== undefined
	const moduleConfigs = options.moduleConfigs ?? options.globalsConfig ?? options.globalConfigs
	const normalized = normalizeParameterSnapshot(
		snapshot,
		options.modelConfig ?? options.config ?? {},
		{
			path,
			validateModel: options.validateModel ?? hasModelConfig,
			moduleConfigs,
		}
	)
	return applySnapshotToStore(currentStore, normalized, bucket)
}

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

export async function readParameterFile(file: File): Promise<string> {
	try {
		return await file.text()
	} catch (error) {
		throw new Error(
			`${file.name}: failed to read parameter file: ${error instanceof Error ? error.message : String(error)}`
		)
	}
}
