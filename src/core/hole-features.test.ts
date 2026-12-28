import { describe, expect, expectTypeOf, it } from 'vitest'
import { generalSubtractStats } from '../algorithms/ts-csg'
import { createDerivedComputation, isComputed } from './computed/base'
import { computedRegistry } from './computed/registry'
import type { Computed } from './computed/types'
import { box, frustum } from './geometries'
import { holeMesh, holesMesh } from './holes'
import { frameBase } from './local-coordinate-frames'
import { box as computedBox, frame as computedFrame } from './public'
import type { MaybePromise } from './ts/async'
import { v3 } from './types/builders'
import { type Mesh, MeshBase } from './types/mesh'

// 80 x 60 x 6 plate centred at the origin (top face z = 3).
const plate = () => box({ radius: v3(40, 30, 3) })
// 60 x 60 x 60 block centred at origin.
const block = () => box({ radius: v3(30, 30, 30) })

const statsOf = (m: { analyze(): ReturnType<InstanceType<typeof MeshBase>['analyze']> }) =>
	m.analyze()

async function materialize(m: unknown): Promise<InstanceType<typeof MeshBase>> {
	const r = (await m) as InstanceType<typeof MeshBase>
	return r as InstanceType<typeof MeshBase>
}

function holeMeasurements(
	mesh: InstanceType<typeof MeshBase>,
	axisPoint: readonly [number, number]
) {
	// Distance from the hole axis line through axisPoint along -Z... helper for
	// the axis-aligned tests: radial distance in XY from (ax, ay).
	const [ax, ay] = axisPoint
	return mesh.vectors.map((v) => ({
		r: Math.hypot(v[0] - ax, v[1] - ay),
		z: v[2],
		v,
	}))
}

describe('hole features', () => {
	it('cuts a tapered blind bore on an inclined planar entry without a Boolean', async () => {
		// Inclined entry: rotate a block so its top face is inclined, then cut
		// along the (inward) face normal is perpendicular; instead use a frame
		// whose Z is inclined to the top face of an axis-aligned block.
		const src = block()
		const before = generalSubtractStats.calls
		const tiltZ = v3(Math.sin(0.4), 0, -Math.cos(0.4)) // inward and inclined
		const frame = frameBase({ origin: v3(0, 0, 30), z: tiltZ })
		const result = await materialize(
			src.hole({ frame, diameter: 18, endDiameter: 17, depth: 25, segments: 36 })
		)
		expect(generalSubtractStats.calls - before).toBe(0)
		const s = statsOf(result)
		expect(s.isWatertight).toBe(true)
		expect(s.isManifold).toBe(true)
		expect(s.isConsistentOrientation).toBe(true)
		expect(s.volume).toBeLessThan(src.analyze().volume)
		expect(s.volume).toBeGreaterThan(0)
		// Flat stop lies 25 along the axis: stop centre vertex.
		const centre = result.vectors.find(
			(v) =>
				Math.abs(v[0] - tiltZ.x * 25) < 1e-6 &&
				Math.abs(v[1]) < 1e-6 &&
				Math.abs(v[2] - (30 + tiltZ.z * 25)) < 1e-6
		)
		expect(centre, 'blind stop centre').toBeDefined()
		// Entry ring radius 9 and stop ring radius 8.5 (vertices on the wall).
		const axial = (v: readonly number[]) =>
			(v[0] - 0) * tiltZ.x + (v[1] - 0) * tiltZ.y + (v[2] - 30) * tiltZ.z
		const radial = (v: readonly number[]) => {
			const s = axial(v)
			const px = v[0] - tiltZ.x * s
			const py = v[1] - tiltZ.y * s
			const pz = v[2] - 30 - tiltZ.z * s
			return Math.hypot(px, py, pz)
		}
		const stopRing = result.vectors.filter((v) => Math.abs(axial(v) - 25) < 1e-6 && radial(v) > 1)
		expect(stopRing.length).toBeGreaterThan(0)
		for (const v of stopRing) expect(radial(v)).toBeCloseTo(8.5, 6)
		// Entry diameter Ø18: every wall/rim vertex lies on the cone
		// r(s) = 9 - 0.02·s (Ø18 at the entry plane s=0 tapering to Ø17 at
		// the stop s=25), so the entry diameter and taper both match.
		const wallVerts = result.vectors.filter(
			(v) => radial(v) > 0.5 && radial(v) < 12 && axial(v) > -6 && axial(v) < 26
		)
		expect(wallVerts.length).toBeGreaterThan(0)
		for (const v of wallVerts) expect(radial(v)).toBeCloseTo(9 - 0.02 * axial(v), 6)
		const entryRim = wallVerts.filter((v) => Math.abs(v[2] - 30) < 1e-9)
		expect(entryRim.length).toBeGreaterThan(0)
	})

	it('cuts a shallow blind bore on an inclined planar entry', async () => {
		// The tilted entry plane meets the cutter generators at different
		// axial s per direction; wall samples above that plane are cutter in
		// air, not hole wall, and must not be rejected as a breakout.
		const src = block()
		const before = generalSubtractStats.calls
		const tiltZ = v3(Math.sin(0.4), 0, -Math.cos(0.4))
		const frame = frameBase({ origin: v3(0, 0, 30), z: tiltZ })
		const result = await materialize(src.hole({ frame, diameter: 18, depth: 4, segments: 36 }))
		expect(generalSubtractStats.calls - before).toBe(0)
		const s = statsOf(result)
		expect(s.isWatertight).toBe(true)
		expect(s.isManifold).toBe(true)
		expect(s.isConsistentOrientation).toBe(true)
		expect(s.volume).toBeLessThan(src.analyze().volume)
		expect(s.volume).toBeGreaterThan(0)
	})

	it('cuts a shallow inclined countersunk blind bore', async () => {
		// Countersink cone meets the tilted entry plane at asymmetric per-phi
		// axial offsets; the mid-cone ring must not be tested while above it.
		const src = block()
		const tiltZ = v3(Math.sin(0.4), 0, -Math.cos(0.4))
		const frame = frameBase({ origin: v3(0, 0, 30), z: tiltZ })
		const result = await materialize(
			src.hole({
				frame,
				diameter: 8,
				depth: 4,
				segments: 36,
				countersink: { diameter: 14, angle: 90 },
			})
		)
		const s = statsOf(result)
		expect(s.isWatertight).toBe(true)
		expect(s.isManifold).toBe(true)
		expect(s.isConsistentOrientation).toBe(true)
		expect(s.volume).toBeLessThan(src.analyze().volume)
		expect(s.volume).toBeGreaterThan(0)
	})

	it('cuts a batch counterbore + countersink through holes in one entry face', async () => {
		const src = plate()
		const before = generalSubtractStats.calls
		const result = await materialize(
			src.holes([
				{
					origin: v3(-15, 0, 3),
					z: v3(0, 0, -1),
					diameter: 8,
					through: true,
					counterbore: { diameter: 14, depth: 2 },
					segments: 24,
				},
				{
					origin: v3(15, 0, 3),
					z: v3(0, 0, -1),
					diameter: 8,
					through: true,
					countersink: { diameter: 14, angle: 90 },
					segments: 24,
				},
			])
		)
		expect(generalSubtractStats.calls - before).toBe(0)
		const s = statsOf(result)
		expect(s.isWatertight).toBe(true)
		expect(s.isManifold).toBe(true)
		expect(s.isConsistentOrientation).toBe(true)
		expect(s.volume).toBeLessThan(src.analyze().volume)
		// Both exits are open: vertices at z=-3 on each bore radius 4.
		for (const ax of [-15, 15]) {
			const atExit = holeMeasurements(result, [ax, 0]).filter(
				(m) => Math.abs(m.z + 3) < 1e-9 && m.r > 0.5 && m.r < 10
			)
			expect(atExit.length).toBeGreaterThan(0)
			for (const m of atExit) expect(m.r).toBeCloseTo(4, 6)
		}
		// Counterbore shoulder at z = 1 (depth 2 from entry z=3) with outer
		// radius 7 and inner radius 4.
		const shoulder = holeMeasurements(result, [-15, 0]).filter((m) => Math.abs(m.z - 1) < 1e-9)
		const shoulderRadii = shoulder.map((m) => m.r).filter((r) => r > 0.5)
		expect(Math.max(...shoulderRadii)).toBeCloseTo(7, 6)
		expect(Math.min(...shoulderRadii)).toBeCloseTo(4, 6)
		// Countersink: 90deg included, diameter 14 -> 8 over depth 3.
		const csTop = holeMeasurements(result, [15, 0]).filter(
			(m) => Math.abs(m.z - 3) < 1e-9 && m.r > 0.5
		)
		expect(Math.min(...csTop.map((m) => m.r))).toBeCloseTo(7, 6)
	})

	it('cuts a simple blind bore and caps it flat', async () => {
		const src = plate()
		const result = await materialize(
			src.hole({ origin: v3(0, 0, 3), z: v3(0, 0, -1), diameter: 10, depth: 4, segments: 20 })
		)
		const s = statsOf(result)
		expect(s.isWatertight).toBe(true)
		expect(s.isConsistentOrientation).toBe(true)
		const stop = holeMeasurements(result, [0, 0]).filter((m) => Math.abs(m.z + 1) < 1e-9)
		for (const m of stop.filter((m) => m.r > 0.5)) expect(m.r).toBeCloseTo(5, 6)
		// Volume removed is exactly the sampled cylinder volume (to sampling).
		const removed = src.analyze().volume - s.volume
		const exact = Math.PI * 25 * 4
		expect(removed / exact).toBeGreaterThan(0.97)
		expect(removed / exact).toBeLessThan(1)
	})

	it('preserves the public computed facade for concrete and computed callers', async () => {
		// Type-level: concrete callers get MaybePromise<Mesh>, computed
		// facade callers get Computed<MeshBase>, for both hole and holes.
		const holeSpec = { origin: v3(0, 0, 3), z: v3(0, 0, -1), diameter: 10, depth: 4 } as const
		expectTypeOf(plate().hole(holeSpec)).toEqualTypeOf<MaybePromise<Mesh>>()
		expectTypeOf(plate().holes([holeSpec])).toEqualTypeOf<MaybePromise<Mesh>>()
		expectTypeOf(computedBox({ radius: v3(40, 30, 3) }).hole(holeSpec)).toEqualTypeOf<
			Computed<MeshBase>
		>()
		expectTypeOf(computedBox({ radius: v3(40, 30, 3) }).holes([holeSpec])).toEqualTypeOf<
			Computed<MeshBase>
		>()
		const computed = computedBox({ radius: v3(40, 30, 3) })
		const target = computed.hole({
			origin: v3(0, 0, 3),
			z: v3(0, 0, -1),
			diameter: 10,
			depth: 4,
			segments: 20,
		})
		expect(isComputed(target)).toBe(true)
		const viaComputed = (await target.compute()) as InstanceType<typeof MeshBase>
		const viaConcrete = await materialize(
			plate().hole({ origin: v3(0, 0, 3), z: v3(0, 0, -1), diameter: 10, depth: 4, segments: 20 })
		)
		expect(viaComputed.analyze().volume).toBeCloseTo(viaConcrete.analyze().volume, 6)
		expect(viaComputed.faces.length).toBe(viaConcrete.faces.length)

		// Computed frame input.
		const withFrame = computedBox({ radius: v3(40, 30, 3) }).hole({
			frame: computedFrame({ origin: v3(5, 0, 3), z: v3(0, 0, -1) }),
			diameter: 8,
			through: true,
			segments: 16,
		})
		const framed = (await withFrame.compute()) as InstanceType<typeof MeshBase>
		expect(framed.analyze().isWatertight).toBe(true)

		// Changing a computed diameter twice tracks the concrete semantics:
		// each evaluation equals a fresh concrete hole at that diameter.
		const holder = { diameter: 8 }
		const diameter = computedRegistry.wrap(
			createDerivedComputation([holder], ([h]) => (h as { diameter: number }).diameter, {
				previewEligible: true,
			})
		) as unknown as number
		const paramPlate = computedBox({ radius: v3(40, 30, 3) })
		const holeAt = () =>
			paramPlate.hole({
				origin: v3(0, 0, 3),
				z: v3(0, 0, -1),
				diameter: diameter as never,
				depth: 4,
				segments: 20,
			})
		const first = await holeAt().compute()
		const firstConcrete = await plate().hole({
			origin: v3(0, 0, 3),
			z: v3(0, 0, -1),
			diameter: 8,
			depth: 4,
			segments: 20,
		})
		expect(first.analyze().volume).toBeCloseTo(firstConcrete.analyze().volume, 6)
		holder.diameter = 14
		const second = await holeAt().compute()
		const secondConcrete = await plate().hole({
			origin: v3(0, 0, 3),
			z: v3(0, 0, -1),
			diameter: 14,
			depth: 4,
			segments: 20,
		})
		expect(second.analyze().volume).toBeCloseTo(secondConcrete.analyze().volume, 6)
		expect(second.analyze().volume).toBeLessThan(first.analyze().volume)
	})

	// Interacting cuts and curved entries route through Boolean subtraction;
	// that geometry is verified under the real backend in
	// src/integration/hole-features.integration.test.ts (the unit-test
	// backend is a fake subtractor).

	it('rejects invalid input with the feature index and leaves the source unchanged', () => {
		const src = plate()
		const facesBefore = src.faces.map((f) => [...f])
		const vectorsBefore = src.vectors.map((v) => [...v])
		const cases: [unknown, RegExp][] = [
			[{ origin: v3(0, 0, 3), z: v3(0, 0, -1), diameter: 0, depth: 2 }, /hole\[0\].*diameter/],
			[{ origin: v3(0, 0, 3), z: v3(0, 0, -1), diameter: -4, depth: 2 }, /hole\[0\].*diameter/],
			[{ origin: v3(0, 0, 3), z: v3(0, 0, -1), diameter: 8, depth: 0 }, /hole\[0\].*depth/],
			[{ origin: v3(0, 0, 3), z: v3(0, 0, -1), diameter: 8, depth: -1 }, /hole\[0\].*depth/],
			[
				{ origin: v3(0, 0, 3), z: v3(0, 0, -1), diameter: 8, endDiameter: 0, depth: 2 },
				/hole\[0\].*endDiameter/,
			],
			[
				{
					origin: v3(0, 0, 3),
					z: v3(0, 0, -1),
					diameter: 8,
					depth: 4,
					counterbore: { diameter: 6, depth: 1 },
				},
				/hole\[0\].*counterbore diameter/,
			],
			[
				{
					origin: v3(0, 0, 3),
					z: v3(0, 0, -1),
					diameter: 8,
					depth: 4,
					counterbore: { diameter: 14, depth: 0 },
				},
				/hole\[0\].*counterbore depth/,
			],
			[
				{
					origin: v3(0, 0, 3),
					z: v3(0, 0, -1),
					diameter: 8,
					depth: 2,
					counterbore: { diameter: 14, depth: 2 },
				},
				/hole\[0\].*counterbore depth/m,
			],
			[
				{
					origin: v3(0, 0, 3),
					z: v3(0, 0, -1),
					diameter: 8,
					depth: 4,
					countersink: { diameter: 14, angle: 0 },
				},
				/hole\[0\].*countersink/,
			],
			[
				{
					origin: v3(0, 0, 3),
					z: v3(0, 0, -1),
					diameter: 8,
					depth: 4,
					countersink: { diameter: 14, angle: 400 },
				},
				/hole\[0\].*countersink/,
			],
			[
				{
					origin: v3(0, 0, 3),
					z: v3(0, 0, -1),
					diameter: 8,
					depth: 4,
					counterbore: { diameter: 14, depth: 1 },
					countersink: { diameter: 14, angle: 90 },
				},
				/hole\[0\].*incompatible/,
			],
			// Blind breakout: plate is 6 thick, depth 7 breaks through.
			[
				{ origin: v3(0, 0, 3), z: v3(0, 0, -1), diameter: 8, depth: 7 },
				/hole\[0\].*blind breakout/,
			],
			// Exactly through is also a breakout for a blind hole.
			[
				{ origin: v3(0, 0, 3), z: v3(0, 0, -1), diameter: 8, depth: 6 },
				/hole\[0\].*blind breakout/,
			],
			// Missed target: axis beside the plate.
			[
				{ origin: v3(100, 0, 3), z: v3(0, 0, -1), diameter: 8, depth: 2 },
				/hole\[0\].*missed target/,
			],
			[
				{ origin: v3(100, 0, 3), z: v3(0, 0, -1), diameter: 8, through: true },
				/hole\[0\].*missed target/,
			],
			// Pointing outward.
			[{ origin: v3(0, 0, 3), z: v3(0, 0, 1), diameter: 8, depth: 2 }, /hole\[0\].*missed target/],
			// Entry origin floating above the plate: not on the solid.
			[
				{ origin: v3(0, 0, 13), z: v3(0, 0, -1), diameter: 8, depth: 2 },
				/hole\[0\].*missed target/,
			],
			[
				{ origin: v3(0, 0, 13), z: v3(0, 0, -1), diameter: 8, through: true },
				/hole\[0\].*missed target/,
			],
			// Entry origin buried inside the solid (z=1 within the 6-thick plate).
			[{ origin: v3(0, 0, 1), z: v3(0, 0, -1), diameter: 8, depth: 2 }, /hole\[0\].*missed target/],
			// Blind radial breakout: Ø8 at x=38 reaches x=42 beyond the x=40 wall.
			[
				{ origin: v3(38, 0, 3), z: v3(0, 0, -1), diameter: 8, depth: 4 },
				/hole\[0\].*blind breakout/,
			],
			// Blind entry-rim breakout: countersink mouth Ø16 at x=33 reaches
			// x=41 beyond the x=40 wall (the cone narrows below the mouth).
			[
				{
					origin: v3(33, 0, 3),
					z: v3(0, 0, -1),
					diameter: 8,
					depth: 5,
					countersink: { diameter: 16, angle: 90 },
				},
				/hole\[0\].*blind breakout/,
			],
			// Blind entry-rim breakout: tapered Ø16 mouth at x=33 (entry
			// radius 8) narrows to Ø4 by the stop, so only the rim breaks out.
			[
				{
					origin: v3(33, 0, 3),
					z: v3(0, 0, -1),
					diameter: 16,
					endDiameter: 4,
					depth: 4,
				},
				/hole\[0\].*blind breakout/,
			],
			// Blind radial breakout through a counterbore shoulder.
			[
				{
					origin: v3(36, 0, 3),
					z: v3(0, 0, -1),
					diameter: 6,
					depth: 4,
					counterbore: { diameter: 12, depth: 2 },
				},
				/hole\[0\].*blind breakout/,
			],
			[
				{ origin: v3(0, 0, 3), z: v3(0, 0, -1), diameter: Number.NaN, depth: 2 },
				/hole\[0\].*diameter/,
			],
		]
		for (const [spec, pattern] of cases) {
			expect(() => holeMesh(src, spec as never)).toThrowError(pattern)
		}
		// Feature index points at the offending entry in a batch.
		expect(() =>
			holesMesh(src, [
				{ origin: v3(-15, 0, 3), z: v3(0, 0, -1), diameter: 8, depth: 2 },
				{ origin: v3(15, 0, 3), z: v3(0, 0, -1), diameter: -8, depth: 2 },
			])
		).toThrowError(/hole\[1\].*diameter/)
		expect(src.faces.map((f) => [...f])).toEqual(facesBefore)
		expect(src.vectors.map((v) => [...v])).toEqual(vectorsBefore)
	})

	it('rejects a blind entry rim crossing a widening flared face', () => {
		// Frustum widening downward: the top face is planar and the rim beyond
		// its edge would sit inside the flare a little below the entry.  The
		// planar entry face loop must reject it instead of nudging into solid.
		const src = frustum({ bottomRadius: 100, topRadius: 10, height: 6, segments: 4 })
		expect(() =>
			holeMesh(src, {
				origin: v3(4.9, 4.9, 3),
				z: v3(0, 0, -1),
				diameter: 2,
				depth: 5,
			})
		).toThrowError(/hole\[0\].*blind breakout/)
	})

	it('returns a copy for an empty batch', async () => {
		const src = plate()
		const result = await materialize(src.holes([]))
		expect(result).not.toBe(src)
		expect(result.faces).toEqual(src.faces.map((f) => [...f]) as never)
		expect(result.analyze().volume).toBeCloseTo(src.analyze().volume, 9)
	})
})
