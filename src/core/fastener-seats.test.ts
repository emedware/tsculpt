import { describe, expect, it } from 'vitest'
import { withDiagnostics } from './diagnostics'
import { fastenerSeat, FASTENER_SEAT_KINDS } from './fastener-seats'
import { box } from './geometries'
import { analyzeGeometry } from './geometry-utils'
import { frameBase } from './local-coordinate-frames'
import { createCalibrationRecord } from './manufacturing'
import { v3 } from './types/builders'

function blocker(center: [number, number, number], half: [number, number, number]) {
	return box({
		radius: v3(half[0], half[1], half[2]),
		center: v3(center[0], center[1], center[2]),
	})
}

function expectValidPart(mesh: ReturnType<typeof fastenerSeat>['part']) {
	const stats = analyzeGeometry(mesh, { diagnostics: 'silent' })
	expect(stats.isWatertight).toBe(true)
	expect(stats.isManifold).toBe(true)
	expect(stats.isConsistentOrientation).toBe(true)
	expect(stats.signedVolume).toBeGreaterThan(0)
	expect(stats.volume).toBeGreaterThan(0)
}

describe('fastener seats', () => {
	it('builds screw bosses, pilot holes, nut traps, captive pockets and heat-set seats', () => {
		for (const kind of FASTENER_SEAT_KINDS) {
			const result = fastenerSeat({ kind, diagnostics: 'silent' })
			expect(result.report.kind).toBe(kind)
			expect(result.report.id).toBe(kind)
			expect(result.report.accessibility).toBe('clear')
			expect(result.report.accessible).toBe(true)
			expect(result.report.assembly).toBeNull()
			expectValidPart(result.part)
			expect(result.report.measurements.bounds.max[2]).toBeCloseTo(12, 9)
		}
	})

	it('updates the seat and pilot and reports measured floor thickness when insert depth changes in a boss', () => {
		const shallow = fastenerSeat({
			kind: 'screw-boss',
			insertDepth: 4,
			pilotDepth: 4,
			height: 14,
			diagnostics: 'silent',
		})
		const deep = fastenerSeat({
			kind: 'screw-boss',
			insertDepth: 7,
			pilotDepth: 4,
			height: 14,
			diagnostics: 'silent',
		})
		expect(shallow.report.measurements.seatDepthMm).toBeCloseTo(4, 9)
		expect(deep.report.measurements.seatDepthMm).toBeCloseTo(7, 9)
		expect(shallow.report.measurements.pilotDepthMm).toBeCloseTo(4, 9)
		expect(deep.report.measurements.pilotDepthMm).toBeCloseTo(4, 9)
		expect(shallow.report.measurements.floorThicknessMm).toBeCloseTo(6, 9)
		expect(deep.report.measurements.floorThicknessMm).toBeCloseTo(3, 9)
		expect(deep.report.measurements.totalDepthMm).toBeCloseTo(11, 9)
		expect(shallow.report.wall.floorThicknessMm).toBeCloseTo(6, 9)
		expect(deep.report.wall.floorThicknessMm).toBeCloseTo(3, 9)
		// The deeper seat removes more material from the same boss.
		expect(analyzeGeometry(deep.part, { diagnostics: 'silent' }).volume).toBeLessThan(
			analyzeGeometry(shallow.part, { diagnostics: 'silent' }).volume
		)
		// Both recesses actually exist in the built mesh: the seat shoulder and
		// blind stop rings sit at their expected depths.
		const verts = deep.part.vectors
		const radius = (v: (typeof verts)[number]) => Math.hypot(v.x, v.y)
		expect(
			verts.some(
				(v) =>
					Math.abs(v.z - deep.report.measurements.seatDepthMm) < 1e-6 &&
					Math.abs(radius(v) - deep.report.measurements.pilotDiameterMm / 2) < 1e-5
			)
		).toBe(true)
		expect(
			verts.some(
				(v) =>
					Math.abs(v.z - deep.report.measurements.totalDepthMm) < 1e-6 &&
					radius(v) < deep.report.measurements.pilotDiameterMm / 2 + 1e-5
			)
		).toBe(true)
		expectValidPart(shallow.part)
		expectValidPart(deep.part)
	})

	it('scopes calibrated clearance per call and applies it to the hardware diameters', () => {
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
		const calibrated = fastenerSeat({
			kind: 'heat-set-insert',
			fit: 'sliding',
			calibrationRecords: [record],
			printerId: 'bambu-a1',
			materialId: 'pla',
			process: 'fdm',
			orientation: 'vertical',
			featureClass: 'bore',
			diagnostics: 'silent',
		})
		expect(calibrated.report.allowance.source).toBe('calibration')
		expect(calibrated.report.allowance.appliedPerSideMm).toBeCloseTo(0.15, 9)
		expect(calibrated.report.measurements.seatDiameterMm).toBeCloseTo(5 + 0.3, 9)
		expect(calibrated.report.measurements.pilotDiameterMm).toBeCloseTo(3 + 0.3, 9)

		const nominal = fastenerSeat({ kind: 'heat-set-insert', diagnostics: 'silent' })
		expect(nominal.report.allowance.source).toBe('none')
		expect(nominal.report.allowance.appliedPerSideMm).toBe(0)
		expect(nominal.report.measurements.seatDiameterMm).toBeCloseTo(5, 9)
		expect(analyzeGeometry(calibrated.part, { diagnostics: 'silent' }).volume).toBeLessThan(
			analyzeGeometry(nominal.part, { diagnostics: 'silent' }).volume
		)
		expectValidPart(calibrated.part)
	})

	it('checks the lateral entry slot tool path and residual pocket walls in the chosen orientation', () => {
		const clear = fastenerSeat({
			kind: 'nut-trap',
			width: 20,
			depth: 20,
			height: 12,
			pocketWidth: 6,
			pocketLength: 6,
			pocketDepth: 3,
			slotWidth: 4,
			entrySide: '+y',
			obstacles: [{ id: 'far', mesh: blocker([30, 0, 0], [1, 1, 1]) }],
			samples: 8,
			nearContact: 0.5,
			minPoseSpacing: 0.05,
			diagnostics: 'silent',
		})
		expect(clear.report.toolPath.kind).toBe('lateral')
		expect(clear.report.toolPath.direction).toEqual([0, -1, 0])
		expect(clear.report.accessibility).toBe('clear')
		expect(clear.report.accessible).toBe(true)
		expect(clear.report.assembly?.status).toBe('clear')
		const wall = clear.report.wall
		expect(wall.floorThicknessMm).toBeCloseTo(9, 9)
		expect(wall.sides?.find((s) => s.side === '+y')?.open).toBe(true)
		expect(wall.sides?.find((s) => s.side === '+y')?.thicknessMm).toBe(0)
		const closed = wall.sides!.filter((s) => !s.open)
		expect(closed).toHaveLength(3)
		for (const side of closed) expect(side.thicknessMm).toBeGreaterThan(0)
		expect(wall.minimumWallMm).toBeCloseTo(7, 9)
		expect(wall.ok).toBe(true)
		expectValidPart(clear.part)

		const blocked = fastenerSeat({
			kind: 'nut-trap',
			width: 20,
			depth: 20,
			height: 12,
			pocketWidth: 6,
			pocketLength: 6,
			pocketDepth: 3,
			slotWidth: 4,
			entrySide: '+y',
			obstacles: [{ id: 'neighbor-wall', mesh: blocker([0, 11.5, 1.5], [1.5, 0.6, 1.5]) }],
			samples: 8,
			nearContact: 0.5,
			minPoseSpacing: 0.05,
			diagnostics: 'silent',
		})
		expect(blocked.report.accessibility).toBe('blocked')
		expect(blocked.report.accessible).toBe(false)
		expect(blocked.report.obstructions[0]?.seatId).toBe('nut-trap')
		expect(blocked.report.obstructions[0]?.obstacleId).toBe('neighbor-wall')
		expect(blocked.report.obstructions[0]?.measuredGapMm).toBeLessThan(0)
		expect(blocked.report.message).toContain('neighbor-wall')
		expect(blocked.report.message).toContain('nut-trap')
		expect(blocked.report.assembly?.status).toBe('collision')
	})

	it('preserves rectangular pocket extents, walls and tool defaults on ±y entry sides', () => {
		for (const entrySide of ['+y', '-y'] as const) {
			const result = fastenerSeat({
				kind: 'nut-trap',
				width: 20,
				depth: 40,
				height: 12,
				pocketWidth: 2,
				pocketLength: 10,
				pocketDepth: 3,
				slotWidth: 2,
				entrySide,
				minWall: 8,
				diagnostics: 'silent',
			})
			expectValidPart(result.part)
			const m = result.report.measurements
			expect(m.pocketWidthMm).toBe(2)
			expect(m.pocketLengthMm).toBe(10)
			const wall = result.report.wall
			expect(wall.sides?.find((s) => s.side === '+x')?.thicknessMm).toBeCloseTo(9, 9)
			expect(wall.sides?.find((s) => s.side === '-x')?.thicknessMm).toBeCloseTo(9, 9)
			const openSide = wall.sides?.find((s) => s.side === entrySide)
			expect(openSide?.open).toBe(true)
			expect(openSide?.thicknessMm).toBe(0)
			const oppositeSide = entrySide === '+y' ? '-y' : '+y'
			expect(wall.sides?.find((s) => s.side === oppositeSide)?.thicknessMm).toBeCloseTo(15, 9)
			expect(wall.minimumWallMm).toBeCloseTo(9, 9)
			expect(wall.ok).toBe(true)
			// On the entry face the inner pocket boundary spans local X ±1
			// (pocketWidth/2) and local Y ±5 (pocketLength/2).
			const innerAtEntry = result.part.vectors.filter(
				(v) =>
					Math.abs(v.z) < 1e-9 &&
					Math.abs(v.x) < 10 - 1e-9 &&
					Math.abs(v.y) < 20 - 1e-9
			)
			expect(innerAtEntry.length).toBeGreaterThan(0)
			expect(Math.max(...innerAtEntry.map((v) => Math.abs(v.x)))).toBeCloseTo(1, 9)
			expect(Math.max(...innerAtEntry.map((v) => Math.abs(v.y)))).toBeCloseTo(5, 9)
			expect(result.report.toolPath.kind).toBe('lateral')
			expect(result.report.toolPath.direction).toEqual(entrySide === '+y' ? [0, -1, 0] : [0, 1, 0])
			expect(result.report.toolPath.toolLengthMm).toBe(20)
			expect(result.report.toolPath.toolWidthMm).toBeCloseTo(2, 9)
		}

		// Documented input that previously exceeded the swapped local X half-width.
		const valid = fastenerSeat({
			kind: 'nut-trap',
			width: 10,
			depth: 40,
			height: 12,
			pocketWidth: 4,
			pocketLength: 20,
			pocketDepth: 3,
			entrySide: '+y',
			diagnostics: 'silent',
		})
		expectValidPart(valid.part)
		expect(valid.report.wall.sides?.find((s) => s.side === '+x')?.thicknessMm).toBeCloseTo(3, 9)
		expect(valid.report.wall.sides?.find((s) => s.side === '-y')?.thicknessMm).toBeCloseTo(10, 9)
		expect(valid.report.measurements.slotWidthMm).toBeCloseTo(4, 9)
	})

	it('uses oriented slot and tool defaults for non-square pockets', () => {
		const result = fastenerSeat({
			kind: 'nut-trap',
			width: 20,
			depth: 12,
			height: 12,
			pocketWidth: 10,
			pocketLength: 4,
			pocketDepth: 3,
			entrySide: '+y',
			diagnostics: 'silent',
		})
		expectValidPart(result.part)
		expect(result.report.measurements.slotWidthMm).toBeCloseTo(10, 9)
		const innerAtEntry = result.part.vectors.filter(
			(v) =>
				Math.abs(v.z) < 1e-9 && Math.abs(v.x) < 10 - 1e-9 && Math.abs(v.y) < 6 - 1e-9
		)
		expect(Math.max(...innerAtEntry.map((v) => Math.abs(v.x)))).toBeCloseTo(5, 9)
		expect(Math.max(...innerAtEntry.map((v) => Math.abs(v.y)))).toBeCloseTo(2, 9)
		expect(result.report.toolPath.kind).toBe('lateral')
		expect(result.report.toolPath.direction).toEqual([0, -1, 0])
		expect(result.report.toolPath.toolLengthMm).toBe(20)
		expect(result.report.toolPath.toolWidthMm).toBeCloseTo(10, 9)
		expect(result.report.toolPath.toolHeightMm).toBeCloseTo(3, 9)
	})

	it('checks axial entry access and closes all pocket walls when the lateral slot is disabled', () => {
		const base = {
			kind: 'nut-trap' as const,
			width: 20,
			depth: 20,
			height: 12,
			pocketWidth: 6,
			pocketLength: 8,
			pocketDepth: 3,
			slot: false,
			samples: 8,
			nearContact: 0.5,
			minPoseSpacing: 0.05,
			diagnostics: 'silent' as const,
		}
		const blocked = fastenerSeat({
			...base,
			obstacles: [{ id: 'entry-blocker', mesh: blocker([0, 0, -2], [1, 1, 1]) }],
		})
		expect(blocked.report.toolPath.kind).toBe('axial')
		expect(blocked.report.toolPath.direction).toEqual([0, 0, 1])
		expect(blocked.report.accessibility).toBe('blocked')
		expect(blocked.report.accessible).toBe(false)
		expect(blocked.report.obstructions[0]?.obstacleId).toBe('entry-blocker')
		expect(blocked.report.measurements.slotWidthMm).toBeUndefined()
		expect(blocked.report.measurements.entrySide).toBeUndefined()
		expect(blocked.report.wall.sides?.every((s) => !s.open)).toBe(true)
		expectValidPart(blocked.part)

		const clear = fastenerSeat({
			...base,
			obstacles: [{ id: 'closed-side-wall', mesh: blocker([10.5, 0, 1.5], [0.5, 1.5, 1]) }],
		})
		expect(clear.report.toolPath.kind).toBe('axial')
		expect(clear.report.accessibility).toBe('clear')
		expect(clear.report.accessible).toBe(true)
		expect(clear.report.assembly?.status).toBe('clear')
		expect(clear.report.wall.minimumWallMm).toBeCloseTo(6, 9)
		const innerAtEntry = clear.part.vectors.filter(
			(v) =>
				Math.abs(v.z) < 1e-9 && Math.abs(v.x) < 10 - 1e-9 && Math.abs(v.y) < 10 - 1e-9
		)
		expect(Math.max(...innerAtEntry.map((v) => Math.abs(v.x)))).toBeCloseTo(3, 9)
		expect(Math.max(...innerAtEntry.map((v) => Math.abs(v.y)))).toBeCloseTo(4, 9)
	})

	it('rejects slot widths that exceed the perpendicular pocket extent', () => {
		expect(() =>
			fastenerSeat({
				kind: 'nut-trap',
				width: 20,
				depth: 20,
				pocketWidth: 6,
				pocketLength: 6,
				slotWidth: 10,
			})
		).toThrow(/slotWidth.*must not exceed the pocket dimension perpendicular to entrySide \+x/)
		expect(() =>
			fastenerSeat({
				kind: 'nut-trap',
				width: 20,
				depth: 20,
				pocketWidth: 6,
				pocketLength: 6,
				slotWidth: 20,
			})
		).toThrow(/slotWidth.*must not exceed/)
		expect(() =>
			fastenerSeat({
				kind: 'nut-trap',
				width: 20,
				depth: 20,
				pocketWidth: 6,
				pocketLength: 6,
				slotWidth: 25,
			})
		).toThrow(/slotWidth.*must not exceed/)
		expect(() =>
			fastenerSeat({
				kind: 'nut-trap',
				width: 20,
				depth: 20,
				pocketWidth: 4,
				pocketLength: 10,
				slotWidth: 5,
				entrySide: '+y',
			})
		).toThrow(/slotWidth.*must not exceed/)
		expect(
			fastenerSeat({
				kind: 'nut-trap',
				width: 20,
				depth: 20,
				pocketWidth: 4,
				pocketLength: 10,
				slotWidth: 4,
				entrySide: '+y',
				diagnostics: 'silent',
			}).report.measurements.slotWidthMm
		).toBeCloseTo(4, 9)
	})

	it('keeps the lateral tool envelope out of the closed side and catches entry-side blockers', () => {
		for (const entrySide of ['+x', '-x', '+y', '-y'] as const) {
			const xSide = entrySide === '+x' || entrySide === '-x'
			const sign = entrySide.startsWith('+') ? 1 : -1
			const half: [number, number, number] = xSide ? [0.5, 1.5, 1.5] : [1.5, 0.5, 1.5]
			const position = (along: number): [number, number, number] =>
				xSide ? [along, 0, 1.5] : [0, along, 1.5]
			const base = {
				kind: 'nut-trap' as const,
				width: 10,
				depth: 10,
				height: 12,
				pocketWidth: 4,
				pocketLength: 4,
				pocketDepth: 3,
				slotWidth: 4,
				entrySide,
				samples: 8,
				nearContact: 0.5,
				minPoseSpacing: 0.05,
				diagnostics: 'silent' as const,
			}
			const closedObstacle = fastenerSeat({
				...base,
				obstacles: [{ id: 'closed-side', mesh: blocker(position(-sign * 6.5), half) }],
			})
			expect(closedObstacle.report.toolPath.kind).toBe('lateral')
			expect(closedObstacle.report.accessibility).toBe('clear')
			expect(closedObstacle.report.accessible).toBe(true)
			expect(closedObstacle.report.assembly?.status).toBe('clear')

			const entryObstacle = fastenerSeat({
				...base,
				obstacles: [{ id: 'entry-side', mesh: blocker(position(sign * 6.5), half) }],
			})
			expect(entryObstacle.report.accessibility).toBe('blocked')
			expect(entryObstacle.report.accessible).toBe(false)
			expect(entryObstacle.report.obstructions[0]?.obstacleId).toBe('entry-side')
		}
	})

	it('identifies the blocked tool path and seat when the driver intersects a neighboring wall', async () => {
		const wall = blocker([3, 0, -1.1], [0.6, 1.5, 0.9])
		const blocked = fastenerSeat({
			kind: 'screw-boss',
			id: 'lid-boss',
			height: 14,
			obstacles: [{ id: 'neighboring-wall', mesh: wall }],
			samples: 8,
			nearContact: 0.5,
			minPoseSpacing: 0.05,
			diagnostics: 'silent',
		})
		expect(blocked.report.accessibility).toBe('blocked')
		expect(blocked.report.accessible).toBe(false)
		expect(blocked.report.toolPath.kind).toBe('axial')
		expect(blocked.report.obstructions[0]?.seatId).toBe('lid-boss')
		expect(blocked.report.obstructions[0]?.obstacleId).toBe('neighboring-wall')
		expect(blocked.report.obstructions[0]?.poseT).toBeGreaterThanOrEqual(0)
		expect(blocked.report.obstructions[0]?.poseT).toBeLessThanOrEqual(1)
		expect(blocked.report.message).toContain('lid-boss')
		expect(blocked.report.message).toContain('neighboring-wall')
		expect(blocked.report.wall.minimumWallMm).toBeGreaterThan(0)

		const outcome = await withDiagnostics(() =>
			fastenerSeat({
				kind: 'screw-boss',
				id: 'lid-boss',
				height: 14,
				obstacles: [{ id: 'neighboring-wall', mesh: wall }],
				samples: 8,
				nearContact: 0.5,
				minPoseSpacing: 0.05,
			})
		)
		const finding = outcome.diagnostics.find((entry) => entry.code === 'fastener-tool-blocked')
		expect(finding?.severity).toBe('error')
		expect(finding?.source).toBe('fastener-seats')
		expect(finding?.message).toContain('lid-boss')
		expect(finding?.message).toContain('neighboring-wall')
		expect((finding?.details as { seatId?: string })?.seatId).toBe('lid-boss')

		const clear = fastenerSeat({
			kind: 'screw-boss',
			obstacles: [{ id: 'far-wall', mesh: blocker([40, 0, 0], [1, 1, 1]) }],
			samples: 8,
			diagnostics: 'silent',
		})
		expect(clear.report.accessibility).toBe('clear')
		expect(clear.report.accessible).toBe(true)
	})

	it('exposes measurements in the part frame and preserves them in a rotated build frame', () => {
		const identity = fastenerSeat({
			kind: 'heat-set-insert',
			insertDepth: 5,
			pilotDepth: 3,
			height: 14,
			diagnostics: 'silent',
		})
		const rotated = fastenerSeat({
			kind: 'heat-set-insert',
			insertDepth: 5,
			pilotDepth: 3,
			height: 14,
			frame: { origin: [10, -4, 3], z: [0, 1, 0], xHint: [0, 0, 1] },
			diagnostics: 'silent',
		})
		expect(rotated.report.measurements).toEqual(identity.report.measurements)
		expect(rotated.report.partFrame.zAxis).toEqual([0, 1, 0])
		expect(identity.report.measurements.bounds.min).toEqual([-6, -6, 0])
		expect(identity.report.measurements.bounds.max[2]).toBeCloseTo(14, 9)

		// An explicit world part frame reports the same local geometry when
		// the frame is unrotated, and a rotated world frame transforms bounds.
		const worldFrame = frameBase({ origin: [0, 0, 0] })
		const measured = fastenerSeat({
			kind: 'screw-boss',
			frame: { origin: [5, 0, 0] },
			partFrame: worldFrame,
			diagnostics: 'silent',
		})
		expect(measured.report.measurements.bounds.min[0]).toBeCloseTo(-1, 9)
		expect(measured.report.measurements.bounds.max[0]).toBeCloseTo(11, 9)
	})

	it('reports remaining wall adequacy and emits a thin-wall warning', async () => {
		const thin = await withDiagnostics(() =>
			fastenerSeat({
				kind: 'screw-boss',
				height: 14,
				insertDepth: 9,
				pilotDepth: 3,
				minWall: 3,
			})
		)
		expect(thin.value.report.wall.floorThicknessMm).toBeCloseTo(2, 9)
		expect(thin.value.report.wall.minimumWallMm).toBeCloseTo(2, 9)
		expect(thin.value.report.wall.ok).toBe(false)
		const warning = thin.diagnostics.find((entry) => entry.code === 'fastener-wall-thin')
		expect(warning?.severity).toBe('warning')
		expect(warning?.source).toBe('fastener-seats')

		const okay = fastenerSeat({
			kind: 'screw-boss',
			height: 14,
			insertDepth: 5,
			pilotDepth: 3,
			minWall: 3,
			diagnostics: 'silent',
		})
		expect(okay.report.wall.ok).toBe(true)
		expect(okay.report.wall.samples.some((sample) => sample.label === 'floor')).toBe(true)
	})

	it('cuts a through pilot and reports zero floor thickness', () => {
		const result = fastenerSeat({
			kind: 'pilot',
			pilotThrough: true,
			outerDiameter: 10,
			height: 12,
			pilotDiameter: 3,
			diagnostics: 'silent',
		})
		expect(result.report.measurements.pilotDepthMm).toBeCloseTo(12, 9)
		expect(result.report.measurements.floorThicknessMm).toBe(0)
		expect(result.report.wall.radialWallMm).toBeCloseTo(3.5, 9)
		expect(result.report.wall.minimumWallMm).toBeCloseTo(3.5, 9)
		expect(result.report.wall.samples.some((sample) => sample.label === 'floor')).toBe(false)
		expectValidPart(result.part)
	})

	it('rejects malformed or unsatisfiable inputs', () => {
		expect(() => fastenerSeat({ kind: 'bogus' as never })).toThrow(/unknown kind/)
		expect(() => fastenerSeat({ height: 0 })).toThrow(/height must be positive/)
		expect(() => fastenerSeat({ kind: 'screw-boss', insertDiameter: 3, pilotDiameter: 3 })).toThrow(
			/insertDiameter.*larger than pilotDiameter/
		)
		expect(() =>
			fastenerSeat({ kind: 'screw-boss', height: 8, insertDepth: 6, pilotDepth: 4 })
		).toThrow(/total recess depth.*smaller than height/)
		expect(() => fastenerSeat({ kind: 'screw-boss', outerDiameter: 4, insertDiameter: 5 })).toThrow(
			/does not fit inside outerDiameter/
		)
		expect(() => fastenerSeat({ kind: 'nut-trap', pocketWidth: 30 })).toThrow(
			/pocketWidth.*smaller than block width/
		)
		expect(() => fastenerSeat({ kind: 'nut-trap', entrySide: 'top' as never })).toThrow(/entrySide/)
		expect(() => fastenerSeat({ kind: 'pilot', segments: 2 })).toThrow(/segments/)
		expect(() => fastenerSeat({ kind: 'pilot', clearance: -20 })).toThrow(/pilot clearance eliminates/)
	})
})
