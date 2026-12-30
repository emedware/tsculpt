import { describe, expect, it } from 'vitest'
import {
	attachErrorNotes,
	currentNotes,
	errorNotes,
	mergeNotes,
	normalizeNoteMarkdown,
	note,
	withDiagnostics,
} from './diagnostics'

describe('model notes', () => {
	it('is harmless outside a managed evaluation and returns normalized Markdown', () => {
		const rendered = note`  # Title

    Body ${2 + 2}  `
		expect(rendered).toBe('# Title\n\n  Body 4')
		expect(currentNotes()).toEqual([])
	})

	it('normalizes indentation and trims outer whitespace without changing internal indentation', () => {
		expect(normalizeNoteMarkdown('  \r\n    # H\r\n\r\n      code\r\n    tail\r\n')).toBe(
			'# H\n\n  code\ntail'
		)
		expect(normalizeNoteMarkdown('   \n\t\n')).toBe('')
	})

	it('collects interpolated notes in order, ignores empty notes and dedupes normalized duplicates', async () => {
		const outcome = await withDiagnostics(async () => {
			note`  First ${1}  `
			note``
			note`   `
			note`
				First 1
			`
			note`Second ${'two'}`
			return 'value'
		})
		expect(outcome.value).toBe('value')
		expect(outcome.notes).toEqual(['First 1', 'Second two'])
		expect(outcome.diagnostics).toEqual([])
	})

	it('collects deferred notes under the owning evaluation and attaches them to failures', async () => {
		const deferred = await withDiagnostics(async () => {
			await Promise.resolve()
			note`deferred note`
		})
		expect(deferred.notes).toEqual(['deferred note'])

		let thrown: unknown
		try {
			await withDiagnostics(async () => {
				note`before failure`
				throw new Error('boom')
			})
		} catch (error) {
			thrown = error
		}
		expect((thrown as Error).message).toBe('boom')
		expect(errorNotes(thrown)).toEqual(['before failure'])

		const merged = attachErrorNotes(thrown, ['before failure', 'extra']) as Error
		expect(errorNotes(merged)).toEqual(['before failure', 'extra'])
	})

	it('keeps notes and diagnostics together when a model throws a primitive', async () => {
		let thrown: unknown
		try {
			await withDiagnostics(async () => {
				note`primitive note`
				throw 'primitive failure'
			})
		} catch (error) {
			thrown = error
		}
		expect(thrown).toBeInstanceOf(Error)
		expect((thrown as Error).message).toBe('primitive failure')
		expect(errorNotes(thrown)).toEqual(['primitive note'])
	})

	it('merges global notes first and dedupes normalized entries', () => {
		expect(mergeNotes(['  Global\n'], ['Model', 'Global'], ['  Model '])).toEqual([
			'Global',
			'Model',
		])
	})
})
