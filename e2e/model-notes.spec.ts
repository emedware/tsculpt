import { readFileSync, writeFileSync } from 'node:fs'
import { type Page, expect, test } from '@playwright/test'

const notesPanel = (page: Page) => page.locator('.parameters-panel').getByTestId('model-notes')
const fixturePath = new URL('../example/model-notes-fixture.sculpt.ts', import.meta.url)

test.describe
	.serial('model notes in the viewer', () => {
		test('shows file-wide and selected export JSDoc once with headings and indentation preserved, and switches exports', async ({
			page,
		}) => {
			await page.goto('/module/model-notes-fixture')
			await expect(page.locator('canvas')).toBeVisible({ timeout: 30_000 })
			const notes = notesPanel(page)
			await expect(notes).toBeVisible()
			await expect(notes.locator('h1')).toContainText('Model notes fixture')
			await expect(notes.locator('h2')).toContainText(['Default export'])
			await expect(notes).not.toContainText('Helper documentation')
			await expect(notes.getByText('Shared documentation.')).toHaveCount(1)
			await expect(notes).toContainText('indented detail')
			const text = await notes.innerText()
			expect(text.indexOf('Model notes fixture')).toBeLessThan(
				text.indexOf('Shared documentation.')
			)
			expect(text.indexOf('Shared documentation.')).toBeLessThan(text.indexOf('Default export'))

			await page.goto('/module/model-notes-fixture#plain')
			await expect(page.locator('canvas')).toBeVisible({ timeout: 30_000 })
			await expect(notes).toBeVisible()
			await expect(notes).toContainText('Model notes fixture')
			await expect(notes).toContainText('Plain export')
			await expect(notes).not.toContainText('Default export')
			await expect(notes).not.toContainText('Helper documentation')
		})

		test('keeps documented failure notes visible while Status reports the error', async ({
			page,
		}) => {
			await page.goto('/module/model-notes-fixture#failing')
			await expect(page.locator('.error')).toBeVisible({ timeout: 30_000 })
			await expect(page.locator('.error')).toContainText('model-notes fixture render failure')
			const notes = notesPanel(page)
			await expect(notes).toBeVisible()
			await expect(notes).toContainText('Expected failure')
			await expect(notes).toContainText('Model notes fixture')
			await expect(page.locator('.status-header .status-badge-error')).toContainText('1')
		})

		test('refreshes documentation on a comment-only source edit', async ({ page }) => {
			const original = readFileSync(fixturePath, 'utf8')
			try {
				await page.goto('/module/model-notes-fixture#plain')
				await expect(page.locator('canvas')).toBeVisible({ timeout: 30_000 })
				await expect(notesPanel(page)).toContainText('Plain export')
				writeFileSync(fixturePath, original.replace('## Plain export', '## Plain export updated'))
				await expect(notesPanel(page)).toContainText('Plain export updated', {
					timeout: 20_000,
				})
			} finally {
				writeFileSync(fixturePath, original)
			}
			await expect(notesPanel(page)).toContainText('Plain export', { timeout: 20_000 })
		})
	})
