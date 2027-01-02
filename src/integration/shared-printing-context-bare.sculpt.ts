import { ContourBase, type Decimal, union, v2, v3 } from 'tsculpt'
import { matingPair } from 'tsculpt/manufacturing'

export default function barePrintingConsumer({
	/** Pin diameter */ pinDiameter = 10 as Decimal<4, 30>,
}: { pinDiameter?: number } = {}) {
	const profile = ContourBase.from(
		Array.from({ length: 64 }, (_, index) => {
			const angle = (2 * Math.PI * index) / 64
			return v2((pinDiameter / 2) * Math.cos(angle), (pinDiameter / 2) * Math.sin(angle))
		})
	)
	const pair = matingPair(profile, { fit: 'sliding', length: 12, wall: 3 })
	return union(pair.male, pair.socket.translate(v3(pinDiameter + 8, 0, 0)))
}
