import { type Decimal, type Integer, box, v3 } from 'tsculpt'

// Repeated features placed with a linear pattern instead of
// manual loops.
export default function pattern({
	Copies: copies = 3 as Integer<1, 5>,
	Spacing: spacing = 12 as Decimal<6, 20>,
	'Block radius': radius = 4 as Decimal<2, 5>,
} = {}) {
	return box({
		radius: v3(radius, radius, radius),
	}).linearArray(copies, v3(spacing, 0, 0))
}
