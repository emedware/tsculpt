import { readFileSync } from 'node:fs'
import { type Page, expect, test } from '@playwright/test'

/**
 * Viewer parameter-file regression: scope-selected save/load passes model and
 * registered module-global configs into decodeStoreParameters, validating
 * every bucket and applying only the selected one.
 *
 * Fixture: `example/parameters/parameter-file-scopes.sculpt.ts` declares two
 * model parameters, the built-in generation globals and a registered
 * `gear-lib` module global (`toothCount`, Integer 1..100).
 */

const URL = '/module/parameters/parameter-file-scopes'

const parameterControl = (page: Page, label: string) =>
	page.locator('.parameter').filter({
		has: page.locator('.parameter-header label', { hasText: new RegExp(`^${label}$`) }),
	})

const rodDiameterInput = (page: Page) =>
	parameterControl(page, 'Rod diameter').getByRole('spinbutton')

const toothCountInput = (page: Page) =>
	parameterControl(page, 'Tooth count').getByRole('spinbutton')

// Generation globals have no panel control, but `toothCount` proves the
// globals bucket was applied (all modules in the bucket apply together).
async function expandGlobals(page: Page) {
	await page.getByText('Global parameters', { exact: true }).click()
	await expect(toothCountInput(page)).toBeVisible()
}

async function openFixture(page: Page) {
	await page.goto(URL)
	await page.waitForSelector('canvas', { timeout: 30_000 })
	await expect(rodDiameterInput(page)).toBeVisible()
	await page.getByRole('button', { name: 'Parameter actions' }).click()
}

async function saveParameters(page: Page, scope: string) {
	await page.getByRole('button', { name: 'Save parameters', exact: true }).click()
	await page.getByTestId('parameter-save-scope').selectOption(scope)
	page.once('dialog', (dialog) => {
		void dialog.accept('yaml')
	})
	const [download] = await Promise.all([
		page.waitForEvent('download'),
		page.getByTestId('parameter-save').click(),
	])
	const path = await download.path()
	expect(path).toBeTruthy()
	return {
		filename: download.suggestedFilename(),
		text: readFileSync(path!, 'utf8'),
	}
}

async function loadParameters(page: Page, scope: string, filename: string, text: string) {
	await page.getByRole('button', { name: 'Load parameters', exact: true }).click()
	await page.getByTestId('parameter-load-scope').selectOption(scope)
	const [chooser] = await Promise.all([
		page.waitForEvent('filechooser'),
		page.getByTestId('parameter-load').click(),
	])
	await chooser.setFiles({ name: filename, mimeType: 'text/yaml', buffer: Buffer.from(text) })
}

test.describe('parameter-file viewer scopes with structured globals', () => {
	test('save scope selectors write only the selected bucket', async ({ page }) => {
		await openFixture(page)
		await page.getByText('Global parameters', { exact: true }).click()
		await expect(
			page.locator('.parameter-header label', { hasText: /^Tooth count$/ })
		).toBeVisible()
		await page.getByRole('button', { name: 'Save parameters', exact: true }).click()
		await expect(page.getByTestId('parameter-save-scope').locator('option')).toHaveText([
			'Full',
			'Model',
			'Globals',
		])
		await page.getByRole('button', { name: 'Load parameters', exact: true }).click()
		await expect(page.getByTestId('parameter-load-scope').locator('option')).toHaveText([
			'Full',
			'Model',
			'Globals',
		])

		const full = await saveParameters(page, 'full')
		expect(full.filename).toBe('parameters.yaml')
		expect(full.text).toContain('version: 2')
		expect(full.text).toContain('rodDiameter: 18')
		expect(full.text).toContain('showBlock: false')
		expect(full.text).toContain('globals:')
		expect(full.text).toContain('tsculpt/generation:')
		expect(full.text).toContain('grain: 0.5')
		expect(full.text).toContain('gear-lib:')
		expect(full.text).toContain('toothCount: 12')

		const model = await saveParameters(page, 'model')
		expect(model.filename).toBe('model.yaml')
		expect(model.text).toContain('rodDiameter: 18')
		expect(model.text).not.toContain('globals:')
		expect(model.text).not.toContain('gear-lib:')

		const globals = await saveParameters(page, 'globals')
		expect(globals.filename).toBe('globals.yaml')
		expect(globals.text).toContain('globals:')
		expect(globals.text).toContain('grain: 0.5')
		expect(globals.text).toContain('gear-lib:')
		expect(globals.text).toContain('toothCount: 12')
		expect(globals.text).not.toContain('rodDiameter:')
	})

	test('load scope selectors apply only the selected bucket and validate every bucket', async ({
		page,
	}) => {
		await openFixture(page)

		const modelDoc =
			'version: 2\nmodel:\n  rodDiameter: 22\n  showBlock: true\nglobals:\n  tsculpt/generation:\n    grain: 0.25\n  gear-lib:\n    toothCount: 20\n'
		await loadParameters(page, 'model', 'model-scope.yaml', modelDoc)
		await expect(rodDiameterInput(page)).toHaveValue('22')
		expect((await saveParameters(page, 'model')).text).toContain('showBlock: true')
		expect((await saveParameters(page, 'globals')).text).toContain('toothCount: 12')
		expect((await saveParameters(page, 'globals')).text).toContain('grain: 0.5')

		const globalsDoc =
			'version: 2\nmodel:\n  rodDiameter: 24\nglobals:\n  tsculpt/generation:\n    grain: 0.1\n  gear-lib:\n    toothCount: 30\n'
		await loadParameters(page, 'globals', 'globals-scope.yaml', globalsDoc)
		// Loads apply asynchronously; wait for the global fields themselves
		// before saving so a slow worker cannot race the assertion.
		await expandGlobals(page)
		await expect(toothCountInput(page)).toHaveValue('30')
		expect((await saveParameters(page, 'globals')).text).toContain('grain: 0.1')
		expect((await saveParameters(page, 'globals')).text).toContain('toothCount: 30')
		expect((await saveParameters(page, 'model')).text).toContain('rodDiameter: 22')

		const fullDoc =
			'version: 2\nmodel:\n  rodDiameter: 28\n  showBlock: false\nglobals:\n  tsculpt/generation:\n    grain: 0.3\n  gear-lib:\n    toothCount: 50\n'
		await loadParameters(page, 'full', 'full-scope.yaml', fullDoc)
		await expect(rodDiameterInput(page)).toHaveValue('28')
		await expect(toothCountInput(page)).toHaveValue('50')
		const full = await saveParameters(page, 'full')
		expect(full.text).toContain('rodDiameter: 28')
		expect(full.text).toContain('showBlock: false')
		expect(full.text).toContain('grain: 0.3')
		expect(full.text).toContain('toothCount: 50')
	})

	test('invalid model and global documents are rejected without emitting updates', async ({
		page,
	}) => {
		await openFixture(page)
		const baselineDoc =
			'version: 2\nmodel:\n  rodDiameter: 22\n  showBlock: true\nglobals:\n  tsculpt/generation:\n    grain: 0.25\n  gear-lib:\n    toothCount: 20\n'
		await loadParameters(page, 'full', 'baseline.yaml', baselineDoc)
		await expect(rodDiameterInput(page)).toHaveValue('22')
		await expandGlobals(page)
		await expect(toothCountInput(page)).toHaveValue('20')
		const baselineSaved = await saveParameters(page, 'full')

		const invalidDocuments: [string, string, string][] = [
			[
				'bad-model-min.yaml',
				'version: 2\nmodel:\n  rodDiameter: 5\n',
				'below the declared minimum',
			],
			['bad-model-type.yaml', "version: 2\nmodel:\n  rodDiameter: 'wide'\n", 'must be a number'],
			[
				'bad-generation.yaml',
				'version: 2\nglobals:\n  tsculpt/generation:\n    grain: 1000\n',
				'exceeds the declared maximum',
			],
			[
				'bad-global-field.yaml',
				'version: 2\nglobals:\n  gear-lib:\n    nope: 1\n',
				'unknown global field "nope"',
			],
			[
				'bad-global-type.yaml',
				"version: 2\nglobals:\n  gear-lib:\n    toothCount: 'many'\n",
				'globals.gear-lib.toothCount',
			],
			[
				'bad-global-module.yaml',
				'version: 2\nglobals:\n  nope-lib:\n    toothCount: 12\n',
				'unknown global module "nope-lib"',
			],
			['legacy.yaml', 'version: 1\nmodel:\n  rodDiameter: 22\n', 'incompatible version'],
		]
		for (const [filename, text, expectedFragment] of invalidDocuments) {
			await loadParameters(page, 'full', filename, text)
			const alert = page.locator('.parameter-validation-errors').first()
			await expect(alert).toBeVisible()
			await expect(alert).toContainText(filename)
			await expect(alert).toContainText(expectedFragment)
			await expect(rodDiameterInput(page)).toHaveValue('22')
		}

		const after = await saveParameters(page, 'full')
		expect(after.text).toBe(baselineSaved.text)
		expect(after.text).not.toContain('nope')
		expect(after.text).not.toContain('many')
	})
})
