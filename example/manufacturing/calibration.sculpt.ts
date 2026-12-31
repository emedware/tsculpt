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
import { type Decimal, box, libraryParameterDescriptor, union, v3 } from 'tsculpt'
import {
	boreFrameMesh,
	calibrationRecordFromCoupon,
	compensateMesh,
	generateLabeledCoupons,
	manufacturingSelectionFromValues,
	resolveCalibration,
} from 'tsculpt/manufacturing'

export const libraryParameters = libraryParameterDescriptor('tsculpt/manufacturing', {
	'Compensation enabled': { default: true, type: 'boolean', args: [], group: 'Compensation' },
	'XY shrinkage': {
		default: 0.005,
		type: 'Decimal',
		args: [0, 0.02],
		group: 'Compensation',
	},
	'Z shrinkage': {
		default: 0.002,
		type: 'Decimal',
		args: [0, 0.02],
		group: 'Compensation',
	},
	'Hole correction per side': {
		default: 0.1,
		type: 'Decimal',
		args: [-0.5, 0.5],
		unit: 'mm',
		group: 'Compensation',
	},
	'First-layer relief': {
		default: 0.1,
		type: 'Decimal',
		args: [0, 0.5],
		unit: 'mm',
		group: 'Compensation',
	},
})

export default function calibrationBlock({
	'lib:tsculpt/manufacturing:Compensation enabled': libEnabled = true as boolean,
	'lib:tsculpt/manufacturing:First-layer relief': libRelief = 0.1 as Decimal<0, 0.5>,
	'lib:tsculpt/manufacturing:Hole correction per side': libHole = 0.1 as Decimal<-0.5, 0.5>,
	'Part width': width = 20 as Decimal<10, 40>,
	'lib:tsculpt/manufacturing:XY shrinkage': libShrinkage = 0.005 as Decimal<0, 0.02>,
	'lib:tsculpt/manufacturing:Z shrinkage': libZShrinkage = 0.002 as Decimal<0, 0.02>,
} = {}) {
	const selection = manufacturingSelectionFromValues({
		'lib:tsculpt/manufacturing:Compensation enabled': libEnabled,
		'lib:tsculpt/manufacturing:XY shrinkage': libShrinkage,
		'lib:tsculpt/manufacturing:Z shrinkage': libZShrinkage,
		'lib:tsculpt/manufacturing:Hole correction per side': libHole,
		'lib:tsculpt/manufacturing:First-layer relief': libRelief,
	})
	const compensation = libEnabled ? { ...selection.compensation, firstLayerHeightMm: 0.2 } : {}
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
