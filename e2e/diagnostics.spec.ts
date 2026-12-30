import { type Page, expect, test } from '@playwright/test'

const statusHeader = (page: Page) => page.locator('.status-header')

test.describe('model diagnostics in the viewer', () => {
	test('recoverable findings keep geometry and update across clean navigation', async ({
		page,
	}) => {
		await page.goto('/module/diagnostics-fixture')
		await expect(page.locator('canvas')).toBeVisible({ timeout: 30_000 })
		const sidebar = page.locator('.parameters-panel')
		const diagnostics = sidebar.getByTestId('model-diagnostics')
		await expect(diagnostics).toBeVisible()
		await expect(statusHeader(page).locator('.status-badge-error')).toContainText('1')
		await expect(statusHeader(page).locator('.status-badge-warning')).toContainText('1')
		await expect(statusHeader(page).locator('.status-badge-info')).toContainText('1')
		await expect(diagnostics).toContainText('12 mm minimum')
		await expect(diagnostics).toContainText('15 mm recommended')
		await expect(diagnostics).toContainText('diagnostics fixture width 10 mm')
		await expect(page.locator('canvas')).toBeVisible()

		// Collapsing the Status header keeps severity counts visible on it.
		await statusHeader(page).click()
		await expect(diagnostics).toBeHidden()
		await expect(statusHeader(page).locator('.status-badge-error')).toContainText('1')

		// Navigating to the clean export replaces findings and keeps geometry.
		await page.goto('/module/diagnostics-fixture#clean')
		await expect(page.locator('canvas')).toBeVisible({ timeout: 30_000 })
		await expect(sidebar.getByTestId('model-diagnostics')).toHaveCount(0)
		await expect(statusHeader(page).locator('.status-badge-error')).toHaveCount(0)
	})

	test('hidden sidebar shows a viewport indicator that opens Status diagnostics', async ({
		page,
	}) => {
		await page.addInitScript(() => {
			try {
				localStorage.setItem(
					'viewer-display',
					JSON.stringify({ mode: 'solid', showAxes: false, showParameters: false })
				)
			} catch {
				// Storage can be unavailable on the initial about:blank document.
			}
		})
		await page.goto('/module/diagnostics-fixture')
		await expect(page.locator('canvas')).toBeVisible({ timeout: 30_000 })
		await expect(page.locator('.viewer-panel details')).toHaveCount(0)
		const indicator = page.locator('.viewer-diagnostics-indicator')
		await expect(indicator).toBeVisible()
		await expect(indicator).toContainText('1')
		await indicator.click()
		await expect(page.locator('.parameters-panel')).toBeVisible()
		const diagnostics = page.locator('.parameters-panel').getByTestId('model-diagnostics')
		await expect(diagnostics).toBeVisible()
		await expect(diagnostics).toContainText('12 mm minimum')
	})

	test('deferred lazy Computed findings retain available preview geometry', async ({ page }) => {
		await page.goto('/module/deferred-diagnostics-fixture')
		await expect(page.locator('canvas')).toBeVisible({ timeout: 30_000 })
		const diagnostics = page.locator('.parameters-panel').getByTestId('model-diagnostics')
		await expect(diagnostics).toBeVisible()
		await expect(statusHeader(page).locator('.status-badge-error')).toContainText('2')
		await expect(statusHeader(page).locator('.status-badge-info')).toContainText('1')
		await expect(diagnostics).toContainText('deferred helper width=10 maxEdge=0')
		await expect(diagnostics).toContainText('constraint-conflict')
		await expect(diagnostics).toContainText('deferred segment width=10 maxEdge=0')
		await expect(page.locator('canvas')).toBeVisible()
	})

	test('genuine render failures show ErrorView with attached diagnostics', async ({ page }) => {
		await page.goto('/module/diagnostics-fixture#throws')
		await expect(page.locator('.error')).toBeVisible({ timeout: 30_000 })
		await expect(page.locator('.error')).toContainText('diagnostics fixture render failure')
		await statusHeader(page).click()
		const diagnostics = page.locator('.parameters-panel').getByTestId('model-diagnostics')
		await expect(diagnostics).toBeVisible()
		await expect(statusHeader(page).locator('.status-badge-info')).toContainText('1')
		await expect(diagnostics).toContainText('diagnostics fixture about to fail')
	})
})
