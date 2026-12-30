import { describe, expect, it } from 'vitest'
import { isComputed } from './computed/base'
import { lift } from './computed/factories'
import {
	DEFAULT_CONSTRAINT_ANGLE_TOLERANCE,
	DEFAULT_CONSTRAINT_TOLERANCE,
	type GeometricConstraint,
	createConstraintSystem,
	solveConstraintsBase,
} from './geometric-constraints'
import { solveConstraints } from './public'

function expectVectorClose(value: unknown, expected: readonly number[], digits = 6): void {
	expect(Array.isArray(value)).toBe(true)
	const vector = value as readonly number[]
	expect(vector).toHaveLength(expected.length)
	for (let index = 0; index < expected.length; index++)
		expect(vector[index]).toBeCloseTo(expected[index], digits)
}

describe('geometric constraints', () => {
	it('maintains a concentric shaft, prescribed gap, center and tangent contact through diameter edits', () => {
		const system = createConstraintSystem({
			variables: {
				sleeveCenter: [0.8, -0.6],
				shaftCenter: [-1.2, 0.9],
				shaftRadius: 5,
				boreRadius: 7,
				outerRadius: 10,
				rollerCenter: [14, 2],
				rollerRadius: 3,
			},
			constraints: [
				{ name: 'sleeve center x', kind: 'align', a: 'sleeveCenter', axis: 'x', value: 0 },
				{ name: 'sleeve center y', kind: 'align', a: 'sleeveCenter', axis: 'y', value: 0 },
				{ name: 'concentric', kind: 'concentric', a: 'shaftCenter', b: 'sleeveCenter' },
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
				{
					name: 'roller diameter',
					kind: 'linear',
					terms: { rollerRadius: 2 },
					value: 6,
				},
				{
					name: 'roller alignment',
					kind: 'align',
					a: 'rollerCenter',
					b: 'sleeveCenter',
					axis: 'y',
				},
				{
					name: 'sleeve roller tangent',
					kind: 'tangent',
					a: { center: 'sleeveCenter', radius: 'outerRadius' },
					b: { center: 'rollerCenter', radius: 'rollerRadius' },
					mode: 'external',
				},
			],
		})

		const initial = system.solve()
		expect(initial.ok).toBe(true)
		expect(initial.status).toBe('solved')
		expect(initial.degreesOfFreedom).toBe(0)
		expect(initial.message).toBe('constraints: solved, 0 degrees of freedom')
		expectVectorClose(initial.values.sleeveCenter, [0, 0])
		expectVectorClose(initial.values.shaftCenter, [0, 0])
		expectVectorClose(initial.values.rollerCenter, [13, 0])
		expect(initial.residuals.every((entry) => entry.satisfied)).toBe(true)

		system.setConstraintValue('shaft diameter', 8)
		const resized = system.solve()
		expect(resized.ok).toBe(true)
		expect(resized.status).toBe('solved')
		expect(resized.values.shaftRadius).toBeCloseTo(4, 9)
		expect(resized.values.boreRadius).toBeCloseTo(6, 9)
		expect(resized.values.outerRadius).toBeCloseTo(9, 9)
		const center = resized.values.shaftCenter as readonly number[]
		const sleeveCenter = resized.values.sleeveCenter as readonly number[]
		expect(Math.hypot(center[0] - sleeveCenter[0], center[1] - sleeveCenter[1])).toBeLessThan(
			DEFAULT_CONSTRAINT_TOLERANCE
		)
		expect(
			Math.abs((resized.values.boreRadius as number) - (resized.values.shaftRadius as number) - 2)
		).toBeLessThan(DEFAULT_CONSTRAINT_TOLERANCE)
		const roller = resized.values.rollerCenter as readonly number[]
		expect(roller[0]).toBeCloseTo(12, 9)
		expect(roller[1]).toBeCloseTo(0, 9)
		const contactDistance = Math.hypot(roller[0] - sleeveCenter[0], roller[1] - sleeveCenter[1])
		expect(contactDistance).toBeCloseTo(
			(resized.values.outerRadius as number) + (resized.values.rollerRadius as number),
			9
		)
		const tangentReport = resized.residuals.find(
			(entry) => entry.constraint === 'sleeve roller tangent'
		)
		expect(tangentReport?.satisfied).toBe(true)
		expect(tangentReport?.residual ?? Number.POSITIVE_INFINITY).toBeLessThan(
			DEFAULT_CONSTRAINT_TOLERANCE
		)
		expect(system.lastValid).toEqual(resized.values)
	})

	it('reports one remaining degree of freedom for a planar point free along a line', () => {
		const system = createConstraintSystem({
			variables: { point: [0, 2] },
			constraints: [{ name: 'line', kind: 'align', a: 'point', axis: 'y', value: 0 }],
		})
		const first = system.solve()
		expect(first.ok).toBe(true)
		expect(first.status).toBe('underconstrained')
		expect(first.converged).toBe(true)
		expect(first.committed).toBe(true)
		expect(first.degreesOfFreedom).toBe(1)
		expect(first.rank).toBe(1)
		expect(first.variableCount).toBe(2)
		expect(first.namedVariableCount).toBe(1)
		expect(first.message).toBe('constraints: underconstrained, 1 degree of freedom')
		expectVectorClose(first.values.point, [0, 0])
		expect(first.groups).toHaveLength(1)
		expect(first.groups[0].degreesOfFreedom).toBe(1)

		system.setVariable('point', [5, -3])
		const second = system.solve()
		expect(second.status).toBe('underconstrained')
		expect(second.degreesOfFreedom).toBe(1)
		const secondPoint = second.values.point as readonly number[]
		expect(secondPoint[0]).toBeCloseTo(5, 9)
		expect(secondPoint[1]).toBeCloseTo(0, 9)
	})

	it('reports conflicting dimensions and keeps the last valid solution', () => {
		const system = createConstraintSystem({
			variables: { radius: 5 },
			constraints: [
				{ name: 'shaft diameter', kind: 'linear', terms: { radius: 2 }, value: 10 },
				{ name: 'shaft radius', kind: 'dimension', variable: 'radius', value: 5 },
			],
		})
		const valid = system.solve()
		expect(valid.status).toBe('solved')
		expect(valid.values.radius).toBeCloseTo(5, 9)

		system.setConstraintValue('shaft diameter', 14)
		const conflict = system.solve()
		expect(conflict.ok).toBe(false)
		expect(conflict.status).toBe('conflict')
		expect(conflict.converged).toBe(false)
		expect(conflict.committed).toBe(false)
		expect(conflict.conflictingConstraints).toEqual(['shaft diameter', 'shaft radius'])
		expect(conflict.violatedConstraints.length).toBeGreaterThan(0)
		expect(conflict.values.radius).toBeCloseTo(5, 9)
		expect(conflict.solution).toBeUndefined()
		expect(conflict.attemptedValues.radius).not.toBeCloseTo(5, 3)
		expect(conflict.message).toContain('conflict')
		expect(conflict.message).toContain('shaft diameter')
		expect(conflict.message).toContain('shaft radius')
		expect(conflict.message).toContain('last valid')
		expect(system.values.radius).toBeCloseTo(5, 9)

		system.setConstraintValue('shaft diameter', 10)
		const recovered = system.solve()
		expect(recovered.ok).toBe(true)
		expect(recovered.values.radius).toBeCloseTo(5, 9)
	})

	it('solves distance, alignment, circle concentricity, tangency and perpendicularity', () => {
		const distance = solveConstraintsBase({
			variables: { a: [1, 2, 3], b: [2, -1, 0] },
			constraints: [
				{ kind: 'align', a: 'a', axis: 'x', value: 0 },
				{ kind: 'align', a: 'a', axis: 'y', value: 0 },
				{ kind: 'align', a: 'a', axis: 'z', value: 0 },
				{ kind: 'align', a: 'b', axis: 'y', value: 0 },
				{ kind: 'align', a: 'b', axis: 'z', value: 0 },
				{ kind: 'distance', from: 'a', to: 'b', value: 5 },
			],
		})
		expect(distance.status).toBe('solved')
		expectVectorClose(distance.values.b, [5, 0, 0])

		const concentric = solveConstraintsBase({
			variables: { c1: [2, 2], c2: [0, 0], r1: 2, r2: 3 },
			constraints: [
				{ kind: 'align', a: 'c2', axis: 'x', value: 0 },
				{ kind: 'align', a: 'c2', axis: 'y', value: 0 },
				{ kind: 'dimension', variable: 'r1', value: 2 },
				{ kind: 'dimension', variable: 'r2', value: 3 },
				{
					kind: 'concentric',
					a: { center: 'c1', radius: 'r1' },
					b: { center: 'c2', radius: 'r2' },
				},
			],
		})
		expect(concentric.status).toBe('solved')
		expectVectorClose(concentric.values.c1, [0, 0])

		const external = solveConstraintsBase({
			variables: { a: [0, 0], b: [6, 2], ra: 5, rb: 2 },
			constraints: [
				{ kind: 'align', a: 'a', axis: 'x', value: 0 },
				{ kind: 'align', a: 'a', axis: 'y', value: 0 },
				{ kind: 'dimension', variable: 'ra', value: 5 },
				{ kind: 'dimension', variable: 'rb', value: 2 },
				{ kind: 'align', a: 'b', axis: 'y', value: 0 },
				{
					kind: 'tangent',
					a: { center: 'a', radius: 'ra' },
					b: { center: 'b', radius: 'rb' },
					mode: 'external',
				},
			],
		})
		expect(external.status).toBe('solved')
		expectVectorClose(external.values.b, [7, 0])

		const internal = solveConstraintsBase({
			variables: { a: [0, 0], b: [6, 2], ra: 5, rb: 2 },
			constraints: [
				{ kind: 'align', a: 'a', axis: 'x', value: 0 },
				{ kind: 'align', a: 'a', axis: 'y', value: 0 },
				{ kind: 'dimension', variable: 'ra', value: 5 },
				{ kind: 'dimension', variable: 'rb', value: 2 },
				{ kind: 'align', a: 'b', axis: 'y', value: 0 },
				{
					kind: 'tangent',
					a: { center: 'a', radius: 'ra' },
					b: { center: 'b', radius: 'rb' },
					mode: 'internal',
				},
			],
		})
		expect(internal.status).toBe('solved')
		expectVectorClose(internal.values.b, [3, 0])

		const perpendicular = solveConstraintsBase({
			variables: { o: [0, 0], a: [4, 0], b: [0.5, 3] },
			constraints: [
				{ kind: 'align', a: 'o', axis: 'x', value: 0 },
				{ kind: 'align', a: 'o', axis: 'y', value: 0 },
				{ kind: 'align', a: 'a', axis: 'y', b: 'o' },
				{ kind: 'distance', from: 'o', to: 'a', value: 4 },
				{ kind: 'distance', from: 'o', to: 'b', value: 3 },
				{
					kind: 'perpendicular',
					a: ['o', 'a'],
					b: ['o', 'b'],
				},
			],
		})
		expect(perpendicular.status).toBe('solved')
		expect(perpendicular.degreesOfFreedom).toBe(0)
		const pa = perpendicular.values.a as readonly number[]
		const pb = perpendicular.values.b as readonly number[]
		expect(pa[0]).toBeCloseTo(4, 9)
		expect(pa[1]).toBeCloseTo(0, 9)
		expect(pb[0]).toBeCloseTo(0, 9)
		expect(pb[1]).toBeCloseTo(3, 9)
	})

	it('supports custom linear and angular residuals and degenerate distance seeds', () => {
		const custom = solveConstraintsBase({
			variables: { x: 1, angle: 0 },
			constraints: [
				{ kind: 'residual', variables: ['x'], evaluate: (values) => (values.x as number) - 3 },
				{
					kind: 'residual',
					variables: ['angle'],
					unit: 'angular',
					evaluate: (values) => (values.angle as number) - Math.PI / 4,
				},
			],
			angleTolerance: 1e-4,
		})
		expect(custom.status).toBe('solved')
		expect(custom.values.x).toBeCloseTo(3, 9)
		expect(custom.values.angle).toBeCloseTo(Math.PI / 4, 6)
		const angularReport = custom.residuals.find((entry) => entry.unit === 'angular')
		expect(angularReport?.constraint).toBe('residual-2')
		expect(custom.residuals[0].kind).toBe('residual')

		const degenerate = solveConstraintsBase({
			variables: { a: [0, 0], b: [0, 0] },
			constraints: [
				{ kind: 'align', a: 'a', axis: 'x', value: 0 },
				{ kind: 'align', a: 'a', axis: 'y', value: 0 },
				{ kind: 'align', a: 'b', axis: 'y', value: 0 },
				{ kind: 'distance', from: 'a', to: 'b', value: 4 },
			],
		})
		expect(degenerate.ok).toBe(true)
		const b = degenerate.values.b as readonly number[]
		expect(Math.hypot(b[0], b[1])).toBeCloseTo(4, 9)
	})

	it('solves pure coincident point distance and tangent starts and reports zero-distance DOF', () => {
		const coincidentDistance = solveConstraintsBase({
			variables: { a: [0, 0], b: [0, 0] },
			constraints: [{ name: 'd', kind: 'distance', from: 'a', to: 'b', value: 4 }],
		})
		expect(coincidentDistance.ok).toBe(true)
		expect(coincidentDistance.status).toBe('underconstrained')
		expect(coincidentDistance.degreesOfFreedom).toBe(3)
		const distanceA = coincidentDistance.values.a as readonly number[]
		const distanceB = coincidentDistance.values.b as readonly number[]
		expect(Math.hypot(distanceA[0] - distanceB[0], distanceA[1] - distanceB[1])).toBeCloseTo(4, 7)

		const coincidentTangent = solveConstraintsBase({
			variables: { a: [0, 0], b: [0, 0], ra: 5, rb: 2 },
			constraints: [
				{ name: 'ra', kind: 'dimension', variable: 'ra', value: 5 },
				{ name: 'rb', kind: 'dimension', variable: 'rb', value: 2 },
				{
					name: 'tangent',
					kind: 'tangent',
					a: { center: 'a', radius: 'ra' },
					b: { center: 'b', radius: 'rb' },
					mode: 'external',
				},
			],
		})
		expect(coincidentTangent.ok).toBe(true)
		const tangentA = coincidentTangent.values.a as readonly number[]
		const tangentB = coincidentTangent.values.b as readonly number[]
		expect(Math.hypot(tangentA[0] - tangentB[0], tangentA[1] - tangentB[1])).toBeCloseTo(7, 7)

		const zeroDistance = solveConstraintsBase({
			variables: { a: [0, 0], b: [1, 0] },
			constraints: [{ name: 'coincident', kind: 'distance', from: 'a', to: 'b', value: 0 }],
		})
		expect(zeroDistance.ok).toBe(true)
		expect(zeroDistance.status).toBe('underconstrained')
		expect(zeroDistance.rank).toBe(2)
		expect(zeroDistance.degreesOfFreedom).toBe(2)
		const zeroA = zeroDistance.values.a as readonly number[]
		const zeroB = zeroDistance.values.b as readonly number[]
		expect(zeroA[0]).toBeCloseTo(zeroB[0], 9)
		expect(zeroA[1]).toBeCloseTo(zeroB[1], 9)
	})

	it('updates optional-value linear constraints through setConstraintValue', () => {
		const system = createConstraintSystem({
			variables: { a: 1, b: 2 },
			constraints: [{ name: 'sum', kind: 'linear', terms: { a: 1, b: 1 } }],
		})
		expect(() => system.setConstraintValue('sum', 5)).not.toThrow()
		const result = system.solve()
		expect(result.ok).toBe(true)
		expect(result.status).toBe('underconstrained')
		expect((result.values.a as number) + (result.values.b as number)).toBeCloseTo(5, 9)
	})

	it('solves disconnected groups independently and detects conflicts in one group without committing another', () => {
		const system = createConstraintSystem({
			variables: { p1: [0, 1], p2: [0, 2] },
			constraints: [
				{ name: 'p1 line', kind: 'align', a: 'p1', axis: 'y', value: 0 },
				{ name: 'p2 line', kind: 'align', a: 'p2', axis: 'y', value: 0 },
			],
		})
		const result = system.solve()
		expect(result.status).toBe('underconstrained')
		expect(result.degreesOfFreedom).toBe(2)
		expect(result.groups).toHaveLength(2)
		expect(result.groups.map((group) => group.variables)).toEqual([['p1'], ['p2']])
		expect(result.groups.map((group) => group.degreesOfFreedom)).toEqual([1, 1])
		expect(result.values).toEqual({ p1: [0, 0], p2: [0, 0] })

		const mixed = createConstraintSystem({
			variables: { p1: [0, 1], x: 5 },
			constraints: [
				{ name: 'p1 line', kind: 'align', a: 'p1', axis: 'y', value: 0 },
				{ name: 'dim1', kind: 'dimension', variable: 'x', value: 5 },
				{ name: 'dim2', kind: 'dimension', variable: 'x', value: 6 },
			],
		})
		const conflict = mixed.solve()
		expect(conflict.status).toBe('conflict')
		expect(conflict.committed).toBe(false)
		expect(conflict.groups.map((group) => group.status)).toEqual(['underconstrained', 'conflict'])
		expect(conflict.values).toEqual({ p1: [0, 1], x: 5 })
		expect(conflict.conflictingConstraints).toEqual(['dim1', 'dim2'])
	})

	it('resolves computed options and observes plain option mutations', async () => {
		const computedRadius = lift(() => 5)()
		const computed = solveConstraints({
			variables: { radius: computedRadius },
			constraints: [
				{
					name: 'diameter',
					kind: 'linear',
					terms: { radius: 2 },
					value: lift(() => 10)(),
				} as unknown as GeometricConstraint,
			],
		})
		expect(isComputed(computed)).toBe(true)
		const resolved = await computed.compute()
		expect(resolved.status).toBe('solved')
		expect(resolved.values.radius).toBeCloseTo(5, 9)

		const mutable = {
			variables: { radius: 5 },
			constraints: [{ name: 'diameter', kind: 'linear' as const, terms: { radius: 2 }, value: 10 }],
		}
		const mutableComputed = solveConstraints(mutable)
		const first = await mutableComputed.compute()
		expect(first.values.radius).toBeCloseTo(5, 9)
		mutable.constraints[0].value = 12
		const second = await mutableComputed.compute()
		expect(second.values.radius).toBeCloseTo(6, 9)
	})

	it('validates options, constraints and updates with descriptive errors', () => {
		expect(() => solveConstraintsBase({ variables: {}, constraints: [] })).toThrow(
			/at least one variable/
		)
		expect(() =>
			solveConstraintsBase({
				variables: { x: 1 },
				constraints: [{ kind: 'dimension', variable: 'missing', value: 1 }],
			})
		).toThrow(/unknown variable "missing"/)
		expect(() =>
			solveConstraintsBase({
				variables: { x: 1 },
				constraints: [
					{ name: 'same', kind: 'dimension', variable: 'x', value: 1 },
					{ name: 'same', kind: 'dimension', variable: 'x', value: 2 },
				],
			})
		).toThrow(/duplicate constraint name/)
		expect(() =>
			solveConstraintsBase({ variables: { x: 1 }, constraints: [], tolerance: 0 })
		).toThrow(/tolerance must be positive/)
		expect(() =>
			solveConstraintsBase({
				variables: { p: [0, 0] },
				constraints: [{ kind: 'align', a: 'p', axis: 'x' }],
			})
		).toThrow(/exactly one of b or value/)
		expect(() =>
			solveConstraintsBase({
				variables: { p: [0, 0] },
				constraints: [{ kind: 'align', a: 'p', axis: 'x', b: 'p', value: 1 }],
			})
		).toThrow(/exactly one of b or value/)
		const system = createConstraintSystem({
			variables: { a: [0, 0], b: [0, 0] },
			constraints: [{ name: 'ab', kind: 'align', a: 'a', b: 'b', axis: 'x' }],
		})
		expect(() => system.setVariable('missing', 1)).toThrow(/unknown variable/)
		expect(() => system.setVariable('a', [1])).toThrow(/array of 2/)
		expect(() => system.updateConstraint('missing', {})).toThrow(/unknown constraint/)
		expect(() => system.setConstraintValue('ab', 1)).toThrow(/no numeric target/)
		expect(() =>
			createConstraintSystem({
				variables: { p: [0, 0] },
				constraints: [{ name: 'point', kind: 'align', a: 'p', axis: 2, value: 0 }],
			})
		).toThrow(/out of range/)
		expect(DEFAULT_CONSTRAINT_TOLERANCE).toBe(1e-6)
		expect(DEFAULT_CONSTRAINT_ANGLE_TOLERANCE).toBe(1e-6)
		const tangent = createConstraintSystem({
			variables: { c: [0, 0], r: 1 },
			constraints: [
				{
					name: 'c',
					kind: 'tangent',
					a: { center: 'c', radius: 'r' },
					b: { center: 'c', radius: 'r' },
				},
			],
		})
		expect(() => tangent.setConstraintValue('c', 1)).toThrow(/no numeric target/)
	})
})
