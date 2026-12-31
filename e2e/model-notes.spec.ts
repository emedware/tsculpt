import { type Page, expect, test } from '@playwright/test'

const notesPanel = (page: Page) => page.locator('.parameters-panel').getByTestId('model-notes')

test.describe('model notes in the viewer', () => {
	test('shows global and model notes once with headings preserved, and updates across exports', async ({
		page,
	}) => {
		await page.goto('/module/model-notes-fixture')
		await expect(page.locator('canvas')).toBeVisible({ timeout: 30_000 })
		const notes = notesPanel(page)
		await expect(notes).toBeVisible()
		await expect(notes.locator('h1')).toContainText('Model notes fixture')
		await expect(notes.locator('h2').first()).toContainText('Shared helper')
		await expect(notes.locator('h2')).toContainText(['Shared helper', 'Default export'])
		await expect(notes).toContainText('Repeat helper: A')
		await expect(notes).toContainText('Repeat helper: B')
		await expect(notes).toContainText('indented detail for Width 10')
		await expect(notes.getByText('Repeat helper: A')).toHaveCount(1)
		await expect(
			notes.getByText('Tracked initialization note appears for every export.')
		).toHaveCount(1)
		const text = await notes.innerText()
		expect(text.indexOf('Tracked initialization note appears')).toBeGreaterThan(-1)
		expect(text.indexOf('Tracked initialization note appears')).toBeLessThan(
			text.indexOf('Shared helper')
		)

		await page.goto('/module/model-notes-fixture#plain')
		await expect(page.locator('canvas')).toBeVisible({ timeout: 30_000 })
		await expect(notes).toBeVisible()
		await expect(notes).toContainText('This file-wide note appears for every export')
		await expect(notes).toContainText('Tracked initialization note appears for every export')
		await expect(notes).not.toContainText('Repeat helper')
		await expect(notes).not.toContainText('Default export')
	})

	test('keeps expected-failure notes visible while Status reports the error', async ({ page }) => {
		await page.goto('/module/model-notes-fixture#failing')
		await expect(page.locator('.error')).toBeVisible({ timeout: 30_000 })
		await expect(page.locator('.error')).toContainText('model-notes fixture render failure')
		const notes = notesPanel(page)
		await expect(notes).toBeVisible()
		await expect(notes).toContainText('Expected failure')
		await expect(notes).toContainText('This file-wide note appears for every export')
		await expect(page.locator('.status-header .status-badge-error')).toContainText('1')
	})
})
