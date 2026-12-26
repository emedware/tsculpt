import { type Page, expect, test } from '@playwright/test'

/**
 * Parameter slider commit regression.
 *
 * A drag commits on PrimeVue's `slideend`, but track clicks and keyboard
 * changes emit only `change` (no `slideend`). Those interactions must still
 * commit the value to the parent so the geometry re-renders.
 *
 * Fixture: `example/coat-rack.sculpt.ts`'s default `hangerHub` export takes a
 * `Socket depth` Decimal parameter; changing it changes the bounding-box
 * dimensions shown in the Status panel, which is observable in the UI.
 */

async function readDimensions(page: Page): Promise<string> {
	const row = page.locator('.statistics-table tr', { hasText: 'dimensions' })
	await expect(row).toHaveCount(1)
	return ((await row.locator('td').textContent()) ?? '').trim()
}

const socketDepthControl = (page: Page) => page.locator('.parameter', { hasText: 'Socket depth' })

test.describe('parameter slider commits', () => {
	test.beforeEach(async ({ page }) => {
		await page.goto('/module/coat-rack')
		await page.waitForSelector('canvas', { timeout: 30_000 })
		// Status content is rendered (v-show) but starts collapsed; expand it.
		const table = page.locator('.statistics-table')
		if (!(await table.isVisible())) {
			await page.getByText('Status', { exact: true }).click()
		}
		await expect(table).toBeVisible()
		await expect(page.locator('.statistics-table tr', { hasText: 'dimensions' })).toHaveCount(1)
		await expect(socketDepthControl(page).locator('[role="slider"]')).toBeVisible()
	})

	test('keyboard change commits and re-renders the mesh', async ({ page }) => {
		const before = await readDimensions(page)
		const handle = socketDepthControl(page).locator('[role="slider"]')
		await handle.focus()
		await page.keyboard.press('ArrowRight')
		await expect.poll(() => readDimensions(page), { timeout: 15_000 }).not.toBe(before)
	})

	test('track click commits and re-renders the mesh', async ({ page }) => {
		const before = await readDimensions(page)
		const slider = socketDepthControl(page).locator('.p-slider')
		const box = await slider.boundingBox()
		expect(box).not.toBeNull()
		// Click the track away from the handle (which starts at 50% for 25 of 20–30).
		await page.mouse.click(box!.x + box!.width * 0.2, box!.y + box!.height / 2)
		await expect.poll(() => readDimensions(page), { timeout: 15_000 }).not.toBe(before)
	})

	test('drag still commits on release', async ({ page }) => {
		const before = await readDimensions(page)
		const slider = socketDepthControl(page).locator('.p-slider')
		const box = await slider.boundingBox()
		expect(box).not.toBeNull()
		const y = box!.y + box!.height / 2
		await page.mouse.move(box!.x + box!.width * 0.5, y)
		await page.mouse.down()
		await page.mouse.move(box!.x + box!.width * 0.7, y, { steps: 5 })
		await page.mouse.up()
		await expect.poll(() => readDimensions(page), { timeout: 15_000 }).not.toBe(before)
	})
})
