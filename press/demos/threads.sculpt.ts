import { type AMesh, type Decimal, type Integer, info, note, union, v3 } from 'tsculpt'
import { printThread } from 'tsculpt/manufacturing'

// Printable-threads demo (add-printable-threads). Left to right: a right-handed
// multi-start pair and a left-handed pair with an entry lead-in. Each pair is
// generated from one pitch, trapezoidal profile, start count, engagement,
// lead-in and flank clearance; the male exterior and female bore sample the
// same helical phase grid at matching angles, so one turn advances the lead
// (pitch times starts) and the requested flank gap is retained past the
// lead-in. Controls are demo-local model parameters with safe ranges; every
// boundary value still builds valid matched geometry and a report.
// Runnable example: `example/manufacturing/threads.sculpt.ts`.
export default function threads({
	Pitch: pitch = 1.5 as Decimal<1.2, 2>,
	Starts: starts = 2 as Integer<1, 3>,
	'Lead-in': leadIn = 0.6 as Decimal<0.2, 1>,
	'Flank clearance': flankClearance = 0.15 as Decimal<0.05, 0.22>,
	Engagement: engagement = 6 as Decimal<4, 10>,
} = {}) {
	note`
		## Expected behaviour

		Compare the right-handed and left-handed thread pairs in **Status**. The messages report pitch, lead (one-turn advance), measured flank gap past the lead-in and engagement.
	`
	const right = printThread({
		pitch,
		starts,
		leadIn,
		flankClearance,
		engagement,
		handedness: 'right',
		diagnostics: 'silent',
	})
	const left = printThread({
		pitch,
		starts,
		leadIn,
		flankClearance,
		engagement,
		handedness: 'left',
		diagnostics: 'silent',
	})
	for (const [label, result] of [
		['right', right],
		['left', left],
	] as const) {
		const m = result.report.measurements
		info(
			`thread ${label}-handed ${m.starts}-start: pitch ${m.pitchMm.toFixed(2)} mm, ` +
				`lead ${m.leadMm.toFixed(2)} mm (one turn advances ${m.turnAdvanceMm.toFixed(2)} mm), ` +
				`flank gap ${m.measuredFlankGapMm.toFixed(3)} mm past ${m.leadInMm.toFixed(2)} mm lead-in, ` +
				`engagement ${m.engagementMm.toFixed(2)} mm`
		)
	}
	const place = (mesh: AMesh, x: number) => mesh.translate(v3(x, 0, 0))
	return union(
		place(right.male, 0),
		place(right.female, 18),
		place(left.male, 36),
		place(left.female, 54)
	)
}
