import { type Decimal, box, v3 } from 'tsculpt'

// Slice through the middle so both walls can be measured.
export default function cutaway({ Wall: wall = 2 as Decimal<1, 4> } = {}) {
	return complete({ Wall: wall }).cutByPlane(v3(0, 0, 1))
}

export function complete({ Wall: wall = 2 as Decimal<1, 4> } = {}) {
	return box({ radius: v3(15, 10, 8) }).shell(wall)
}
