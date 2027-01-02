/** The convex envelope of two offset blocks: every input vertex stays inside. */
import { type Decimal, box, hull, v3 } from 'tsculpt'

export default function hullDemo({
	/** Spread */ spread = 10 as Decimal<4, 20>,
	/** Block radius */ radius = 3 as Decimal<1, 5>,
} = {}) {
	const block = box({ radius: v3(radius, radius, radius) })
	return hull(block.translate(v3(-spread, 0, 0)), block.translate(v3(spread, 0, 0)))
}
