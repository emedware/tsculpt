import { type Page, expect, test } from '@playwright/test'

/**
 * Module-level constant exports are lazy computed values created at module
 * evaluation time and cached across renders. Changing a generation parameter
 * (`grain`) must recompute them, like function exports do.
 *
 * Fixture: `example/contour-example.sculpt.ts` exports
 * `simpleCircle = linearExtrude(circle({ radius: 1.5 }))`, whose vertex count
 * depends on grain through `circle` tessellation.
 */

async function readVertices(page: Page): Promise<number> {
	const row = page.locator('.statistics-table tr', { hasText: 'vertices' })
	await expect(row).toHaveCount(1)
	return Number(((await row.locator('td').textContent()) ?? '').trim())
}

test('module-level constant export responds to grain changes', async ({ page }) => {
	await page.goto('/module/contour-example#simpleCircle')
	await page.waitForSelector('canvas', { timeout: 30_000 })
	const table = page.locator('.statistics-table')
	if (!(await table.isVisible())) {
		await page.getByRole('button', { name: /^Status/ }).click()
	}
	await expect(table).toBeVisible()
	await expect(page.locator('.statistics-table tr', { hasText: 'vertices' })).toHaveCount(1)
	const before = await readVertices(page)

	const grain = page.locator('.parameter', { hasText: 'Grain' })
	await expect(grain).toBeHidden()
	await page.getByText('Global parameters', { exact: true }).click()
	const handle = grain.getByRole('slider')
	await expect(handle).toBeVisible()
	await handle.focus()
	await page.keyboard.press('ArrowRight')
	await expect.poll(() => readVertices(page), { timeout: 15_000 }).not.toBe(before)
})
