import { describe, expect, expectTypeOf, it } from 'vitest'
import { generalSubtractStats } from '../algorithms/ts-csg'
import { invalidateComputations, isComputed } from './computed/base'
import { lift } from './computed/factories'
import type { Computed } from './computed/types'
import { linearExtrude } from './extrusions'
import { featurePatternBase } from './feature-patterns'
import type { FeaturePatternResult } from './feature-patterns'
import { box } from './geometries'
import { analyzeGeometry } from './geometry-utils'
import { frameBase } from './local-coordinate-frames'
import { featurePattern, box as publicBox, frame as publicFrame } from './public'
import { rect } from './shapes'
import type { MaybePromise } from './ts/async'
import { v3 } from './types/builders'
import { type AMesh, MeshBase } from './types/mesh'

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

describe('generic feature patterns', () => {
	it('type-level: public computed facade, concrete base and mesh method agree', () => {
		const host = box({}) as unknown as AMesh
		const computed = featurePattern({
			host: box({}),
			sites: [{ origin: v3(0, 0, 10), z: v3(0, 0, -1) }],
			feature: { diameter: 1, through: true },
		})
		expectTypeOf(computed).toEqualTypeOf<Computed<FeaturePatternResult>>()
		expectTypeOf<
			Awaited<ReturnType<typeof featurePatternBase>>
		>().toEqualTypeOf<FeaturePatternResult>()
		expectTypeOf(host.featurePattern({ sites: [], feature: { diameter: 1 } })).toEqualTypeOf<
			MaybePromise<FeaturePatternResult>
		>()
		expect(isComputed(computed)).toBe(true)
	})

	it('batches independent hole sites into one edit and keeps site identities in order', async () => {
		const host = box({ radius: v3(10, 10, 10) })
		const before = generalSubtractStats.calls
		let invocations = 0
		const result = await featurePatternBase({
			host,
			sites: [
				{ id: 'a', frame: frameBase({ origin: v3(-5, 0, 10), z: v3(0, 0, -1) }) },
				{ id: 'b', frame: frameBase({ origin: v3(0, 0, 10), z: v3(0, 0, -1) }) },
				{ id: 'c', frame: frameBase({ origin: v3(5, 0, 10), z: v3(0, 0, -1) }) },
			],
			exclude: ['b'],
			feature: (site) => {
				invocations++
				expect(site.frame.origin).toEqual([site.origin[0], site.origin[1], site.origin[2]])
				return { diameter: 2, through: true }
			},
		})
		expect(result.report.ok, result.report.message).toBe(true)
		expect(result.report.status).toBe('applied')
		expect(result.report.appliedSites).toEqual(['a', 'c'])
		expect(result.report.excludedSites).toEqual(['b'])
		expect(result.report.sites.map((site) => site.id)).toEqual(['a', 'b', 'c'])
		expect(result.report.sites.map((site) => site.index)).toEqual([0, 1, 2])
		expect(result.report.sites[1].status).toBe('excluded')
		expect(result.report.sites[1].frame).toBeUndefined()
		expect(invocations).toBe(2)
		// Independent planar cuts take the batched direct path, not subtraction.
		expect(generalSubtractStats.calls).toBe(before)
		const out = result.mesh as MeshBase
		const stats = analyzeGeometry(out)
		expect(stats.isWatertight).toBe(true)
		expect(stats.isManifold).toBe(true)
		expect(stats.isConsistentOrientation).toBe(true)
		expect(stats.printability).toBe('printable')
		expect(stats.volume).toBeLessThan(analyzeGeometry(host).volume)
		// Each applied site is oriented inward along the top face normal.
		for (const info of result.report.sites.filter((site) => site.status === 'applied')) {
			expect(info.normal![0]).toBeCloseTo(0, 9)
			expect(info.normal![1]).toBeCloseTo(0, 9)
			expect(info.normal![2]).toBeCloseTo(1, 9)
			expect(info.frame!.zAxis[2]).toBeCloseTo(-1, 6)
			const ring = out.vectors.filter((vertex) => {
				const { radial, axial } = distanceToAxis(
					[vertex[0], vertex[1], vertex[2]],
					[info.frame!.origin[0], info.frame!.origin[1], info.frame!.origin[2]],
					[info.frame!.zAxis[0], info.frame!.zAxis[1], info.frame!.zAxis[2]]
				)
				return Math.abs(radial - 1) < 0.05 && Math.abs(axial) < 0.1
			})
			expect(ring.length).toBeGreaterThanOrEqual(6)
		}
	})

	it('samples curve sites by arc distance on a planar face and supports closed curves', async () => {
		const host = box({ radius: v3(10, 10, 10) })
		// All points lie on the top face at z = 10; the curve runs along x.
		const points: [number, number, number][] = [
			[-6, 0, 10],
			[-2, 0, 10],
			[2, 0, 10],
			[6, 0, 10],
		]
		const result = await featurePatternBase({
			host,
			sites: { points, distances: [0, 4, 12], xHint: v3(0, 1, 0) },
			ids: ['a', 'b', 'c'],
			feature: { diameter: 2, through: true },
		})
		expect(result.report.ok, result.report.message).toBe(true)
		expect(result.report.appliedSites).toEqual(['a', 'b', 'c'])
		for (const info of result.report.sites) {
			const frame = info.frame!
			const dot =
				frame.zAxis[0] * info.normal![0] +
				frame.zAxis[1] * info.normal![1] +
				frame.zAxis[2] * info.normal![2]
			expect(dot).toBeCloseTo(-1, 6)
			expect(frame.origin[2]).toBeCloseTo(10, 9)
		}
		// Closed curve around the top face with count 4 places sites at the
		// four distinct corners without duplicating the closing endpoint.
		const loopPoints: [number, number, number][] = [
			[-6, -6, 10],
			[-6, 6, 10],
			[6, 6, 10],
			[6, -6, 10],
		]
		const closed = await featurePatternBase({
			host,
			sites: { points: loopPoints, count: 4, closed: true },
			feature: { diameter: 1.4, through: true },
		})
		expect(closed.report.sites).toHaveLength(4)
		expect(closed.report.ok, closed.report.message).toBe(true)
	})

	it('reports an unresolved site that leaves the host surface without invoking features or committing a partial pattern', async () => {
		const host = box({ radius: v3(10, 10, 10) })
		const points: [number, number, number][] = [
			[-6, 0, 10],
			[15, 0, 10],
			[6, 0, 10],
		]
		let invoked = 0
		const result = await featurePatternBase({
			host,
			sites: { points, distances: [0, 21, 30] },
			ids: ['site-1', 'site-2', 'site-3'],
			exclude: ['site-3'],
			feature: () => {
				invoked++
				return { diameter: 2, through: true }
			},
		})
		expect(invoked).toBe(0)
		expect(result.report.ok).toBe(false)
		expect(result.report.status).toBe('unresolved')
		expect(result.mesh).toBeUndefined()
		expect(result.report.appliedSites).toEqual([])
		expect(result.report.excludedSites).toEqual(['site-3'])
		expect(result.report.failedSites).toHaveLength(1)
		expect(result.report.failedSites[0].id).toBe('site-2')
		expect(result.report.failedSites[0].index).toBe(1)
		expect(result.report.failedSites[0].message).toMatch(/leaves the host surface/)
		expect(result.report.sites[1].status).toBe('failed')
		expect(result.report.sites[2].status).toBe('excluded')
	})

	it('reports a failing feature result for its site without committing a partial pattern', async () => {
		const host = box({ radius: v3(10, 10, 10) })
		const result = await featurePatternBase({
			host,
			sites: [
				{ id: 'top', frame: frameBase({ origin: v3(0, 0, 10), z: v3(0, 0, -1) }) },
				{ id: 'bad', frame: frameBase({ origin: v3(4, 0, 10), z: v3(0, 0, -1) }) },
			],
			feature: (site) => {
				if (site.id === 'bad') throw new Error('intentional feature failure')
				return { diameter: 2, through: true }
			},
		})
		expect(result.report.ok).toBe(false)
		expect(result.mesh).toBeUndefined()
		expect(result.report.failedSites[0].id).toBe('bad')
		expect(result.report.failedSites[0].message).toBe('intentional feature failure')
		expect(result.report.appliedSites).toEqual([])
	})

	it('keeps explicit-frame site order and exclusions when unrelated host faces are resampled', async () => {
		const base = box({ radius: v3(10, 10, 5) })
		const frames = [
			{ id: 'top-a', frame: frameBase({ origin: v3(-5, 2.5, 5), z: v3(0, 0, -1) }) },
			{ id: 'top-b', frame: frameBase({ origin: v3(5, 0, 5), z: v3(0, 0, -1) }) },
			{ id: 'bottom', frame: frameBase({ origin: v3(5, 0, -5), z: v3(0, 0, 1) }) },
		]
		const coarse = await featurePatternBase({
			host: base,
			sites: frames,
			exclude: ['top-b'],
			feature: { diameter: 2, through: true },
		})
		expect(coarse.report.ok, coarse.report.message).toBe(true)
		expect(coarse.report.appliedSites).toEqual(['top-a', 'bottom'])
		expect(coarse.report.excludedSites).toEqual(['top-b'])
		expect(coarse.report.sites.map((site) => site.id)).toEqual(['top-a', 'top-b', 'bottom'])

		// Resample the side faces (the extrusion subdivides its height into many
		// coplanar bands) without moving the surface; explicit frames on the
		// top/bottom faces stay valid and site order/exclusions survive.
		const resampled = (await linearExtrude(rect({ size: 20 }), {
			height: 10,
			center: true,
		}).compute()) as MeshBase
		expect(resampled.faces.length).toBeGreaterThan(base.faces.length)
		const fine = await featurePatternBase({
			host: resampled,
			sites: frames,
			exclude: ['top-b'],
			feature: { diameter: 2, through: true },
		})
		expect(fine.report.ok, fine.report.message).toBe(true)
		expect(fine.report.appliedSites).toEqual(['top-a', 'bottom'])
		expect(fine.report.excludedSites).toEqual(['top-b'])
		expect(fine.report.sites.map((site) => site.id)).toEqual(['top-a', 'top-b', 'bottom'])
		for (const info of fine.report.sites.filter((site) => site.status === 'applied')) {
			expect(info.frame).toBeDefined()
			expect(info.normal).toBeDefined()
			const dot =
				info.frame!.zAxis[0] * info.normal![0] +
				info.frame!.zAxis[1] * info.normal![1] +
				info.frame!.zAxis[2] * info.normal![2]
			expect(dot).toBeCloseTo(-1, 6)
		}
		expect(analyzeGeometry(fine.mesh as MeshBase).printability).toBe('printable')
	})

	it('samples face coordinates on a selected coplanar face and supports cutter-mesh features', async () => {
		const host = box({ radius: v3(20, 12, 3) })
		const top = host.select('top', {
			kind: 'face',
			predicate: (face) => face.normal[2] > 0.9,
		})
		const result = await featurePatternBase({
			host,
			sites: {
				face: top,
				coordinates: [
					[-10, 0],
					[0, 0],
					[10, 0],
				],
			},
			ids: ['left', 'middle', 'right'],
			exclude: [1],
			feature: { diameter: 4, through: true },
		})
		expect(result.report.ok, result.report.message).toBe(true)
		expect(result.report.appliedSites).toEqual(['left', 'right'])
		expect(result.report.excludedSites).toEqual(['middle'])
		for (const info of result.report.sites.filter((site) => site.status === 'applied')) {
			const dot =
				info.frame!.zAxis[0] * info.normal![0] +
				info.frame!.zAxis[1] * info.normal![1] +
				info.frame!.zAxis[2] * info.normal![2]
			expect(dot).toBeCloseTo(-1, 6)
		}
		// A cutter mesh returned per site is subtracted in site order.
		const cutters = await featurePatternBase({
			host,
			sites: {
				face: top,
				coordinates: [
					[-10, 0],
					[10, 0],
				],
			},
			orientation: 'inward',
			feature: (site) => {
				const cutter = box({ radius: v3(1.5, 1.5, 5), center: v3(0, 0, 0) })
				return frameBase({
					origin: v3(site.origin[0], site.origin[1], 0),
					z: v3(0, 0, 1),
				}).place(cutter)
			},
		})
		expect(cutters.report.ok, cutters.report.message).toBe(true)
		expect(cutters.report.appliedSites).toEqual([0, 1])
		expect(analyzeGeometry(cutters.mesh as MeshBase).volume).toBeLessThan(
			analyzeGeometry(host).volume
		)
	})

	it('reports an unresolved face selection without a partial pattern', async () => {
		const host = box({ radius: v3(10, 10, 10) })
		const handle = host.select('top', {
			kind: 'face',
			predicate: (face) => face.normal[2] > 0.9,
		})
		const other = box({ radius: v3(20, 20, 20) })
		const result = await featurePatternBase({
			host: other,
			sites: { face: handle, coordinates: [[0, 0]] },
			feature: { diameter: 2, through: true },
		})
		expect(result.report.ok).toBe(false)
		expect(result.report.status).toBe('unresolved')
		expect(result.mesh).toBeUndefined()
		expect(result.report.failedSites[0].message).toMatch(/face selection|leaves|selected face/)
	})

	it('recomputes through the public computed API and keeps site identities after parameter edits', async () => {
		let diameter = 2
		const host = box({ radius: v3(10, 10, 10) })
		const frames = lift(() => [
			{ id: 'site-1', frame: frameBase({ origin: v3(-6, 0, 10), z: v3(0, 0, -1) }) },
			{ id: 'site-2', frame: frameBase({ origin: v3(-2, 0, 10), z: v3(0, 0, -1) }) },
			{ id: 'site-3', frame: frameBase({ origin: v3(2, 0, 10), z: v3(0, 0, -1) }) },
			{ id: 'site-4', frame: frameBase({ origin: v3(6, 0, 10), z: v3(0, 0, -1) }) },
		])()
		const result = featurePattern({
			host,
			sites: frames,
			exclude: ['site-3'],
			feature: lift(() => ({ diameter, through: true }))(),
		})
		expect(isComputed(result)).toBe(true)
		const first = await result.compute()
		expect(first.report.ok, first.report.message).toBe(true)
		expect(first.report.appliedSites).toEqual(['site-1', 'site-2', 'site-4'])
		expect(first.report.excludedSites).toEqual(['site-3'])
		const firstVolume = first.report.volume!

		diameter = 3
		invalidateComputations(result as never)
		const second = await result.compute()
		expect(second.report.ok, second.report.message).toBe(true)
		expect(second.report.appliedSites).toEqual(first.report.appliedSites)
		expect(second.report.excludedSites).toEqual(first.report.excludedSites)
		expect(second.report.sites.map((site) => site.id)).toEqual([
			'site-1',
			'site-2',
			'site-3',
			'site-4',
		])
		expect(second.report.volume!).toBeLessThan(firstVolume)
	})

	it('reports a site that leaves the surface after a computed host edit without a partial mesh', async () => {
		let halfHeight = 10
		const host = lift(() => box({ radius: v3(10, 10, halfHeight) }))()
		const result = featurePattern({
			host,
			sites: [{ id: 'top', frame: frameBase({ origin: v3(0, 0, 10), z: v3(0, 0, -1) }) }],
			feature: { diameter: 2, through: true },
		})
		const first = await result.compute()
		expect(first.report.ok, first.report.message).toBe(true)
		halfHeight = 6
		invalidateComputations(result as never)
		const second = await result.compute()
		expect(second.report.ok).toBe(false)
		expect(second.report.status).toBe('unresolved')
		expect(second.mesh).toBeUndefined()
		expect(second.report.failedSites[0].id).toBe('top')
		expect(second.report.failedSites[0].message).toMatch(/leaves the host surface/)
	})

	it('computed facade observes plain option mutations between evaluations', async () => {
		const sites = [{ id: 'a', frame: frameBase({ origin: v3(-4, 0, 10), z: v3(0, 0, -1) }) }]
		const exclude: (string | number)[] = []
		const pattern = featurePattern({
			host: publicBox({ radius: v3(10, 10, 10) }),
			sites,
			exclude,
			feature: { diameter: 2, through: true },
		})
		const first = await pattern.compute()
		expect(first.report.ok, first.report.message).toBe(true)
		expect(first.report.appliedSites).toEqual(['a'])
		expect(first.report.excludedSites).toEqual([])

		sites.push({
			id: 'b',
			frame: frameBase({ origin: v3(4, 0, 10), z: v3(0, 0, -1) }),
		})
		exclude.push('a')
		const second = await pattern.compute()
		expect(second.report.ok, second.report.message).toBe(true)
		expect(second.report.appliedSites).toEqual(['b'])
		expect(second.report.excludedSites).toEqual(['a'])
		expect(second.report.sites.map((site) => site.id)).toEqual(['a', 'b'])
		expect(second.report.volume!).toBeCloseTo(first.report.volume!, 6)

		exclude.length = 0
		const third = await pattern.compute()
		expect(third.report.ok, third.report.message).toBe(true)
		expect(third.report.appliedSites).toEqual(['a', 'b'])
		expect(third.report.excludedSites).toEqual([])
		expect(third.report.volume!).toBeLessThan(first.report.volume!)
	})

	it('mesh.featurePattern resolves nested computed frame inputs on a computed mesh', async () => {
		const computed = await publicBox({ radius: v3(10, 10, 10) })
			.featurePattern({
				sites: [
					{
						id: 'a',
						frame: publicFrame({ origin: v3(0, 0, 10), z: v3(0, 0, -1) }),
					},
				],
				feature: { diameter: 2, through: true },
			})
			.compute()
		expect(computed.report.ok, computed.report.message).toBe(true)
		expect(computed.report.appliedSites).toEqual(['a'])
		expect(analyzeGeometry(computed.mesh as MeshBase).volume).toBeLessThan(
			box({ radius: v3(10, 10, 10) }).analyze().volume
		)
	})

	it('face-source orientation frame keeps the supplied face frame axes', async () => {
		const host = box({ radius: v3(10, 10, 10) })
		const top = host.select('top', {
			kind: 'face',
			predicate: (face) => face.normal[2] > 0.9,
		})
		const result = await featurePatternBase({
			host,
			sites: {
				face: top,
				coordinates: [[0, 0]],
				frame: frameBase({ origin: v3(0, 0, 10), z: v3(0, 0, -1), xHint: v3(1, 0, 0) }),
			},
			orientation: 'frame',
			feature: { diameter: 2, through: true },
		})
		expect(result.report.ok, result.report.message).toBe(true)
		expect(result.report.appliedSites).toEqual([0])
		const frame = result.report.sites[0].frame!
		expect(frame.zAxis[0]).toBeCloseTo(0, 9)
		expect(frame.zAxis[1]).toBeCloseTo(0, 9)
		expect(frame.zAxis[2]).toBeCloseTo(-1, 9)
		expect(frame.xAxis[0]).toBeCloseTo(1, 9)
		expect(frame.origin[2]).toBeCloseTo(10, 9)
	})

	it('curve xHint overrides the tangent-derived X axis', async () => {
		const host = box({ radius: v3(10, 10, 10) })
		const result = await featurePatternBase({
			host,
			sites: {
				points: [
					[-6, 0, 10],
					[6, 0, 10],
				],
				count: 2,
				xHint: v3(0, 1, 0),
			},
			feature: { diameter: 2, through: true },
		})
		expect(result.report.ok, result.report.message).toBe(true)
		for (const info of result.report.sites) {
			const frame = info.frame!
			expect(frame.xAxis[0]).toBeCloseTo(0, 9)
			expect(frame.xAxis[1]).toBeCloseTo(1, 9)
			expect(frame.xAxis[2]).toBeCloseTo(0, 9)
		}
	})

	it('accepts the { face: FacePatternSource } wrapper form', async () => {
		const host = box({ radius: v3(10, 10, 10) })
		const top = host.select('top', {
			kind: 'face',
			predicate: (face) => face.normal[2] > 0.9,
		})
		const result = await featurePatternBase({
			host,
			sites: {
				face: {
					face: top,
					coordinates: [[0, 0]],
					frame: frameBase({ origin: v3(0, 0, 10), z: v3(0, 0, 1), xHint: v3(1, 0, 0) }),
				},
			},
			feature: { diameter: 2, through: true },
		})
		expect(result.report.ok, result.report.message).toBe(true)
		expect(result.report.appliedSites).toEqual([0])
	})

	it('skips excluded sites without parsing their frames', async () => {
		const host = box({ radius: v3(10, 10, 10) })
		const result = await featurePatternBase({
			host,
			sites: [
				{
					id: 'bad',
					frame: { origin: v3(Number.NaN, 0, 10), z: v3(0, 0, -1) },
				},
				{
					id: 'good',
					frame: frameBase({ origin: v3(0, 0, 10), z: v3(0, 0, -1) }),
				},
			],
			exclude: ['bad'],
			feature: { diameter: 2, through: true },
		})
		expect(result.report.ok, result.report.message).toBe(true)
		expect(result.report.appliedSites).toEqual(['good'])
		expect(result.report.excludedSites).toEqual(['bad'])
		expect(result.report.sites.map((site) => site.id)).toEqual(['bad', 'good'])
		expect(result.report.sites[0].status).toBe('excluded')
		expect(result.report.sites[0].frame).toBeUndefined()
	})

	it('clamps the last open-curve distance to the curve length', async () => {
		const host = box({ radius: v3(10, 10, 10) })
		const total = 1413855.6480393843
		const result = await featurePatternBase({
			host,
			sites: {
				points: [
					[0, 0, 10],
					[total, 0, 10],
				],
				count: 4,
			},
			feature: { diameter: 2, through: true },
		})
		expect(result.report.ok).toBe(false)
		expect(result.report.message).not.toMatch(/curve distance/)
		expect(result.report.failedSites.length).toBeGreaterThan(0)
	})

	it('preserves mirrored explicit-frame axes and handedness when snapping the origin', async () => {
		const host = box({ radius: v3(10, 10, 10) })
		const mirrored = frameBase({
			origin: v3(0, 0, 10.000001),
			z: v3(0, 0, -1),
			xHint: v3(-1, 0, 0),
		}).mirror('x')
		expect(mirrored.handedness).toBe(-1)
		expect(mirrored.yAxis[1]).toBeCloseTo(1, 9)
		const result = await featurePatternBase({
			host,
			sites: [{ id: 'mirrored', frame: mirrored }],
			feature: { diameter: 2, through: true },
		})
		expect(result.report.ok, result.report.message).toBe(true)
		const frame = result.report.sites[0].frame!
		expect(frame.handedness).toBe(-1)
		expect(frame.xAxis[0]).toBeCloseTo(1, 9)
		expect(frame.yAxis[1]).toBeCloseTo(1, 9)
		expect(frame.zAxis[2]).toBeCloseTo(-1, 9)
		expect(frame.origin[2]).toBeCloseTo(10, 9)
	})

	it('rejects invalid pattern configuration with descriptive errors', async () => {
		const host = box({})
		await expect(
			featurePatternBase({
				host,
				sites: { points: [v3(0, 0, 10)], count: 1 },
				feature: { diameter: 1 },
			})
		).rejects.toThrow(/at least two points/)
		await expect(
			featurePatternBase({
				host,
				sites: { points: [v3(0, 0, 10), v3(10, 0, 10)], count: 0 },
				feature: { diameter: 1 },
			})
		).rejects.toThrow(/count/)
		await expect(
			featurePatternBase({
				host,
				sites: { points: [v3(0, 0, 10), v3(10, 0, 10)], count: 2, distances: [-1] },
				feature: { diameter: 1 },
			})
		).rejects.toThrow(/distance/)
		await expect(
			featurePatternBase({
				host,
				sites: [{ origin: v3(0, 0, 10), z: v3(0, 0, -1) }],
				ids: ['a', 'b'],
				feature: { diameter: 1 },
			})
		).rejects.toThrow(/ids length/)
		await expect(
			featurePatternBase({
				host,
				sites: [
					{ id: 'a', frame: { origin: v3(0, 0, 10), z: v3(0, 0, -1) } },
					{ id: 'a', frame: { origin: v3(1, 0, 10), z: v3(0, 0, -1) } },
				],
				feature: { diameter: 1 },
			})
		).rejects.toThrow(/duplicate site id/)
		await expect(
			featurePatternBase({
				host,
				sites: [{ origin: v3(0, 0, 10), z: v3(0, 0, -1) }],
				orientation: 'tangent',
				feature: { diameter: 1 },
			})
		).rejects.toThrow(/tangent/)
		await expect(
			featurePatternBase({
				host,
				sites: [{ origin: v3(0, 0, 10), z: v3(0, 0, -1) }],
				tolerance: 0,
				feature: { diameter: 1 },
			})
		).rejects.toThrow(/tolerance/)
		await expect(
			featurePatternBase({
				host,
				sites: [],
				exclude: [-1],
				feature: { diameter: 1 },
			})
		).rejects.toThrow(/exclude/)
	})
})
