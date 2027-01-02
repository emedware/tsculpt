import type {
	ParameterBinding,
	ParameterBucketDescriptor,
	ParametersConfig,
} from './core/types/parameters'
import type { ExportReachability, ExtractedModuleGlobal } from './vite/paramMetadata'

export const metaKey = 'tsculptMetadata'

type Metadata = {
	functions: Record<string, ParametersConfig>
	bindings: Record<string, ParameterBinding[]>
	reachability?: Record<string, ExportReachability>
	notes?: string[]
	exportNotes?: Record<string, string[]>
	buckets?: Record<string, ParameterBucketDescriptor>
	globals?: Record<string, ExtractedModuleGlobal>
	discoveryDiagnostics?: string[]
}
export type Module = Record<string, any>

export function parameterizedExports(module: Module): Module {
	const metadata = module[metaKey] as Metadata | undefined
	if (!metadata) return module

	const decorated: Module = Object.fromEntries(
		Object.entries(module)
			.filter(([key]) => key !== metaKey)
			.map(([key, value]) => {
				const surface = value
				if (
					metadata.buckets?.[key] &&
					(typeof surface === 'function' || typeof surface === 'object')
				) {
					try {
						Object.defineProperty(surface, 'descriptor', {
							value: metadata.buckets[key],
							enumerable: false,
							writable: true,
							configurable: true,
						})
					} catch {
						// frozen/non-extensible export: descriptor remains in module metadata
					}
				}
				if (!Object.prototype.hasOwnProperty.call(metadata.functions, key)) return [key, surface]
				return [
					key,
					Object.assign(surface, {
						params: metadata.functions[key],
						paramBindings: metadata.bindings[key] ?? [],
						paramReachability: metadata.reachability?.[key],
					}),
				]
			})
	)
	// Keep the raw metadata reachable for workspace() consumers (union config /
	// reachability) without making it an enumerable export: `entries()` iterates
	// Object.entries(module) and must not surface tsculptMetadata as an entry.
	Object.defineProperty(decorated, metaKey, {
		value: metadata,
		enumerable: false,
		writable: true,
		configurable: true,
	})
	return decorated
}

/** Union of every export's model config (first declaration wins; conflicts already rejected). */
export function unionParametersConfig(module: Module): ParametersConfig {
	const metadata = module[metaKey] as Metadata | undefined
	const out: ParametersConfig = {}
	if (metadata) {
		for (const fn of Object.values(metadata.functions)) {
			for (const [label, config] of Object.entries(fn)) out[label] ??= config
		}
		if (Object.keys(out).length > 0) return out
	}
	// Fallback for modules whose metadata was stripped: per-export params were
	// attached by parameterizedExports before stripping.
	for (const value of Object.values(module)) {
		const params = (value as { params?: ParametersConfig })?.params
		if (!params) continue
		for (const [label, config] of Object.entries(params)) out[label] ??= config
	}
	return out
}

export function moduleReachability(module: Module): Record<string, ExportReachability> {
	const metadata = module[metaKey] as Metadata | undefined
	const isReachability = (value: unknown): value is ExportReachability =>
		typeof value === 'object' &&
		value !== null &&
		!Array.isArray(value) &&
		typeof (value as ExportReachability).labels === 'object' &&
		typeof (value as ExportReachability).globals === 'object'
	if (metadata?.reachability && Object.keys(metadata.reachability).length > 0) {
		const out: Record<string, ExportReachability> = {}
		for (const [key, value] of Object.entries(metadata.reachability))
			if (isReachability(value)) out[key] = value
		if (Object.keys(out).length > 0) return out
	}
	const out: Record<string, ExportReachability> = {}
	for (const [key, value] of Object.entries(module)) {
		const reach = (value as { paramReachability?: unknown })?.paramReachability
		if (isReachability(reach)) out[key] = reach
	}
	return out
}

export interface ModuleDocumentation {
	file: string[]
	exports: Record<string, string[]>
}

/** Static JSDoc documentation extracted into module metadata. */
export function moduleDocumentation(module: Module): ModuleDocumentation {
	const metadata = module[metaKey] as Metadata | undefined
	return {
		file: [...(metadata?.notes ?? [])],
		exports: { ...(metadata?.exportNotes ?? {}) },
	}
}

/** Module-global descriptor metadata discovered for a module, keyed by module identity. */
export function moduleGlobalDescriptorsFromModule(
	module: Module
): Record<string, ExtractedModuleGlobal> {
	const metadata = module[metaKey] as Metadata | undefined
	return { ...(metadata?.globals ?? {}) }
}
