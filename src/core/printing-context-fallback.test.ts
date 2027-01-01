import { afterAll, beforeAll, describe, expect, it } from 'vitest'

type ManufacturingModule = typeof import('./manufacturing')
let mod: ManufacturingModule

beforeAll(async () => {
	;(
		globalThis as { __TSCULPT_FORCE_PRINTING_CONTEXT_FALLBACK__?: boolean }
	).__TSCULPT_FORCE_PRINTING_CONTEXT_FALLBACK__ = true
	mod = await import('./manufacturing')
})

afterAll(() => {
	delete (globalThis as { __TSCULPT_FORCE_PRINTING_CONTEXT_FALLBACK__?: boolean })
		.__TSCULPT_FORCE_PRINTING_CONTEXT_FALLBACK__
})

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const values = (material: string, extra: Record<string, unknown> = {}) => ({
	'lib:tsculpt/manufacturing:Material': material,
	...extra,
})

describe('printing context fallback host contract', () => {
	it('serializes overlapping root evaluations and releases context on success and thrown failure', async () => {
		const events: string[] = []
		const first = mod.withPrintingEvaluation({ values: values('pla') }, async () => {
			events.push('a-start')
			expect(mod.currentPrintingSelection()?.material.id).toBe('pla')
			await delay(20)
			expect(mod.currentPrintingSelection()?.material.id).toBe('pla')
			events.push('a-end')
			throw new Error('root failure')
		})
		const second = mod.withPrintingEvaluation({ values: values('petg') }, async () => {
			events.push('b-start')
			expect(mod.currentPrintingSelection()?.material.id).toBe('petg')
			await delay(5)
			expect(mod.currentPrintingSelection()?.material.id).toBe('petg')
			events.push('b-end')
			return 'second-result'
		})
		await expect(first).rejects.toThrow('root failure')
		await expect(second).resolves.toBe('second-result')
		expect(events).toEqual(['a-start', 'a-end', 'b-start', 'b-end'])
		expect(mod.currentPrintingSelection()).toBeUndefined()
		expect(mod.resolveInputAllowance({})).toEqual({ perSideMm: 0, source: 'none' })
	})

	it('serializes independent roots launched after a held turn begins (same context)', async () => {
		const events: string[] = []
		const first = mod.withPrintingEvaluation({ values: values('pla') }, async () => {
			events.push('a-start')
			await delay(30)
			events.push('a-end')
		})
		await delay(5)
		const second = mod.withPrintingEvaluation({ values: values('pla') }, async () => {
			events.push('b-start')
			await delay(5)
			events.push('b-end')
		})
		await Promise.all([first, second])
		expect(events).toEqual(['a-start', 'a-end', 'b-start', 'b-end'])
		expect(mod.currentPrintingSelection()).toBeUndefined()
	})

	it('serializes independent roots launched after a held turn begins (different context, no outer inheritance)', async () => {
		const events: string[] = []
		const first = mod.withPrintingEvaluation(
			{ values: values('pla', { 'lib:tsculpt/manufacturing:Printer': 'bambu-a1' }) },
			async () => {
				events.push('a-start')
				expect(mod.currentPrintingSelection()?.printer.id).toBe('bambu-a1')
				await delay(30)
				events.push('a-end')
			}
		)
		await delay(5)
		const second = mod.withPrintingEvaluation({ values: values('petg') }, async () => {
			events.push('b-start')
			expect(mod.currentPrintingSelection()?.material.id).toBe('petg')
			// Root evaluations do not inherit fields from an outer/previous context.
			expect(mod.currentPrintingSelection()?.printer.id).toBe('generic-fdm-220')
			events.push('b-end')
			return 'petg-root'
		})
		await expect(first).resolves.toBeUndefined()
		await expect(second).resolves.toBe('petg-root')
		expect(events).toEqual(['a-start', 'a-end', 'b-start', 'b-end'])
		expect(mod.currentPrintingSelection()).toBeUndefined()
	})

	it('observes context across awaits without deadlock and supports same-context nested overlays', async () => {
		const record = mod.createCalibrationRecord({
			printerId: 'generic-fdm-220',
			materialId: 'petg',
			process: 'fdm',
			orientation: 'vertical',
			featureClass: 'bore',
			fit: 'sliding',
			nominalGapMm: 0.54,
			correctionPerSideMm: 0.27,
		})
		const outcome = await mod.withPrintingEvaluation(
			{ values: values('petg'), calibrationRecords: [record] },
			async () => {
				await delay(5)
				const outer = mod.currentPrintingSelection()?.material.id
				const nested = await mod.withPrintingContext(
					{ values: values('petg'), calibrationRecords: [record] },
					async () => {
						await delay(5)
						return {
							material: mod.currentPrintingSelection()?.material.id,
							allowance: mod.resolveInputAllowance({}),
						}
					}
				)
				return {
					outer,
					nested,
					after: mod.currentPrintingSelection()?.material.id,
					allowance: mod.resolveInputAllowance({}),
				}
			}
		)
		expect(outcome.outer).toBe('petg')
		expect(outcome.nested.material).toBe('petg')
		expect(outcome.nested.allowance).toMatchObject({
			perSideMm: 0.27,
			source: 'calibration',
		})
		expect(outcome.after).toBe('petg')
		expect(outcome.allowance.perSideMm).toBeCloseTo(0.27, 8)
		expect(mod.currentPrintingSelection()).toBeUndefined()
	})

	it('rejects nested different-context callbacks before invocation or changing the active context', async () => {
		let invoked = false
		await mod.withPrintingEvaluation({ values: values('pla') }, async () => {
			await delay(5)
			expect(mod.currentPrintingSelection()?.material.id).toBe('pla')
			await expect(
				mod.withPrintingContext({ values: values('petg') }, () => {
					invoked = true
					return mod.currentPrintingSelection()?.material.id
				})
			).rejects.toThrow(/printing-context: nested request for a different context/)
			expect(invoked).toBe(false)
			expect(mod.currentPrintingSelection()?.material.id).toBe('pla')
		})
		expect(mod.currentPrintingSelection()).toBeUndefined()
	})

	it('rejects non-async callbacks returning a Promise before invocation and leaks no outer context', async () => {
		let invoked = false
		let innerObserved: string | undefined
		await mod.withPrintingEvaluation({ values: values('pla') }, async () => {
			await delay(5)
			await expect(
				mod.withPrintingContext({ values: values('petg') }, () => {
					invoked = true
					innerObserved = mod.currentPrintingSelection()?.material.id
					return (async () => {
						await delay(5)
						return mod.currentPrintingSelection()?.material.id
					})()
				})
			).rejects.toThrow(/printing-context: nested request for a different context/)
			expect(invoked).toBe(false)
			expect(innerObserved).toBeUndefined()
			expect(mod.currentPrintingSelection()?.material.id).toBe('pla')
			await delay(10)
			expect(mod.currentPrintingSelection()?.material.id).toBe('pla')
		})
		expect(mod.currentPrintingSelection()).toBeUndefined()
	})

	it('observes ambient fallback context for unwrapped reads only during a held turn and releases after', async () => {
		const wrapped = mod.withPrintingEvaluation({ values: values('petg') }, async () => {
			await delay(40)
			return mod.currentPrintingSelection()?.material.id
		})
		await delay(10)
		// Fallback hosts serialize roots and hold the active context across
		// awaits; unwrapped ambient reads may observe it and are not guaranteed
		// isolated while the turn is held.
		expect(mod.currentPrintingSelection()?.material.id).toBe('petg')
		expect(await wrapped).toBe('petg')
		expect(mod.currentPrintingSelection()).toBeUndefined()
		expect(mod.resolveInputAllowance({})).toEqual({ perSideMm: 0, source: 'none' })
	})

	it('does not let an abandoned nested overlay restore a stale context over a later root', async () => {
		await mod.withPrintingEvaluation({ values: values('pla') }, async () => {
			// Start an unawaited same-context nested overlay that outlives this root.
			void mod.withPrintingContext({ values: values('pla') }, async () => {
				await delay(30)
				return mod.currentPrintingSelection()?.material.id
			})
		})
		const observed: string[] = []
		const next = mod.withPrintingEvaluation({ values: values('petg') }, async () => {
			observed.push(`start=${mod.currentPrintingSelection()?.material.id}`)
			await delay(60)
			observed.push(`after=${mod.currentPrintingSelection()?.material.id}`)
			return mod.currentPrintingSelection()?.material.id
		})
		await next
		expect(observed).toEqual(['start=petg', 'after=petg'])
		expect(mod.currentPrintingSelection()).toBeUndefined()
	})

	it('runs an empty selection as a serialized host-managed evaluation', async () => {
		const events: string[] = []
		const first = mod.withPrintingEvaluation({}, async () => {
			events.push('empty-start')
			await delay(10)
			expect(mod.currentPrintingSelection()).toBeUndefined()
			expect(mod.resolveInputAllowance({})).toEqual({ perSideMm: 0, source: 'none' })
			events.push('empty-end')
		})
		const second = mod.withPrintingEvaluation({ values: values('pla') }, async () => {
			events.push('pla-start')
			expect(mod.currentPrintingSelection()?.material.id).toBe('pla')
			events.push('pla-end')
		})
		await Promise.all([first, second])
		expect(events).toEqual(['empty-start', 'empty-end', 'pla-start', 'pla-end'])
	})
})
