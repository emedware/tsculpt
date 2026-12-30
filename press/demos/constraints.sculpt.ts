import {
	type AMesh,
	type Decimal,
	MeshBase,
	type Vector3,
	createConstraintSystem,
	cylinder,
	tube,
	v3,
} from 'tsculpt'

const SLEEVE_HEIGHT = 12
const SHAFT_HEIGHT = 20
const SEGMENTS = 32

function combine(...meshes: AMesh[]): MeshBase {
	const faces: [number, number, number][] = []
	const vectors: Vector3[] = []
	for (const mesh of meshes) {
		const offset = vectors.length
		vectors.push(...mesh.vectors)
		for (const face of mesh.faces)
			faces.push([face[0] + offset, face[1] + offset, face[2] + offset])
	}
	return new MeshBase(faces, vectors)
}

// Geometric-constraints demo (add-geometric-constraints). Resize a shaft
// inside a concentric sleeve while keeping the center, radial gap and wall.
export default async function constraintsDemo({
	'Shaft diameter': shaftDiameter = 10 as Decimal<4, 16>,
	'Radial gap': radialGap = 2 as Decimal<0.5, 4>,
	'Sleeve wall': sleeveWall = 3 as Decimal<1, 6>,
} = {}) {
	const system = createConstraintSystem({
		variables: {
			sleeveCenter: [0.6, -0.4],
			shaftCenter: [-0.9, 0.7],
			shaftRadius: 5,
			boreRadius: 7,
			outerRadius: 10,
		},
		constraints: [
			{ name: 'sleeve center x', kind: 'align', a: 'sleeveCenter', axis: 'x', value: 0 },
			{ name: 'sleeve center y', kind: 'align', a: 'sleeveCenter', axis: 'y', value: 0 },
			{
				name: 'concentric centers',
				kind: 'concentric',
				a: 'shaftCenter',
				b: 'sleeveCenter',
			},
			{ name: 'shaft diameter', kind: 'linear', terms: { shaftRadius: 2 }, value: 10 },
			{
				name: 'radial gap',
				kind: 'linear',
				terms: { boreRadius: 1, shaftRadius: -1 },
				value: 2,
			},
			{
				name: 'sleeve wall',
				kind: 'linear',
				terms: { outerRadius: 1, boreRadius: -1 },
				value: 3,
			},
		],
	})
	const result = system
		.setConstraintValue('shaft diameter', shaftDiameter)
		.setConstraintValue('radial gap', radialGap)
		.setConstraintValue('sleeve wall', sleeveWall)
		.solve()
	const values = result.values
	const sleeveCenter = values.sleeveCenter as readonly number[]
	const shaftCenter = values.shaftCenter as readonly number[]
	const shaftRadius = values.shaftRadius as number
	const boreRadius = values.boreRadius as number
	const outerRadius = values.outerRadius as number
	const centerError = Math.hypot(shaftCenter[0] - sleeveCenter[0], shaftCenter[1] - sleeveCenter[1])
	const gapError = Math.abs(boreRadius - shaftRadius - radialGap)
	const diameterError = Math.abs(shaftRadius * 2 - shaftDiameter)
	console.warn(
		`${result.message}, center error ${centerError.toFixed(6)}, ` +
			`gap error ${gapError.toFixed(6)}, diameter error ${diameterError.toFixed(6)}`
	)
	const [sleeve, shaft] = await Promise.all([
		tube({
			inner: boreRadius,
			outer: outerRadius,
			height: SLEEVE_HEIGHT,
			center: v3(sleeveCenter[0], sleeveCenter[1], 0),
			segments: SEGMENTS,
		}).compute(),
		cylinder({
			radius: shaftRadius,
			height: SHAFT_HEIGHT,
			center: v3(shaftCenter[0], shaftCenter[1], 0),
			segments: SEGMENTS,
		}).compute(),
	])
	return combine(sleeve, shaft)
}
