import { type Decimal, type Integer, cylinder, union, v3 } from 'tsculpt'

const RIM_RADIUS = 10
const RIM_HEIGHT = 8
const COARSE_SEGMENTS = 8

function topRimCriteria(segments: number) {
	const angle = Math.PI / segments
	return {
		kind: 'edge' as const,
		at: v3(RIM_RADIUS * Math.cos(angle), RIM_RADIUS * Math.sin(angle), RIM_HEIGHT / 2),
		tolerance: 2,
		loop: true,
	}
}

// Persistent-selection demo (add-persistent-selection). The coarse cylinder
// names its upper rim once; the body is rebuilt at the controlled sampling
// and the same handle resolves to the new rim edges. A flange whose radius
// and plane come from the resolved rim stays attached across the edit.
export default async function persistentSelection({
	'Rim segments': segments = 16 as Integer<8, 32>,
	'Flange thickness': flangeThickness = 1 as Decimal<0.5, 2>,
} = {}) {
	const coarse = cylinder({
		radius: RIM_RADIUS,
		height: RIM_HEIGHT,
		segments: COARSE_SEGMENTS,
	})
	const rim = coarse.select('top rim', topRimCriteria(COARSE_SEGMENTS))
	const body = cylinder({ radius: RIM_RADIUS, height: RIM_HEIGHT, segments })
	const resolved = await body.resolveSelection(rim).compute()
	console.warn(
		`selection: ${resolved.status}, ${resolved.edges.length} rim edges ` +
			`(source ${COARSE_SEGMENTS}, current ${segments})`
	)
	if (resolved.status !== 'resolved') throw new Error(`top rim selection ${resolved.status}`)
	const candidate = resolved.candidates[0]
	const centroid = candidate.centroid ?? [0, 0, RIM_HEIGHT / 2]
	const normal = candidate.normal ?? [0, 0, 1]
	const rimRadius = Math.max(
		...resolved.points.map((point) => Math.hypot(point[0] - centroid[0], point[1] - centroid[1]))
	)
	const overlap = 0.25
	const flangeCenterZ = centroid[2] + normal[2] * (flangeThickness / 2 - overlap)
	const flange = cylinder({
		radius: rimRadius + 2,
		height: flangeThickness,
		center: v3(centroid[0], centroid[1], flangeCenterZ),
		segments,
	})
	return await union(body, flange).compute()
}
