import { expect, test } from '@playwright/test'

async function controlValue(page: import('@playwright/test').Page, label: string) {
	const control = page.locator('.parameter').filter({
		has: page.locator('.parameter-header label', { hasText: new RegExp(`^${label}$`) }),
	})
	await expect(control).toBeVisible()
	const input = control.locator('input').first()
	return Number(await input.inputValue())
}

test('global captions and per-module derived/visibility values stay independent', async ({
	page,
}) => {
	await page.goto('/module/parameters/derived-globals')
	await page.waitForSelector('canvas', { timeout: 30_000 })
	await page.getByText('Global parameters', { exact: true }).click()

	// Captions are displayed, identifiers are not shown as labels.
	await expect(page.getByText('First width', { exact: true })).toBeVisible()
	await expect(page.getByText('Effective first', { exact: true })).toBeVisible()
	await expect(page.getByText('Second width', { exact: true })).toBeVisible()
	await expect(page.getByText('My tolerance', { exact: true })).toBeVisible()
	await expect(page.getByText('Surface tolerance', { exact: true })).toHaveCount(0)
	await expect(page.locator('.parameter-header label', { hasText: /^width$/ })).toHaveCount(0)

	// Same-named widths from different modules do not bleed: effective = first.width * 2 = 20.
	await expect(page.locator('.parameter', { hasText: 'Effective first' })).toContainText('20')
	expect(await controlValue(page, 'First width')).toBe(10)
	expect(await controlValue(page, 'Second width')).toBe(30)
})
