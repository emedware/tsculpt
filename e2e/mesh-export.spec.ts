import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

// Fixture: example/export-fixture.sculpt.ts — an asymmetric box with a
// user-editable Width parameter, translated in tsculpt coordinates by
// (100, 200, 300). Defaults are extent 10 (x) x 6 (y) x 14 (z); export
// preserves source coordinates (matching the CLI exporter), so downloaded
// geometry has centre (100, 200, 300) and sizes (Width, 6, 14). Changing
// Width from 10 to 26 before export must therefore produce sizes (26, 6, 14)
// and volume 26*6*14 = 2184 — proving the download contains the *current* mesh.
const URL = '/module/export-fixture'
const DEFAULT_WIDTH = 10
const CHANGED_WIDTH = 26
const HEIGHT = 6
const DEPTH = 14
const TRANSLATE = [100, 200, 300] as const // tsculpt (x, y, z)

// A triangle is three vertices; a vertex is an [x, y, z] number tuple.
type Tri = number[][]

function signedVolume(tris: Tri[]): number {
	let v = 0
	for (const [a, b, c] of tris)
		v +=
			(a[0] * (b[1] * c[2] - b[2] * c[1]) -
				a[1] * (b[0] * c[2] - b[2] * c[0]) +
				a[2] * (b[0] * c[1] - b[1] * c[0])) /
			6
	return v
}

function bounds(tris: Tri[]) {
	const mins = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY]
	const maxs = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY]
	for (const t of tris)
		for (const v of t)
			for (let i = 0; i < 3; i++) {
				mins[i] = Math.min(mins[i], v[i])
				maxs[i] = Math.max(maxs[i], v[i])
			}
	return { mins, maxs, sizes: maxs.map((m, i) => m - mins[i]) }
}

// Corners of the expected exported box, built independently of the exporter:
// tsculpt box corners are center +- (W,H,D)/2, and export preserves source
// coordinates, so the mins are (cx-W/2, cy-H/2, cz-D/2) and sizes (W, H, D).
function expectedTriangles(width: number): Tri[] {
	const [cx, cy, cz] = TRANSLATE
	const mins = [cx - width / 2, cy - HEIGHT / 2, cz - DEPTH / 2]
	const sizes = [width, HEIGHT, DEPTH]
	const c: number[][] = []
	for (const x of [0, 1])
		for (const y of [0, 1])
			for (const z of [0, 1])
				c.push([mins[0] + x * sizes[0], mins[1] + y * sizes[1], mins[2] + z * sizes[2]])
	// c index bits: [x][y][z] with x outermost from construction ordering
	const v = (x: number, y: number, z: number) => c[x * 4 + y * 2 + z]
	const quad = (a: number[], b: number[], d: number[], e: number[]): Tri[] => [
		[a, b, d],
		[a, d, e],
	]
	return [
		...quad(v(0, 0, 0), v(1, 0, 0), v(1, 1, 0), v(0, 1, 0)),
		...quad(v(0, 0, 1), v(1, 0, 1), v(1, 1, 1), v(0, 1, 1)),
		...quad(v(0, 0, 0), v(1, 0, 0), v(1, 0, 1), v(0, 0, 1)),
		...quad(v(0, 1, 0), v(1, 1, 0), v(1, 1, 1), v(0, 1, 1)),
		...quad(v(0, 0, 0), v(0, 1, 0), v(0, 1, 1), v(0, 0, 1)),
		...quad(v(1, 0, 0), v(1, 1, 0), v(1, 1, 1), v(1, 0, 1)),
	]
}

// JSCAD generalize() may choose either diagonal when triangulating a quad
// face, so compare *faces* rather than exact diagonals: group triangles by
// their (axis-aligned) plane, then assert each face has exactly 2 triangles
// whose vertex union is the expected quad's 4 corners, is non-degenerate,
// and is outward-wound (normal points away from box centre). Bounds and
// positive signed volume are asserted too.
function planeOf(tri: Tri): [number, number, number] {
	const [a, b, c] = tri
	const ux = b[0] - a[0]
	const uy = b[1] - a[1]
	const uz = b[2] - a[2]
	const vx = c[0] - a[0]
	const vy = c[1] - a[1]
	const vz = c[2] - a[2]
	return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]
}
function expectExactGeometry(tris: Tri[], width: number) {
	const expected = expectedTriangles(width)
	expect(tris).toHaveLength(expected.length)
	const centre = [TRANSLATE[0], TRANSLATE[1], TRANSLATE[2]]
	const axisKey = (tri: Tri) => {
		const n = planeOf(tri)
		const axis =
			Math.abs(n[0]) >= Math.abs(n[1]) && Math.abs(n[0]) >= Math.abs(n[2])
				? 0
				: Math.abs(n[1]) >= Math.abs(n[2])
					? 1
					: 2
		return `${axis}:${Math.round(tri[0][axis] * 1000) / 1000}`
	}
	const group = (list: Tri[]) => {
		const m = new Map<string, Tri[]>()
		for (const tri of list) {
			const k = axisKey(tri)
			m.set(k, [...(m.get(k) ?? []), tri])
		}
		return m
	}
	const expFaces = group(expected)
	const gotFaces = group(tris)
	expect([...gotFaces.keys()].sort()).toEqual([...expFaces.keys()].sort())
	for (const [key, expTris] of expFaces) {
		const gotTris = gotFaces.get(key) ?? []
		expect(gotTris, `face ${key}`).toHaveLength(expTris.length)
		const canon = (vs: number[][]) =>
			[...new Set(vs.map((v) => v.map((n) => Math.round(n * 1000)).join(',')))].sort()
		expect(canon(gotTris.flat()), `face ${key} corners`).toEqual(canon(expTris.flat()))
		const uniqueTriangles = new Set(gotTris.map((tri) => canon(tri).join('|')))
		expect(uniqueTriangles.size, `face ${key} distinct triangles`).toBe(2)
		const shared = gotTris[0].filter((vertex) =>
			gotTris[1].some((other) => vertex.every((value, i) => Math.abs(value - other[i]) < 0.001))
		)
		expect(shared, `face ${key} shared diagonal`).toHaveLength(2)
		const faceAxis = Number(key.split(':')[0])
		for (let coordinate = 0; coordinate < 3; coordinate++) {
			if (coordinate !== faceAxis)
				expect((shared[0][coordinate] + shared[1][coordinate]) / 2).toBeCloseTo(
					centre[coordinate],
					3
				)
		}
		let area = 0
		for (const tri of gotTris) {
			const n = planeOf(tri)
			const mag2 = n[0] * n[0] + n[1] * n[1] + n[2] * n[2]
			expect(mag2).toBeGreaterThan(0) // non-degenerate
			area += Math.sqrt(mag2) / 2
			// Outward winding: normal must point away from box centre.
			const axis = key.startsWith('0:') ? 0 : key.startsWith('1:') ? 1 : 2
			const outward = tri[0][axis] >= centre[axis] ? 1 : -1
			expect(Math.sign(n[axis])).toBe(outward)
		}
		const axis = Number(key.split(':')[0])
		const dimensions = [width, HEIGHT, DEPTH].filter((_, i) => i !== axis)
		expect(area).toBeCloseTo(dimensions[0] * dimensions[1], 1)
	}
	const { mins, sizes } = bounds(tris)
	const expMins = [TRANSLATE[0] - width / 2, TRANSLATE[1] - HEIGHT / 2, TRANSLATE[2] - DEPTH / 2]
	mins.forEach((m, i) => expect(m).toBeCloseTo(expMins[i], 3))
	sizes.forEach((s, i) => expect(s).toBeCloseTo([width, HEIGHT, DEPTH][i], 3))
	expect(signedVolume(tris)).toBeGreaterThan(0)
	expect(signedVolume(tris)).toBeCloseTo(width * DEPTH * HEIGHT, 1)
}

async function decodeStl(path: string): Promise<Tri[]> {
	const fs = await import('node:fs')
	const pth = path
	const buf = fs.readFileSync(pth)
	expect(buf.byteLength).toBeGreaterThanOrEqual(84)
	const count = buf.readUInt32LE(80)
	expect(count).toBe(12)
	expect(buf.byteLength).toBe(84 + count * 50)
	const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
	const tris: Tri[] = []
	for (let i = 0; i < count; i++) {
		const off = 84 + i * 50
		tris.push(
			[0, 1, 2].map((v) => {
				const o = off + 12 + v * 12
				return [
					view.getFloat32(o, true),
					view.getFloat32(o + 4, true),
					view.getFloat32(o + 8, true),
				]
			})
		)
	}
	return tris
}

async function decodeObj(path: string): Promise<Tri[]> {
	const fs = await import('node:fs')
	const text = fs.readFileSync(path, 'utf8')
	const verts: number[][] = []
	const tris: Tri[] = []
	for (const line of text.split('\n')) {
		const p = line.trim().split(/\s+/)
		if (p[0] === 'v') verts.push([+p[1], +p[2], +p[3]])
		else if (p[0] === 'f') {
			const idx = p.slice(1).map((t) => Number.parseInt(t.split('/')[0], 10))
			for (const i of idx) {
				expect(i).toBeGreaterThanOrEqual(1)
				expect(i).toBeLessThanOrEqual(verts.length)
			}
			for (let i = 1; i < idx.length - 1; i++)
				tris.push([verts[idx[0] - 1], verts[idx[i] - 1], verts[idx[i + 1] - 1]])
		}
	}
	return tris
}

async function gotoViewer(page: Page) {
	await page.goto(URL)
	await page.waitForSelector('canvas', { timeout: 30_000 })
}

async function setWidth(page: Page, width: number) {
	// The Width parameter renders a Decimal slider + InputNumber in the
	// Parameters panel. The InputNumber input is the editable one.
	const param = page.locator('.parameter', { hasText: 'Width' }).first()
	await expect(param).toBeVisible()
	const input = param.locator('input').last()
	await input.click()
	await input.fill(String(width))
	await input.press('Enter')
	await expect(input).toHaveValue(String(width))
}

async function exportAndDownload(page: Page, format: 'STL' | 'OBJ', width: number): Promise<Tri[]> {
	await page.getByText('Export', { exact: true }).first().click()
	await page.getByText(`Export ${format}`, { exact: true }).click()
	await expect(page.locator('.p-dialog')).toBeVisible()
	await expect(page.locator('.export-stats')).toContainText(format)
	// openExportDialog resolves the current computed mesh. Check its volume
	// before downloading so a stale parameter result cannot pass silently.
	const volume = page
		.locator('.export-stats .stat-row')
		.filter({ hasText: 'Volume:' })
		.locator('.stat-value')
	await expect(volume).toHaveText((width * HEIGHT * DEPTH).toFixed(3))
	const [download] = await Promise.all([
		page.waitForEvent('download', { timeout: 30_000 }),
		// Long click timeout: the dialog footer re-renders (detaching the
		// button) while export stats resolve, which can keep the button
		// "unstable" well past the default action timeout under load.
		page
			.getByRole('button', { name: 'Export' })
			.last()
			.click({ timeout: 60_000 }),
	])
	expect(download.suggestedFilename()).toMatch(new RegExp(`\\.${format.toLowerCase()}$`, 'i'))
	const path = await download.path()
	expect(path).toBeTruthy()
	return format === 'STL' ? decodeStl(path!) : decodeObj(path!)
}

test.describe('Mesh export downloads', () => {
	test('STL download contains the exact current (parameter-changed) mesh', async ({ page }) => {
		const errors: string[] = []
		page.on('pageerror', (e) => errors.push(e.message))
		page.on('console', (m) => {
			if (m.type() === 'error') errors.push(m.text())
		})
		await gotoViewer(page)
		// Default geometry first.
		expectExactGeometry(await exportAndDownload(page, 'STL', DEFAULT_WIDTH), DEFAULT_WIDTH)
		// Change Width, then export again: the download must reflect the new mesh.
		await setWidth(page, CHANGED_WIDTH)
		expectExactGeometry(await exportAndDownload(page, 'STL', CHANGED_WIDTH), CHANGED_WIDTH)
		expect(errors).toEqual([])
	})

	test('OBJ download contains the exact current (parameter-changed) mesh', async ({ page }) => {
		const errors: string[] = []
		page.on('pageerror', (e) => errors.push(e.message))
		page.on('console', (m) => {
			if (m.type() === 'error') errors.push(m.text())
		})
		await gotoViewer(page)
		expectExactGeometry(await exportAndDownload(page, 'OBJ', DEFAULT_WIDTH), DEFAULT_WIDTH)
		await setWidth(page, CHANGED_WIDTH)
		expectExactGeometry(await exportAndDownload(page, 'OBJ', CHANGED_WIDTH), CHANGED_WIDTH)
		expect(errors).toEqual([])
	})
})
