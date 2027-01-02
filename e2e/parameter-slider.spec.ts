import { type Locator, type Page, expect, test } from '@playwright/test'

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
			await page.getByRole('button', { name: /^Status/ }).click()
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
		await slider.scrollIntoViewIfNeeded()
		const box = await slider.boundingBox()
		expect(box).not.toBeNull()
		// Click the track away from the handle (which starts at 50% for 25 of 20–30).
		await page.mouse.click(box!.x + box!.width * 0.2, box!.y + box!.height / 2)
		await expect.poll(() => readDimensions(page), { timeout: 15_000 }).not.toBe(before)
	})

	test('drag still commits on release', async ({ page }) => {
		const before = await readDimensions(page)
		const slider = socketDepthControl(page).locator('.p-slider')
		const handle = slider.getByRole('slider')
		await handle.scrollIntoViewIfNeeded()
		const box = await slider.boundingBox()
		const handleBox = await handle.boundingBox()
		expect(handleBox).not.toBeNull()
		expect(box).not.toBeNull()
		const y = box!.y + box!.height / 2
		await page.mouse.move(handleBox!.x + handleBox!.width / 2, handleBox!.y + handleBox!.height / 2)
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

const typeIntoField = async (input: Locator, text: string) => {
	await input.click()
	await input.press('ControlOrMeta+A')
	if (text) await input.pressSequentially(text)
	else await input.press('Backspace')
}

test('decimal field invalid edits restore the last valid value on blur', async ({ page }) => {
	await page.goto('/module/coat-rack')
	await page.waitForSelector('canvas', { timeout: 30_000 })
	const table = page.locator('.statistics-table')
	if (!(await table.isVisible())) await page.getByRole('button', { name: /^Status/ }).click()
	const control = socketDepthControl(page)
	const input = control.locator('input[type="text"], input:not([type])').first()
	await expect(input).toHaveValue('25')
	const before = await readDimensions(page)

	// Out-of-range edit typed key-by-key is withheld (not clamped-committed
	// to 30, as PrimeVue would on blur) and restored.
	await typeIntoField(input, '999')
	await input.press('Tab')
	await expect(input).toHaveValue('25')
	await expect(control.getByRole('alert')).toBeVisible()
	expect(await readDimensions(page)).toBe(before)

	// Blank edit blurs back to the last valid value, not silently kept.
	await typeIntoField(input, '')
	await input.press('Tab')
	await expect(input).toHaveValue('25')
	expect(await readDimensions(page)).toBe(before)

	// A valid fractional edit typed key-by-key still commits, and clears
	// the invalid state (the field must not stay locked).
	await typeIntoField(input, '22.5')
	await input.press('Enter')
	await expect(input).toHaveValue('22.5')
	await expect.poll(() => readDimensions(page), { timeout: 15_000 }).not.toBe(before)
})

test('integer field rejects fractional and out-of-range edits and restores on blur', async ({
	page,
}) => {
	await page.goto('/module/preview-fixture')
	await page.waitForSelector('canvas', { timeout: 30_000 }).catch(() => null)
	const control = parameterControl(page, 'Mode')
	const input = control.locator('input').first()
	await expect(input).toHaveValue('0')

	await input.click()
	await input.press('ControlOrMeta+A')
	await input.pressSequentially('2.5')
	await input.press('Tab')
	await expect(input).toHaveValue('0')
	await expect(control.getByRole('alert')).toBeVisible()

	await input.click()
	await input.press('ControlOrMeta+A')
	await input.pressSequentially('99')
	await input.press('Tab')
	await expect(input).toHaveValue('0')

	await input.click()
	await input.press('ControlOrMeta+A')
	await input.pressSequentially('2')
	await input.press('Enter')
	await expect(input).toHaveValue('2')
})

test('decimal field keeps a below-min draft, clear-retype and commits only on Enter', async ({
	page,
}) => {
	await page.goto('/module/coat-rack')
	await page.waitForSelector('canvas', { timeout: 30_000 })
	const table = page.locator('.statistics-table')
	if (!(await table.isVisible())) await page.getByRole('button', { name: /^Status/ }).click()
	await expect(table).toBeVisible()
	const control = socketDepthControl(page)
	const input = control.locator('input[type="text"]').first()
	const resetModel = page.getByLabel('Reset model parameters to defaults', { exact: true })
	await expect(input).toHaveValue('25')
	const before = await readDimensions(page)
	await expect(resetModel).toBeDisabled()

	// Typing 28: the first digit 2 is below min 20 and must remain in the
	// draft, not snap/re-render the field before the 8 is appended.
	await input.click()
	await input.press('ControlOrMeta+A')
	await input.press('2')
	await expect(input).toHaveValue('2')
	await input.press('8')
	await expect(input).toHaveValue('28')
	// No preview/commit emission for the valid full edit until Enter.
	await page.waitForTimeout(300)
	await expect(resetModel).toBeDisabled()
	expect(await readDimensions(page)).toBe(before)
	await input.press('Enter')
	await expect(input).toHaveValue('28')
	await expect.poll(() => readDimensions(page), { timeout: 15_000 }).not.toBe(before)
	await expect(resetModel).toBeEnabled()

	// Clearing with Backspace keeps the draft empty; following digits append
	// to the new text rather than the previous model value.
	const afterFirst = await readDimensions(page)
	await input.click()
	await input.press('ControlOrMeta+A')
	await input.press('Backspace')
	await expect(input).toHaveValue('')
	await input.press('2')
	await expect(input).toHaveValue('2')
	await input.press('1')
	await expect(input).toHaveValue('21')
	await input.press('Enter')
	await expect(input).toHaveValue('21')
	await expect.poll(() => readDimensions(page), { timeout: 15_000 }).not.toBe(afterFirst)
})

test('integer field keeps a below-min draft and rejects fractional high-max edits', async ({
	page,
}) => {
	await page.goto('/module/features/mesh-resolution')
	await page.waitForSelector('canvas', { timeout: 30_000 })
	const control = parameterControl(page, 'Target triangles')
	const input = control.getByRole('spinbutton')
	const resetModel = page.getByLabel('Reset model parameters to defaults', { exact: true })
	await expect(input).toHaveValue('24')
	await expect(resetModel).toBeDisabled()

	// Typing 12: the first digit 1 is below min 4 and stays in the draft.
	await input.click()
	await input.press('ControlOrMeta+A')
	await input.press('1')
	await expect(input).toHaveValue('1')
	await input.press('2')
	await expect(input).toHaveValue('12')
	await page.waitForTimeout(300)
	await expect(resetModel).toBeDisabled()
	await input.press('Enter')
	await expect(input).toHaveValue('12')
	await expect(resetModel).toBeEnabled()

	// Back to the default 24; the spin button commits a whole step, then a
	// fractional 2.5 must not lose the dot and become the admissible integer
	// 25 (max is 192, so 25 is in range).
	await resetModel.click()
	await expect(input).toHaveValue('24')
	await expect(resetModel).toBeDisabled()
	await control.locator('.numeric-button').first().click()
	await expect(input).toHaveValue('25')
	await expect(resetModel).toBeEnabled()
	await resetModel.click()
	await expect(input).toHaveValue('24')
	await expect(resetModel).toBeDisabled()
	await input.click()
	await input.press('ControlOrMeta+A')
	await input.pressSequentially('2.5')
	await expect(input).toHaveValue('2.5')
	await input.press('Tab')
	await expect(input).toHaveValue('24')
	await expect(control.getByRole('alert')).toBeVisible()
	await expect(resetModel).toBeDisabled()

	// A valid whole edit commits on Enter and clears the message.
	await input.click()
	await input.press('ControlOrMeta+A')
	await input.pressSequentially('25')
	await input.press('Enter')
	await expect(input).toHaveValue('25')
	await expect(control.getByRole('alert')).toHaveCount(0)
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
		await control.locator('button:not([data-testid="parameter-lock"])').click()
		await expect(input).toHaveValue('')
	})
}

test('a shared diameter follows export switches and stays local to its sculpt file', async ({
	page,
}) => {
	await page.goto('/module/parameters/shared-parameters#pin')
	const diameter = parameterControl(page, 'Rod diameter').getByRole('spinbutton')
	await expect(diameter).toHaveValue('18')
	await diameter.fill('19')
	await diameter.press('Tab')
	await page.evaluate(() => {
		location.hash = 'socket'
	})
	await expect(parameterControl(page, 'Show pin')).toBeVisible()
	await expect(diameter).toHaveValue('19')
	await page.evaluate(() => {
		location.hash = 'pin'
	})
	await expect(parameterControl(page, 'Pin length')).toBeVisible()
	await expect(diameter).toHaveValue('19')
	await page.goto('/module/coat-rack')
	await expect(diameter).toHaveValue('18')
})
