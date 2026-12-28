import { type Decimal, box, v3 } from 'tsculpt'

// Shared labels demo (add-parameter-buckets): 'Rod diameter' is declared once
// per export under different nested groups and local binding names, but it is
// one value per sculpt file. Set it to 19 in the viewer (or pass
// --params '{"Rod diameter": 19}' to the CLI) and both parts follow: the pin
// takes radius 9.5 before allowances, the socket the matching outside size.
export function pin({
	Pin: {
		'Rod diameter': diameter = 18 as Decimal<10, 30>,
		'Pin length': length = 40 as Decimal<20, 80>,
	} = {},
} = {}) {
	const radius = diameter / 2
	return box({ radius: v3(radius, radius, length / 2), center: v3(0, 0, length / 2) })
}

export function socket({
	Socket: { 'Rod diameter': rodDiameter = 18 as Decimal<10, 30> } = {},
	Assembly: { 'Show pin': showPin = false as boolean } = {},
} = {}) {
	const socketRadius = rodDiameter / 2 + 3
	return box({
		radius: v3(socketRadius, socketRadius, socketRadius),
		center: v3(0, 0, showPin ? 30 : socketRadius),
	})
}
