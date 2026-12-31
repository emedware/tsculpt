import { type AMesh, type Decimal, box, info, note, subtract, v3 } from 'tsculpt'
import { drainCavities } from 'tsculpt/manufacturing'

// Cavity-drainage demo (add-cavity-drainage). A two-chamber shell is checked
// in the requested build orientation: every enclosed chamber gets a low drain
// and a high vent traced to the exterior, with wall thickness and remaining
// material verified around each cut. Reversing the build orientation swaps the
// low/high sites; a probe with an impossible wall limit reports the trapped
// chambers in Status while retaining the source mesh.
// Runnable example: `example/manufacturing/drainage.sculpt.ts`.
export default async function cavityDrainageDemo({
	'Build rotation': buildRotation = 0 as Decimal<0, 180>,
} = {}) {
	note`
		## Expected behaviour

		The hollow body contains two isolated chambers. For each chamber the low
		point gets a drain opening and the high point gets a vent opening, and the
		report shows the measured wall thickness and remaining material around each
		cut in both the part frame and the build frame. Changing **Build rotation**
		recomputes drain and vent accessibility for the new low and high points;
		the part-frame chamber bounds stay comparable. A deliberately strict wall
		limit probe cannot open either chamber, so **Status** shows a localized
		trapped-chamber warning and the source geometry is retained instead of
		partially cutting it.
	`
	const outer = await box({ radius: v3(20, 12, 6) }).compute()
	const chamberA = await box({ radius: v3(6, 6, 4), center: v3(-8, 0, 0) }).compute()
	const chamberB = await box({ radius: v3(6, 6, 4), center: v3(8, 0, 0) }).compute()
	const first = await subtract(outer, chamberA).compute()
	const shell = await subtract(first, chamberB).compute()

	const radians = (buildRotation * Math.PI) / 180
	const buildFrame = {
		origin: [0, 0, 0] as [number, number, number],
		z: [0, -Math.sin(radians), Math.cos(radians)] as [number, number, number],
		xHint: [1, 0, 0] as [number, number, number],
	}
	const drained = await drainCavities(shell, {
		buildFrame,
		drainDiameterMm: 3,
		ventDiameterMm: 3,
		minWallMm: 0.8,
		diagnostics: 'silent',
	})
	for (const chamber of drained.report.cavities) {
		const drain = chamber.drain
		const vent = chamber.vent
		info(
			`${chamber.id} ${chamber.status}: drain ${drain ? `[${drain.locationBuildFrame.map((v) => v.toFixed(2)).join(', ')}] wall ${drain.wallThicknessMm.toFixed(2)} mm remaining ${drain.remainingWallMm.toFixed(2)} mm` : 'unavailable'}, vent ${vent ? `[${vent.locationBuildFrame.map((v) => v.toFixed(2)).join(', ')}] wall ${vent.wallThicknessMm.toFixed(2)} mm remaining ${vent.remainingWallMm.toFixed(2)} mm` : 'unavailable'}`
		)
	}
	info(
		`drainage: ${drained.status}, ${drained.report.measurements.drainedCavityCount}/${drained.report.measurements.cavityCount} chamber(s) drained, ${drained.report.measurements.openingCount} opening(s), residual pockets ${drained.report.measurements.residualPocketCount}`
	)

	// Deliberately impossible wall limit: the probe retains the source and emits
	// localized trapped-chamber warnings in Status.
	const trappedProbe = await drainCavities(shell, {
		buildFrame,
		minWallMm: 5,
		diagnostics: 'warn',
	})
	info(
		`strict wall probe: ${trappedProbe.status}, source retained ${trappedProbe.report.sourceRetained}`
	)

	const result = drained.mesh as AMesh
	return result
}
