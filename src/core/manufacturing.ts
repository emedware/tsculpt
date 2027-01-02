import earcut from 'earcut'
import {
	type Computable,
	type Computed,
	computedRegistry,
	createComputation,
	createDerivedComputation,
	isComputation,
	isPromiseLike,
} from './computed'
import {
	type DiagnosticMode,
	type DiagnosticSink,
	currentDiagnosticSink,
	normalizeDiagnosticMode,
	recordAutomaticDiagnostic,
} from './diagnostics'
import { box as boxBase } from './geometries'
import { analyzeGeometry } from './geometry-utils'
import { currentModuleGlobalOverrides, registerGlobalParameters } from './module-globals'
import { type NamedCollection, normalizeNamedCollection } from './named-collections'
import { Semaphore } from './ts/semaphore'
import { Vector2, Vector3, v2, v3 } from './types'
import { AContour, Contour, Polygon } from './types/contour'
import { AMesh, Mesh } from './types/mesh'
import type { Decimal, ParametersConfig } from './types/parameters'
export type { NamedCollection, NamedOrAnonymousCollection } from './named-collections'
export * from './assembly-checks'
export * from './print-joints'
export * from './fastener-seats'
export * from './printable-threads'
export * from './captive-mechanisms'
export * from './print-feature-analysis'
export * from './build-volume-splitting'
export * from './build-orientation'
export * from './cavity-drainage'

/**
 * Optional manufacturing profiles (`tsculpt/manufacturing`): printer and
 * material catalogs, user-calibrated fits, labeled gap coupons and opt-in
 * dimensional compensation.
 *
 * Nothing here runs unless a sculpt file imports this entry point. The
 * fitting/compensation split is deliberate (see design.md):
 *
 * - **Input allowance** (clearance between mating parts) is resolved by
 *   `resolveInputAllowance` — explicit operation allowance first, then a
 *   requested calibrated fit, then an optional bucket default, then zero.
 *   It never depends on process compensation.
 * - **Process compensation** (`applyManufacturingCompensation`) is opt-in,
 *   applied in build coordinates once after placement, and records what it
 *   did. Duplicate slicer compensation is flagged only when the caller
 *   supplies a slicer declaration; actual slicer state is never inferred.
 *
 * Calibration records are versioned and keyed by printer, material,
 * process, orientation and feature class (plus fit). A missing record is
 * reported, never silently reused across a different orientation/feature.
 */

export const MANUFACTURING_PACKAGE = 'tsculpt/manufacturing'
export const CALIBRATION_RECORD_VERSION = 1 as const

// ---------------------------------------------------------------------------
// Catalogs: printers and materials (stable ids, explicit units)
// ---------------------------------------------------------------------------

/** All catalog dimensions are millimetres unless the field name says otherwise. */
export interface PrinterProfile {
	/** Stable catalog id (never renamed; user copies get their own id). */
	id: string
	/** Human-readable printer model. */
	model: string
	nozzleDiameterMm: number
	layerHeightMm: number
	/** Build volume extents `[x, y, z]` in mm. */
	buildVolumeMm: [number, number, number]
	process: string
}

export interface MaterialProfile {
	/** Stable catalog id. */
	id: string
	/** Material type label, e.g. `PLA`. */
	type: string
	/** Density in g/cm3 (used for mass: `volumeMm3 / 1000 * density`). */
	densityGPerCm3: number
	/** Typical shrinkage as a fraction (0.005 = 0.5%) in XY and Z. */
	shrinkage: { xy: number; z: number }
	/** Minimum recommended wall in mm (guidance, overridable in validation). */
	minWallMm: number
	/** Guidance wall in mm (perimeter multiples suggestion). */
	recommendedWallMm: number
}

function freezePrinter(p: PrinterProfile): PrinterProfile {
	return Object.freeze({
		...p,
		buildVolumeMm: Object.freeze([...p.buildVolumeMm]) as [number, number, number],
	})
}

function freezeMaterial(m: MaterialProfile): MaterialProfile {
	return Object.freeze({ ...m, shrinkage: Object.freeze({ ...m.shrinkage }) })
}

export const PRINTER_CATALOG: Readonly<Record<string, PrinterProfile>> = Object.freeze({
	'generic-fdm-220': freezePrinter({
		id: 'generic-fdm-220',
		model: 'Generic FDM 220',
		nozzleDiameterMm: 0.4,
		layerHeightMm: 0.2,
		buildVolumeMm: [220, 220, 250],
		process: 'fdm',
	}),
	'bambu-a1': freezePrinter({
		id: 'bambu-a1',
		model: 'Bambu Lab A1',
		nozzleDiameterMm: 0.4,
		layerHeightMm: 0.2,
		buildVolumeMm: [256, 256, 256],
		process: 'fdm',
	}),
	'prusa-mk4': freezePrinter({
		id: 'prusa-mk4',
		model: 'Prusa MK4',
		nozzleDiameterMm: 0.4,
		layerHeightMm: 0.2,
		buildVolumeMm: [250, 210, 220],
		process: 'fdm',
	}),
})

export const MATERIAL_CATALOG: Readonly<Record<string, MaterialProfile>> = Object.freeze({
	pla: freezeMaterial({
		id: 'pla',
		type: 'PLA',
		densityGPerCm3: 1.24,
		shrinkage: { xy: 0.003, z: 0.002 },
		minWallMm: 0.8,
		recommendedWallMm: 1.2,
	}),
	petg: freezeMaterial({
		id: 'petg',
		type: 'PETG',
		densityGPerCm3: 1.27,
		shrinkage: { xy: 0.004, z: 0.003 },
		minWallMm: 0.8,
		recommendedWallMm: 1.2,
	}),
	abs: freezeMaterial({
		id: 'abs',
		type: 'ABS',
		densityGPerCm3: 1.05,
		shrinkage: { xy: 0.007, z: 0.005 },
		minWallMm: 1.2,
		recommendedWallMm: 1.6,
	}),
	asa: freezeMaterial({
		id: 'asa',
		type: 'ASA',
		densityGPerCm3: 1.07,
		shrinkage: { xy: 0.006, z: 0.004 },
		minWallMm: 1.2,
		recommendedWallMm: 1.6,
	}),
})

export function getPrinter(id: string): PrinterProfile {
	const printer = PRINTER_CATALOG[id]
	if (!printer)
		throw new Error(
			`unknown printer "${id}" (catalog ids: ${Object.keys(PRINTER_CATALOG).join(', ')})`
		)
	return printer
}

export function getMaterial(id: string): MaterialProfile {
	const material = MATERIAL_CATALOG[id]
	if (!material)
		throw new Error(
			`unknown material "${id}" (catalog ids: ${Object.keys(MATERIAL_CATALOG).join(', ')})`
		)
	return material
}

function assertFinite(name: string, value: number): void {
	if (typeof value !== 'number' || !Number.isFinite(value))
		throw new Error(`${name} must be a finite number, got ${String(value)}`)
}

/** Editable user copy of a catalog printer: mutating it never touches the catalog. */
export function editablePrinterCopy(
	printer: PrinterProfile | string,
	overrides: Partial<PrinterProfile> = {}
): PrinterProfile {
	const base = typeof printer === 'string' ? getPrinter(printer) : printer
	const copy: PrinterProfile = {
		...base,
		...overrides,
		buildVolumeMm: [...(overrides.buildVolumeMm ?? base.buildVolumeMm)] as [number, number, number],
	}
	assertFinite('nozzleDiameterMm', copy.nozzleDiameterMm)
	assertFinite('layerHeightMm', copy.layerHeightMm)
	if (copy.nozzleDiameterMm <= 0) throw new Error('nozzleDiameterMm must be positive')
	if (copy.layerHeightMm <= 0) throw new Error('layerHeightMm must be positive')
	if (copy.buildVolumeMm.some((v) => !Number.isFinite(v) || v <= 0))
		throw new Error('buildVolumeMm entries must be positive finite numbers (mm)')
	return copy
}

/** Editable user copy of a catalog material: mutating it never touches the catalog. */
export function editableMaterialCopy(
	material: MaterialProfile | string,
	overrides: Partial<MaterialProfile> = {}
): MaterialProfile {
	const base = typeof material === 'string' ? getMaterial(material) : material
	const copy: MaterialProfile = {
		...base,
		...overrides,
		shrinkage: { ...base.shrinkage, ...(overrides.shrinkage ?? {}) },
	}
	assertFinite('densityGPerCm3', copy.densityGPerCm3)
	if (copy.densityGPerCm3 <= 0) throw new Error('densityGPerCm3 must be positive')
	assertFinite('shrinkage.xy', copy.shrinkage.xy)
	assertFinite('shrinkage.z', copy.shrinkage.z)
	assertFinite('minWallMm', copy.minWallMm)
	assertFinite('recommendedWallMm', copy.recommendedWallMm)
	if (copy.minWallMm < 0) throw new Error('minWallMm must not be negative')
	if (copy.recommendedWallMm < 0) throw new Error('recommendedWallMm must not be negative')
	return copy
}

/** Mass in grams for a volume in mm3: `volumeMm3 / 1000 * densityGPerCm3`. */
export function materialMassGrams(volumeMm3: number, material?: MaterialProfile | string): number {
	if (material === undefined) {
		const selection = effectivePrintingSelection()
		if (!selection)
			throw new Error(
				'materialMassGrams requires a material argument when no printing context is active'
			)
		material = selection.material
	}
	assertFinite('volumeMm3', volumeMm3)
	if (volumeMm3 < 0) throw new Error('volumeMm3 must not be negative')
	const m = typeof material === 'string' ? getMaterial(material) : material
	return (volumeMm3 / 1000) * m.densityGPerCm3
}

// ---------------------------------------------------------------------------
// Fits, orientations, feature classes
// ---------------------------------------------------------------------------

export const FIT_KINDS = ['press', 'snug', 'sliding', 'loose'] as const
export type FitKind = (typeof FIT_KINDS)[number]

export const ORIENTATIONS = ['horizontal', 'vertical'] as const
export type ManufacturingOrientation = (typeof ORIENTATIONS)[number]

export const FEATURE_CLASSES = ['bore', 'pin', 'slot', 'planar'] as const
export type ManufacturingFeatureClass = (typeof FEATURE_CLASSES)[number] | (string & {})

export function assertFitKind(fit: string): FitKind {
	if (!(FIT_KINDS as readonly string[]).includes(fit))
		throw new Error(`unknown fit "${fit}" (expected one of: ${FIT_KINDS.join(', ')})`)
	return fit as FitKind
}

export function assertOrientation(orientation: string): ManufacturingOrientation {
	if (!(ORIENTATIONS as readonly string[]).includes(orientation))
		throw new Error(
			`unknown orientation "${orientation}" (expected one of: ${ORIENTATIONS.join(', ')})`
		)
	return orientation as ManufacturingOrientation
}

// ---------------------------------------------------------------------------
// Versioned calibration records (keyed by printer/material/process/
// orientation/feature class/fit)
// ---------------------------------------------------------------------------

export interface CalibrationRequest {
	printerId: string
	materialId: string
	process: string
	orientation: ManufacturingOrientation
	featureClass: ManufacturingFeatureClass
	fit: FitKind
}

export interface CouponMeasurement {
	measuredGapMm: number
	note?: string
}

export interface CalibrationRecord extends CalibrationRequest {
	version: typeof CALIBRATION_RECORD_VERSION
	/** Stable key: `printer:material:process:orientation:feature:fit`. */
	id: string
	/** Nominal total gap (mm) of the coupon pair that produced this record. */
	nominalGapMm: number
	/** Effective correction in mm per side, derived from the nominal record. */
	correctionPerSideMm: number
	/** User measurements, kept separate from nominal values (never overwrites). */
	userMeasurements: readonly CouponMeasurement[]
	/** Latest suggested per-side correction from user measurements, if any. */
	suggestedCorrectionPerSideMm?: number
}

// Escape the key separator (and the escape character) so a `:` inside a
// printer/material/process/feature string can never collide two contexts.
function keyPart(value: string): string {
	return value.replace(/%/g, '%25').replace(/:/g, '%3A')
}

export function calibrationRecordKey(request: CalibrationRequest): string {
	return [
		request.printerId,
		request.materialId,
		request.process,
		request.orientation,
		request.featureClass,
		request.fit,
	]
		.map(keyPart)
		.join(':')
}

export function createCalibrationRecord(
	input: CalibrationRequest & {
		nominalGapMm: number
		correctionPerSideMm: number
		userMeasurements?: readonly CouponMeasurement[]
	}
): CalibrationRecord {
	assertFitKind(input.fit)
	assertOrientation(input.orientation)
	assertFinite('nominalGapMm', input.nominalGapMm)
	assertFinite('correctionPerSideMm', input.correctionPerSideMm)
	if (input.nominalGapMm < 0) throw new Error('nominalGapMm must not be negative')
	for (const [k, v] of [
		['printerId', input.printerId],
		['materialId', input.materialId],
		['process', input.process],
		['orientation', input.orientation],
		['featureClass', input.featureClass],
	] as const) {
		if (typeof v !== 'string' || v === '') throw new Error(`${k} must be a non-empty string`)
	}
	return {
		version: CALIBRATION_RECORD_VERSION,
		id: calibrationRecordKey(input),
		printerId: input.printerId,
		materialId: input.materialId,
		process: input.process,
		orientation: input.orientation,
		featureClass: input.featureClass,
		fit: input.fit,
		nominalGapMm: input.nominalGapMm,
		correctionPerSideMm: input.correctionPerSideMm,
		userMeasurements: [...(input.userMeasurements ?? [])],
	}
}

export type CalibrationResolution =
	| { found: true; record: CalibrationRecord; correctionPerSideMm: number }
	| { found: false; diagnostic: string; requestedKey: string; correctionPerSideMm?: undefined }

/**
 * Resolve a calibration record by exact key. A record calibrated for a
 * different orientation/feature/printer/material/process/fit is never
 * reused: the miss reports the requested context instead.
 */
export function resolveCalibration(
	records: readonly CalibrationRecord[],
	request: CalibrationRequest
): CalibrationResolution {
	assertFitKind(request.fit)
	assertOrientation(request.orientation)
	const key = calibrationRecordKey(request)
	// Match on every context field, not just the record's stored `id`, so a
	// stale/forged id can never alias a record into the wrong context.
	const record = records.find(
		(r) =>
			r.printerId === request.printerId &&
			r.materialId === request.materialId &&
			r.process === request.process &&
			r.orientation === request.orientation &&
			r.featureClass === request.featureClass &&
			r.fit === request.fit
	)
	if (record) return { found: true, record, correctionPerSideMm: record.correctionPerSideMm }
	const sameFit = records.filter((r) => r.fit === request.fit).map((r) => r.id)
	const hint = sameFit.length
		? ` Records exist for fit "${request.fit}" in other contexts (${sameFit.join(', ')}), but they do not apply to this request.`
		: ''
	return {
		found: false,
		requestedKey: key,
		diagnostic: `missing calibration for ${request.fit} fit: no record for printer "${request.printerId}", material "${request.materialId}", process "${request.process}", orientation "${request.orientation}", feature "${request.featureClass}" (key "${key}"). Generate and measure a coupon in that context instead of reusing another.${hint}`,
	}
}

// ---------------------------------------------------------------------------
// Input allowance resolution (independent of process compensation)
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Evaluation-scoped printing context
// ---------------------------------------------------------------------------

/** Printing selection supplied to an evaluation (viewer/CLI or explicit scope). */
export interface PrintingContext {
	/** Explicit manufacturing identifier-field overrides for this evaluation. */
	values?: Record<string, unknown>
	/** Pre-resolved selection (mostly for explicit fixtures). */
	selection?: ManufacturingSelection
	/** Calibration records available to calibrated fits in this evaluation. */
	calibrationRecords?: readonly CalibrationRecord[]
}

interface ResolvedPrintingContext {
	values?: Record<string, unknown>
	selection?: ManufacturingSelection
	resolvedSelection?: ManufacturingSelection
	calibrationRecords: readonly CalibrationRecord[]
}

interface AsyncContextStore<T> {
	run<R>(store: T, callback: () => R): R
}

let printingContextStore: AsyncContextStore<ResolvedPrintingContext> | null | undefined
let printingContextStorePromise:
	| Promise<AsyncContextStore<ResolvedPrintingContext> | null>
	| undefined
let fallbackPrintingContext: ResolvedPrintingContext | undefined
let fallbackActiveRoot: symbol | undefined
const fallbackPrintingSemaphore = new Semaphore()

async function loadPrintingContextStore(): Promise<AsyncContextStore<ResolvedPrintingContext> | null> {
	if (printingContextStore !== undefined) return printingContextStore
	printingContextStorePromise ??= (async () => {
		const host = globalThis as { __TSCULPT_FORCE_PRINTING_CONTEXT_FALLBACK__?: boolean }
		if (host.__TSCULPT_FORCE_PRINTING_CONTEXT_FALLBACK__) return null
		try {
			const asyncHooks = (await import(/* @vite-ignore */ 'node:async_hooks')) as {
				AsyncLocalStorage: new () => AsyncContextStore<ResolvedPrintingContext>
			}
			return new asyncHooks.AsyncLocalStorage()
		} catch {
			return null
		}
	})()
	printingContextStore = await printingContextStorePromise
	return printingContextStore
}

function resolvePrintingContext(
	input: PrintingContext,
	outer: ResolvedPrintingContext | undefined
): ResolvedPrintingContext {
	const values =
		input.values !== undefined
			? { ...(outer?.values ?? {}), ...input.values }
			: outer?.values !== undefined
				? { ...outer.values }
				: undefined
	const selection =
		input.selection ??
		(input.values !== undefined ? undefined : (outer?.resolvedSelection ?? outer?.selection))
	return {
		values,
		selection,
		calibrationRecords: input.calibrationRecords ?? outer?.calibrationRecords ?? [],
	}
}

function activeStoredPrintingContext(
	store: AsyncContextStore<ResolvedPrintingContext>
): ResolvedPrintingContext | undefined {
	return (store as { getStore?: () => ResolvedPrintingContext | undefined }).getStore?.()
}

function activePrintingContext(): ResolvedPrintingContext | undefined {
	// With AsyncLocalStorage available, only the per-async-execution store is
	// authoritative. Never fall back to another evaluation's global slot when
	// getStore() is undefined (e.g. a concurrent top-level evaluation).
	if (printingContextStore) return activeStoredPrintingContext(printingContextStore)
	return fallbackPrintingContext
}

function readManufacturingGlobals(): Record<string, unknown> {
	const m = manufacturing
	// Read every control so dependency tracking observes all relevant fields,
	// but forward only explicitly scoped overrides to the selection resolver;
	// omitted controls fall back to catalog guidance for the selected
	// material/printer (matching the declaration defaults for the defaults).
	const read: Record<string, unknown> = {
		printer: m.printer,
		printerModel: m.printerModel,
		nozzleDiameter: m.nozzleDiameter,
		layerHeight: m.layerHeight,
		buildVolumeX: m.buildVolumeX,
		buildVolumeY: m.buildVolumeY,
		buildVolumeZ: m.buildVolumeZ,
		material: m.material,
		materialDensity: m.materialDensity,
		materialShrinkageXy: m.materialShrinkageXy,
		materialShrinkageZ: m.materialShrinkageZ,
		minimumWallGuidance: m.minimumWallGuidance,
		fit: m.fit,
		inputAllowanceMode: m.inputAllowanceMode,
		inputAllowancePerSide: m.inputAllowancePerSide,
		orientation: m.orientation,
		featureClass: m.featureClass,
		compensationEnabled: m.compensationEnabled,
		xyShrinkage: m.xyShrinkage,
		zShrinkage: m.zShrinkage,
		holeCorrectionPerSide: m.holeCorrectionPerSide,
		firstLayerRelief: m.firstLayerRelief,
		minimumWall: m.minimumWall,
		minimumFeatureSize: m.minimumFeatureSize,
		overhangThreshold: m.overhangThreshold,
	}
	const overrides = currentModuleGlobalOverrides(MANUFACTURING_PACKAGE)
	const out: Record<string, unknown> = {}
	for (const key of Object.keys(read)) {
		const override = overrides[key]
		if (override !== undefined) out[key] = override
	}
	return out
}

function selectionOfPrintingContext(
	context: ResolvedPrintingContext | undefined
): ManufacturingSelection | undefined {
	if (!context) return undefined
	if (context.selection) return context.selection
	const base = readManufacturingGlobals()
	const values = { ...base, ...(context.values ?? {}) }
	return manufacturingSelectionFromValues(values)
}

/** Current selection from the printing context or registered global overrides (used by operations). */
function effectivePrintingSelection(
	context: ResolvedPrintingContext | undefined = activePrintingContext()
): ManufacturingSelection | undefined {
	const contextual = selectionOfPrintingContext(context)
	if (contextual) return contextual
	const overrides = currentModuleGlobalOverrides(MANUFACTURING_PACKAGE)
	const base = readManufacturingGlobals()
	if (Object.keys(overrides).length === 0) return undefined
	return manufacturingSelectionFromValues(base)
}

function valuesEqual(
	a: Record<string, unknown> | undefined,
	b: Record<string, unknown> | undefined
): boolean {
	if (a === b) return true
	if (a === undefined || b === undefined) return false
	const aKeys = Object.keys(a).sort()
	const bKeys = Object.keys(b).sort()
	if (aKeys.length !== bKeys.length) return false
	for (let i = 0; i < aKeys.length; i++) {
		const key = aKeys[i]!
		if (key !== bKeys[i] || !Object.is(a[key], b[key])) return false
	}
	return true
}

function sameResolvedPrintingContext(
	a: ResolvedPrintingContext,
	b: ResolvedPrintingContext
): boolean {
	if (a === b) return true
	if (!valuesEqual(a.values, b.values)) return false
	if (JSON.stringify(a.calibrationRecords) !== JSON.stringify(b.calibrationRecords)) return false
	if (a.selection !== b.selection) {
		const sa = selectionOfPrintingContext(a)
		const sb = selectionOfPrintingContext(b)
		if (sa !== sb && JSON.stringify(sa) !== JSON.stringify(sb)) return false
	}
	return true
}

const NESTED_DIFFERENT_CONTEXT_ERROR =
	'printing-context: nested request for a different context is not supported in a host without async context support and was rejected before changing the active context'

function parsePrintingContextArgs<T>(
	first: PrintingContext | (() => T | Promise<T>),
	second: PrintingContext | (() => T | Promise<T>)
): { input: PrintingContext; fn: () => T | Promise<T> } {
	return {
		fn: (typeof first === 'function' ? first : second) as () => T | Promise<T>,
		input: (typeof first === 'function' ? second : first) as PrintingContext,
	}
}

async function runWithPrintingContext<T>(
	input: PrintingContext,
	fn: () => T | Promise<T>,
	root: boolean
): Promise<T> {
	// Capture fallback ownership synchronously before any await so sibling root
	// calls made in the same tick are recognized as independent roots and queue.
	const fallbackEntry = fallbackPrintingContext
	const store =
		printingContextStore !== undefined ? printingContextStore : await loadPrintingContextStore()
	if (store) {
		const outer = root ? undefined : activeStoredPrintingContext(store)
		if (!outer) {
			const context = resolvePrintingContext(input, undefined)
			return await store.run(context, fn)
		}
		const overlay = resolvePrintingContext(input, outer)
		// Same-context nested requests overlay; different-context nested requests
		// run isolated without inheriting outer fields.
		const context = sameResolvedPrintingContext(overlay, outer)
			? overlay
			: resolvePrintingContext(input, undefined)
		return await store.run(context, fn)
	}
	if (!root && fallbackEntry !== undefined) {
		const previous = fallbackEntry
		const overlay = resolvePrintingContext(input, previous)
		if (!sameResolvedPrintingContext(overlay, previous))
			throw new Error(NESTED_DIFFERENT_CONTEXT_ERROR)
		const owningRoot = fallbackActiveRoot
		fallbackPrintingContext = overlay
		try {
			return await fn()
		} finally {
			// Only restore the overlay if its owning root is still active and the
			// slot still holds this overlay. An abandoned nested callback must not
			// overwrite a later serialized root's context.
			if (
				owningRoot !== undefined &&
				fallbackActiveRoot === owningRoot &&
				fallbackPrintingContext === overlay
			) {
				fallbackPrintingContext = previous
			}
		}
	}
	await fallbackPrintingSemaphore.acquire()
	const rootToken = Symbol('printing-context-root')
	const previous = fallbackPrintingContext
	try {
		fallbackActiveRoot = rootToken
		fallbackPrintingContext = resolvePrintingContext(input, undefined)
		return await fn()
	} finally {
		if (fallbackActiveRoot === rootToken) {
			fallbackActiveRoot = undefined
			fallbackPrintingContext = previous
		}
		fallbackPrintingSemaphore.release()
	}
}

/**
 * Run `fn` as an independent host-managed printing evaluation. This is the
 * explicit root/queue entry point for hosts (CLI/worker and fallback hosts):
 * within the evaluation, manufacturing operations observe the context across
 * awaited work, and the context is released in `finally` on success or failure
 * before the next root is admitted. Hosts without async context serialize root
 * evaluations on a semaphore even when another root is active; hosts with
 * async context run each root in its own async store. Root evaluations do not
 * inherit fields from an outer context.
 *
 * Both `(context, fn)` and `(fn, context)` argument orders are accepted.
 */
export async function withPrintingEvaluation<T>(
	context: PrintingContext,
	fn: () => T | Promise<T>
): Promise<T>
export async function withPrintingEvaluation<T>(
	fn: () => T | Promise<T>,
	context: PrintingContext
): Promise<T>
export async function withPrintingEvaluation<T>(
	first: PrintingContext | (() => T | Promise<T>),
	second: PrintingContext | (() => T | Promise<T>)
): Promise<T> {
	const { input, fn } = parsePrintingContextArgs(first, second)
	return await runWithPrintingContext(input, fn, true)
}

/**
 * Run `fn` with a nested or top-level printing context. At top level (no
 * active context) it acts as a root evaluation. With an active context:
 * hosts with native async context run a same-context request as an overlay and
 * a different-context request in isolation without inheriting outer fields;
 * fallback hosts overlay same-context requests (including across awaits) and
 * reject different-context requests explicitly before invoking `fn` or
 * changing the active context. Unwrapped reads in fallback hosts may observe
 * the active fallback context while a root turn is held and are not promised
 * isolation; use `withPrintingEvaluation` for independent host evaluations.
 *
 * Both `(context, fn)` and `(fn, context)` argument orders are accepted.
 */
export async function withPrintingContext<T>(
	context: PrintingContext,
	fn: () => T | Promise<T>
): Promise<T>
export async function withPrintingContext<T>(
	fn: () => T | Promise<T>,
	context: PrintingContext
): Promise<T>
export async function withPrintingContext<T>(
	first: PrintingContext | (() => T | Promise<T>),
	second: PrintingContext | (() => T | Promise<T>)
): Promise<T> {
	const { input, fn } = parsePrintingContextArgs(first, second)
	return await runWithPrintingContext(input, fn, false)
}

/** Active printing selection for this evaluation, or undefined outside context. */
export function currentPrintingSelection(): ManufacturingSelection | undefined {
	return selectionOfPrintingContext(activePrintingContext())
}

/** Calibration records attached to the active printing context. */
export function currentPrintingCalibrationRecords(): readonly CalibrationRecord[] {
	return activePrintingContext()?.calibrationRecords ?? []
}

/** Validate and read the optional `calibrationRecords` module export. */
export function calibrationRecordsFromModule(module: Record<string, unknown>): CalibrationRecord[] {
	const raw = module.calibrationRecords
	if (raw === undefined) return []
	const list = typeof raw === 'function' ? (raw as () => unknown)() : raw
	if (!Array.isArray(list))
		throw new Error('calibrationRecords export must be an array of calibration records')
	return list.map((entry, index) => validateCalibrationRecord(entry, index))
}

function validateCalibrationRecord(value: unknown, index: number): CalibrationRecord {
	const at = `calibrationRecords[${index}]`
	if (typeof value !== 'object' || value === null || Array.isArray(value))
		throw new Error(`${at} must be an object`)
	const record = value as Partial<CalibrationRecord>
	if (record.version !== 1) throw new Error(`${at}.version must be 1`)
	for (const field of ['id', 'printerId', 'materialId', 'process'] as const)
		if (typeof record[field] !== 'string') throw new Error(`${at}.${field} must be a string`)
	if (typeof record.orientation !== 'string') throw new Error(`${at}.orientation must be a string`)
	assertOrientation(record.orientation)
	if (typeof record.fit !== 'string') throw new Error(`${at}.fit must be a string`)
	assertFitKind(record.fit)
	if (typeof record.featureClass !== 'string')
		throw new Error(`${at}.featureClass must be a string`)
	for (const field of ['nominalGapMm', 'correctionPerSideMm'] as const)
		if (typeof record[field] !== 'number' || !Number.isFinite(record[field]))
			throw new Error(`${at}.${field} must be a finite number`)
	if (!Array.isArray(record.userMeasurements))
		throw new Error(`${at}.userMeasurements must be an array`)
	return record as CalibrationRecord
}

export interface InputAllowanceRequest extends Partial<CalibrationRequest> {
	/** Explicit signed per-side allowance from the mating operation. Wins first. */
	explicitPerSideMm?: number
	fit?: FitKind
	calibrationRecords?: readonly CalibrationRecord[]
	/** Manufacturing-bucket default per-side allowance, when no calibration applies. */
	defaultPerSideMm?: number
}

export interface InputAllowance {
	perSideMm: number
	source: 'explicit' | 'calibration' | 'default' | 'none'
	diagnostic?: string
	calibrationKey?: string
}

function explicitAllowanceFromSelection(
	selection: ManufacturingSelection | undefined
): number | undefined {
	if (!selection) return undefined
	if (selection.inputAllowanceMode !== undefined)
		return selection.inputAllowanceMode === 'explicit'
			? selection.inputAllowancePerSideMm
			: undefined
	// Legacy snapshots used zero to mean automatic; non-zero values were
	// explicit overrides. Preserve that reading when no mode was recorded.
	return selection.inputAllowancePerSideMm !== 0 ? selection.inputAllowancePerSideMm : undefined
}

/**
 * Resolve the input allowance for a mating feature. Precedence: explicit
 * operation allowance, then a requested calibrated fit, then the bucket
 * default, then zero. Process compensation plays no part here.
 */
export function resolveInputAllowance(request: InputAllowanceRequest): InputAllowance {
	const context = activePrintingContext()
	const selection = effectivePrintingSelection(context)
	const selectedExplicit = explicitAllowanceFromSelection(selection)
	{
		const fit = request.fit ?? selection?.fit
		if (fit !== undefined) assertFitKind(fit)
		let explicitPerSideMm = request.explicitPerSideMm
		if (explicitPerSideMm === undefined && selectedExplicit !== undefined) {
			// Process compensation (including hole correction) plays no part in
			// input allowance resolution; hole correction is applied when sizing
			// holes/bores at feature construction.
			explicitPerSideMm = selectedExplicit
		}
		request = {
			...request,
			fit,
			explicitPerSideMm,
			calibrationRecords: request.calibrationRecords ?? context?.calibrationRecords,
			printerId: request.printerId ?? selection?.printer.id,
			materialId: request.materialId ?? selection?.material.id,
			process: request.process ?? selection?.printer.process,
			orientation: request.orientation ?? selection?.orientation,
			featureClass: request.featureClass ?? selection?.featureClass,
		}
	}
	// An unknown requested fit fails even when an explicit allowance would
	// otherwise win: precedence picks the value, never silently accepts a
	// misspelled/unsupported fit kind.
	if (request.fit !== undefined) assertFitKind(request.fit)
	if (request.explicitPerSideMm !== undefined) {
		assertFinite('explicitPerSideMm', request.explicitPerSideMm)
		return { perSideMm: request.explicitPerSideMm, source: 'explicit' }
	}
	if (request.fit !== undefined) {
		assertFitKind(request.fit)
		const requestKey: CalibrationRequest = {
			printerId: request.printerId ?? '',
			materialId: request.materialId ?? '',
			process: request.process ?? '',
			orientation: request.orientation ?? 'vertical',
			featureClass: request.featureClass ?? 'bore',
			fit: request.fit,
		}
		const resolved = resolveCalibration(request.calibrationRecords ?? [], requestKey)
		if (resolved.found)
			return {
				perSideMm: resolved.correctionPerSideMm,
				source: 'calibration',
				calibrationKey: resolved.record.id,
			}
		const fallback: InputAllowance = {
			perSideMm: request.defaultPerSideMm ?? 0,
			source: request.defaultPerSideMm !== undefined ? 'default' : 'none',
			diagnostic: resolved.diagnostic,
		}
		if (request.defaultPerSideMm !== undefined)
			assertFinite('defaultPerSideMm', request.defaultPerSideMm)
		return fallback
	}
	if (request.defaultPerSideMm !== undefined) {
		assertFinite('defaultPerSideMm', request.defaultPerSideMm)
		return { perSideMm: request.defaultPerSideMm, source: 'default' }
	}
	return { perSideMm: 0, source: 'none' }
}

// ---------------------------------------------------------------------------
// Labeled gap coupons
// ---------------------------------------------------------------------------

export interface LabeledCouponPair {
	label: string
	nominalGapMm: number
	/** Total gap / 2, plus any hole correction supplied for the bore. */
	clearancePerSideMm: number
	/** Hole correction per side (mm) baked into the socket bore, if any. */
	holeCorrectionPerSideMm?: number
	orientation: ManufacturingOrientation
	featureClass: ManufacturingFeatureClass
	pin: Mesh
	socket: Mesh
}

export interface CouponGenerationResult {
	pairs: LabeledCouponPair[]
	orientation: ManufacturingOrientation
	featureClass: ManufacturingFeatureClass
}

function mergeBoxes(boxes: Mesh[]): Mesh {
	const faces: [number, number, number][] = []
	const vectors: Vector3[] = []
	for (const b of boxes) {
		const offset = vectors.length
		vectors.push(...b.vectors.map((v) => v3(v[0]!, v[1]!, v[2]!)))
		for (const f of b.faces) faces.push([f[0]! + offset, f[1]! + offset, f[2]! + offset])
	}
	return Mesh.preservingTopology(faces, vectors)
}

/** Square-bore socket frame (four bars, no Boolean) around a bore of `boreMm`. */
function buildSocketFrameMesh(
	boreMm: number,
	lengthMm: number,
	wallMm: number,
	orientation: ManufacturingOrientation,
	nominalPinMm: number
): Mesh {
	const outerMm = boreMm + 2 * wallMm
	if (orientation === 'vertical') {
		// Bore axis Z: socket frame in XY centred on origin.
		const off = boreMm / 2 + wallMm / 2
		const barX = (cy: number) =>
			boxBase({
				radius: v3(outerMm / 2, wallMm / 2, lengthMm / 2),
				center: v3(0, cy, lengthMm / 2),
			})
		const barY = (cx: number) =>
			boxBase({
				radius: v3(wallMm / 2, boreMm / 2, lengthMm / 2),
				center: v3(cx, 0, lengthMm / 2),
			})
		return mergeBoxes([barX(off), barX(-off), barY(off), barY(-off)])
	}
	// Bore axis X: socket frame in YZ around (y=0, z=nominalPinMm/2).
	const off = boreMm / 2 + wallMm / 2
	const cz = nominalPinMm / 2
	const barTop = (dz: number) =>
		boxBase({
			radius: v3(lengthMm / 2, outerMm / 2, wallMm / 2),
			center: v3(lengthMm / 2, 0, cz + dz),
		})
	const barSide = (dy: number) =>
		boxBase({
			radius: v3(lengthMm / 2, wallMm / 2, boreMm / 2),
			center: v3(lengthMm / 2, dy, cz),
		})
	return mergeBoxes([barTop(off), barTop(-off), barSide(off), barSide(-off)])
}

/**
 * Generate labeled pin/socket coupon pairs over candidate total gaps, in
 * the target print orientation. The socket is a four-bar frame around a
 * square bore (no Boolean needed); its bore is `pin + gap` (plus twice any
 * `holeCorrectionPerSideMm`), its wall `wallMm` thick. Labels and nominal
 * gaps travel with each pair as metadata for calibration records.
 */
export function generateLabeledCoupons(options: {
	candidateGapsMm: readonly number[]
	orientation?: ManufacturingOrientation
	featureClass?: ManufacturingFeatureClass
	nominalPinMm?: number
	lengthMm?: number
	wallMm?: number
	holeCorrectionPerSideMm?: number
	/** Compensation object whose `holeCorrectionPerSideMm` sizes the bores. */
	compensation?: Pick<ManufacturingCompensation, 'holeCorrectionPerSideMm'>
}): CouponGenerationResult {
	const orientation = assertOrientation(options.orientation ?? 'vertical')
	const featureClass = options.featureClass ?? 'bore'
	const pinMm = options.nominalPinMm ?? 10
	const lengthMm = options.lengthMm ?? 12
	const wallMm = options.wallMm ?? 3
	const holeCorrection =
		options.holeCorrectionPerSideMm ?? options.compensation?.holeCorrectionPerSideMm ?? 0
	if (!options.candidateGapsMm?.length)
		throw new Error('candidateGapsMm must list at least one gap')
	for (const [name, v] of [
		['nominalPinMm', pinMm],
		['lengthMm', lengthMm],
		['wallMm', wallMm],
		['holeCorrectionPerSideMm', holeCorrection],
	] as const)
		assertFinite(name, v)
	if (pinMm <= 0 || lengthMm <= 0 || wallMm <= 0)
		throw new Error('nominalPinMm, lengthMm and wallMm must be positive')
	for (const gap of options.candidateGapsMm) {
		assertFinite('candidateGapMm', gap)
		if (gap < 0) throw new Error(`candidate gap must not be negative, got ${gap}`)
	}

	const pairs = options.candidateGapsMm.map((gap) => {
		// Actual per-side clearance of the generated bore: the bore is
		// `pin + gap + 2 * holeCorrection`, so clearance includes the hole
		// correction supplied for the bore.
		const clearancePerSideMm = gap / 2 + holeCorrection
		const boreMm = pinMm + gap + 2 * holeCorrection
		if (boreMm <= 0) throw new Error('bore size (pin + gap + hole correction) must be positive')
		const label = `gap-${gap.toFixed(2)}mm-${orientation}-${featureClass}`
		const pin =
			orientation === 'vertical'
				? boxBase({
						radius: v3(pinMm / 2, pinMm / 2, lengthMm / 2),
						center: v3(0, 0, lengthMm / 2),
					})
				: boxBase({
						radius: v3(lengthMm / 2, pinMm / 2, pinMm / 2),
						center: v3(lengthMm / 2, 0, pinMm / 2),
					})
		const socket = buildSocketFrameMesh(boreMm, lengthMm, wallMm, orientation, pinMm)
		return {
			label,
			nominalGapMm: gap,
			clearancePerSideMm,
			holeCorrectionPerSideMm: holeCorrection,
			orientation,
			featureClass,
			pin,
			socket,
		}
	})
	return { pairs, orientation, featureClass }
}

/** Calibration record seeded from a coupon pair (nominal gap from the pair). */
export function calibrationRecordFromCoupon(
	pair: LabeledCouponPair,
	context: Omit<CalibrationRequest, 'orientation' | 'featureClass' | 'fit'> & {
		orientation: ManufacturingOrientation
		featureClass: ManufacturingFeatureClass
		fit: FitKind
	},
	measuredGapMm?: number
): CalibrationRecord {
	if (context.orientation !== pair.orientation)
		throw new Error(
			`calibration context orientation "${context.orientation}" does not match coupon pair orientation "${pair.orientation}" (label "${pair.label}"); a coupon record must be stored under the orientation it was generated in`
		)
	if (context.featureClass !== pair.featureClass)
		throw new Error(
			`calibration context feature class "${context.featureClass}" does not match coupon pair feature class "${pair.featureClass}" (label "${pair.label}"); a coupon record must be stored under the feature class it was generated for`
		)
	const record = createCalibrationRecord({
		...context,
		nominalGapMm: pair.nominalGapMm,
		correctionPerSideMm: pair.clearancePerSideMm,
	})
	return measuredGapMm === undefined ? record : recordCouponMeasurement(record, measuredGapMm)
}

/**
 * Save a user measurement against a record, separately from nominal values.
 * The suggested correction is `(measured - nominal) / 2` per side; the
 * record's nominal gap and correction are left unchanged.
 */
export function recordCouponMeasurement(
	record: CalibrationRecord,
	measuredGapMm: number,
	note?: string
): CalibrationRecord {
	assertFinite('measuredGapMm', measuredGapMm)
	if (measuredGapMm < 0) throw new Error('measuredGapMm must not be negative')
	const userMeasurements = [
		...record.userMeasurements,
		note === undefined ? { measuredGapMm } : { measuredGapMm, note },
	]
	return {
		...record,
		userMeasurements,
		suggestedCorrectionPerSideMm: (measuredGapMm - record.nominalGapMm) / 2,
	}
}

// ---------------------------------------------------------------------------
// Opt-in compensation in build coordinates (applied once, recorded)
// ---------------------------------------------------------------------------

export interface ManufacturingCompensation {
	/** XY shrinkage fraction to pre-compensate (0.005 = 0.5%). Default 0. */
	xyShrinkage?: number
	/** Z shrinkage fraction to pre-compensate. Default 0. */
	zShrinkage?: number
	/**
	 * Internal hole correction in mm per side, enlarging holes/bores at
	 * feature construction. Consume it when sizing a hole — via
	 * `correctedHoleSizeMm`, `boreFrameMesh`, or a coupon's
	 * `compensation`/`holeCorrectionPerSideMm` option — rather than scaling
	 * a finished bare mesh, where it is recorded in the report but not
	 * smeared over solid regions.
	 */
	holeCorrectionPerSideMm?: number
	/** First-layer (elephant-foot) relief in mm toward the part centre. Default 0. */
	firstLayerReliefMm?: number
	/** Height band (mm from the bed) the relief applies to. Default 0.2. */
	firstLayerHeightMm?: number
	/**
	 * Slicer compensation the caller declares (mm). Only this supplied
	 * declaration is compared — actual slicer state is never inferred.
	 */
	slicerDeclared?: {
		xyCompensationMm?: number
		zCompensationMm?: number
		holeCorrectionPerSideMm?: number
	}
}

export interface CompensationWarning {
	code: 'duplicate-slicer-compensation'
	message: string
}

/** Hole correction per side (mm) carried by a compensation profile or a bare number. */
export function holeCorrectionPerSideMmOf(
	compensation: Pick<ManufacturingCompensation, 'holeCorrectionPerSideMm'> | number
): number {
	const hole =
		typeof compensation === 'number' ? compensation : (compensation.holeCorrectionPerSideMm ?? 0)
	assertFinite('holeCorrectionPerSideMm', hole)
	return hole === 0 ? 0 : hole
}

/**
 * Hole/bore size after applying a per-side hole correction at feature
 * construction: `nominal + 2 * holeCorrectionPerSideMm`. This is the
 * applied path for `ManufacturingCompensation.holeCorrectionPerSideMm` —
 * size holes with it (or `boreFrameMesh`) instead of scaling a bare mesh.
 */
export function correctedHoleSizeMm(
	nominalSizeMm: number,
	compensation?: Pick<ManufacturingCompensation, 'holeCorrectionPerSideMm'> | number
): number {
	assertFinite('nominalSizeMm', nominalSizeMm)
	if (nominalSizeMm <= 0) throw new Error('nominalSizeMm must be positive')
	const effective = compensation ?? effectivePrintingSelection()?.compensation ?? {}
	const corrected = nominalSizeMm + 2 * holeCorrectionPerSideMmOf(effective)
	if (corrected <= 0)
		throw new Error(
			`corrected hole size must be positive (nominal ${nominalSizeMm}mm with hole correction ${holeCorrectionPerSideMmOf(effective)}mm per side)`
		)
	return corrected
}

export interface BoreFrameOptions {
	/** Square bore size (mm) before hole correction. */
	nominalBoreMm: number
	/** Compensation profile whose hole correction sizes the bore. */
	compensation?: Pick<ManufacturingCompensation, 'holeCorrectionPerSideMm'>
	/** Explicit per-side hole correction (mm); wins over `compensation`. */
	holeCorrectionPerSideMm?: number
	/** Bore length along its axis (mm). Default 12. */
	lengthMm?: number
	/** Frame wall thickness around the bore (mm). Default 3. */
	wallMm?: number
	/** Bore axis orientation: `vertical` = Z, `horizontal` = X. Default `vertical`. */
	orientation?: ManufacturingOrientation
}

/**
 * Square-bore socket frame with the hole correction applied at
 * construction: the bore is `nominalBoreMm + 2 * holeCorrectionPerSideMm`
 * (from `compensation` or the explicit option), so the correction is
 * genuinely applied to the feature geometry.
 */
export function boreFrameMesh(options: BoreFrameOptions): Mesh {
	const orientation = options.orientation ?? 'vertical'
	const lengthMm = options.lengthMm ?? 12
	const wallMm = options.wallMm ?? 3
	const hole =
		options.holeCorrectionPerSideMm ??
		options.compensation?.holeCorrectionPerSideMm ??
		effectivePrintingSelection()?.compensation.holeCorrectionPerSideMm ??
		0
	assertFinite('holeCorrectionPerSideMm', hole)
	assertFinite('lengthMm', lengthMm)
	assertFinite('wallMm', wallMm)
	if (lengthMm <= 0 || wallMm <= 0) throw new Error('lengthMm and wallMm must be positive')
	const boreMm = correctedHoleSizeMm(options.nominalBoreMm, hole)
	// Horizontal frames are centred at z = nominalBoreMm/2 like the coupons.
	return buildSocketFrameMesh(boreMm, lengthMm, wallMm, orientation, options.nominalBoreMm)
}

export interface CompensationReport {
	applied: boolean
	alreadyApplied: boolean
	nominal: { sizeMm: [number, number, number] }
	compensated: { sizeMm: [number, number, number] }
	corrections: {
		xyShrinkage: number
		zShrinkage: number
		holeCorrectionPerSideMm: number
		firstLayerReliefMm: number
	}
	warnings: CompensationWarning[]
}

function sizeMmOf(mesh: AMesh): [number, number, number] {
	const b = mesh.bbox()
	return [b.max[0]! - b.min[0]!, b.max[1]! - b.min[1]!, b.max[2]! - b.min[2]!]
}

interface CompensatedOutputMeta {
	signature: string
	/** Ultimate nominal (uncompensated) source mesh the output was derived from. */
	input: AMesh
	/** Originating report, returned verbatim (minus `alreadyApplied`) on reuse. */
	report: CompensationReport
}

// Keyed by input mesh, then by canonical profile signature: the same input
// compensated under a different profile is a different application, never a
// cache hit for the earlier profile's geometry/report.
const compensatedByInput = new WeakMap<
	AMesh,
	Map<string, { mesh: Mesh; report: CompensationReport }>
>()
// Originating metadata travels with each compensated output so preview ->
// export reuse returns the original nominal dimensions and warnings, and a
// profile change can be re-derived from the nominal source instead of
// stacking on the already-compensated geometry.
const compensatedOutputMeta = new WeakMap<object, CompensatedOutputMeta>()

/**
 * Deduplicate repeated reads of the same (possibly cloned) compensation report
 * within one evaluation collector. Separate evaluations get separate sinks and
 * report again, matching the per-call contract.
 */
const reportOrigins = new WeakMap<CompensationReport, CompensationReport>()
const reportedOriginsBySink = new WeakMap<DiagnosticSink, WeakSet<CompensationReport>>()

export interface CompensationOptions {
	/** Diagnostic mode for manufacturing warnings. Default `'auto'`. */
	diagnostics?: DiagnosticMode
}

function reportOrigin(report: CompensationReport): CompensationReport {
	return reportOrigins.get(report) ?? report
}

function reportCompensationWarnings(report: CompensationReport, mode: DiagnosticMode): void {
	const sink = currentDiagnosticSink()
	if (!sink) return
	if (mode === 'silent') return
	const origin = reportOrigin(report)
	let reported = reportedOriginsBySink.get(sink)
	if (!reported) {
		reported = new WeakSet<CompensationReport>()
		reportedOriginsBySink.set(sink, reported)
	}
	if (reported.has(origin)) return
	reported.add(origin)
	for (const warning of report.warnings) {
		recordAutomaticDiagnostic(mode, {
			severity: 'warning',
			code: warning.code,
			source: 'manufacturing',
			message: warning.message,
			details: { warningCode: warning.code },
		})
	}
}

/** Canonical signature of a compensation profile (all fields, -0 normalized). */
function compensationSignature(
	xy: number,
	z: number,
	hole: number,
	relief: number,
	band: number,
	slicer: ManufacturingCompensation['slicerDeclared']
): string {
	const canon = (v: number | undefined) => (v === undefined || v === 0 ? 0 : v)
	return JSON.stringify([
		canon(xy),
		canon(z),
		canon(hole),
		canon(relief),
		canon(band),
		canon(slicer?.xyCompensationMm),
		canon(slicer?.zCompensationMm),
		canon(slicer?.holeCorrectionPerSideMm),
	])
}

function cloneReport(report: CompensationReport, alreadyApplied: boolean): CompensationReport {
	const cloned: CompensationReport = {
		...report,
		alreadyApplied,
		nominal: { sizeMm: [...report.nominal.sizeMm] as [number, number, number] },
		compensated: { sizeMm: [...report.compensated.sizeMm] as [number, number, number] },
		corrections: { ...report.corrections },
		warnings: report.warnings.map((w) => ({ ...w })),
	}
	reportOrigins.set(cloned, reportOrigin(report))
	return cloned
}

/**
 * Apply opt-in compensation in build coordinates, once after placement:
 * XY shrinkage scales about the part's XY centre, Z shrinkage about the
 * bed plane (bbox minimum Z), and first-layer relief pulls only vertices
 * in the first-layer band toward the XY centre. The report retains nominal
 * and compensated dimensions plus every correction applied. Hole
 * correction is a feature-level correction: it is recorded (and counts as
 * applied) but does not alter a bare mesh — apply it at construction via
 * `correctedHoleSizeMm` / `boreFrameMesh`.
 *
 * Idempotent per (mesh, profile): applying the same profile to an
 * already-compensated mesh (e.g. previewed mesh reused at export) returns
 * it unchanged with `alreadyApplied: true` and the originating report
 * (original nominal dimensions and warnings) instead of double-scaling. A
 * different profile on the same input — or on a compensated output — is
 * derived from the nominal source mesh, never substituted with the earlier
 * profile's result. A no-op profile (`applied: false`) does not mark its
 * output as compensated, so a real profile can still follow it. Each fresh
 * evaluation of a sculpt applies its profile exactly once.
 */
export function applyManufacturingCompensation(
	mesh: AMesh,
	compensation?: ManufacturingCompensation,
	options: CompensationOptions = {}
): { mesh: Mesh; report: CompensationReport } {
	if (!options || typeof options !== 'object')
		throw new Error('manufacturing compensation: options must be an object')
	const effective = compensation ?? effectivePrintingSelection()?.compensation ?? {}
	const diagnosticsMode = normalizeDiagnosticMode(options.diagnostics)
	const xy = effective.xyShrinkage ?? 0
	const z = effective.zShrinkage ?? 0
	const hole = effective.holeCorrectionPerSideMm ?? 0
	const relief = effective.firstLayerReliefMm ?? 0
	const band = effective.firstLayerHeightMm ?? 0.2
	for (const [name, v] of [
		['xyShrinkage', xy],
		['zShrinkage', z],
		['holeCorrectionPerSideMm', hole],
		['firstLayerReliefMm', relief],
		['firstLayerHeightMm', band],
	] as const)
		assertFinite(name, v)
	if (xy <= -1 || xy >= 1) throw new Error('xyShrinkage must be a fraction in (-1, 1)')
	if (z <= -1 || z >= 1) throw new Error('zShrinkage must be a fraction in (-1, 1)')
	if (band < 0) throw new Error('firstLayerHeightMm must not be negative')

	const signature = compensationSignature(xy, z, hole, relief, band, effective.slicerDeclared)
	const hasCorrection = xy !== 0 || z !== 0 || hole !== 0 || relief !== 0

	// Reused compensated output (preview -> export): the same profile is a
	// no-op returning the originating report; a different profile replaces
	// the earlier compensation, re-derived from the nominal source mesh.
	let source: AMesh = mesh
	const outputMeta = compensatedOutputMeta.get(mesh)
	if (outputMeta) {
		if (outputMeta.signature === signature) {
			const report = cloneReport(outputMeta.report, true)
			reportCompensationWarnings(report, diagnosticsMode)
			return { mesh: mesh as Mesh, report }
		}
		source = outputMeta.input
	}

	let bySignature = compensatedByInput.get(source)
	const cached = bySignature?.get(signature)
	if (cached) {
		reportCompensationWarnings(cached.report, diagnosticsMode)
		return cached
	}

	const nominal = { sizeMm: sizeMmOf(source) }

	const warnings: CompensationWarning[] = []
	const slicer = effective.slicerDeclared
	if (slicer?.xyCompensationMm) {
		if (xy !== 0)
			warnings.push({
				code: 'duplicate-slicer-compensation',
				message: `XY compensation declared twice: slicer xyCompensationMm=${slicer.xyCompensationMm}mm and xyShrinkage=${xy}; remove one to avoid double correction`,
			})
	}
	if (slicer?.zCompensationMm) {
		if (z !== 0)
			warnings.push({
				code: 'duplicate-slicer-compensation',
				message: `Z compensation declared twice: slicer zCompensationMm=${slicer.zCompensationMm}mm and zShrinkage=${z}; remove one to avoid double correction`,
			})
	}
	if (slicer?.holeCorrectionPerSideMm) {
		if (hole !== 0)
			warnings.push({
				code: 'duplicate-slicer-compensation',
				message: `hole correction declared twice: slicer holeCorrectionPerSideMm=${slicer.holeCorrectionPerSideMm}mm and holeCorrectionPerSideMm=${hole}; remove one to avoid double correction`,
			})
	}

	const bbox = source.bbox()
	const cx = (bbox.min[0]! + bbox.max[0]!) / 2
	const cy = (bbox.min[1]! + bbox.max[1]!) / 2
	const minZ = bbox.min[2]!
	const fx = 1 / (1 - xy)
	const fz = 1 / (1 - z)
	const vectors = source.vectors.map((v) => {
		let x = cx + (v[0]! - cx) * fx
		let y = cy + (v[1]! - cy) * fx
		const zz = minZ + (v[2]! - minZ) * fz
		if (relief !== 0 && zz < minZ + band) {
			const dx = cx - x
			const dy = cy - y
			const dist = Math.hypot(dx, dy)
			if (dist > 0) {
				const step = Math.min(Math.abs(relief), dist) * Math.sign(relief)
				x += (dx / dist) * step
				y += (dy / dist) * step
			}
		}
		return v3(x, y, zz)
	})
	const out = Mesh.preservingTopology(source.faces, vectors)
	const report: CompensationReport = {
		applied: hasCorrection,
		alreadyApplied: false,
		nominal,
		compensated: { sizeMm: sizeMmOf(out) },
		corrections: {
			xyShrinkage: xy,
			zShrinkage: z,
			holeCorrectionPerSideMm: hole,
			firstLayerReliefMm: relief,
		},
		warnings,
	}
	const result = { mesh: out, report }
	if (!bySignature) {
		bySignature = new Map()
		compensatedByInput.set(source, bySignature)
	}
	bySignature.set(signature, result)
	// Only a profile that actually corrected something marks its output as
	// compensated; a no-op output stays a valid nominal input for a later,
	// real profile.
	if (hasCorrection) compensatedOutputMeta.set(out, { signature, input: source, report })
	reportCompensationWarnings(report, diagnosticsMode)
	return result
}

/**
 * Computed-mesh form of `applyManufacturingCompensation` for sculpt files:
 * accepts a computed (or concrete) mesh and returns the compensated
 * computed mesh. The concrete report is available from
 * `applyManufacturingCompensation` on the resolved mesh.
 */
export function compensateMesh(
	mesh: Computable<AMesh>,
	compensation?: ManufacturingCompensation,
	options: CompensationOptions = {}
): Computed<AMesh> {
	// A constant export can outlive its printing evaluation. Make the effective
	// profile a lazy, fingerprinted input so even cached parents notice changes
	// when generation globals and the source mesh are unchanged.
	const profile = () => compensation ?? effectivePrintingSelection()?.compensation ?? {}
	const effective = createComputation(profile, [], {
		previewEligible: true,
		previewInputKey: () => JSON.stringify(profile()),
	})
	return computedRegistry.wrap(
		createDerivedComputation(
			[mesh, effective, options],
			([resolved, selected]) =>
				applyManufacturingCompensation(
					resolved as AMesh,
					selected as ManufacturingCompensation,
					options
				).mesh,
			{ previewEligible: true }
		)
	) as Computed<AMesh>
}

/** Human-readable compensation summary (nominal vs compensated, warnings). */
export function manufacturingReportText(report: CompensationReport): string {
	const fmt = (s: readonly number[]) => s.map((v) => v.toFixed(3)).join(' x ')
	const c = report.corrections
	const geometryApplied = c.xyShrinkage !== 0 || c.zShrinkage !== 0 || c.firstLayerReliefMm !== 0
	const lines = [
		report.alreadyApplied
			? 'manufacturing compensation: already applied (not re-applied)'
			: report.applied
				? geometryApplied
					? 'manufacturing compensation: applied once in build coordinates'
					: 'manufacturing compensation: hole correction recorded for feature construction'
				: 'manufacturing compensation: none requested',
		`nominal size (mm): ${fmt(report.nominal.sizeMm)}`,
		`compensated size (mm): ${fmt(report.compensated.sizeMm)}`,
		`corrections: xyShrinkage=${c.xyShrinkage}, zShrinkage=${c.zShrinkage}, holeCorrectionPerSideMm=${c.holeCorrectionPerSideMm}, firstLayerReliefMm=${c.firstLayerReliefMm}`,
		...(c.holeCorrectionPerSideMm !== 0
			? [
					`hole correction: ${c.holeCorrectionPerSideMm}mm per side applied at feature construction via correctedHoleSizeMm/boreFrameMesh (recorded here; bare-mesh solid regions are not resized)`,
				]
			: []),
		...report.warnings.map((w) => `warning [${w.code}]: ${w.message}`),
	]
	return lines.join('\n')
}

// ---------------------------------------------------------------------------
// Registered manufacturing globals: printer/material/fit/compensation/validation
// ---------------------------------------------------------------------------

const dec = (
	value: Partial<ParametersConfig[string]> & { default: number }
): ParametersConfig[string] =>
	({ type: 'Decimal', args: [0, 1000], ...value }) as ParametersConfig[string]

export type InputAllowanceMode = 'automatic' | 'explicit'

/**
 * Typed manufacturing defaults, registered at module load under the stable
 * `tsculpt/manufacturing` identity. Field identifiers are the managed schema;
 * JSDoc captions are presentation only.
 */
export const defaultGlobals = {
	/** Printer */
	printer: getPrinter('generic-fdm-220').id,
	/** Printer model */
	printerModel: getPrinter('generic-fdm-220').model,
	/** Nozzle diameter */
	nozzleDiameter: 0.4 as Decimal<0.1, 2>,
	/** Layer height */
	layerHeight: 0.2 as Decimal<0.05, 1>,
	/** Build volume X */
	buildVolumeX: 220 as Decimal<10, 2000>,
	/** Build volume Y */
	buildVolumeY: 220 as Decimal<10, 2000>,
	/** Build volume Z */
	buildVolumeZ: 250 as Decimal<10, 2000>,
	/** Material */
	material: 'pla',
	/** Material density */
	materialDensity: getMaterial('pla').densityGPerCm3 as Decimal<0.1, 20>,
	/** Material shrinkage XY */
	materialShrinkageXy: getMaterial('pla').shrinkage.xy as Decimal<0, 0.1>,
	/** Material shrinkage Z */
	materialShrinkageZ: getMaterial('pla').shrinkage.z as Decimal<0, 0.1>,
	/** Minimum wall guidance */
	minimumWallGuidance: getMaterial('pla').minWallMm as Decimal<0.1, 20>,
	/** Fit */
	fit: 'sliding',
	/** Input allowance mode */
	inputAllowanceMode: 'automatic' as InputAllowanceMode,
	/** Input allowance per side */
	inputAllowancePerSide: 0 as Decimal<-2, 2>,
	/** Orientation */
	orientation: 'vertical',
	/** Feature class */
	featureClass: 'bore',
	/** Compensation enabled */
	compensationEnabled: false,
	/** XY shrinkage */
	xyShrinkage: getMaterial('pla').shrinkage.xy as Decimal<0, 0.1>,
	/** Z shrinkage */
	zShrinkage: getMaterial('pla').shrinkage.z as Decimal<0, 0.1>,
	/** Hole correction per side */
	holeCorrectionPerSide: 0 as Decimal<-2, 2>,
	/** First-layer relief */
	firstLayerRelief: 0 as Decimal<0, 2>,
	/** Effective XY shrinkage */
	effectiveXyShrinkage: 0 as Decimal<0, 0.1>,
	/** Effective Z shrinkage */
	effectiveZShrinkage: 0 as Decimal<0, 0.1>,
	/** Minimum wall */
	minimumWall: getMaterial('pla').minWallMm as Decimal<0, 50>,
	/** Minimum feature size */
	minimumFeatureSize: 0.4 as Decimal<0, 50>,
	/** Overhang threshold */
	overhangThreshold: 45 as Decimal<0, 90>,
}

export type ManufacturingGlobals = typeof defaultGlobals

export const manufacturingGlobalsConfig: ParametersConfig = {
	printer: {
		default: defaultGlobals.printer,
		type: 'Union',
		args: Object.keys(PRINTER_CATALOG),
		group: 'Printer',
		caption: 'Printer',
	},
	printerModel: {
		default: defaultGlobals.printerModel,
		type: 'Union',
		args: Object.values(PRINTER_CATALOG).map((p) => p.model),
		group: 'Printer',
		caption: 'Printer model',
	},
	nozzleDiameter: dec({
		default: defaultGlobals.nozzleDiameter,
		args: [0.1, 2],
		unit: 'mm',
		group: 'Printer',
		caption: 'Nozzle diameter',
	}),
	layerHeight: dec({
		default: defaultGlobals.layerHeight,
		args: [0.05, 1],
		unit: 'mm',
		group: 'Printer',
		caption: 'Layer height',
	}),
	buildVolumeX: dec({
		default: defaultGlobals.buildVolumeX,
		args: [10, 2000],
		unit: 'mm',
		group: 'Printer',
		caption: 'Build volume X',
	}),
	buildVolumeY: dec({
		default: defaultGlobals.buildVolumeY,
		args: [10, 2000],
		unit: 'mm',
		group: 'Printer',
		caption: 'Build volume Y',
	}),
	buildVolumeZ: dec({
		default: defaultGlobals.buildVolumeZ,
		args: [10, 2000],
		unit: 'mm',
		group: 'Printer',
		caption: 'Build volume Z',
	}),
	material: {
		default: defaultGlobals.material,
		type: 'Union',
		args: Object.keys(MATERIAL_CATALOG),
		group: 'Material',
		unit: 'catalog id',
		caption: 'Material',
	},
	materialDensity: dec({
		default: defaultGlobals.materialDensity,
		args: [0.1, 20],
		unit: 'g/cm3',
		group: 'Material',
		caption: 'Material density',
	}),
	materialShrinkageXy: dec({
		default: defaultGlobals.materialShrinkageXy,
		args: [0, 0.1],
		group: 'Material',
		caption: 'Material shrinkage XY',
	}),
	materialShrinkageZ: dec({
		default: defaultGlobals.materialShrinkageZ,
		args: [0, 0.1],
		group: 'Material',
		caption: 'Material shrinkage Z',
	}),
	minimumWallGuidance: dec({
		default: defaultGlobals.minimumWallGuidance,
		args: [0.1, 20],
		unit: 'mm',
		group: 'Material',
		caption: 'Minimum wall guidance',
	}),
	fit: {
		default: defaultGlobals.fit,
		type: 'Union',
		args: [...FIT_KINDS],
		group: 'Fit',
		caption: 'Fit',
	},
	inputAllowanceMode: {
		default: defaultGlobals.inputAllowanceMode,
		type: 'Union',
		args: ['automatic', 'explicit'],
		group: 'Fit',
		caption: 'Input allowance mode',
	},
	inputAllowancePerSide: dec({
		default: defaultGlobals.inputAllowancePerSide,
		args: [-2, 2],
		unit: 'mm',
		group: 'Fit',
		caption: 'Input allowance per side',
		visibleWhen: { label: 'inputAllowanceMode', equals: 'explicit' },
	}),
	orientation: {
		default: defaultGlobals.orientation,
		type: 'Union',
		args: [...ORIENTATIONS],
		group: 'Fit',
		caption: 'Orientation',
	},
	featureClass: {
		default: defaultGlobals.featureClass,
		type: 'Union',
		args: [...FEATURE_CLASSES],
		group: 'Fit',
		caption: 'Feature class',
	},
	compensationEnabled: {
		default: defaultGlobals.compensationEnabled,
		type: 'boolean',
		args: [],
		group: 'Compensation',
		caption: 'Compensation enabled',
	},
	xyShrinkage: dec({
		default: defaultGlobals.xyShrinkage,
		args: [0, 0.1],
		group: 'Compensation',
		caption: 'XY shrinkage',
	}),
	zShrinkage: dec({
		default: defaultGlobals.zShrinkage,
		args: [0, 0.1],
		group: 'Compensation',
		caption: 'Z shrinkage',
	}),
	holeCorrectionPerSide: dec({
		default: defaultGlobals.holeCorrectionPerSide,
		args: [-2, 2],
		unit: 'mm',
		group: 'Compensation',
		caption: 'Hole correction per side',
		visibleWhen: 'compensationEnabled',
	}),
	firstLayerRelief: dec({
		default: defaultGlobals.firstLayerRelief,
		args: [0, 2],
		unit: 'mm',
		group: 'Compensation',
		caption: 'First-layer relief',
		visibleWhen: 'compensationEnabled',
	}),
	effectiveXyShrinkage: dec({
		default: defaultGlobals.effectiveXyShrinkage,
		args: [0, 0.1],
		group: 'Compensation',
		caption: 'Effective XY shrinkage',
		readOnly: true,
		derived: {
			expression: 'compensationEnabled * xyShrinkage',
			dependsOn: ['compensationEnabled', 'xyShrinkage'],
		},
	}),
	effectiveZShrinkage: dec({
		default: defaultGlobals.effectiveZShrinkage,
		args: [0, 0.1],
		group: 'Compensation',
		caption: 'Effective Z shrinkage',
		readOnly: true,
		derived: {
			expression: 'compensationEnabled * zShrinkage',
			dependsOn: ['compensationEnabled', 'zShrinkage'],
		},
	}),
	minimumWall: dec({
		default: defaultGlobals.minimumWall,
		args: [0, 50],
		unit: 'mm',
		group: 'Validation',
		caption: 'Minimum wall',
	}),
	minimumFeatureSize: dec({
		default: defaultGlobals.minimumFeatureSize,
		args: [0, 50],
		unit: 'mm',
		group: 'Validation',
		caption: 'Minimum feature size',
	}),
	overhangThreshold: dec({
		default: defaultGlobals.overhangThreshold,
		args: [0, 90],
		unit: 'deg',
		group: 'Validation',
		caption: 'Overhang threshold',
	}),
}

/** Typed readonly manufacturing globals reader (evaluation-scoped). */
export const manufacturing = registerGlobalParameters<ManufacturingGlobals>(
	MANUFACTURING_PACKAGE,
	defaultGlobals,
	{ fields: manufacturingGlobalsConfig }
)

export const defaultManufacturingGlobals = defaultGlobals

export interface ManufacturingSelection {
	/** Automatic resolution or an explicit per-side value (including zero). */
	inputAllowanceMode?: InputAllowanceMode
	printer: PrinterProfile
	material: MaterialProfile
	fit: FitKind
	orientation: ManufacturingOrientation
	featureClass: ManufacturingFeatureClass
	compensation: ManufacturingCompensation
	inputAllowancePerSideMm: number
	validation: { minWallMm: number; minFeatureSizeMm: number; overhangThresholdDeg: number }
}

/**
 * Resolve a manufacturing identifier-field snapshot against the catalogs.
 * Catalog fields present in the snapshot override the catalog copy; unknown
 * ids and unknown fits throw.
 */
export function manufacturingSelectionFromValues(
	values: Record<string, unknown>
): ManufacturingSelection {
	const read = (label: string): unknown => values[label]
	const num = (label: string): number | undefined => {
		const v = read(label)
		return typeof v === 'number' ? v : undefined
	}
	const defaultPrinterId = 'generic-fdm-220'
	const printerRaw = typeof read('printer') === 'string' ? (read('printer') as string) : ''
	const selectedPrinter = printerRaw ? getPrinter(printerRaw) : getPrinter(defaultPrinterId)
	let printerId = selectedPrinter.id
	const modelRaw = typeof read('printerModel') === 'string' ? (read('printerModel') as string) : ''
	const modelPrinter = modelRaw
		? Object.values(PRINTER_CATALOG).find((p) => p.model === modelRaw)
		: undefined
	if (modelPrinter && modelPrinter.id !== printerId && printerId === defaultPrinterId)
		printerId = modelPrinter.id
	const materialId = typeof read('material') === 'string' ? (read('material') as string) : 'pla'
	const printer = editablePrinterCopy(getPrinter(printerId), {
		...(num('nozzleDiameter') !== undefined ? { nozzleDiameterMm: num('nozzleDiameter')! } : {}),
		...(num('layerHeight') !== undefined ? { layerHeightMm: num('layerHeight')! } : {}),
		...(num('buildVolumeX') !== undefined ||
		num('buildVolumeY') !== undefined ||
		num('buildVolumeZ') !== undefined
			? {
					buildVolumeMm: [
						num('buildVolumeX') ?? getPrinter(printerId).buildVolumeMm[0],
						num('buildVolumeY') ?? getPrinter(printerId).buildVolumeMm[1],
						num('buildVolumeZ') ?? getPrinter(printerId).buildVolumeMm[2],
					] as [number, number, number],
				}
			: {}),
	})
	const material = editableMaterialCopy(getMaterial(materialId), {
		...(num('materialDensity') !== undefined ? { densityGPerCm3: num('materialDensity')! } : {}),
		...(num('minimumWallGuidance') !== undefined ? { minWallMm: num('minimumWallGuidance')! } : {}),
		...(num('materialShrinkageXy') !== undefined || num('materialShrinkageZ') !== undefined
			? {
					shrinkage: {
						xy: num('materialShrinkageXy') ?? getMaterial(materialId).shrinkage.xy,
						z: num('materialShrinkageZ') ?? getMaterial(materialId).shrinkage.z,
					},
				}
			: {}),
	})
	const fitRaw = typeof read('fit') === 'string' ? (read('fit') as string) : 'sliding'
	const modeRaw = read('inputAllowanceMode')
	if (modeRaw !== undefined && modeRaw !== 'automatic' && modeRaw !== 'explicit')
		throw new Error(
			`unknown input allowance mode ${JSON.stringify(modeRaw)} (expected "automatic" or "explicit")`
		)
	const inputAllowancePerSideMm = num('inputAllowancePerSide') ?? 0
	const inputAllowanceMode: InputAllowanceMode =
		modeRaw === 'automatic' || modeRaw === 'explicit'
			? modeRaw
			: inputAllowancePerSideMm !== 0
				? 'explicit'
				: 'automatic'
	const enabled = read('compensationEnabled') === true
	const compensation: ManufacturingCompensation = enabled
		? {
				xyShrinkage: num('xyShrinkage') ?? material.shrinkage.xy,
				zShrinkage: num('zShrinkage') ?? material.shrinkage.z,
				holeCorrectionPerSideMm: num('holeCorrectionPerSide') ?? 0,
				firstLayerReliefMm: num('firstLayerRelief') ?? 0,
			}
		: {}
	return {
		printer,
		material,
		fit: assertFitKind(fitRaw),
		orientation: assertOrientation(
			typeof read('orientation') === 'string' ? (read('orientation') as string) : 'vertical'
		),
		featureClass: (typeof read('featureClass') === 'string'
			? (read('featureClass') as string)
			: 'bore') as ManufacturingFeatureClass,
		compensation,
		inputAllowancePerSideMm,
		inputAllowanceMode,
		validation: {
			minWallMm: num('minimumWall') ?? material.minWallMm,
			minFeatureSizeMm: num('minimumFeatureSize') ?? 0.4,
			overhangThresholdDeg: num('overhangThreshold') ?? 45,
		},
	}
}

/**
 * Turn a resolved manufacturing selection into mating-pair options with the
 * public allowance precedence (explicit non-zero input, then calibrated fit,
 * then default). Printer/material/process/orientation/feature-class drive the
 * calibration context so descriptor edits reach every mating operation.
 * Process compensation (including hole correction) plays no part in input
 * allowance resolution.
 */
export function matingOptionsFromSelection(
	selection: ManufacturingSelection,
	calibrationRecords: readonly CalibrationRecord[] = []
): MatingPairOptions {
	const explicitAllowance = explicitAllowanceFromSelection(selection)
	return {
		...(explicitAllowance !== undefined ? { clearance: explicitAllowance } : {}),
		fit: selection.fit,
		calibrationRecords,
		printerId: selection.printer.id,
		materialId: selection.material.id,
		process: selection.printer.process,
		orientation: selection.orientation,
		featureClass: selection.featureClass,
	}
}

// ---------------------------------------------------------------------------
// Mating fits: matched interfaces and signed clearance
// ---------------------------------------------------------------------------

/** Feature footprint payload without identity, used by keyed feature records. */
export interface MatingFeaturePayload {
	/** Feature footprint in the same 2D coordinates as the profile ring. */
	points: readonly (readonly [number, number] | Vector2 | { x: number; y: number })[]
}

/** A named feature of the nominal profile (e.g. a key) that must survive offsetting. */
export interface MatingFeature extends MatingFeaturePayload {
	id: string
}

/** Explicit features: identified array or record keyed by feature id. */
export type MatingFeaturesInput = readonly MatingFeature[] | NamedCollection<MatingFeaturePayload>

export interface MatingPairOptions {
	/** Explicit signed per-side allowance (mm). Wins over fit/default. Negative = interference. */
	clearance?: number
	/** Calibrated fit name (`press`/`snug`/`sliding`/`loose`). Unknown names throw. */
	fit?: FitKind
	calibrationRecords?: readonly CalibrationRecord[]
	printerId?: string
	materialId?: string
	process?: string
	orientation?: ManufacturingOrientation
	featureClass?: ManufacturingFeatureClass
	/** Bucket default per-side allowance (mm), used when no explicit/calibrated fit applies. */
	defaultClearance?: number
	/**
	 * Share of a positive total gap assigned to the female (socket) side, in
	 * `[0, 1]`. Default `1` (male fixed). The socket expands by
	 * `femaleShare * gap`, the male contracts by `(1 - femaleShare) * gap`.
	 * For a negative (interference) allowance the same split is applied with
	 * sign: the socket contracts and the male expands symmetrically.
	 */
	femaleShare?: number
	/** Independent axial end play (mm) at the seated stop. Default 0. */
	axialClearance?: number
	/** Seating depth (mm along the axis, from the socket face). Default: full length. */
	seatingDepth?: number
	/** Mating (pin) length along Z (mm). Default 10. */
	length?: number
	/** Socket wall thickness around the built bore extent (and nominal profile). Default 4. */
	wall?: number
	/**
	 * Optional second section of a tapered profile (same vertex count and
	 * winding as `profile`). The member is lofted base→top; the fit is
	 * measured at `seatingPlane`.
	 */
	profileTop?: AContour
	/** Which section defines the measured gap for tapered profiles. Default `base`. */
	seatingPlane?: 'base' | 'top'
	/** Named features that must survive; a collapsed feature throws naming it. */
	features?: MatingFeaturesInput
}

export interface MatingReport {
	/** Requested signed per-side allowance (mm), before any sampling. */
	requestedClearancePerSideMm: number
	/** Source of the requested allowance. */
	allowanceSource: InputAllowance['source']
	/** Diagnostic from a missed calibration, when any. */
	allowanceDiagnostic?: string
	/** Female offset applied (mm, + expands the socket). */
	femaleOffsetMm: number
	/** Male offset applied (mm, + expands the male). */
	maleOffsetMm: number
	/** Nominal bore diameter across the seating ring (max extent). */
	nominalBoreDiameterMm: number
	/** Sampled bore diameter across the seating ring (max extent of built ring). */
	sampledBoreDiameterMm: number
	/** Nominal pin diameter across the seating ring (max extent). */
	nominalPinDiameterMm: number
	/** Sampled pin diameter across the seating ring. */
	sampledPinDiameterMm: number
	/** Measured per-side gap of the built rings: `(sampledBore - sampledPin) / 2`. */
	measuredClearancePerSideMm: number
	/** `|measured - requested|` — tessellation/sampling deviation, reported separately from fit. */
	deviationFromRequestedMm: number
	/** Axial end play at the seated stop (mm). */
	axialPlayMm: number
	/** Seating (pin insertion) depth (mm from the socket face). */
	seatingDepthMm: number
	/** Socket depth (mm): seating depth plus axial play. */
	socketDepthMm: number
	/** Built male (pin) ring at the seating plane. */
	pinRing: readonly { x: number; y: number }[]
	/** Built female (bore) ring at the seating plane. */
	boreRing: readonly { x: number; y: number }[]
	/** Bore ring at the socket top plane for tapered profiles, when any (the offset section evaluated at `socketDepth`; equals the top section when `socketDepth === length`). */
	boreTopRing?: readonly { x: number; y: number }[]
	/** Top-section pin ring for tapered profiles, when any. */
	pinTopRing?: readonly { x: number; y: number }[]
}

/** Axis extents of a resolved mating profile ring, in mm. */
export interface MatingProfileDimensions {
	/** Resolved X extent of the built profile. */
	xExtentMm: number
	/** Resolved Y extent of the built profile. */
	yExtentMm: number
	/** Largest axis extent (the diameter for a circular profile). */
	diameterMm: number
}

/** Shared resolved profile dimensions for operations sizing features from a mating result. */
export interface MatingDimensions {
	male: MatingProfileDimensions
	female: MatingProfileDimensions
}

export interface MatingPairResult {
	/** Male (pin) solid, Z from 0 to `length`. */
	male: Mesh
	/** Female (socket block with the bore cut), Z from 0 to `socketDepth`. */
	female: Mesh
	/** Alias of `female`. */
	socket: Mesh
	/** Nominal male profile ring (offset by the male share). */
	maleProfile: Contour
	/** Nominal female profile ring (the bore, offset by the female share). */
	femaleProfile: Contour
	/** The single cutter profile — identical ring to `femaleProfile`. */
	cutterProfile: Contour
	/** Resolved male and female profile extents for downstream feature sizing. */
	dimensions: MatingDimensions
	/** Seating measurement and offsets. */
	report: MatingReport
}

export interface MatingProfilesResult {
	/** Nominal male profile ring (offset by the male share). */
	maleProfile: Contour
	/** Nominal female profile ring (the bore, offset by the female share). */
	femaleProfile: Contour
	/** The single cutter profile — identical ring to `femaleProfile`. */
	cutterProfile: Contour
	/** Resolved male and female profile extents for downstream feature sizing. */
	dimensions: MatingDimensions
	/** Seating measurement and offsets. */
	report: MatingReport
}

export interface MatingSocketCutterResult {
	/** Offset bore ring. */
	profile: Contour
	/** Prism cutter solid for the bore (subtract from a block to socket). */
	mesh: Mesh
	/** Ring diameter (max extent) of the cutter profile. */
	diameterMm: number
	computed?: undefined
}

/** Resolve the per-side allowance for a mating operation (explicit > fit > default > 0). */
export function resolveMatingAllowance(
	options: Pick<
		MatingPairOptions,
		| 'clearance'
		| 'fit'
		| 'calibrationRecords'
		| 'printerId'
		| 'materialId'
		| 'process'
		| 'orientation'
		| 'featureClass'
		| 'defaultClearance'
	>
): InputAllowance {
	if (options.fit !== undefined) assertFitKind(options.fit)
	return resolveInputAllowance({
		explicitPerSideMm: options.clearance,
		fit: options.fit,
		calibrationRecords: options.calibrationRecords,
		printerId: options.printerId,
		materialId: options.materialId,
		process: options.process,
		orientation: options.orientation,
		featureClass: options.featureClass,
		defaultPerSideMm: options.defaultClearance,
	})
}

type Pt = { x: number; y: number }

function ringOfSingleContour(contour: AContour, label: string): Pt[] {
	if (!contour || typeof contour !== 'object' || typeof contour.length !== 'number')
		throw new Error(`${label}: mating profile must be a Contour`)
	if (contour.length !== 1)
		throw new Error(
			`${label}: a mating interface is a single ring (got ${contour.length} shapes); supply one profile contour`
		)
	const shape = contour[0]!
	if (!shape?.polygon)
		throw new Error(`${label}: a mating interface is a single ring with a polygon`)
	if (shape.holes && shape.holes.length > 0)
		throw new Error(
			`${label}: a mating interface is a single ring without holes (got ${shape.holes.length} hole${shape.holes.length === 1 ? '' : 's'}); holes in a mating profile would be lost, supply the outer ring only`
		)
	const ring = [...shape.polygon.array].map((p) => ({ x: p.x, y: p.y }))
	if (ring.length < 3)
		throw new Error(`${label}: mating profile needs at least 3 vertices (got ${ring.length})`)
	for (const p of ring) {
		if (!Number.isFinite(p.x) || !Number.isFinite(p.y))
			throw new Error(`${label}: mating profile vertices must be finite`)
	}
	return ring
}

function ringExtent(ring: readonly Pt[]): number {
	const xs = ring.map((p) => p.x)
	const ys = ring.map((p) => p.y)
	return Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys))
}

function ringDimensions(ring: readonly Pt[]): MatingProfileDimensions {
	const xs = ring.map((p) => p.x)
	const ys = ring.map((p) => p.y)
	const xExtentMm = Math.max(...xs) - Math.min(...xs)
	const yExtentMm = Math.max(...ys) - Math.min(...ys)
	return { xExtentMm, yExtentMm, diameterMm: Math.max(xExtentMm, yExtentMm) }
}

function matingDimensions(maleRing: readonly Pt[], femaleRing: readonly Pt[]): MatingDimensions {
	return {
		male: ringDimensions(maleRing),
		female: ringDimensions(femaleRing),
	}
}

function ringCentroid(ring: readonly Pt[]): Pt {
	let x = 0
	let y = 0
	for (const p of ring) {
		x += p.x
		y += p.y
	}
	return { x: x / ring.length, y: y / ring.length }
}

function signedArea(ring: readonly Pt[]): number {
	let twice = 0
	for (let i = 0; i < ring.length; i++) {
		const a = ring[i]!
		const b = ring[(i + 1) % ring.length]!
		twice += a.x * b.y - b.x * a.y
	}
	return twice / 2
}

/** Copy of `ring` in counter-clockwise winding (reversed when CW). */
function toCCW(ring: readonly Pt[]): Pt[] {
	const copy = ring.map((p) => ({ x: p.x, y: p.y }))
	return signedArea(copy) < 0 ? copy.reverse() : copy
}

function windingSign(ring: readonly Pt[]): number {
	return Math.sign(signedArea(ring))
}

function distPointToSegment(p: Pt, a: Pt, b: Pt): number {
	const dx = b.x - a.x
	const dy = b.y - a.y
	const lenSq = dx * dx + dy * dy
	if (lenSq === 0) return Math.hypot(p.x - a.x, p.y - a.y)
	const t = Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq))
	return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
}

function distPointToRing(p: Pt, ring: readonly Pt[]): number {
	let best = Number.POSITIVE_INFINITY
	for (let i = 0; i < ring.length; i++) {
		best = Math.min(best, distPointToSegment(p, ring[i]!, ring[(i + 1) % ring.length]!))
	}
	return best
}

/**
 * Feature footprint normalized once, up front (in resolveMatingOptions):
 * finite points, duplicate/closing vertices removed, and degenerate
 * footprints (fewer than 3 distinct points, zero area, collinear)
 * rejected naming the feature. Ordered simple footprints keep their
 * order; an unordered point set (whose supplied order self-intersects)
 * is recovered as its convex hull, so survival is judged on the
 * footprint itself rather than on the supplied order.
 */
interface NormalizedMatingFeature {
	id: string
	ring: Pt[]
}

function isSimpleFeatureRing(ring: readonly Pt[]): boolean {
	if (ring.length < 3 || !(Math.abs(signedArea(ring)) > 1e-12)) return false
	for (let i = 0; i < ring.length; i++) {
		const a = ring[i]!
		const b = ring[(i + 1) % ring.length]!
		if (!(Math.hypot(b.x - a.x, b.y - a.y) > 1e-12)) return false
	}
	for (let i = 0; i < ring.length; i++) {
		for (let j = i + 1; j < ring.length; j++) {
			if (j === i + 1 || (i === 0 && j === ring.length - 1)) continue
			if (
				segmentsProperlyCross(
					ring[i]!,
					ring[(i + 1) % ring.length]!,
					ring[j]!,
					ring[(j + 1) % ring.length]!
				)
			)
				return false
		}
	}
	return true
}

function convexHullRing(points: readonly Pt[]): Pt[] {
	const pts = [...points].sort((a, b) => a.x - b.x || a.y - b.y)
	if (pts.length <= 1) return pts.map((p) => ({ x: p.x, y: p.y }))
	const cross = (o: Pt, a: Pt, b: Pt) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
	const lower: Pt[] = []
	const upper: Pt[] = []
	for (const p of pts) {
		while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0)
			lower.pop()
		lower.push({ x: p.x, y: p.y })
	}
	for (let i = pts.length - 1; i >= 0; i--) {
		const p = pts[i]!
		while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0)
			upper.pop()
		upper.push({ x: p.x, y: p.y })
	}
	return [...lower.slice(0, -1), ...upper.slice(0, -1)]
}

function normalizeMatingFeature(
	feature: MatingFeature,
	allowanceMm: number
): NormalizedMatingFeature {
	const id = feature.id
	const raw = (feature.points ?? []).map((p) =>
		Array.isArray(p) ? { x: p[0]!, y: p[1]! } : { x: (p as Pt).x, y: (p as Pt).y }
	)
	for (const p of raw) {
		if (!Number.isFinite(p.x) || !Number.isFinite(p.y))
			throw new Error(`mating feature "${id}" points must be finite`)
	}
	const distinct: Pt[] = []
	for (const p of raw) {
		if (!distinct.some((q) => Math.hypot(q.x - p.x, q.y - p.y) <= 1e-12)) distinct.push(p)
	}
	if (distinct.length < 3)
		throw new Error(
			`mating feature "${id}" needs at least 3 distinct points to check survival (allowance ${allowanceMm}mm per side)`
		)
	if (isSimpleFeatureRing(distinct)) return { id, ring: distinct }
	const hull = convexHullRing(distinct)
	if (hull.length >= 3 && Math.abs(signedArea(hull)) > 1e-12) return { id, ring: hull }
	throw new Error(
		`mating feature "${id}" has zero area or is degenerate (collapsed/collinear footprint); cannot check feature survival (allowance ${allowanceMm}mm per side)`
	)
}

function assertFeaturesSurvive(
	outRing: readonly Pt[],
	delta: number,
	label: string,
	allowanceMm: number,
	features: readonly NormalizedMatingFeature[]
): void {
	for (const feature of features) {
		const eliminated = () =>
			new Error(
				`${label}: offset eliminates feature "${feature.id}" (allowance ${allowanceMm}mm per side, ${label} offset ${delta}mm); the key and the failed allowance are identified before either member is returned`
			)
		let offsetPts: Pt[]
		try {
			offsetPts = offsetRing(feature.ring, delta, label, allowanceMm, [])
		} catch {
			throw eliminated()
		}
		const nominalArea = signedArea(feature.ring)
		const offsetArea = signedArea(offsetPts)
		if (
			!Number.isFinite(offsetArea) ||
			Math.abs(offsetArea) <= 1e-12 ||
			Math.sign(offsetArea) !== Math.sign(nominalArea)
		)
			throw eliminated()
		const offsetCentroid = ringCentroid(offsetPts)
		if (!pointInRing(offsetCentroid, outRing) && distPointToRing(offsetCentroid, outRing) > 1e-6)
			throw eliminated()
	}
}

/**
 * Offset a closed ring along the miter normals of its adjacent edges
 * (the "adjacent edge normals" path of the design). Positive `delta`
 * expands outward, negative contracts inward — outward is determined by
 * the ring's own winding (interior on the left for CCW rings), never by
 * assuming a particular orientation. Vertex count and order are
 * preserved, so corresponding male/female rings stay index-aligned.
 *
 * Collapsed offsets (zero/reversed area, self-intersecting edges,
 * duplicate vertices) throw naming the member and the allowance.
 */
function offsetRing(
	ring: readonly Pt[],
	delta: number,
	label: string,
	allowanceMm: number,
	features: readonly NormalizedMatingFeature[]
): Pt[] {
	if (delta === 0) {
		const area = signedArea(ring)
		if (!(Math.abs(area) > 0) || !Number.isFinite(area))
			throw new Error(
				`${label}: mating profile has zero area; cannot build a ${label} for allowance ${allowanceMm}mm per side`
			)
		const out = ring.map((p) => ({ x: p.x, y: p.y }))
		assertFeaturesSurvive(out, 0, label, allowanceMm, features)
		return out
	}
	const n = ring.length
	const ccw = signedArea(ring) > 0
	// Outward normal of edge a->b: for a CCW ring the interior is left of
	// the edge direction, so outward is right: (dy, -dx)/len. For CW, flip.
	const edgeNormal = (a: Pt, b: Pt): Pt => {
		const dx = b.x - a.x
		const dy = b.y - a.y
		const len = Math.hypot(dx, dy)
		if (!(len > 0))
			throw new Error(
				`${label}: mating profile has a zero-length edge; cannot offset for allowance ${allowanceMm}mm per side`
			)
		const s = ccw ? 1 : -1
		return { x: (s * dy) / len, y: (-s * dx) / len }
	}
	// Miter direction at a vertex: normalized sum of adjacent edge normals,
	// scaled by 1/cos(halfTurn) so straight edges move exactly `delta`.
	const out: Pt[] = []
	for (let i = 0; i < n; i++) {
		const prev = ring[(i - 1 + n) % n]!
		const cur = ring[i]!
		const next = ring[(i + 1) % n]!
		const nPrev = edgeNormal(prev, cur)
		const nNext = edgeNormal(cur, next)
		let mx = nPrev.x + nNext.x
		let my = nPrev.y + nNext.y
		const mLen = Math.hypot(mx, my)
		if (!(mLen > 1e-12)) {
			// 180-degree spike: move along the outgoing normal.
			mx = nNext.x
			my = nNext.y
		} else {
			mx /= mLen
			my /= mLen
		}
		const cosHalf = Math.max(0.25, mx * nNext.x + my * nNext.y)
		const step = delta / cosHalf
		out.push({ x: cur.x + mx * step, y: cur.y + my * step })
	}
	// --- collapse / self-intersection checks ---
	// Named features first: a contraction that eats a key must name the key
	// and the failed allowance, even when it also folds an edge.
	//
	// Survival is judged on the (normalized) feature footprint after
	// applying the same offset, not on whether every un-offset nominal
	// point stays inside the contracted ring: a key contracting by 0.1mm
	// survives (tip and side walls move in) even though its nominal
	// corners now lie outside the smaller ring. The feature is eliminated
	// only when its offset footprint collapses/inverts (zero or reversed
	// area, or a folded offset) or when its offset centroid is no longer
	// represented inside the offset ring.
	assertFeaturesSurvive(out, delta, label, allowanceMm, features)
	const area = signedArea(out)
	if (!Number.isFinite(area) || Math.abs(area) <= 1e-12)
		throw new Error(
			`${label}: offset collapses the profile (allowance ${allowanceMm}mm per side, ${label} offset ${delta}mm); no valid ${label} ring remains`
		)
	if (ccw ? area < 0 : area > 0)
		throw new Error(
			`${label}: offset inverts the profile (allowance ${allowanceMm}mm per side, ${label} offset ${delta}mm); the boundary crossed itself`
		)
	for (let i = 0; i < n; i++) {
		const a = out[i]!
		const b = out[(i + 1) % n]!
		const na = ring[i]!
		const nb = ring[(i + 1) % n]!
		const ex = b.x - a.x
		const ey = b.y - a.y
		if (!(Math.hypot(ex, ey) > 1e-12))
			throw new Error(
				`${label}: offset collapses an edge at vertex ${i} (allowance ${allowanceMm}mm per side, ${label} offset ${delta}mm)`
			)
		// Each offset edge lies on the line parallel to its nominal edge; a
		// valid offset keeps the same direction. Reversal means the offset
		// folded past the feature (e.g. contraction beyond the inradius,
		// where the ring flips through its centre while keeping plausible
		// area and winding).
		const dotEdge = ex * (nb.x - na.x) + ey * (nb.y - na.y)
		if (!(dotEdge > 0))
			throw new Error(
				`${label}: offset collapses the profile at edge ${i} (allowance ${allowanceMm}mm per side, ${label} offset ${delta}mm); the boundary folded past itself`
			)
	}
	// Proper crossings between non-adjacent edges mean the offset looped.
	for (let i = 0; i < n; i++) {
		for (let j = i + 1; j < n; j++) {
			if (j === i + 1 || (i === 0 && j === n - 1)) continue
			const a0 = out[i]!
			const a1 = out[(i + 1) % n]!
			const b0 = out[j]!
			const b1 = out[(j + 1) % n]!
			if (segmentsProperlyCross(a0, a1, b0, b1))
				throw new Error(
					`${label}: offset self-intersects near vertices ${i} and ${j} (allowance ${allowanceMm}mm per side, ${label} offset ${delta}mm)`
				)
		}
	}
	return out
}

function segmentsProperlyCross(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
	const cross = (o: Pt, p: Pt, q: Pt) => (p.x - o.x) * (q.y - o.y) - (p.y - o.y) * (q.x - o.x)
	const d1 = cross(c, d, a)
	const d2 = cross(c, d, b)
	const d3 = cross(a, b, c)
	const d4 = cross(a, b, d)
	return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))
}

function pointInRing(p: Pt, ring: readonly Pt[]): boolean {
	let inside = false
	for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
		const a = ring[i]!
		const b = ring[j]!
		if (a.y > p.y !== b.y > p.y) {
			const x = ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x
			if (p.x < x) inside = !inside
		}
	}
	return inside
}

/**
 * Sample deviance of a built ring from its nominal offset: the largest
 * distance from a built vertex to the nominal ring boundary. Reported
 * separately from the fit so tessellation never masquerades as clearance.
 */
function ringDeviation(built: readonly Pt[], nominal: readonly Pt[]): number {
	let worst = 0
	for (const p of built) worst = Math.max(worst, distPointToRing(p, nominal))
	return worst
}

function ringAtFraction(base: readonly Pt[], top: readonly Pt[], t: number): Pt[] {
	return base.map((p, i) => ({
		x: p.x + (top[i]!.x - p.x) * t,
		y: p.y + (top[i]!.y - p.y) * t,
	}))
}

function ringHasProperCrossing(ring: readonly Pt[]): boolean {
	for (let i = 0; i < ring.length; i++) {
		for (let j = i + 1; j < ring.length; j++) {
			if (j === i + 1 || (i === 0 && j === ring.length - 1)) continue
			if (
				segmentsProperlyCross(
					ring[i]!,
					ring[(i + 1) % ring.length]!,
					ring[j]!,
					ring[(j + 1) % ring.length]!
				)
			)
				return true
		}
	}
	return false
}

interface SocketBoreTop {
	ring: Pt[]
	/** Intermediate section at the pin length when axial play continues the top section. */
	mid?: { z: number; ring: Pt[] }
}

/**
 * Bore ring at the socket top plane for a tapered profile. The socket is
 * `socketDepth` deep while the pin profile is defined base→top over
 * `length`; stretching base→top over `socketDepth` would collide with
 * the pin whenever `socketDepth !== length` (seating depth below the
 * length, or axial play beyond it). So the bore top is the offset of
 * the nominal section evaluated at the socket top plane
 * (`base→top` interpolated/extrapolated to `socketDepth / length`),
 * which keeps the bore wall parallel to the pin wall with the full
 * per-side gap at every overlapping z.
 *
 * When `socketDepth > length` the extrapolated taper can collapse (for
 * example a profile that narrows in one axis while widening in another,
 * so the narrowing axis crosses zero before the socket top). Stretching
 * base→top over the deeper socket would then pull the widening axis below
 * the pin at the pin tip, so the offset top section is continued straight
 * through the axial play instead, with an intermediate section at
 * `length` keeping the pin-tip clearance.
 */
function boreRingAtSocketTop(
	baseRing: readonly Pt[],
	topRing: readonly Pt[] | undefined,
	boreTop: readonly Pt[] | undefined,
	femaleOffset: number,
	allowanceMm: number,
	socketDepth: number,
	length: number
): SocketBoreTop | undefined {
	if (!topRing || !boreTop) return undefined
	const copy = (ring: readonly Pt[]): Pt[] => ring.map((p) => ({ x: p.x, y: p.y }))
	const continueTop = (): SocketBoreTop => ({
		ring: copy(boreTop),
		mid: { z: length, ring: copy(boreTop) },
	})
	const fraction = socketDepth / length
	if (fraction === 1) return { ring: copy(boreTop) }
	const nominal = ringAtFraction(baseRing, topRing, fraction)
	const nominalArea = signedArea(nominal)
	const collapsed =
		!Number.isFinite(nominalArea) ||
		Math.abs(nominalArea) <= 1e-12 ||
		Math.sign(nominalArea) !== Math.sign(signedArea(baseRing)) ||
		ringHasProperCrossing(nominal)
	if (collapsed) {
		if (fraction > 1) return continueTop()
		throw new Error(
			`female: offset section at the socket depth (${socketDepth}mm) collapses the profile (allowance ${allowanceMm}mm per side); the tapered socket bore cannot be evaluated at that plane`
		)
	}
	try {
		return { ring: offsetRing(nominal, femaleOffset, 'female', allowanceMm, []) }
	} catch (err) {
		if (fraction > 1) return continueTop()
		throw err
	}
}

function ringToContour(ring: readonly Pt[]): Contour {
	return Contour.from(new Polygon(...ring.map((p) => v2(p.x, p.y))))
}

interface PrismSection {
	z: number
	ring: readonly Pt[]
}

/**
 * Straight prism solid built from ordered axial sections (at least two),
 * directly from the sampled vertices (no Boolean needed). Used as two
 * sections for a straight/tapered member, or three when axial play
 * continues a collapsed taper's top section past the pin length.
 */
function prismMeshSections(sections: readonly PrismSection[], flip: boolean): Mesh {
	if (sections.length < 2) throw new Error('mating prism needs at least two sections')
	const base = sections[0]!.ring
	for (const section of sections) {
		if (section.ring.length !== base.length)
			throw new Error(
				`mating prism: section rings must have the same vertex count (${base.length}), got ${section.ring.length}`
			)
		// Mesh construction assumes CCW rings (walls/caps below). Normalize
		// each ring to CCW, preserving base↔top vertex pairing by reversing
		// every ring identically; opposite-winding rings are rejected rather
		// than silently mispaired.
		if (windingSign(base) !== 0 && windingSign(section.ring) !== windingSign(base))
			throw new Error('mating prism: top ring winding must match base ring winding')
	}
	const rings = sections.map((section) => toCCW(section.ring))
	const n = rings[0]!.length
	const vectors: Vector3[] = []
	for (let s = 0; s < sections.length; s++) {
		const z = sections[s]!.z
		for (const p of rings[s]!) vectors.push(v3(p.x, p.y, z))
	}
	const faces: [number, number, number][] = []
	const tri = (a: number, b: number, c: number) => {
		faces.push(flip ? [a, c, b] : [a, b, c])
	}
	// Walls between consecutive sections: quad (lo i, lo i+1, hi i+1, hi i).
	for (let s = 0; s + 1 < sections.length; s++) {
		const lo = s * n
		const hi = (s + 1) * n
		for (let i = 0; i < n; i++) {
			const j = (i + 1) % n
			tri(lo + i, lo + j, hi + i)
			tri(lo + j, hi + j, hi + i)
		}
	}
	// Caps: triangulate each end ring with earcut (handles concave/keyed rings).
	const cap = (ring: readonly Pt[], baseIdx: number, flipCap: boolean) => {
		const flat: number[] = []
		for (const p of ring) flat.push(p.x, p.y)
		let tris: number[] | undefined
		try {
			tris = earcut(flat)
		} catch {
			tris = undefined
		}
		if (!tris || tris.length < 3 || tris.length % 3 !== 0)
			throw new Error(`mating prism cap triangulation failed for a ${ring.length}-vertex ring`)
		for (let t = 0; t + 2 < tris.length; t += 3) {
			const a = baseIdx + tris[t]!
			const b = baseIdx + tris[t + 1]!
			const c = baseIdx + tris[t + 2]!
			if (a === b || b === c || a === c) continue
			if (flipCap) faces.push([a, c, b])
			else faces.push([a, b, c])
		}
	}
	// Bottom cap faces -Z, top cap faces +Z (rings are normalized to CCW
	// above, for which earcut returns CCW triangles). Flip the bottom cap.
	cap(rings[0]!, 0, true)
	const last = sections.length - 1
	cap(rings[last]!, last * n, false)
	const mesh = Mesh.preservingTopology(faces, vectors)
	const stats = analyzeGeometry(mesh, { diagnostics: 'silent' })
	if (
		!stats.isWatertight ||
		!stats.isManifold ||
		!stats.isConsistentOrientation ||
		!(stats.signedVolume > 0)
	)
		throw new Error(
			`mating prism failed validation (watertight=${stats.isWatertight}, manifold=${stats.isManifold}, consistentOrientation=${stats.isConsistentOrientation}, signedVolume=${stats.signedVolume}, volume=${stats.volume}, degenerateFaces=${stats.degenerateFaces}): ${stats.issues.join('; ') || stats.printability}`
		)
	return mesh
}

/** Straight prism solid between two rings (base at Z=0, top at Z=length). */
function prismMesh(
	base: readonly Pt[],
	top: readonly Pt[] | undefined,
	length: number,
	flip: boolean
): Mesh {
	return prismMeshSections(
		[
			{ z: 0, ring: base },
			{ z: length, ring: top ?? base },
		],
		flip
	)
}

/**
 * Socket solid: outer block minus the bore prism, built directly (outer
 * walls, inward bore walls, earcut annulus caps). No Boolean backend is
 * needed, so this works in the fast facade tier as well as production.
 * The bore may taper (different base/top rings).
 */
function socketMesh(
	blockMinX: number,
	blockMaxX: number,
	blockMinY: number,
	blockMaxY: number,
	depth: number,
	boreSections: readonly PrismSection[]
): Mesh {
	if (boreSections.length < 2) throw new Error('mating socket: bore needs at least two sections')
	const firstSection = boreSections[0]!
	const lastSection = boreSections[boreSections.length - 1]!
	if (firstSection.z !== 0 || lastSection.z !== depth)
		throw new Error(
			`mating socket: bore sections must span z 0..${depth} (got ${firstSection.z}..${lastSection.z})`
		)
	// Bore walls assuming CCW bore rings; normalize CW rings to CCW here
	// (every ring reversed identically to preserve vertex pairing) and
	// reject opposite-winding rings instead of building an inconsistent mesh.
	const baseSign = windingSign(firstSection.ring)
	for (const section of boreSections) {
		if (section.ring.length !== firstSection.ring.length)
			throw new Error(
				`mating socket: bore section rings must have the same vertex count (${firstSection.ring.length}), got ${section.ring.length}`
			)
		if (baseSign !== 0 && windingSign(section.ring) !== baseSign)
			throw new Error('mating socket: bore top ring winding must match bore base ring winding')
	}
	const rings = boreSections.map((section) => toCCW(section.ring))
	const n = rings[0]!.length
	const vectors: Vector3[] = [
		v3(blockMinX, blockMinY, 0),
		v3(blockMaxX, blockMinY, 0),
		v3(blockMaxX, blockMaxY, 0),
		v3(blockMinX, blockMaxY, 0),
		v3(blockMinX, blockMinY, depth),
		v3(blockMaxX, blockMinY, depth),
		v3(blockMaxX, blockMaxY, depth),
		v3(blockMinX, blockMaxY, depth),
	]
	const sectionStart: number[] = []
	for (let s = 0; s < rings.length; s++) {
		sectionStart.push(vectors.length)
		const z = boreSections[s]!.z
		for (const p of rings[s]!) vectors.push(v3(p.x, p.y, z))
	}
	const faces: [number, number, number][] = []
	// Outer walls (outward).
	const quad = (a: number, b: number, c: number, d: number) => {
		faces.push([a, b, c], [a, c, d])
	}
	quad(0, 1, 5, 4)
	quad(1, 2, 6, 5)
	quad(2, 3, 7, 6)
	quad(3, 0, 4, 7)
	// Bore walls face inward to the void (reverse of the pin prism walls).
	for (let s = 0; s + 1 < rings.length; s++) {
		const lo = sectionStart[s]!
		const hi = sectionStart[s + 1]!
		for (let i = 0; i < n; i++) {
			const j = (i + 1) % n
			faces.push([lo + i, hi + i, hi + j])
			faces.push([lo + i, hi + j, lo + j])
		}
	}
	// Annulus caps (rectangle with a bore hole) at z=0 (-Z) and z=depth (+Z).
	const outerCCW: Pt[] = [
		{ x: blockMinX, y: blockMinY },
		{ x: blockMaxX, y: blockMinY },
		{ x: blockMaxX, y: blockMaxY },
		{ x: blockMinX, y: blockMaxY },
	]
	const annulus = (
		boreRing: readonly Pt[],
		boreBaseIdx: number,
		outerBaseIdx: number,
		flip: boolean
	) => {
		// Earcut wants outer CCW and holes CW; normalize both windings.
		const outer = signedArea(outerCCW) >= 0 ? outerCCW : [...outerCCW].reverse()
		const boreCCW = signedArea(boreRing) >= 0
		const hole = boreCCW ? [...boreRing].reverse() : [...boreRing]
		const flat: number[] = []
		for (const p of outer) flat.push(p.x, p.y)
		const holeStart = flat.length / 2
		for (const p of hole) flat.push(p.x, p.y)
		let tris: number[] | undefined
		try {
			tris = earcut(flat, [holeStart])
		} catch {
			tris = undefined
		}
		if (!tris || tris.length < 3) throw new Error('mating socket annulus triangulation failed')
		// Map earcut indices back to mesh vertex indices: outer 0..3, hole
		// vertices in `hole` order (possibly reversed vs boreRing).
		const holeMeshIdx = hole.map((p) => {
			const k = boreRing.findIndex((q) => q.x === p.x && q.y === p.y)
			return boreBaseIdx + (k < 0 ? 0 : k)
		})
		for (let t = 0; t + 2 < tris.length; t += 3) {
			const mapIdx = (e: number): number => (e < 4 ? outerBaseIdx + e : holeMeshIdx[e - 4]!)
			const a = mapIdx(tris[t]!)
			const b = mapIdx(tris[t + 1]!)
			const c = mapIdx(tris[t + 2]!)
			if (a === b || b === c || a === c) continue
			if (flip) faces.push([a, c, b])
			else faces.push([a, b, c])
		}
	}
	// Earcut input above is normalized (outer CCW, hole CW), so its triangles
	// are CCW (+Z) regardless of the bore ring's original winding: the
	// bottom annulus always flips to -Z and the top annulus never flips.
	annulus(rings[0]!, sectionStart[0]!, 0, true)
	const lastIdx = rings.length - 1
	annulus(rings[lastIdx]!, sectionStart[lastIdx]!, 4, false)
	const mesh = Mesh.preservingTopology(faces, vectors)
	const stats = analyzeGeometry(mesh, { diagnostics: 'silent' })
	if (
		!stats.isWatertight ||
		!stats.isManifold ||
		!stats.isConsistentOrientation ||
		!(stats.signedVolume > 0)
	)
		throw new Error(
			`mating socket failed validation (watertight=${stats.isWatertight}, manifold=${stats.isManifold}, consistentOrientation=${stats.isConsistentOrientation}, signedVolume=${stats.signedVolume}, volume=${stats.volume}): ${stats.issues.join('; ') || stats.printability}`
		)
	return mesh
}

interface MatingResolved {
	allowance: InputAllowance
	femaleShare: number
	femaleOffset: number
	maleOffset: number
	axialPlay: number
	length: number
	wall: number
	seatingDepth: number
	socketDepth: number
	features: readonly NormalizedMatingFeature[]
	topRing: Pt[] | undefined
	seatingPlane: 'base' | 'top'
}

function resolveMatingOptions(options: MatingPairOptions): MatingResolved {
	const allowance = resolveMatingAllowance(options)
	const requested = allowance.perSideMm
	assertFinite('clearance', requested)
	const femaleShare = options.femaleShare ?? 1
	assertFinite('femaleShare', femaleShare)
	if (femaleShare < 0 || femaleShare > 1)
		throw new Error(`femaleShare must be in [0, 1] (got ${femaleShare})`)
	const length = options.length ?? 10
	assertFinite('length', length)
	if (length <= 0) throw new Error(`length must be positive (got ${length})`)
	const wall = options.wall ?? 4
	assertFinite('wall', wall)
	if (wall <= 0) throw new Error(`wall must be positive (got ${wall})`)
	const axialPlay = options.axialClearance ?? 0
	assertFinite('axialClearance', axialPlay)
	if (axialPlay < 0) throw new Error(`axialClearance must not be negative (got ${axialPlay})`)
	const seatingDepth = options.seatingDepth ?? length
	assertFinite('seatingDepth', seatingDepth)
	if (seatingDepth <= 0 || seatingDepth > length)
		throw new Error(
			`seatingDepth must be positive and no more than length (${length}mm) (got ${seatingDepth}mm)`
		)
	const seatingPlane = options.seatingPlane ?? 'base'
	if (seatingPlane !== 'base' && seatingPlane !== 'top')
		throw new Error(`seatingPlane must be 'base' or 'top' (got ${String(seatingPlane)})`)
	// Positive gap: socket expands by f*g, male contracts by (1-f)*g.
	// Negative (interference) allowance follows the same split with sign:
	// socket contracts by f*|g|, male expands by (1-f)*|g|.
	const g = requested
	const femaleOffset = femaleShare * g === 0 ? 0 : femaleShare * g
	const maleOffset = -(1 - femaleShare) * g === 0 ? 0 : -(1 - femaleShare) * g
	const features = normalizeNamedCollection<MatingFeaturePayload>(
		(options.features ?? []) as MatingFeaturesInput,
		'mating features'
	).map((feature) => {
		if (!feature.id) throw new Error('mating feature must have a non-empty id')
		return normalizeMatingFeature(feature as MatingFeature, requested)
	})
	return {
		allowance,
		femaleShare,
		femaleOffset,
		maleOffset,
		axialPlay,
		length,
		wall,
		seatingDepth,
		socketDepth: seatingDepth + axialPlay,
		features,
		topRing: undefined,
		seatingPlane,
	}
}

/**
 * The single socket-cutter helper: offset the nominal profile by the
 * female share of the resolved allowance and build its prism cutter.
 * Sampling (`generation.grain` etc.) never changes the nominal ring —
 * the offset is exact arithmetic on the supplied vertices.
 */
/**
 * Computed form of the single-cutter helper for sculpt files: the profile
 * or any option field may be computed. Concrete inputs stay synchronous.
 */
export function matingSocketCutter(
	profile: AContour,
	options?: MatingPairOptions
): MatingSocketCutterResult
export function matingSocketCutter(
	profile: Computable<AContour>,
	options?: ComputableMatingPairOptions | Computable<MatingPairOptions>
): Computed<MatingSocketCutterResult>
export function matingSocketCutter(
	profile: Computable<AContour>,
	options: ComputableMatingPairOptions | Computable<MatingPairOptions> = {}
): MatingSocketCutterResult | Computed<MatingSocketCutterResult> {
	const optionsIsComputed = isComputation(options) || isPromiseLike(options)
	const profileIsComputed = isComputation(profile) || isPromiseLike(profile)
	const optFields = (optionsIsComputed ? null : options) as ComputableMatingPairOptions
	const needsComputed =
		profileIsComputed ||
		optionsIsComputed ||
		(optFields !== null &&
			Object.values(optFields).some((v) => isComputation(v) || isPromiseLike(v)))
	if (needsComputed) {
		const deps: unknown[] = [profile]
		if (optionsIsComputed) deps.push(options)
		else if (optFields)
			for (const v of Object.values(optFields))
				if (isComputation(v) || isPromiseLike(v)) deps.push(v)
		return computedRegistry.wrap(
			createDerivedComputation(deps, (resolved) => {
				const resolvedProfile = resolved[0] as AContour
				let resolvedOptions: MatingPairOptions
				if (optionsIsComputed) {
					resolvedOptions = resolved[1] as MatingPairOptions
				} else {
					resolvedOptions = {}
					let cur = 1
					for (const [k, v] of Object.entries(optFields ?? {})) {
						;(resolvedOptions as Record<string, unknown>)[k] =
							isComputation(v) || isPromiseLike(v) ? resolved[cur++] : v
					}
				}
				const base = matingSocketCutterBase(resolvedProfile, resolvedOptions)
				// Wrap in the Mesh facade through the registry (as
				// `compensateMesh` does) so sculpt-file transforms chain on
				// the returned member without an import-order dependency.
				const mesh = computedRegistry.wrap(
					createDerivedComputation([], () => base.mesh)
				) as unknown as Mesh
				return { ...base, mesh }
			})
		) as unknown as Computed<MatingSocketCutterResult>
	}
	return matingSocketCutterBase(profile as AContour, (options ?? {}) as MatingPairOptions)
}

function matingSocketCutterBase(
	profile: AContour,
	options: MatingPairOptions = {}
): MatingSocketCutterResult {
	const resolved = resolveMatingOptions(options)
	const ring = ringOfSingleContour(profile, 'matingSocketCutter')
	const top = options.profileTop
		? ringOfSingleContour(options.profileTop, 'matingSocketCutter profileTop')
		: undefined
	if (top && top.length !== ring.length)
		throw new Error(
			`matingSocketCutter: profileTop must have the same vertex count as profile (${ring.length}), got ${top.length}`
		)
	if (top && Math.sign(signedArea(top)) !== Math.sign(signedArea(ring)))
		throw new Error('matingSocketCutter: profileTop winding must match profile winding')
	// Normalize a uniform CW pair to CCW for offsetting/mesh construction;
	// opposite-winding tops were rejected above.
	const baseRing = toCCW(ring)
	const topRing = top ? toCCW(top) : undefined
	const bore = offsetRing(
		baseRing,
		resolved.femaleOffset,
		'female',
		resolved.allowance.perSideMm,
		resolved.features
	)
	// Feature footprints are in base-profile coordinates, so survival is
	// checked on the base bore ring above, not on the scaled top section.
	const boreTop = topRing
		? offsetRing(topRing, resolved.femaleOffset, 'female', resolved.allowance.perSideMm, [])
		: undefined
	const socketBoreTop = boreRingAtSocketTop(
		baseRing,
		topRing,
		boreTop,
		resolved.femaleOffset,
		resolved.allowance.perSideMm,
		resolved.socketDepth,
		resolved.length
	)
	const sections: PrismSection[] = [{ z: 0, ring: bore }]
	if (socketBoreTop?.mid) sections.push(socketBoreTop.mid)
	sections.push({ z: resolved.socketDepth, ring: socketBoreTop?.ring ?? bore })
	const mesh = prismMeshSections(sections, false)
	return { profile: ringToContour(bore), mesh, diameterMm: ringExtent(bore) }
}

/**
 * Build a matched (male, female) pair from one nominal profile.
 *
 * The profile ring is offset in a common frame along adjacent edge
 * normals: the socket expands by `femaleShare * g` and the male contracts
 * by `(1 - femaleShare) * g` for the resolved signed per-side allowance
 * `g` (explicit clearance, then calibrated fit, then default, then 0).
 * `femaleShare` defaults to 1 (male fixed at nominal). Axial play is
 * independent: the socket is `seatingDepth + axialClearance` deep.
 * Tapered profiles (`profileTop`) are lofted base→top and measured at
 * `seatingPlane`. Collapsed offsets and lost named features throw naming
 * the feature/member and the failed allowance before either member is
 * returned. The report compares the sampled built rings against the
 * requested allowance, keeping tessellation deviation separate from fit.
 */
/** Options whose fields may themselves be computed (sculpt-file form). */
export type ComputableMatingPairOptions = {
	[K in keyof MatingPairOptions]: Computable<MatingPairOptions[K]>
}

/**
 * Computed form of `matingPair` for sculpt files: the profile, `profileTop`,
 * or any option field may be computed; they resolve with the same semantics
 * as the concrete form. Concrete inputs stay synchronous.
 */
export function matingProfiles(profile: AContour, options?: MatingPairOptions): MatingProfilesResult
export function matingProfiles(
	profile: Computable<AContour>,
	options?: ComputableMatingPairOptions | Computable<MatingPairOptions>
): Computed<MatingProfilesResult>
export function matingProfiles(
	profile: Computable<AContour>,
	options: ComputableMatingPairOptions | Computable<MatingPairOptions> = {}
): MatingProfilesResult | Computed<MatingProfilesResult> {
	const optionsIsComputed = isComputation(options) || isPromiseLike(options)
	const profileIsComputed = isComputation(profile) || isPromiseLike(profile)
	const optFields = (optionsIsComputed ? null : options) as ComputableMatingPairOptions
	const needsComputed =
		profileIsComputed ||
		optionsIsComputed ||
		(optFields !== null &&
			(Object.values(optFields).some((v) => isComputation(v) || isPromiseLike(v)) ||
				isComputation(optFields.profileTop) ||
				isPromiseLike(optFields.profileTop)))
	if (needsComputed) {
		const deps: unknown[] = [profile]
		if (optionsIsComputed) deps.push(options)
		else if (optFields)
			for (const v of Object.values(optFields))
				if (isComputation(v) || isPromiseLike(v)) deps.push(v)
		return computedRegistry.wrap(
			createDerivedComputation(deps, (resolved) => {
				const resolvedProfile = resolved[0] as AContour
				let resolvedOptions: MatingPairOptions
				if (optionsIsComputed) {
					resolvedOptions = resolved[1] as MatingPairOptions
				} else {
					resolvedOptions = {}
					let cur = 1
					for (const [k, v] of Object.entries(optFields ?? {})) {
						;(resolvedOptions as Record<string, unknown>)[k] =
							isComputation(v) || isPromiseLike(v) ? resolved[cur++] : v
					}
				}
				return matingProfilesBase(resolvedProfile, resolvedOptions)
			})
		) as Computed<MatingProfilesResult>
	}
	return matingProfilesBase(profile as AContour, (options ?? {}) as MatingPairOptions)
}

function matingProfilesBase(
	profile: AContour,
	options: MatingPairOptions = {}
): MatingProfilesResult {
	const rings = matingRingsBase(profile, options, 'matingProfiles')
	return {
		maleProfile: ringToContour(rings.maleRing),
		femaleProfile: ringToContour(rings.boreRing),
		cutterProfile: ringToContour(rings.boreRing),
		dimensions: matingDimensions(rings.maleRing, rings.boreRing),
		report: rings.report,
	}
}

export function matingPair(profile: AContour, options?: MatingPairOptions): MatingPairResult
export function matingPair(
	profile: Computable<AContour>,
	options?: ComputableMatingPairOptions | Computable<MatingPairOptions>
): Computed<MatingPairResult>
export function matingPair(
	profile: Computable<AContour>,
	options: ComputableMatingPairOptions | Computable<MatingPairOptions> = {}
): MatingPairResult | Computed<MatingPairResult> {
	const optionsIsComputed = isComputation(options) || isPromiseLike(options)
	const profileIsComputed = isComputation(profile) || isPromiseLike(profile)
	const optFields = (optionsIsComputed ? null : options) as ComputableMatingPairOptions
	const needsComputed =
		profileIsComputed ||
		optionsIsComputed ||
		(optFields !== null &&
			(Object.values(optFields).some((v) => isComputation(v) || isPromiseLike(v)) ||
				isComputation(optFields.profileTop) ||
				isPromiseLike(optFields.profileTop)))
	if (needsComputed) {
		const deps: unknown[] = [profile]
		if (optionsIsComputed) deps.push(options)
		else if (optFields)
			for (const v of Object.values(optFields))
				if (isComputation(v) || isPromiseLike(v)) deps.push(v)
		return computedRegistry.wrap(
			createDerivedComputation(deps, (resolved) => {
				const resolvedProfile = resolved[0] as AContour
				let resolvedOptions: MatingPairOptions
				if (optionsIsComputed) {
					resolvedOptions = resolved[1] as MatingPairOptions
				} else {
					resolvedOptions = {}
					let cur = 1
					for (const [k, v] of Object.entries(optFields ?? {})) {
						;(resolvedOptions as Record<string, unknown>)[k] =
							isComputation(v) || isPromiseLike(v) ? resolved[cur++] : v
					}
				}
				const base = matingPairBase(resolvedProfile, resolvedOptions)
				// Wrap members in the Mesh facade through the registry (as
				// `compensateMesh` does) so sculpt-file transforms chain on
				// them without an import-order dependency.
				const wrapMesh = (m: Mesh) =>
					computedRegistry.wrap(createDerivedComputation([], () => m)) as unknown as Mesh
				const male = wrapMesh(base.male)
				const female = wrapMesh(base.female)
				return { ...base, male, female, socket: female }
			})
		) as unknown as Computed<MatingPairResult>
	}
	return matingPairBase(profile as AContour, (options ?? {}) as MatingPairOptions)
}

function matingRingsBase(profile: AContour, options: MatingPairOptions, label: string) {
	const resolved = resolveMatingOptions(options)
	const ring = ringOfSingleContour(profile, label)
	const top = options.profileTop
		? ringOfSingleContour(options.profileTop, `${label} profileTop`)
		: undefined
	if (top && top.length !== ring.length)
		throw new Error(
			`${label}: profileTop must have the same vertex count as profile (${ring.length}), got ${top.length}`
		)
	if (top && Math.sign(signedArea(top)) !== Math.sign(signedArea(ring)))
		throw new Error(`${label}: profileTop winding must match profile winding`)
	// Normalize a uniform CW pair to CCW (both rings reversed identically,
	// preserving vertex correspondence) so profiles, offsets and meshes are
	// all built in the CCW winding the mesh constructors assume.
	const baseRing = toCCW(ring)
	const topRing = top ? toCCW(top) : undefined

	const requested = resolved.allowance.perSideMm
	const maleRing = offsetRing(baseRing, resolved.maleOffset, 'male', requested, resolved.features)
	const boreRing = offsetRing(
		baseRing,
		resolved.femaleOffset,
		'female',
		requested,
		resolved.features
	)
	// Feature footprints are in base-profile coordinates, so survival is
	// checked on the base rings above, not on the scaled top sections.
	const maleTop = topRing
		? offsetRing(topRing, resolved.maleOffset, 'male', requested, [])
		: undefined
	const boreTop = topRing
		? offsetRing(topRing, resolved.femaleOffset, 'female', requested, [])
		: undefined
	// Bore ring actually built at the socket top plane: the offset
	// section evaluated at `socketDepth`, not the top section stretched
	// over the socket depth (which collides with the pin whenever
	// `seatingDepth < length` or axial play is nonzero). When axial play
	// would collapse the extrapolated taper, `mid` continues the offset
	// top section from the pin length to the socket top instead.
	const socketBoreTop = boreRingAtSocketTop(
		baseRing,
		topRing,
		boreTop,
		resolved.femaleOffset,
		requested,
		resolved.socketDepth,
		resolved.length
	)

	const seatingTop = resolved.seatingPlane === 'top'
	const seatMale = seatingTop && maleTop ? maleTop : maleRing
	const seatBore = seatingTop && boreTop ? boreTop : boreRing
	const nominalSeat = seatingTop && topRing ? topRing : baseRing

	const sampledPin = ringExtent(seatMale)
	const sampledBore = ringExtent(seatBore)
	// Nominal diameters are the nominal seating extent moved by each
	// member's own resolved offset (miter/sampling deviation of the built
	// rings is reported separately below, not folded into these fields).
	const nominalExtent = ringExtent(nominalSeat)
	const nominalPin = nominalExtent + 2 * resolved.maleOffset
	const nominalBore = nominalExtent + 2 * resolved.femaleOffset
	const measured = (sampledBore - sampledPin) / 2
	const deviation = Math.abs(measured - requested)
	// Sampling deviation of the built rings from their exact offsets, kept
	// separate from the fit deviation above: how far the sampled vertices
	// sit from the nominal boundary (0 for an exact normal offset).
	const sampleDeviation = Math.max(
		ringDeviation(seatMale, nominalSeat) - Math.abs(resolved.maleOffset),
		ringDeviation(seatBore, nominalSeat) - Math.abs(resolved.femaleOffset),
		0
	)

	const report: MatingReport = {
		requestedClearancePerSideMm: requested,
		allowanceSource: resolved.allowance.source,
		...(resolved.allowance.diagnostic
			? { allowanceDiagnostic: resolved.allowance.diagnostic }
			: {}),
		femaleOffsetMm: resolved.femaleOffset,
		maleOffsetMm: resolved.maleOffset,
		nominalBoreDiameterMm: nominalBore,
		sampledBoreDiameterMm: sampledBore,
		nominalPinDiameterMm: nominalPin,
		sampledPinDiameterMm: sampledPin,
		measuredClearancePerSideMm: measured,
		deviationFromRequestedMm: Math.max(deviation, sampleDeviation),
		axialPlayMm: resolved.axialPlay,
		seatingDepthMm: resolved.seatingDepth,
		socketDepthMm: resolved.socketDepth,
		pinRing: seatMale.map((p) => ({ x: p.x, y: p.y })),
		boreRing: seatBore.map((p) => ({ x: p.x, y: p.y })),
		...(socketBoreTop ? { boreTopRing: socketBoreTop.ring.map((p) => ({ x: p.x, y: p.y })) } : {}),
		...(maleTop ? { pinTopRing: maleTop.map((p) => ({ x: p.x, y: p.y })) } : {}),
	}
	return {
		resolved,
		baseRing,
		topRing,
		maleRing,
		boreRing,
		maleTop,
		boreTop,
		socketBoreTop,
		report,
	}
}

function matingPairBase(profile: AContour, options: MatingPairOptions = {}): MatingPairResult {
	const rings = matingRingsBase(profile, options, 'matingPair')
	const {
		resolved,
		baseRing,
		topRing,
		maleRing,
		boreRing,
		maleTop,
		boreTop,
		socketBoreTop,
		report,
	} = rings

	const maleMesh = prismMesh(maleRing, maleTop, resolved.length, false)
	// Socket block: extent of every ring the bore occupies (nominal
	// base/top plus the built bore rings, including the socket-top
	// section) plus wall, depth = seating + axial. Covering only the
	// base ring would let a widening taper or a female offset larger
	// than `wall` break through the block faces.
	const boundRings: readonly (readonly Pt[])[] = [
		baseRing,
		boreRing,
		...(topRing ? [topRing] : []),
		...(boreTop ? [boreTop] : []),
		...(socketBoreTop ? [socketBoreTop.ring] : []),
		...(socketBoreTop?.mid ? [socketBoreTop.mid.ring] : []),
	]
	const xs = boundRings.flatMap((r) => r.map((p) => p.x))
	const ys = boundRings.flatMap((r) => r.map((p) => p.y))
	const minX = Math.min(...xs) - resolved.wall
	const maxX = Math.max(...xs) + resolved.wall
	const minY = Math.min(...ys) - resolved.wall
	const maxY = Math.max(...ys) + resolved.wall
	const socketBoreSections: PrismSection[] = [{ z: 0, ring: boreRing }]
	if (socketBoreTop?.mid) socketBoreSections.push(socketBoreTop.mid)
	socketBoreSections.push({ z: resolved.socketDepth, ring: socketBoreTop?.ring ?? boreRing })
	const female = socketMesh(minX, maxX, minY, maxY, resolved.socketDepth, socketBoreSections)
	return {
		male: maleMesh,
		female,
		socket: female,
		maleProfile: ringToContour(maleRing),
		femaleProfile: ringToContour(boreRing),
		cutterProfile: ringToContour(boreRing),
		dimensions: matingDimensions(maleRing, boreRing),
		report,
	}
}
