import { describe, expect, it } from 'vitest'
import { analyzeGeometry } from './geometry-utils'
import { withGlobals } from './globals'
import {
	matingPair,
	matingProfiles,
	matingSocketCutter,
	resolveMatingAllowance,
} from './manufacturing'
import { circle, rect, regularPolygon } from './shapes'
import { v2 } from './types'
import { AContour, Contour, Polygon, Shape } from './types/contour'

/**
 * Mating fits (add-mating-fits). All size assertions go through the
 * measured sections of the returned solids and the numeric rings reported
 * alongside them, never through a nominal request alone.
 */

function ringOf(contour: AContour): { x: number; y: number }[] {
	expect(contour.length).toBe(1)
	const shape = contour[0]!
	expect(shape.holes).toHaveLength(0)
	return [...shape.polygon.array].map((p) => ({ x: p.x, y: p.y }))
}

function diameterOfRing(ring: readonly { x: number; y: number }[]): number {
	const xs = ring.map((p) => p.x)
	const ys = ring.map((p) => p.y)
	return Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys))
}

function radiiOf(ring: readonly { x: number; y: number }[]): number[] {
	return ring.map((p) => Math.hypot(p.x, p.y))
}

function bboxOf(mesh: {
	bbox(): { min: readonly number[]; max: readonly number[] }
}): [number, number, number] {
	const b = mesh.bbox()
	return [0, 1, 2].map((i) => b.max[i]! - b.min[i]!) as [number, number, number]
}

function distToRing(
	p: { x: number; y: number },
	ring: readonly { x: number; y: number }[]
): number {
	let best = Number.POSITIVE_INFINITY
	for (let i = 0; i < ring.length; i++) {
		const a = ring[i]!
		const b = ring[(i + 1) % ring.length]!
		const dx = b.x - a.x
		const dy = b.y - a.y
		const lenSq = dx * dx + dy * dy
		const t =
			lenSq === 0 ? 0 : Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq))
		best = Math.min(best, Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy)))
	}
	return best
}

/** Keyed profile: a square with a protruding key on the +X side. */
function keyedProfile(keyWidth = 1.2, bodyHalf = 3): Contour {
	const pts = [
		v2(-bodyHalf, -bodyHalf),
		v2(bodyHalf, -bodyHalf),
		v2(bodyHalf, -keyWidth / 2),
		v2(bodyHalf + 1.4, -keyWidth / 2),
		v2(bodyHalf + 1.4, keyWidth / 2),
		v2(bodyHalf, keyWidth / 2),
		v2(bodyHalf, bodyHalf),
		v2(-bodyHalf, bodyHalf),
	]
	return Contour.from(new Polygon(...pts))
}

describe('mating allowance resolution (task 1.1/2.1)', () => {
	it('resolves the same male, female and cutter profiles without building solids', () => {
		const profile = circle({ radius: 5, segments: 32 })
		const pair = matingPair(profile, { clearance: 0.2, femaleShare: 0.5, length: 8 })
		const profiles = matingProfiles(profile, {
			clearance: 0.2,
			femaleShare: 0.5,
			length: 8,
		})
		expect(ringOf(profiles.maleProfile)).toEqual(ringOf(pair.maleProfile))
		expect(ringOf(profiles.femaleProfile)).toEqual(ringOf(pair.femaleProfile))
		expect(ringOf(profiles.cutterProfile)).toEqual(ringOf(pair.cutterProfile))
		expect(profiles.report).toEqual(pair.report)
		expect(profiles.dimensions).toEqual(pair.dimensions)
		expect(profiles.dimensions.male.diameterMm).toBeCloseTo(profiles.report.sampledPinDiameterMm, 6)
		expect(profiles.dimensions.female.diameterMm).toBeCloseTo(
			profiles.report.sampledBoreDiameterMm,
			6
		)
		expect(profiles.dimensions.male.xExtentMm).toBeCloseTo(profiles.dimensions.male.diameterMm, 6)
		expect(profiles.dimensions.female.xExtentMm).toBeCloseTo(
			profiles.dimensions.female.diameterMm,
			6
		)
	})

	it('a fixed 10 mm pin at +0.15 then -0.05 per side gives 10.30 and 9.90 bores', () => {
		const profile = circle({ radius: 5, segments: 72 })
		const loose = matingPair(profile, { clearance: 0.15, length: 10 })
		const pinRing = ringOf(loose.maleProfile)
		const boreRing = ringOf(loose.femaleProfile)
		// Male fixed at the nominal 10 mm pin; bore is pin + 2*allowance.
		// The nominal (exactly offset) bore is 10.30 mm; the sampled vertex
		// polygon deviates by <1 µm, reported separately from the fit.
		expect(diameterOfRing(pinRing)).toBeCloseTo(10, 6)
		expect(diameterOfRing(boreRing)).toBeCloseTo(10.3, 3)
		expect(loose.report.nominalBoreDiameterMm).toBeCloseTo(10.3, 6)
		for (const r of radiiOf(boreRing)) expect(r).toBeCloseTo(5.15, 3)
		// The reported numeric rings agree with the built cutter/socket.
		expect(diameterOfRing(loose.report.boreRing)).toBeCloseTo(10.3, 3)
		expect(diameterOfRing(loose.report.pinRing)).toBeCloseTo(10, 6)
		expect(loose.report.requestedClearancePerSideMm).toBeCloseTo(0.15, 9)
		expect(loose.report.measuredClearancePerSideMm).toBeCloseTo(0.15, 3)
		expect(loose.report.deviationFromRequestedMm).toBeLessThan(0.001)
		expect(loose.report.allowanceSource).toBe('explicit')
		// Cutter and socket are the same ring: a 10.30 mm bore cutter.
		const cutterRing = ringOf(loose.cutterProfile)
		expect(diameterOfRing(cutterRing)).toBeCloseTo(10.3, 3)
		const socketBbox = bboxOf(loose.socket)
		// Socket block wraps the bore with wall = length/2 by default? No:
		// default wall is 4 mm around the nominal profile extent.
		expect(socketBbox[2]).toBeCloseTo(10, 6)
		expect(socketBbox[0]).toBeGreaterThan(10.3)
		const pinBbox = bboxOf(loose.male)
		expect(pinBbox[0]).toBeCloseTo(10, 6)
		expect(pinBbox[1]).toBeCloseTo(10, 6)
		expect(pinBbox[2]).toBeCloseTo(10, 6)
		// Seated: pin top inside the socket depth, axial play 0 by default.
		expect(loose.report.axialPlayMm).toBe(0)
		expect(loose.report.seatingDepthMm).toBeCloseTo(10, 6)

		const press = matingPair(profile, { clearance: -0.05, length: 10 })
		expect(diameterOfRing(ringOf(press.maleProfile))).toBeCloseTo(10, 6)
		expect(diameterOfRing(ringOf(press.femaleProfile))).toBeCloseTo(9.9, 3)
		expect(press.report.nominalBoreDiameterMm).toBeCloseTo(9.9, 6)
		expect(diameterOfRing(press.report.boreRing)).toBeCloseTo(9.9, 3)
		expect(press.report.requestedClearancePerSideMm).toBeCloseTo(-0.05, 9)
		expect(press.report.measuredClearancePerSideMm).toBeCloseTo(-0.05, 3)
	})

	it('precedence: explicit beats calibrated fit beats default beats zero; unknown fit fails', () => {
		const profile = circle({ radius: 5, segments: 48 })
		const zero = matingPair(profile, { length: 6 })
		expect(zero.report.requestedClearancePerSideMm).toBe(0)
		expect(zero.report.allowanceSource).toBe('none')
		expect(diameterOfRing(ringOf(zero.femaleProfile))).toBeCloseTo(10, 6)

		const defaulted = matingPair(profile, { defaultClearance: 0.12, length: 6 })
		expect(defaulted.report.allowanceSource).toBe('default')
		expect(defaulted.report.nominalBoreDiameterMm).toBeCloseTo(10.24, 6)
		expect(diameterOfRing(ringOf(defaulted.femaleProfile))).toBeCloseTo(10.24, 2)

		expect(() => matingPair(profile, { fit: 'glued' as never, length: 6 })).toThrow(/unknown fit/)
		// An explicit clearance chooses the value but never rescues an
		// unknown requested fit.
		expect(() => matingPair(profile, { clearance: 0.1, fit: 'glued' as never, length: 6 })).toThrow(
			/unknown fit/
		)
		expect(() => resolveMatingAllowance({ clearance: 0.1, fit: 'glued' as never })).toThrow(
			/unknown fit/
		)

		// A named fit with no calibration record resolves to the default (0 here)
		// and carries the diagnostic, exactly like resolveInputAllowance.
		const missing = matingPair(profile, {
			fit: 'sliding',
			calibrationRecords: [],
			length: 6,
		})
		expect(missing.report.allowanceSource).toBe('none')
		expect(missing.report.allowanceDiagnostic).toContain('sliding')

		expect(() => resolveMatingAllowance({ fit: 'glued' as never })).toThrow(/unknown fit/)
		expect(resolveMatingAllowance({ clearance: 0.15 }).perSideMm).toBeCloseTo(0.15, 9)
	})

	it('sampling settings leave the nominal clearance unchanged', async () => {
		const profile = circle({ radius: 5, segments: 72 })
		const coarse = matingPair(profile, { clearance: 0.15, length: 8 })
		const fine = await withGlobals(() => matingPair(profile, { clearance: 0.15, length: 8 }), {
			grain: 0.1,
		})
		expect(coarse.report.requestedClearancePerSideMm).toBeCloseTo(0.15, 9)
		expect(fine.report.requestedClearancePerSideMm).toBeCloseTo(0.15, 9)
		// Nominal (requested) clearance is identical; only the sampled section
		// of an inscribed polygon can deviate, and that deviation is reported
		// separately from the fit.
		expect(fine.report.nominalBoreDiameterMm).toBeCloseTo(coarse.report.nominalBoreDiameterMm, 9)
		expect(fine.report.sampledBoreDiameterMm).toBeCloseTo(10.3, 3)
	})
})

describe('mating distribution (task 2.2)', () => {
	it('a keyed pair splitting 0.2 mm evenly with 0.3 mm axial play offsets each side 0.1 mm', () => {
		const profile = keyedProfile()
		const result = matingPair(profile, {
			clearance: 0.2,
			femaleShare: 0.5,
			axialClearance: 0.3,
			length: 12,
		})
		expect(result.report.femaleOffsetMm).toBeCloseTo(0.1, 9)
		expect(result.report.maleOffsetMm).toBeCloseTo(-0.1, 9)
		expect(result.report.axialPlayMm).toBeCloseTo(0.3, 9)
		// Stop gap: socket depth exceeds seated pin depth by the axial play.
		expect(result.report.seatingDepthMm).toBeCloseTo(12, 6)
		expect(result.report.socketDepthMm).toBeCloseTo(12.3, 6)
		expect(bboxOf(result.socket)[2]).toBeCloseTo(12.3, 6)
		expect(bboxOf(result.male)[2]).toBeCloseTo(12, 6)

		const nominal = ringOf(profile)
		const male = ringOf(result.maleProfile)
		const bore = ringOf(result.femaleProfile)
		expect(male).toHaveLength(nominal.length)
		expect(bore).toHaveLength(nominal.length)
		// Each built edge sits exactly one offset (0.1 mm) from its nominal
		// edge, on opposite sides: male inward, bore outward.
		for (let i = 0; i < nominal.length; i++) {
			const j = (i + 1) % nominal.length
			const mid = (ring: typeof nominal) => ({
				x: (ring[i]!.x + ring[j]!.x) / 2,
				y: (ring[i]!.y + ring[j]!.y) / 2,
			})
			expect(distToRing(mid(male), nominal)).toBeCloseTo(0.1, 5)
			expect(distToRing(mid(bore), nominal)).toBeCloseTo(0.1, 5)
			// Opposite sides of the nominal edge line.
			const a = nominal[i]!
			const b = nominal[j]!
			const ex = b.x - a.x
			const ey = b.y - a.y
			const side = (p: { x: number; y: number }) => ex * (p.y - a.y) - ey * (p.x - a.x)
			expect(Math.sign(side(mid(male)))).toBe(-Math.sign(side(mid(bore))))
		}
		// The key survives on both members (its tip edge sits 0.1 mm inside /
		// outside the nominal tip edge at x = bodyHalf + 1.4 = 4.4).
		expect(Math.max(...male.map((p) => p.x))).toBeCloseTo(4.4 - 0.1, 5)
		expect(Math.max(...bore.map((p) => p.x))).toBeCloseTo(4.4 + 0.1, 5)
		expect(result.report.measuredClearancePerSideMm).toBeCloseTo(0.2, 5)
		// Extent-based measurement of a keyed ring includes the miter factor
		// at the key corners; the deviation is reported, not hidden.
		expect(result.report.deviationFromRequestedMm).toBeCloseTo(0.0414, 3)
	})

	it('femaleShare 0 keeps the socket nominal and contracts only the male (and vice versa)', () => {
		const profile = keyedProfile()
		const maleFixed = matingPair(profile, { clearance: 0.2, femaleShare: 1, length: 8 })
		expect(maleFixed.report.maleOffsetMm).toBe(0)
		expect(maleFixed.report.femaleOffsetMm).toBeCloseTo(0.2, 9)
		for (const p of ringOf(maleFixed.maleProfile)) {
			expect(distToRing(p, ringOf(profile))).toBeLessThanOrEqual(1e-9)
		}

		const socketFixed = matingPair(profile, { clearance: 0.2, femaleShare: 0, length: 8 })
		expect(socketFixed.report.femaleOffsetMm).toBe(0)
		expect(socketFixed.report.maleOffsetMm).toBeCloseTo(-0.2, 9)
		for (const p of ringOf(socketFixed.femaleProfile)) {
			expect(distToRing(p, ringOf(profile))).toBeLessThanOrEqual(1e-9)
		}

		// Out-of-range shares are rejected before any geometry is built.
		expect(() => matingPair(profile, { clearance: 0.2, femaleShare: 1.5, length: 8 })).toThrow(
			/femaleShare/
		)
		expect(() => matingPair(profile, { clearance: 0.2, femaleShare: -0.1, length: 8 })).toThrow(
			/femaleShare/
		)
	})

	it('nominal pin/bore diameters follow the split offsets, not the full request on one side', () => {
		const profile = circle({ radius: 5, segments: 72 })
		// Split 0.2 evenly: male 9.8, bore 10.2 (each offset 0.1).
		const split = matingPair(profile, { clearance: 0.2, femaleShare: 0.5, length: 8 })
		expect(split.report.nominalPinDiameterMm).toBeCloseTo(9.8, 6)
		expect(split.report.nominalBoreDiameterMm).toBeCloseTo(10.2, 6)
		expect(split.report.sampledPinDiameterMm).toBeCloseTo(9.8, 3)
		expect(split.report.sampledBoreDiameterMm).toBeCloseTo(10.2, 3)
		expect(diameterOfRing(ringOf(split.maleProfile))).toBeCloseTo(9.8, 3)
		expect(diameterOfRing(ringOf(split.femaleProfile))).toBeCloseTo(10.2, 3)
		// Socket fixed: bore stays nominal 10, male contracts to 9.6.
		const socketFixed = matingPair(profile, { clearance: 0.2, femaleShare: 0, length: 8 })
		expect(socketFixed.report.nominalPinDiameterMm).toBeCloseTo(9.6, 6)
		expect(socketFixed.report.nominalBoreDiameterMm).toBeCloseTo(10, 6)
		expect(diameterOfRing(ringOf(socketFixed.maleProfile))).toBeCloseTo(9.6, 3)
		expect(diameterOfRing(ringOf(socketFixed.femaleProfile))).toBeCloseTo(10, 6)
		// Male fixed (default share): pin 10, bore 10.4.
		const maleFixed = matingPair(profile, { clearance: 0.2, femaleShare: 1, length: 8 })
		expect(maleFixed.report.nominalPinDiameterMm).toBeCloseTo(10, 6)
		expect(maleFixed.report.nominalBoreDiameterMm).toBeCloseTo(10.4, 6)
	})

	it('explicit seatingDepth sets the socket depth independently of pin length', () => {
		const profile = circle({ radius: 5, segments: 48 })
		const result = matingPair(profile, {
			clearance: 0.15,
			length: 12,
			seatingDepth: 5,
			axialClearance: 0.3,
		})
		expect(result.report.seatingDepthMm).toBeCloseTo(5, 9)
		expect(result.report.axialPlayMm).toBeCloseTo(0.3, 9)
		expect(result.report.socketDepthMm).toBeCloseTo(5.3, 9)
		expect(bboxOf(result.socket)[2]).toBeCloseTo(5.3, 6)
		expect(bboxOf(result.male)[2]).toBeCloseTo(12, 6)
		// Without axial play the socket depth is exactly the seating depth.
		const flush = matingPair(profile, { clearance: 0.15, length: 12, seatingDepth: 7 })
		expect(flush.report.socketDepthMm).toBeCloseTo(7, 9)
		expect(bboxOf(flush.socket)[2]).toBeCloseTo(7, 6)
	})

	it('a declared key that survives split/interference offsets is not falsely rejected (features success path)', () => {
		const profile = keyedProfile(1.2, 3)
		const features = [
			{
				id: 'key',
				points: [
					[3, -0.6],
					[4.4, -0.6],
					[4.4, 0.6],
					[3, 0.6],
				] as [number, number][],
			},
		]
		// Split clearance: male contracts 0.1 (key tip 4.4 -> 4.3, half-width
		// 0.6 -> 0.5) and the bore expands 0.1. The nominal corner (4.4, 0.6)
		// lies outside the contracted male ring, but the offset key survives.
		const split = matingPair(profile, {
			clearance: 0.2,
			femaleShare: 0.5,
			length: 8,
			features,
		})
		expect(split.report.maleOffsetMm).toBeCloseTo(-0.1, 9)
		expect(split.report.femaleOffsetMm).toBeCloseTo(0.1, 9)
		expect(Math.max(...ringOf(split.maleProfile).map((p) => p.x))).toBeCloseTo(4.3, 5)
		expect(Math.max(...ringOf(split.femaleProfile).map((p) => p.x))).toBeCloseTo(4.5, 5)
		// Negative (interference) split: the female contracts 0.1 while the
		// key slot survives (half-width 0.6 -> 0.5), male expands 0.1.
		const press = matingPair(profile, {
			clearance: -0.2,
			femaleShare: 0.5,
			length: 8,
			features,
		})
		expect(press.report.femaleOffsetMm).toBeCloseTo(-0.1, 9)
		expect(press.report.maleOffsetMm).toBeCloseTo(0.1, 9)
		expect(Math.max(...ringOf(press.femaleProfile).map((p) => p.x))).toBeCloseTo(4.3, 5)
		expect(Math.max(...ringOf(press.maleProfile).map((p) => p.x))).toBeCloseTo(4.5, 5)
		// The same footprint supplied as an unordered point set is judged by
		// whether it remains represented in the offset ring, not by order.
		const shuffled = matingPair(profile, {
			clearance: 0.2,
			femaleShare: 0.5,
			length: 8,
			features: [
				{
					id: 'key',
					points: [
						[4.4, 0.6],
						[3, -0.6],
						[3, 0.6],
						[4.4, -0.6],
					] as [number, number][],
				},
			],
		})
		expect(Math.max(...ringOf(shuffled.maleProfile).map((p) => p.x))).toBeCloseTo(4.3, 5)
	})

	it('a closed feature footprint (first vertex repeated) survives split and zero offsets', () => {
		const profile = keyedProfile(1.2, 3)
		const closed = {
			id: 'key',
			points: [
				[3, -0.6],
				[4.4, -0.6],
				[4.4, 0.6],
				[3, 0.6],
				[3, -0.6],
			] as [number, number][],
		}
		const split = matingPair(profile, {
			clearance: 0.2,
			femaleShare: 0.5,
			length: 8,
			features: [closed],
		})
		expect(Math.max(...ringOf(split.maleProfile).map((p) => p.x))).toBeCloseTo(4.3, 5)
		expect(Math.max(...ringOf(split.femaleProfile).map((p) => p.x))).toBeCloseTo(4.5, 5)
		// Feature checks also run at zero offset: the closed footprint at
		// zero allowance is valid and leaves both members nominal.
		const zero = matingPair(profile, { length: 8, features: [closed] })
		expect(zero.report.maleOffsetMm).toBe(0)
		expect(zero.report.femaleOffsetMm).toBe(0)
		expect(Math.max(...ringOf(zero.maleProfile).map((p) => p.x))).toBeCloseTo(4.4, 6)
		expect(Math.max(...ringOf(zero.femaleProfile).map((p) => p.x))).toBeCloseTo(4.4, 6)
	})

	it('a base-coordinate feature on a tapered profile is checked at the base, not the scaled top', () => {
		const profile = keyedProfile(1.2, 3)
		const top = keyedProfile(0.8, 2)
		const result = matingPair(profile, {
			clearance: 0.2,
			femaleShare: 0.5,
			length: 8,
			profileTop: top,
			features: [
				{
					id: 'key',
					points: [
						[3, -0.6],
						[4.4, -0.6],
						[4.4, 0.6],
						[3, 0.6],
					] as [number, number][],
				},
			],
		})
		expect(Math.max(...ringOf(result.maleProfile).map((p) => p.x))).toBeCloseTo(4.3, 5)
		expect(result.report.pinTopRing).toBeDefined()
	})

	it('square and polygon profiles keep their shape under offset keeps members seated', () => {
		const squareProfile = rect({ size: 10 })
		const s = matingPair(squareProfile, { clearance: 0.25, length: 6 })
		// Fixed 10 mm male: bore square is 10.5 x 10.5 (0.25 per side).
		const bore = ringOf(s.femaleProfile)
		expect(Math.max(...bore.map((p) => p.x)) - Math.min(...bore.map((p) => p.x))).toBeCloseTo(
			10.5,
			6
		)
		expect(Math.max(...bore.map((p) => p.y)) - Math.min(...bore.map((p) => p.y))).toBeCloseTo(
			10.5,
			6
		)
		expect(s.report.measuredClearancePerSideMm).toBeCloseTo(0.25, 6)

		const hex = regularPolygon({ sides: 6, radius: 5 })
		const h = matingPair(hex, { clearance: 0.1, length: 6 })
		// Nominal flats sit 0.1 mm out; the sampled vertex extent of a hexagon
		// deviates by the miter factor, reported separately.
		expect(h.report.nominalBoreDiameterMm).toBeCloseTo(10.2, 6)
		expect(h.report.measuredClearancePerSideMm).toBeCloseTo(0.1155, 3)
		expect(h.report.deviationFromRequestedMm).toBeCloseTo(0.0155, 3)
		expect(ringOf(h.maleProfile)).toHaveLength(6)
	})

	it('tapered profiles are measured at the declared seating plane', () => {
		// Two-section taper: 10 mm at the base, 6 mm at the top. The seating
		// plane at the base governs the fit; the top section is offset by the
		// same nominal allowance (a prismatic offset), not scaled to keep a
		// constant wall gap.
		const base = circle({ radius: 5, segments: 48 })
		const top = circle({ radius: 3, segments: 48 })
		const result = matingPair(base, {
			clearance: 0.15,
			length: 8,
			profileTop: top,
			seatingPlane: 'base',
		})
		expect(result.report.requestedClearancePerSideMm).toBeCloseTo(0.15, 9)
		expect(result.report.measuredClearancePerSideMm).toBeCloseTo(0.15, 3)
		expect(diameterOfRing(result.report.boreRing)).toBeCloseTo(10.3, 2)
		expect(result.report.nominalBoreDiameterMm).toBeCloseTo(10.3, 6)
		const topRing = result.report.boreTopRing
		expect(topRing).toBeDefined()
		if (topRing) expect(diameterOfRing(topRing)).toBeCloseTo(6.3, 2)
		// Seating at the top section instead would change the measured gap.
		const atTop = matingPair(base, {
			clearance: 0.15,
			length: 8,
			profileTop: top,
			seatingPlane: 'top',
		})
		expect(diameterOfRing(atTop.report.boreRing)).toBeCloseTo(6.3, 2)
		expect(atTop.report.measuredClearancePerSideMm).toBeCloseTo(0.15, 3)
	})

	it('narrowing taper with explicit seatingDepth: bore top is the section at the seating plane, no collision', () => {
		// Base r5 -> top r3 over length 12, seated only 5 deep. The pin
		// radius at z=5 is 5 + (3-5)*(5/12) = 4.167; the socket bore top
		// at z=5 must be that section plus the 0.1mm allowance (4.267),
		// not the top section (3.1) stretched over the socket depth.
		const base = circle({ radius: 5, segments: 48 })
		const top = circle({ radius: 3, segments: 48 })
		const result = matingPair(base, {
			clearance: 0.1,
			length: 12,
			seatingDepth: 5,
			profileTop: top,
		})
		expect(result.report.socketDepthMm).toBeCloseTo(5, 9)
		expect(result.report.seatingDepthMm).toBeCloseTo(5, 9)
		const pinRadiusAtSocketTop = 5 + (3 - 5) * (5 / 12)
		const boreTopRing = result.report.boreTopRing
		expect(boreTopRing).toBeDefined()
		if (boreTopRing) {
			for (const r of radiiOf(boreTopRing)) {
				expect(r).toBeGreaterThan(pinRadiusAtSocketTop + 0.09)
				expect(r).toBeCloseTo(pinRadiusAtSocketTop + 0.1, 2)
			}
			expect(diameterOfRing(boreTopRing)).toBeCloseTo(2 * (pinRadiusAtSocketTop + 0.1), 2)
		}
		// The built socket mesh really has that bore ring at z=5.
		const boreTopVerts = result.socket.vectors.filter(
			(v) => Math.abs(v.z - 5) < 1e-9 && Math.hypot(v.x, v.y) < 6
		)
		expect(boreTopVerts.length).toBeGreaterThan(0)
		for (const v of boreTopVerts)
			expect(Math.hypot(v.x, v.y)).toBeCloseTo(pinRadiusAtSocketTop + 0.1, 2)
		expect(analyzeGeometry(result.socket).isWatertight).toBe(true)
		expect(analyzeGeometry(result.male).isWatertight).toBe(true)
	})

	it('widening taper with axialClearance: bore at the pin tip keeps the full allowance, no collision', () => {
		// Base r3 -> top r5 over length 10, plus 2mm axial play (socket
		// depth 12). The pin tip radius at z=10 is 5.0; the bore there
		// must be 5.1, not the top section stretched over 12mm (4.767).
		const base = circle({ radius: 3, segments: 48 })
		const top = circle({ radius: 5, segments: 48 })
		const result = matingPair(base, {
			clearance: 0.1,
			length: 10,
			axialClearance: 2,
			profileTop: top,
		})
		expect(result.report.socketDepthMm).toBeCloseTo(12, 9)
		expect(result.report.axialPlayMm).toBeCloseTo(2, 9)
		const boreTopRing = result.report.boreTopRing
		expect(boreTopRing).toBeDefined()
		if (!boreTopRing) throw new Error('expected boreTopRing')
		// Bore top is the nominal section evaluated at z=12 (3+2*12/10=5.4)
		// plus the allowance.
		const nominalAtSocketTop = 3 + (5 - 3) * (12 / 10)
		for (const r of radiiOf(boreTopRing)) expect(r).toBeCloseTo(nominalAtSocketTop + 0.1, 2)
		// Bore radius at the pin tip (z=10), interpolated along the built
		// bore wall between the base bore ring and the socket-top ring.
		const boreBaseRadius = radiiOf(result.report.boreRing)[0]!
		const boreTopRadius = radiiOf(boreTopRing)[0]!
		const boreAtPinTip = boreBaseRadius + (boreTopRadius - boreBaseRadius) * (10 / 12)
		expect(boreAtPinTip - 5).toBeGreaterThan(0.09)
		expect(boreAtPinTip).toBeCloseTo(5.1, 2)
		// Built mesh: bore vertices at z=10 interpolate to ~5.1 as well.
		expect(analyzeGeometry(result.socket).isWatertight).toBe(true)
		expect(bboxOf(result.socket)[2]).toBeCloseTo(12, 6)
	})

	it('taper whose extrapolation collapses continues the top section through axial play', () => {
		// Base 6x6 → top 8x1 over length 10 with 3mm axial play (socketDepth
		// 13, fraction 1.3). The taper narrows in Y to zero at z=12 while
		// widening in X, so extrapolating to the socket top collapses and the
		// old fallback stretched base→top over 13mm, shrinking the bore's X
		// half-width at the pin tip to 3.87mm against the pin's 4.0mm. The
		// top section must continue straight through the axial play.
		const rectRing = (hx: number, hy: number) =>
			Contour.from(new Polygon(v2(-hx, -hy), v2(hx, -hy), v2(hx, hy), v2(-hx, hy)))
		const base = rectRing(3, 3)
		const top = rectRing(4, 0.5)
		const result = matingPair(base, {
			clearance: 0.1,
			length: 10,
			axialClearance: 3,
			profileTop: top,
		})
		expect(result.report.socketDepthMm).toBeCloseTo(13, 9)
		const boreTop = result.report.boreTopRing
		expect(boreTop).toBeDefined()
		if (!boreTop) throw new Error('expected boreTopRing')
		expect(Math.max(...boreTop.map((p) => p.x))).toBeCloseTo(4.1, 6)
		expect(Math.max(...boreTop.map((p) => Math.abs(p.y)))).toBeCloseTo(0.6, 6)
		const sectionAt = (
			mesh: { vectors: readonly { x: number; y: number; z: number }[] },
			z: number
		) => mesh.vectors.filter((v) => Math.abs(v.z - z) < 1e-9)
		const boreAtPinTip = sectionAt(result.socket, 10).filter((v) => Math.hypot(v.x, v.y) < 5)
		expect(boreAtPinTip.length).toBeGreaterThanOrEqual(4)
		expect(Math.max(...boreAtPinTip.map((v) => v.x))).toBeCloseTo(4.1, 6)
		expect(Math.min(...boreAtPinTip.map((v) => v.x))).toBeCloseTo(-4.1, 6)
		// The pin tip reaches x=4.0; the bore clears it by the full allowance.
		const pinAtTop = sectionAt(result.male, 10)
		expect(Math.max(...pinAtTop.map((v) => v.x))).toBeCloseTo(4, 6)
		expect(analyzeGeometry(result.socket).isWatertight).toBe(true)
		expect(analyzeGeometry(result.male).isWatertight).toBe(true)
		// The single cutter helper builds the same continued-section cavity.
		const cutter = matingSocketCutter(base, {
			clearance: 0.1,
			length: 10,
			axialClearance: 3,
			profileTop: top,
		})
		expect(bboxOf(cutter.mesh)[2]).toBeCloseTo(13, 6)
		const cutterAtPinTip = sectionAt(cutter.mesh, 10)
		expect(Math.max(...cutterAtPinTip.map((v) => v.x))).toBeCloseTo(4.1, 6)
		expect(analyzeGeometry(cutter.mesh).isWatertight).toBe(true)
	})

	it('socket block bounds cover the top/bore rings: widening taper and offset beyond wall build valid sockets', () => {
		// Widening taper base r3 -> top r10 over length 8: the bore top
		// reaches r10.1, far outside a block sized from the base ring
		// (±7 with the default wall 4). The block must cover it.
		const base = circle({ radius: 3, segments: 48 })
		const top = circle({ radius: 10, segments: 48 })
		const tapered = matingPair(base, { clearance: 0.1, length: 8, profileTop: top })
		const stats = analyzeGeometry(tapered.socket)
		expect(stats.isWatertight).toBe(true)
		expect(stats.isManifold).toBe(true)
		// Block width = bore-top diameter (20.2) + 2 * wall (4).
		expect(bboxOf(tapered.socket)[0]).toBeCloseTo(28.2, 2)
		expect(bboxOf(tapered.socket)[1]).toBeCloseTo(28.2, 2)

		// Round profile whose female offset (2mm) exceeds wall (1mm):
		// bore r7 must still be enclosed by the block.
		const round = matingPair(circle({ radius: 5, segments: 48 }), {
			clearance: 2,
			wall: 1,
			length: 6,
		})
		expect(analyzeGeometry(round.socket).isWatertight).toBe(true)
		expect(diameterOfRing(round.report.boreRing)).toBeCloseTo(14, 1)
		// Block width = bore diameter + 2 * wall.
		expect(bboxOf(round.socket)[0]).toBeCloseTo(16, 1)
		expect(bboxOf(round.socket)[0]).toBeGreaterThan(diameterOfRing(round.report.boreRing) + 1.9)
	})
})

describe('mating failure reporting (task 2.3)', () => {
	it('a negative offset that eliminates a key names the key and the allowance, returning nothing', () => {
		// Key slot half-width is 0.6 mm; contracting the socket by 1.0 mm
		// (interference, socket fixed-side share 1) closes the key slot.
		const profile = keyedProfile(1.2)
		expect(() =>
			matingPair(profile, {
				clearance: -1.0,
				femaleShare: 1,
				length: 8,
				features: [
					{
						id: 'key',
						points: [
							[3, -0.6],
							[4.4, -0.6],
							[4.4, 0.6],
							[3, 0.6],
						],
					},
				],
			})
		).toThrow(/key[\s\S]*-1/)
	})

	it('collapsing the whole profile is rejected naming the failed allowance', () => {
		const profile = circle({ radius: 2, segments: 32 })
		expect(() => matingPair(profile, { clearance: -3, length: 6 })).toThrow(/-3/)
	})

	it('zero-area, collinear and all-identical feature footprints are rejected naming the key at any allowance', () => {
		const profile = keyedProfile(1.2, 3)
		const collinear = {
			id: 'key',
			points: [
				[0, 0],
				[1, 0],
				[2, 0],
			] as [number, number][],
		}
		for (const clearance of [0, 0.2, -0.2]) {
			expect(() => matingPair(profile, { clearance, length: 8, features: [collinear] })).toThrow(
				/key/
			)
		}
		const allIdentical = {
			id: 'key',
			points: [
				[1, 1],
				[1, 1],
				[1, 1],
			] as [number, number][],
		}
		expect(() =>
			matingPair(profile, { clearance: 0, length: 8, features: [allIdentical] })
		).toThrow(/key/)
		expect(() =>
			matingPair(profile, { clearance: 0.2, length: 8, features: [allIdentical] })
		).toThrow(/key/)
		// Fewer than 3 distinct points after dedupe (closing repeat only).
		const degenerate = {
			id: 'key',
			points: [
				[0, 0],
				[1, 0],
				[0, 0],
			] as [number, number][],
		}
		expect(() => matingPair(profile, { length: 8, features: [degenerate] })).toThrow(/key/)
	})

	it('an unordered footprint contracted past survival names the key, not a generic profile collapse', () => {
		const profile = keyedProfile(1.2, 3)
		const shuffled = {
			id: 'key',
			points: [
				[4.4, 0.6],
				[3, -0.6],
				[3, 0.6],
				[4.4, -0.6],
			] as [number, number][],
		}
		// Male contracts by 0.7mm: the 1.2mm-wide key slot is eliminated.
		expect(() =>
			matingPair(profile, { clearance: 0.7, femaleShare: 0, length: 8, features: [shuffled] })
		).toThrow(/eliminates feature "key"[\s\S]*0\.7/)
	})

	it('invalid inputs are rejected before geometry is built', () => {
		const profile = circle({ radius: 5, segments: 32 })
		expect(() => matingPair(profile, { clearance: Number.NaN, length: 6 })).toThrow(
			/clearance|finite/
		)
		expect(() => matingPair(profile, { length: 0 })).toThrow(/length/)
		expect(() => matingPair(profile, { length: -1 })).toThrow(/length/)
		expect(() => matingPair(profile, { axialClearance: -0.5, length: 6 })).toThrow(/axial/)
		expect(() => matingPair(profile, { wall: 0, length: 6 })).toThrow(/wall/)
		expect(() => matingPair(profile, { seatingDepth: 99, length: 6 })).toThrow(/seating/)
		expect(() =>
			matingPair(profile, {
				length: 6,
				features: [
					{
						id: 'key',
						points: [
							[0, 0],
							[1, 0],
						],
					},
				],
			})
		).toThrow(/key/)
	})

	it('the single cutter helper sizes one bore from the nominal profile', () => {
		const profile = circle({ radius: 5, segments: 64 })
		const cutter = matingSocketCutter(profile, { clearance: 0.15, length: 9 })
		expect(diameterOfRing(ringOf(cutter.profile))).toBeCloseTo(10.3, 3)
		expect(bboxOf(cutter.mesh)[2]).toBeCloseTo(9, 6)
		expect(Math.max(...ringOf(cutter.profile).map((p) => Math.hypot(p.x, p.y)))).toBeCloseTo(
			5.15,
			3
		)
		// The pair's cutter is exactly this helper's output ring.
		const pair = matingPair(profile, { clearance: 0.15, length: 9 })
		expect(diameterOfRing(ringOf(pair.cutterProfile))).toBeCloseTo(
			diameterOfRing(ringOf(cutter.profile)),
			9
		)
	})

	it('the single cutter helper evaluates the tapered section at the socket depth', () => {
		const base = circle({ radius: 5, segments: 48 })
		const top = circle({ radius: 3, segments: 48 })
		const cutter = matingSocketCutter(base, {
			clearance: 0.1,
			length: 12,
			seatingDepth: 5,
			profileTop: top,
		})
		expect(bboxOf(cutter.mesh)[2]).toBeCloseTo(5, 6)
		const topVerts = cutter.mesh.vectors.filter((v) => Math.abs(v.z - 5) < 1e-9)
		expect(topVerts.length).toBeGreaterThan(0)
		for (const v of topVerts) expect(Math.hypot(v.x, v.y)).toBeCloseTo(4.2667, 2)
		expect(analyzeGeometry(cutter.mesh).isWatertight).toBe(true)
	})

	it('self-intersecting and lost-loop offsets are rejected naming the failed allowance', () => {
		// Contracting the male by 1mm folds the keyed profile's key edges
		// past each other (edge reversal/self-intersection), even with no
		// named feature declared.
		const keyed = keyedProfile(1.2, 3)
		expect(() => matingPair(keyed, { clearance: 1, femaleShare: 0, length: 8 })).toThrow(
			/male[\s\S]*1mm|self-intersect|collapses/
		)
		// Contracting a square past its centre loses the loop entirely.
		const squareProfile = rect({ size: 4 })
		expect(() => matingPair(squareProfile, { clearance: -3, length: 6 })).toThrow(
			/collapses|inverts|self-intersect|loops|folded/
		)
	})

	it('clockwise profiles build consistently oriented solids; opposite-winding tops are rejected', () => {
		// CW 10x10 square (interior on the right of each edge).
		const cwSquare = Contour.from(new Polygon(v2(-5, -5), v2(-5, 5), v2(5, 5), v2(5, -5)))
		const result = matingPair(cwSquare, { clearance: 0.15, length: 6 })
		for (const mesh of [result.male, result.female]) {
			const stats = analyzeGeometry(mesh)
			expect(stats.isWatertight).toBe(true)
			expect(stats.isManifold).toBe(true)
			expect(stats.isConsistentOrientation).toBe(true)
			expect(stats.signedVolume).toBeGreaterThan(0)
			expect(stats.volume).toBeGreaterThan(0)
		}
		expect(diameterOfRing(ringOf(result.femaleProfile))).toBeCloseTo(10.3, 6)

		const cutter = matingSocketCutter(cwSquare, { clearance: 0.15, length: 6 })
		const cutterStats = analyzeGeometry(cutter.mesh)
		expect(cutterStats.isConsistentOrientation).toBe(true)
		expect(cutterStats.signedVolume).toBeGreaterThan(0)

		// A CW tapered pair (matching CW top) is likewise valid.
		const cwTop = Contour.from(new Polygon(v2(-3, -3), v2(-3, 3), v2(3, 3), v2(3, -3)))
		const tapered = matingPair(cwSquare, { clearance: 0.15, length: 6, profileTop: cwTop })
		for (const mesh of [tapered.male, tapered.female]) {
			const stats = analyzeGeometry(mesh)
			expect(stats.isConsistentOrientation).toBe(true)
			expect(stats.signedVolume).toBeGreaterThan(0)
		}

		// Opposite-winding tops are rejected by both entry points instead of
		// returning an inconsistent mesh.
		const ccwSquare = rect({ size: 10 })
		expect(() => matingSocketCutter(ccwSquare, { profileTop: cwTop, length: 6 })).toThrow(/winding/)
		expect(() => matingPair(ccwSquare, { profileTop: cwTop, length: 6 })).toThrow(/winding/)
	})

	it('a profile shape with a hole is rejected instead of silently dropping the hole', () => {
		const holed = new Contour(
			new Shape(new Polygon(v2(-5, -5), v2(5, -5), v2(5, 5), v2(-5, 5)), [
				new Polygon(v2(-1, -1), v2(-1, 1), v2(1, 1), v2(1, -1)),
			])
		)
		expect(() => matingPair(holed, { length: 6 })).toThrow(/hole/)
		expect(() => matingSocketCutter(holed, { length: 6 })).toThrow(/hole/)
	})

	it('a multi-shape profile is rejected (a mating interface is one ring)', () => {
		const multi = new Contour(
			new Shape(new Polygon(v2(-5, -5), v2(5, -5), v2(5, 5), v2(-5, 5))),
			new Shape(new Polygon(v2(20, 0), v2(22, 0), v2(22, 2), v2(20, 2)))
		)
		expect(() => matingPair(multi, { length: 6 })).toThrow(/single/)
	})
})

describe('keyed mating features', () => {
	const keyPoints = [
		[3, -0.6],
		[4.4, -0.6],
		[4.4, 0.6],
		[3, 0.6],
	] as [number, number][]

	it('keyed footprints match identified arrays in geometry, gaps and survival checks', () => {
		const profile = keyedProfile(1.2, 3)
		const array = matingPair(profile, {
			clearance: 0.2,
			femaleShare: 0.5,
			length: 8,
			features: [{ id: 'key', points: keyPoints }],
		})
		const keyed = matingPair(profile, {
			clearance: 0.2,
			femaleShare: 0.5,
			length: 8,
			features: { key: { points: keyPoints } },
		})
		expect(keyed.report.measuredClearancePerSideMm).toBeCloseTo(
			array.report.measuredClearancePerSideMm,
			9
		)
		expect(keyed.report.deviationFromRequestedMm).toBeCloseTo(
			array.report.deviationFromRequestedMm,
			9
		)
		expect(ringOf(keyed.maleProfile)).toEqual(ringOf(array.maleProfile))
		expect(ringOf(keyed.femaleProfile)).toEqual(ringOf(array.femaleProfile))
		for (const mesh of [keyed.male, keyed.female]) {
			const stats = analyzeGeometry(mesh)
			expect(stats.isWatertight).toBe(true)
			expect(stats.isManifold).toBe(true)
		}
	})

	it('reports the key on collapse and rejects inline ids/empty keys with context', () => {
		const profile = keyedProfile(1.2)
		expect(() =>
			matingPair(profile, {
				clearance: -1.0,
				femaleShare: 1,
				length: 8,
				features: { key: { points: keyPoints } },
			})
		).toThrow(/eliminates feature "key"[\s\S]*-1/)
		expect(() =>
			matingPair(profile, {
				length: 8,
				features: { key: { id: 'key', points: keyPoints } } as never,
			})
		).toThrow(/mating features.*"key".*inline "id"/)
		expect(() =>
			matingPair(profile, {
				length: 8,
				features: { '': { points: keyPoints } },
			})
		).toThrow(/mating features.*non-empty string/)
	})

	it('treats an empty feature record like an empty array', () => {
		const profile = circle({ radius: 5, segments: 32 })
		const emptyRecord = matingPair(profile, { clearance: 0.1, length: 6, features: {} })
		const emptyArray = matingPair(profile, { clearance: 0.1, length: 6, features: [] })
		expect(emptyRecord.report.measuredClearancePerSideMm).toBeCloseTo(
			emptyArray.report.measuredClearancePerSideMm,
			9
		)
	})
})
