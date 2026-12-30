import { describe, expect, it } from 'vitest'
import tsCsg, { generalSubtractStats } from '../algorithms/ts-csg'
import { linearExtrudeBase } from '../core/extrusions'
import { featurePatternBase } from '../core/feature-patterns'
import { box } from '../core/geometries'
import { analyzeGeometry } from '../core/geometry-utils'
import { frameBase } from '../core/local-coordinate-frames'
import { featurePattern, box as publicBox, frame as publicFrame } from '../core/public'
import { ringSector } from '../core/shapes'
import { v3 } from '../core/types/builders'
import type { MeshBase } from '../core/types/mesh'
import { assertRequiredWasmPresent } from './requireWasm'

assertRequiredWasmPresent()
void tsCsg

const OUTER = 36
const INNER = 30
const HEIGHT = 12
const SWEEP = Math.PI / 2
const SEGMENTS = 12
const SITE_IDS = ['site-1', 'site-2', 'site-3', 'site-4', 'site-5', 'site-6'] as const

async function curvedPanel(): Promise<MeshBase> {
	return (await linearExtrudeBase(
		ringSector({
			inner: INNER,
			outer: OUTER,
			start: -SWEEP / 2,
			end: SWEEP / 2,
			segments: SEGMENTS,
		}),
		{ height: HEIGHT }
	)) as MeshBase
}

/** Six mid-chord points on outer wall facets at mid-height, in arc order. */
function curvedPanelCurve(): [number, number, number][] {
	const points: [number, number, number][] = []
	for (const i of [2, 3, 4, 5, 6, 7]) {
		const a0 = -SWEEP / 2 + (SWEEP * i) / SEGMENTS
		const a1 = -SWEEP / 2 + (SWEEP * (i + 1)) / SEGMENTS
		points.push([
			(OUTER * (Math.cos(a0) + Math.cos(a1))) / 2,
			(OUTER * (Math.sin(a0) + Math.sin(a1))) / 2,
			HEIGHT / 2,
		])
	}
	return points
}

function distanceToAxis(
	point: readonly [number, number, number],
	origin: readonly [number, number, number],
	axis: readonly [number, number, number]
): { radial: number; axial: number } {
	const d = [point[0] - origin[0], point[1] - origin[1], point[2] - origin[2]]
	const axial = d[0] * axis[0] + d[1] * axis[1] + d[2] * axis[2]
	const radial = Math.hypot(d[0] - axis[0] * axial, d[1] - axis[1] * axial, d[2] - axis[2] * axial)
	return { radial, axial }
}

describe('generic feature patterns (real Boolean backend)', () => {
	it('cuts five of six hole sites following a curved panel, aligned to local normals, skipping site three', async () => {
		const host = await curvedPanel()
		const hostVolume = analyzeGeometry(host).volume
		const points = curvedPanelCurve()
		const before = generalSubtractStats.calls
		let invocations = 0
		const result = await featurePatternBase({
			host,
			sites: { points, count: points.length },
			ids: [...SITE_IDS],
			exclude: ['site-3'],
			feature: () => {
				invocations++
				return { diameter: 2.2, through: true, segments: 16 }
			},
		})
		expect(result.report.ok, result.report.message).toBe(true)
		expect(result.report.status).toBe('applied')
		expect(result.mesh).toBeDefined()
		expect(invocations).toBe(5)
		// Curved entries route through the real Boolean backend.
		expect(generalSubtractStats.calls).toBeGreaterThan(before)
		// Site identities stay in input order; site three is excluded.
		expect(result.report.sites.map((site) => site.id)).toEqual([...SITE_IDS])
		expect(result.report.sites.map((site) => site.index)).toEqual([0, 1, 2, 3, 4, 5])
		expect(result.report.appliedSites).toEqual(['site-1', 'site-2', 'site-4', 'site-5', 'site-6'])
		expect(result.report.excludedSites).toEqual(['site-3'])
		expect(result.report.sites[2].status).toBe('excluded')
		expect(result.report.sites[2].frame).toBeUndefined()
		expect(result.report.failedSites).toEqual([])

		const out = result.mesh as MeshBase
		const stats = analyzeGeometry(out)
		expect(stats.isWatertight).toBe(true)
		expect(stats.isManifold).toBe(true)
		expect(stats.isConsistentOrientation).toBe(true)
		expect(stats.printability).toBe('printable')
		expect(stats.volume).toBeLessThan(hostVolume)
		// Five through holes of diameter 2.2 through a 6 mm panel wall.
		const removed = hostVolume - stats.volume
		expect(removed).toBeGreaterThan(5 * Math.PI * 1.05 * 1.05 * 5)
		expect(removed).toBeLessThan(5 * Math.PI * 1.15 * 1.15 * 7)

		for (const info of result.report.sites.filter((site) => site.status === 'applied')) {
			expect(info.frame).toBeDefined()
			expect(info.normal).toBeDefined()
			const frame = info.frame!
			const normal = info.normal!
			const dot =
				frame.zAxis[0] * normal[0] + frame.zAxis[1] * normal[1] + frame.zAxis[2] * normal[2]
			expect(dot).toBeCloseTo(-1, 6)
			// The origin lies on the curved outer wall of the panel.
			const radius = Math.hypot(frame.origin[0], frame.origin[1])
			expect(radius).toBeGreaterThan(34)
			expect(radius).toBeLessThan(36.1)
			// The Boolean cut left wall vertices around this local axis through
			// the panel thickness, following the site's local normal.
			const wall = out.vectors.filter((vertex) => {
				const { radial, axial } = distanceToAxis(
					[vertex[0], vertex[1], vertex[2]],
					[frame.origin[0], frame.origin[1], frame.origin[2]],
					[frame.zAxis[0], frame.zAxis[1], frame.zAxis[2]]
				)
				return Math.abs(radial - 1.1) < 0.06 && axial > -0.2 && axial < 6.2
			})
			expect(wall.length).toBeGreaterThanOrEqual(8)
			const axials = wall.map(
				(vertex) =>
					distanceToAxis(
						[vertex[0], vertex[1], vertex[2]],
						[frame.origin[0], frame.origin[1], frame.origin[2]],
						[frame.zAxis[0], frame.zAxis[1], frame.zAxis[2]]
					).axial
			)
			expect(Math.min(...axials)).toBeLessThan(0.5)
			expect(Math.max(...axials)).toBeGreaterThan(5.4)
		}
	})

	it('applies overlapping site cuts in input order and keeps the report order stable', async () => {
		const host = box({ radius: v3(10, 10, 2) })
		const frames = [
			{ id: 'left', frame: frameBase({ origin: v3(-2, 0, 2), z: v3(0, 0, -1) }) },
			{ id: 'right', frame: frameBase({ origin: v3(2, 0, 2), z: v3(0, 0, -1) }) },
		]
		const seen: (string | number)[] = []
		const result = await featurePatternBase({
			host,
			sites: frames,
			feature: (site) => {
				seen.push(site.id)
				return { diameter: 6, through: true, segments: 16 }
			},
		})
		expect(result.report.ok, result.report.message).toBe(true)
		expect(seen).toEqual(['left', 'right'])
		expect(result.report.appliedSites).toEqual(['left', 'right'])
		expect(result.report.sites.map((site) => site.id)).toEqual(['left', 'right'])
		const stats = analyzeGeometry(result.mesh as MeshBase)
		expect(stats.isWatertight).toBe(true)
		expect(stats.isManifold).toBe(true)
		expect(stats.isConsistentOrientation).toBe(true)
		expect(stats.volume).toBeLessThan(analyzeGeometry(host).volume)
	})

	it('reuses one computed frame at two sites through the computed facade', async () => {
		const sharedFrame = publicFrame({ origin: v3(0, 0, 10), z: v3(0, 0, -1) })
		const result = await featurePattern({
			host: publicBox({ radius: v3(10, 10, 10) }),
			sites: [
				{ id: 'a', frame: sharedFrame },
				{ id: 'b', frame: sharedFrame },
			],
			feature: { diameter: 2, through: true, segments: 16 },
		}).compute()
		expect(result.report.ok, result.report.message).toBe(true)
		expect(result.report.appliedSites).toEqual(['a', 'b'])
		for (const info of result.report.sites) {
			expect(info.frame).toBeDefined()
			expect(info.frame!.zAxis[2]).toBeCloseTo(-1, 9)
		}
	})

	it('validates explicit face frames against the host and rejects invalid options', async () => {
		const host = box({ radius: v3(10, 10, 10) })
		const offSurface = await featurePatternBase({
			host,
			sites: [{ id: 'floating', frame: { origin: v3(0, 0, 14), z: v3(0, 0, -1) } }],
			feature: { diameter: 2, through: true },
		})
		expect(offSurface.report.ok).toBe(false)
		expect(offSurface.mesh).toBeUndefined()
		expect(offSurface.report.failedSites[0].id).toBe('floating')
		expect(offSurface.report.failedSites[0].message).toMatch(/leaves the host surface/)
	})
})
