import { stringify as yamlStringify } from 'yaml'
import { globalsConfig } from './globals'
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
	modelPathSegments,
	setModelPathValue,
} from './types/parameters'

/**
 * Configuration presets (add-configuration-presets): reusable named partial
 * parameter documents with ordered inheritance, field locks, snapshot
 * comparison, reset-by-removal and viewer-only last-used state.
 *
 * A preset is a partial snapshot (`model` / `generation` / `libraries`) plus
 * ordered `parents`. Resolving a preset expands parents first (later parents
 * override earlier ones, the preset itself wins last), detects cycles by the
 * active inheritance path, and retains per-key provenance (the preset that
 * supplied the winning value). A lock blocks preset writes for that field:
 * the locked value stays and the skip is reported with the attempted value.
 *
 * Fields are identified by stable ids — `model:<property.path>`,
 * `generation:<key>`, `libraries:<package>:<label>` — so snapshots compare
 * by identity across key order, and a bare property path names the model field.
 */

export const PRESET_DOCUMENT_VERSION = 1

/** Partial snapshot carried by one preset (missing buckets are empty). */
export interface ParameterPresetBody {
	parents?: string[]
	model?: Record<string, unknown>
	generation?: Record<string, unknown>
	libraries?: Record<string, Record<string, unknown>>
}

/** One named preset. */
export interface ParameterPreset extends ParameterPresetBody {
	name: string
}

/** Presets accepted by the resolver: a name-keyed map or named objects. */
export type ParameterPresetInput = Record<string, ParameterPresetBody> | readonly ParameterPreset[]

export interface SkippedPresetField {
	/** Stable field id (`model:<property.path>` etc.). */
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

export function modelFieldId(label: string): string {
	return `model:${label}`
}

export function generationFieldId(key: string): string {
	return `generation:${key}`
}

export function libraryFieldId(pkg: string, label: string): string {
	return `libraries:${pkg}:${label}`
}

export interface ParsedParameterFieldId {
	bucket: 'model' | 'generation' | 'libraries'
	label: string
	package?: string
}

/** Parse a stable field id (also accepting viewer `lib:<pkg>:<label>` keys). */
export function parseParameterFieldId(id: string): ParsedParameterFieldId | undefined {
	if (id.startsWith('model:')) return { bucket: 'model', label: id.slice('model:'.length) }
	if (id.startsWith('generation:'))
		return { bucket: 'generation', label: id.slice('generation:'.length) }
	for (const prefix of ['libraries:', 'lib:']) {
		if (!id.startsWith(prefix)) continue
		const rest = id.slice(prefix.length)
		const sep = rest.indexOf(':')
		if (sep <= 0) return undefined
		return { bucket: 'libraries', package: rest.slice(0, sep), label: rest.slice(sep + 1) }
	}
	return undefined
}

/** Canonical stable id for a lock/reference: bare labels name the model field. */
export function normalizeParameterFieldId(id: string): string {
	const parsed = parseParameterFieldId(id)
	if (!parsed) return modelFieldId(id)
	if (parsed.bucket === 'model') return modelFieldId(parsed.label)
	if (parsed.bucket === 'generation') return generationFieldId(parsed.label)
	return libraryFieldId(parsed.package!, parsed.label)
}

function fieldLabel(id: string): string {
	return parseParameterFieldId(id)?.label ?? id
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
	const libraries: Record<string, Record<string, unknown>> = {}
	for (const [pkg, bucket] of Object.entries(snapshot.libraries ?? {}))
		setOwn(libraries, pkg, cloneBucket(bucket))
	return {
		model: mergeModelValues({}, snapshot.model ?? {}),
		generation: cloneBucket(snapshot.generation ?? {}),
		libraries,
	}
}

/** Flatten a snapshot under stable field ids, one leaf per model property path. */
export function flattenParameterSnapshot(snapshot: ParameterSnapshot): Record<string, unknown> {
	const out: Record<string, unknown> = {}
	for (const [label, value] of Object.entries(flattenModelValues(snapshot.model ?? {})))
		setOwn(out, modelFieldId(label), value)
	for (const [key, value] of Object.entries(snapshot.generation ?? {}))
		setOwn(out, generationFieldId(key), value)
	for (const [pkg, bucket] of Object.entries(snapshot.libraries ?? {}))
		for (const [label, value] of Object.entries(bucket))
			setOwn(out, libraryFieldId(pkg, label), value)
	return out
}

function setSnapshotField(snapshot: ParameterSnapshot, id: string, value: unknown): void {
	const parsed = parseParameterFieldId(normalizeParameterFieldId(id))
	if (!parsed) return
	if (parsed.bucket === 'libraries') {
		const pkg = parsed.package!
		const bucket = hasOwn(snapshot.libraries, pkg) ? snapshot.libraries[pkg]! : {}
		setOwn(bucket, parsed.label, cloneValue(value))
		setOwn(snapshot.libraries, pkg, bucket)
		return
	}
	if (parsed.bucket === 'model') {
		setModelPathValue(snapshot.model, modelPathSegments(parsed.label), cloneValue(value))
		return
	}
	setOwn(snapshot[parsed.bucket], parsed.label, cloneValue(value))
}

function deleteSnapshotField(snapshot: ParameterSnapshot, id: string): void {
	const parsed = parseParameterFieldId(normalizeParameterFieldId(id))
	if (!parsed) return
	if (parsed.bucket === 'libraries') {
		const bucket = snapshot.libraries[parsed.package!]
		if (bucket) delete bucket[parsed.label]
		return
	}
	if (parsed.bucket === 'model') {
		deleteModelPathValue(snapshot.model, modelPathSegments(parsed.label))
		return
	}
	delete snapshot[parsed.bucket][parsed.label]
}

function getSnapshotField(snapshot: ParameterSnapshot, id: string): unknown {
	const parsed = parseParameterFieldId(normalizeParameterFieldId(id))
	if (!parsed) return undefined
	if (parsed.bucket === 'libraries') return snapshot.libraries[parsed.package!]?.[parsed.label]
	if (parsed.bucket === 'model')
		return getModelPathValue(snapshot.model, modelPathSegments(parsed.label))
	return snapshot[parsed.bucket][parsed.label]
}

function lockSet(locks?: Iterable<string>): Set<string> {
	const out = new Set<string>()
	for (const id of locks ?? []) out.add(normalizeParameterFieldId(id))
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
			throw new Error(`preset "${name}" must be a mapping of parents/model/generation/libraries`)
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
	locks: Set<string>
): void {
	const body: ParameterSnapshot = {
		model: preset.model ?? {},
		generation: preset.generation ?? {},
		libraries: preset.libraries ?? {},
	}
	validatePresetModelValue(body.model, `preset "${preset.name}".model`, `preset "${preset.name}"`)
	const flat = flattenParameterSnapshot(body)
	for (const [id, value] of Object.entries(flat)) {
		if (locks.has(id)) {
			acc.skipped.push({
				id,
				label: fieldLabel(id),
				attemptedValue: cloneValue(value),
				preset: preset.name,
				reason: 'locked',
			})
			continue
		}
		setSnapshotField(acc.snapshot, id, value)
		setOwn(acc.provenance, id, preset.name)
	}
}

function resolveInto(
	acc: ResolutionAccumulator,
	name: string,
	presets: Map<string, ParameterPreset>,
	locks: Set<string>,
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
	options: { locks?: Iterable<string> } = {}
): ResolvedParameterPreset {
	const acc: ResolutionAccumulator = {
		snapshot: { model: {}, generation: {}, libraries: {} },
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
	options: { locks?: Iterable<string> } = {}
): ResolvedParameterPreset {
	const map = presetMap(presets)
	const acc: ResolutionAccumulator = {
		snapshot: { model: {}, generation: {}, libraries: {} },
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
	locks?: Iterable<string>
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
		if (locked.has(id)) {
			skipped.push({
				id,
				label: fieldLabel(id),
				attemptedValue: cloneValue(value),
				keptValue: cloneValue(getSnapshotField(next, id)),
				preset: resolved.provenance[id] ?? resolved.name,
				reason: 'locked',
			})
			continue
		}
		setSnapshotField(next, id, value)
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
	/** Declared generation config (defaults to `globalsConfig`). */
	generationConfig?: ParametersConfig
	/** Declared library config: per-package map or flat `lib:<pkg>:<label>` keys. */
	libraryConfig?: Record<string, ParametersConfig> | ParametersConfig
}

export interface ParameterSnapshotChange {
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
	const parsed = parseParameterFieldId(id)
	if (!parsed) return undefined
	let declared: ParameterConfig | undefined
	if (parsed.bucket === 'model') {
		declared = options.config?.[parsed.label]
	} else if (parsed.bucket === 'generation') {
		declared = (options.generationConfig ?? globalsConfig)[parsed.label]
	} else if (options.libraryConfig) {
		const lib = options.libraryConfig as Record<string, unknown>
		const perPackage = lib[parsed.package!]
		if (isPlainRecord(perPackage) && !hasOwn(perPackage, 'type')) {
			const cfg = (perPackage as ParametersConfig)[parsed.label]
			declared = cfg && typeof cfg === 'object' ? cfg : undefined
		} else {
			const flat = lib[`lib:${parsed.package}:${parsed.label}`]
			declared = isPlainRecord(flat) && hasOwn(flat, 'type') ? (flat as ParameterConfig) : undefined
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
		const change: ParameterSnapshotChange = {
			id,
			label: fieldLabel(id),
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
	| string
	| { kind: 'field'; id: string }
	| { kind: 'bucket'; bucket: 'model' | 'generation' | 'libraries' }
	| { bucket: 'model' | 'generation' | 'libraries' }
	| { kind: 'all' }

const RESET_BUCKETS = new Set(['model', 'generation', 'libraries'])

/**
 * Reset a (partial) snapshot by removing keys: a field reset deletes one
 * stable id, a bucket reset clears that bucket, `all` clears everything.
 * Absent keys reveal declaration defaults at evaluation, so resetting a
 * preset-applied snapshot never needs to know the default values.
 */
export function resetParameterSnapshot(
	snapshot: ParameterSnapshot,
	scope: ParameterResetScope
): ParameterSnapshot {
	const next = cloneSnapshot(snapshot)
	if (typeof scope === 'string' && scope === 'all') {
		return { model: {}, generation: {}, libraries: {} }
	}
	if (typeof scope === 'string' && RESET_BUCKETS.has(scope)) {
		next[scope as 'model' | 'generation' | 'libraries'] = {}
		return next
	}
	if (typeof scope === 'string') {
		deleteSnapshotField(next, scope)
		return next
	}
	if ('kind' in scope && scope.kind === 'all') return { model: {}, generation: {}, libraries: {} }
	if ('bucket' in scope) {
		next[scope.bucket] = {}
		return next
	}
	deleteSnapshotField(next, (scope as { id: string }).id)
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
	const generation = bucket(snap.generation)
	if (!model || !generation) return undefined
	const rawLibraries = snap.libraries === undefined ? {} : snap.libraries
	if (!isPlainRecord(rawLibraries)) return undefined
	const libraries: Record<string, Record<string, unknown>> = {}
	for (const [pkg, value] of Object.entries(rawLibraries)) {
		if (!isPlainRecord(value)) return undefined
		setOwn(libraries, pkg, value)
	}
	return cloneSnapshot({ model, generation, libraries })
}

// ---------------------------------------------------------------------------
// Presets document (version 1): named presets, axes, variants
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
	locks?: string[]
}

export interface ParameterVariantCombination {
	name: string
	axisValues: Record<string, string>
	presetNames: string[]
	exports?: string[]
}

const PRESET_TOP_KEYS = new Set(['version', 'presets', 'axes', 'variants', 'exports', 'locks'])
const PRESET_BODY_KEYS = new Set(['parents', 'model', 'generation', 'libraries'])
const AXIS_ENTRY_KEYS = new Set(['name', 'preset', 'parents', 'model', 'generation', 'libraries'])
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
	if (value.generation !== undefined)
		body.generation = requirePlainBucket(value.generation, `${where}.generation`, path)
	if (value.libraries !== undefined) {
		if (!isPlainRecord(value.libraries))
			throw presetError(path, `${where}.libraries must be a mapping of package to bucket`)
		const libraries: Record<string, Record<string, unknown>> = {}
		for (const [pkg, bucket] of Object.entries(value.libraries)) {
			if (UNSAFE_KEYS.has(pkg)) throw presetError(path, `unsafe library package "${pkg}"`)
			setOwn(libraries, pkg, requirePlainBucket(bucket, `${where}.libraries.${pkg}`, path))
		}
		body.libraries = libraries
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
		if (
			value.parents !== undefined ||
			value.model !== undefined ||
			value.generation !== undefined ||
			value.libraries !== undefined
		)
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
		const locks = decodeStringList(parsed.locks, '"locks"', path, true)
		doc.locks = locks.map((id) => normalizeParameterFieldId(id))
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
	if (body.generation && Object.keys(body.generation).length)
		out.generation = sortedRecord(body.generation)
	if (body.libraries && Object.keys(body.libraries).length) {
		const libraries: Record<string, unknown> = {}
		for (const pkg of Object.keys(body.libraries).sort())
			setOwn(libraries, pkg, sortedRecord(body.libraries[pkg]!))
		out.libraries = libraries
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
