/**
 * Shared example calibration data generated through the public labeled-coupon
 * workflow. Both the rack and enclosure resolve fit selections from this single
 * source instead of duplicating local calibration tables.
 */
import {
	FIT_KINDS,
	calibrationRecordFromCoupon,
	generateLabeledCoupons,
} from 'tsculpt/manufacturing'

/** Candidate coupon gaps (mm) corresponding to press/snug/sliding/loose. */
const COUPON_GAPS_MM = [0, 0.1, 0.3, 0.6]

export function integrationCalibrationRecords(selection) {
	const { pairs } = generateLabeledCoupons({
		candidateGapsMm: COUPON_GAPS_MM,
		orientation: selection.orientation,
		featureClass: selection.featureClass,
		holeCorrectionPerSideMm: selection.compensation.holeCorrectionPerSideMm ?? 0,
	})
	return FIT_KINDS.map((fit, index) =>
		calibrationRecordFromCoupon(pairs[index], {
			printerId: selection.printer.id,
			materialId: selection.material.id,
			process: selection.printer.process,
			orientation: selection.orientation,
			featureClass: selection.featureClass,
			fit,
		})
	)
}
