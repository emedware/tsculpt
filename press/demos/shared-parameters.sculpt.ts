/**
 * Set **Rod diameter** to 19 mm. The pin radius becomes 9.5 mm before allowances and the
 * socket follows, even though the controls appear in different groups.
 */
import { type Decimal, box, union, v3 } from 'tsculpt'

export function pin({
	/** Rod diameter */ rodDiameter = 18 as Decimal<10, 30>,
}: { rodDiameter?: number } = {}) {
	return box({ radius: v3(rodDiameter / 2, rodDiameter / 2, 10), center: v3(-20, 0, 10) })
}

export function socket({
	/** Rod diameter */ rodDiameter = 18 as Decimal<10, 30>,
}: { rodDiameter?: number } = {}) {
	const radius = rodDiameter / 2 + 3
	return box({ radius: v3(radius, radius, 6), center: v3(20, 0, 6) })
}

export default function assembly({
	/** Rod diameter */ rodDiameter = 18 as Decimal<10, 30>,
}: { rodDiameter?: number } = {}) {
	return union(pin({ rodDiameter }), socket({ rodDiameter }))
}
