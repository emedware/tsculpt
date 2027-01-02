import { type Page, expect, test } from '@playwright/test'

async function openExport(page: Page) {
	await page.getByText('Export', { exact: true }).first().click()
	await page.getByText('Export STL', { exact: true }).click()
	await expect(page.locator('.p-dialog')).toBeVisible()
}

test.describe('viewer export diagnostic gating', () => {
	test('allows export with only warning findings', async ({ page }) => {
		await page.goto('/module/export-diagnostics-fixture#warning')
		await expect(page.locator('canvas')).toBeVisible({ timeout: 30_000 })
		await expect(page.locator('.status-header .status-badge-warning')).toContainText('1')
		await openExport(page)
		const [download] = await Promise.all([
			page.waitForEvent('download'),
			page.getByRole('button', { name: 'Export' }).last().click({ timeout: 60_000 }),
		])
		expect(await download.path()).toBeTruthy()
	})

	test('blocks export on a recoverable preview error while keeping geometry and Status visible', async ({
		page,
	}) => {
		await page.goto('/module/export-diagnostics-fixture#recoverable')
		await expect(page.locator('canvas')).toBeVisible({ timeout: 30_000 })
		await expect(page.locator('.status-header .status-badge-error')).toContainText('1')
		await expect(page.locator('.status-header .status-badge-warning')).toContainText('1')
		await openExport(page)
		const noDownload = page.waitForEvent('download', { timeout: 1500 }).catch(() => null)
		await page.getByRole('button', { name: 'Export' }).last().click({ timeout: 60_000 })
		// Await the blocked-export error before consuming the no-download
		// window: under load the final-grain render can outlast the window,
		// while a wrongful download never produces the error element.
		await expect(page.getByTestId('export-error')).toContainText('export recoverable error')
		expect(await noDownload).toBeNull()
		await expect(page.locator('.parameters-panel').getByTestId('model-diagnostics')).toContainText(
			'export recoverable error'
		)
	})

	test('blocks export when final-grain rendering introduces an error not present in preview', async ({
		page,
	}) => {
		await page.addInitScript(() => {
			try {
				localStorage.setItem(
					'parameter-quality-profiles',
					JSON.stringify({ preview: { grain: 0.5 }, final: { grain: 0.1 } })
				)
			} catch {
				// Storage can be unavailable on the initial about:blank document.
			}
		})
		await page.goto('/module/export-diagnostics-fixture#finalGrain')
		await expect(page.locator('canvas')).toBeVisible({ timeout: 30_000 })
		await expect(page.locator('.status-header .status-badge-error')).toHaveCount(0)
		await openExport(page)
		const noDownload = page.waitForEvent('download', { timeout: 1500 }).catch(() => null)
		await page.getByRole('button', { name: 'Export' }).last().click({ timeout: 60_000 })
		await expect(page.getByTestId('export-error')).toContainText('too fine for export')
		expect(await noDownload).toBeNull()
		await expect(page.locator('.parameters-panel').getByTestId('model-diagnostics')).toContainText(
			'too fine for export'
		)
	})

	test('blocks export when a cached computation only replays its error on reuse', async ({
		page,
	}) => {
		await page.goto('/module/export-diagnostics-fixture#cached')
		await expect(page.locator('canvas')).toBeVisible({ timeout: 30_000 })
		await expect(page.locator('.status-header .status-badge-error')).toContainText('1')
		await openExport(page)
		const noDownload = page.waitForEvent('download', { timeout: 1500 }).catch(() => null)
		await page.getByRole('button', { name: 'Export' }).last().click({ timeout: 60_000 })
		await expect(page.getByTestId('export-error')).toContainText('cached export error')
		expect(await noDownload).toBeNull()
		await expect(page.locator('.parameters-panel').getByTestId('model-diagnostics')).toContainText(
			'cached export error'
		)
	})

	test('blocks export from module-initialization error findings on later renders', async ({
		page,
	}) => {
		await page.goto('/module/export-init-diagnostics-fixture')
		await expect(page.locator('canvas')).toBeVisible({ timeout: 30_000 })
		await expect(page.locator('.status-header .status-badge-error')).toContainText('1')
		await openExport(page)
		const noDownload = page.waitForEvent('download', { timeout: 1500 }).catch(() => null)
		await page.getByRole('button', { name: 'Export' }).last().click({ timeout: 60_000 })
		await expect(page.getByTestId('export-error')).toContainText('module init export error')
		expect(await noDownload).toBeNull()
		await expect(page.locator('.parameters-panel').getByTestId('model-diagnostics')).toContainText(
			'module init export error'
		)
	})

	test('blocks export when a final-grain render throws with an attached diagnostic', async ({
		page,
	}) => {
		await page.addInitScript(() => {
			try {
				localStorage.setItem(
					'parameter-quality-profiles',
					JSON.stringify({ preview: { grain: 0.5 }, final: { grain: 0.1 } })
				)
			} catch {
				// Storage can be unavailable on the initial about:blank document.
			}
		})
		await page.goto('/module/export-diagnostics-fixture#finalThrow')
		await expect(page.locator('canvas')).toBeVisible({ timeout: 30_000 })
		await expect(page.locator('.status-header .status-badge-error')).toHaveCount(0)
		await openExport(page)
		const noDownload = page.waitForEvent('download', { timeout: 1500 }).catch(() => null)
		await page.getByRole('button', { name: 'Export' }).last().click({ timeout: 60_000 })
		await expect(page.getByTestId('export-error')).toContainText('export failure')
		expect(await noDownload).toBeNull()
		await expect(page.locator('.parameters-panel').getByTestId('model-diagnostics')).toContainText(
			'export failure'
		)
	})

	test('blocks export when a selected preset introduces an error', async ({ page }) => {
		await page.goto('/module/export-diagnostics-fixture#preset')
		await expect(page.locator('canvas')).toBeVisible({ timeout: 30_000 })
		await page.getByTestId('preset-file').setInputFiles({
			name: 'presets.yaml',
			mimeType: 'text/yaml',
			buffer: Buffer.from('version: 2\npresets:\n  bad:\n    model:\n      fail: true\n'),
		})
		await openExport(page)
		await page.getByTestId('export-preset-select').selectOption('bad')
		await expect(page.getByTestId('export-error')).toContainText('preset requested failure')
		const noDownload = page.waitForEvent('download', { timeout: 1500 }).catch(() => null)
		await page.getByRole('button', { name: 'Export' }).last().click({ timeout: 60_000 })
		expect(await noDownload).toBeNull()
		await expect(page.getByTestId('export-error')).toContainText('preset requested failure')
		await expect(page.locator('.parameters-panel').getByTestId('model-diagnostics')).toContainText(
			'preset requested failure'
		)
	})
})
