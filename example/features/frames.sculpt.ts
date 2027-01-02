/**
 * Two mirrored placements use the same upright bracket. Adjust **Tilt (degrees)** to
 * incline them together.
 */
import { type Decimal, box, frameBase, union, v3 } from 'tsculpt'

export default async function brackets({ /** Tilt (degrees) */ tilt = 25 as Decimal<0, 60> } = {}) {
	const angle = (tilt * Math.PI) / 180
	const bracket = await union(
		box({ radius: v3(6, 4, 1) }),
		box({ radius: v3(1, 4, 4), center: v3(-5, 0, 3) })
	).compute()
	const inclined = frameBase({ z: v3(Math.sin(angle), 0, Math.cos(angle)) })
	const left = frameBase({ origin: v3(-12, 0, 0) }).compose(inclined)
	const right = frameBase({ origin: v3(12, 0, 0) })
		.mirror('x')
		.compose(inclined)
	return union(left.place(bracket), right.place(bracket))
}
