import { readFileSync } from 'node:fs'
import { type Page, expect, test } from '@playwright/test'

/**
 * Viewer parameter-file regression (add-parameter-files): the Parameters
 * component wires scope-selected save/load and passes the model, library and
 * generation configs into decodeStoreParameters. Removing any of that wiring
 * would let an invalid document through or apply other buckets.
 *
 * Fixture: `example/parameters/parameter-file-scopes.sculpt.ts` declares a
 * model parameter pair, the default generation bucket (`grain` etc.) and a
 * `gear-lib` library descriptor (`Tooth count`, Integer 1..100).
 */

const URL = '/module/parameters/parameter-file-scopes'

const parameterControl = (page: Page, label: string) =>
	page.locator('.parameter').filter({
		has: page.locator('.parameter-header label', { hasText: new RegExp(`^${label}$`) }),
	})

const rodDiameterInput = (page: Page) =>
	parameterControl(page, 'Rod diameter').getByRole('spinbutton')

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

test.describe('parameter-file viewer scopes', () => {
	test('save scope selectors write only the selected bucket', async ({ page }) => {
		await openFixture(page)
		await page.getByRole('button', { name: 'Save parameters', exact: true }).click()
		await expect(page.getByTestId('parameter-save-scope').locator('option')).toHaveText([
			'Full',
			'Model',
			'Generation',
			'Libraries',
		])
		await page.getByRole('button', { name: 'Load parameters', exact: true }).click()
		await expect(page.getByTestId('parameter-load-scope').locator('option')).toHaveText([
			'Full',
			'Model',
			'Generation',
			'Libraries',
		])

		const full = await saveParameters(page, 'full')
		expect(full.filename).toBe('parameters.yaml')
		expect(full.text).toContain('version: 1')
		expect(full.text).toContain('model:')
		expect(full.text).toContain('Rod diameter: 18')
		expect(full.text).toContain('Show block: false')
		expect(full.text).toContain('generation:')
		expect(full.text).toContain('grain: 0.5')
		expect(full.text).toContain('libraries:')
		expect(full.text).toContain('gear-lib:')
		expect(full.text).toContain('Tooth count: 12')

		const model = await saveParameters(page, 'model')
		expect(model.filename).toBe('model.yaml')
		expect(model.text).toContain('model:')
		expect(model.text).toContain('Rod diameter: 18')
		expect(model.text).not.toContain('generation:')
		expect(model.text).not.toContain('libraries:')

		const generation = await saveParameters(page, 'generation')
		expect(generation.filename).toBe('generation.yaml')
		expect(generation.text).toContain('generation:')
		expect(generation.text).toContain('grain: 0.5')
		expect(generation.text).not.toContain('model:')
		expect(generation.text).not.toContain('libraries:')

		const libraries = await saveParameters(page, 'libraries')
		expect(libraries.filename).toBe('libraries.yaml')
		expect(libraries.text).toContain('libraries:')
		expect(libraries.text).toContain('gear-lib:')
		expect(libraries.text).toContain('Tooth count: 12')
		expect(libraries.text).not.toContain('model:')
		expect(libraries.text).not.toContain('generation:')
	})

	test('load scope selectors apply only the selected bucket and validate every bucket', async ({
		page,
	}) => {
		await openFixture(page)

		const modelDoc =
			'version: 1\nmodel:\n  Rod diameter: 22\n  Show block: true\ngeneration:\n  grain: 0.25\nlibraries:\n  gear-lib:\n    Tooth count: 20\n'
		await loadParameters(page, 'model', 'model-scope.yaml', modelDoc)
		await expect(rodDiameterInput(page)).toHaveValue('22')
		expect((await saveParameters(page, 'model')).text).toContain('Show block: true')
		expect((await saveParameters(page, 'generation')).text).toContain('grain: 0.5')
		expect((await saveParameters(page, 'libraries')).text).toContain('Tooth count: 12')

		const generationDoc =
			'version: 1\nmodel:\n  Rod diameter: 24\ngeneration:\n  grain: 0.1\nlibraries:\n  gear-lib:\n    Tooth count: 30\n'
		await loadParameters(page, 'generation', 'generation-scope.yaml', generationDoc)
		expect((await saveParameters(page, 'generation')).text).toContain('grain: 0.1')
		expect((await saveParameters(page, 'model')).text).toContain('Rod diameter: 22')
		expect((await saveParameters(page, 'libraries')).text).toContain('Tooth count: 12')

		const librariesDoc =
			'version: 1\nmodel:\n  Rod diameter: 26\ngeneration:\n  grain: 0.2\nlibraries:\n  gear-lib:\n    Tooth count: 40\n'
		await loadParameters(page, 'libraries', 'libraries-scope.yaml', librariesDoc)
		expect((await saveParameters(page, 'libraries')).text).toContain('Tooth count: 40')
		expect((await saveParameters(page, 'model')).text).toContain('Rod diameter: 22')
		expect((await saveParameters(page, 'generation')).text).toContain('grain: 0.1')

		const fullDoc =
			'version: 1\nmodel:\n  Rod diameter: 28\n  Show block: false\ngeneration:\n  grain: 0.3\nlibraries:\n  gear-lib:\n    Tooth count: 50\n'
		await loadParameters(page, 'full', 'full-scope.yaml', fullDoc)
		await expect(rodDiameterInput(page)).toHaveValue('28')
		const full = await saveParameters(page, 'full')
		expect(full.text).toContain('Rod diameter: 28')
		expect(full.text).toContain('Show block: false')
		expect(full.text).toContain('grain: 0.3')
		expect(full.text).toContain('Tooth count: 50')
	})
	test('invalid model, generation and library documents are rejected without emitting updates', async ({
		page,
	}) => {
		await openFixture(page)
		const baselineDoc =
			'version: 1\nmodel:\n  Rod diameter: 22\n  Show block: true\ngeneration:\n  grain: 0.25\nlibraries:\n  gear-lib:\n    Tooth count: 20\n'
		await loadParameters(page, 'full', 'baseline.yaml', baselineDoc)
		await expect(rodDiameterInput(page)).toHaveValue('22')
		const baselineSaved = await saveParameters(page, 'full')

		const invalidDocuments: [string, string, string][] = [
			[
				'bad-model-min.yaml',
				'version: 1\nmodel:\n  Rod diameter: 5\n',
				'below the declared minimum',
			],
			['bad-model-type.yaml', "version: 1\nmodel:\n  Rod diameter: 'wide'\n", 'must be a number'],
			[
				'bad-generation.yaml',
				'version: 1\ngeneration:\n  grain: 1000\n',
				'exceeds the declared maximum',
			],
			[
				'bad-library-label.yaml',
				'version: 1\nlibraries:\n  gear-lib:\n    Nope: 1\n',
				'unknown library parameter "Nope"',
			],
			[
				'bad-library-type.yaml',
				"version: 1\nlibraries:\n  gear-lib:\n    Tooth count: 'many'\n",
				'libraries.gear-lib.Tooth count',
			],
			[
				'bad-library-package.yaml',
				'version: 1\nlibraries:\n  nope-lib:\n    Tooth count: 12\n',
				'unknown library "nope-lib"',
			],
		]
		for (const [filename, text, expectedFragment] of invalidDocuments) {
			await loadParameters(page, 'full', filename, text)
			const alert = page.locator('.parameter-validation-errors').first()
			await expect(alert).toBeVisible()
			await expect(alert).toContainText(filename)
			await expect(alert).toContainText(expectedFragment)
			// The prior parameters remain untouched (no update:parameters emission).
			await expect(rodDiameterInput(page)).toHaveValue('22')
		}

		const after = await saveParameters(page, 'full')
		expect(after.text).toBe(baselineSaved.text)
		expect(after.text).not.toContain('Nope')
		expect(after.text).not.toContain('nope-lib')
		expect(after.text).not.toContain('many')
	})
})
