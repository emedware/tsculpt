import { describe, expect, it } from 'vitest'
import {
	numericDeclarationProblem,
	numericStep,
	parseNumericField,
	resolveNumericBound,
	sanitizeNumericValue,
	validateNumericValue,
} from './numeric-parameter'

describe('validateNumericValue', () => {
	it('accepts in-range integers and rejects fractional/out-of-range edits', () => {
		const bounds = { kind: 'Integer' as const, min: 4, max: 24 }
		expect(validateNumericValue(12, bounds)).toEqual({ ok: true, value: 12 })
		expect(validateNumericValue(4, bounds).ok).toBe(true)
		expect(validateNumericValue(24, bounds).ok).toBe(true)
		expect(validateNumericValue(12.5, bounds)).toEqual({ ok: false, reason: 'not-integer' })
		expect(validateNumericValue(3, bounds)).toEqual({ ok: false, reason: 'out-of-range' })
		expect(validateNumericValue(25, bounds)).toEqual({ ok: false, reason: 'out-of-range' })
	})

	it('preserves fractional decimals without rounding', () => {
		const bounds = { kind: 'Decimal' as const, min: 2, max: 20 }
		expect(validateNumericValue(8.25, bounds)).toEqual({ ok: true, value: 8.25 })
		expect(validateNumericValue(2.99, bounds).ok).toBe(true)
	})

	it('rejects empty, partial and non-finite edits', () => {
		const bounds = { kind: 'Decimal' as const }
		for (const raw of ['', null, undefined, Number.NaN, Number.POSITIVE_INFINITY, 'abc'])
			expect(validateNumericValue(raw, bounds).ok).toBe(false)
		expect(parseNumericField('')).toBeNull()
		expect(parseNumericField('-')).toBeNull()
		expect(parseNumericField('1e')).toBeNull()
		expect(parseNumericField(' 8.5 ')).toBe(8.5)
	})
})

describe('sanitizeNumericValue (slider positions)', () => {
	it('rounds and clamps integer slider values anywhere in range', () => {
		const bounds = { kind: 'Integer' as const, min: 4, max: 24 }
		expect(sanitizeNumericValue(12.6, bounds)).toBe(13)
		expect(sanitizeNumericValue(0, bounds)).toBe(4)
		expect(sanitizeNumericValue(999, bounds)).toBe(24)
		expect(sanitizeNumericValue(Number.NaN, bounds)).toBeNull()
	})

	it('keeps fractional decimal slider values', () => {
		expect(sanitizeNumericValue(Number.NaN, { kind: 'Decimal', min: 2, max: 20 })).toBeNull()
		expect(sanitizeNumericValue(8.25, { kind: 'Decimal', min: 2, max: 20 })).toBe(8.25)
	})

	it('steps integers by 1 and decimals fractionally', () => {
		expect(numericStep('Integer')).toBe(1)
		expect(numericStep('Decimal')).toBeLessThan(1)
	})
})

describe('resolveNumericBound (slider bound guard)', () => {
	it('passes finite bounds through and collapses unresolved/non-finite args to unbounded', () => {
		expect(resolveNumericBound(4, Number.NEGATIVE_INFINITY)).toBe(4)
		expect(resolveNumericBound(0, Number.NEGATIVE_INFINITY)).toBe(0)
		for (const raw of [{ raw: 'MAX' }, null, undefined, Number.POSITIVE_INFINITY, 'x', Number.NaN])
			expect(resolveNumericBound(raw, Number.POSITIVE_INFINITY)).toBe(Number.POSITIVE_INFINITY)
	})
})

describe('numericDeclarationProblem', () => {
	it('accepts consistent declarations', () => {
		expect(numericDeclarationProblem('Integer', [4, 24], 12)).toBeNull()
		expect(numericDeclarationProblem('Decimal', [2, 20], 8)).toBeNull()
	})

	it('accepts infinite/null sides as unbounded but flags raw bounds', () => {
		expect(numericDeclarationProblem('Decimal', [0, Number.POSITIVE_INFINITY], 5)).toBeNull()
		expect(numericDeclarationProblem('Decimal', [Number.NEGATIVE_INFINITY, 10], 5)).toBeNull()
		// null is what JSON round-tripping makes of an Infinity bound.
		expect(numericDeclarationProblem('Decimal', [0, null], 5)).toBeNull()
		expect(numericDeclarationProblem('Decimal', [0, { raw: 'MAX' }], 5)).toContain('max')
	})

	it('names the problem for invalid declarations', () => {
		expect(numericDeclarationProblem('Integer', [24, 4], 12)).toContain('greater')
		expect(numericDeclarationProblem('Integer', [4, 24], 30)).toContain('not admissible')
		expect(numericDeclarationProblem('Integer', [4, 24], 12.5)).toContain('not-integer')
		expect(numericDeclarationProblem('Decimal', undefined, 8)).toContain('missing')
		expect(numericDeclarationProblem('Decimal', [2, Number.NaN], 8)).toContain('finite')
	})
})
