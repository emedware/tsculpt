/**
 * Use the same size control to compare chamfered and filleted cube edges. The shortest
 * edge limits the chamfer.
 */
import { type Decimal, type Integer, box } from 'tsculpt'

export default function edgeRounding({
	/** Edge size */ size = 2 as Decimal<0, 4>,
	/** Arc segments */ segments = 5 as Integer<2, 10>,
} = {}) {
	const cube = box({ radius: 5 })
	return size < 0.01 ? cube : cube.fillet(size, segments)
}
