import { stringify as yamlStringify } from 'yaml'
import {
	type GlobalParameterAddress,
	type ModelParameterAddress,
	type ModuleGlobalValues,
	type ParameterAddress,
	getModuleGlobalRegistration,
	globalAddressKey,
	parseGlobalAddressKey,
} from './module-globals'
import {
	type ParameterFileEntry,
	type ParameterSnapshot,
	type ResolvedParameterLayer,
	parseParameterDocumentText,
	resolveParameterLayers,
} from './parameter-files'
import {
	type ParameterConfig,
	type ParametersConfig,
	deleteModelPathValue,
	flattenModelValues,
	getModelPathValue,
	isSafeModelSegment,
	isUnitQualifiedValue,
	mergeModelValues,
	setModelPathValue,
} from './types/parameters'

/**
 * Configuration presets (add-configuration-presets): reusable named partial
 * parameter documents with ordered inheritance, field locks, snapshot
 * comparison, reset-by-removal and viewer-only last-used state.
 *
 * A preset is a partial snapshot (`model` / `globals`) plus ordered
 * `parents`. Resolving a preset expands parents first (later parents
 * override earlier ones, the preset itself wins last), detects cycles by the
 * active inheritance path, and retains per-key provenance (the preset that
 * supplied the winning value). A lock blocks preset writes for that field:
 * the locked value stays and the skip is reported with the attempted value.
 *
 * Fields are identified by structured addresses: model fields use
 * `{ scope: 'model', path: [...] }` and global fields use
 * `{ scope: 'global', module, path: [...] }`.
 */

export const PRESET_DOCUMENT_VERSION = 2

/** Partial snapshot carried by one preset (missing buckets are empty). */
export interface ParameterPresetBody {
	parents?: string[]
	model?: Record<string, unknown>
	globals?: ModuleGlobalValues
}

/** One named preset. */
export interface ParameterPreset extends ParameterPresetBody {
	name: string
}

/** Presets accepted by the resolver: a name-keyed map or named objects. */
export type ParameterPresetInput = Record<string, ParameterPresetBody> | readonly ParameterPreset[]

export type ParameterFieldAddress = ParameterAddress
export type ParameterFieldLock = ParameterAddress | string

export interface SkippedPresetField {
	/** Structured address of the locked field. */
	address: ParameterFieldAddress
	/** Stable field id (`model:<path>` / `global:<module>:<path>`). */
	id: string
	/** Bare property path/key part of the id. */
	label: string
	/** Value the preset tried to write. */
	attemptedValue: unknown
	/** Value kept instead (current snapshot value when applying). */
	keptValue?: unknown
	/** Preset that attempted the write. */
	preset: string
	reason: 'locked'
}

export interface ResolvedParameterPreset {
	name: string
	/** Merged partial snapshot (parents first, later keys win). */
	snapshot: ParameterSnapshot
	/** Winning preset per stable field id. */
	provenance: Record<string, string>
	/** Presets in application order (parents first, shared parents once). */
	chain: string[]
	/** Locked fields the preset chain tried to change (deduplicated by id). */
	skipped: SkippedPresetField[]
}

// ---------------------------------------------------------------------------
// Stable field ids
// ---------------------------------------------------------------------------

function hasOwn(record: object, key: string): boolean {
	return Object.prototype.hasOwnProperty.call(record, key)
}

/** Assign as an own data property (document keys must never hit setters). */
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

export function modelFieldAddress(path: string | readonly string[]): ModelParameterAddress {
	return {
		scope: 'model',
		path: typeof path === 'string' ? path.split('.') : [...path],
	}
}

export function globalFieldAddress(
	module: string,
	path: string | readonly string[]
): GlobalParameterAddress {
	return {
		scope: 'global',
		module,
		path: typeof path === 'string' ? path.split('.') : [...path],
	}
}

/** Stable canonical id for a structured field address. */
export function parameterFieldAddressKey(address: ParameterFieldAddress): string {
	if (address.scope === 'model') return `model:${address.path.join('.')}`
	return `global:${globalAddressKey(address)}`
}

/** Parse a structured field address or its serialized stable id. */
export function parseParameterFieldAddress(input: unknown): ParameterFieldAddress | undefined {
	if (typeof input === 'string') {
		if (input.trim().startsWith('{')) {
			try {
				return parseParameterFieldAddress(JSON.parse(input))
			} catch {
				return undefined
			}
		}
		if (input.startsWith('model:'))
			return { scope: 'model', path: input.slice('model:'.length).split('.') }
		if (input.startsWith('global:')) {
			const parsed = parseGlobalAddressKey(input.slice('global:'.length))
			if (parsed) return parsed
		}
		if (
			input.startsWith('generation:') ||
			input.startsWith('libraries:') ||
			input.startsWith('lib:')
		) {
			throw new Error(
				`legacy colon-namespaced parameter id ${JSON.stringify(input)} is not supported; use a structured parameter address`
			)
		}
		// Bare labels/path names the model field.
		return { scope: 'model', path: input.split('.') }
	}
	if (isPlainRecord(input)) {
		if (input.scope === 'model') {
			const path = input.path
			if (Array.isArray(path) && path.length > 0 && path.every((s) => typeof s === 'string'))
				return { scope: 'model', path: [...path] as string[] }
			return undefined
		}
		if (input.scope === 'global') {
			const moduleId = input.module
			const path = input.path
			if (
				typeof moduleId === 'string' &&
				moduleId !== '' &&
				Array.isArray(path) &&
				path.length > 0 &&
				path.every((s) => typeof s === 'string')
			)
				return { scope: 'global', module: moduleId, path: [...path] as string[] }
			return undefined
		}
	}
	return undefined
}

/** Normalize a lock/reference (structured object or string id) to an address. */
export function normalizeParameterFieldAddress(input: ParameterFieldLock): ParameterFieldAddress {
	if (typeof input === 'object' && input !== null) {
		const parsed = parseParameterFieldAddress(input)
		if (parsed) return parsed
		throw new Error(`invalid parameter field address ${JSON.stringify(input)}`)
	}
	const parsed = parseParameterFieldAddress(input)
	if (!parsed) throw new Error(`invalid parameter field id ${JSON.stringify(input)}`)
	return parsed
}

/** Canonical stable id string for a lock/reference. */
export function normalizeParameterFieldId(input: ParameterFieldLock): string {
	return parameterFieldAddressKey(normalizeParameterFieldAddress(input))
}

function fieldLabel(address: ParameterFieldAddress): string {
	return address.path.join('.')
}

function cloneValue<T>(value: T): T {
	if (Array.isArray(value)) return value.map((v) => cloneValue(v)) as T
	if (isPlainRecord(value)) {
		const out: Record<string, unknown> = {}
		for (const [k, v] of Object.entries(value)) setOwn(out, k, cloneValue(v))
		return out as T
	}
	return value
}

function cloneSnapshot(snapshot: ParameterSnapshot): ParameterSnapshot {
	const cloneBucket = (bucket: Record<string, unknown>): Record<string, unknown> => {
		const out: Record<string, unknown> = {}
		for (const [k, v] of Object.entries(bucket)) setOwn(out, k, cloneValue(v))
		return out
	}
	const globals: Record<string, Record<string, unknown>> = {}
	for (const [moduleId, bucket] of Object.entries(snapshot.globals ?? {}))
		setOwn(globals, moduleId, cloneBucket(bucket))
	return {
		model: mergeModelValues({}, snapshot.model ?? {}),
		globals,
	}
}

/** Flatten a snapshot under stable field ids, one leaf per model/global property path. */
export function flattenParameterSnapshot(snapshot: ParameterSnapshot): Record<string, unknown> {
	const out: Record<string, unknown> = {}
	for (const [label, value] of Object.entries(flattenModelValues(snapshot.model ?? {})))
		setOwn(out, parameterFieldAddressKey(modelFieldAddress(label)), value)
	for (const [moduleId, bucket] of Object.entries(snapshot.globals ?? {})) {
		for (const [label, value] of Object.entries(flattenModelValues(bucket)))
			setOwn(out, parameterFieldAddressKey(globalFieldAddress(moduleId, label)), value)
	}
	return out
}

function setSnapshotField(
	snapshot: ParameterSnapshot,
	address: ParameterFieldAddress,
	value: unknown
): void {
	if (address.scope === 'model') {
		setModelPathValue(snapshot.model, address.path, cloneValue(value))
		return
	}
	const bucket = hasOwn(snapshot.globals, address.module) ? snapshot.globals[address.module]! : {}
	setModelPathValue(bucket, address.path, cloneValue(value))
	setOwn(snapshot.globals, address.module, bucket)
}

function deleteSnapshotField(snapshot: ParameterSnapshot, address: ParameterFieldAddress): void {
	if (address.scope === 'model') {
		deleteModelPathValue(snapshot.model, address.path)
		return
	}
	const bucket = snapshot.globals[address.module]
	if (!bucket) return
	deleteModelPathValue(bucket, address.path)
	if (Object.keys(bucket).length === 0) delete snapshot.globals[address.module]
}

function getSnapshotField(snapshot: ParameterSnapshot, address: ParameterFieldAddress): unknown {
	if (address.scope === 'model') return getModelPathValue(snapshot.model, address.path)
	const bucket = snapshot.globals[address.module]
	return bucket ? getModelPathValue(bucket, address.path) : undefined
}

function lockSet(locks?: Iterable<ParameterFieldLock>): Map<string, ParameterFieldAddress> {
	const out = new Map<string, ParameterFieldAddress>()
	for (const lock of locks ?? []) {
		const address = normalizeParameterFieldAddress(lock)
		out.set(parameterFieldAddressKey(address), address)
	}
	return out
}

// ---------------------------------------------------------------------------
// Preset resolution (parents first, active-path cycles, provenance)
// ---------------------------------------------------------------------------

function presetMap(input: ParameterPresetInput): Map<string, ParameterPreset> {
	const out = new Map<string, ParameterPreset>()
	if (Array.isArray(input)) {
		for (const preset of input) {
			const candidate = preset as Partial<ParameterPreset>
			if (!isPlainRecord(preset) || typeof candidate.name !== 'string' || candidate.name === '')
				throw new Error('parameter presets given as objects must have a non-empty string "name"')
			out.set(candidate.name, candidate as ParameterPreset)
		}
		return out
	}
	for (const [name, body] of Object.entries(input ?? {})) {
		if (!isPlainRecord(body))
			throw new Error(`preset "${name}" must be a mapping of parents/model/globals`)
		out.set(name, { ...body, name })
	}
	return out
}

function parentList(preset: ParameterPreset): string[] {
	if (preset.parents === undefined) return []
	if (
		!Array.isArray(preset.parents) ||
		preset.parents.some((p) => typeof p !== 'string' || p === '')
	)
		throw new Error(`preset "${preset.name}" parents must be an array of preset names`)
	return preset.parents
}

function dedupeSkipped(skipped: SkippedPresetField[]): SkippedPresetField[] {
	// Later attempts (children override parents) are the visible ones.
	const byId = new Map<string, SkippedPresetField>()
	for (const entry of skipped) byId.set(entry.id, entry)
	return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id))
}

interface ResolutionAccumulator {
	snapshot: ParameterSnapshot
	provenance: Record<string, string>
	chain: string[]
	skipped: SkippedPresetField[]
}

function applyPresetBody(
	acc: ResolutionAccumulator,
	preset: ParameterPreset,
	locks: Map<string, ParameterFieldAddress>
): void {
	const body: ParameterSnapshot = {
		model: preset.model ?? {},
		globals: preset.globals ?? {},
	}
	validatePresetModelValue(body.model, `preset "${preset.name}".model`, `preset "${preset.name}"`)
	for (const [moduleId, bucket] of Object.entries(body.globals)) {
		if (UNSAFE_KEYS.has(moduleId))
			throw presetError(`preset "${preset.name}"`, `unsafe module identity "${moduleId}"`)
		if (!isPlainRecord(bucket))
			throw presetError(
				`preset "${preset.name}"`,
				`preset "${preset.name}".globals.${moduleId} must be a mapping`
			)
		validatePresetModelValue(
			bucket,
			`preset "${preset.name}".globals.${moduleId}`,
			`preset "${preset.name}"`
		)
	}
	const flat = flattenParameterSnapshot(body)
	for (const [id, value] of Object.entries(flat)) {
		const address = parseParameterFieldAddress(id)!
		if (locks.has(id)) {
			acc.skipped.push({
				address,
				id,
				label: fieldLabel(address),
				attemptedValue: cloneValue(value),
				preset: preset.name,
				reason: 'locked',
			})
			continue
		}
		setSnapshotField(acc.snapshot, address, value)
		setOwn(acc.provenance, id, preset.name)
	}
}

function resolveInto(
	acc: ResolutionAccumulator,
	name: string,
	presets: Map<string, ParameterPreset>,
	locks: Map<string, ParameterFieldAddress>,
	activePath: string[]
): void {
	const cycleAt = activePath.indexOf(name)
	if (cycleAt >= 0) {
		const cycle = [...activePath.slice(cycleAt), name]
		throw new Error(`cyclic preset inheritance: ${cycle.join(' -> ')}`)
	}
	if (acc.chain.includes(name)) return
	const preset = presets.get(name)
	if (!preset) {
		const via = activePath.length ? ` (parent of "${activePath[activePath.length - 1]}")` : ''
		throw new Error(`unknown preset "${name}"${via}`)
	}
	for (const parent of parentList(preset))
		resolveInto(acc, parent, presets, locks, [...activePath, name])
	applyPresetBody(acc, preset, locks)
	acc.chain.push(name)
}

/**
 * Resolve one preset: parents expand first (in declared order), then the
 * preset itself. Cycles are detected on the active path only, so diamond
 * inheritance (a shared parent reached twice) is not a cycle. Locked fields
 * are excluded from the snapshot and reported in `skipped`.
 */
export function resolveParameterPreset(
	name: string,
	presets: ParameterPresetInput,
	options: { locks?: Iterable<ParameterFieldLock> } = {}
): ResolvedParameterPreset {
	const acc: ResolutionAccumulator = {
		snapshot: { model: {}, globals: {} },
		provenance: {},
		chain: [],
		skipped: [],
	}
	resolveInto(acc, name, presetMap(presets), lockSet(options.locks), [])
	return {
		name,
		snapshot: acc.snapshot,
		provenance: acc.provenance,
		chain: acc.chain,
		skipped: dedupeSkipped(acc.skipped),
	}
}

/** Compose several presets in order (later presets win per key). */
export function composeParameterPresets(
	names: readonly string[],
	presets: ParameterPresetInput,
	options: { locks?: Iterable<ParameterFieldLock> } = {}
): ResolvedParameterPreset {
	const map = presetMap(presets)
	const acc: ResolutionAccumulator = {
		snapshot: { model: {}, globals: {} },
		provenance: {},
		chain: [],
		skipped: [],
	}
	const locks = lockSet(options.locks)
	for (const name of names) resolveInto(acc, name, map, locks, [])
	return {
		name: names.join('+'),
		snapshot: acc.snapshot,
		provenance: acc.provenance,
		chain: acc.chain,
		skipped: dedupeSkipped(acc.skipped),
	}
}

export interface ApplyResolvedPresetResult {
	snapshot: ParameterSnapshot
	/** Stable ids actually written (sorted). */
	applied: string[]
	/** Locked fields the preset tried to change, with kept values (sorted). */
	skipped: SkippedPresetField[]
}

/**
 * Write a resolved preset over a current snapshot. Locked fields keep their
 * current value and are listed in `skipped` with the attempted value — the
 * visible-skip rule from the preset-composition scenario.
 */
export function applyResolvedPreset(
	current: ParameterSnapshot,
	resolved: ResolvedParameterPreset,
	locks?: Iterable<ParameterFieldLock>
): ApplyResolvedPresetResult {
	validatePresetModelValue(
		resolved.snapshot.model,
		`preset "${resolved.name}".model`,
		`preset "${resolved.name}"`
	)
	const locked = lockSet(locks)
	const next = cloneSnapshot(current)
	const applied: string[] = []
	const skipped: SkippedPresetField[] = []
	for (const [id, value] of Object.entries(flattenParameterSnapshot(resolved.snapshot))) {
		const address = parseParameterFieldAddress(id)!
		if (locked.has(id)) {
			skipped.push({
				address,
				id,
				label: fieldLabel(address),
				attemptedValue: cloneValue(value),
				keptValue: cloneValue(getSnapshotField(next, address)),
				preset: resolved.provenance[id] ?? resolved.name,
				reason: 'locked',
			})
			continue
		}
		setSnapshotField(next, address, value)
		applied.push(id)
	}
	applied.sort()
	skipped.sort((a, b) => a.id.localeCompare(b.id))
	return { snapshot: next, applied, skipped }
}

// ---------------------------------------------------------------------------
// Snapshot comparison by stable identifier and unit
// ---------------------------------------------------------------------------

export interface CompareParameterSnapshotsOptions {
	/** Declared model config (units for model fields). */
	config?: ParametersConfig
	/** Declared module-global configs keyed by module identity. */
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

export interface ParameterSnapshotChange {
	address: ParameterFieldAddress
	id: string
	label: string
	before: unknown
	after: unknown
	unit?: string
}

export interface ParameterSnapshotComparison {
	equal: boolean
	changes: ParameterSnapshotChange[]
}

function valuesEqual(a: unknown, b: unknown): boolean {
	if (Object.is(a, b)) return true
	if (Array.isArray(a) && Array.isArray(b))
		return a.length === b.length && a.every((v, i) => valuesEqual(v, b[i]))
	if (isPlainRecord(a) && isPlainRecord(b)) {
		const aKeys = Object.keys(a)
		const bKeys = Object.keys(b)
		return (
			aKeys.length === bKeys.length && aKeys.every((k) => hasOwn(b, k) && valuesEqual(a[k], b[k]))
		)
	}
	return false
}

function unitForField(id: string, options: CompareParameterSnapshotsOptions): string | undefined {
	const address = parseParameterFieldAddress(id)
	if (!address) return undefined
	let declared: ParameterConfig | undefined
	if (address.scope === 'model') {
		declared = options.config?.[address.path.join('.')]
	} else {
		const supplied = options.moduleConfigs ?? options.globalsConfig
		const raw =
			supplied && hasOwn(supplied, address.module)
				? supplied[address.module]!
				: getModuleGlobalRegistration(address.module)?.fields
		if (raw) {
			const fields =
				'fields' in raw && isPlainRecord(raw.fields)
					? (raw.fields as Record<string, unknown>)
					: (raw as Record<string, unknown>)
			const lookup = (config: Record<string, unknown>, path: string[]): unknown => {
				let current: unknown = config
				for (const segment of path) {
					if (!isPlainRecord(current) || !hasOwn(current, segment)) return undefined
					current = current[segment]
				}
				return current
			}
			const flat = fields[address.path.join('.')]
			const nested = lookup(fields, address.path)
			const found = flat ?? nested
			declared =
				isPlainRecord(found) && typeof (found as { type?: unknown }).type === 'string'
					? (found as ParameterConfig)
					: undefined
		}
	}
	return typeof declared?.unit === 'string' && declared.unit !== '' ? declared.unit : undefined
}

/** Compare two snapshots field by field (stable ids), including declared units. */
export function compareParameterSnapshots(
	before: ParameterSnapshot,
	after: ParameterSnapshot,
	options: CompareParameterSnapshotsOptions = {}
): ParameterSnapshotComparison {
	const flatBefore = flattenParameterSnapshot(before)
	const flatAfter = flattenParameterSnapshot(after)
	const ids = [...new Set([...Object.keys(flatBefore), ...Object.keys(flatAfter)])].sort()
	const changes: ParameterSnapshotChange[] = []
	for (const id of ids) {
		const hasBefore = hasOwn(flatBefore, id)
		const hasAfter = hasOwn(flatAfter, id)
		if (hasBefore && hasAfter && valuesEqual(flatBefore[id], flatAfter[id])) continue
		if (!hasBefore && !hasAfter) continue
		const address = parseParameterFieldAddress(id)!
		const change: ParameterSnapshotChange = {
			address,
			id,
			label: fieldLabel(address),
			before: flatBefore[id],
			after: flatAfter[id],
		}
		const unit = unitForField(id, options)
		if (unit !== undefined) change.unit = unit
		changes.push(change)
	}
	return { equal: changes.length === 0, changes }
}

/**
 * Stable identity of a resolved snapshot: sorted stable field ids with
 * values and declared units, independent of key order in the inputs.
 */
export function parameterSnapshotStableId(
	snapshot: ParameterSnapshot,
	options: CompareParameterSnapshotsOptions = {}
): string {
	const flat = flattenParameterSnapshot(snapshot)
	const entries = Object.keys(flat)
		.sort()
		.map((id) => [id, unitForField(id, options) ?? null, flat[id]])
	return JSON.stringify(entries)
}

// ---------------------------------------------------------------------------
// Reset: remove keys / override layers so defaults show through
// ---------------------------------------------------------------------------

export type ParameterResetScope =
	| ParameterFieldAddress
	| string
	| { kind: 'field'; address?: ParameterFieldAddress; id?: ParameterFieldLock }
	| { kind: 'bucket'; bucket: 'model' | 'globals'; module?: string }
	| { bucket: 'model' | 'globals' }
	| { kind: 'all' }

/**
 * Reset a (partial) snapshot by removing keys: a field reset deletes one
 * structured field address (or legacy stable id), a bucket reset clears that
 * bucket (optionally one module's globals), `all` clears everything. Absent
 * keys reveal declaration defaults at evaluation, so resetting a
 * preset-applied snapshot never needs to know the default values.
 */
export function resetParameterSnapshot(
	snapshot: ParameterSnapshot,
	scope: ParameterResetScope
): ParameterSnapshot {
	const next = cloneSnapshot(snapshot)
	const resetAll = (): ParameterSnapshot => ({ model: {}, globals: {} })
	if (typeof scope === 'string' && scope === 'all') return resetAll()
	if (typeof scope === 'string' && (scope === 'model' || scope === 'globals')) {
		if (scope === 'model') next.model = {}
		else next.globals = {}
		return next
	}
	if (typeof scope === 'string') {
		deleteSnapshotField(next, normalizeParameterFieldAddress(scope))
		return next
	}
	if (typeof scope === 'object' && scope !== null && 'scope' in scope) {
		const address = normalizeParameterFieldAddress(scope)
		deleteSnapshotField(next, address)
		return next
	}
	if ('kind' in scope && scope.kind === 'all') return resetAll()
	if ('kind' in scope && scope.kind === 'bucket') {
		const bucket = scope.bucket
		if (bucket === 'model') next.model = {}
		else if (scope.module) delete next.globals[scope.module]
		else next.globals = {}
		return next
	}
	if ('bucket' in scope) {
		if (scope.bucket === 'model') next.model = {}
		else next.globals = {}
		return next
	}
	const fieldScope = scope as { address?: ParameterFieldAddress; id?: ParameterFieldLock }
	const input = fieldScope.address ?? fieldScope.id
	if (input !== undefined) deleteSnapshotField(next, normalizeParameterFieldAddress(input))
	return next
}

/** Drop every layer whose source is `source` (the selected override layer). */
export function removeParameterLayer(
	entries: readonly ParameterFileEntry[],
	source: string
): ParameterFileEntry[] {
	const kept = entries.filter((entry) => entry.source !== source)
	if (kept.length === entries.length)
		throw new Error(`no parameter layer named "${source}" to remove`)
	return kept
}

/** Re-resolve layers without the selected override layer (defaults reveal). */
export function resolveParameterLayersWithoutSource(
	entries: readonly ParameterFileEntry[],
	source: string
): ResolvedParameterLayer {
	return resolveParameterLayers(removeParameterLayer(entries, source))
}

// ---------------------------------------------------------------------------
// Viewer-only last-used state, scoped to file + schema version
// ---------------------------------------------------------------------------

export const LAST_USED_STATE_VERSION = 1
export type LastUsedSchemaVersion = number | string

export interface LastUsedParameterState {
	version: typeof LAST_USED_STATE_VERSION
	fileId: string
	schemaVersion: LastUsedSchemaVersion
	snapshot: ParameterSnapshot
}

/** Storage key scoping last-used state to one file and schema version. */
export function lastUsedParameterStorageKey(
	fileId: string,
	schemaVersion: LastUsedSchemaVersion
): string {
	return `tsculpt:last-used:v${LAST_USED_STATE_VERSION}:${String(schemaVersion)}:${encodeURIComponent(fileId)}`
}

export function createLastUsedParameterState(
	fileId: string,
	schemaVersion: LastUsedSchemaVersion,
	snapshot: ParameterSnapshot
): LastUsedParameterState {
	return {
		version: LAST_USED_STATE_VERSION,
		fileId,
		schemaVersion,
		snapshot: cloneSnapshot(snapshot),
	}
}

/**
 * Restore last-used state only when the payload is well-formed and scoped to
 * exactly this file and schema version; anything else restores nothing.
 * This is viewer history only — the CLI never calls it.
 */
export function restoreLastUsedParameterState(
	state: unknown,
	fileId: string,
	schemaVersion: LastUsedSchemaVersion
): ParameterSnapshot | undefined {
	if (!isPlainRecord(state)) return undefined
	if (state.version !== LAST_USED_STATE_VERSION) return undefined
	if (state.fileId !== fileId || state.schemaVersion !== schemaVersion) return undefined
	if (!isPlainRecord(state.snapshot)) return undefined
	const snap = state.snapshot
	const bucket = (value: unknown): Record<string, unknown> | undefined =>
		value === undefined ? {} : isPlainRecord(value) ? value : undefined
	const model = bucket(snap.model)
	const rawGlobals = snap.globals === undefined ? {} : snap.globals
	if (!model || !isPlainRecord(rawGlobals)) return undefined
	if (hasOwn(snap, 'generation') || hasOwn(snap, 'libraries')) return undefined
	const globals: Record<string, Record<string, unknown>> = {}
	for (const [moduleId, value] of Object.entries(rawGlobals)) {
		if (!isPlainRecord(value)) return undefined
		setOwn(globals, moduleId, value)
	}
	return cloneSnapshot({ model, globals })
}

// ---------------------------------------------------------------------------
// Presets document (version 2): named presets, structured locks, axes, variants
// ---------------------------------------------------------------------------

export type ParameterAxisEntry = string | ({ name: string; preset?: string } & ParameterPresetBody)

export interface ParameterVariantBody {
	presets?: string[]
	exports?: string[]
}

export interface ParameterPresetDocument {
	version: typeof PRESET_DOCUMENT_VERSION
	presets: Record<string, ParameterPresetBody>
	axes?: Record<string, ParameterAxisEntry[]>
	variants?: Record<string, ParameterVariantBody>
	exports?: string[]
	/** Structured field locks (global addresses persisted as objects). */
	locks?: ParameterFieldAddress[]
}

export interface ParameterVariantCombination {
	name: string
	axisValues: Record<string, string>
	presetNames: string[]
	exports?: string[]
}

const PRESET_TOP_KEYS = new Set(['version', 'presets', 'axes', 'variants', 'exports', 'locks'])
const PRESET_BODY_KEYS = new Set(['parents', 'model', 'globals'])
const AXIS_ENTRY_KEYS = new Set(['name', 'preset', 'parents', 'model', 'globals'])
const VARIANT_BODY_KEYS = new Set(['presets', 'exports'])
const UNSAFE_KEYS = new Set(['__proto__', 'prototype', 'constructor'])

function presetError(path: string, detail: string): Error {
	return new Error(`${path}: ${detail}`)
}

function assertFiniteAndSafe(value: unknown, where: string, path: string): void {
	if (typeof value === 'number' && !Number.isFinite(value))
		throw presetError(path, `non-finite value at ${where}`)
	if (Array.isArray(value)) value.forEach((v, i) => assertFiniteAndSafe(v, `${where}[${i}]`, path))
	else if (isPlainRecord(value))
		for (const [k, v] of Object.entries(value)) {
			if (UNSAFE_KEYS.has(k)) throw presetError(path, `unsafe key "${k}" at ${where}`)
			assertFiniteAndSafe(v, `${where}.${k}`, path)
		}
}

function validatePresetModelValue(value: unknown, where: string, path: string): void {
	if (!isPlainRecord(value)) throw presetError(path, `${where} must be a mapping`)
	for (const [key, child] of Object.entries(value)) {
		if (UNSAFE_KEYS.has(key) || !isSafeModelSegment(key))
			throw presetError(
				path,
				`unsafe model key "${key}" at ${where}.${key} (property paths use safe identifier segments without dots)`
			)
		if (isPlainRecord(child) && !isUnitQualifiedValue(child))
			validatePresetModelValue(child, `${where}.${key}`, path)
	}
}

function requirePlainBucket(value: unknown, where: string, path: string): Record<string, unknown> {
	if (value === undefined) return {}
	if (!isPlainRecord(value)) throw presetError(path, `${where} must be a mapping`)
	assertFiniteAndSafe(value, where, path)
	return value
}

function decodePresetBody(value: unknown, where: string, path: string): ParameterPresetBody {
	if (!isPlainRecord(value)) throw presetError(path, `${where} must be a mapping`)
	for (const key of Object.keys(value)) {
		if (UNSAFE_KEYS.has(key)) throw presetError(path, `unsafe key "${key}" at ${where}`)
		if (!PRESET_BODY_KEYS.has(key)) throw presetError(path, `unknown key "${key}" at ${where}`)
	}
	const body: ParameterPresetBody = {}
	if (value.parents !== undefined) {
		if (
			!Array.isArray(value.parents) ||
			value.parents.some((p) => typeof p !== 'string' || p === '')
		)
			throw presetError(path, `${where}.parents must be an array of preset names`)
		body.parents = [...(value.parents as string[])]
	}
	if (value.model !== undefined) {
		body.model = requirePlainBucket(value.model, `${where}.model`, path)
		validatePresetModelValue(body.model, `${where}.model`, path)
	}
	if (value.globals !== undefined) {
		if (!isPlainRecord(value.globals))
			throw presetError(path, `${where}.globals must be a mapping of module identity to bucket`)
		const globals: Record<string, Record<string, unknown>> = {}
		for (const [moduleId, bucket] of Object.entries(value.globals)) {
			if (UNSAFE_KEYS.has(moduleId))
				throw presetError(path, `unsafe module identity "${moduleId}" at ${where}.globals`)
			if (moduleId.trim() === '')
				throw presetError(path, `${where}.globals module identity must not be empty`)
			const decoded = requirePlainBucket(bucket, `${where}.globals.${moduleId}`, path)
			validatePresetModelValue(decoded, `${where}.globals.${moduleId}`, path)
			setOwn(globals, moduleId, decoded)
		}
		body.globals = globals
	}
	return body
}

function decodeStringList(
	value: unknown,
	where: string,
	path: string,
	allowEmpty: boolean
): string[] {
	if (!Array.isArray(value) || value.some((v) => typeof v !== 'string' || v === ''))
		throw presetError(path, `${where} must be an array of non-empty strings`)
	if (!allowEmpty && value.length === 0) throw presetError(path, `${where} must not be empty`)
	return [...(value as string[])]
}

function decodeAxisEntry(value: unknown, where: string, path: string): ParameterAxisEntry {
	if (typeof value === 'string') {
		if (value === '') throw presetError(path, `${where} must be a non-empty preset name`)
		return value
	}
	if (!isPlainRecord(value)) throw presetError(path, `${where} must be a preset name or a mapping`)
	for (const key of Object.keys(value)) {
		if (UNSAFE_KEYS.has(key)) throw presetError(path, `unsafe key "${key}" at ${where}`)
		if (!AXIS_ENTRY_KEYS.has(key)) throw presetError(path, `unknown key "${key}" at ${where}`)
	}
	if (typeof value.name !== 'string' || value.name === '')
		throw presetError(path, `${where}.name must be a non-empty string`)
	const entry: { name: string; preset?: string } & ParameterPresetBody = { name: value.name }
	if (value.preset !== undefined) {
		if (typeof value.preset !== 'string' || value.preset === '')
			throw presetError(path, `${where}.preset must be a non-empty string`)
		if (value.parents !== undefined || value.model !== undefined || value.globals !== undefined)
			throw presetError(
				path,
				`${where} may reference a preset ("preset") or carry inline values, not both`
			)
		entry.preset = value.preset
		return entry
	}
	const { name: _name, preset: _preset, ...rest } = value
	Object.assign(entry, decodePresetBody(rest, where, path))
	return entry
}

/** Decode plain parsed data into a version-1 presets document (strict keys). */
export function decodeParameterPresetDocument(
	parsed: unknown,
	path: string
): ParameterPresetDocument {
	if (!isPlainRecord(parsed)) throw presetError(path, 'preset document must be a mapping')
	for (const key of Object.keys(parsed)) {
		if (UNSAFE_KEYS.has(key)) throw presetError(path, `unsafe key "${key}" is not allowed`)
		if (!PRESET_TOP_KEYS.has(key)) throw presetError(path, `unknown key "${key}"`)
	}
	if (parsed.version === undefined)
		throw presetError(path, `missing "version"; expected version ${PRESET_DOCUMENT_VERSION}`)
	if (parsed.version !== PRESET_DOCUMENT_VERSION)
		throw presetError(
			path,
			`incompatible version ${JSON.stringify(parsed.version)}; expected version ${PRESET_DOCUMENT_VERSION}`
		)
	const rawPresets = parsed.presets === undefined ? {} : parsed.presets
	if (!isPlainRecord(rawPresets))
		throw presetError(path, '"presets" must be a mapping of name to preset')
	const presets: Record<string, ParameterPresetBody> = {}
	for (const [name, body] of Object.entries(rawPresets)) {
		if (name === '' || UNSAFE_KEYS.has(name))
			throw presetError(path, `invalid preset name ${JSON.stringify(name)}`)
		setOwn(presets, name, decodePresetBody(body, `presets.${name}`, path))
	}
	const doc: ParameterPresetDocument = { version: PRESET_DOCUMENT_VERSION, presets }
	if (parsed.axes !== undefined) {
		if (!isPlainRecord(parsed.axes))
			throw presetError(path, '"axes" must be a mapping of axis name to entries')
		const axes: Record<string, ParameterAxisEntry[]> = {}
		for (const [axis, entries] of Object.entries(parsed.axes)) {
			if (axis === '' || UNSAFE_KEYS.has(axis))
				throw presetError(path, `invalid axis name ${JSON.stringify(axis)}`)
			if (!Array.isArray(entries) || entries.length === 0)
				throw presetError(path, `axes.${axis} must be a non-empty array of variant entries`)
			const decoded = entries.map((entry, i) => decodeAxisEntry(entry, `axes.${axis}[${i}]`, path))
			const names = decoded.map((e) => (typeof e === 'string' ? e : e.name))
			const seen = new Set<string>()
			for (const entryName of names) {
				if (seen.has(entryName))
					throw presetError(path, `axes.${axis} repeats variant name "${entryName}"`)
				seen.add(entryName)
			}
			setOwn(axes, axis, decoded)
		}
		doc.axes = axes
	}
	if (parsed.variants !== undefined) {
		if (!isPlainRecord(parsed.variants))
			throw presetError(path, '"variants" must be a mapping of variant name to presets')
		const variants: Record<string, ParameterVariantBody> = {}
		for (const [name, body] of Object.entries(parsed.variants)) {
			if (name === '' || UNSAFE_KEYS.has(name))
				throw presetError(path, `invalid variant name ${JSON.stringify(name)}`)
			if (!isPlainRecord(body)) throw presetError(path, `variants.${name} must be a mapping`)
			for (const key of Object.keys(body)) {
				if (UNSAFE_KEYS.has(key)) throw presetError(path, `unsafe key "${key}" at variants.${name}`)
				if (!VARIANT_BODY_KEYS.has(key))
					throw presetError(path, `unknown key "${key}" at variants.${name}`)
			}
			const variant: ParameterVariantBody = {}
			if (body.presets !== undefined)
				variant.presets = decodeStringList(body.presets, `variants.${name}.presets`, path, false)
			if (body.exports !== undefined)
				variant.exports = decodeStringList(body.exports, `variants.${name}.exports`, path, false)
			if (!variant.presets?.length)
				throw presetError(path, `variants.${name} must list at least one preset`)
			setOwn(variants, name, variant)
		}
		doc.variants = variants
	}
	if (parsed.exports !== undefined)
		doc.exports = decodeStringList(parsed.exports, '"exports"', path, false)
	if (parsed.locks !== undefined) {
		if (!Array.isArray(parsed.locks))
			throw presetError(path, '"locks" must be an array of structured parameter addresses')
		const locks: ParameterFieldAddress[] = []
		for (const [index, raw] of parsed.locks.entries()) {
			try {
				locks.push(normalizeParameterFieldAddress(raw as ParameterFieldLock))
			} catch (error) {
				throw presetError(
					path,
					`locks[${index}]: ${error instanceof Error ? error.message : String(error)}`
				)
			}
		}
		doc.locks = locks
	}
	return doc
}

/** Parse YAML/JSON presets-document text with the shared strict decoder. */
export function parseParameterPresetDocumentText(
	text: string,
	path: string
): ParameterPresetDocument {
	return decodeParameterPresetDocument(parseParameterDocumentText(text, path), path)
}

function sortedRecord(values: Record<string, unknown>): Record<string, unknown> {
	const out: Record<string, unknown> = {}
	for (const key of Object.keys(values).sort()) {
		const value = values[key]
		setOwn(out, key, isPlainRecord(value) ? sortedRecord(value as Record<string, unknown>) : value)
	}
	return out
}

function encodePresetBody(body: ParameterPresetBody): Record<string, unknown> {
	const out: Record<string, unknown> = {}
	if (body.parents?.length) out.parents = [...body.parents]
	if (body.model && Object.keys(body.model).length) out.model = sortedRecord(body.model)
	if (body.globals && Object.keys(body.globals).length) {
		const globals: Record<string, unknown> = {}
		for (const moduleId of Object.keys(body.globals).sort())
			setOwn(globals, moduleId, sortedRecord(body.globals[moduleId]!))
		out.globals = globals
	}
	return out
}

/** Encode a presets document as YAML or JSON (declaration order preserved). */
export function encodeParameterPresetDocument(
	doc: ParameterPresetDocument,
	format: 'yaml' | 'json' = 'yaml'
): string {
	if (doc.version !== PRESET_DOCUMENT_VERSION)
		throw presetError(
			format === 'json' ? '<json>' : '<yaml>',
			`incompatible version ${JSON.stringify(doc.version)}; expected version ${PRESET_DOCUMENT_VERSION}`
		)
	const out: Record<string, unknown> = { version: PRESET_DOCUMENT_VERSION }
	const presets: Record<string, unknown> = {}
	for (const [name, body] of Object.entries(doc.presets ?? {}))
		setOwn(presets, name, encodePresetBody(body))
	out.presets = presets
	if (doc.axes && Object.keys(doc.axes).length) {
		const axes: Record<string, unknown> = {}
		for (const [axis, entries] of Object.entries(doc.axes)) {
			setOwn(
				axes,
				axis,
				entries.map((entry) =>
					typeof entry === 'string'
						? entry
						: {
								name: entry.name,
								...(entry.preset ? { preset: entry.preset } : encodePresetBody(entry)),
							}
				)
			)
		}
		out.axes = axes
	}
	if (doc.variants && Object.keys(doc.variants).length) {
		const variants: Record<string, unknown> = {}
		for (const [name, variant] of Object.entries(doc.variants)) {
			const body: Record<string, unknown> = {}
			if (variant.presets?.length) body.presets = [...variant.presets]
			if (variant.exports?.length) body.exports = [...variant.exports]
			setOwn(variants, name, body)
		}
		out.variants = variants
	}
	if (doc.exports?.length) out.exports = [...doc.exports]
	if (doc.locks?.length) out.locks = [...doc.locks]
	return format === 'json' ? `${JSON.stringify(out, null, 2)}\n` : yamlStringify(out)
}

/** Synthetic preset name for an inline axis entry. */
export function inlineAxisPresetName(axis: string, entryName: string): string {
	return `${axis}:${entryName}`
}

/**
 * Preset map for a document: its named presets plus any inline axis entries
 * registered under synthetic names (`<axis>:<entry>`).
 */
export function parameterPresetMap(doc: ParameterPresetDocument): Record<string, ParameterPreset> {
	const out: Record<string, ParameterPreset> = {}
	for (const [name, body] of Object.entries(doc.presets ?? {})) setOwn(out, name, { ...body, name })
	for (const [axis, entries] of Object.entries(doc.axes ?? {})) {
		for (const entry of entries) {
			if (typeof entry === 'string' || entry.preset) continue
			const synthetic = inlineAxisPresetName(axis, entry.name)
			if (hasOwn(out, synthetic))
				throw new Error(
					`duplicate preset name "${synthetic}" from inline axis entry ${axis}=${entry.name}`
				)
			setOwn(out, synthetic, { ...entry, name: synthetic })
		}
	}
	return out
}

function axisEntryPresetName(
	axis: string,
	entry: ParameterAxisEntry
): { name: string; presetName: string } {
	if (typeof entry === 'string') return { name: entry, presetName: entry }
	return { name: entry.name, presetName: entry.preset ?? inlineAxisPresetName(axis, entry.name) }
}

/**
 * Cartesian expansion of the document's named axes in declaration order:
 * later axes vary fastest, and each combination composes its entry presets
 * in axis declaration order.
 *
 * Combination names join the per-axis entry names with `-`, which is not
 * injective (`{ x: ['a', 'a-b'], y: ['b-c', 'c'] }` gives two tuples named
 * `a-b-c`). Because variant names double as manifest identity and batch
 * `--variant` selectors, a collision is rejected here (at decode time for
 * batch, and for direct callers) naming both combinations by their axis
 * values, instead of letting two distinct combinations become
 * indistinguishable downstream.
 */
export function expandParameterPresetAxes(
	doc: ParameterPresetDocument
): ParameterVariantCombination[] {
	let combinations: ParameterVariantCombination[] = [{ name: '', axisValues: {}, presetNames: [] }]
	for (const [axis, entries] of Object.entries(doc.axes ?? {})) {
		const next: ParameterVariantCombination[] = []
		for (const combo of combinations) {
			for (const entry of entries) {
				const { name, presetName } = axisEntryPresetName(axis, entry)
				next.push({
					name: combo.name ? `${combo.name}-${name}` : name,
					axisValues: { ...combo.axisValues, [axis]: name },
					presetNames: [...combo.presetNames, presetName],
				})
			}
		}
		combinations = next
	}
	if (!doc.axes || Object.keys(doc.axes).length === 0)
		return [{ name: 'default', axisValues: {}, presetNames: [] }]
	const byName = new Map<string, ParameterVariantCombination>()
	for (const combination of combinations) {
		const prior = byName.get(combination.name)
		if (prior) {
			const describe = (c: ParameterVariantCombination) =>
				Object.entries(c.axisValues)
					.map(([axis, value]) => `${axis}=${value}`)
					.join(', ')
			throw new Error(
				`duplicate expanded combination name "${combination.name}": combinations (${describe(prior)}) and (${describe(combination)}) both expand to it; rename the axis entries so joined names are unique`
			)
		}
		byName.set(combination.name, combination)
	}
	return combinations
}

/** Explicit named variants from the document, in declaration order. */
export function expandParameterPresetVariants(
	doc: ParameterPresetDocument
): ParameterVariantCombination[] {
	return Object.entries(doc.variants ?? {}).map(([name, variant]) => {
		const combo: ParameterVariantCombination = {
			name,
			axisValues: {},
			presetNames: [...(variant.presets ?? [])],
		}
		if (variant.exports?.length) combo.exports = [...variant.exports]
		return combo
	})
}
