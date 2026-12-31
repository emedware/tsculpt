/**
 * Regression fixture: `calibrationRecords` is a function export that reads the
 * active printing context. Host-managed evaluations (CLI/worker) must invoke
 * it inside the evaluation's printing context so the selected material
 * calibration is returned.
 */
import { ContourBase, box, union, v2, v3 } from 'tsculpt'
import {
	compensateMesh,
	createCalibrationRecord,
	currentPrintingSelection,
	manufacturingParameters,
	matingPair,
} from 'tsculpt/manufacturing'

export const libraryParameters = manufacturingParameters()
export const compensated = compensateMesh(box({ radius: v3(10, 10, 10) }))

export const calibrationRecords = () => {
	const material = currentPrintingSelection()?.material.id ?? 'pla'
	const correctionPerSideMm = material === 'petg' ? 0.27 : 0.12
	return [
		createCalibrationRecord({
			printerId: 'bambu-a1',
			materialId: material,
			process: 'fdm',
			orientation: 'vertical',
			featureClass: 'bore',
			fit: 'sliding',
			nominalGapMm: correctionPerSideMm * 2,
			correctionPerSideMm,
		}),
	]
}

export default function contextFunctionCalibration() {
	const points = Array.from({ length: 64 }, (_, index) => {
		const angle = (2 * Math.PI * index) / 64
		return v2(5 * Math.cos(angle), 5 * Math.sin(angle))
	})
	const pair = matingPair(ContourBase.from(points), {
		fit: 'sliding',
		length: 12,
		wall: 3,
	})
	return union(pair.male, pair.socket.translate(v3(18, 0, 0)))
}
