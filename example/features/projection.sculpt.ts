/** Compare the original L bracket with its footprint projected onto an inclined plane. */
import { ContourBase, type Decimal, MeshBase, linearExtrude, v2, v3 } from 'tsculpt'

/** A 30 × 24 mm L bracket with 8 mm legs. */
export function bracket({ /** Height */ height = 6 as Decimal<2, 10> } = {}) {
	const outline = ContourBase.from([v2(0, 0), v2(30, 0), v2(30, 8), v2(8, 8), v2(8, 24), v2(0, 24)])
	return linearExtrude(outline, { height })
}

/** Lay the inclined plane flat so the footprint and thickness are easy to measure. */
export default async function plate({
	/** Height */ height = 6 as Decimal<2, 10>,
	/** Tilt (degrees) */ tilt = 30 as Decimal<0, 60>,
	/** Thickness */ thickness = 2 as Decimal<1, 5>,
} = {}) {
	const angle = (tilt * Math.PI) / 180
	const normal = v3(0, -Math.sin(angle), Math.cos(angle))
	const footprint = await bracket({ height }).project(normal).compute()
	const triangles = await footprint.triangulate()
	const flat = new MeshBase(
		triangles.map(([a, b, c]) => [v3(a.x, a.y, 0), v3(b.x, b.y, 0), v3(c.x, c.y, 0)])
	)
	return flat.thicken(thickness)
}
