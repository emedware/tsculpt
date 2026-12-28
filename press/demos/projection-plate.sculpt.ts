import {
	ContourBase,
	type Decimal,
	MeshBase,
	linearExtrude,
	v2,
	v3,
} from 'tsculpt'

// Project an L-bracket onto an inclined plane, lay the
// footprint flat, and
// thicken it into a plate. Adapted from
// example/features/projection.sculpt.ts.
export default async function plate({
	Height: height = 6 as Decimal<2, 10>,
	'Tilt (degrees)': tilt = 30 as Decimal<0, 60>,
	Thickness: thickness = 2 as Decimal<1, 5>,
} = {}) {
	const outlinePoints = [
		v2(0, 0),
		v2(30, 0),
		v2(30, 8),
		v2(8, 8),
		v2(8, 24),
		v2(0, 24),
	]
	const outline = ContourBase.from(outlinePoints)
	const bracket = linearExtrude(outline, { height })
	const angle = (tilt * Math.PI) / 180
	const normal = v3(0, -Math.sin(angle), Math.cos(angle))
	const footprint = await bracket.project(normal).compute()
	const triangles = await footprint.triangulate()
	const flat = new MeshBase(
		triangles.map(([a, b, c]) => [
			v3(a.x, a.y, 0),
			v3(b.x, b.y, 0),
			v3(c.x, c.y, 0),
		])
	)
	return flat.thicken(thickness)
}
