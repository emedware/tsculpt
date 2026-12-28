import { describe, expect, it } from 'vitest'
import tsCsg, { generalSubtractStats } from '../algorithms/ts-csg'
import { box, cylinder } from '../core/geometries'
import { frameBase } from '../core/local-coordinate-frames'
import { v3 } from '../core/types/builders'
import { assertRequiredWasmPresent } from './requireWasm'

assertRequiredWasmPresent()
void tsCsg

// add-hole-features: interacting cuts and curved entries route through the
// existing Boolean subtraction with equivalent semantics (real ts-csg WASM).
describe('hole features (real Boolean backend)', () => {
	it('cuts interacting blind bores', async () => {
		const src = box({ radius: v3(40, 30, 3) })
		const before = generalSubtractStats.calls
		const result = await src.holes([
			{ origin: v3(-3, 0, 3), z: v3(0, 0, -1), diameter: 12, depth: 4, segments: 20 },
			{ origin: v3(3, 0, 3), z: v3(0, 0, -1), diameter: 12, depth: 4, segments: 20 },
		])
		const s = result.analyze()
		expect(s.isWatertight).toBe(true)
		expect(s.isManifold).toBe(true)
		expect(s.isConsistentOrientation).toBe(true)
		expect(s.volume).toBeLessThan(src.analyze().volume)
		expect(s.volume).toBeGreaterThan(0)
		expect(generalSubtractStats.calls).toBeGreaterThan(before)
	})

	it('cuts a through hole on a curved (cylindrical) entry', async () => {
		// Cylinder axis along Z, radius 20, height 12 (z from -6 to 6).
		// Entry on the curved side at a facet-interior point of the tessellated
		// surface itself (on the chord plane of the segment spanning angles
		// [0, Δ], off the triangulation diagonal), inward radial.
		const src = cylinder({ radius: 20, height: 12, segments: 48 })
		const delta = (2 * Math.PI) / 48
		const phi = delta / 4
		const chordRadius = (20 * Math.cos(delta / 2)) / Math.cos(phi - delta / 2)
		const result = await src.hole({
			origin: v3(chordRadius * Math.cos(phi), chordRadius * Math.sin(phi), 1.5),
			z: v3(-Math.cos(phi), -Math.sin(phi), 0),
			diameter: 6,
			through: true,
			segments: 24,
		})
		const s = result.analyze()
		expect(s.isWatertight).toBe(true)
		expect(s.isManifold).toBe(true)
		expect(s.volume).toBeLessThan(src.analyze().volume)
		expect(s.volume).toBeGreaterThan(0)
	})

	it('cuts a coat-rack style inclined blind socket that a rod previews into', async () => {
		// Inclined planar entry (top face of a block), Ø18 mouth tapering to
		// Ø17 at a flat stop 25 along the axis; a Ø17 rod preview fits exactly.
		const src = box({ radius: v3(30, 30, 30) })
		const tiltZ = v3(Math.sin(0.4), 0, -Math.cos(0.4))
		const frame = frameBase({ origin: v3(0, 0, 30), z: tiltZ })
		const result = await src.hole({ frame, diameter: 18, endDiameter: 17, depth: 25, segments: 36 })
		const s = result.analyze()
		expect(s.isWatertight).toBe(true)
		expect(s.isConsistentOrientation).toBe(true)
		const axial = (v: readonly number[]) => v[0] * tiltZ.x + v[1] * tiltZ.y + (v[2] - 30) * tiltZ.z
		const radial = (v: readonly number[]) => {
			const a = axial(v)
			return Math.hypot(v[0] - tiltZ.x * a, v[1] - tiltZ.y * a, v[2] - 30 - tiltZ.z * a)
		}
		const stopRing = result.vectors.filter((v) => Math.abs(axial(v) - 25) < 1e-6 && radial(v) > 1)
		expect(stopRing.length).toBeGreaterThan(0)
		for (const v of stopRing) expect(radial(v)).toBeCloseTo(8.5, 6)
	})

	it('previews a coat-rack rod in the inclined socket without manual triangle loops', async () => {
		// Same inclined socket as above; the rod preview is a plain cylinder
		// placed by a frame along the socket axis (frame.place), seated on
		// the blind stop with clearance, then unioned with the hub.
		const src = box({ radius: v3(30, 30, 30) })
		const tiltZ = v3(Math.sin(0.4), 0, -Math.cos(0.4))
		const frame = frameBase({ origin: v3(0, 0, 30), z: tiltZ })
		const hub = await src.hole({ frame, diameter: 18, endDiameter: 17, depth: 25, segments: 36 })
		// Rod: Ø16.8 (0.2 radial clearance to the Ø17 stop), length 45 seated
		// at the stop (centre 25 - 45/2 = 2.5 along the socket axis), axis
		// pointing back out of the socket (frame -Z of the socket frame).
		const rodFrame = frameBase({
			origin: v3(tiltZ.x * 2.5, 0, 30 + tiltZ.z * 2.5),
			z: v3(-tiltZ.x, 0, -tiltZ.z),
			xHint: frame.xAxis,
		})
		const rod = rodFrame.place(cylinder({ radius: 8.4, height: 45, segments: 36 }))
		const preview = await hub.union(rod)
		const s = preview.analyze()
		expect(s.isWatertight).toBe(true)
		expect(s.isManifold).toBe(true)
		expect(s.isConsistentOrientation).toBe(true)
		// The seated rod end centre lies on the socket axis at the stop.
		const axial = (v: readonly number[]) => v[0] * tiltZ.x + v[1] * tiltZ.y + (v[2] - 30) * tiltZ.z
		const radial = (v: readonly number[]) => {
			const a = axial(v)
			return Math.hypot(v[0] - tiltZ.x * a, v[1] - tiltZ.y * a, v[2] - 30 - tiltZ.z * a)
		}
		const rodEnd = rod.vectors.filter((v) => Math.abs(axial(v) - 25) < 1e-6 && radial(v) > 1)
		expect(rodEnd.length).toBeGreaterThan(0)
		for (const v of rodEnd) expect(radial(v)).toBeCloseTo(8.4, 6)
	})

	it('matches a hand-built cylinder subtraction for a plain through hole', async () => {
		const src = box({ radius: v3(40, 30, 3) })
		const viaHole = await src.hole({
			origin: v3(0, 0, 3),
			z: v3(0, 0, -1),
			diameter: 10,
			through: true,
			segments: 24,
		})
		const cutter = cylinder({ radius: 5, height: 8, segments: 24 })
		const viaSubtract = await src.subtract(cutter)
		expect(viaHole.analyze().volume).toBeCloseTo(viaSubtract.analyze().volume, 3)
	})
	it('never returns invalid geometry when the Boolean backend is unstable on a curved cut', async () => {
		// Recorded debt (openspec/debt.md): ts-csg can return non-watertight
		// results for some radial cylinder-side cuts.  The hole operation must
		// either produce a validated watertight result or reject with a
		// HoleError naming the feature — never publish invalid geometry.
		const src = cylinder({ radius: 20, height: 12, segments: 48 })
		try {
			const result = await src.hole({
				origin: v3(20, 0, 1.5),
				z: v3(-1, 0, 0),
				diameter: 8,
				through: true,
				segments: 24,
			})
			const s = result.analyze()
			expect(s.isWatertight).toBe(true)
			expect(s.isManifold).toBe(true)
			expect(s.isConsistentOrientation).toBe(true)
		} catch (e) {
			expect(e).toBeInstanceOf(Error)
			expect((e as Error).message).toMatch(/hole\[0\]/)
		}
	})
	it('treats an identical duplicate hole in a batch as idempotent', async () => {
		// The second identical cut removes nothing new; with a validated
		// topology an unchanged volume is accepted rather than rejected.
		const src = box({ radius: v3(40, 30, 3) })
		const spec = { origin: v3(0, 0, 3), z: v3(0, 0, -1), diameter: 10, depth: 4, segments: 20 }
		const single = await src.hole(spec)
		const batch = await src.holes([spec, { ...spec }])
		const s = batch.analyze()
		expect(s.isWatertight).toBe(true)
		expect(s.isManifold).toBe(true)
		expect(s.isConsistentOrientation).toBe(true)
		expect(s.volume).toBeCloseTo(single.analyze().volume, 6)
	})
})
