/** Switch between exports to see which controls are active, conditional or disabled. */
import { type Decimal, box, cylinder, union, v3 } from 'tsculpt'

/**
 * Enable **Show curve** to activate **Curve radius**. Keep it larger than **Wall
 * thickness** so the inner radius stays positive. Invalid edits keep the last valid
 * mesh.
 */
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
		if (inner <= 0)
			throw new Error('Curve radius must exceed Wall thickness so Inner radius stays positive')
		const stud = cylinder({ radius: curveRadius, height: 6 }).translate(v3(0, 0, blockSize / 2 + 2))
		return union(block, stud)
	}
	return block
}

/** The curve controls are disabled because the block uses only straight edges. */
export function block({
	Dimensions: { 'Block size': blockSize = 20 as Decimal<8, 40> } = {},
} = {}) {
	return box({ radius: v3(blockSize / 2, blockSize / 2, blockSize / 2) })
}
