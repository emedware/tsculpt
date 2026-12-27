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

/**
 * Select a parameter block by its exact label. Plain `hasText` is a
 * case-insensitive substring match over the whole block, so a hint that
 * mentions another control's label (for example "minimum edge length" in the
 * maximum edge length hint) would otherwise match two parameters.
 */
const parameterControl = (page: Page, label: string) =>
	page.locator('.parameter').filter({
		has: page.locator('.parameter-header label', { hasText: new RegExp(`^${label}$`) }),
	})

const socketDepthControl = (page: Page) => parameterControl(page, 'Socket depth')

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

test('model and global parameters expand and reset independently', async ({ page }) => {
	await page.goto('/module/coat-rack')
	const depth = socketDepthControl(page).getByRole('slider')
	const grain = page.locator('.parameter', { hasText: 'Grain' }).getByRole('slider')
	await expect(depth).toBeVisible()
	await expect(grain).toBeHidden()
	await page.getByText('Global parameters', { exact: true }).click()
	await expect(grain).toBeVisible()
	await depth.press('ArrowRight')
	await grain.press('ArrowRight')
	const resetModel = page.getByLabel('Reset model parameters to defaults', { exact: true })
	const resetGlobals = page.getByLabel('Reset global parameters to defaults', { exact: true })
	await expect(resetGlobals).toBeEnabled()
	await resetModel.click()
	await expect(resetModel).toBeDisabled()
	await expect(resetGlobals).toBeEnabled()
	await resetGlobals.click()
	await expect(resetGlobals).toBeDisabled()
	await page.reload()
	await expect(grain).toBeVisible()
})

test('surface tolerance steps by decade and ends at Off', async ({ page }) => {
	await page.goto('/module/contour-example#simpleCircle')
	await page.getByText('Global parameters', { exact: true }).click()
	const control = parameterControl(page, 'Surface tolerance')
	const slider = control.getByRole('slider')
	const input = control.getByRole('spinbutton')
	await expect(input).toHaveAttribute('placeholder', 'Off')
	await expect(input).toHaveValue('')
	await slider.press('ArrowLeft')
	await expect(input).toHaveValue('1')
	await slider.press('Home')
	await expect(input).toHaveValue('0.001')
	await slider.press('ArrowRight')
	await expect(input).toHaveValue('0.002')
	await input.fill('0.025')
	await input.press('Enter')
	await expect(input).toHaveValue('0.025')
	await slider.press('End')
	await expect(input).toHaveValue('')
})

for (const [label, first, second] of [
	['Angle tolerance', '3.14', '2'],
	['Maximum edge length', '100', '50'],
	['Minimum edge length', '0.001', '0.002'],
]) {
	test(`${label} tightens to the left and resets to Off`, async ({ page }) => {
		await page.goto('/module/contour-example#simpleCircle')
		await page.getByText('Global parameters', { exact: true }).click()
		const control = parameterControl(page, label)
		const slider = control.getByRole('slider')
		const input = control.getByRole('spinbutton')
		await expect(input).toHaveAttribute('placeholder', 'Off')
		await slider.press('ArrowLeft')
		await expect(input).toHaveValue(first)
		await slider.press('ArrowLeft')
		await expect(input).toHaveValue(second)
		await control.getByRole('button').click()
		await expect(input).toHaveValue('')
	})
}
