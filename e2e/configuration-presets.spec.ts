import { readFileSync } from 'node:fs'
import { type Page, expect, test } from '@playwright/test'

/**
 * Viewer configuration-presets regression: the Parameters toolbar loads a
 * v2 presets document, locks a field against preset writes (visible skip),
 * applies a preset with parents, saves the current settings as a named
 * preset, and optionally restores last-used values scoped to this file. The
 * CLI path never reads that viewer history.
 *
 * Fixture: `example/parameters/parameter-file-scopes.sculpt.ts`
 * (`rodDiameter` Decimal<10,30> default 18 caption Rod diameter,
 * `showBlock` boolean caption Show block, plus registered generation and
 * `gear-lib` module globals).
 */

const URL = '/module/parameters/parameter-file-scopes'

const rodControl = (page: Page) =>
	page.locator('.parameter').filter({
		has: page.locator('.parameter-header label', { hasText: /^Rod diameter$/ }),
	})

async function openFixture(page: Page) {
	await page.goto(URL)
	await page.waitForSelector('canvas', { timeout: 30_000 })
	await expect(rodControl(page).getByRole('spinbutton')).toBeVisible()
	await expect(rodControl(page).getByRole('spinbutton')).toHaveValue('18')
}

test.describe('viewer configuration presets', () => {
	test('remembers the sidebar width and parameter actions expansion', async ({ page }) => {
		await openFixture(page)
		const actions = page.getByRole('button', { name: 'Parameter actions' })
		const sidebar = page.locator('.parameters-panel')
		const gutter = page.getByRole('separator')
		await actions.click()

		const initialWidth = (await sidebar.boundingBox())!.width
		const handle = (await gutter.boundingBox())!
		const x = handle.x + handle.width / 2
		const y = handle.y + handle.height / 2
		await page.mouse.move(x, y)
		await page.mouse.down()
		await page.mouse.move(x - 160, y, { steps: 8 })
		await page.mouse.up()
		const resizedWidth = (await sidebar.boundingBox())!.width
		expect(resizedWidth).toBeGreaterThan(initialWidth + 50)

		await page.reload()
		await expect(actions).toHaveAttribute('aria-expanded', 'true')
		expect((await sidebar.boundingBox())!.width).toBeCloseTo(resizedWidth, 0)

		await page.getByText('Display', { exact: true }).first().click()
		await page.getByText('Parameters', { exact: true }).first().click()
		await expect(sidebar).toBeHidden()
		await page.getByText('Display', { exact: true }).first().click()
		await page.getByText('Parameters', { exact: true }).first().click()
		await expect(actions).toHaveAttribute('aria-expanded', 'true')
		expect((await sidebar.boundingBox())!.width).toBeCloseTo(resizedWidth, 0)
		await actions.click()
		await page.reload()
		await expect(actions).toHaveAttribute('aria-expanded', 'false')
	})

	test('applying a preset respects a locked field and lists the skip', async ({ page }) => {
		await openFixture(page)
		await rodControl(page).getByTestId('parameter-lock').click()
		await expect(page.getByTestId('preset-locks')).toContainText('1 locked')

		const presets =
			'version: 2\npresets:\n  base:\n    model:\n      rodDiameter: 20\n  big:\n    parents: [base]\n    model:\n      rodDiameter: 26\n      showBlock: true\n'
		await page.getByTestId('preset-file').setInputFiles({
			name: 'presets.yaml',
			mimeType: 'text/yaml',
			buffer: Buffer.from(presets),
		})
		const actions = page.getByRole('button', { name: 'Parameter actions' })
		await expect(page.getByTestId('preset-select')).toBeHidden()
		await expect(page.getByRole('searchbox', { name: 'Search parameters' })).toBeVisible()
		await actions.click()
		await expect(actions).toHaveAttribute('aria-expanded', 'true')
		await page
			.locator('.parameter-workspace-toolbar, .parameter-actions')
			.evaluateAll((elements) => {
				for (const element of elements) (element as HTMLElement).style.width = '300px'
			})
		const search = page.getByRole('searchbox', { name: 'Search parameters' })
		const picker = page.getByTestId('preset-select')
		const pickerBounds = await picker.boundingBox()
		const toolbarBounds = await page.locator('.parameter-actions').boundingBox()
		const restoreBounds = await page.getByTestId('preset-restore-last-used').boundingBox()
		expect((await search.boundingBox())!.width).toBeGreaterThan(120)
		expect(pickerBounds!.width).toBeGreaterThanOrEqual(112)
		expect(restoreBounds!.x + restoreBounds!.width).toBeLessThanOrEqual(
			toolbarBounds!.x + toolbarBounds!.width
		)
		await expect(picker).toHaveValue('')
		await expect(rodControl(page).getByRole('spinbutton')).toHaveValue('18')
		await page.getByTestId('preset-select').selectOption('big')

		// Locked Rod diameter keeps 18; unlocked Show block flips on.
		await expect(rodControl(page).getByRole('spinbutton')).toHaveValue('18')
		await expect(page.getByTestId('preset-skipped')).toContainText('model:rodDiameter')
		await expect(page.getByTestId('preset-skipped')).toContainText('26')
		await expect(page.locator('.parameter-preset-message')).toContainText('model:showBlock')
	})

	test('export dialog chooses a named preset for the exported mesh', async ({ page }) => {
		await openFixture(page)
		const presets = 'version: 2\npresets:\n  big:\n    model:\n      rodDiameter: 26\n'
		await page.getByTestId('preset-file').setInputFiles({
			name: 'presets.yaml',
			mimeType: 'text/yaml',
			buffer: Buffer.from(presets),
		})
		// Current defaults: radius 18/2 + 12/100 = 9.12 => box 18.24 cubed.
		await expect(page.locator('.export-stats')).toBeHidden()
		await page.getByText('Export', { exact: true }).first().click()
		await page.getByText('Export STL', { exact: true }).click()
		await expect(page.locator('.p-dialog')).toBeVisible()
		const volume = page
			.locator('.export-stats .stat-row')
			.filter({ hasText: 'Volume:' })
			.locator('.stat-value')
		await expect(volume).toHaveText('6068.404')
		const picker = page.getByTestId('export-preset-select')
		await expect(picker).toBeEnabled()
		await picker.selectOption('big')
		// Preset rodDiameter 26: radius 13 + 0.12 => box 26.24 cubed.
		await expect(volume).toHaveText('18067.227')
		await expect(page.getByText('Export applies preset "big"')).toBeVisible()
	})

	test('saving a preset downloads a named presets document', async ({ page }) => {
		await openFixture(page)
		// Set Rod diameter through the regular Load… flow (full scope default).
		await page.getByLabel('Parameter file', { exact: true }).setInputFiles({
			name: 'load.yaml',
			mimeType: 'text/yaml',
			buffer: Buffer.from('version: 2\nmodel:\n  rodDiameter: 22\n'),
		})
		await expect(rodControl(page).getByRole('spinbutton')).toHaveValue('22')

		await page.getByRole('button', { name: 'Parameter actions' }).click()
		const answers = ['mine', 'yaml']
		page.on('dialog', (dialog) => {
			void dialog.accept(answers.shift() ?? 'yaml')
		})
		const [download] = await Promise.all([
			page.waitForEvent('download'),
			page.getByTestId('preset-save').click(),
		])
		expect(download.suggestedFilename()).toBe('mine.presets.yaml')
		const text = readFileSync((await download.path())!, 'utf-8')
		expect(text).toContain('version: 2')
		expect(text).toContain('mine:')
		expect(text).toContain('rodDiameter: 22')
	})

	test('last-used restore brings back this file values after reload (opt-in)', async ({ page }) => {
		await openFixture(page)
		await page.getByRole('button', { name: 'Parameter actions' }).click()
		await page.getByTestId('preset-restore-last-used').click()
		await expect(page.getByTestId('preset-restore-last-used')).toHaveAttribute(
			'aria-pressed',
			'true'
		)
		await page.getByLabel('Parameter file', { exact: true }).setInputFiles({
			name: 'set.yaml',
			mimeType: 'text/yaml',
			buffer: Buffer.from('version: 2\nmodel:\n  rodDiameter: 24\n'),
		})
		await expect(rodControl(page).getByRole('spinbutton')).toHaveValue('24')
		await page.reload()
		await page.waitForSelector('canvas', { timeout: 30_000 })
		await expect(rodControl(page).getByRole('spinbutton')).toHaveValue('24', { timeout: 15_000 })
	})

	test('enabling Restore last-used after editing saves the current values', async ({ page }) => {
		await openFixture(page)
		// Edit with the opt-in still off…
		await page.getByLabel('Parameter file', { exact: true }).setInputFiles({
			name: 'edit.yaml',
			mimeType: 'text/yaml',
			buffer: Buffer.from('version: 2\nmodel:\n  rodDiameter: 24\n'),
		})
		await expect(rodControl(page).getByRole('spinbutton')).toHaveValue('24')
		// …then opt in. The toggle-on handler must snapshot the current
		// overrides immediately (no stored state exists yet).
		await page.getByRole('button', { name: 'Parameter actions' }).click()
		await page.getByTestId('preset-restore-last-used').click()
		await expect(page.getByTestId('preset-restore-last-used')).toHaveAttribute(
			'aria-pressed',
			'true'
		)
		await page.reload()
		await page.waitForSelector('canvas', { timeout: 30_000 })
		await expect(rodControl(page).getByRole('spinbutton')).toHaveValue('24', { timeout: 15_000 })
	})
})
