/**
 * One turn advances the thread by the pitch multiplied by the number of starts. Inspect
 * the clearance beyond the entry lead-in.
 */
import { type AMesh, type Decimal, type Integer, info, union, v3 } from 'tsculpt'
import { printThread } from 'tsculpt/manufacturing'

/**
 * ## Expected behaviour
 *
 * Compare the right-handed and left-handed thread pairs in **Status**. The messages report pitch, lead (one-turn advance), measured flank gap past the lead-in and engagement.
 */
export default function threads({
	/** Pitch */ pitch = 1.5 as Decimal<1.2, 2>,
	/** Starts */ starts = 2 as Integer<1, 3>,
	/** Lead-in */ leadIn = 0.6 as Decimal<0.2, 1>,
	/** Flank clearance */ flankClearance = 0.15 as Decimal<0.05, 0.22>,
	/** Engagement */ engagement = 6 as Decimal<4, 10>,
} = {}) {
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
		info`thread ${label}-handed ${m.starts}-start: pitch ${m.pitchMm.toFixed(2)} mm, lead ${m.leadMm.toFixed(2)} mm (one turn advances ${m.turnAdvanceMm.toFixed(2)} mm), flank gap ${m.measuredFlankGapMm.toFixed(3)} mm past ${m.leadInMm.toFixed(2)} mm lead-in, engagement ${m.engagementMm.toFixed(2)} mm`
	}
	const place = (mesh: AMesh, x: number) => mesh.translate(v3(x, 0, 0))
	return union(
		place(right.male, 0),
		place(right.female, 18),
		place(left.male, 36),
		place(left.female, 54)
	)
}
