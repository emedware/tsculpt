import { type AMesh, ContourBase, type Decimal, union, v2, v3 } from 'tsculpt'
import { matingPair } from 'tsculpt/manufacturing'

// Mating-fits demo (add-mating-fits). One nominal profile drives both
// members; only the offset boundary changes, never the part walls.
// Left to right:
// 1. Round pair, male fixed: a 10 mm pin at +0.15 mm per side needs a
//    10.30 mm bore (the `Clearance per side` control).
// 2. Signed allowance: at -0.05 mm the same pin needs a 9.90 mm bore
//    (designed interference / press fit).
// 3. Keyed pair splitting 0.2 mm evenly (0.1 mm per side) with 0.3 mm
//    axial play at the seated stop.
// Controls are demo-local model parameters with safe ranges; every
// boundary value must still build a valid pair.
// Runnable example: `example/manufacturing/clearance.sculpt.ts`.
export default function matingFits({
	'Clearance per side': clearance = 0.15 as Decimal<-0.2, 0.5>,
	'Axial play': axialClearance = 0.3 as Decimal<0, 1>,
} = {}) {
	const lengthTitles = 12
	// Build profiles concretely from plain numbers (as the coupon demo does)
	// so the pair resolves synchronously in a sculpt file; computed
	// profiles return a Computed result to resolve with `.compute()`.
	const roundPoints = Array.from({ length: 64 }, (_, i) => {
		const a = (2 * Math.PI * i) / 64
		return v2(5 * Math.cos(a), 5 * Math.sin(a))
	})
	const roundProfile = ContourBase.from(roundPoints)
	const loose = matingPair(roundProfile, { clearance, length: lengthTitles })
	const press = matingPair(roundProfile, { clearance: -0.05, length: lengthTitles })
	const bodyHalf = 3
	const keyHalf = 0.6
	const keyed = ContourBase.from([
		v2(-bodyHalf, -bodyHalf),
		v2(bodyHalf, -bodyHalf),
		v2(bodyHalf, -keyHalf),
		v2(bodyHalf + 1.4, -keyHalf),
		v2(bodyHalf + 1.4, keyHalf),
		v2(bodyHalf, keyHalf),
		v2(bodyHalf, bodyHalf),
		v2(-bodyHalf, bodyHalf),
	])
	const keyedPair = matingPair(keyed, {
		clearance: 0.2,
		femaleShare: 0.5,
		axialClearance,
		length: lengthTitles,
	})
	const place = (mesh: AMesh, x: number) => mesh.translate(v3(x, 0, 0))
	return union(
		place(loose.male, 0),
		place(loose.socket, 16),
		place(press.male, 36),
		place(press.socket, 52),
		place(keyedPair.male, 72),
		place(keyedPair.socket, 88)
	)
}
