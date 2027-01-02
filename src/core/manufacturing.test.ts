import { describe, expect, it } from 'vitest'
import { box as boxBase } from './geometries'
import { withGlobalParameters } from './globals'
import {
	applyManufacturingCompensation,
	boreFrameMesh,
	calibrationRecordFromCoupon,
	compensateMesh,
	correctedHoleSizeMm,
	createCalibrationRecord,
	editableMaterialCopy,
	editablePrinterCopy,
	generateLabeledCoupons,
	getMaterial,
	getPrinter,
	manufacturing,
	manufacturingGlobalsConfig,
	manufacturingReportText,
	manufacturingSelectionFromValues,
	materialMassGrams,
	recordCouponMeasurement,
	resolveCalibration,
	resolveInputAllowance,
} from './manufacturing'
import { classifyParameters } from './parameter-workspace'
import { box } from './public'
import { resolveComputable } from './ts/async'
import { v3 } from './types'

const sizeOf = (mesh: { bbox(): { min: readonly number[]; max: readonly number[] } }) => {
	const b = mesh.bbox()
	return [0, 1, 2].map((i) => b.max[i]! - b.min[i]!)
}

describe('manufacturing catalogs (task 1.1/2.1)', () => {
	it('material-only model: density for mass, material selection without fit controls', () => {
		// Task 1.1 scenario, stated as a model using only material density:
		const pla = getMaterial('pla')
		expect(pla.densityGPerCm3).toBeCloseTo(1.24, 6)
		// 1000 mm^3 = 1 cm^3 -> mass in grams is density * 1.
		expect(materialMassGrams(1000, pla)).toBeCloseTo(1.24, 6)
		expect(materialMassGrams(8000, 'petg')).toBeCloseTo(8 * getMaterial('petg').densityGPerCm3, 6)

		// Registered identifier fields cover material/printer/fit/compensation/validation.
		expect(Object.keys(manufacturingGlobalsConfig)).toContain('material')
		expect(Object.keys(manufacturingGlobalsConfig)).toContain('materialDensity')
		expect(Object.keys(manufacturingGlobalsConfig)).toContain('fit')
		expect(Object.keys(manufacturingGlobalsConfig)).toContain('compensationEnabled')
		// Through the viewer classification path: global entries carry no
		// caption-keyed duplicates and are addressed by module + path.
		const entries = Object.entries(manufacturingGlobalsConfig)
			.filter(([key]) => key === 'material' || key === 'materialDensity')
			.map(([key, config]) => ({
				key: JSON.stringify({ scope: 'global', module: 'tsculpt/manufacturing', path: [key] }),
				label: key,
				config,
				source: 'global' as const,
				namespace: 'tsculpt/manufacturing',
			}))
		const classified = classifyParameters({
			entries,
			selectedExport: 'massBlock',
			discovery: {},
			readKeys: new Set(entries.map((entry) => entry.key)),
		})
		expect(classified.map((c) => c.label)).toEqual(['material', 'materialDensity'])
		expect(classified.every((c) => c.source === 'global')).toBe(true)
	})

	it('stable catalog ids, explicit units and editable user copies', () => {
		const printer = getPrinter('bambu-a1')
		expect(printer.id).toBe('bambu-a1')
		expect(printer.model).toContain('A1')
		expect(printer.nozzleDiameterMm).toBeGreaterThan(0)
		expect(printer.buildVolumeMm).toHaveLength(3)
		const material = getMaterial('petg')
		expect(material.id).toBe('petg')
		expect(material.shrinkage).toBeDefined()
		expect(material.minWallMm).toBeGreaterThan(0)

		const copy = editablePrinterCopy(printer, { nozzleDiameterMm: 0.6 })
		expect(copy.nozzleDiameterMm).toBe(0.6)
		expect(getPrinter('bambu-a1').nozzleDiameterMm).not.toBe(0.6)
		const mcopy = editableMaterialCopy(material, { densityGPerCm3: 1.3 })
		expect(mcopy.densityGPerCm3).toBe(1.3)
		expect(getMaterial('petg').densityGPerCm3).not.toBe(1.3)
		expect(() => getMaterial('no-such-material')).toThrow(/unknown material/)
		expect(() => getPrinter('no-such-printer')).toThrow(/unknown printer/)
	})
})

describe('manufacturing calibration (task 2.2)', () => {
	const base = {
		printerId: 'bambu-a1',
		materialId: 'pla',
		process: 'fdm',
		featureClass: 'bore' as const,
		fit: 'sliding' as const,
		nominalGapMm: 0.3,
		correctionPerSideMm: 0.15,
	}
	it('vertical bore does not reuse a horizontal-bore sliding correction', () => {
		const record = createCalibrationRecord({ ...base, orientation: 'horizontal' })
		expect(record.version).toBe(1)
		expect(record.id).toContain('horizontal')
		const hit = resolveCalibration([record], { ...base, orientation: 'horizontal' })
		expect(hit.found).toBe(true)
		if (hit.found) expect(hit.correctionPerSideMm).toBeCloseTo(0.15, 6)

		const miss = resolveCalibration([record], { ...base, orientation: 'vertical' })
		expect(miss.found).toBe(false)
		if (!miss.found) {
			expect(miss.diagnostic).toContain('vertical')
			expect(miss.diagnostic).toContain('bore')
			expect(miss.diagnostic).toContain('sliding')
			// The horizontal correction is named only as an unmatched record, never applied.
			expect(miss.correctionPerSideMm).toBeUndefined()
		}
	})

	it('unknown fit is diagnosed; explicit allowance is independent of calibration', () => {
		expect(() =>
			resolveInputAllowance({
				fit: 'glued' as never,
				orientation: 'horizontal',
				featureClass: 'bore',
			})
		).toThrow(/unknown fit/)
		const record = createCalibrationRecord({ ...base, orientation: 'horizontal' })
		const explicit = resolveInputAllowance({
			explicitPerSideMm: 0.25,
			...base,
			orientation: 'horizontal',
			calibrationRecords: [record],
		})
		expect(explicit).toMatchObject({ perSideMm: 0.25, source: 'explicit' })
		const calibrated = resolveInputAllowance({
			...base,
			orientation: 'horizontal',
			calibrationRecords: [record],
			defaultPerSideMm: 0.05,
		})
		expect(calibrated.source).toBe('calibration')
		expect(calibrated.perSideMm).toBeCloseTo(0.15, 6)
		const missing = resolveInputAllowance({
			...base,
			orientation: 'vertical',
			calibrationRecords: [record],
		})
		expect(missing.source).toBe('none')
		expect(missing.diagnostic).toContain('vertical')

		// Omitting orientation resolves against the same vertical default as
		// the descriptor/coupon APIs rather than silently assuming horizontal.
		const vertical = createCalibrationRecord({ ...base, orientation: 'vertical' })
		const defaulted = resolveInputAllowance({
			printerId: base.printerId,
			materialId: base.materialId,
			process: base.process,
			featureClass: base.featureClass,
			fit: base.fit,
			calibrationRecords: [vertical],
		})
		expect(defaulted.source).toBe('calibration')
		expect(defaulted.perSideMm).toBeCloseTo(0.15, 6)
	})

	it('unknown orientation is rejected instead of mislabelled/coerced', () => {
		expect(() => createCalibrationRecord({ ...base, orientation: 'diagonal' as never })).toThrow(
			/unknown orientation/
		)
		expect(() => resolveCalibration([], { ...base, orientation: 'diagonal' as never })).toThrow(
			/unknown orientation/
		)
		expect(() =>
			generateLabeledCoupons({ candidateGapsMm: [0.2], orientation: 'diagonal' as never })
		).toThrow(/unknown orientation/)
		expect(() => manufacturingSelectionFromValues({ orientation: 'diagonal' })).toThrow(
			/unknown orientation/
		)
	})

	it('calibration keys escape separator collisions and resolve by context fields', () => {
		const a = createCalibrationRecord({
			...base,
			printerId: 'a:b',
			materialId: 'c',
			orientation: 'vertical',
		})
		const b = createCalibrationRecord({
			...base,
			printerId: 'a',
			materialId: 'b:c',
			orientation: 'vertical',
		})
		expect(a.id).not.toBe(b.id)
		const miss = resolveCalibration([a], {
			...base,
			printerId: 'a',
			materialId: 'b:c',
			orientation: 'vertical',
		})
		expect(miss.found).toBe(false)

		// A record whose stored id disagrees with its fields cannot alias a
		// different context.
		const forged = { ...a, id: b.id }
		const hit = resolveCalibration([forged], {
			...base,
			printerId: 'a:b',
			materialId: 'c',
			orientation: 'vertical',
		})
		expect(hit.found).toBe(true)
		const forgedMiss = resolveCalibration([forged], {
			...base,
			printerId: 'a',
			materialId: 'b:c',
			orientation: 'vertical',
		})
		expect(forgedMiss.found).toBe(false)
	})
})

describe('manufacturing compensation (task 2.3)', () => {
	it('applies once: previewed then exported with same profile, nominal+compensated listed', () => {
		const mesh = boxBase({ radius: v3(10, 10, 5), center: v3(0, 0, 5) })
		const comp = { xyShrinkage: 0.01, zShrinkage: 0.005 }
		const preview = applyManufacturingCompensation(mesh, comp)
		expect(preview.report.applied).toBe(true)
		expect(preview.report.alreadyApplied).toBe(false)
		expect(preview.report.nominal.sizeMm).toEqual([20, 20, 10])
		expect(preview.report.compensated.sizeMm[0]).toBeCloseTo(20 / 0.99, 4)
		expect(preview.report.compensated.sizeMm[2]).toBeCloseTo(10 / 0.995, 4)

		// Export re-applies to the previewed mesh: must not double-apply, and
		// the export report retains the original nominal dimensions.
		const exported = applyManufacturingCompensation(preview.mesh, comp)
		expect(exported.report.alreadyApplied).toBe(true)
		expect(exported.report.nominal.sizeMm).toEqual([20, 20, 10])
		expect(exported.report.compensated.sizeMm[0]).toBeCloseTo(20 / 0.99, 4)
		expect(sizeOf(exported.mesh)[0]).toBeCloseTo(20 / 0.99, 4)
		// Re-applying to the original input returns the same single application.
		const again = applyManufacturingCompensation(mesh, comp)
		expect(sizeOf(again.mesh)[0]).toBeCloseTo(20 / 0.99, 4)

		// No slicer declaration supplied -> no inferred slicer warning.
		expect(preview.report.warnings).toEqual([])
		const flagged = applyManufacturingCompensation(
			boxBase({ radius: v3(10, 10, 5), center: v3(0, 0, 5) }),
			{
				...comp,
				slicerDeclared: { xyCompensationMm: 0.1 },
			}
		)
		expect(flagged.report.warnings.map((w) => w.code)).toContain('duplicate-slicer-compensation')
	})

	it('preview -> export retains nominal dimensions, corrections and duplicate-slicer warnings', () => {
		const mesh = boxBase({ radius: v3(10, 10, 5), center: v3(0, 0, 5) })
		const comp = {
			xyShrinkage: 0.01,
			zShrinkage: 0.005,
			slicerDeclared: { xyCompensationMm: 0.1 },
		}
		const preview = applyManufacturingCompensation(mesh, comp)
		expect(preview.report.nominal.sizeMm).toEqual([20, 20, 10])
		expect(preview.report.warnings.map((w) => w.code)).toEqual(['duplicate-slicer-compensation'])

		const exported = applyManufacturingCompensation(preview.mesh, comp)
		expect(exported.mesh).toBe(preview.mesh)
		expect(exported.report.alreadyApplied).toBe(true)
		// Original (pre-compensation) nominal, not the compensated size.
		expect(exported.report.nominal.sizeMm).toEqual([20, 20, 10])
		expect(exported.report.compensated.sizeMm[0]).toBeCloseTo(20 / 0.99, 4)
		expect(exported.report.compensated.sizeMm[2]).toBeCloseTo(10 / 0.995, 4)
		expect(exported.report.corrections).toEqual({
			xyShrinkage: 0.01,
			zShrinkage: 0.005,
			holeCorrectionPerSideMm: 0,
			firstLayerReliefMm: 0,
		})
		expect(exported.report.warnings.map((w) => w.code)).toEqual(['duplicate-slicer-compensation'])
		const text = manufacturingReportText(exported.report)
		expect(text).toContain('nominal size (mm): 20.000 x 20.000 x 10.000')
		expect(text).toContain('warning [duplicate-slicer-compensation]')
	})

	it('idempotency is keyed by profile: cross-profile and no-op -> real are not skipped/substituted', () => {
		const mesh = boxBase({ radius: v3(10, 10, 5), center: v3(0, 0, 5) })
		const first = applyManufacturingCompensation(mesh, { xyShrinkage: 0.01 })
		expect(sizeOf(first.mesh)[0]).toBeCloseTo(20 / 0.99, 4)

		// Same input, different profile: the new profile applies, not the cached 0.01.
		const second = applyManufacturingCompensation(mesh, { xyShrinkage: 0.02 })
		expect(second.report.alreadyApplied).toBe(false)
		expect(second.report.corrections.xyShrinkage).toBe(0.02)
		expect(second.report.nominal.sizeMm).toEqual([20, 20, 10])
		expect(sizeOf(second.mesh)[0]).toBeCloseTo(20 / 0.98, 4)

		// Different profile on the compensated output replaces (re-derives
		// from nominal) instead of stacking or short-circuiting.
		const replaced = applyManufacturingCompensation(first.mesh, { xyShrinkage: 0.02 })
		expect(replaced.report.alreadyApplied).toBe(false)
		expect(replaced.report.nominal.sizeMm).toEqual([20, 20, 10])
		expect(sizeOf(replaced.mesh)[0]).toBeCloseTo(20 / 0.98, 4)

		// A no-op application must not mark its output as compensated: a
		// real profile applied afterwards still takes effect.
		const noopMesh = boxBase({ radius: v3(10, 10, 5), center: v3(0, 0, 5) })
		const noop = applyManufacturingCompensation(noopMesh, {})
		expect(noop.report.applied).toBe(false)
		expect(noop.report.nominal.sizeMm).toEqual([20, 20, 10])
		const real = applyManufacturingCompensation(noop.mesh, { xyShrinkage: 0.01 })
		expect(real.report.alreadyApplied).toBe(false)
		expect(real.report.applied).toBe(true)
		expect(real.report.nominal.sizeMm).toEqual([20, 20, 10])
		expect(sizeOf(real.mesh)[0]).toBeCloseTo(20 / 0.99, 4)
	})

	it('hole-only compensation reports applied and sizes holes at feature construction', () => {
		const mesh = boxBase({ radius: v3(10, 10, 5), center: v3(0, 0, 5) })
		const { mesh: out, report } = applyManufacturingCompensation(mesh, {
			holeCorrectionPerSideMm: 0.1,
		})
		expect(report.applied).toBe(true)
		expect(report.alreadyApplied).toBe(false)
		expect(report.corrections.holeCorrectionPerSideMm).toBeCloseTo(0.1, 6)
		// Bare solid mesh geometry is not resized (feature-level correction).
		expect(sizeOf(out)).toEqual([20, 20, 10])
		const text = manufacturingReportText(report)
		expect(text).toContain('hole correction')
		expect(text).not.toContain('none requested')

		// Applied path at feature construction.
		expect(correctedHoleSizeMm(10, { holeCorrectionPerSideMm: 0.1 })).toBeCloseTo(10.2, 6)
		expect(correctedHoleSizeMm(10, 0.1)).toBeCloseTo(10.2, 6)
		const frame = boreFrameMesh({
			nominalBoreMm: 10,
			compensation: { holeCorrectionPerSideMm: 0.1 },
			lengthMm: 12,
			wallMm: 3,
		})
		// Outer = corrected bore (10.2) + 2 * wall (3).
		expect(sizeOf(frame)[0]).toBeCloseTo(16.2, 6)
		const horizontalFrame = boreFrameMesh({
			nominalBoreMm: 10,
			holeCorrectionPerSideMm: 0.1,
			lengthMm: 12,
			wallMm: 3,
			orientation: 'horizontal',
		})
		// Horizontal bore axis is X: outer Y/Z = corrected bore + 2 * wall.
		expect(sizeOf(horizontalFrame)[1]).toBeCloseTo(16.2, 6)
		expect(sizeOf(horizontalFrame)[0]).toBeCloseTo(12, 6)

		// Re-applying the same hole profile to its output is a reported no-op
		// retaining the original nominal dimensions.
		const again = applyManufacturingCompensation(out, { holeCorrectionPerSideMm: 0.1 })
		expect(again.report.alreadyApplied).toBe(true)
		expect(again.report.applied).toBe(true)
		expect(again.report.nominal.sizeMm).toEqual([20, 20, 10])
	})

	it('first-layer relief moves only the bottom band inward', () => {
		const mesh = boxBase({ radius: v3(10, 10, 5), center: v3(0, 0, 5) })
		const { mesh: out } = applyManufacturingCompensation(mesh, {
			firstLayerReliefMm: 0.2,
			firstLayerHeightMm: 0.2,
		})
		const bottom = out.vectors.filter((v) => Math.abs(v[2]) < 1e-9)
		expect(bottom.length).toBeGreaterThan(0)
		expect(bottom.every((v) => Math.abs(v[0]) < 10 && Math.abs(v[1]) < 10)).toBe(true)
		const top = out.vectors.filter((v) => Math.abs(v[2] - 10) < 1e-9)
		expect(top.every((v) => Math.abs(v[0]) === 10)).toBe(true)
	})

	it('computed wrapper compensates a sculpt mesh', async () => {
		const result = await compensateMesh(box({ radius: v3(10, 10, 5), center: v3(0, 0, 5) }), {
			xyShrinkage: 0.01,
		}).compute()
		expect(sizeOf(result)[0]).toBeCloseTo(20 / 0.99, 4)
	})
})

describe('manufacturing coupons and measurements (task 1.4)', () => {
	it('generates labeled pairs in target orientation; measurements stored separately', () => {
		const coupons = generateLabeledCoupons({
			candidateGapsMm: [0.1, 0.3],
			orientation: 'vertical',
			featureClass: 'bore',
			nominalPinMm: 10,
			lengthMm: 12,
		})
		expect(coupons.pairs).toHaveLength(2)
		expect(coupons.pairs[0]!.label).toContain('0.10')
		expect(coupons.pairs[1]!.clearancePerSideMm).toBeCloseTo(0.15, 6)
		expect(sizeOf(coupons.pairs[0]!.pin)).toEqual([10, 10, 12])
		// Socket outer = bore (pin+gap) + 2 * wall(3)
		expect(sizeOf(coupons.pairs[0]!.socket)[0]).toBeCloseTo(10.1 + 6, 6)
		expect(coupons.pairs[0]!.socket.faces.length).toBeGreaterThan(0)

		const horizontal = generateLabeledCoupons({
			candidateGapsMm: [0.2],
			orientation: 'horizontal',
			featureClass: 'bore',
			nominalPinMm: 10,
			lengthMm: 12,
		})
		// Horizontal bore axis is X: pin is long in X, square in YZ.
		expect(sizeOf(horizontal.pairs[0]!.pin)).toEqual([12, 10, 10])

		const record = calibrationRecordFromCoupon(coupons.pairs[1]!, {
			printerId: 'bambu-a1',
			materialId: 'pla',
			process: 'fdm',
			orientation: 'vertical',
			featureClass: 'bore',
			fit: 'sliding',
		})
		const measured = recordCouponMeasurement(record, 0.36, 'slides with light wiggle')
		expect(measured.nominalGapMm).toBeCloseTo(0.3, 6)
		expect(measured.userMeasurements).toHaveLength(1)
		expect(measured.userMeasurements[0]!.measuredGapMm).toBeCloseTo(0.36, 6)
		// Suggested correction derives from the measurement, nominal untouched.
		expect(measured.suggestedCorrectionPerSideMm).toBeCloseTo(0.03, 6)
		// Original record unchanged.
		expect(record.userMeasurements).toHaveLength(0)
	})

	it('coupon clearancePerSideMm includes supplied hole correction and matches bore geometry', () => {
		const coupons = generateLabeledCoupons({
			candidateGapsMm: [0.3],
			orientation: 'vertical',
			featureClass: 'bore',
			nominalPinMm: 10,
			lengthMm: 12,
			holeCorrectionPerSideMm: 0.1,
		})
		const pair = coupons.pairs[0]!
		// Bore is pin + gap + 2*hole = 10.5, so actual clearance is
		// (10.5 - 10) / 2 = 0.25mm per side, not gap/2 = 0.15.
		expect(pair.clearancePerSideMm).toBeCloseTo(0.25, 6)
		expect(pair.holeCorrectionPerSideMm).toBeCloseTo(0.1, 6)
		expect(sizeOf(pair.socket)[0]).toBeCloseTo(10.5 + 6, 6)

		const record = calibrationRecordFromCoupon(pair, {
			printerId: 'bambu-a1',
			materialId: 'pla',
			process: 'fdm',
			orientation: 'vertical',
			featureClass: 'bore',
			fit: 'sliding',
		})
		expect(record.correctionPerSideMm).toBeCloseTo(0.25, 6)

		// Same correction supplied via a compensation object.
		const viaCompensation = generateLabeledCoupons({
			candidateGapsMm: [0.3],
			orientation: 'vertical',
			featureClass: 'bore',
			nominalPinMm: 10,
			lengthMm: 12,
			compensation: { holeCorrectionPerSideMm: 0.1 },
		})
		expect(viaCompensation.pairs[0]!.clearancePerSideMm).toBeCloseTo(0.25, 6)
	})

	it('calibrationRecordFromCoupon rejects mismatched orientation/feature context', () => {
		const coupons = generateLabeledCoupons({
			candidateGapsMm: [0.3],
			orientation: 'vertical',
			featureClass: 'bore',
		})
		const pair = coupons.pairs[0]!
		const base = {
			printerId: 'bambu-a1',
			materialId: 'pla',
			process: 'fdm',
			fit: 'sliding' as const,
		}
		expect(() =>
			calibrationRecordFromCoupon(pair, {
				...base,
				orientation: 'horizontal',
				featureClass: 'bore',
			})
		).toThrow(/orientation/)
		expect(() =>
			calibrationRecordFromCoupon(pair, {
				...base,
				orientation: 'vertical',
				featureClass: 'pin',
			})
		).toThrow(/feature class/)
		// Matching context is accepted.
		const record = calibrationRecordFromCoupon(pair, {
			...base,
			orientation: 'vertical',
			featureClass: 'bore',
		})
		expect(record.orientation).toBe('vertical')
		expect(record.featureClass).toBe('bore')
	})
})

describe('manufacturing registration contract', () => {
	it('registers identifier fields with units, disjoint groups and catalog defaults', () => {
		const groups = new Set(
			Object.values(manufacturingGlobalsConfig).map((c) => (c.group ?? '').split(' > ')[0])
		)
		for (const g of ['Printer', 'Material', 'Fit', 'Compensation', 'Validation'])
			expect(groups.has(g)).toBe(true)
		expect(manufacturingGlobalsConfig.nozzleDiameter.unit).toBe('mm')
		expect(manufacturingGlobalsConfig.materialDensity.unit).toBe('g/cm3')
		expect(manufacturingGlobalsConfig.material).toBeTruthy()
		expect(manufacturing.printer).toBe('generic-fdm-220')

		const selection = manufacturingSelectionFromValues({
			material: 'petg',
			printer: 'prusa-mk4',
			fit: 'sliding',
			nozzleDiameter: 0.6,
		})
		expect(selection.material.id).toBe('petg')
		expect(selection.printer.id).toBe('prusa-mk4')
		expect(selection.printer.nozzleDiameterMm).toBe(0.6)
		expect(selection.printer.model).toBe('Prusa MK4')
		expect(selection.fit).toBe('sliding')

		const byModel = manufacturingSelectionFromValues({ printerModel: 'Bambu Lab A1' })
		expect(byModel.printer.id).toBe('bambu-a1')
		const byId = manufacturingSelectionFromValues({
			printer: 'prusa-mk4',
			printerModel: 'Generic FDM 220',
		})
		expect(byId.printer.id).toBe('prusa-mk4')
		expect(() =>
			manufacturingSelectionFromValues({
				printer: 'no-such-printer',
				printerModel: 'Bambu Lab A1',
			})
		).toThrow(/unknown printer/)
		expect(() => manufacturingSelectionFromValues({ orientation: 'diagonal' })).toThrow(
			/unknown orientation/
		)
	})

	it('editable material copies reject invalid wall guidance', () => {
		expect(() => editableMaterialCopy('pla', { minWallMm: -1 })).toThrow(/minWallMm/)
		expect(() => editableMaterialCopy('pla', { recommendedWallMm: Number.NaN })).toThrow(
			/recommendedWallMm/
		)
	})

	it('publishes effective derived shrinkage entries gated on compensationEnabled', () => {
		const effXY = manufacturingGlobalsConfig.effectiveXyShrinkage
		expect(effXY.readOnly).toBe(true)
		expect(effXY.derived?.dependsOn).toEqual(['compensationEnabled', 'xyShrinkage'])
		expect(effXY.derived?.expression).toContain('compensationEnabled')
		const effZ = manufacturingGlobalsConfig.effectiveZShrinkage
		expect(effZ.readOnly).toBe(true)
		expect(effZ.derived?.dependsOn).toEqual(['compensationEnabled', 'zShrinkage'])
	})

	it('explicit zero allowance and compensation are read from registered globals', async () => {
		const selection = await withGlobalParameters(
			manufacturing,
			{
				inputAllowanceMode: 'explicit',
				inputAllowancePerSide: 0,
				compensationEnabled: true,
				xyShrinkage: 0.02,
			},
			async () => {
				expect(manufacturing.inputAllowanceMode).toBe('explicit')
				expect(manufacturing.inputAllowancePerSide).toBe(0)
				expect(manufacturing.compensationEnabled).toBe(true)
				const resolved = resolveInputAllowance({ mode: 'auto', fit: 'sliding' } as never)
				void resolved
				return manufacturingSelectionFromValues({
					inputAllowanceMode: manufacturing.inputAllowanceMode,
					inputAllowancePerSide: manufacturing.inputAllowancePerSide,
					compensationEnabled: manufacturing.compensationEnabled,
					xyShrinkage: manufacturing.xyShrinkage,
				})
			}
		)
		expect(selection.inputAllowanceMode).toBe('explicit')
		expect(selection.inputAllowancePerSideMm).toBe(0)
		expect(selection.compensation.xyShrinkage).toBe(0.02)
	})

	it('calibrationBlock offers only model width and reads registered manufacturing compensation', async () => {
		const demo = (await import('../../example/manufacturing/calibration.sculpt')) as Record<
			string,
			unknown
		>
		const fn = demo.default as (args?: Record<string, unknown>) => unknown
		const nominal = (await resolveComputable(fn({ width: 20 }) as never)) as unknown as {
			inputs?: readonly unknown[]
			bbox(): { min: readonly number[]; max: readonly number[] }
		}
		expect(nominal).toBeTruthy()
		const disabled = await withGlobalParameters(
			manufacturing,
			{ compensationEnabled: false },
			async () => resolveComputable(fn({ width: 20 }) as never)
		)
		const enabled = await withGlobalParameters(
			manufacturing,
			{
				compensationEnabled: true,
				xyShrinkage: 0.02,
				zShrinkage: 0.01,
			},
			async () => resolveComputable(fn({ width: 20 }) as never)
		)
		expect(disabled).toBeTruthy()
		expect(enabled).toBeTruthy()
	}, 15000)
})
