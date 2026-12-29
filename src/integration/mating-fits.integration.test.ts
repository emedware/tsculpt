import { describe, expect, it } from 'vitest'
import { box } from '../core/geometries'
import { analyzeGeometry } from '../core/geometry-utils'
import { createCalibrationRecord, matingPair, matingSocketCutter } from '../core/manufacturing'
import { circle, regularPolygon, square } from '../core/shapes'
import { v2, v3 } from '../core/types/builders'
import { Contour, Polygon } from '../core/types/contour'

/**
 * Mating fits on the real backends (task 3.2). This file exercises, on the
 * real geometry stack:
 *  - the public `tsculpt/manufacturing` workflow (`matingPair`,
 *    `matingSocketCutter`, calibrated fits) and validates the returned
 *    meshes with `analyzeGeometry`;
 *  - a Clipper2-backed contour offset (`Contour.offset`) supplying the
 *    nominal profile that `matingPair` then offsets;
 *  - the hole-feature workflow (`Mesh.hole`) cutting a socket at the bore
 *    diameter reported by `matingPair`; and
 *  - an assembly block fixture: the mating cutter solid subtracted from a
 *    block through the real Boolean backend.
 * The mating offset itself is exact arithmetic on sampled vertices, so
 * these assert the same nominal dimensions as the facade tier while
 * proving the meshes validate under the real geometry stack.
 */

function ringOf(contour: Contour): { x: number; y: number }[] {
	expect(contour.length).toBe(1)
	return [...contour[0]!.polygon.array].map((p) => ({ x: p.x, y: p.y }))
}

function extent(ring: readonly { x: number; y: number }[]): number {
	const xs = ring.map((p) => p.x)
	const ys = ring.map((p) => p.y)
	return Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys))
}

describe('mating fits on real backends', () => {
	it('fixed 10 mm pin at +0.15/-0.05 mm gives 10.30/9.90 bores with printable solids', () => {
		const profile = circle({ radius: 5, segments: 72 })
		const loose = matingPair(profile, { clearance: 0.15, length: 10 })
		expect(loose.report.nominalBoreDiameterMm).toBeCloseTo(10.3, 6)
		expect(loose.report.measuredClearancePerSideMm).toBeCloseTo(0.15, 3)
		expect(extent(ringOf(loose.femaleProfile))).toBeCloseTo(10.3, 3)
		for (const mesh of [loose.male, loose.female]) {
			const stats = analyzeGeometry(mesh)
			expect(stats.isWatertight).toBe(true)
			expect(stats.isManifold).toBe(true)
			expect(stats.isConsistentOrientation).toBe(true)
			expect(stats.signedVolume).toBeGreaterThan(0)
			expect(stats.volume).toBeGreaterThan(0)
		}
		// Seated pin fits inside the socket depth with zero axial play.
		const pinZ = loose.male.bbox()
		const socketZ = loose.socket.bbox()
		expect(pinZ.max[2]).toBeCloseTo(10, 6)
		expect(socketZ.max[2]).toBeCloseTo(10, 6)

		const press = matingPair(profile, { clearance: -0.05, length: 10 })
		expect(press.report.nominalBoreDiameterMm).toBeCloseTo(9.9, 6)
		expect(press.report.measuredClearancePerSideMm).toBeCloseTo(-0.05, 3)
	})

	it('calibrated fit resolves through matingPair; the single cutter agrees', () => {
		const profile = circle({ radius: 5, segments: 64 })
		const record = createCalibrationRecord({
			printerId: 'bambu-a1',
			materialId: 'pla',
			process: 'fdm',
			orientation: 'vertical',
			featureClass: 'bore',
			fit: 'sliding',
			nominalGapMm: 0.3,
			correctionPerSideMm: 0.15,
		})
		const pair = matingPair(profile, {
			fit: 'sliding',
			calibrationRecords: [record],
			printerId: 'bambu-a1',
			materialId: 'pla',
			process: 'fdm',
			orientation: 'vertical',
			featureClass: 'bore',
			length: 8,
		})
		expect(pair.report.allowanceSource).toBe('calibration')
		expect(pair.report.requestedClearancePerSideMm).toBeCloseTo(0.15, 9)
		expect(pair.report.nominalBoreDiameterMm).toBeCloseTo(10.3, 6)

		const cutter = matingSocketCutter(profile, { clearance: 0.15, length: 8 })
		expect(cutter.diameterMm).toBeCloseTo(10.3, 3)
		expect(extent(ringOf(cutter.profile))).toBeCloseTo(extent(ringOf(pair.cutterProfile)), 9)
	})

	it('keyed and polygonal profiles seat with axial play on real backends', () => {
		const keyed = Contour.from(
			new Polygon(
				v2(-3, -3),
				v2(3, -3),
				v2(3, -0.6),
				v2(4.4, -0.6),
				v2(4.4, 0.6),
				v2(3, 0.6),
				v2(3, 3),
				v2(-3, 3)
			)
		)
		const pair = matingPair(keyed, {
			clearance: 0.2,
			femaleShare: 0.5,
			axialClearance: 0.3,
			length: 12,
		})
		expect(pair.report.femaleOffsetMm).toBeCloseTo(0.1, 9)
		expect(pair.report.maleOffsetMm).toBeCloseTo(-0.1, 9)
		expect(pair.report.socketDepthMm).toBeCloseTo(12.3, 6)
		expect(pair.socket.bbox().max[2]).toBeCloseTo(12.3, 6)
		expect(pair.male.bbox().max[2]).toBeCloseTo(12, 6)
		const stats = analyzeGeometry(pair.female)
		expect(stats.isWatertight).toBe(true)
		expect(stats.volume).toBeGreaterThan(0)

		const hexPair = matingPair(regularPolygon({ sides: 6, radius: 5 }), {
			clearance: 0.1,
			length: 6,
		})
		expect(hexPair.report.nominalBoreDiameterMm).toBeCloseTo(10.2, 6)
		expect(hexPair.report.deviationFromRequestedMm).toBeGreaterThan(0)
	})

	it('keyed feature records match identified arrays on real backends', () => {
		const keyed = Contour.from(
			new Polygon(
				v2(-3, -3),
				v2(3, -3),
				v2(3, -0.6),
				v2(4.4, -0.6),
				v2(4.4, 0.6),
				v2(3, 0.6),
				v2(3, 3),
				v2(-3, 3)
			)
		)
		const points = [
			[3, -0.6],
			[4.4, -0.6],
			[4.4, 0.6],
			[3, 0.6],
		] as [number, number][]
		const options = { clearance: 0.2, femaleShare: 0.5, length: 8 }
		const array = matingPair(keyed, { ...options, features: [{ id: 'key', points }] })
		const record = matingPair(keyed, { ...options, features: { key: { points } } })
		expect(record.report.measuredClearancePerSideMm).toBeCloseTo(
			array.report.measuredClearancePerSideMm,
			9
		)
		expect(extent(ringOf(record.maleProfile))).toBeCloseTo(extent(ringOf(array.maleProfile)), 9)
		expect(extent(ringOf(record.femaleProfile))).toBeCloseTo(extent(ringOf(array.femaleProfile)), 9)
		for (const mesh of [record.male, record.female]) {
			const stats = analyzeGeometry(mesh)
			expect(stats.isWatertight).toBe(true)
			expect(stats.isManifold).toBe(true)
		}
		expect(() =>
			matingPair(keyed, {
				clearance: -1,
				femaleShare: 1,
				length: 8,
				features: { key: { points } },
			})
		).toThrow(/eliminates feature "key"[\s\S]*-1/)
	})

	it('a Clipper2-backed contour offset supplies the nominal profile for a mating pair', async () => {
		// Real Clipper2 offset: a 10mm square grown by 1mm per side is a
		// 12mm square profile (integer offset keeps WASM output exact).
		const grown = await square({ size: 10 }).offset(1)
		expect(grown.constructor.name).toBe('Clipper2Contour')
		expect(extent(ringOf(grown as Contour))).toBeCloseTo(12, 3)
		// Feeding that Clipper2 profile into matingPair: a split 0.2mm
		// allowance moves the pin to 11.8 and the bore to 12.2.
		const pair = matingPair(grown, { clearance: 0.2, femaleShare: 0.5, length: 8 })
		expect(pair.report.nominalPinDiameterMm).toBeCloseTo(11.8, 6)
		expect(pair.report.nominalBoreDiameterMm).toBeCloseTo(12.2, 6)
		expect(extent(ringOf(pair.maleProfile))).toBeCloseTo(11.8, 6)
		expect(extent(ringOf(pair.femaleProfile))).toBeCloseTo(12.2, 6)
		for (const mesh of [pair.male, pair.female]) {
			const stats = analyzeGeometry(mesh)
			expect(stats.isWatertight).toBe(true)
			expect(stats.isManifold).toBe(true)
			expect(stats.isConsistentOrientation).toBe(true)
			expect(stats.signedVolume).toBeGreaterThan(0)
		}
	})

	it('cutter subtracted from an assembly block and a hole feature at the reported bore agree', async () => {
		const profile = circle({ radius: 5, segments: 64 })
		const pair = matingPair(profile, { clearance: 0.15, length: 8 })
		const cutter = matingSocketCutter(profile, { clearance: 0.15, length: 8 })
		// Assembly block fixture (18x18x8, z 0..8): subtract the mating
		// cutter through the real Boolean backend.
		const block = box({ radius: v3(9, 9, 4), center: v3(0, 0, 4) })
		const socketBlock = await block.subtract(cutter.mesh)
		const blockStats = analyzeGeometry(socketBlock)
		expect(blockStats.isWatertight).toBe(true)
		expect(blockStats.isManifold).toBe(true)
		expect(blockStats.isConsistentOrientation).toBe(true)
		expect(blockStats.signedVolume).toBeGreaterThan(0)
		// Analytic volume: block minus the cutter polygon prism.
		const boreRing = ringOf(cutter.profile)
		let boreArea = 0
		for (let i = 0; i < boreRing.length; i++) {
			const p = boreRing[i]!
			const q = boreRing[(i + 1) % boreRing.length]!
			boreArea += p.x * q.y - q.x * p.y
		}
		boreArea = Math.abs(boreArea) / 2
		const expected = 18 * 18 * 8 - boreArea * 8
		expect(Math.abs(blockStats.volume - expected) / expected).toBeLessThan(0.01)

		// The hole-feature workflow cuts the same nominal bore (diameter and
		// depth taken from the mating report) into a taller block (18x18x10)
		// as a blind socket of the reported seating depth.
		const holeBlock = box({ radius: v3(9, 9, 5), center: v3(0, 0, 5) })
		const holed = await holeBlock.hole({
			origin: v3(0, 0, 10),
			z: v3(0, 0, -1),
			diameter: pair.report.nominalBoreDiameterMm,
			depth: pair.report.seatingDepthMm,
			segments: 64,
		})
		const holeStats = analyzeGeometry(holed)
		expect(holeStats.isWatertight).toBe(true)
		expect(holeStats.isManifold).toBe(true)
		expect(holeStats.isConsistentOrientation).toBe(true)
		const expectedHole = 18 * 18 * 10 - boreArea * pair.report.seatingDepthMm
		expect(Math.abs(holeStats.volume - expectedHole) / expectedHole).toBeLessThan(0.01)
		expect(holeStats.volume).toBeLessThan(18 * 18 * 10)
	})
})
