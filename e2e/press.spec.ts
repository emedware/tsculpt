import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'

// Press smoke checks against the built site (press/ preview on :5673):
// pre-warm after display, in-page rendering with controls/status, geometry
// change on parameter edit, second-demo reuse, no-JS SSR, saveData opt-out,
// and in-place error + recovery when a demo asset fails to load.

const isBoot = (url: string) => url.includes('/demos/') && url.endsWith('/boot.js')
const isWasm = (url: string) => url.endsWith('.wasm')

test('demo pre-warms, renders, updates on param change, and reuses runtime', async ({ page }) => {
	const requests: string[] = []
	page.on('request', (r) => requests.push(r.url()))
	const bootSeen = page
		.waitForRequest((r) => isBoot(r.url()), { timeout: 30_000 })
		.catch(() => null)

	await page.goto('/docs/solid-booleans.html')
	const demo = page.locator('[data-demo="plate"]')
	await expect(demo).toBeVisible()
	// Server-rendered controls from parameter metadata, before any demo JS.
	await expect(demo.locator('input[type="range"]').first()).toBeVisible()
	await expect(demo.getByText('Plate width')).toBeVisible()
	const status = demo.locator('.tsculpt-demo-status')
	await expect(status).toHaveAttribute('data-status', 'idle')

	// Pre-warm: boot runtime is downloaded after display, before scrolling
	// the (below-the-fold) demo into view — no interaction needed.
	await bootSeen
	await expect
		.poll(() => requests.filter(isWasm).length, { timeout: 30_000 })
		.toBeGreaterThanOrEqual(2)
	expect(requests.some((u) => u.includes('ts_csg_bg.wasm'))).toBe(true)
	expect(requests.some((u) => u.includes('clipper2z.wasm'))).toBe(true)

	// Scroll into view triggers evaluation; change a parameter immediately
	// (during the first run) — the final render must reflect the new value.
	await demo.scrollIntoViewIfNeeded()
	await demo.locator('input[type="number"]').first().fill('80')
	await expect(status).toHaveAttribute('data-status', 'rendered', { timeout: 90_000 })
	await expect(status).toContainText('triangles')
	await expect(demo.locator('canvas')).toBeVisible()
	const before = await demo.locator('canvas').screenshot()

	// A further parameter change recomputes and visibly changes geometry
	// (status stays "rendered" throughout, so poll the canvas pixels).
	await demo.locator('input[type="number"]').first().fill('45')
	await expect
		.poll(async () => (await demo.locator('canvas').screenshot()).equals(before), {
			timeout: 90_000,
		})
		.toBe(false)
	await expect(status).toHaveAttribute('data-status', 'rendered', { timeout: 90_000 })

	// Second demo in the same session reuses the runtime download: navigating
	// to another demo page renders without a fresh 200 body for boot.js
	// (304 revalidation under the preview server; immutable cache on a host
	// honouring press/public/_headers).
	const marker = requests.length
	const bootResponses: number[] = []
	page.on('response', (r) => {
		if (isBoot(r.url())) bootResponses.push(r.status())
	})
	await page.goto('/docs/solid-loft.html')
	const loft = page.locator('[data-demo="loft"]')
	await loft.scrollIntoViewIfNeeded()
	await expect(loft.locator('.tsculpt-demo-status')).toHaveAttribute('data-status', 'rendered', {
		timeout: 90_000,
	})
	expect(bootResponses.filter((s) => s === 200).length).toBe(0)
	expect(requests.slice(marker).some(isBoot)).toBe(true)
})

test('pre-rendered demo page needs no JavaScript', async ({ browser }) => {
	const context = await browser.newContext({ javaScriptEnabled: false })
	const page = await context.newPage()
	await page.goto('/docs/solid-booleans.html')
	const demo = page.locator('[data-demo="plate"]')
	// Displayed demo source and parameter controls are in the SSR HTML.
	await expect(demo.getByText('Plate width')).toBeVisible()
	await expect(demo.locator('input[type="range"]').first()).toBeVisible()
	await expect(page.getByText('mounting plate').first()).toBeVisible()
	await expect(demo.locator('.tsculpt-demo-status')).toHaveAttribute('data-status', 'idle')
	await context.close()
})

test('saveData skips pre-warm but the demo still loads on demand', async ({ browser }) => {
	const context = await browser.newContext()
	await context.addInitScript(() => {
		Object.defineProperty(window.navigator, 'connection', {
			configurable: true,
			value: { saveData: true },
		})
	})
	const page = await context.newPage()
	const requests: string[] = []
	page.on('request', (r) => requests.push(r.url()))
	await page.goto('/docs/solid-booleans.html')
	// Give any idle pre-warm a chance to (not) fire.
	await page.waitForTimeout(3_000)
	expect(requests.some(isBoot)).toBe(false)
	const demo = page.locator('[data-demo="plate"]')
	await demo.scrollIntoViewIfNeeded()
	await expect(demo.locator('.tsculpt-demo-status')).toHaveAttribute('data-status', 'rendered', {
		timeout: 90_000,
	})
	await context.close()
})

test('failed demo asset shows error in place and a param change recovers', async ({ page }) => {
	let failed = false
	await page.route('**/plate.sculpt.js', async (route) => {
		if (!failed) {
			failed = true
			await route.abort()
		} else {
			await route.continue()
		}
	})
	await page.goto('/docs/solid-booleans.html')
	const demo = page.locator('[data-demo="plate"]')
	await demo.scrollIntoViewIfNeeded()
	const status = demo.locator('.tsculpt-demo-status')
	await expect(status).toHaveAttribute('data-status', 'error', { timeout: 90_000 })
	// The rest of the page stays usable.
	await expect(page.locator('h1').first()).toBeVisible()
	// Changing a parameter after the error re-runs and now succeeds.
	await demo.locator('input[type="number"]').first().fill('50')
	await expect(status).toHaveAttribute('data-status', 'rendered', { timeout: 90_000 })
})

test('demo viewport activates for orbit/zoom and releases scrolling on exit', async ({ page }) => {
	await page.goto('/docs/solid-booleans.html')
	const demo = page.locator('[data-demo="plate"]')
	await demo.scrollIntoViewIfNeeded()
	const status = demo.locator('.tsculpt-demo-status')
	await expect(status).toHaveAttribute('data-status', 'rendered', { timeout: 90_000 })
	const canvas = demo.locator('canvas')
	const box = (await canvas.boundingBox())!
	const cx = box.x + box.width / 2
	const cy = box.y + box.height / 2

	// Inactive: wheel over the viewport scrolls the page, camera unchanged.
	const shotInactive = await canvas.screenshot()
	const scrollBefore = await page.evaluate(() => window.scrollY)
	await page.mouse.move(cx, cy)
	await page.mouse.wheel(0, 600)
	await page.waitForTimeout(400)
	expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(scrollBefore)
	await demo.scrollIntoViewIfNeeded()
	// Same camera: pixels match once the element is back in the same place.
	expect((await canvas.screenshot()).equals(shotInactive)).toBe(true)
	const box2 = (await canvas.boundingBox())!
	const cx2 = box2.x + box2.width / 2
	const cy2 = box2.y + box2.height / 2

	// Activate explicitly: drag orbits and visibly redraws.
	await demo.locator('.tsculpt-demo-activate').click()
	await expect(demo.locator('.tsculpt-demo-viewport')).toHaveClass(/is-active/)
	await page.mouse.move(cx2, cy2)
	await page.mouse.down()
	await page.mouse.move(cx2 + 120, cy2 + 40, { steps: 10 })
	await page.mouse.up()
	await expect.poll(async () => (await canvas.screenshot()).equals(shotInactive)).toBe(false)

	// Active wheel zooms without scrolling the page.
	const shotOrbited = await canvas.screenshot()
	const scrollActive = await page.evaluate(() => window.scrollY)
	await page.mouse.move(cx2, cy2)
	await page.mouse.wheel(0, -600)
	await page.waitForTimeout(400)
	expect(await page.evaluate(() => window.scrollY)).toBe(scrollActive)
	expect((await canvas.screenshot()).equals(shotOrbited)).toBe(false)

	// Escape releases activation; wheel scrolling works again.
	await page.keyboard.press('Escape')
	await expect(demo.locator('.tsculpt-demo-viewport')).not.toHaveClass(/is-active/)
	await page.mouse.wheel(0, 600)
	await page.waitForTimeout(400)
	expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(scrollActive)
})

test('bézier Segments stays whole and in range; invalid field edits keep last valid render', async ({
	page,
}) => {
	await page.goto('/docs/parametric-curves.html')
	const demo = page.locator('[data-demo="bezier-plate"]')
	await demo.scrollIntoViewIfNeeded()
	const status = demo.locator('.tsculpt-demo-status')
	await expect(status).toHaveAttribute('data-status', 'rendered', { timeout: 90_000 })
	const segments = demo.locator('.tsculpt-demo-control', { hasText: 'Segments' })
	const slider = segments.locator('input[type="range"]')
	const field = segments.locator('input[type="number"]')
	await expect(field).toHaveValue('12')

	// Keyboard steps on the slider emit whole numbers only.
	await slider.focus()
	await page.keyboard.press('ArrowRight')
	await page.keyboard.press('ArrowRight')
	await expect(field).toHaveValue('14')
	await expect(status).toHaveAttribute('data-status', 'rendered', { timeout: 90_000 })

	// Clearing / out-of-range edits are withheld: last valid value stays.
	await field.fill('')
	await expect(field).toHaveValue('')
	await expect(slider).toHaveValue('14')
	await field.fill('999')
	await expect(slider).toHaveValue('14')
	await field.press('Tab')
	await expect(field).toHaveValue('14')
	await expect(status).toHaveAttribute('data-status', 'rendered', { timeout: 90_000 })

	// Fractional decimal parameter on the same demo keeps fractions.
	const rise = demo
		.locator('.tsculpt-demo-control', { hasText: 'Curve rise' })
		.locator('input[type="number"]')
	await rise.fill('8.5')
	await expect(status).toContainText('triangles', { timeout: 90_000 })
	await expect(rise).toHaveValue('8.5')
})

test('bézier listing fits 360px without horizontal scroll and copies the demo source', async ({
	browser,
}) => {
	const context = await browser.newContext({ viewport: { width: 360, height: 800 } })
	const page = await context.newPage()
	await page.goto('/docs/parametric-curves.html')
	const fits = await page.evaluate(() => ({
		scrollWidth: document.documentElement.scrollWidth,
		innerWidth: window.innerWidth,
	}))
	expect(fits.scrollWidth).toBeLessThanOrEqual(fits.innerWidth + 1)
	const listing = page.locator('div[class*="language-"] pre').first()
	const listingFits = await listing.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)
	expect(listingFits).toBe(true)
	const source = readFileSync(join(process.cwd(), 'press/demos/bezier-plate.sculpt.ts'), 'utf8')
	const text = await listing.evaluate((el) => el.textContent ?? '')
	expect(text.trim()).toBe(source.trim())
	await context.close()
})

test('touch swipe scrolls while inactive, exit button and focus loss release, camera survives recompute and unmount', async ({
	browser,
}) => {
	const context = await browser.newContext({
		hasTouch: true,
		viewport: { width: 900, height: 800 },
	})
	const page = await context.newPage()
	const errors: string[] = []
	page.on('pageerror', (e) => errors.push(String(e)))
	await page.goto('/docs/solid-booleans.html')
	const demo = page.locator('[data-demo="plate"]')
	await demo.scrollIntoViewIfNeeded()
	const status = demo.locator('.tsculpt-demo-status')
	await expect(status).toHaveAttribute('data-status', 'rendered', { timeout: 90_000 })
	const canvas = demo.locator('canvas')
	await expect(canvas).toHaveCSS('touch-action', 'auto')

	const session = await context.newCDPSession(page)
	const swipe = async (x: number, y: number, dy: number) => {
		await session.send('Input.dispatchTouchEvent', {
			type: 'touchStart',
			touchPoints: [{ x, y, id: 1 }],
		})
		for (let i = 1; i <= 5; i++)
			await session.send('Input.dispatchTouchEvent', {
				type: 'touchMove',
				touchPoints: [{ x, y: y + (dy * i) / 5, id: 1 }],
			})
		await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
	}
	const center = async () => {
		const box = (await canvas.boundingBox())!
		return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
	}

	// Inactive touch swipe scrolls the page (does not trap).
	const scroll0 = await page.evaluate(() => window.scrollY)
	const c0 = await center()
	await swipe(c0.x, c0.y, -200)
	await page.waitForTimeout(500)
	expect(await page.evaluate(() => window.scrollY)).not.toBe(scroll0)
	await demo.scrollIntoViewIfNeeded()

	// Active touch swipe orbits instead of scrolling; exit button releases.
	await demo.locator('.tsculpt-demo-activate').click()
	await expect(demo.locator('.tsculpt-demo-viewport')).toHaveClass(/is-active/)
	await expect(canvas).toHaveCSS('touch-action', 'none')
	const shotHome = await canvas.screenshot()
	const scroll1 = await page.evaluate(() => window.scrollY)
	const c1 = await center()
	await swipe(c1.x, c1.y, -160)
	await page.waitForTimeout(500)
	expect(await page.evaluate(() => window.scrollY)).toBe(scroll1)
	expect((await canvas.screenshot()).equals(shotHome)).toBe(false)

	// Camera survives a parameter recomputation: after orbiting + changing
	// Plate width, the view differs from a fresh home-camera render at the
	// same parameters.
	const field = demo
		.locator('.tsculpt-demo-control', { hasText: 'Plate width' })
		.locator('input[type="number"]')
	await field.fill('70')
	await page.waitForTimeout(300)
	await expect(status).toHaveAttribute('data-status', 'rendered', { timeout: 90_000 })
	const shotRetained = await canvas.screenshot()

	const fresh = await context.newPage()
	await fresh.goto('/docs/solid-booleans.html')
	const freshDemo = fresh.locator('[data-demo="plate"]')
	await freshDemo.scrollIntoViewIfNeeded()
	const freshField = freshDemo
		.locator('.tsculpt-demo-control', { hasText: 'Plate width' })
		.locator('input[type="number"]')
	await freshField.fill('70')
	await expect(freshDemo.locator('.tsculpt-demo-status')).toHaveAttribute(
		'data-status',
		'rendered',
		{
			timeout: 90_000,
		}
	)
	const shotFresh = await freshDemo.locator('canvas').screenshot()
	expect(shotRetained.equals(shotFresh)).toBe(false)
	await fresh.close()

	// Focus loss releases activation.
	await page.evaluate(() => (document.querySelector('h1') as HTMLElement)?.focus())
	await demo.locator('.tsculpt-demo-activate').click()
	await expect(demo.locator('.tsculpt-demo-viewport')).toHaveClass(/is-active/)
	await page.locator('h1').first().click()
	await expect(demo.locator('.tsculpt-demo-viewport')).not.toHaveClass(/is-active/)

	// Explicit exit button releases activation too.
	await demo.locator('.tsculpt-demo-activate').click()
	await expect(demo.locator('.tsculpt-demo-viewport')).toHaveClass(/is-active/)
	await demo.locator('.tsculpt-demo-exit').click()
	await expect(demo.locator('.tsculpt-demo-viewport')).not.toHaveClass(/is-active/)

	// Client-side navigation unmounts the demo (disposal path) without
	// errors; returning remounts and renders again.
	await page
		.locator('.VPSidebar a[href*="solid-loft"]')
		.first()
		.evaluate((el) => (el as HTMLElement).click())
	await page.waitForTimeout(1000)
	await page.goBack()
	await demo.scrollIntoViewIfNeeded()
	await expect(status).toHaveAttribute('data-status', 'rendered', { timeout: 90_000 })
	expect(errors).toEqual([])
	await context.close()
})

test('demo diagnostics show expandable counts and findings', async ({ page }) => {
	await page.goto('/docs/geometric-constraints.html')
	const demo = page.locator('[data-demo="constraints"]')
	await demo.scrollIntoViewIfNeeded()
	await expect(demo.locator('.tsculpt-demo-status')).toHaveAttribute('data-status', 'rendered', {
		timeout: 90_000,
	})
	const details = demo.locator('.tsculpt-demo-diagnostics')
	await expect(details).toBeVisible()
	const summary = details.locator('summary')
	await expect(summary).toContainText('info')
	await expect(details).not.toHaveAttribute('open', '')
	await summary.focus()
	await summary.press('Enter')
	await expect(details).toHaveAttribute('open', '')
	await expect(details).toContainText('constraints: solved')
})

test('demo diagnostics clear on reevaluation and survive render failure', async ({ page }) => {
	await page.goto('/docs/model-diagnostics.html')
	const demo = page.locator('[data-demo="diagnostics"]')
	await demo.scrollIntoViewIfNeeded()
	await expect(demo.locator('.tsculpt-demo-status')).toHaveAttribute('data-status', 'rendered', {
		timeout: 90_000,
	})
	const details = demo.locator('.tsculpt-demo-diagnostics')
	await expect(details.locator('summary')).toContainText('warning')
	await expect(details).toContainText('diagnostics demo width 6 mm')

	const width = demo
		.locator('.tsculpt-demo-control', { hasText: 'Width' })
		.locator('input[type="number"]')
	await width.fill('10')
	await width.press('Enter')
	await expect(demo.locator('.tsculpt-demo-status')).toHaveAttribute('data-status', 'rendered', {
		timeout: 90_000,
	})
	await expect(details.locator('summary')).not.toContainText('warning')
	await expect(details).toContainText('diagnostics demo width 10 mm')

	await width.fill('20')
	await width.press('Enter')
	await expect(demo.locator('.tsculpt-demo-status')).toHaveAttribute('data-status', 'error', {
		timeout: 90_000,
	})
	await expect(details).toContainText('diagnostics demo width 20 mm')
	await expect(details).toContainText('Hard maximum reached')

	const failureContext = await page.context().browser()!.newContext()
	await failureContext.addInitScript(() => {
		const original = HTMLCanvasElement.prototype.getContext
		HTMLCanvasElement.prototype.getContext = function (
			this: HTMLCanvasElement,
			type: string,
			...rest: unknown[]
		) {
			if (type.includes('webgl')) throw new Error('forced webgl failure')
			return (original as any).call(this, type, ...rest)
		} as any
	})
	const failurePage = await failureContext.newPage()
	await failurePage.goto('/docs/model-diagnostics.html')
	const failureDemo = failurePage.locator('[data-demo="diagnostics"]')
	await failureDemo.scrollIntoViewIfNeeded()
	await expect(failureDemo.locator('.tsculpt-demo-status')).toHaveAttribute(
		'data-status',
		'error',
		{ timeout: 90_000 }
	)
	const failureDetails = failureDemo.locator('.tsculpt-demo-diagnostics')
	await expect(failureDetails).toContainText('diagnostics demo width 6 mm')
	await expect(failureDetails.locator('summary')).toContainText('warning')
	await failureContext.close()
})

test('deferred diagnostics demo keeps preview geometry and clears on a clean reevaluation', async ({
	page,
}) => {
	await page.goto('/docs/model-diagnostics.html')
	const demo = page.locator('[data-demo="deferred-diagnostics"]')
	await demo.scrollIntoViewIfNeeded()
	await expect(demo.locator('.tsculpt-demo-status')).toHaveAttribute('data-status', 'rendered', {
		timeout: 90_000,
	})
	await expect(demo.locator('canvas')).toBeVisible()
	const details = demo.locator('.tsculpt-demo-diagnostics')
	await expect(details.locator('summary')).toContainText('3 errors')
	await expect(details.locator('summary')).toContainText('1 info')
	await expect(details).toContainText('press deferred helper width=10 maxEdge=0')
	await expect(details).toContainText('constraint-conflict')
	await expect(details).toContainText('press deferred info width=10 maxEdge=0')
	await expect(details).toContainText('press pending branch maxEdge=0 grain=0.1')

	const width = demo
		.locator('.tsculpt-demo-control', { hasText: 'Width' })
		.locator('input[type="number"]')
	await width.fill('4')
	await width.press('Enter')
	await expect(demo.locator('.tsculpt-demo-status')).toHaveAttribute('data-status', 'rendered', {
		timeout: 90_000,
	})
	await expect(details).toHaveCount(0)
	await expect(demo.locator('canvas')).toBeVisible()
})

test('bézier listing fits desktop width with sidebar visible', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 900 })
	await page.goto('/docs/parametric-curves.html')
	const fits = await page.evaluate(() => ({
		scrollWidth: document.documentElement.scrollWidth,
		innerWidth: window.innerWidth,
	}))
	expect(fits.scrollWidth).toBeLessThanOrEqual(fits.innerWidth + 1)
	const listing = page.locator('div[class*="language-"] pre').first()
	expect(await listing.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
})
