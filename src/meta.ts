import type { ParameterBinding, ParametersConfig } from './core/types/parameters'

export const metaKey = 'tsculptMetadata'

type Metadata = {
	functions: Record<string, ParametersConfig>
	bindings: Record<string, ParameterBinding[]>
}
export type Module = Record<string, any>

export function parameterizedExports(module: Module): Module {
	const metadata = module[metaKey] as Metadata | undefined
	if (!metadata) return module

	return Object.fromEntries(
		Object.entries(module)
			.filter(([key]) => key !== metaKey)
			.map(([key, value]) => {
				if (!Object.prototype.hasOwnProperty.call(metadata.functions, key)) return [key, value]
				return [
					key,
					Object.assign(value, {
						params: metadata.functions[key],
						paramBindings: metadata.bindings[key] ?? [],
					}),
				]
			})
	)
}
