import {
	PARAMETER_DOCUMENT_VERSION,
	type ParameterFieldAddress,
	type ParameterFieldLock,
	type ParameterPresetDocument,
	type ParameterSnapshot,
	type ParameterSnapshotComparison,
	type SkippedPresetField,
	applyResolvedPreset,
	compareParameterSnapshots,
	composeParameterPresets,
	createLastUsedParameterState,
	encodeParameterPresetDocument,
	flattenModelValues,
	flattenParameterSnapshot,
	getModelPathValue,
	globalAddressKey,
	lastUsedParameterStorageKey,
	nestModelValues,
	normalizeParameterFieldAddress,
	normalizeParameterSnapshot,
	parameterFieldAddressKey,
	parameterPresetMap,
	parseParameterFieldAddress,
	parseParameterPresetDocumentText,
	resetParameterSnapshot,
	restoreLastUsedParameterState,
} from '@tsculpt'
import type { ParametersConfig } from '@tsculpt'

type ParameterStore = Record<string, unknown>
import { type ParameterBucket, applySnapshotToStore, snapshotFromStore } from './parameter-files'

/**
 * Viewer side of configuration presets (add-configuration-presets): save the
 * current store as a named preset document, apply presets over the store
 * with field locks, reset fields/buckets back to defaults, and the optional
 * last-used restore — scoped to one file and schema version in browser
 * storage. The CLI never imports this module: viewer history cannot leak
 * into headless compiles.
 */

/** Minimal storage surface (browser `localStorage` or a test double). */
export interface PresetStorageLike {
	getItem(key: string): string | null
	setItem(key: string, value: string): void
	removeItem?(key: string): void
}

/** Browser local storage when available (undefined elsewhere / when blocked). */
export function browserPresetStorage(): PresetStorageLike | undefined {
	try {
		const storage = (globalThis as { localStorage?: PresetStorageLike }).localStorage
		return storage && typeof storage.getItem === 'function' ? storage : undefined
	} catch {
		return undefined
	}
}

/** Schema version scoping last-used state: the parameter-document version. */
export const PRESET_SCHEMA_VERSION = PARAMETER_DOCUMENT_VERSION

function hasOwn(record: object, key: string): boolean {
	return Object.prototype.hasOwnProperty.call(record, key)
}

function selectedBucketSnapshot(
	snapshot: ParameterSnapshot,
	bucket: ParameterBucket
): ParameterSnapshot {
	if (bucket === 'full') return snapshot
	if (bucket === 'model') return { model: snapshot.model, globals: {} }
	return { model: {}, globals: snapshot.globals }
}

/** Encode the current store (full or one bucket) as a one-preset document. */
export function encodeStorePreset(
	store: ParameterStore,
	name: string,
	format: 'yaml' | 'json' = 'yaml',
	bucket: ParameterBucket = 'full'
): string {
	const snapshot = selectedBucketSnapshot(snapshotFromStore(store), bucket)
	const body: ParameterPresetDocument['presets'][string] = {}
	if (Object.keys(snapshot.model).length) body.model = snapshot.model
	if (Object.keys(snapshot.globals).length) body.globals = snapshot.globals
	return encodeParameterPresetDocument(
		{ version: PARAMETER_DOCUMENT_VERSION, presets: { [name]: body } },
		format
	)
}

/** Decode a presets document file (strict, shared core decoder). */
export function decodeStorePresets(text: string, path: string): ParameterPresetDocument {
	return parseParameterPresetDocumentText(text, path)
}

export interface ApplyPresetsToStoreOptions {
	/** Fields locked against preset writes (structured addresses or ids/bare model labels). */
	locks?: Iterable<ParameterFieldLock>
	/** Declared configs to validate/normalize preset values before applying. */
	modelConfig?: ParametersConfig
	moduleConfigs?: Record<
		string,
		ParametersConfig | { fields: ParametersConfig | Record<string, unknown> }
	>
	/** Alias for `moduleConfigs`. */
	globalsConfig?: Record<
		string,
		ParametersConfig | { fields: ParametersConfig | Record<string, unknown> }
	>
}

export interface ApplyPresetsToStoreResult {
	store: ParameterStore
	applied: string[]
	skipped: SkippedPresetField[]
	comparison: ParameterSnapshotComparison
}

/**
 * Apply one or more named presets (parents resolved, in order) over the
 * viewer store. Locked fields keep their current values and are reported in
 * `skipped`; the comparison is against the pre-apply snapshot by stable id
 * and declared unit. Validation failures throw before any new store exists,
 * so the caller's prior settings are retained untouched.
 *
 * Locks are merged from the document's top-level `locks` AND the caller's
 * `options.locks` (user locks), and are resolved *before* normalization —
 * exactly like the CLI path, where `composeParameterPresets` skips locked
 * fields during resolution so an invalid locked value never reaches
 * validation. That ordering matters: a preset targeting a locked field with
 * an out-of-range value must not reject the whole apply (the unlocked
 * fields still update, and the skip reports the attempted value and the
 * current kept value from the store snapshot). The snapshot that is
 * normalized/applied therefore never contains locked fields, and the
 * reported skips are rebuilt against the current store so `keptValue`
 * reflects what the user actually sees today.
 */
export function applyPresetNamesToStore(
	store: ParameterStore,
	document: ParameterPresetDocument,
	names: readonly string[],
	options: ApplyPresetsToStoreOptions = {}
): ApplyPresetsToStoreResult {
	const locks = [...(document.locks ?? []), ...(options.locks ?? [])]
	const resolved = composeParameterPresets(names, parameterPresetMap(document), { locks })
	const moduleConfigs = options.moduleConfigs ?? options.globalsConfig
	const snapshotToApply =
		options.modelConfig || moduleConfigs
			? normalizeParameterSnapshot(resolved.snapshot, options.modelConfig ?? {}, {
					path: `preset:${resolved.name}`,
					moduleConfigs,
					validateModel: options.modelConfig !== undefined || moduleConfigs !== undefined,
				})
			: resolved.snapshot
	const before = snapshotFromStore(store)
	const applied = applyResolvedPreset(before, { ...resolved, snapshot: snapshotToApply })
	const keptById = new Map<string, unknown>()
	for (const skipped of resolved.skipped) {
		const address = parseParameterFieldAddress(skipped.id)
		const kept = address
			? address.scope === 'global'
				? getModelPathValue(before.globals[address.module] ?? {}, address.path)
				: getModelPathValue(before.model, address.path)
			: undefined
		keptById.set(skipped.id, kept)
	}
	const skippedById = new Map<string, SkippedPresetField>()
	for (const skipped of resolved.skipped)
		skippedById.set(skipped.id, { ...skipped, keptValue: cloneValue(keptById.get(skipped.id)) })
	for (const skipped of applied.skipped) skippedById.set(skipped.id, skipped)
	const skipped = [...skippedById.values()].sort((a, b) => a.id.localeCompare(b.id))
	const nextStore = applySnapshotToStore(store, applied.snapshot) as ParameterStore
	return {
		store: nextStore,
		applied: applied.applied,
		skipped,
		comparison: compareParameterSnapshots(before, applied.snapshot, {
			config: options.modelConfig,
			moduleConfigs,
		}),
	}
}

/**
 * Resolve a named preset (or no preset) for a viewer export. An empty name
 * keeps the current store untouched; a missing name/document throws so the
 * export dialog can report the problem instead of silently exporting current
 * parameters.
 */
export function resolveNamedPresetForExport(
	store: ParameterStore,
	document: ParameterPresetDocument | null,
	name: string,
	options: ApplyPresetsToStoreOptions = {}
): { store: ParameterStore; skipped: SkippedPresetField[] } {
	if (!name) return { store, skipped: [] }
	if (!document) throw new Error(`Preset "${name}" selected but no presets file is loaded.`)
	if (!hasOwn(document.presets, name))
		throw new Error(`Preset "${name}" not found in the loaded presets file.`)
	const result = applyPresetNamesToStore(store, document, [name], options)
	return { store: result.store, skipped: result.skipped }
}

/** Structured field address -> viewer store key (model keys keep `model:` prefix, globals use address keys). */
export function storeKeyForFieldId(id: string | ParameterFieldAddress): string {
	const address = normalizeParameterFieldAddress(id)
	if (address.scope === 'model') return `model:${address.path.join('.')}`
	return globalAddressKey(address)
}

function cloneValue<T>(value: T): T {
	return Array.isArray(value) ? ([...value] as T) : value
}

/**
 * Reset a field, bucket or the whole model in the store back to the supplied
 * declaration defaults (the viewer store is always fully merged, so reset
 * writes the default instead of deleting the key). Fields without a known
 * default are removed.
 */
export function resetStoreParameters(
	store: ParameterStore,
	scope:
		| string
		| ParameterFieldAddress
		| { kind: 'field'; address?: ParameterFieldAddress; id?: ParameterFieldLock }
		| { kind: 'bucket'; bucket: 'model' | 'globals'; module?: string }
		| { bucket: 'model' | 'globals' }
		| { kind: 'all' },
	defaults: ParameterStore
): ParameterStore {
	const before = snapshotFromStore(store)
	const reset = resetParameterSnapshot(before, typeof scope === 'string' ? scope : scope)
	const next: Record<string, unknown> = { ...(store as Record<string, unknown>) }
	const kept = flattenParameterSnapshot(reset)
	for (const id of Object.keys(flattenParameterSnapshot(before))) {
		if (hasOwn(kept, id)) continue
		const storeKey = storeKeyForFieldId(id)
		if (hasOwn(defaults, storeKey)) next[storeKey] = cloneValue(defaults[storeKey])
		else delete next[storeKey]
	}
	return next as ParameterStore
}

// ---------------------------------------------------------------------------
// Optional last-used state (viewer only), scoped to file + schema version
// ---------------------------------------------------------------------------

/** Save the store snapshot as last-used state for exactly this file/version. */
export function saveLastUsedParameters(
	storage: PresetStorageLike,
	fileId: string,
	schemaVersion: number | string,
	store: ParameterStore,
	bucket: ParameterBucket = 'full'
): void {
	const state = createLastUsedParameterState(
		fileId,
		schemaVersion,
		selectedBucketSnapshot(snapshotFromStore(store), bucket)
	)
	storage.setItem(lastUsedParameterStorageKey(fileId, schemaVersion), JSON.stringify(state))
}

export interface LastUsedKnownShape {
	modelLabels?: Iterable<string>
	globalModules?: Iterable<string>
}

/**
 * Load last-used state for this file/version (undefined on any scope
 * mismatch or corruption). When the known shape is supplied, labels/modules
 * the current file no longer declares are filtered out rather than restored.
 */
export function loadLastUsedParameters(
	storage: PresetStorageLike,
	fileId: string,
	schemaVersion: number | string,
	known?: LastUsedKnownShape
): ParameterSnapshot | undefined {
	let parsed: unknown
	try {
		const raw = storage.getItem(lastUsedParameterStorageKey(fileId, schemaVersion))
		if (!raw) return undefined
		parsed = JSON.parse(raw)
	} catch {
		return undefined
	}
	const restored = restoreLastUsedParameterState(parsed, fileId, schemaVersion)
	if (!restored) return undefined
	if (known?.modelLabels) {
		const labels = new Set(known.modelLabels)
		const kept: Record<string, unknown> = {}
		for (const [label, value] of Object.entries(flattenModelValues(restored.model)))
			if (labels.has(label)) kept[label] = value
		restored.model = nestModelValues(kept)
	}
	if (known?.globalModules) {
		const modules = new Set(known.globalModules)
		for (const moduleId of Object.keys(restored.globals))
			if (!modules.has(moduleId)) delete restored.globals[moduleId]
	}
	return restored
}

/** Forget the last-used state for this file/version. */
export function removeLastUsedParameters(
	storage: PresetStorageLike,
	fileId: string,
	schemaVersion: number | string
): void {
	storage.removeItem?.(lastUsedParameterStorageKey(fileId, schemaVersion))
}

// ---------------------------------------------------------------------------
// Field locks (viewer state, scoped per file)
// ---------------------------------------------------------------------------

export function presetLocksStorageKey(fileId: string): string {
	return `tsculpt:preset-locks:${encodeURIComponent(fileId)}`
}

/** Locks are persisted as structured address objects (global and model addresses). */
export function loadPresetLocks(
	storage: PresetStorageLike,
	fileId: string
): ParameterFieldAddress[] {
	try {
		const raw = storage.getItem(presetLocksStorageKey(fileId))
		if (!raw) return []
		const parsed = JSON.parse(raw) as unknown
		if (!Array.isArray(parsed)) return []
		const out: ParameterFieldAddress[] = []
		for (const value of parsed) {
			if (typeof value === 'string' && value !== '') {
				try {
					out.push(normalizeParameterFieldAddress(value))
				} catch {
					// skip legacy ids that no longer address a field
				}
			} else if (value && typeof value === 'object') {
				const address = parseParameterFieldAddress(value)
				if (address) out.push(address)
			}
		}
		return out
	} catch {
		return []
	}
}

export function savePresetLocks(
	storage: PresetStorageLike,
	fileId: string,
	locks: Iterable<ParameterFieldLock>
): void {
	const addresses = [...locks].map((lock) => normalizeParameterFieldAddress(lock))
	const unique = new Map<string, ParameterFieldAddress>()
	for (const address of addresses) unique.set(parameterFieldAddressKey(address), address)
	storage.setItem(presetLocksStorageKey(fileId), JSON.stringify([...unique.values()]))
}
