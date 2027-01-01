/**
 * Explicit fixture calibration records for the integrated examples.
 *
 * The records are authored fixture data (not generated from a selection
 * adapter or a runtime import): PLA and PETG each have named
 * press/snug/sliding/loose records for the default printer, process,
 * orientation and bore feature class. The host loads this `calibrationRecords`
 * export inside the evaluation printing context; operations resolve the
 * matching record from the active selection.
 */
const CONTEXT = {
	printerId: 'generic-fdm-220',
	process: 'fdm',
	orientation: 'vertical',
	featureClass: 'bore',
}

function keyPart(value) {
	return value.replace(/%/g, '%25').replace(/:/g, '%3A')
}

function fixtureRecord(materialId, fit, correctionPerSideMm) {
	const request = { ...CONTEXT, materialId, fit }
	return {
		version: 1,
		id: [
			request.printerId,
			request.materialId,
			request.process,
			request.orientation,
			request.featureClass,
			request.fit,
		]
			.map(keyPart)
			.join(':'),
		...request,
		nominalGapMm: correctionPerSideMm * 2,
		correctionPerSideMm,
		userMeasurements: [],
	}
}

/** Explicit PLA fixture fits. */
export const plaCalibrationRecords = Object.freeze([
	fixtureRecord('pla', 'press', 0),
	fixtureRecord('pla', 'snug', 0.05),
	fixtureRecord('pla', 'sliding', 0.15),
	fixtureRecord('pla', 'loose', 0.3),
])

/** Explicit PETG fixture fits. */
export const petgCalibrationRecords = Object.freeze([
	fixtureRecord('petg', 'press', 0.03),
	fixtureRecord('petg', 'snug', 0.1),
	fixtureRecord('petg', 'sliding', 0.27),
	fixtureRecord('petg', 'loose', 0.45),
])

export const calibrationRecords = Object.freeze([
	...plaCalibrationRecords,
	...petgCalibrationRecords,
])
