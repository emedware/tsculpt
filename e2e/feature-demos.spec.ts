import { type Locator, type Page, expect, test } from '@playwright/test'

// Press End on a slider and poll a stat until it changes. Under load a
// single press can be lost or its preview cancelled, leaving stats stale;
// re-pressing End is idempotent once the value is committed.
async function pressSliderEndUntil(page: Page, control: string, stat: Locator, before: string) {
	await expect
		.poll(
			async () => {
				await page
					.locator('.parameter')
					.filter({ has: page.getByText(control, { exact: true }) })
					.getByRole('slider')
					.press('End')
				return stat.innerText()
			},
			{ timeout: 30_000, intervals: [250, 500, 1000, 2000] }
		)
		.not.toBe(before)
}

for (const [file, control, variant, variantControl] of [
	['fillet-chamfer', 'Edge size', 'narrow', 'Bevel'],
	['shell', 'Wall', 'complete', 'Wall'],
	['loft', 'Top width', 'openEnds', 'Top width'],
	['text', 'Depth', 'letterB', 'Depth'],
	['projection', 'Thickness', 'bracket', 'Height'],
	['repair', 'Rise', 'seam', 'Length'],
	['mesh-resolution', 'Subdivide iterations', 'openBox', 'Target triangles'],
	['stitching', 'Box size', 'lid', 'Lid segments'],
	['sweep', 'Taper', 'loop', 'Radius'],
	['draft', 'Draft (degrees)', 'reversed', 'Draft (degrees)'],
	['patterns', 'Hole diameter', 'acrossFaces', 'Face bore diameter'],
]) {
	test(`features/${file} supports edits and export switching`, async ({ page }) => {
		test.setTimeout(180_000)
		const external: string[] = []
		await page.route('**/*', (route) => {
			const url = new URL(route.request().url())
			if (url.protocol.startsWith('http') && url.hostname !== 'localhost') {
				external.push(url.href)
				return route.abort()
			}
			return route.continue()
		})
		await page.goto('/')
		await page.getByRole('treeitem', { name: 'features', exact: true }).getByRole('button').click()
		await page.locator(`a[href$="module/features/${file}"]`).click()
		await expect(page.locator('canvas')).toBeVisible({ timeout: 60_000 })
		const table = page.locator('.statistics-table')
		if (!(await table.isVisible())) await page.getByRole('button', { name: /^Status/ }).click()
		const stat = (name: string) => table.getByText(name, { exact: true }).locator('xpath=../td')
		const metric = stat('volume')
		await expect(metric).toHaveText(/\d/)
		if (file === 'text') {
			// Closed triangular mesh: V - F/2 = 2 components × 2 - 3 handles × 2.
			await expect(stat('watertight')).toContainText('Yes')
			const vertices = Number(await stat('vertices').innerText())
			const faces = Number(await stat('faces').innerText())
			expect(vertices - faces / 2).toBe(-2)
		}
		const before = await metric.innerText()
		const parameter = (name: string) =>
			page.locator('.parameter').filter({
				has: page.getByText(name, { exact: true }),
			})
		const slider = (name: string) => parameter(name).getByRole('slider')
		const spinbutton = (name: string) => parameter(name).getByRole('spinbutton')
		if (file === 'mesh-resolution') {
			await spinbutton(control).fill('2')
			await spinbutton(control).press('Enter')
			await expect(metric).not.toHaveText(before)
		} else {
			await pressSliderEndUntil(page, control, metric, before)
		}
		const dimensions = await stat('dimensions').innerText()
		await page.goto(`/module/features/${file}#${variant}`)
		if (file === 'mesh-resolution' || (file === 'stitching' && variantControl === 'Lid segments'))
			await expect(spinbutton(variantControl)).toBeVisible()
		else await expect(slider(variantControl)).toBeVisible()
		if (file === 'loft') await expect(stat('holes (boundary edges)')).toHaveText('8')
		else await expect(stat('dimensions')).not.toHaveText(dimensions)
		await expect(page.locator('canvas')).toBeVisible({ timeout: 60_000 })
		if (file === 'repair') {
			await expect(stat('watertight')).toContainText('Yes')
			await page.locator('.union-group').getByRole('combobox').click()
			await page.getByRole('option', { name: 'Default', exact: true }).click()
			await expect(stat('non-manifold edges')).toHaveText('1')
		}
		if (file === 'mesh-resolution') {
			await expect(stat('watertight')).toContainText('No')
			// The two-iteration edit above is retained, doubling the four-edge rim.
			await expect(stat('holes (boundary edges)')).toHaveText('16')
		}
		if (file === 'text') expect(external).toEqual([])
	})
}

test('features/extrude-to-face moves the inclined reference with signed clearance', async ({
	page,
}) => {
	await page.goto('/module/features/extrude-to-face')
	await expect(page.locator('canvas')).toBeVisible({ timeout: 60_000 })
	const table = page.locator('.statistics-table')
	if (!(await table.isVisible())) await page.getByRole('button', { name: /^Status/ }).click()
	const stat = (name: string) => table.getByText(name, { exact: true }).locator('xpath=../td')
	const volume = stat('volume')
	const dimensions = stat('dimensions')
	await expect(volume).toHaveText(/\d/)
	const beforeVolume = await volume.innerText()
	const beforeDimensions = await dimensions.innerText()
	const parameter = (name: string) =>
		page.locator('.parameter').filter({
			has: page.getByText(name, { exact: true }),
		})
	await pressSliderEndUntil(page, 'Tilt (degrees)', dimensions, beforeDimensions)
	await pressSliderEndUntil(page, 'Setback', volume, beforeVolume)
	await page.goto('/module/features/extrude-to-face#horizontal')
	await expect(page.locator('canvas')).toBeVisible({ timeout: 60_000 })
	await expect(parameter('Reference height').getByRole('slider')).toBeVisible()
	await expect(stat('watertight')).toContainText('Yes')
})

for (const [file, control] of [
	['frames', 'Tilt (degrees)'],
	['perforated-panel', 'Tilt (degrees)'],
	['patches', 'Lift'],
	['nurbs', 'Height'],
	['deformation', 'Twist (degrees)'],
	['constraints', 'Shaft diameter'],
	['branching-loft', 'Outlet offset'],
] as const) {
	test(`features/${file} updates when ${control} changes`, async ({ page }) => {
		await page.goto(`/module/features/${file}`)
		await expect(page.locator('canvas')).toBeVisible({ timeout: 60_000 })
		const table = page.locator('.statistics-table')
		if (!(await table.isVisible())) await page.getByRole('button', { name: /^Status/ }).click()
		const dimensions = table.getByText('dimensions', { exact: true }).locator('xpath=../td')
		await expect(dimensions).toHaveText(/\d/)
		const before = await dimensions.innerText()
		await pressSliderEndUntil(page, control, dimensions, before)
	})
}

test('features/branching-loft Bore size changes volume', async ({ page }) => {
	await page.goto('/module/features/branching-loft')
	await expect(page.locator('canvas')).toBeVisible({ timeout: 60_000 })
	const table = page.locator('.statistics-table')
	if (!(await table.isVisible())) await page.getByRole('button', { name: /^Status/ }).click()
	const volume = table.getByText('volume', { exact: true }).locator('xpath=../td')
	await expect(volume).toHaveText(/\d/)
	const before = await volume.innerText()
	await pressSliderEndUntil(page, 'Bore size', volume, before)
})

for (const [variant, control, closed] of [
	['squareToCircle', 'Seam twist (degrees)', false],
	['reducer', 'Neck width', true],
] as const) {
	test(`features/loft#${variant} supports edits`, async ({ page }) => {
		await page.goto(`/module/features/loft#${variant}`)
		await expect(page.locator('canvas')).toBeVisible({ timeout: 60_000 })
		const table = page.locator('.statistics-table')
		if (!(await table.isVisible())) await page.getByRole('button', { name: /^Status/ }).click()
		const stat = (name: string) => table.getByText(name, { exact: true }).locator('xpath=../td')
		const metric = stat('volume')
		await expect(metric).toHaveText(/\d/)
		if (closed) {
			await expect(stat('watertight')).toContainText('Yes')
			// One closed solid with two through bores has genus 2.
			const vertices = Number(await stat('vertices').innerText())
			const faces = Number(await stat('faces').innerText())
			expect(vertices - faces / 2).toBe(-2)
		}
		const before = await metric.innerText()
		await pressSliderEndUntil(page, control, metric, before)
		await expect(page.locator('canvas')).toBeVisible({ timeout: 60_000 })
	})
}
