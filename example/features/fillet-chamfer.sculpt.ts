import { type Decimal, type Integer, box, union, v3 } from 'tsculpt'

// Left to right: original, flat bevel, circular rounding.
export default function compare({
	'Edge size': size = 2 as Decimal<0, 4>,
	'Arc segments': segments = 5 as Integer<2, 10>,
} = {}) {
	const cube = box({ radius: 5 })
	return union(
		cube.translate(v3(-13, 0, 0)),
		cube.chamfer(size),
		cube.fillet(size, segments).translate(v3(13, 0, 0))
	)
}

// A 4 mm width leaves only 2 mm on each side for the bevel.
export function narrow({ Bevel: bevel = 5 as Decimal<0, 5> } = {}) {
	return box({ radius: v3(2, 5, 5) }).chamfer(bevel)
}
