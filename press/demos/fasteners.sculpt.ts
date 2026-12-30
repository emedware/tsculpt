import { type Decimal, box, info, note, union, v3 } from 'tsculpt'
import { fastenerSeat } from 'tsculpt/manufacturing'

// Fastener-seat demo (add-fastener-seats). Left to right: a screw boss with a
// pilot and insert seat, a plain through pilot, a heat-set insert seat, a
// captive nut trap with a lateral entry slot and a captive fastener pocket.
// Each feature reports its axial dimensions, remaining wall/floor thickness
// and checked tool path. The screw boss carries a neighboring wall above its
// entry face so the driver path is blocked and the report identifies both the
// blocked seat and the intervening wall; warning mode records the finding for
// viewer diagnostics without failing the build. Controls are demo-local model
// parameters with safe ranges; every boundary value still builds valid
// geometry and a report.
// Runnable example: `example/manufacturing/fasteners.sculpt.ts`.
export default async function fasteners({
	'Insert depth': insertDepth = 6 as Decimal<3, 8>,
	'Pilot diameter': pilotDiameter = 3 as Decimal<2, 4>,
	'Nut thickness': nutThickness = 3 as Decimal<2, 4>,
	'Minimum wall': minWall = 1.2 as Decimal<0.8, 2>,
} = {}) {
	note`
		## Expected behaviour

		Expect a tool access warning in **Status**. The neighboring wall deliberately blocks the driver from reaching the screw boss.
	`
	const obstacles = [
		{
			id: 'neighboring-wall',
			mesh: await box({
				radius: v3(0.6, 1.5, 0.9),
				center: v3(3, 0, -1.1),
			}).compute(),
		},
	]
	const screwBoss = fastenerSeat({
		kind: 'screw-boss',
		id: 'screw-boss',
		height: 14,
		insertDiameter: 4.8,
		insertDepth,
		pilotDiameter,
		pilotDepth: 4,
		minWall,
		obstacles,
		samples: 8,
		nearContact: 0.5,
		minPoseSpacing: 0.05,
		diagnostics: 'warn',
	})
	const pilot = fastenerSeat({
		kind: 'pilot',
		id: 'through-pilot',
		frame: { origin: [20, 0, 0] },
		outerDiameter: 10,
		height: 12,
		pilotDiameter,
		pilotThrough: true,
		minWall,
		diagnostics: 'silent',
	})
	const insert = fastenerSeat({
		kind: 'heat-set-insert',
		id: 'heat-set-insert',
		frame: { origin: [40, 0, 0] },
		outerDiameter: 14,
		height: 16,
		insertDiameter: 5,
		insertDepth,
		pilotDiameter,
		pilotDepth: 4,
		minWall,
		diagnostics: 'silent',
	})
	const nutTrap = fastenerSeat({
		kind: 'nut-trap',
		id: 'captive-nut-trap',
		frame: { origin: [64, 0, 0] },
		width: 20,
		depth: 16,
		height: 12,
		nutThickness,
		pocketClearance: 0.25,
		slot: { width: 4, side: '+x' },
		minWall,
		diagnostics: 'silent',
	})
	const pocket = fastenerSeat({
		kind: 'captive-pocket',
		id: 'captive-pocket',
		frame: { origin: [88, 0, 0] },
		width: 16,
		depth: 16,
		height: 12,
		pocketWidth: 7,
		pocketLength: 7,
		pocketDepth: 4,
		slot: { width: 3.5, side: '-y' },
		minWall,
		diagnostics: 'silent',
	})
	const results = [screwBoss, pilot, insert, nutTrap, pocket]
	for (const result of results) {
		const r = result.report
		const m = r.measurements
		const detail =
			m.pocketWidthMm !== undefined
				? `pocket ${m.pocketWidthMm.toFixed(2)} x ${m.pocketLengthMm!.toFixed(2)} x ${m.pocketDepthMm!.toFixed(2)} mm`
				: `seat Ø${m.seatDiameterMm.toFixed(2)} x ${m.seatDepthMm.toFixed(2)} mm, pilot Ø${m.pilotDiameterMm.toFixed(2)} x ${m.pilotDepthMm.toFixed(2)} mm`
		info(
			`fastener ${r.id}: ${r.accessibility}, ${detail}, floor ${m.floorThicknessMm.toFixed(2)} mm, minimum wall ${r.wall.minimumWallMm.toFixed(2)} mm${r.wall.ok ? '' : ' (below minimum)'}`
		)
	}
	const blocked = screwBoss.report.obstructions[0]
	if (blocked) {
		info(
			`fastener tool path: ${blocked.obstacleId} blocks the ${screwBoss.report.toolPath.kind} path ` +
				`for seat "${blocked.seatId}" at t=${blocked.poseT.toFixed(3)} (${blocked.measuredGapMm.toFixed(3)} mm)`
		)
	}
	return union(
		screwBoss.part,
		pilot.part,
		insert.part,
		nutTrap.part,
		pocket.part,
		obstacles[0]!.mesh
	)
}
