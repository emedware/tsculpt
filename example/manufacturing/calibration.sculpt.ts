/**
 * From left to right, compare the nominal block with its compensated copy, then inspect
 * the 0.10, 0.20 and 0.30 mm bore coupons and the calibrated socket. The socket uses a
 * measured gap of 0.34 mm for the 0.30 mm coupon. Adjust the manufacturing controls to
 * see how shrinkage and hole correction affect the parts.
 *
 * ```sh
 * tsculpt compile example/manufacturing/calibration.sculpt.ts -o calibration.stl
 * ```
 */
import { type Decimal, box, union, v3 } from 'tsculpt'
import {
	boreFrameMesh,
	calibrationRecordFromCoupon,
	compensateMesh,
	generateLabeledCoupons,
	manufacturing,
	resolveCalibration,
} from 'tsculpt/manufacturing'

export default function calibrationBlock({
	/** Part width */
	width = 20 as Decimal<10, 40>,
} = {}) {
	const compensation = manufacturing.compensationEnabled
		? {
				xyShrinkage: manufacturing.xyShrinkage,
				zShrinkage: manufacturing.zShrinkage,
				holeCorrectionPerSideMm: manufacturing.holeCorrectionPerSide,
				firstLayerReliefMm: manufacturing.firstLayerRelief,
				firstLayerHeightMm: 0.2,
			}
		: {}
	const nominalBlock = () => box({ radius: v3(width / 2, width / 2, 5), center: v3(0, 0, 5) })
	const compensated = compensateMesh(nominalBlock(), compensation).translate(v3(width + 12, 0, 0))
	const coupons = generateLabeledCoupons({
		candidateGapsMm: [0.1, 0.2, 0.3],
		orientation: 'vertical',
		featureClass: 'bore',
		nominalPinMm: 10,
		lengthMm: 10,
		compensation,
	})
	// Save the 0.30 mm coupon as a calibrated sliding fit for this exact
	// context (measured gap recorded separately from the nominal gap), then
	// resolve it back to size the calibrated socket on the right.
	const context = {
		printerId: 'bambu-a1',
		materialId: 'pla',
		process: 'fdm',
		orientation: 'vertical',
		featureClass: 'bore',
		fit: 'sliding',
	} as const
	const record = calibrationRecordFromCoupon(coupons.pairs[2]!, context, 0.34)
	const resolved = resolveCalibration([record], context)
	const allowancePerSideMm = resolved.found ? resolved.correctionPerSideMm : 0
	const calibratedSocket = boreFrameMesh({
		nominalBoreMm: 10,
		holeCorrectionPerSideMm: allowancePerSideMm,
		lengthMm: 10,
		wallMm: 3,
		orientation: 'vertical',
	})
	const pieces = coupons.pairs.flatMap((pair, i) => {
		const x = 2 * width + 24 + i * 40
		return [pair.pin.translate(v3(x, 0, 0)), pair.socket.translate(v3(x + 20, 0, 0))]
	})
	const calibratedX = 2 * width + 24 + coupons.pairs.length * 40
	return union(
		nominalBlock(),
		compensated,
		...pieces,
		calibratedSocket.translate(v3(calibratedX, 0, 0))
	)
}
