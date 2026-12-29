import {
	type Computable,
	type Computed,
	computedRegistry,
	createDerivedComputation,
} from './computed'
import { box as boxBase } from './geometries'
import { type LibraryParameterDescriptor, libraryParameterDescriptor } from './parameter-workspace'
import { Vector3, v3 } from './types'
import { AMesh, Mesh } from './types/mesh'
import type { ParametersConfig } from './types/parameters'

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
export function materialMassGrams(volumeMm3: number, material: MaterialProfile | string): number {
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

/**
 * Resolve the input allowance for a mating feature. Precedence: explicit
 * operation allowance, then a requested calibrated fit, then the bucket
 * default, then zero. Process compensation plays no part here.
 */
export function resolveInputAllowance(request: InputAllowanceRequest): InputAllowance {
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
	compensation: Pick<ManufacturingCompensation, 'holeCorrectionPerSideMm'> | number
): number {
	assertFinite('nominalSizeMm', nominalSizeMm)
	if (nominalSizeMm <= 0) throw new Error('nominalSizeMm must be positive')
	const corrected = nominalSizeMm + 2 * holeCorrectionPerSideMmOf(compensation)
	if (corrected <= 0)
		throw new Error(
			`corrected hole size must be positive (nominal ${nominalSizeMm}mm with hole correction ${holeCorrectionPerSideMmOf(compensation)}mm per side)`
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
	const hole = options.holeCorrectionPerSideMm ?? options.compensation?.holeCorrectionPerSideMm ?? 0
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
	return {
		...report,
		alreadyApplied,
		nominal: { sizeMm: [...report.nominal.sizeMm] as [number, number, number] },
		compensated: { sizeMm: [...report.compensated.sizeMm] as [number, number, number] },
		corrections: { ...report.corrections },
		warnings: report.warnings.map((w) => ({ ...w })),
	}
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
	compensation: ManufacturingCompensation
): { mesh: Mesh; report: CompensationReport } {
	const xy = compensation.xyShrinkage ?? 0
	const z = compensation.zShrinkage ?? 0
	const hole = compensation.holeCorrectionPerSideMm ?? 0
	const relief = compensation.firstLayerReliefMm ?? 0
	const band = compensation.firstLayerHeightMm ?? 0.2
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

	const signature = compensationSignature(xy, z, hole, relief, band, compensation.slicerDeclared)
	const hasCorrection = xy !== 0 || z !== 0 || hole !== 0 || relief !== 0

	// Reused compensated output (preview -> export): the same profile is a
	// no-op returning the originating report; a different profile replaces
	// the earlier compensation, re-derived from the nominal source mesh.
	let source: AMesh = mesh
	const outputMeta = compensatedOutputMeta.get(mesh)
	if (outputMeta) {
		if (outputMeta.signature === signature)
			return { mesh: mesh as Mesh, report: cloneReport(outputMeta.report, true) }
		source = outputMeta.input
	}

	let bySignature = compensatedByInput.get(source)
	const cached = bySignature?.get(signature)
	if (cached) return cached

	const nominal = { sizeMm: sizeMmOf(source) }

	const warnings: CompensationWarning[] = []
	const slicer = compensation.slicerDeclared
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
	compensation: ManufacturingCompensation
): Computed<AMesh> {
	return computedRegistry.wrap(
		createDerivedComputation(
			[mesh],
			([resolved]) => applyManufacturingCompensation(resolved as AMesh, compensation).mesh,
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
// Library descriptor contract: printer/material/fit/compensation/validation
// ---------------------------------------------------------------------------

type MensConfig = ParametersConfig

const dec = (
	value: Partial<ParametersConfig[string]> & { default: number }
): ParametersConfig[string] =>
	({ type: 'Decimal', args: [0, 1000], ...value }) as ParametersConfig[string]

function printerConfig(): MensConfig {
	const defaultPrinter = getPrinter('generic-fdm-220')
	return {
		Printer: {
			default: defaultPrinter.id,
			type: 'Union',
			args: Object.keys(PRINTER_CATALOG),
			group: 'Printer',
		},
		'Printer model': {
			default: defaultPrinter.model,
			type: 'Union',
			args: Object.values(PRINTER_CATALOG).map((p) => p.model),
			group: 'Printer',
		},
		'Nozzle diameter': dec({ default: 0.4, args: [0.1, 2], unit: 'mm', group: 'Printer' }),
		'Layer height': dec({ default: 0.2, args: [0.05, 1], unit: 'mm', group: 'Printer' }),
		'Build volume X': dec({ default: 220, args: [10, 2000], unit: 'mm', group: 'Printer' }),
		'Build volume Y': dec({ default: 220, args: [10, 2000], unit: 'mm', group: 'Printer' }),
		'Build volume Z': dec({ default: 250, args: [10, 2000], unit: 'mm', group: 'Printer' }),
	}
}

function materialConfig(): MensConfig {
	const pla = getMaterial('pla')
	return {
		Material: {
			default: 'pla',
			type: 'Union',
			args: Object.keys(MATERIAL_CATALOG),
			group: 'Material',
			unit: 'catalog id',
		},
		'Material density': dec({
			default: pla.densityGPerCm3,
			args: [0.1, 20],
			unit: 'g/cm3',
			group: 'Material',
		}),
		'Material shrinkage XY': dec({ default: pla.shrinkage.xy, args: [0, 0.1], group: 'Material' }),
		'Material shrinkage Z': dec({ default: pla.shrinkage.z, args: [0, 0.1], group: 'Material' }),
		'Minimum wall guidance': dec({
			default: pla.minWallMm,
			args: [0.1, 20],
			unit: 'mm',
			group: 'Material',
		}),
	}
}

function fitConfig(): MensConfig {
	return {
		Fit: {
			default: 'sliding',
			type: 'Union',
			args: [...FIT_KINDS],
			group: 'Fit',
		},
		'Input allowance per side': dec({
			default: 0,
			args: [-2, 2],
			unit: 'mm',
			group: 'Fit',
		}),
		Orientation: {
			default: 'vertical',
			type: 'Union',
			args: [...ORIENTATIONS],
			group: 'Fit',
		},
		'Feature class': {
			default: 'bore',
			type: 'Union',
			args: [...FEATURE_CLASSES],
			group: 'Fit',
		},
	}
}

function compensationConfig(): MensConfig {
	const pla = getMaterial('pla')
	return {
		'Compensation enabled': { default: false, type: 'boolean', args: [], group: 'Compensation' },
		'XY shrinkage': dec({ default: pla.shrinkage.xy, args: [0, 0.1], group: 'Compensation' }),
		'Z shrinkage': dec({ default: pla.shrinkage.z, args: [0, 0.1], group: 'Compensation' }),
		'Hole correction per side': dec({
			default: 0,
			args: [-2, 2],
			unit: 'mm',
			group: 'Compensation',
			visibleWhen: `'Compensation enabled'`,
		}),
		'First-layer relief': dec({
			default: 0,
			args: [0, 2],
			unit: 'mm',
			group: 'Compensation',
			visibleWhen: `'Compensation enabled'`,
		}),
		// Effective (derived) corrections shown read-only in the profile editor.
		'Effective XY shrinkage': dec({
			default: 0,
			args: [0, 0.1],
			group: 'Compensation',
			readOnly: true,
			derived: {
				expression: `'Compensation enabled' * 'XY shrinkage'`,
				dependsOn: ['Compensation enabled', 'XY shrinkage'],
			},
		} as ParametersConfig[string]),
		'Effective Z shrinkage': dec({
			default: 0,
			args: [0, 0.1],
			group: 'Compensation',
			readOnly: true,
			derived: {
				expression: `'Compensation enabled' * 'Z shrinkage'`,
				dependsOn: ['Compensation enabled', 'Z shrinkage'],
			},
		} as ParametersConfig[string]),
	}
}

function validationConfig(): MensConfig {
	const pla = getMaterial('pla')
	return {
		'Minimum wall': dec({ default: pla.minWallMm, args: [0, 50], unit: 'mm', group: 'Validation' }),
		'Minimum feature size': dec({ default: 0.4, args: [0, 50], unit: 'mm', group: 'Validation' }),
		'Overhang threshold': dec({ default: 45, args: [0, 90], unit: 'deg', group: 'Validation' }),
	}
}

/** Printer controls only (model/nozzle/layer height/build volume). */
export function printerParameters(): LibraryParameterDescriptor {
	return libraryParameterDescriptor(MANUFACTURING_PACKAGE, printerConfig())
}

/** Material controls only (selection/density/shrinkage/wall guidance). */
export function materialParameters(): LibraryParameterDescriptor {
	return libraryParameterDescriptor(MANUFACTURING_PACKAGE, materialConfig())
}

/** Fit controls only (press/snug/sliding/loose, allowance, orientation, feature). */
export function fitParameters(): LibraryParameterDescriptor {
	return libraryParameterDescriptor(MANUFACTURING_PACKAGE, fitConfig())
}

/** Compensation controls only (opt-in shrinkage/hole/first-layer + effective readouts). */
export function compensationParameters(): LibraryParameterDescriptor {
	return libraryParameterDescriptor(MANUFACTURING_PACKAGE, compensationConfig())
}

/** Validation limits only (overridable wall/feature/overhang). */
export function validationParameters(): LibraryParameterDescriptor {
	return libraryParameterDescriptor(MANUFACTURING_PACKAGE, validationConfig())
}

/** Full manufacturing descriptor: printer + material + fit + compensation + validation. */
export function manufacturingParameters(): LibraryParameterDescriptor {
	return libraryParameterDescriptor(MANUFACTURING_PACKAGE, {
		...printerConfig(),
		...materialConfig(),
		...fitConfig(),
		...compensationConfig(),
		...validationConfig(),
	})
}

/** Convention export for sculpt files that use all manufacturing concerns. */
export const libraryParameters: LibraryParameterDescriptor = manufacturingParameters()

export interface ManufacturingSelection {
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
 * Resolve a library-bucket snapshot (bare labels, as from
 * `createScopedParameterReader(...).snapshot()`, or namespaced
 * `lib:tsculpt/manufacturing:<label>` keys) against the catalogs. Catalog
 * fields present in the snapshot override the catalog copy; unknown ids
 * and unknown fits throw.
 */
export function manufacturingSelectionFromValues(
	values: Record<string, unknown>
): ManufacturingSelection {
	const prefix = `lib:${MANUFACTURING_PACKAGE}:`
	const read = (label: string): unknown =>
		values[prefix + label] !== undefined ? values[prefix + label] : values[label]
	const num = (label: string): number | undefined => {
		const v = read(label)
		return typeof v === 'number' ? v : undefined
	}
	const defaultPrinterId = 'generic-fdm-220'
	const printerRaw = typeof read('Printer') === 'string' ? (read('Printer') as string) : ''
	const selectedPrinter = printerRaw ? getPrinter(printerRaw) : getPrinter(defaultPrinterId)
	let printerId = selectedPrinter.id
	// `Printer model` is an editable alias for the same catalog choice. If it
	// names a different catalog printer, let it win when the id is still the
	// default/unset (model edited) but keep an explicit non-default id (id
	// edited, model readout left at its default).
	const modelRaw =
		typeof read('Printer model') === 'string' ? (read('Printer model') as string) : ''
	const modelPrinter = modelRaw
		? Object.values(PRINTER_CATALOG).find((p) => p.model === modelRaw)
		: undefined
	if (modelPrinter && modelPrinter.id !== printerId && printerId === defaultPrinterId)
		printerId = modelPrinter.id
	const materialId = typeof read('Material') === 'string' ? (read('Material') as string) : 'pla'
	const printer = editablePrinterCopy(getPrinter(printerId), {
		...(num('Nozzle diameter') !== undefined ? { nozzleDiameterMm: num('Nozzle diameter')! } : {}),
		...(num('Layer height') !== undefined ? { layerHeightMm: num('Layer height')! } : {}),
		...(num('Build volume X') !== undefined ||
		num('Build volume Y') !== undefined ||
		num('Build volume Z') !== undefined
			? {
					buildVolumeMm: [
						num('Build volume X') ?? getPrinter(printerId).buildVolumeMm[0],
						num('Build volume Y') ?? getPrinter(printerId).buildVolumeMm[1],
						num('Build volume Z') ?? getPrinter(printerId).buildVolumeMm[2],
					] as [number, number, number],
				}
			: {}),
	})
	const material = editableMaterialCopy(getMaterial(materialId), {
		...(num('Material density') !== undefined ? { densityGPerCm3: num('Material density')! } : {}),
		...(num('Minimum wall guidance') !== undefined
			? { minWallMm: num('Minimum wall guidance')! }
			: {}),
		...(num('Material shrinkage XY') !== undefined || num('Material shrinkage Z') !== undefined
			? {
					shrinkage: {
						xy: num('Material shrinkage XY') ?? getMaterial(materialId).shrinkage.xy,
						z: num('Material shrinkage Z') ?? getMaterial(materialId).shrinkage.z,
					},
				}
			: {}),
	})
	const fitRaw = typeof read('Fit') === 'string' ? (read('Fit') as string) : 'sliding'
	const enabled = read('Compensation enabled') === true
	const compensation: ManufacturingCompensation = enabled
		? {
				xyShrinkage: num('XY shrinkage') ?? material.shrinkage.xy,
				zShrinkage: num('Z shrinkage') ?? material.shrinkage.z,
				holeCorrectionPerSideMm: num('Hole correction per side') ?? 0,
				firstLayerReliefMm: num('First-layer relief') ?? 0,
			}
		: {}
	return {
		printer,
		material,
		fit: assertFitKind(fitRaw),
		orientation: assertOrientation(
			typeof read('Orientation') === 'string' ? (read('Orientation') as string) : 'vertical'
		),
		featureClass: (typeof read('Feature class') === 'string'
			? (read('Feature class') as string)
			: 'bore') as ManufacturingFeatureClass,
		compensation,
		inputAllowancePerSideMm: num('Input allowance per side') ?? 0,
		validation: {
			minWallMm: num('Minimum wall') ?? material.minWallMm,
			minFeatureSizeMm: num('Minimum feature size') ?? 0.4,
			overhangThresholdDeg: num('Overhang threshold') ?? 45,
		},
	}
}
