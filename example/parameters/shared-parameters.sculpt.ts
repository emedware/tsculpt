/**
 * Set **Rod diameter** to 19 mm. The pin radius becomes 9.5 mm before allowances and the
 * socket follows, even though the controls appear in different groups.
 */
import { type Decimal, box, v3 } from 'tsculpt'

export function pin({
	/** Rod diameter */ rodDiameter = 18 as Decimal<10, 30>,
	/** Pin length */ pinLength = 40 as Decimal<20, 80>,
}: { rodDiameter?: number; pinLength?: number } = {}) {
	const radius = rodDiameter / 2
	return box({ radius: v3(radius, radius, pinLength / 2), center: v3(0, 0, pinLength / 2) })
}

export function socket({
	/** Rod diameter */ rodDiameter = 18 as Decimal<10, 30>,
	/** Show pin */ showPin = false as boolean,
}: { rodDiameter?: number; showPin?: boolean } = {}) {
	const socketRadius = rodDiameter / 2 + 3
	return box({
		radius: v3(socketRadius, socketRadius, socketRadius),
		center: v3(0, 0, showPin ? 30 : socketRadius),
	})
}
