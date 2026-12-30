import { type Decimal, box, info, note, union, v3 } from 'tsculpt'
import { printJoint } from 'tsculpt/manufacturing'

// Print-joints demo (add-print-joints). Left to right: keyed pin, keyed
// socket pair, dovetail, tongue-and-groove and cantilever snap fit. Every
// pair uses one common insertion frame and one keyed cross-section, so the
// stop gap, lead-in and root relief stay matched for both members. The
// dovetail carries a surrounding bracket on the -Z approach side of its
// insertion path: the report locates that obstruction and flags the joint
// inaccessible, and warning mode records the finding for the viewer
// diagnostics without failing the build. Controls are demo-local model
// parameters with safe ranges; every boundary value still builds valid
// geometry and a report.
// Runnable example: `example/manufacturing/joints.sculpt.ts`.
export default async function printJoints({
	'Dovetail length': engagement = 12 as Decimal<8, 22>,
	'Stop gap': stopAllowance = 0.4 as Decimal<0.1, 1>,
	'Lead-in': leadIn = 0.8 as Decimal<0.1, 1>,
	'Root relief': rootRelief = 0.3 as Decimal<0, 0.8>,
	'Entry chamfer': entryChamfer = 1 as Decimal<0.2, 2>,
	'Root radius': rootRadius = 1 as Decimal<0.2, 2>,
} = {}) {
	note`
		## Expected behaviour

		Expect a dovetail access warning in **Status**. The surrounding bracket deliberately blocks the insertion path.
	`
	const clearance = 0.12
	const common = {
		engagement,
		stopAllowance,
		leadIn,
		rootRelief,
		clearance,
	}
	const pin = printJoint({
		...common,
		kind: 'pin',
		frame: { origin: [0, 0, 0] },
		diagnostics: 'silent',
	})
	const keyed = printJoint({
		...common,
		kind: 'keyed',
		frame: { origin: [20, 0, 0] },
		diagnostics: 'silent',
	})
	const dovetailBlocker = await box({
		radius: v3(1.5, 1.5, 0.4),
		center: v3(42, 0, -1),
	}).compute()
	const dovetail = printJoint({
		...common,
		kind: 'dovetail',
		frame: { origin: [42, 0, 0] },
		obstacles: [{ id: 'surrounding-bracket', mesh: dovetailBlocker }],
		approachDistance: 2,
		samples: 8,
		nearContact: 0.5,
		minPoseSpacing: 0.05,
		diagnostics: 'warn',
	})
	const tongue = printJoint({
		...common,
		kind: 'tongue-and-groove',
		frame: { origin: [66, 0, 0] },
		diagnostics: 'silent',
	})
	const snap = printJoint({
		...common,
		kind: 'snap',
		frame: { origin: [90, 0, 0] },
		entryChamfer,
		rootRadius,
		armThickness: 2,
		armWidth: 5,
		hookDepth: 1.2,
		diagnostics: 'silent',
	})
	for (const result of [pin, keyed, dovetail, tongue, snap]) {
		const m = result.report.measurements
		info(
			`${result.report.kind} joint: ${result.report.accessibility}, stop gap ${m.stopGapMm.toFixed(3)} mm, socket depth ${m.socketDepthMm.toFixed(3)} mm, lead-in ${m.leadInMm.toFixed(3)} mm, root relief ${m.rootReliefMm.toFixed(3)} mm${
				result.report.kind === 'snap'
					? `, entry chamfer ${m.entryChamferMm?.toFixed(3)} mm, root radius ${m.rootRadiusMm?.toFixed(3)} mm`
					: ''
			}`
		)
	}
	const blockerObstruction = dovetail.report.obstructions[0]
	info(
		`dovetail approach: ${dovetail.report.accessibility}${
			blockerObstruction
				? ` against ${blockerObstruction.obstacleId} at t=${blockerObstruction.poseT.toFixed(3)} ` +
					`(${blockerObstruction.measuredGapMm.toFixed(3)} mm)`
				: ''
		}`
	)
	return union(
		pin.male,
		pin.socket,
		keyed.male,
		keyed.socket,
		dovetail.male,
		dovetail.socket,
		dovetailBlocker,
		tongue.male,
		tongue.socket,
		snap.male,
		snap.socket
	)
}
