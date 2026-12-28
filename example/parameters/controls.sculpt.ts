import { type Decimal, box, cylinder, union, v3 } from 'tsculpt'

// Parameter-workspace demo (add-parameter-workspace): toggle a curved branch,
// switch exports, and inspect active / conditional / disabled controls plus
// a derived dimension with cross-field validation.
//
// - `withCurve` reads 'Curve radius' only when 'Show curve' is on, so that
//   control (and the curved-builtin generation keys) are discoverable as
//   conditional before the branch runs.
// - 'Inner radius' is derived (@derived) and validated: it must stay positive,
//   i.e. 'Curve radius' - 'Wall thickness' > 0. If an edit would break that,
//   the viewer reports the failing relationship and keeps the last valid mesh.
// - On the `block` export the curve controls are shown disabled (unrelated),
//   and curve sampling globals are not reachable at all.
export function withCurve({
	Dimensions: {
		'Block size': blockSize = 20 as Decimal<8, 40>,
		// @validate 'Curve radius' - 'Wall thickness' > 0 ;; Curve radius must exceed Wall thickness so Inner radius stays positive
		// @visibleWhen 'Show curve'
		'Curve radius': curveRadius = 12 as Decimal<4, 30>,
		'Wall thickness': wall = 3 as Decimal<1, 10>,
		// @derived 'Curve radius' - 'Wall thickness'
		'Inner radius': innerRadius = 9 as Decimal<0, 30>,
	} = {},
	Assembly: { 'Show curve': showCurve = false as boolean } = {},
} = {}) {
	void innerRadius
	const block = box({ radius: v3(blockSize / 2, blockSize / 2, blockSize / 2) })
	if (showCurve) {
		const inner = curveRadius - wall
		if (inner <= 0) throw new Error('Curve radius must exceed Wall thickness so Inner radius stays positive')
		const stud = cylinder({ radius: curveRadius, height: 6 }).translate(
			v3(0, 0, blockSize / 2 + 2),
		)
		return union(block, stud)
	}
	return block
}

export function block({
	Dimensions: { 'Block size': blockSize = 20 as Decimal<8, 40> } = {},
} = {}) {
	return box({ radius: v3(blockSize / 2, blockSize / 2, blockSize / 2) })
}
