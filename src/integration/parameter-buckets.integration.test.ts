import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import coatRack from '../../example/coat-rack.sculpt'
import { centerHooks, foot, sideHooks } from '../../example/coat-rack.sculpt'
import { pin, socket } from '../../example/parameters/shared-parameters.sculpt'
import { withDiagnostics } from '../core'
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

async function drivenCaptured<T extends (args: any) => any>(
	file: string,
	name: string,
	fn: T,
	values: Record<string, unknown>
): Promise<{ mesh: Awaited<ReturnType<T>>; messages: string[] }> {
	const { bindings, conflicts } = extractParameterMetadata(
		readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8')
	)
	if (conflicts.length > 0) throw new Error(JSON.stringify(conflicts))
	const outcome = await withDiagnostics(async () =>
		resolveComputable(fn(reconstructParameterArguments(bindings[name] ?? [], values)))
	)
	return {
		mesh: outcome.value as Awaited<ReturnType<T>>,
		messages: outcome.diagnostics
			.filter((d) => d.severity === 'info')
			.map((d) => d.message),
	}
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

	it('validates impossible walls at the range edge instead of building a broken socket', async () => {
		await expect(foot({ 'Rod diameter': 44 })).rejects.toThrow(
			/no wall around the foot socket neck/
		)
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

	it('all four coat-rack exports report the resolved mating-fit allowance at Rod diameter 19', async () => {
		const allowance = 0.15
		const fitLine = `requested ${allowance.toFixed(3)} mm per side`
		const socketLine = 'socket Ø19.300 mm'
		const hub = await drivenCaptured('example/coat-rack.sculpt.ts', 'default', coatRack, {
			'Rod diameter': 19,
		})
		expect(hub.messages.some((m) => m.includes(fitLine) && m.includes(socketLine))).toBe(true)
		expect(hubRingCount(hub.mesh, 9.5 + allowance)).toBeGreaterThanOrEqual(48)
		const hubPreview = await drivenCaptured('example/coat-rack.sculpt.ts', 'default', coatRack, {
			'Rod diameter': 19,
			'Show rods': true,
		})
		expect(hubPreview.messages.some((m) => m.includes(fitLine))).toBe(true)
		expect(vol(hubPreview.mesh)).toBeGreaterThan(vol(hub.mesh))

		for (const [name, fn] of [
			['foot', foot],
			['centerHooks', centerHooks],
			['sideHooks', sideHooks],
		] as const) {
			const result = await drivenCaptured('example/coat-rack.sculpt.ts', name, fn, {
				'Rod diameter': 19,
			})
			expect(vol(result.mesh)).toBeGreaterThan(0)
			expect(
				result.messages.some((m) => m.includes(fitLine) && m.includes(socketLine)),
				`${name}: ${result.messages.join(' | ')}`
			).toBe(true)
		}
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
		// Edges report the scaled resolved bore: Ø10 -> 10.3, Ø30 -> 30.3.
		for (const diameter of [10, 30] as const) {
			const { mesh: hookMesh, messages } = await drivenCaptured(
				'example/coat-rack.sculpt.ts',
				'sideHooks',
				sideHooks,
				{ 'Rod diameter': diameter }
			)
			expect(vol(hookMesh)).toBeGreaterThan(0)
			expect(
				messages.some((m) => m.includes(`socket Ø${(diameter + 0.3).toFixed(3)} mm`))
			).toBe(true)
			const footResult = await drivenCaptured(
				'example/coat-rack.sculpt.ts',
				'foot',
				foot,
				{ 'Rod diameter': diameter }
			)
			expect(vol(footResult.mesh)).toBeGreaterThan(0)
			expect(
				footResult.messages.some((m) => m.includes(`socket Ø${(diameter + 0.3).toFixed(3)} mm`))
			).toBe(true)
		}
	})
})
