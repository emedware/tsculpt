import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import coatRack from '../../example/coat-rack.sculpt'
import { centerHooks, foot, sideHooks } from '../../example/coat-rack.sculpt'
import { pin, socket } from '../../example/parameters/shared-parameters.sculpt'
import { resolveComputable } from '../core/ts/async'
import { reconstructParameterArguments } from '../core/types/parameters'
import { extractParameterMetadata } from '../vite/paramMetadata'
import { bounds, signedVolume } from './helpers'

// Geometry proof for add-parameter-buckets: drive each export exactly as the
// viewer/CLI do — flat label map in, per-export nested/flat arguments out.
async function driven<T extends (args: any) => any>(
	file: string,
	name: string,
	fn: T,
	values: Record<string, unknown>
): Promise<Awaited<ReturnType<T>>> {
	const { bindings, conflicts } = extractParameterMetadata(
		readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8')
	)
	if (conflicts.length > 0) throw new Error(JSON.stringify(conflicts))
	return resolveComputable(
		fn(reconstructParameterArguments(bindings[name] ?? [], values))
	) as Promise<Awaited<ReturnType<T>>>
}

const vol = (mesh: unknown) => signedVolume(mesh as Parameters<typeof signedVolume>[0])

function sizeX(mesh: unknown): number {
	const b = bounds(mesh as Parameters<typeof bounds>[0])
	return b.maxX - b.minX
}

describe('parameter-buckets (shared labels drive geometry)', () => {
	it('Rod diameter 19 gives pin and socket radius 9.5 before allowances across nested groups', async () => {
		const pinMesh = await driven('example/parameters/shared-parameters.sculpt.ts', 'pin', pin, {
			'Rod diameter': 19,
		})
		const socketMesh = await driven(
			'example/parameters/shared-parameters.sculpt.ts',
			'socket',
			socket,
			{ 'Rod diameter': 19 }
		)
		// Pin: 2 × 9.5 across; socket: 2 × (9.5 + 3) across.
		expect(sizeX(pinMesh)).toBeCloseTo(19, 3)
		expect(sizeX(socketMesh)).toBeCloseTo(25, 3)
	})

	it('coat-rack foot responds to the shared Rod diameter and direct calls use Ø18 defaults', async () => {
		const at18 = await driven('example/coat-rack.sculpt.ts', 'foot', foot, { 'Rod diameter': 18 })
		const at19 = await driven('example/coat-rack.sculpt.ts', 'foot', foot, { 'Rod diameter': 19 })
		expect(vol(at19)).not.toBeCloseTo(vol(at18), 3)
		// Direct calls without arguments still work from declared defaults.
		expect(vol(await resolveComputable(foot()))).toBeCloseTo(vol(at18), 3)
		expect(vol(await resolveComputable(centerHooks()))).toBeGreaterThan(0)
		expect(vol(await resolveComputable(sideHooks()))).toBeGreaterThan(0)
		expect(vol(await resolveComputable(coatRack()))).toBeGreaterThan(0)
	})

	it('validates impossible walls at the range edge instead of building a broken socket', () => {
		expect(() => foot({ 'Rod diameter': 44 })).toThrow(/no wall around the foot socket neck/)
	})

	// --- Round-1 strengthening: every export measured at Ø19 and at range edges ---

	type Pt = { x: number; y: number; z: number }
	const pts = (mesh: unknown): Pt[] => (mesh as { vectors: Pt[] }).vectors

	/** Hub top socket is vertical (axis = Z through origin): count ring vertices at radius r in one z plane. */
	function hubRingCount(mesh: unknown, radius: number): number {
		const byZ = new Map<string, number>()
		for (const p of pts(mesh)) {
			if (Math.abs(Math.hypot(p.x, p.y) - radius) > 0.02) continue
			const key = p.z.toFixed(1)
			byZ.set(key, (byZ.get(key) ?? 0) + 1)
		}
		return Math.max(0, ...byZ.values())
	}

	/** Foot blind stop: bore ring lies exactly boreRadius from the stop point. */
	function footBoreRadius(mesh: unknown, diameter: number): number {
		const bore = diameter / 2 - 0.5
		const tilt = (32 * Math.PI) / 180
		const stop = { x: 0, y: 0, z: 7 + bore * Math.sin(tilt) }
		let max = 0
		for (const p of pts(mesh)) {
			const d = Math.hypot(p.x - stop.x, p.y - stop.y, p.z - stop.z)
			if (d <= bore + 0.05) max = Math.max(max, d)
		}
		return max
	}

	/** Hook mouth ring at z=-16: max |y| within the mouth neighbourhood equals rodRadius. */
	function hookMouthRadius(mesh: unknown, tiltDegrees: number, diameter: number): number {
		const tan = Math.tan((tiltDegrees * Math.PI) / 180)
		const rodRadius = diameter / 2
		let maxY = 0
		for (const p of pts(mesh)) {
			if (Math.abs(p.z + 16) > 0.01) continue
			const dx = p.x + 16 * tan
			if (Math.hypot(dx, p.y) > rodRadius + 1.5) continue
			maxY = Math.max(maxY, Math.abs(p.y))
		}
		return maxY
	}

	it('all four coat-rack exports use radius 9.5 at Rod diameter 19 (measured in geometry)', async () => {
		// hub: printed bore ring radius 9.0 (= 9.5 − 0.5 allowance) and, with rods
		// shown, the preview rod ring itself at radius 9.5.
		const hubPrinted = await driven('example/coat-rack.sculpt.ts', 'default', coatRack, {
			'Rod diameter': 19,
		})
		expect(hubRingCount(hubPrinted, 9.0)).toBeGreaterThanOrEqual(48)
		const hubPreview = await driven('example/coat-rack.sculpt.ts', 'default', coatRack, {
			'Rod diameter': 19,
			'Show rods': true,
		})
		// Preview mode rotates the assembly upright; undo that exact rotation
		// (rotateZ(π/10) then rotateX(−π/2)) to measure in socket coordinates.
		const previewMesh = hubPreview as unknown as { rotateX(a: number): unknown }
		const unrotated = previewMesh.rotateX(Math.PI / 2)
		expect(hubRingCount(unrotated, 9.5)).toBeGreaterThanOrEqual(48)

		// foot: blind-stop bore ring at radius 9.0 before allowances.
		const foot19 = await driven('example/coat-rack.sculpt.ts', 'foot', foot, { 'Rod diameter': 19 })
		expect(footBoreRadius(foot19, 19)).toBeCloseTo(9.0, 1)

		// hooks: mouth ring radius 9.5.
		const center19 = await driven('example/coat-rack.sculpt.ts', 'centerHooks', centerHooks, {
			'Rod diameter': 19,
		})
		expect(hookMouthRadius(center19, 0, 19)).toBeCloseTo(9.5, 1)
		const side19 = await driven('example/coat-rack.sculpt.ts', 'sideHooks', sideHooks, {
			'Rod diameter': 19,
		})
		expect(hookMouthRadius(side19, 12.32842132, 19)).toBeCloseTo(9.5, 1)
	})

	it('Show rods behaves hub-only: changes hub geometry, foot ignores it', async () => {
		const hubOff = await driven('example/coat-rack.sculpt.ts', 'default', coatRack, {
			'Rod diameter': 19,
			'Show rods': false,
		})
		const hubOn = await driven('example/coat-rack.sculpt.ts', 'default', coatRack, {
			'Rod diameter': 19,
			'Show rods': true,
		})
		expect(Math.abs(vol(hubOn))).toBeGreaterThan(Math.abs(vol(hubOff)))
		const footOff = await driven('example/coat-rack.sculpt.ts', 'foot', foot, {
			'Rod diameter': 19,
		})
		const footOn = await driven('example/coat-rack.sculpt.ts', 'foot', foot, {
			'Rod diameter': 19,
			'Show rods': true,
		})
		expect(vol(footOn)).toBeCloseTo(vol(footOff), 6)
	})

	it('range edges Ø10 and Ø30 build valid geometry on every export', async () => {
		const exports_ = [
			['default', coatRack],
			['foot', foot],
			['centerHooks', centerHooks],
			['sideHooks', sideHooks],
		] as const
		for (const diameter of [10, 30]) {
			for (const [name, fn] of exports_) {
				const mesh = await driven('example/coat-rack.sculpt.ts', name, fn, {
					'Rod diameter': diameter,
				})
				const volume = vol(mesh)
				expect(Number.isFinite(volume), `${name} Ø${diameter} volume finite`).toBe(true)
				expect(Math.abs(volume), `${name} Ø${diameter} volume nonzero`).toBeGreaterThan(0)
			}
		}
		// Edges scale the measured radii too: hook mouth 5 at Ø10, 15 at Ø30.
		const hooks10 = await driven('example/coat-rack.sculpt.ts', 'sideHooks', sideHooks, {
			'Rod diameter': 10,
		})
		expect(hookMouthRadius(hooks10, 12.32842132, 10)).toBeCloseTo(5, 1)
		const hooks30 = await driven('example/coat-rack.sculpt.ts', 'sideHooks', sideHooks, {
			'Rod diameter': 30,
		})
		expect(hookMouthRadius(hooks30, 12.32842132, 30)).toBeCloseTo(15, 1)
		const foot30 = await driven('example/coat-rack.sculpt.ts', 'foot', foot, { 'Rod diameter': 30 })
		expect(footBoreRadius(foot30, 30)).toBeCloseTo(14.5, 1)
	})
})
