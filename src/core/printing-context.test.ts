import { describe, expect, it } from 'vitest'
import { extractParameterMetadata } from '../vite/paramMetadata'
import { box } from './geometries'
import {
	analyzePrintFeatures,
	applyManufacturingCompensation,
	boreFrameMesh,
	calibrationRecordsFromModule,
	compensateMesh,
	correctedHoleSizeMm,
	createCalibrationRecord,
	currentPrintingCalibrationRecords,
	currentPrintingSelection,
	drainCavities,
	materialMassGrams,
	matingOptionsFromSelection,
	printThread,
	printingValuesFromValues,
	resolveInputAllowance,
	threadPair,
	withPrintingContext,
} from './manufacturing'
import { v3 } from './types/builders'
import { type AMesh, MeshBase } from './types/mesh'

const shared = {
	printerId: 'bambu-a1',
	process: 'fdm',
	orientation: 'vertical' as const,
	featureClass: 'bore' as const,
	fit: 'sliding' as const,
}

const plaRecord = createCalibrationRecord({
	...shared,
	materialId: 'pla',
	nominalGapMm: 0.24,
	correctionPerSideMm: 0.12,
})
const petgRecord = createCalibrationRecord({
	...shared,
	materialId: 'petg',
	nominalGapMm: 0.54,
	correctionPerSideMm: 0.27,
})

const valuesFor = (material: string, extra: Record<string, unknown> = {}) => ({
	'lib:tsculpt/manufacturing:Printer': 'bambu-a1',
	'lib:tsculpt/manufacturing:Material': material,
	'lib:tsculpt/manufacturing:Orientation': 'vertical',
	'lib:tsculpt/manufacturing:Feature class': 'bore',
	'lib:tsculpt/manufacturing:Fit': 'sliding',
	...extra,
})

const delay = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms))

describe('evaluation-scoped printing context', () => {
	it('resolves shared material selection and calibrated allowance from library values', async () => {
		const outcome = await withPrintingContext(
			{ values: valuesFor('petg'), calibrationRecords: [plaRecord, petgRecord] },
			() => {
				const selection = currentPrintingSelection()!
				expect(selection.material.id).toBe('petg')
				expect(selection.printer.id).toBe('bambu-a1')
				expect(currentPrintingCalibrationRecords()).toHaveLength(2)
				expect(materialMassGrams(1000)).toBeCloseTo(selection.material.densityGPerCm3, 8)
				return resolveInputAllowance({})
			}
		)
		expect(outcome).toMatchObject({ perSideMm: 0.27, source: 'calibration' })
	})

	it('keeps fit intent on each relationship while sharing the material/calibration context', async () => {
		const pressRecord = createCalibrationRecord({
			...shared,
			materialId: 'pla',
			fit: 'press',
			nominalGapMm: 0.1,
			correctionPerSideMm: -0.05,
		})
		await withPrintingContext(
			{
				values: valuesFor('pla', { 'lib:tsculpt/manufacturing:Fit': 'press' }),
				calibrationRecords: [plaRecord, pressRecord],
			},
			() => {
				// Relationship intent overrides the descriptor's shared Fit default.
				expect(resolveInputAllowance({ fit: 'sliding' })).toMatchObject({
					perSideMm: 0.12,
					source: 'calibration',
				})
				// No relationship intent falls back to the shared Fit control.
				expect(resolveInputAllowance({})).toMatchObject({
					perSideMm: -0.05,
					source: 'calibration',
				})
			}
		)
	})

	it('keeps explicit zero allowance independent of calibration and automatic selection', async () => {
		await withPrintingContext(
			{
				values: valuesFor('petg', {
					'lib:tsculpt/manufacturing:Input allowance per side': 0.4,
				}),
				calibrationRecords: [petgRecord],
			},
			() => {
				expect(resolveInputAllowance({ explicitPerSideMm: 0 })).toEqual({
					perSideMm: 0,
					source: 'explicit',
				})
				expect(resolveInputAllowance({})).toEqual({
					perSideMm: 0.4,
					source: 'explicit',
				})
			}
		)
	})

	it('diagnoses a missing calibration without synthesizing a record', async () => {
		await withPrintingContext(
			{
				values: valuesFor('pla', { 'lib:tsculpt/manufacturing:Fit': 'press' }),
				calibrationRecords: [plaRecord],
			},
			() => {
				const resolved = resolveInputAllowance({})
				expect(resolved.source).toBe('none')
				expect(resolved.perSideMm).toBe(0)
				expect(resolved.calibrationKey).toBeUndefined()
				expect(resolved.diagnostic).toContain('missing calibration')
				expect(resolved.diagnostic).toContain('press')
				expect(resolved.diagnostic).toContain('pla')
			}
		)
	})

	it('isolates concurrent evaluations with different selections across awaits', async () => {
		const evaluate = async (material: string, delayMs: number) => {
			return await withPrintingContext(
				{ values: valuesFor(material), calibrationRecords: [plaRecord, petgRecord] },
				async () => {
					await delay(delayMs)
					const first = currentPrintingSelection()!.material.id
					await delay(delayMs)
					const second = currentPrintingSelection()!.material.id
					const allowance = resolveInputAllowance({})
					return { first, second, allowance }
				}
			)
		}
		const [pla, petg] = await Promise.all([evaluate('pla', 10), evaluate('petg', 1)])
		expect(pla.first).toBe('pla')
		expect(pla.second).toBe('pla')
		expect(pla.allowance.perSideMm).toBeCloseTo(0.12, 8)
		expect(petg.first).toBe('petg')
		expect(petg.second).toBe('petg')
		expect(petg.allowance.perSideMm).toBeCloseTo(0.27, 8)
	})

	it('overlays same-context nested requests across awaits and restores the outer scope', async () => {
		await withPrintingContext(
			{ values: valuesFor('petg'), calibrationRecords: [plaRecord, petgRecord] },
			async () => {
				await delay(2)
				await withPrintingContext({}, async () => {
					await delay(2)
					expect(currentPrintingSelection()!.material.id).toBe('petg')
					expect(currentPrintingCalibrationRecords()).toHaveLength(2)
					expect(resolveInputAllowance({}).perSideMm).toBeCloseTo(0.27, 8)
				})
				expect(resolveInputAllowance({}).perSideMm).toBeCloseTo(0.27, 8)
			}
		)
	})

	it('runs nested different-context requests in isolation without inheriting outer fields', async () => {
		await withPrintingContext(
			{
				values: valuesFor('pla', {
					'lib:tsculpt/manufacturing:Printer': 'bambu-a1',
				}),
				calibrationRecords: [plaRecord, petgRecord],
			},
			async () => {
				await delay(2)
				const inner = await withPrintingContext(
					{ values: { 'lib:tsculpt/manufacturing:Material': 'petg' } },
					async () => {
						await delay(2)
						return {
							printer: currentPrintingSelection()!.printer.id,
							material: currentPrintingSelection()!.material.id,
							records: currentPrintingCalibrationRecords().length,
							allowance: resolveInputAllowance({}),
						}
					}
				)
				expect(inner.printer).toBe('generic-fdm-220')
				expect(inner.material).toBe('petg')
				expect(inner.records).toBe(0)
				expect(inner.allowance.source).toBe('none')
				expect(currentPrintingSelection()!.printer.id).toBe('bambu-a1')
				expect(currentPrintingSelection()!.material.id).toBe('pla')
				expect(currentPrintingCalibrationRecords()).toHaveLength(2)
				expect(resolveInputAllowance({}).perSideMm).toBeCloseTo(0.12, 8)
			}
		)
	})

	it("does not let a partial concurrent evaluation inherit another evaluation's values", async () => {
		const genericPetg = createCalibrationRecord({
			printerId: 'generic-fdm-220',
			materialId: 'petg',
			process: 'fdm',
			orientation: 'vertical',
			featureClass: 'bore',
			fit: 'sliding',
			nominalGapMm: 0.54,
			correctionPerSideMm: 0.27,
		})
		const taskA = withPrintingContext(
			{
				values: {
					'lib:tsculpt/manufacturing:Printer': 'bambu-a1',
					'lib:tsculpt/manufacturing:Material': 'pla',
					'lib:tsculpt/manufacturing:Fit': 'sliding',
				},
			},
			async () => {
				await delay(40)
				return 'A'
			}
		)
		await delay(1)
		const taskB = withPrintingContext(
			{
				values: { 'lib:tsculpt/manufacturing:Material': 'petg' },
				calibrationRecords: [genericPetg],
			},
			async () => {
				await delay(1)
				return {
					printer: currentPrintingSelection()!.printer.id,
					allowance: resolveInputAllowance({}),
				}
			}
		)
		const [a, b] = await Promise.all([taskA, taskB])
		expect(a).toBe('A')
		expect(b.printer).toBe('generic-fdm-220')
		expect(b.allowance).toMatchObject({ perSideMm: 0.27, source: 'calibration' })
	})

	it('consumes shared fit/calibration for printThread and threadPair without local allowance options', async () => {
		const threadRecord = createCalibrationRecord({
			printerId: 'bambu-a1',
			materialId: 'pla',
			process: 'fdm',
			orientation: 'vertical',
			featureClass: 'thread',
			fit: 'sliding',
			nominalGapMm: 0.3,
			correctionPerSideMm: 0.15,
		})
		await withPrintingContext(
			{ values: valuesFor('pla'), calibrationRecords: [threadRecord] },
			() => {
				expect(currentPrintingSelection()!.featureClass).toBe('bore')
				const direct = printThread({ pitch: 1.5, diagnostics: 'silent' })
				const alias = threadPair({ pitch: 1.5, diagnostics: 'silent' })
				for (const result of [direct, alias]) {
					expect(result.report.allowance.source).toBe('calibration')
					expect(result.report.allowance.requestedFlankGapMm).toBeCloseTo(0.3, 9)
					expect(result.report.measurements.measuredFlankGapMm).toBeCloseTo(0.3, 5)
				}
			}
		)
		const legacy = printThread({ pitch: 1.5, diagnostics: 'silent' })
		expect(legacy.report.allowance).toMatchObject({
			source: 'default',
			requestedFlankGapMm: 0.15,
		})
	})

	it('applies shared validation/material guidance in analyzePrintFeatures and drainCavities', async () => {
		await withPrintingContext(
			{
				values: {
					'lib:tsculpt/manufacturing:Material': 'abs',
					'lib:tsculpt/manufacturing:Minimum feature size': 0.25,
				},
			},
			async () => {
				const analysis = analyzePrintFeatures(box({ radius: v3(10, 10, 10) }), {
					diagnostics: 'silent',
				})
				expect(analysis.profile.minWallMm).toBe(1.2)
				expect(analysis.profile.minSlotMm).toBe(0.25)
				expect(analysis.profile.minEmbossMm).toBe(0.25)

				const outer = box({ radius: v3(10, 10, 10) })
				const inner = box({ radius: v3(5, 5, 5) })
				const vectors = [...outer.vectors, ...inner.vectors]
				const faces: [number, number, number][] = [
					...outer.faces.map((f) => [f[0], f[1], f[2]] as [number, number, number]),
				]
				const offset = outer.vectors.length
				for (const f of inner.faces) faces.push([f[0] + offset, f[2] + offset, f[1] + offset])
				const shell: AMesh = new MeshBase({ faces, vectors })
				const drained = await drainCavities(shell, { diagnostics: 'silent' })
				expect(drained.report.measurements.minWallMm).toBe(1.2)
			}
		)
		const explicit = analyzePrintFeatures(box({ radius: v3(10, 10, 10) }), {
			minWallMm: 2,
			diagnostics: 'silent',
		})
		expect(explicit.profile.minWallMm).toBe(2)
	})

	it('resolves omitted compensation/hole helpers from the active selection', async () => {
		await withPrintingContext(
			{
				values: valuesFor('pla', {
					'lib:tsculpt/manufacturing:Compensation enabled': true,
					'lib:tsculpt/manufacturing:XY shrinkage': 0.01,
					'lib:tsculpt/manufacturing:Hole correction per side': 0.1,
				}),
			},
			async () => {
				expect(correctedHoleSizeMm(10)).toBeCloseTo(10.2, 6)
				const frame = boreFrameMesh({ nominalBoreMm: 10, lengthMm: 12, wallMm: 3 })
				const bbox = frame.bbox()
				expect(bbox.max[0]! - bbox.min[0]!).toBeCloseTo(16.2, 6)
				const mesh = box({ radius: v3(10, 10, 10) })
				const { report } = applyManufacturingCompensation(mesh)
				expect(report.applied).toBe(true)
				expect(report.corrections.xyShrinkage).toBe(0.01)
				expect(report.corrections.holeCorrectionPerSideMm).toBe(0.1)
			}
		)
	})

	it('keeps input allowance independent of shared process compensation hole correction', async () => {
		await withPrintingContext(
			{
				values: valuesFor('pla', {
					'lib:tsculpt/manufacturing:Input allowance per side': 0.4,
					'lib:tsculpt/manufacturing:Compensation enabled': true,
					'lib:tsculpt/manufacturing:Hole correction per side': 0.1,
				}),
			},
			() => {
				expect(resolveInputAllowance({})).toEqual({
					perSideMm: 0.4,
					source: 'explicit',
				})
				// Hole correction is applied at feature construction, not allowance.
				expect(correctedHoleSizeMm(10)).toBeCloseTo(10.2, 6)
				const selection = currentPrintingSelection()
				expect(selection).toBeDefined()
				expect(matingOptionsFromSelection(selection!).clearance).toBeCloseTo(0.4, 6)
			}
		)
	})

	it('resolves compensateMesh shared compensation when the computed mesh resolves in context', async () => {
		const computed = compensateMesh(box({ radius: v3(10, 10, 10) }))
		await withPrintingContext(
			{
				values: valuesFor('pla', {
					'lib:tsculpt/manufacturing:Compensation enabled': true,
					'lib:tsculpt/manufacturing:XY shrinkage': 0.01,
				}),
			},
			async () => {
				const result = await computed.compute()
				const bbox = result.bbox()
				expect(bbox.max[0]! - bbox.min[0]!).toBeCloseTo(20 / 0.99, 4)
			}
		)
	})

	it('limits aliased and namespace manufacturing calls to the same controls as direct calls', () => {
		const { reachability } = extractParameterMetadata(`
			import { matingPair, matingPair as join } from 'tsculpt/manufacturing'
			import * as mfg from 'tsculpt/manufacturing'
			export function direct(p) { return matingPair(p) }
			export function alias(p) { return join(p) }
			export function namespace(p) { return mfg.matingPair(p) }
			export function optional(p) { return p ? mfg.matingPair(p) : null }
		`)
		const expected = reachability.direct!.libraryLabels!
		expect(expected['lib:tsculpt/manufacturing:Material']).toBe('active')
		expect(expected).not.toHaveProperty('lib:tsculpt/manufacturing:Compensation enabled')
		expect(expected).not.toHaveProperty('lib:tsculpt/manufacturing:Minimum wall')
		expect(reachability.alias!.libraryLabels).toEqual(expected)
		expect(reachability.namespace!.libraryLabels).toEqual(expected)
		expect(reachability.optional!.libraryLabels!['lib:tsculpt/manufacturing:Fit']).toBe(
			'conditional'
		)
	})

	it('does not advertise shared Feature class for printThread/threadPair reachability', () => {
		const meta = extractParameterMetadata(`
			import { printThread, threadPair } from 'tsculpt/manufacturing'
			export function threaded() { return printThread({ pitch: 1.5 }) }
			export function aliased() { return threadPair({ pitch: 1.5 }) }
		`)
		for (const name of ['threaded', 'aliased']) {
			const labels = meta.reachability[name]?.libraryLabels ?? {}
			expect(labels['lib:tsculpt/manufacturing:Fit']).toBe('active')
			expect(labels['lib:tsculpt/manufacturing:Material']).toBe('active')
			expect(labels).not.toHaveProperty('lib:tsculpt/manufacturing:Feature class')
		}
		const mating = extractParameterMetadata(`
			import { matingPair } from 'tsculpt/manufacturing'
			export function joined(p) { return matingPair(p, { fit: 'sliding' }) }
		`)
		expect(
			mating.reachability.joined?.libraryLabels?.['lib:tsculpt/manufacturing:Feature class']
		).toBe('active')
	})

	it('filters manufacturing values and validates the calibrationRecords module export', () => {
		const values = printingValuesFromValues({
			Pin: 10,
			'lib:tsculpt/manufacturing:Material': 'pla',
			'lib:other-lib:Depth': 4,
		})
		expect(values).toEqual({ 'lib:tsculpt/manufacturing:Material': 'pla' })
		expect(calibrationRecordsFromModule({})).toEqual([])
		expect(calibrationRecordsFromModule({ calibrationRecords: [plaRecord] })).toHaveLength(1)
		expect(() => calibrationRecordsFromModule({ calibrationRecords: [{}] })).toThrow(
			/calibrationRecords\[0\]/
		)
		const record = calibrationRecordsFromModule({ calibrationRecords: [plaRecord] })[0]!
		expect(record.id).toBe(plaRecord.id)
	})
})
