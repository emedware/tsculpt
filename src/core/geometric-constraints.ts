import {
	type DiagnosticMode,
	normalizeDiagnosticMode,
	recordAutomaticDiagnostic,
} from './diagnostics'

export type ConstraintAxis = 0 | 1 | 2 | 'x' | 'y' | 'z'
export type ConstraintResidualUnit = 'linear' | 'angular'
export type ConstraintSolveStatus = 'solved' | 'underconstrained' | 'conflict'
export type ConstraintVariableValue = number | readonly number[]
export type ConstraintVariableValues = Readonly<Record<string, ConstraintVariableValue>>

export interface ConstraintCircleRef {
	readonly center: string
	readonly radius: string
}

/**
 * Named geometric constraint expressed in consistent linear (model units) or
 * angular (radians) residuals. Every constraint belongs to a connected group
 * of variables and can be updated by name between solves.
 */
export type GeometricConstraint =
	| {
			readonly name?: string
			readonly kind: 'dimension'
			readonly variable: string
			readonly value: number
	  }
	| {
			readonly name?: string
			readonly kind: 'distance'
			readonly from: string
			readonly to: string
			readonly value: number
	  }
	| {
			readonly name?: string
			readonly kind: 'align'
			readonly a: string
			readonly axis: ConstraintAxis
			readonly b?: string
			readonly value?: number
	  }
	| {
			readonly name?: string
			readonly kind: 'concentric'
			readonly a: string | ConstraintCircleRef
			readonly b: string | ConstraintCircleRef
	  }
	| {
			readonly name?: string
			readonly kind: 'tangent'
			readonly a: ConstraintCircleRef
			readonly b: ConstraintCircleRef
			readonly mode?: 'external' | 'internal'
	  }
	| {
			readonly name?: string
			readonly kind: 'perpendicular'
			readonly a: readonly [string, string]
			readonly b: readonly [string, string]
	  }
	| {
			readonly name?: string
			readonly kind: 'linear'
			readonly terms: Readonly<Record<string, number>>
			readonly value?: number
	  }
	| {
			readonly name?: string
			readonly kind: 'residual'
			readonly variables: readonly string[]
			readonly evaluate: (values: ConstraintVariableValues) => number
			readonly unit?: ConstraintResidualUnit
	  }

export interface ConstraintSystemOptions {
	readonly variables: Readonly<Record<string, number | readonly number[]>>
	readonly constraints: readonly GeometricConstraint[]
	/** Linear residual tolerance in model units. Default `1e-6`. */
	readonly tolerance?: number
	/** Angular residual tolerance in radians. Default `1e-6`. */
	readonly angleTolerance?: number
	/** Maximum accepted solver steps per group. Default `100`. */
	readonly maxIterations?: number
	/** Relative step convergence threshold. Default `1e-12`. */
	readonly stepTolerance?: number
	/** Relative Jacobian rank threshold. Default `1e-7`. */
	readonly rankTolerance?: number
	/** Default diagnostic mode for solves. Default `'auto'`. */
	readonly diagnostics?: DiagnosticMode
}

export interface ConstraintSolveOptions {
	/** Override the system's diagnostic mode for this solve. */
	readonly diagnostics?: DiagnosticMode
}

export const DEFAULT_CONSTRAINT_TOLERANCE = 1e-6
export const DEFAULT_CONSTRAINT_ANGLE_TOLERANCE = 1e-6
export const DEFAULT_CONSTRAINT_MAX_ITERATIONS = 100
export const DEFAULT_CONSTRAINT_STEP_TOLERANCE = 1e-12
export const DEFAULT_CONSTRAINT_RANK_TOLERANCE = 1e-7

export interface ConstraintResidualDetail {
	readonly constraint: string
	readonly kind: GeometricConstraint['kind']
	readonly unit: ConstraintResidualUnit
	readonly residual: number
	readonly satisfied: boolean
}

export interface ConstraintGroupResult {
	readonly variables: readonly string[]
	readonly constraints: readonly string[]
	readonly status: ConstraintSolveStatus
	readonly converged: boolean
	readonly degreesOfFreedom: number
	readonly rank: number
	readonly maxLinearResidual: number
	readonly maxAngularResidual: number
	readonly conflictingConstraints: readonly string[]
}

export interface ConstraintSolveResult {
	readonly ok: boolean
	readonly status: ConstraintSolveStatus
	readonly converged: boolean
	readonly committed: boolean
	readonly degreesOfFreedom: number
	readonly rank: number
	/** Total scalar unknowns across all named variables. */
	readonly variableCount: number
	/** Number of named variables (a scalar is one, a 2D/3D point is one). */
	readonly namedVariableCount: number
	readonly constraintCount: number
	/** Committed values: the solved values on success, or the last valid solution on conflict. */
	readonly values: ConstraintVariableValues
	/** Converged values; omitted when the solve conflicts and values stay at the last valid solution. */
	readonly solution?: ConstraintVariableValues
	/** Values the solver attempted, including on conflict. */
	readonly attemptedValues: ConstraintVariableValues
	readonly conflictingConstraints: readonly string[]
	readonly violatedConstraints: readonly string[]
	readonly residuals: readonly ConstraintResidualDetail[]
	readonly groups: readonly ConstraintGroupResult[]
	readonly tolerance: number
	readonly angleTolerance: number
	readonly message: string
}

interface VariableDef {
	readonly name: string
	readonly index: number
	readonly arity: number
	readonly scalarInput: boolean
}

interface LocalVar {
	readonly name: string
	readonly index: number
	readonly arity: number
	readonly scalarInput: boolean
	readonly offset: number
}

interface LocalLayout {
	readonly vars: readonly LocalVar[]
	readonly byName: ReadonlyMap<string, LocalVar>
	readonly size: number
}

interface ResidualPart {
	readonly raw: number
	readonly unit: ConstraintResidualUnit
}

interface ResidualRow {
	readonly raw: number
	readonly unit: ConstraintResidualUnit
	readonly constraintIndex: number
}

interface CompiledConstraint {
	readonly index: number
	readonly name: string
	readonly kind: GeometricConstraint['kind']
	readonly variables: readonly string[]
	readonly evaluate: (x: readonly number[], layout: LocalLayout) => readonly ResidualPart[]
}

interface SolverSettings {
	readonly tolerance: number
	readonly angleTolerance: number
	readonly maxIterations: number
	readonly stepTolerance: number
}

interface GroupSolveOutcome {
	readonly converged: boolean
	readonly x: number[]
	readonly rows: readonly ResidualRow[]
	readonly maxLinearResidual: number
	readonly maxAngularResidual: number
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === 'object' && !Array.isArray(value)
}

function constraintNameOf(constraint: GeometricConstraint, index: number): string {
	const name = constraint.name ?? `${constraint.kind}-${index + 1}`
	if (typeof name !== 'string' || name.length === 0)
		throw new Error(`constraints: constraint ${index + 1} name must be a non-empty string`)
	return name
}

function cloneRef(ref: string | ConstraintCircleRef): string | ConstraintCircleRef {
	return typeof ref === 'string' ? ref : { ...ref }
}

function cloneConstraint(constraint: GeometricConstraint): GeometricConstraint {
	switch (constraint.kind) {
		case 'linear':
			return { ...constraint, terms: { ...constraint.terms } }
		case 'concentric':
			return { ...constraint, a: cloneRef(constraint.a), b: cloneRef(constraint.b) }
		case 'tangent':
			return { ...constraint, a: { ...constraint.a }, b: { ...constraint.b } }
		case 'perpendicular':
			return {
				...constraint,
				a: [constraint.a[0], constraint.a[1]],
				b: [constraint.b[0], constraint.b[1]],
			}
		default:
			return { ...constraint }
	}
}

function normalizeVariable(
	name: string,
	value: unknown
): { arity: number; scalarInput: boolean; values: number[] } {
	if (typeof value === 'number') {
		if (!Number.isFinite(value)) throw new Error(`constraints: variable "${name}" must be finite`)
		return { arity: 1, scalarInput: true, values: [value] }
	}
	if (
		Array.isArray(value) &&
		value.length > 0 &&
		value.every((entry) => typeof entry === 'number' && Number.isFinite(entry))
	) {
		return { arity: value.length, scalarInput: false, values: [...(value as number[])] }
	}
	throw new Error(
		`constraints: variable "${name}" must be a finite number or a non-empty array of finite numbers`
	)
}

function checkFiniteNumber(value: unknown, label: string): number {
	if (typeof value !== 'number' || !Number.isFinite(value))
		throw new Error(`constraints: ${label} must be a finite number`)
	return value
}

function checkPositive(value: unknown, label: string): number {
	const number = checkFiniteNumber(value, label)
	if (number <= 0) throw new Error(`constraints: ${label} must be positive`)
	return number
}

function axisIndex(axis: unknown, arity: number, label: string): number {
	let index: number
	if (axis === 'x') index = 0
	else if (axis === 'y') index = 1
	else if (axis === 'z') index = 2
	else if (typeof axis === 'number' && Number.isInteger(axis)) index = axis
	else throw new Error(`constraints: ${label} axis must be 0, 1, 2, 'x', 'y' or 'z'`)
	if (index < 0 || index >= arity)
		throw new Error(`constraints: ${label} axis ${String(axis)} is out of range for arity ${arity}`)
	return index
}

function variableShapeName(arity: number): string {
	return arity === 1 ? 'scalar' : `${arity}D point`
}

function compileConstraint(
	input: GeometricConstraint,
	index: number,
	defs: ReadonlyMap<string, VariableDef>
): CompiledConstraint {
	if (!isPlainObject(input))
		throw new Error(`constraints: constraint ${index + 1} must be an object`)
	const name = constraintNameOf(input, index)
	const defOf = (variable: string, role = 'variable'): VariableDef => {
		const def = defs.get(variable)
		if (!def) throw new Error(`constraint "${name}": unknown ${role} "${variable}"`)
		return def
	}
	const scalarOf = (variable: string, role = 'variable'): VariableDef => {
		const def = defOf(variable, role)
		if (def.arity !== 1)
			throw new Error(
				`constraint "${name}": ${role} "${variable}" must be scalar, got ${variableShapeName(def.arity)}`
			)
		return def
	}
	const pointOf = (variable: string, role = 'point'): VariableDef => {
		const def = defOf(variable, role)
		if (def.arity < 2)
			throw new Error(`constraint "${name}": ${role} "${variable}" must be a 2D or 3D point`)
		return def
	}
	const circleOf = (ref: unknown, role: string): { center: VariableDef; radius: VariableDef } => {
		if (!isPlainObject(ref) || typeof ref.center !== 'string' || typeof ref.radius !== 'string')
			throw new Error(`constraint "${name}": ${role} must be a circle { center, radius }`)
		const center = pointOf(ref.center, `${role} center`)
		const radius = scalarOf(ref.radius, `${role} radius`)
		return { center, radius }
	}
	const readVar = (variable: string, x: readonly number[], layout: LocalLayout): number[] => {
		const local = layout.byName.get(variable)
		if (!local)
			throw new Error(`constraint "${name}": variable "${variable}" is not in the solved group`)
		return x.slice(local.offset, local.offset + local.arity)
	}
	const valuesFromX = (
		x: readonly number[],
		layout: LocalLayout
	): Record<string, ConstraintVariableValue> => {
		const values: Record<string, ConstraintVariableValue> = {}
		for (const local of layout.vars) {
			const slice = x.slice(local.offset, local.offset + local.arity)
			values[local.name] = local.scalarInput ? slice[0] : slice
		}
		return values
	}

	switch (input.kind) {
		case 'dimension': {
			const variable = scalarOf(input.variable)
			const value = checkFiniteNumber(input.value, `constraint "${name}" value`)
			return {
				index,
				name,
				kind: input.kind,
				variables: [variable.name],
				evaluate: (x, layout) => [
					{ raw: readVar(variable.name, x, layout)[0] - value, unit: 'linear' },
				],
			}
		}
		case 'distance': {
			const from = pointOf(input.from, 'from')
			const to = pointOf(input.to, 'to')
			if (from.arity !== to.arity)
				throw new Error(
					`constraint "${name}": distance endpoints must have the same arity (${from.arity} vs ${to.arity})`
				)
			const value = checkFiniteNumber(input.value, `constraint "${name}" value`)
			if (value < 0) throw new Error(`constraint "${name}": distance value must be non-negative`)
			if (value === 0) {
				return {
					index,
					name,
					kind: input.kind,
					variables: [from.name, to.name],
					evaluate: (x, layout) => {
						const a = readVar(from.name, x, layout)
						const b = readVar(to.name, x, layout)
						return a.map((coordinate, position) => ({
							raw: coordinate - b[position],
							unit: 'linear' as const,
						}))
					},
				}
			}
			const distance = (x: readonly number[], layout: LocalLayout): number => {
				const a = readVar(from.name, x, layout)
				const b = readVar(to.name, x, layout)
				let sum = 0
				for (let i = 0; i < a.length; i++) {
					const delta = a[i] - b[i]
					sum += delta * delta
				}
				return Math.sqrt(sum)
			}
			return {
				index,
				name,
				kind: input.kind,
				variables: [from.name, to.name],
				evaluate: (x, layout) => [{ raw: distance(x, layout) - value, unit: 'linear' }],
			}
		}
		case 'align': {
			const a = defOf(input.a, 'point')
			const axis = axisIndex(input.axis, a.arity, `constraint "${name}"`)
			const hasB = input.b !== undefined
			const hasValue = input.value !== undefined
			if (hasB === hasValue)
				throw new Error(`constraint "${name}": align requires exactly one of b or value`)
			if (hasB) {
				const b = defOf(input.b as string, 'point')
				if (axis >= b.arity)
					throw new Error(
						`constraint "${name}": point "${b.name}" arity ${b.arity} has no axis ${String(input.axis)}`
					)
				return {
					index,
					name,
					kind: input.kind,
					variables: [a.name, b.name],
					evaluate: (x, layout) => [
						{
							raw: readVar(a.name, x, layout)[axis] - readVar(b.name, x, layout)[axis],
							unit: 'linear',
						},
					],
				}
			}
			const value = checkFiniteNumber(input.value, `constraint "${name}" value`)
			return {
				index,
				name,
				kind: input.kind,
				variables: [a.name],
				evaluate: (x, layout) => [
					{ raw: readVar(a.name, x, layout)[axis] - value, unit: 'linear' },
				],
			}
		}
		case 'concentric': {
			const centerOf = (ref: string | ConstraintCircleRef, role: string): VariableDef => {
				if (typeof ref === 'string') return pointOf(ref, role)
				return circleOf(ref, role).center
			}
			const a = centerOf(input.a, 'concentric a')
			const b = centerOf(input.b, 'concentric b')
			if (a.arity !== b.arity)
				throw new Error(
					`constraint "${name}": concentric centers must have the same arity (${a.arity} vs ${b.arity})`
				)
			const arity = a.arity
			return {
				index,
				name,
				kind: input.kind,
				variables: a.name === b.name ? [a.name] : [a.name, b.name],
				evaluate: (x, layout) => {
					const av = readVar(a.name, x, layout)
					const bv = readVar(b.name, x, layout)
					const parts: ResidualPart[] = []
					for (let i = 0; i < arity; i++) parts.push({ raw: av[i] - bv[i], unit: 'linear' })
					return parts
				},
			}
		}
		case 'tangent': {
			const a = circleOf(input.a, 'tangent a')
			const b = circleOf(input.b, 'tangent b')
			if (a.center.arity !== b.center.arity)
				throw new Error(
					`constraint "${name}": tangent circle centers must have the same arity (${a.center.arity} vs ${b.center.arity})`
				)
			const mode = input.mode ?? 'external'
			if (mode !== 'external' && mode !== 'internal')
				throw new Error(`constraint "${name}": tangent mode must be 'external' or 'internal'`)
			const variables = [a.center.name, b.center.name, a.radius.name, b.radius.name].filter(
				(variable, position, all) => all.indexOf(variable) === position
			)
			return {
				index,
				name,
				kind: input.kind,
				variables,
				evaluate: (x, layout) => {
					const ac = readVar(a.center.name, x, layout)
					const bc = readVar(b.center.name, x, layout)
					const ar = readVar(a.radius.name, x, layout)[0]
					const br = readVar(b.radius.name, x, layout)[0]
					let sum = 0
					for (let i = 0; i < ac.length; i++) {
						const delta = ac[i] - bc[i]
						sum += delta * delta
					}
					const target = mode === 'external' ? ar + br : Math.abs(ar - br)
					return [{ raw: Math.sqrt(sum) - target, unit: 'linear' }]
				},
			}
		}
		case 'perpendicular': {
			const tuple = (value: unknown, role: string): [string, string] => {
				if (
					!Array.isArray(value) ||
					value.length !== 2 ||
					typeof value[0] !== 'string' ||
					typeof value[1] !== 'string'
				)
					throw new Error(
						`constraint "${name}": ${role} must be a pair of point variable names [from, to]`
					)
				return [value[0], value[1]]
			}
			const lineA = tuple(input.a, 'perpendicular a')
			const lineB = tuple(input.b, 'perpendicular b')
			const a0 = pointOf(lineA[0], 'perpendicular a start')
			const a1 = pointOf(lineA[1], 'perpendicular a end')
			const b0 = pointOf(lineB[0], 'perpendicular b start')
			const b1 = pointOf(lineB[1], 'perpendicular b end')
			if (a0.arity !== a1.arity || a0.arity !== b0.arity || a0.arity !== b1.arity)
				throw new Error(
					`constraint "${name}": perpendicular line endpoints must all have the same arity`
				)
			const arity = a0.arity
			const variables = [a0.name, a1.name, b0.name, b1.name].filter(
				(variable, position, all) => all.indexOf(variable) === position
			)
			return {
				index,
				name,
				kind: input.kind,
				variables,
				evaluate: (x, layout) => {
					const av0 = readVar(a0.name, x, layout)
					const av1 = readVar(a1.name, x, layout)
					const bv0 = readVar(b0.name, x, layout)
					const bv1 = readVar(b1.name, x, layout)
					let dot = 0
					let la = 0
					let lb = 0
					for (let i = 0; i < arity; i++) {
						const ax = av1[i] - av0[i]
						const bx = bv1[i] - bv0[i]
						dot += ax * bx
						la += ax * ax
						lb += bx * bx
					}
					const lengths = Math.sqrt(la * lb)
					const raw =
						lengths <= 1e-15
							? Math.PI / 2
							: Math.acos(Math.max(-1, Math.min(1, dot / lengths))) - Math.PI / 2
					return [{ raw, unit: 'angular' }]
				},
			}
		}
		case 'linear': {
			if (!isPlainObject(input.terms))
				throw new Error(`constraint "${name}": linear terms must be an object`)
			const entries = Object.entries(input.terms)
			if (entries.length === 0)
				throw new Error(`constraint "${name}": linear terms must not be empty`)
			const terms: { name: string; coefficient: number }[] = []
			for (const [variableName, coefficient] of entries) {
				scalarOf(variableName, 'linear term')
				terms.push({
					name: variableName,
					coefficient: checkFiniteNumber(
						coefficient,
						`constraint "${name}" coefficient for "${variableName}"`
					),
				})
			}
			const value = checkFiniteNumber(input.value ?? 0, `constraint "${name}" value`)
			return {
				index,
				name,
				kind: input.kind,
				variables: terms.map((term) => term.name),
				evaluate: (x, layout) => {
					let sum = 0
					for (const term of terms) {
						const local = layout.byName.get(term.name)
						if (!local)
							throw new Error(
								`constraint "${name}": variable "${term.name}" is not in the solved group`
							)
						sum += term.coefficient * x[local.offset]
					}
					return [{ raw: sum - value, unit: 'linear' }]
				},
			}
		}
		case 'residual': {
			if (!Array.isArray(input.variables) || input.variables.length === 0)
				throw new Error(
					`constraint "${name}": residual variables must be a non-empty list of variable names`
				)
			const variables = input.variables.map((variable) => defOf(variable).name)
			if (typeof input.evaluate !== 'function')
				throw new Error(`constraint "${name}": residual evaluate must be a function`)
			const unit = input.unit ?? 'linear'
			if (unit !== 'linear' && unit !== 'angular')
				throw new Error(`constraint "${name}": residual unit must be 'linear' or 'angular'`)
			const uniqueVariables = variables.filter(
				(variable, position, all) => all.indexOf(variable) === position
			)
			return {
				index,
				name,
				kind: input.kind,
				variables: uniqueVariables,
				evaluate: (x, layout) => [{ raw: input.evaluate(valuesFromX(x, layout)), unit }],
			}
		}
		default: {
			const exhaustive: never = input
			throw new Error(`constraints: unsupported constraint ${JSON.stringify(exhaustive)}`)
		}
	}
}

function compileConstraints(
	constraints: readonly GeometricConstraint[],
	defs: ReadonlyMap<string, VariableDef>
): CompiledConstraint[] {
	const names = new Set<string>()
	const compiled: CompiledConstraint[] = []
	for (let index = 0; index < constraints.length; index++) {
		const constraint = compileConstraint(constraints[index], index, defs)
		if (names.has(constraint.name))
			throw new Error(`constraints: duplicate constraint name "${constraint.name}"`)
		names.add(constraint.name)
		compiled.push(constraint)
	}
	return compiled
}

function layoutFor(names: readonly string[], defs: ReadonlyMap<string, VariableDef>): LocalLayout {
	const vars: LocalVar[] = []
	const byName = new Map<string, LocalVar>()
	let offset = 0
	for (const name of names) {
		const def = defs.get(name)
		if (!def) throw new Error(`internal: unknown variable "${name}"`)
		const local: LocalVar = {
			name,
			index: def.index,
			arity: def.arity,
			scalarInput: def.scalarInput,
			offset,
		}
		vars.push(local)
		byName.set(name, local)
		offset += def.arity
	}
	return { vars, byName, size: offset }
}

function rowTolerance(
	row: { readonly unit: ConstraintResidualUnit },
	settings: SolverSettings
): number {
	return row.unit === 'angular' ? settings.angleTolerance : settings.tolerance
}

function evaluateResiduals(
	x: readonly number[],
	layout: LocalLayout,
	constraints: readonly CompiledConstraint[]
): ResidualRow[] {
	const rows: ResidualRow[] = []
	for (const constraint of constraints) {
		const parts = constraint.evaluate(x, layout)
		for (const part of parts) {
			if (typeof part.raw !== 'number' || !Number.isFinite(part.raw))
				throw new Error(
					`constraint "${constraint.name}": residual is not finite (${String(part.raw)})`
				)
			rows.push({ raw: part.raw, unit: part.unit, constraintIndex: constraint.index })
		}
	}
	return rows
}

function withinTolerance(rows: readonly ResidualRow[], settings: SolverSettings): boolean {
	for (const row of rows) if (Math.abs(row.raw) > rowTolerance(row, settings)) return false
	return true
}

function scaledRows(rows: readonly ResidualRow[], settings: SolverSettings): number[] {
	return rows.map((row) => row.raw / rowTolerance(row, settings))
}

function squaredNorm(values: readonly number[]): number {
	let sum = 0
	for (const value of values) sum += value * value
	return sum
}

function maxAbs(values: readonly number[]): number {
	let max = 0
	for (const value of values) max = Math.max(max, Math.abs(value))
	return max
}

function residualMetric(rows: readonly ResidualRow[], unit: ConstraintResidualUnit): number {
	let max = 0
	for (const row of rows) if (row.unit === unit) max = Math.max(max, Math.abs(row.raw))
	return max
}

function jacobian(
	x: readonly number[],
	layout: LocalLayout,
	constraints: readonly CompiledConstraint[],
	settings: SolverSettings,
	rowCount: number
): number[][] {
	const columns = layout.size
	const matrix = Array.from({ length: rowCount }, () => new Array<number>(columns).fill(0))
	for (let column = 0; column < columns; column++) {
		const base = x[column]
		const step = 1e-6 * Math.max(1, Math.abs(base))
		const plus = x.slice()
		plus[column] = base + step
		const minus = x.slice()
		minus[column] = base - step
		const plusRows = scaledRows(evaluateResiduals(plus, layout, constraints), settings)
		const minusRows = scaledRows(evaluateResiduals(minus, layout, constraints), settings)
		if (plusRows.length !== rowCount || minusRows.length !== rowCount)
			throw new Error('constraints: residual row count changed during Jacobian evaluation')
		for (let row = 0; row < rowCount; row++)
			matrix[row][column] = (plusRows[row] - minusRows[row]) / (2 * step)
	}
	return matrix
}

function solveLinearSystem(
	matrix: readonly (readonly number[])[],
	right: readonly number[]
): number[] | undefined {
	const n = right.length
	if (n === 0) return []
	const augmented = matrix.map((row, index) => [...row, right[index]])
	for (let column = 0; column < n; column++) {
		let pivot = column
		for (let row = column + 1; row < n; row++)
			if (Math.abs(augmented[row][column]) > Math.abs(augmented[pivot][column])) pivot = row
		if (Math.abs(augmented[pivot][column]) <= 1e-18) return undefined
		if (pivot !== column) {
			const swap = augmented[column]
			augmented[column] = augmented[pivot]
			augmented[pivot] = swap
		}
		const divisor = augmented[column][column]
		for (let row = column + 1; row < n; row++) {
			const factor = augmented[row][column] / divisor
			if (factor === 0) continue
			for (let entry = column; entry <= n; entry++)
				augmented[row][entry] -= factor * augmented[column][entry]
		}
	}
	const solution = new Array<number>(n).fill(0)
	for (let row = n - 1; row >= 0; row--) {
		let sum = augmented[row][n]
		for (let column = row + 1; column < n; column++)
			sum -= augmented[row][column] * solution[column]
		solution[row] = sum / augmented[row][row]
	}
	return solution.every((value) => Number.isFinite(value)) ? solution : undefined
}

function dampedStep(
	jacobianMatrix: readonly (readonly number[])[],
	scaled: readonly number[],
	lambda: number
): number[] | undefined {
	const columns = jacobianMatrix[0]?.length ?? 0
	if (columns === 0) return []
	const normal = Array.from({ length: columns }, () => new Array<number>(columns).fill(0))
	const right = new Array<number>(columns).fill(0)
	for (let row = 0; row < jacobianMatrix.length; row++) {
		const jacobianRow = jacobianMatrix[row]
		const residual = scaled[row]
		for (let column = 0; column < columns; column++) {
			const left = jacobianRow[column]
			if (left === 0) continue
			right[column] -= left * residual
			for (let inner = 0; inner < columns; inner++)
				normal[column][inner] += left * jacobianRow[inner]
		}
	}
	for (let diagonal = 0; diagonal < columns; diagonal++) normal[diagonal][diagonal] += lambda
	return solveLinearSystem(normal, right)
}

function attemptGroupSolve(
	layout: LocalLayout,
	constraints: readonly CompiledConstraint[],
	seed: readonly number[],
	settings: SolverSettings
): GroupSolveOutcome {
	let x = seed.slice()
	let lambda = 1e-6
	let iterations = 0
	while (iterations < settings.maxIterations) {
		const rows = evaluateResiduals(x, layout, constraints)
		if (withinTolerance(rows, settings)) {
			return {
				converged: true,
				x,
				rows,
				maxLinearResidual: residualMetric(rows, 'linear'),
				maxAngularResidual: residualMetric(rows, 'angular'),
			}
		}
		const scaled = scaledRows(rows, settings)
		const cost = squaredNorm(scaled)
		const matrix = jacobian(x, layout, constraints, settings, rows.length)
		let accepted = false
		for (let attempt = 0; attempt < 24; attempt++) {
			const delta = dampedStep(matrix, scaled, lambda)
			if (!delta) {
				lambda *= 10
				continue
			}
			const candidate = x.map((value, index) => value + delta[index])
			const candidateRows = evaluateResiduals(candidate, layout, constraints)
			const candidateCost = squaredNorm(scaledRows(candidateRows, settings))
			if (candidateCost < cost) {
				const step = maxAbs(delta)
				const scale = Math.max(1, maxAbs(candidate))
				x = candidate
				lambda = Math.max(1e-12, lambda * 0.3)
				iterations++
				accepted = true
				if (step <= settings.stepTolerance * scale) {
					const finalRows = evaluateResiduals(x, layout, constraints)
					return {
						converged: withinTolerance(finalRows, settings),
						x,
						rows: finalRows,
						maxLinearResidual: residualMetric(finalRows, 'linear'),
						maxAngularResidual: residualMetric(finalRows, 'angular'),
					}
				}
				break
			}
			lambda *= 10
		}
		if (!accepted) break
	}
	const rows = evaluateResiduals(x, layout, constraints)
	return {
		converged: withinTolerance(rows, settings),
		x,
		rows,
		maxLinearResidual: residualMetric(rows, 'linear'),
		maxAngularResidual: residualMetric(rows, 'angular'),
	}
}

function solveGroup(
	layout: LocalLayout,
	constraints: readonly CompiledConstraint[],
	seed: readonly number[],
	settings: SolverSettings
): GroupSolveOutcome {
	const primary = attemptGroupSolve(layout, constraints, seed, settings)
	if (primary.converged) return primary
	// Deterministic fallback seed for degenerate starts (for example two
	// coincident points with a non-zero distance constraint, where the
	// central-difference gradient vanishes). Each scalar column gets a distinct
	// signed magnitude so consecutive point variables never receive identical
	// offsets and remain coincident.
	const perturbed = seed.map((value, index) => {
		const direction = index % 2 === 0 ? 1 : -1
		const magnitude = 1e-3 + 1e-5 * index
		return value + direction * magnitude * Math.max(1, Math.abs(value))
	})
	const retry = attemptGroupSolve(layout, constraints, perturbed, settings)
	return retry.converged ? retry : primary
}

function matrixRank(matrix: readonly (readonly number[])[], tolerance: number): number {
	if (matrix.length === 0 || matrix[0].length === 0) return 0
	const rows = matrix.length
	const columns = matrix[0].length
	let scale = 0
	for (const row of matrix) for (const value of row) scale = Math.max(scale, Math.abs(value))
	if (scale === 0) return 0
	const threshold = tolerance * scale
	const work = matrix.map((row) => row.slice())
	let rank = 0
	let pivotRow = 0
	for (let column = 0; column < columns && pivotRow < rows; column++) {
		let pivot = pivotRow
		for (let row = pivotRow + 1; row < rows; row++)
			if (Math.abs(work[row][column]) > Math.abs(work[pivot][column])) pivot = row
		if (Math.abs(work[pivot][column]) <= threshold) continue
		if (pivot !== pivotRow) {
			const swap = work[pivotRow]
			work[pivotRow] = work[pivot]
			work[pivot] = swap
		}
		const divisor = work[pivotRow][column]
		for (let row = pivotRow + 1; row < rows; row++) {
			const factor = work[row][column] / divisor
			if (factor === 0) continue
			for (let entry = column; entry < columns; entry++)
				work[row][entry] -= factor * work[pivotRow][entry]
		}
		rank++
		pivotRow++
	}
	return rank
}

function findConflictCore(
	layout: LocalLayout,
	constraints: readonly CompiledConstraint[],
	seed: readonly number[],
	settings: SolverSettings
): string[] {
	let kept = constraints.slice()
	if (kept.length === 0) return []
	let index = 0
	while (index < kept.length) {
		const candidate = kept.filter((_, position) => position !== index)
		const outcome = solveGroup(layout, candidate, seed, settings)
		if (!outcome.converged) kept = candidate
		else index++
	}
	return kept.map((constraint) => constraint.name)
}

function valuesFromArrays(
	defs: readonly VariableDef[],
	arrays: readonly (readonly number[])[]
): Record<string, ConstraintVariableValue> {
	const values: Record<string, ConstraintVariableValue> = {}
	for (const def of defs) {
		const array = arrays[def.index]
		values[def.name] = def.scalarInput ? array[0] : array.slice()
	}
	return values
}

function formatDof(count: number): string {
	return `${count} degree${count === 1 ? '' : 's'} of freedom`
}

class UnionFind {
	private readonly parent = new Map<string, string>()

	constructor(names: readonly string[]) {
		for (const name of names) this.parent.set(name, name)
	}

	find(name: string): string {
		let root = name
		while (this.parent.get(root) !== root) root = this.parent.get(root) as string
		let current = name
		while (this.parent.get(current) !== root) {
			const next = this.parent.get(current) as string
			this.parent.set(current, root)
			current = next
		}
		return root
	}

	union(a: string, b: string): void {
		const rootA = this.find(a)
		const rootB = this.find(b)
		if (rootA !== rootB) this.parent.set(rootB, rootA)
	}
}

/**
 * Stateful constraint system. Named constraints are solved in connected
 * groups with deterministic seeds from the committed values (plus any pending
 * variable seeds); converged solutions commit to `values`, while conflicts
 * report the minimal conflicting constraints and leave the last valid
 * solution untouched.
 */
export class ConstraintSystemBase {
	readonly tolerance: number
	readonly angleTolerance: number
	readonly maxIterations: number
	readonly stepTolerance: number
	readonly rankTolerance: number
	private readonly defs: readonly VariableDef[]
	private readonly defsByName: ReadonlyMap<string, VariableDef>
	private constraintInputs: readonly GeometricConstraint[]
	private committed: number[][]
	private readonly pendingSeeds = new Map<string, number[]>()
	private readonly diagnostics: DiagnosticMode

	constructor(options: ConstraintSystemOptions) {
		if (!isPlainObject(options))
			throw new Error('constraints: options must be an object { variables, constraints }')
		this.diagnostics = normalizeDiagnosticMode(options.diagnostics)
		if (!isPlainObject(options.variables))
			throw new Error('constraints: variables must be an object of named values')
		if (!Array.isArray(options.constraints))
			throw new Error('constraints: constraints must be an array')
		this.tolerance =
			options.tolerance === undefined
				? DEFAULT_CONSTRAINT_TOLERANCE
				: checkPositive(options.tolerance, 'tolerance')
		this.angleTolerance =
			options.angleTolerance === undefined
				? DEFAULT_CONSTRAINT_ANGLE_TOLERANCE
				: checkPositive(options.angleTolerance, 'angleTolerance')
		this.maxIterations =
			options.maxIterations === undefined
				? DEFAULT_CONSTRAINT_MAX_ITERATIONS
				: checkPositive(options.maxIterations, 'maxIterations')
		if (!Number.isInteger(this.maxIterations))
			throw new Error('constraints: maxIterations must be a positive integer')
		this.stepTolerance =
			options.stepTolerance === undefined
				? DEFAULT_CONSTRAINT_STEP_TOLERANCE
				: checkPositive(options.stepTolerance, 'stepTolerance')
		this.rankTolerance =
			options.rankTolerance === undefined
				? DEFAULT_CONSTRAINT_RANK_TOLERANCE
				: checkPositive(options.rankTolerance, 'rankTolerance')

		const entries = Object.entries(options.variables)
		if (entries.length === 0)
			throw new Error('constraints: variables must define at least one variable')
		const defs: VariableDef[] = []
		const defsByName = new Map<string, VariableDef>()
		const committed: number[][] = []
		for (const [name, value] of entries) {
			if (name.length === 0) throw new Error('constraints: variable names must be non-empty')
			const normalized = normalizeVariable(name, value)
			const def: VariableDef = {
				name,
				index: defs.length,
				arity: normalized.arity,
				scalarInput: normalized.scalarInput,
			}
			defs.push(def)
			defsByName.set(name, def)
			committed.push(normalized.values)
		}
		this.defs = defs
		this.defsByName = defsByName
		this.committed = committed
		this.constraintInputs = options.constraints.map((constraint, index) => {
			if (!isPlainObject(constraint))
				throw new Error(`constraints: constraint ${index + 1} must be an object`)
			const cloned = cloneConstraint(constraint as GeometricConstraint)
			return {
				...cloned,
				name: constraintNameOf(constraint as GeometricConstraint, index),
			} as GeometricConstraint
		})
		compileConstraints(this.constraintInputs, this.defsByName)
	}

	/** Committed values: the last valid (or latest solved) solution. */
	get values(): ConstraintVariableValues {
		return valuesFromArrays(this.defs, this.committed)
	}

	/** Alias for {@link values}. */
	get lastValid(): ConstraintVariableValues {
		return this.values
	}

	get variableNames(): readonly string[] {
		return this.defs.map((def) => def.name)
	}

	get constraintNames(): readonly string[] {
		return this.constraintInputs.map((constraint) => constraint.name as string)
	}

	/** Stage an initial value for a variable without committing it until a solve converges. */
	setVariable(name: string, value: ConstraintVariableValue): this {
		const def = this.defsByName.get(name)
		if (!def) throw new Error(`constraints: unknown variable "${name}"`)
		let values: number[]
		if (def.scalarInput) {
			if (typeof value !== 'number' || !Number.isFinite(value))
				throw new Error(`constraints: variable "${name}" must be a finite number`)
			values = [value]
		} else {
			if (
				!Array.isArray(value) ||
				value.length !== def.arity ||
				!value.every((entry) => typeof entry === 'number' && Number.isFinite(entry))
			)
				throw new Error(
					`constraints: variable "${name}" must be an array of ${def.arity} finite numbers`
				)
			values = [...(value as readonly number[])]
		}
		this.pendingSeeds.set(name, values)
		return this
	}

	/** Update fields of a named constraint (for example its target `value`). */
	updateConstraint(name: string, updates: Partial<GeometricConstraint>): this {
		const index = this.constraintInputs.findIndex((constraint) => constraint.name === name)
		if (index < 0) throw new Error(`constraints: unknown constraint "${name}"`)
		if (!isPlainObject(updates))
			throw new Error(`constraints: updates for "${name}" must be an object`)
		if ('name' in updates || 'kind' in updates)
			throw new Error(`constraints: cannot change the kind or name of "${name}"`)
		const merged = { ...this.constraintInputs[index], ...updates } as GeometricConstraint
		const cloned = cloneConstraint(merged) as GeometricConstraint
		compileConstraint(cloned, index, this.defsByName)
		const next = [...this.constraintInputs]
		next[index] = { ...cloned, name } as GeometricConstraint
		this.constraintInputs = next
		return this
	}

	/** Convenience for updating the numeric target of a dimension, distance, linear or align constraint. */
	setConstraintValue(name: string, value: number): this {
		const current = this.constraintInputs.find((constraint) => constraint.name === name)
		if (!current) throw new Error(`constraints: unknown constraint "${name}"`)
		const numeric = checkFiniteNumber(value, `constraint "${name}" value`)
		if (current.kind === 'dimension' || current.kind === 'distance' || current.kind === 'linear')
			return this.updateConstraint(name, { value: numeric })
		if (current.kind === 'align' && current.b === undefined)
			return this.updateConstraint(name, { value: numeric })
		throw new Error(`constraints: constraint "${name}" has no numeric target value`)
	}

	solve(options: ConstraintSolveOptions = {}): ConstraintSolveResult {
		if (!isPlainObject(options))
			throw new Error('constraints: solve options must be an object')
		const diagnosticsMode = normalizeDiagnosticMode(options.diagnostics ?? this.diagnostics)
		const compiled = compileConstraints(this.constraintInputs, this.defsByName)
		const settings: SolverSettings = {
			tolerance: this.tolerance,
			angleTolerance: this.angleTolerance,
			maxIterations: this.maxIterations,
			stepTolerance: this.stepTolerance,
		}
		const union = new UnionFind(this.defs.map((def) => def.name))
		for (const constraint of compiled) {
			const first = constraint.variables[0]
			for (const variable of constraint.variables) union.union(first, variable)
		}
		const groupOrder: string[] = []
		const groupVars = new Map<string, string[]>()
		for (const def of this.defs) {
			const root = union.find(def.name)
			let list = groupVars.get(root)
			if (!list) {
				list = []
				groupVars.set(root, list)
				groupOrder.push(root)
			}
			list.push(def.name)
		}
		const groupConstraints = new Map<string, CompiledConstraint[]>()
		for (const root of groupOrder) groupConstraints.set(root, [])
		for (const constraint of compiled) {
			const root = union.find(constraint.variables[0])
			groupConstraints.get(root)?.push(constraint)
		}

		const seeds = this.committed.map((values) => values.slice())
		for (const [name, values] of this.pendingSeeds) {
			const def = this.defsByName.get(name)
			if (def) seeds[def.index] = values.slice()
		}

		const attempted = this.committed.map((values) => values.slice())
		const groups: ConstraintGroupResult[] = []
		const groupRows: ResidualRow[][] = []
		let anyConflict = false
		let anyUnderconstrained = false
		let totalRank = 0
		let totalDof = 0
		const conflictNames = new Set<string>()

		for (const root of groupOrder) {
			const names = groupVars.get(root) as string[]
			const constraints = groupConstraints.get(root) as CompiledConstraint[]
			const layout = layoutFor(names, this.defsByName)
			const seedLocal: number[] = []
			for (const name of names) {
				const def = this.defsByName.get(name) as VariableDef
				seedLocal.push(...seeds[def.index])
			}
			const outcome = solveGroup(layout, constraints, seedLocal, settings)
			for (const local of layout.vars)
				attempted[local.index] = outcome.x.slice(local.offset, local.offset + local.arity)
			groupRows.push([...outcome.rows])
			const matrix = jacobian(outcome.x, layout, constraints, settings, outcome.rows.length)
			const rank = matrixRank(matrix, this.rankTolerance)
			const dof = outcome.converged ? Math.max(0, layout.size - rank) : 0
			totalRank += rank
			if (outcome.converged) {
				totalDof += dof
				if (dof > 0) anyUnderconstrained = true
			} else {
				anyConflict = true
			}
			const conflicting = outcome.converged
				? []
				: findConflictCore(layout, constraints, seedLocal, settings)
			for (const conflict of conflicting) conflictNames.add(conflict)
			groups.push({
				variables: [...names],
				constraints: constraints.map((constraint) => constraint.name),
				status: outcome.converged ? (dof > 0 ? 'underconstrained' : 'solved') : 'conflict',
				converged: outcome.converged,
				degreesOfFreedom: dof,
				rank,
				maxLinearResidual: outcome.maxLinearResidual,
				maxAngularResidual: outcome.maxAngularResidual,
				conflictingConstraints: conflicting,
			})
		}

		const status: ConstraintSolveStatus = anyConflict
			? 'conflict'
			: anyUnderconstrained
				? 'underconstrained'
				: 'solved'
		const converged = !anyConflict
		if (converged) {
			this.committed = attempted.map((values) => values.slice())
			this.pendingSeeds.clear()
		}
		const committedValues = valuesFromArrays(this.defs, this.committed)
		const attemptedValues = valuesFromArrays(this.defs, attempted)

		const residualMax = new Map<number, { residual: number; unit: ConstraintResidualUnit }>()
		for (const rows of groupRows) {
			for (const row of rows) {
				const entry = residualMax.get(row.constraintIndex)
				const magnitude = Math.abs(row.raw)
				if (!entry || magnitude > entry.residual)
					residualMax.set(row.constraintIndex, { residual: magnitude, unit: row.unit })
			}
		}
		const residuals: ConstraintResidualDetail[] = compiled.map((constraint) => {
			const entry = residualMax.get(constraint.index) ?? { residual: 0, unit: 'linear' as const }
			const tolerance = entry.unit === 'angular' ? this.angleTolerance : this.tolerance
			return {
				constraint: constraint.name,
				kind: constraint.kind,
				unit: entry.unit,
				residual: entry.residual,
				satisfied: entry.residual <= tolerance,
			}
		})
		const violatedConstraints = residuals
			.filter((entry) => !entry.satisfied)
			.map((entry) => entry.constraint)
		const conflictingConstraints = compiled
			.map((constraint) => constraint.name)
			.filter((name) => conflictNames.has(name))
		const variableCount = this.defs.reduce((sum, def) => sum + def.arity, 0)
		const message = converged
			? `constraints: ${status}, ${formatDof(totalDof)}`
			: `constraints: conflict (${conflictingConstraints.join(', ')}); kept last valid solution`

		const result: ConstraintSolveResult = {
			ok: converged,
			status,
			converged,
			committed: converged,
			degreesOfFreedom: totalDof,
			rank: totalRank,
			variableCount,
			namedVariableCount: this.defs.length,
			constraintCount: compiled.length,
			values: committedValues,
			...(converged ? { solution: valuesFromArrays(this.defs, this.committed) } : {}),
			attemptedValues,
			conflictingConstraints,
			violatedConstraints,
			residuals,
			groups,
			tolerance: this.tolerance,
			angleTolerance: this.angleTolerance,
			message,
		}
		if (status === 'conflict') {
			recordAutomaticDiagnostic(diagnosticsMode, {
				severity: 'error',
				code: 'constraint-conflict',
				source: 'geometric-constraints',
				message,
				details: {
					status,
					committed: false,
					conflictingConstraints: [...conflictingConstraints],
					violatedConstraints: [...violatedConstraints],
				},
			})
		} else if (status === 'underconstrained') {
			recordAutomaticDiagnostic(diagnosticsMode, {
				severity: 'warning',
				code: 'constraint-underconstrained',
				source: 'geometric-constraints',
				message,
				details: { status, degreesOfFreedom: totalDof },
			})
		}
		return result
	}
}

/** Create a stateful constraint system that keeps its last valid solution across edits. */
export function createConstraintSystem(options: ConstraintSystemOptions): ConstraintSystemBase {
	return new ConstraintSystemBase(options)
}

/** Solve a fresh constraint system without retaining state across calls. */
export function solveConstraintsBase(options: ConstraintSystemOptions): ConstraintSolveResult {
	return new ConstraintSystemBase(options).solve()
}
