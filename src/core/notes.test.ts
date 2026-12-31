import { describe, expect, it } from 'vitest'
import {
	assert,
	attachErrorDiagnostics,
	error,
	errorDiagnostics,
	info,
	mergeNotes,
	normalizeNoteMarkdown,
	recordAutomaticDiagnostic,
	warn,
	withDiagnostics,
} from './diagnostics'

describe('model diagnostic tags', () => {
	it('records interpolated tagged findings with their severities in order', async () => {
		const outcome = await withDiagnostics(async () => {
			await Promise.resolve()
			info`info ${1 + 1}`
			warn`warn ${'value'}`
			error`error ${true}`
			return 'value'
		})
		expect(outcome.value).toBe('value')
		expect(outcome.diagnostics.map((entry) => [entry.severity, entry.message])).toEqual([
			['info', 'info 2'],
			['warning', 'warn value'],
			['error', 'error true'],
		])
	})

	it('makes assert(condition) conditional and truthy assertions no-ops', async () => {
		let evaluated = 0
		const outcome = await withDiagnostics(async () => {
			assert(true).info`unused info`
			assert(true).warn`unused warn`
			assert(true).error`unused error`
			assert(false).info`conditional info ${2}`
			assert(false).warn`conditional warn`
			assert(false).error`conditional error ${(() => {
				evaluated++
				return 'side effect'
			})()}`
			return 'ok'
		})
		expect(evaluated).toBe(1)
		expect(outcome.diagnostics.map((entry) => [entry.severity, entry.message])).toEqual([
			['info', 'conditional info 2'],
			['warning', 'conditional warn'],
			['error', 'conditional error side effect'],
		])
	})

	it('is harmless outside a managed evaluation and transports automatic findings', async () => {
		expect(info`outside ${2 + 2}`).toBe('outside 4')
		const outcome = await withDiagnostics(async () => {
			recordAutomaticDiagnostic('warn', {
				severity: 'error',
				code: 'auto-code',
				source: 'auto-source',
				message: 'downgraded automatic finding',
			})
			recordAutomaticDiagnostic('silent', {
				severity: 'warning',
				code: 'silent-code',
				source: 'auto-source',
				message: 'hidden',
			})
		})
		expect(outcome.diagnostics.map((entry) => [entry.severity, entry.message])).toEqual([
			['warning', 'downgraded automatic finding'],
		])

		let thrown: unknown
		try {
			await withDiagnostics(async () => {
				error`failure finding`
				throw new Error('boom')
			})
		} catch (error) {
			thrown = error
		}
		expect((thrown as Error).message).toBe('boom')
		expect(errorDiagnostics(thrown).map((entry) => entry.message)).toEqual(['failure finding'])
		const wrapped = attachErrorDiagnostics(thrown, [
			{
				severity: 'info',
				code: 'model-info',
				source: 'info',
				message: 'extra',
			},
		]) as Error
		expect(errorDiagnostics(wrapped).map((entry) => entry.message)).toEqual([
			'failure finding',
			'extra',
		])
	})
})

describe('JSDoc note display helpers', () => {
	it('normalizes indentation and trims outer whitespace without changing internal indentation', () => {
		expect(normalizeNoteMarkdown('  \r\n    # H\r\n\r\n      code\r\n    tail\r\n')).toBe(
			'# H\n\n  code\ntail'
		)
		expect(normalizeNoteMarkdown('   \n\t\n')).toBe('')
	})

	it('merges global notes first and dedupes normalized entries', () => {
		expect(mergeNotes(['  Global\n'], ['Model', 'Global'], ['  Model '])).toEqual([
			'Global',
			'Model',
		])
	})
})
