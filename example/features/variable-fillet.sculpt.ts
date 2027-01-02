/** Radius stations control the size of the rounding along the selected edges. */
import { type Decimal, type Integer, box, v3 } from 'tsculpt'

const RIB_WIDTH = 8
const RIB_DEPTH = 16
const RIB_HEIGHT = 20

/**
 * A vertical rib whose selected corner blends from a thin base radius to a thicker tip
 * radius. The midpoint station keeps the interpolation explicit so the preview shows the
 * linear radius ramp along the chain.
 */
export default function variableFillet({
	/** Base radius */ baseRadius = 1 as Decimal<0.2, 2>,
	/** Tip radius */ tipRadius = 3 as Decimal<0.2, 4>,
	/** Arc segments */ segments = 4 as Integer<2, 10>,
} = {}) {
	const rib = box({
		radius: v3(RIB_WIDTH / 2, RIB_DEPTH / 2, RIB_HEIGHT / 2),
		center: v3(0, 0, RIB_HEIGHT / 2),
	})
	return rib.fillet({
		radiusStations: {
			base: { at: 0, radius: baseRadius },
			mid: { at: RIB_HEIGHT / 2, radius: (baseRadius + tipRadius) / 2 },
			tip: { at: RIB_HEIGHT, radius: tipRadius },
		},
		segments,
		predicate: (edge) =>
			Math.abs(edge.midpoint[0] - RIB_WIDTH / 2) < 1e-6 &&
			Math.abs(edge.midpoint[1] - RIB_DEPTH / 2) < 1e-6,
	})
}

/**
 * A cube with a station at the distance-10 three-edge junctions. All three selected
 * edges meeting at each of those corners share the station radius so their trims meet
 * without a hole.
 */
export function junction({
	/** Corner radius */ cornerRadius = 1.5 as Decimal<0.2, 3>,
	/** Arc segments */ segments = 4 as Integer<2, 10>,
} = {}) {
	return box({ radius: 5 }).fillet({
		radiusStations: {
			root: { at: 0, radius: cornerRadius },
			junction: { at: 10, radius: cornerRadius * 1.5 },
			far: { at: 30, radius: cornerRadius },
		},
		segments,
	})
}
