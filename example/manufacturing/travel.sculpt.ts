/**
 * Check the minimum gap along the entire path at both tolerance extremes. The solver
 * samples more closely near contact.
 */
import { type AMesh, type Decimal, box, info, union, v3 } from 'tsculpt'
import { checkAssemblyPath } from 'tsculpt/manufacturing'

/**
 * ## Expected behaviour
 *
 * Expect a collision warning in **Status**. The pin deliberately hits the rib midway along its travel, even though both endpoints are clear.
 */
export default async function assemblyTravel({
	/** Tolerance */ tolerance = 0.1 as Decimal<0, 0.3>,
	/** Near contact */ nearContact = 0.25 as Decimal<0, 0.5>,
} = {}) {
	const pin = await box({ radius: v3(2, 2, 2) }).compute()
	const rib = await box({ radius: v3(1, 1, 1) }).compute()
	const report = checkAssemblyPath({
		moving: { id: 'pin', mesh: pin, tolerance },
		obstacles: [{ id: 'rib', mesh: rib, tolerance }],
		path: { kind: 'slide', from: v3(-6, 0, 0), to: v3(6, 0, 0) },
		samples: 8,
		nearContact,
		minPoseSpacing: 0.02,
		samplingBudget: 2048,
		diagnostics: 'warn',
	})
	info`assembly: ${report.status}, minimum gap ${report.minimumGapMm?.toFixed(3) ?? 'n/a'} mm at t=${report.minimumGap?.poseT.toFixed(3) ?? 'n/a'} against ${report.minimumGap?.obstacleId ?? 'n/a'} (${report.minimumGap?.toleranceExtreme ?? 'none'}), tolerance extremes [${report.toleranceExtremes.join(', ')}], pose spacing ${report.poseSpacing.toFixed(4)}, uncertainty ${report.uncertaintyMm.toFixed(3)} mm, ${report.unresolvedIntervals.length} unresolved interval(s)`
	const place = (mesh: AMesh, x: number) => mesh.translate(v3(x, 0, 0))
	return union(place(pin, -6), rib, place(pin, 6))
}
