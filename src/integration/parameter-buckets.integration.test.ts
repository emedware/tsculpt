import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { centerHooks, hub as coatRack, foot, sideHooks } from '../../example/coat-rack.sculpt'
import { calibrationRecords as fixtureCalibrations } from '../../example/integration-calibrations.mjs'
import { pin, socket } from '../../example/parameters/shared-parameters.sculpt'
import { ContourBase, matingProfiles, v2, withPrintingEvaluation } from '../core'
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
	return withPrintingEvaluation({ values: {}, calibrationRecords: fixtureCalibrations }, () =>
		resolveComputable(fn(reconstructParameterArguments(bindings[name] ?? [], values)))
	) as Promise<Awaited<ReturnType<T>>>
}

async function rackMatingReport(diameter: number) {
	const profile = ContourBase.from(
		Array.from({ length: 64 }, (_, i) => {
			const a = (2 * Math.PI * i) / 64
			return v2((diameter / 2) * Math.cos(a), (diameter / 2) * Math.sin(a))
		})
	)
	return withPrintingEvaluation(
		{ values: {}, calibrationRecords: fixtureCalibrations },
		() => matingProfiles(profile).report
	)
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
		const direct = (fn: () => unknown) =>
			withPrintingEvaluation({ values: {}, calibrationRecords: fixtureCalibrations }, () =>
				resolveComputable(fn())
			)
		expect(vol(await direct(foot))).toBeCloseTo(vol(at18), 3)
		expect(vol(await direct(centerHooks))).toBeGreaterThan(0)
		expect(vol(await direct(sideHooks))).toBeGreaterThan(0)
		expect(vol(await direct(coatRack))).toBeGreaterThan(0)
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

	it('all four coat-rack exports use the resolved mating-fit profiles at Rod diameter 19', async () => {
		const allowance = 0.15
		const fit = await rackMatingReport(19)
		expect(fit.allowanceSource).toBe('calibration')
		expect(fit.requestedClearancePerSideMm).toBeCloseTo(allowance, 6)
		expect(fit.nominalBoreDiameterMm).toBeCloseTo(19.3, 6)
		const hub = await driven('example/coat-rack.sculpt.ts', 'hub', coatRack, {
			'Rod diameter': 19,
		})
		expect(hubRingCount(hub, 9.5 + allowance)).toBeGreaterThanOrEqual(48)
		const hubPreview = await driven('example/coat-rack.sculpt.ts', 'hub', coatRack, {
			'Rod diameter': 19,
			'Show rods': true,
		})
		expect(vol(hubPreview)).toBeGreaterThan(vol(hub))

		for (const [name, fn] of [
			['foot', foot],
			['centerHooks', centerHooks],
			['sideHooks', sideHooks],
		] as const) {
			const mesh = await driven('example/coat-rack.sculpt.ts', name, fn, {
				'Rod diameter': 19,
			})
			expect(vol(mesh)).toBeGreaterThan(0)
		}
	})

	it('Show rods behaves hub-only: changes hub geometry, foot ignores it', async () => {
		const hubOff = await driven('example/coat-rack.sculpt.ts', 'hub', coatRack, {
			'Rod diameter': 19,
			'Show rods': false,
		})
		const hubOn = await driven('example/coat-rack.sculpt.ts', 'hub', coatRack, {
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
			['hub', coatRack],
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
		// Edges resolve the scaled bore: Ø10 -> 10.3, Ø30 -> 30.3.
		for (const diameter of [10, 30] as const) {
			const hookMesh = await driven('example/coat-rack.sculpt.ts', 'sideHooks', sideHooks, {
				'Rod diameter': diameter,
			})
			expect(vol(hookMesh)).toBeGreaterThan(0)
			expect((await rackMatingReport(diameter)).nominalBoreDiameterMm).toBeCloseTo(
				diameter + 0.3,
				6
			)
			const footMesh = await driven('example/coat-rack.sculpt.ts', 'foot', foot, {
				'Rod diameter': diameter,
			})
			expect(vol(footMesh)).toBeGreaterThan(0)
		}
	})
})
