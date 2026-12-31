/**
 * Set **Rod diameter** to 19 mm. The pin radius becomes 9.5 mm before allowances and the
 * socket follows, even though the controls appear in different groups.
 */
import { type Decimal, box, union, v3 } from 'tsculpt'

export function pin({ Pin: { 'Rod diameter': diameter = 18 as Decimal<10, 30> } = {} } = {}) {
	return box({ radius: v3(diameter / 2, diameter / 2, 10), center: v3(-20, 0, 10) })
}

export function socket({
	Socket: { 'Rod diameter': rodDiameter = 18 as Decimal<10, 30> } = {},
} = {}) {
	const radius = rodDiameter / 2 + 3
	return box({ radius: v3(radius, radius, 6), center: v3(20, 0, 6) })
}

export default function assembly({
	Dimensions: { 'Rod diameter': diameter = 18 as Decimal<10, 30> } = {},
} = {}) {
	return union(
		pin({ Pin: { 'Rod diameter': diameter } }),
		socket({ Socket: { 'Rod diameter': diameter } })
	)
}
