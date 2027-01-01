/**
 * Consumer acceptance fixture for evaluation-scoped printing parameters.
 *
 * The build controls come from the shared manufacturing library descriptor.
 * The export functions never declare `lib:` labels or map them by hand: they
 * pass relationship fit intent to the manufacturing operations and let the
 * active evaluation context supply printer/material/orientation/feature class
 * and calibration records. Calibrations are explicit fixture records.
 */
import { ContourBase, type Decimal, box, union, v2, v3 } from 'tsculpt'
import {
	type CalibrationRecord,
	applyManufacturingCompensation,
	createCalibrationRecord,
	currentPrintingSelection,
	generateLabeledCoupons,
	manufacturingParameters,
	materialMassGrams,
	matingPair,
} from 'tsculpt/manufacturing'

export const libraryParameters = manufacturingParameters()

const FIXTURE_CONTEXT = {
	printerId: 'bambu-a1',
	process: 'fdm',
	orientation: 'vertical',
	featureClass: 'bore',
	fit: 'sliding',
} as const

function fixtureRecord(materialId: 'pla' | 'petg', correctionPerSideMm: number): CalibrationRecord {
	return createCalibrationRecord({
		...FIXTURE_CONTEXT,
		materialId,
		nominalGapMm: correctionPerSideMm * 2,
		correctionPerSideMm,
	})
}

/** Explicit demo fixture calibrations: distinct PLA and PETG sliding fits. */
export const calibrationRecords: readonly CalibrationRecord[] = Object.freeze([
	fixtureRecord('pla', 0.12),
	fixtureRecord('petg', 0.27),
])

export interface FixturePairOptions {
	fit?: 'press' | 'snug' | 'sliding' | 'loose'
	clearance?: number
	pinDiameter?: number
	length?: number
	wall?: number
}

export function evaluateFixturePair(options: FixturePairOptions = {}) {
	const diameter = options.pinDiameter ?? 10
	const points = Array.from({ length: 64 }, (_, index) => {
		const angle = (2 * Math.PI * index) / 64
		return v2((diameter / 2) * Math.cos(angle), (diameter / 2) * Math.sin(angle))
	})
	const pair = matingPair(ContourBase.from(points), {
		fit: options.fit ?? 'sliding',
		...(options.clearance !== undefined ? { clearance: options.clearance } : {}),
		length: options.length ?? 12,
		wall: options.wall ?? 3,
	})
	return pair
}

/** Material-dependent reading through the shared selection (no mapped labels). */
export function fixtureMassGrams(): number {
	return materialMassGrams(1000)
}

/** Opt-in compensation through the shared selection; call twice to see single application. */
export async function fixtureCompensation() {
	const mesh = await box({ radius: v3(10, 10, 10) }).compute()
	const compensation = currentPrintingSelection()?.compensation ?? {}
	const first = applyManufacturingCompensation(mesh, compensation)
	const second = applyManufacturingCompensation(first.mesh, compensation)
	return { first, second }
}

export default function sharedPrintingContext({
	'Pin diameter': pinDiameter = 10 as Decimal<4, 30>,
	'Socket length': length = 12 as Decimal<4, 40>,
}: { 'Pin diameter'?: number; 'Socket length'?: number } = {}) {
	const pair = evaluateFixturePair({ pinDiameter, length, wall: 3 })
	// Keep the default export focused on the calibrated pair; the local helper
	// is also used by acceptance tests to read report source/allowance.
	const socketOffset = v3(pinDiameter + 8, 0, 0)
	return union(pair.male, pair.socket.translate(socketOffset))
}

// Keep fixture helpers exercised by the module's own parameter scan (the
// coupon helpers are re-exported only for fixture calibration authoring).
export function fixtureCoupons() {
	return generateLabeledCoupons({
		candidateGapsMm: [0.12, 0.27],
		orientation: 'vertical',
		featureClass: 'bore',
		nominalPinMm: 10,
		lengthMm: 10,
	})
}
