/**
 * Compare three fits from left to right. A 10 mm pin with 0.15 mm clearance per side
 * needs a 10.30 mm bore. A negative allowance of −0.05 mm gives a 9.90 mm press fit. The
 * keyed pair splits the allowance between both members and leaves 0.3 mm of axial play.
 */
import { type AMesh, ContourBase, type Decimal, union, v2, v3 } from 'tsculpt'
import { matingPair } from 'tsculpt/manufacturing'

export default function matingFits({
	/** Clearance per side */ clearance = 0.15 as Decimal<-0.2, 0.5>,
	/** Axial play */ axialClearance = 0.3 as Decimal<0, 1>,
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
