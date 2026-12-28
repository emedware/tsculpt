import { type Decimal, type Integer, box } from 'tsculpt'

// A cube whose edges are chamfered or filleted by the same size
// control.
// (The chamfer clamps to the shortest edge, so the full range
// stays valid.)
export default function edgeRounding({
	'Edge size': size = 2 as Decimal<0, 4>,
	'Arc segments': segments = 5 as Integer<2, 10>,
} = {}) {
	const cube = box({ radius: 5 })
	return size < 0.01 ? cube : cube.fillet(size, segments)
}
