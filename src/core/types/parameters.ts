// @ts-expect-error The type is for reflection purposes only
export type Decimal<Min = typeof Infinity, Max = typeof Infinity> = number
// @ts-expect-error The type is for reflection purposes only
export type Integer<Min = typeof Infinity, Max = typeof Infinity> = number
// @ts-expect-error The type is for reflection purposes only
export type Exponential<Range = 10> = number

export type ParameterConfig = {
	default: any | { raw: string }
	type: string | 'Union' | 'Exponential' | 'Decimal' | 'Integer' | 'Vector2' | 'Vector3' | 'boolean'
	args: any[]
	/** If set, this parameter belongs to the named group (from // @group comment) */
	group?: string
}
export type ParametersConfig = Record<string, ParameterConfig>
