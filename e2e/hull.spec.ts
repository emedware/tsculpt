import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

// Browser check for fix-convex-hull (task 3.2): example/hull-fixture.sculpt.ts
// hulls two translated/rotated cylinders through the dev-server-registered
// ts-csg WASM backend. The page must render the hull mesh (export stats
// volume inside the analytic band below) with no worker/page errors and no
// JSCAD-fallback warning — proving the regenerated WASM package is loaded.
// (Enclosure/containment itself is asserted against the same WASM build in
// src/integration/csg.integration.test.ts under Node.)
//
// Analytic volume band for the fixture. A (r2 h6 at (-4,0,0)) spans
// x∈[-6,-2], y∈[-2,2], z∈[-3,3]; B (r1.5 h5, rotateZ keeps the axis on z,
// translated (4,1,0.5)) spans x∈[2.5,5.5], y∈[-0.5,2.5], z∈[-2,3]. The
// hull is contained in the AABB of A∪B (11.5 × 4.5 × 6 = 310.5), and it
// contains both 24-gon cylinders (volumes ≈74.5 and ≈34.9, sum ≈109.5)
// plus the positive-volume region bridging the gap between them. The old
// degenerate backend reported ≈0, far below this band.
const URL = '/module/hull-fixture'

async function gotoViewer(page: Page) {
	await page.goto(URL)
	await page.waitForSelector('canvas', { timeout: 30_000 })
}

test.describe('Convex hull (browser, real ts-csg WASM)', () => {
	test('hull fixture renders a closed positive-volume solid without errors', async ({ page }) => {
		const errors: string[] = []
		const warnings: string[] = []
		page.on('pageerror', (e) => errors.push(e.message))
		page.on('console', (m) => {
			if (m.type() === 'error') errors.push(m.text())
			if (m.type() === 'warning') warnings.push(m.text())
		})
		await gotoViewer(page)
		// Open the Export menu and choose STL, mirroring mesh-export.spec.ts;
		// the dialog's stats row reports the mesh the worker produced.
		await page.getByText('Export', { exact: true }).first().click()
		await page.getByText('Export STL', { exact: true }).click()
		await expect(page.locator('.export-stats')).toBeVisible({ timeout: 30_000 })
		const statsText = await page.locator('.export-stats').innerText()
		expect(statsText).toMatch(/Volume:/)
		const volumeText = await page
			.locator('.export-stats .stat-row')
			.filter({ hasText: 'Volume:' })
			.locator('.stat-value')
			.innerText()
		const volume = Number.parseFloat(volumeText.replace(/[^0-9.\-]/g, ''))
		expect(Number.isFinite(volume)).toBe(true)
		// Analytic band (see header): above both cylinders' sum (~109.5, the
		// hull also contains the region bridging them) and below the AABB
		// volume (310.5). The degenerate pre-fix backend reported ≈0.
		expect(volume).toBeGreaterThan(109.5)
		expect(volume).toBeLessThan(310.5)
		expect(errors).toEqual([])
		expect(warnings.join(' ')).not.toContain('falling back to JSCAD')
	})
})
