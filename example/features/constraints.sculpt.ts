import {
	assert,
	type AMesh,
	type Decimal,
	MeshBase,
	type Vector3,
	createConstraintSystem,
	cylinder,
	info,
	note,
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

const defaultSystem = createConstraintSystem({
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
		{ name: 'concentric centers', kind: 'concentric', a: 'shaftCenter', b: 'sleeveCenter' },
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

const conflictSystem = createConstraintSystem({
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
		{ name: 'concentric centers', kind: 'concentric', a: 'shaftCenter', b: 'sleeveCenter' },
		{ name: 'shaft diameter', kind: 'linear', terms: { shaftRadius: 2 }, value: 10 },
		{ name: 'shaft radius', kind: 'dimension', variable: 'shaftRadius', value: 5 },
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

function solvedNumbers(values: Readonly<Record<string, number | readonly number[]>>) {
	const sleeveCenter = values.sleeveCenter as readonly number[]
	const shaftCenter = values.shaftCenter as readonly number[]
	return {
		sleeveCenter,
		shaftCenter,
		shaftRadius: values.shaftRadius as number,
		boreRadius: values.boreRadius as number,
		outerRadius: values.outerRadius as number,
	}
}

function constraintErrors(
	values: Readonly<Record<string, number | readonly number[]>>,
	shaftDiameter: number,
	radialGap: number,
	sleeveWall: number
) {
	const solved = solvedNumbers(values)
	const centerError = Math.hypot(
		solved.shaftCenter[0] - solved.sleeveCenter[0],
		solved.shaftCenter[1] - solved.sleeveCenter[1]
	)
	const gapError = Math.abs(solved.boreRadius - solved.shaftRadius - radialGap)
	const wallError = Math.abs(solved.outerRadius - solved.boreRadius - sleeveWall)
	const diameterError = Math.abs(solved.shaftRadius * 2 - shaftDiameter)
	return {
		centerError,
		gapError,
		wallError,
		diameterError,
		solved,
	}
}

async function buildSleeveMesh(values: Readonly<Record<string, number | readonly number[]>>) {
	const { sleeveCenter, shaftCenter, shaftRadius, boreRadius, outerRadius } = solvedNumbers(values)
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

// Geometric-constraints demo (add-geometric-constraints). Resize a shaft
// inside a concentric sleeve while keeping the center, radial gap and wall.
export default async function constraintsDemo({
	'Shaft diameter': shaftDiameter = 10 as Decimal<4, 16>,
	'Radial gap': radialGap = 2 as Decimal<0.5, 4>,
	'Sleeve wall': sleeveWall = 3 as Decimal<1, 6>,
} = {}) {
	const result = defaultSystem
		.setConstraintValue('shaft diameter', shaftDiameter)
		.setConstraintValue('radial gap', radialGap)
		.setConstraintValue('sleeve wall', sleeveWall)
		.solve()
	const errors = constraintErrors(result.values, shaftDiameter, radialGap, sleeveWall)
	info(
		`${result.message}, center error ${errors.centerError.toFixed(6)}, ` +
			`gap error ${errors.gapError.toFixed(6)}, diameter error ${errors.diameterError.toFixed(6)}`
	)
	return buildSleeveMesh(result.values)
}

// Underconstrained report: one planar point stays free along a line, so one
// degree of freedom remains in the connected system.
export async function free() {
	note`
		## Expected behaviour

		Expect an underconstrained warning in **Status**. The example deliberately leaves a point free to move along one axis.
	`
	const system = createConstraintSystem({
		variables: {
			sleeveCenter: [0.6, -0.4],
			shaftCenter: [-0.9, 0.7],
			shaftRadius: 5,
			boreRadius: 7,
			outerRadius: 10,
			freePoint: [3, 2],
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
			{ name: 'free point line', kind: 'align', a: 'freePoint', axis: 'y', value: 0 },
		],
	})
	const result = system.solve()
	const errors = constraintErrors(result.values, 10, 2, 3)
	info(
		`${result.message}, center error ${errors.centerError.toFixed(6)}, ` +
			`gap error ${errors.gapError.toFixed(6)}`
	)
	return buildSleeveMesh(result.values)
}

// Conflicting report: editing the diameter to 14 while a radius dimension
// stays at 5 reports both constraints and keeps the last valid 10 mm shaft.
export async function conflict() {
	note`
		## Expected behaviour

		Expect a constraint conflict warning in **Status**. A 14 mm diameter conflicts with the fixed 5 mm radius, so the preview keeps the last valid 10 mm shaft.
	`
	conflictSystem.setConstraintValue('shaft diameter', 10)
	const valid = conflictSystem.solve()
	assert(valid.ok, `constraints demo: ${valid.message}`)
	if (!valid.ok) throw new Error(`constraints demo: ${valid.message}`)
	conflictSystem.setConstraintValue('shaft diameter', 14)
	const conflicted = conflictSystem.solve({ diagnostics: 'warn' })
	const errors = constraintErrors(conflicted.values, 10, 2, 3)
	info(
		`${conflicted.message}, last valid gap error ${errors.gapError.toFixed(6)}, ` +
			`diameter error ${errors.diameterError.toFixed(6)}`
	)
	return buildSleeveMesh(conflicted.values)
}
