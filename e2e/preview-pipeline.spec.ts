import { type Page, expect, test } from '@playwright/test'

/**
 * Preview mesh pipeline regression coverage (optimize-preview-mesh-pipeline):
 * - display modes (solid / wireframe / solid + lazily-built edges) switch
 *   without errors, repeatedly;
 * - the reference grid toggle exercises grid build/cache/dispose paths;
 * - repeated parameter updates keep rendering (geometry replaced/disposed);
 * - export opened immediately after a parameter change resolves the *latest*
 *   pack, not the previously displayed one (stale-export regression).
 *
 * Fixture: example/export-fixture.sculpt.ts (box Width x 6 x 14).
 */
const URL = '/module/export-fixture'
const HEIGHT = 6
const DEPTH = 14

async function setWidth(page: Page, width: number) {
	const param = page.locator('.parameter', { hasText: 'Width' }).first()
	await expect(param).toBeVisible()
	const input = param.locator('input').last()
	await input.click()
	await input.fill(String(width))
	await input.press('Enter')
	await expect(input).toHaveValue(String(width))
}

async function dimensions(page: Page): Promise<string> {
	const row = page.locator('.statistics-table tr', { hasText: 'dimensions' })
	await expect(row).toHaveCount(1)
	return ((await row.locator('td').textContent()) ?? '').trim()
}

async function pickDisplayItem(page: Page, label: string) {
	await page.getByText('Display', { exact: true }).first().click()
	await page.getByText(label, { exact: true }).first().click()
}

/** All STL triangle vertices in file order (normal attribute skipped). */
async function stlTriangles(path: string): Promise<{ count: number; coords: number[] }> {
	const fs = await import('node:fs')
	const buf = fs.readFileSync(path)
	const count = buf.readUInt32LE(80)
	const coords: number[] = []
	for (let t = 0; t < count; t++) {
		const off = 84 + t * 50
		for (let v = 0; v < 3; v++) {
			for (let i = 0; i < 3; i++) {
				coords.push(buf.readFloatLE(off + 12 + v * 12 + i * 4))
			}
		}
	}
	return { count, coords }
}

async function exportStl(page: Page): Promise<string> {
	await page.getByText('Export', { exact: true }).first().click()
	await page.getByText('Export STL', { exact: true }).click()
	await expect(page.locator('.p-dialog')).toBeVisible()
	const [download] = await Promise.all([
		page.waitForEvent('download'),
		page.getByRole('button', { name: 'Export' }).last().click(),
	])
	const path = await download.path()
	expect(path).toBeTruthy()
	return path!
}

async function stlSizes(path: string): Promise<number[]> {
	const fs = await import('node:fs')
	const buf = fs.readFileSync(path)
	const count = buf.readUInt32LE(80)
	const mins = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY]
	const maxs = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY]
	for (let t = 0; t < count; t++) {
		const off = 84 + t * 50
		for (let v = 0; v < 3; v++) {
			for (let i = 0; i < 3; i++) {
				const value = buf.readFloatLE(off + 12 + v * 12 + i * 4)
				mins[i] = Math.min(mins[i], value)
				maxs[i] = Math.max(maxs[i], value)
			}
		}
	}
	return maxs.map((max, i) => max - mins[i])
}

test.describe('preview mesh pipeline', () => {
	test('display modes, grid toggle and repeated updates', async ({ page }) => {
		const errors: string[] = []
		page.on('pageerror', (e) => errors.push(e.message))
		page.on('console', (m) => {
			if (m.type() === 'error') errors.push(m.text())
		})
		await page.goto(URL)
		await page.waitForSelector('canvas', { timeout: 30_000 })
		const before = await dimensions(page)

		// Solid + edges builds the lazy edge overlay; wireframe/solid toggle it.
		await pickDisplayItem(page, 'Solid + Edges')
		await expect(page.locator('canvas')).toBeVisible()
		await pickDisplayItem(page, 'Wireframe')
		await expect(page.locator('canvas')).toBeVisible()
		await pickDisplayItem(page, 'Solid')
		await expect(page.locator('canvas')).toBeVisible()

		// Reference grid on (build + labels), then off (dispose), then on again.
		await pickDisplayItem(page, 'Show Reference Grid')
		await expect(page.locator('canvas')).toBeVisible()
		await pickDisplayItem(page, 'Show Reference Grid')
		await pickDisplayItem(page, 'Show Reference Grid')
		await expect(page.locator('canvas')).toBeVisible()

		// Repeated parameter updates replace geometry (old disposed) each time.
		await setWidth(page, 26)
		await expect.poll(() => dimensions(page), { timeout: 15_000 }).not.toBe(before)
		const changed = await dimensions(page)
		await setWidth(page, 10)
		await expect.poll(() => dimensions(page), { timeout: 15_000 }).toBe(before)
		expect(changed).not.toBe(before)
		expect(errors).toEqual([])
	})

	test('export opened right after a parameter change downloads the latest mesh', async ({
		page,
	}) => {
		const errors: string[] = []
		page.on('pageerror', (e) => errors.push(e.message))
		await page.goto(URL)
		await page.waitForSelector('canvas', { timeout: 30_000 })
		await dimensions(page)

		// Change the parameter and open the export dialog immediately, without
		// waiting for the new preview: the dialog must resolve the in-flight
		// (latest) pack rather than exporting the stale displayed one.
		await setWidth(page, 26)
		await page.getByText('Export', { exact: true }).first().click()
		await page.getByText('Export STL', { exact: true }).click()
		await expect(page.locator('.p-dialog')).toBeVisible()
		const volume = page
			.locator('.export-stats .stat-row')
			.filter({ hasText: 'Volume:' })
			.locator('.stat-value')
		await expect(volume).toHaveText((26 * DEPTH * HEIGHT).toFixed(3), { timeout: 30_000 })

		const [download] = await Promise.all([
			page.waitForEvent('download'),
			page.getByRole('button', { name: 'Export' }).last().click(),
		])
		const path = await download.path()
		expect(path).toBeTruthy()
		const sizes = await stlSizes(path!)
		expect(sizes[0]).toBeCloseTo(26, 2)
		expect(sizes[1]).toBeCloseTo(HEIGHT, 2)
		expect(sizes[2]).toBeCloseTo(DEPTH, 2)
		expect(errors).toEqual([])
	})

	test('rapid edits coalesce: prior mesh stays visible and final STL matches the latest edit', async ({
		page,
	}) => {
		const errors: string[] = []
		page.on('pageerror', (e) => errors.push(e.message))
		await page.goto(URL)
		await page.waitForSelector('canvas', { timeout: 30_000 })
		const before = await dimensions(page)

		// Three quick edits without waiting for renders in between: intermediate
		// geometry must never replace the visible mesh or the exported STL.
		await setWidth(page, 26)
		await expect(page.locator('canvas')).toBeVisible() // prior mesh stays mounted
		await setWidth(page, 34)
		await setWidth(page, 18)
		await page.getByText('Export', { exact: true }).first().click()
		await page.getByText('Export STL', { exact: true }).click()
		const volume = page
			.locator('.export-stats .stat-row')
			.filter({ hasText: 'Volume:' })
			.locator('.stat-value')
		await expect(volume).toHaveText((18 * DEPTH * HEIGHT).toFixed(3), { timeout: 30_000 })

		const [download] = await Promise.all([
			page.waitForEvent('download'),
			page.getByRole('button', { name: 'Export' }).last().click(),
		])
		const path = await download.path()
		expect(path).toBeTruthy()
		const sizes = await stlSizes(path!)
		expect(sizes[0]).toBeCloseTo(18, 2)
		expect(sizes[1]).toBeCloseTo(HEIGHT, 2)
		expect(sizes[2]).toBeCloseTo(DEPTH, 2)

		await expect.poll(() => dimensions(page), { timeout: 15_000 }).not.toBe(before)
		expect(await dimensions(page)).toContain('18')

		// Chromium trace marks distinguish queue / geometry / first frame.
		const marks = await page.evaluate(() =>
			performance
				.getEntriesByType('mark')
				.map((entry) => entry.name)
				.filter((name) => name.startsWith('tsculpt:preview-'))
		)
		expect(marks).toContain('tsculpt:preview-queued')
		expect(marks).toContain('tsculpt:preview-geometry')
		expect(marks).toContain('tsculpt:preview-frame')
		expect(errors).toEqual([])
	})
})

async function setNumberParam(page: Page, label: string, value: number) {
	const param = page.locator('.parameter', { hasText: label }).first()
	await expect(param).toBeVisible()
	const input = param.locator('input').last()
	await input.click()
	await input.fill(String(value))
	await input.press('Enter')
	await expect(input).toHaveValue(String(value))
}

async function canvasData(page: Page): Promise<Record<string, string>> {
	return page.locator('canvas').evaluate((el) => {
		const d = (el as HTMLCanvasElement).dataset
		return {
			gridBuilds: d.gridBuilds ?? '',
			gridDisposals: d.gridDisposals ?? '',
			edgesBuilds: d.edgesBuilds ?? '',
			renderCount: d.renderCount ?? '',
			hasMesh: d.hasMesh ?? '',
			hasGrid: d.hasGrid ?? '',
			hasEdges: d.hasEdges ?? '',
			edgesVisible: d.edgesVisible ?? '',
			geometryPreparations: d.geometryPreparations ?? '',
		}
	})
}

test.describe('preview conditional rebuilds (preview-fixture)', () => {
	test.beforeEach(async ({ page }) => {
		await page.goto('/module/preview-fixture')
		await page.waitForSelector('canvas', { timeout: 30_000 })
		await expect(page.locator('.statistics-table tr', { hasText: 'dimensions' })).toHaveCount(1)
	})

	test('lazy edges deferred until requested, then reused for same geometry', async ({ page }) => {
		const errors: string[] = []
		page.on('pageerror', (e) => errors.push(e.message))
		// Default solid mode: no edge overlay built yet.
		let data = await canvasData(page)
		expect(data.hasEdges).toBe('false')
		expect(data.edgesBuilds).toBe('0')

		await pickDisplayItem(page, 'Solid + Edges')
		await expect.poll(async () => (await canvasData(page)).edgesBuilds).toBe('1')
		data = await canvasData(page)
		expect(data.hasEdges).toBe('true')
		expect(data.edgesVisible).toBe('true')

		// Hiding does not rebuild; re-showing the same geometry reuses it.
		await pickDisplayItem(page, 'Solid')
		await expect.poll(async () => (await canvasData(page)).edgesVisible).toBe('false')
		await pickDisplayItem(page, 'Solid + Edges')
		data = await canvasData(page)
		expect(data.edgesBuilds).toBe('1')
		expect(data.edgesVisible).toBe('true')
		expect(errors).toEqual([])
	})

	test('crease shading prepared once per source and reused across mode switches; statistics stable', async ({
		page,
	}) => {
		const errors: string[] = []
		page.on('pageerror', (e) => errors.push(e.message))
		const statsBefore = await dimensions(page)
		const dataBefore = await canvasData(page)
		const preparationsBefore = Number(dataBefore.geometryPreparations)

		// Export baseline (source pack) before any mode cycling.
		const stlBefore = await stlTriangles(await exportStl(page))
		expect(stlBefore.count).toBeGreaterThan(0)
		await page.keyboard.press('Escape')
		await expect(page.locator('.p-dialog')).toBeHidden()

		// Cycling display modes must reuse the prepared geometry (no rebuild)
		// and must not change the statistics (source mesh is untouched).
		await pickDisplayItem(page, 'Solid + Edges')
		await pickDisplayItem(page, 'Wireframe')
		await pickDisplayItem(page, 'Solid')
		await pickDisplayItem(page, 'Solid + Edges')
		await pickDisplayItem(page, 'Solid')
		const dataAfter = await canvasData(page)
		expect(Number(dataAfter.geometryPreparations)).toBe(preparationsBefore)
		expect(await dimensions(page)).toBe(statsBefore)

		// Export after cycling: triangle count and every exported vertex
		// must be identical to the pre-cycling export — crease-split
		// render geometry must not leak into the exported source triangles.
		const stlAfter = await stlTriangles(await exportStl(page))
		expect(stlAfter.count).toBe(stlBefore.count)
		expect(stlAfter.coords).toEqual(stlBefore.coords)
		await page.keyboard.press('Escape')
		await expect(page.locator('.p-dialog')).toBeHidden()

		// A parameter change replaces the source: preparation runs again.
		await setNumberParam(page, 'Size', 13)
		await expect
			.poll(async () => Number((await canvasData(page)).geometryPreparations))
			.toBeGreaterThan(preparationsBefore)
		expect(errors).toEqual([])
	})

	test('grid reused when ranges/planes/step unchanged, rebuilt when they change', async ({
		page,
	}) => {
		const errors: string[] = []
		page.on('pageerror', (e) => errors.push(e.message))
		await pickDisplayItem(page, 'Show Reference Grid')
		await expect.poll(async () => (await canvasData(page)).gridBuilds).toBe('1')
		const before = await dimensions(page)

		// Size 10 -> 11: geometry changes but effective ranges/planes/step do not.
		await setNumberParam(page, 'Size', 11)
		await expect.poll(() => dimensions(page), { timeout: 15_000 }).not.toBe(before)
		let data = await canvasData(page)
		expect(data.gridBuilds).toBe('1')
		expect(data.hasGrid).toBe('true')

		// Size 11 -> 20: ranges grow, so the grid is rebuilt exactly once more.
		await setNumberParam(page, 'Size', 20)
		await expect.poll(async () => (await canvasData(page)).gridBuilds).toBe('2')
		data = await canvasData(page)
		expect(data.hasGrid).toBe('true')

		// Toggling off disposes it.
		await pickDisplayItem(page, 'Show Reference Grid')
		await expect.poll(async () => (await canvasData(page)).hasGrid).toBe('false')
		expect(errors).toEqual([])
	})

	test('zero-span mesh removes the old grid; empty mesh clears mesh/grid and re-renders', async ({
		page,
	}) => {
		const errors: string[] = []
		page.on('pageerror', (e) => errors.push(e.message))
		await pickDisplayItem(page, 'Show Reference Grid')
		await expect.poll(async () => (await canvasData(page)).hasGrid).toBe('true')
		const withGrid = await canvasData(page)

		// Mode 1: zero-span (all vertices coincident) — stale grid must be dropped.
		await setNumberParam(page, 'Mode', 1)
		await expect
			.poll(async () => (await canvasData(page)).hasGrid, { timeout: 15_000 })
			.toBe('false')
		let data = await canvasData(page)
		expect(data.hasMesh).toBe('true')
		expect(Number(data.gridDisposals)).toBeGreaterThan(Number(withGrid.gridDisposals))

		// Back to normal: grid rebuilt (its cache key was cleared, not reused).
		await setNumberParam(page, 'Mode', 0)
		await expect.poll(async () => (await canvasData(page)).hasGrid).toBe('true')

		// Mode 2: empty mesh — mesh and grid cleared, and a frame is rendered
		// (renderCount advances) rather than leaving the stale frame on screen.
		const beforeEmpty = await canvasData(page)
		await setNumberParam(page, 'Mode', 2)
		await expect
			.poll(async () => (await canvasData(page)).hasMesh, { timeout: 15_000 })
			.toBe('false')
		data = await canvasData(page)
		expect(data.hasGrid).toBe('false')
		expect(data.hasEdges).toBe('false')
		expect(Number(data.renderCount)).toBeGreaterThan(Number(beforeEmpty.renderCount))
		await expect(page.locator('canvas')).toBeVisible()

		// Recovering to a normal mesh restores mesh (and grid, still enabled).
		await setNumberParam(page, 'Mode', 0)
		await expect.poll(async () => (await canvasData(page)).hasMesh).toBe('true')
		await expect.poll(async () => (await canvasData(page)).hasGrid).toBe('true')
		expect(errors).toEqual([])
	})

	test('controlled slow render: prior mesh stays visible, intermediate edit never displayed, final STL is latest', async ({
		page,
	}) => {
		const errors: string[] = []
		page.on('pageerror', (e) => errors.push(e.message))

		// Start from a fast, settled Size=12 mesh.
		await setNumberParam(page, 'Size', 12)
		await expect.poll(() => dimensions(page), { timeout: 15_000 }).toBe('12.00 × 6.00 × 14.00')

		// Record every distinct displayed dimensions string from here on.
		await page.evaluate(() => {
			const w = window as unknown as { __dims?: string[] }
			const dims: string[] = []
			w.__dims = dims
			setInterval(() => {
				const row = [...document.querySelectorAll('.statistics-table tr')].find((tr) =>
					tr.textContent?.includes('dimensions')
				)
				const text = row?.querySelector('td')?.textContent?.trim()
				if (text && dims.at(-1) !== text) dims.push(text)
				const canvas = document.querySelector('canvas')
				if (canvas && dims.at(-1) !== '__canvas__') dims.push('__canvas__')
			}, 25)
		})

		// Mode 3 = busy-wait ~1.2 s in the worker (slow render A, same Size=12).
		await setNumberParam(page, 'Mode', 3)
		// Prior mesh stays mounted/visible while A is in flight.
		await expect(page.locator('canvas')).toBeVisible()
		await expect.poll(async () => (await canvasData(page)).hasMesh).toBe('true')
		// Cog appears (after its 100 ms delay) over the prior mesh.
		await expect
			.poll(async () => page.locator('.viewer-loading').count(), { timeout: 5_000 })
			.toBe(1)

		// Two quick edits while A runs: B (18) must be replaced by C (14) pending.
		await setNumberParam(page, 'Size', 18)
		await setNumberParam(page, 'Size', 14)
		await expect(page.locator('canvas')).toBeVisible()

		// Final geometry is C; poll the recorded display history. Exact strings:
		// a bare '14' substring would match the 14-deep pre-edit mesh.
		await expect.poll(() => dimensions(page), { timeout: 15_000 }).toBe('14.00 × 6.00 × 14.00')
		const recorded = await page.evaluate(() => {
			const w = window as unknown as { __dims?: string[] }
			return w.__dims ?? []
		})
		expect(recorded).toContain('__canvas__')
		expect(recorded.some((d) => d === '14.00 × 6.00 × 14.00')).toBe(true)
		// B (Size 18) was coalesced away: its dimensions never displayed.
		expect(recorded.some((d) => d === '18.00 × 6.00 × 14.00')).toBe(false)
		expect(recorded.some((d) => d.includes('18'))).toBe(false)

		// Final STL matches the latest edit exactly.
		await page.getByText('Export', { exact: true }).first().click()
		await page.getByText('Export STL', { exact: true }).click()
		await expect(page.locator('.p-dialog')).toBeVisible()
		const [download] = await Promise.all([
			page.waitForEvent('download'),
			page.getByRole('button', { name: 'Export' }).last().click(),
		])
		const path = await download.path()
		expect(path).toBeTruthy()
		const sizes = await stlSizes(path!)
		expect(sizes[0]).toBeCloseTo(14, 2)
		expect(sizes[1]).toBeCloseTo(6, 2)
		expect(sizes[2]).toBeCloseTo(14, 2)
		expect(errors).toEqual([])
	})

	test('cancel a slow render: previous mesh stays, cancelled status shows, next edit renders with own stats', async ({
		page,
	}) => {
		const errors: string[] = []
		page.on('pageerror', (e) => errors.push(e.message))

		await setNumberParam(page, 'Size', 12)
		await expect.poll(() => dimensions(page), { timeout: 15_000 }).toBe('12.00 × 6.00 × 14.00')

		// Slow render (Mode 3 busy-waits ~1.2 s): cog + elapsed + Cancel appear.
		await setNumberParam(page, 'Mode', 3)
		await expect(page.getByLabel('Cancel render')).toBeVisible()
		await expect
			.poll(async () => page.locator('.viewer-loading').count(), { timeout: 5_000 })
			.toBe(1)
		// Prior mesh stays visible while pending.
		await expect(page.locator('canvas')).toBeVisible()
		await expect.poll(async () => (await canvasData(page)).hasMesh).toBe('true')

		await page.getByLabel('Cancel render').click()
		await expect(page.locator('.render-cancelled')).toContainText('Render cancelled')
		// Previous mesh/stats preserved.
		expect(await dimensions(page)).toBe('12.00 × 6.00 × 14.00')
		await expect(page.locator('canvas')).toBeVisible()

		// Export/repair after cancel must use the preserved mesh (regression:
		// the cancelled rejected promise must not leak into export).
		const sizes = await stlSizes(await exportStl(page))
		expect(sizes[0]).toBeCloseTo(12, 2)
		expect(sizes[1]).toBeCloseTo(HEIGHT, 2)
		expect(sizes[2]).toBeCloseTo(DEPTH, 2)
		await page.keyboard.press('Escape')
		await expect(page.locator('.p-dialog')).toBeHidden()

		// Next edit renders on the fresh worker with its own statistics.
		await setNumberParam(page, 'Mode', 0)
		await setNumberParam(page, 'Size', 14)
		await expect.poll(() => dimensions(page), { timeout: 15_000 }).toBe('14.00 × 6.00 × 14.00')
		await expect(page.locator('.render-cancelled')).toHaveCount(0)
		expect(errors).toEqual([])
	})

	test('worker crash: __worker_error replaces worker, ErrorView shows, pending clears, next edit succeeds', async ({
		page,
	}) => {
		const errors: string[] = []
		page.on('pageerror', (e) => errors.push(e.message))

		await setNumberParam(page, 'Size', 12)
		await expect.poll(() => dimensions(page), { timeout: 15_000 }).toBe('12.00 × 6.00 × 14.00')

		// Mode 4 posts a worker-level __worker_error (outside expose()) and
		// throws uncaught async, so WorkerManager must reject pending and
		// restart (replace) the worker — a sync throw would only be a normal
		// error response (workerRef expose try/catch) with no restart.
		const workersBefore = await page.evaluate(() => (window as any).__tsculptWorkerStarts ?? 0)
		await setNumberParam(page, 'Mode', 4)
		await expect(page.locator('.error')).toBeVisible({ timeout: 15_000 })
		await expect(page.locator('.error')).toContainText('worker crash')
		// Pending indicator/cancel cleared on failure.
		await expect(page.getByLabel('Cancel render')).toHaveCount(0)
		await expect(page.locator('.viewer-loading')).toHaveCount(0)

		// Worker was replaced: a fresh worker-ready was counted (evidence of
		// replacement, not merely an error response on the same worker).
		await expect
			.poll(async () => page.evaluate(() => (window as any).__tsculptWorkerStarts ?? 0), {
				timeout: 5_000,
			})
			.toBeGreaterThan(workersBefore)
		// Next edit succeeds on the fresh worker (worker restart on error).
		await setNumberParam(page, 'Mode', 0)
		await expect(page.locator('.error')).toHaveCount(0)
		await expect.poll(() => dimensions(page), { timeout: 15_000 }).toBe('12.00 × 6.00 × 14.00')
		expect(errors).toEqual([])
	})
})
