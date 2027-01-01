import { implicitManufacturingParameters } from './core/manufacturing'
import type {
	ParameterBinding,
	ParameterBucketDescriptor,
	ParametersConfig,
} from './core/types/parameters'
import type { ExportReachability } from './vite/paramMetadata'

export const metaKey = 'tsculptMetadata'

type Metadata = {
	functions: Record<string, ParametersConfig>
	bindings: Record<string, ParameterBinding[]>
	reachability?: Record<string, ExportReachability>
	notes?: string[]
	exportNotes?: Record<string, string[]>
	buckets?: Record<string, ParameterBucketDescriptor>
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
	if (metadata?.reachability && Object.keys(metadata.reachability).length > 0)
		return metadata.reachability
	const out: Record<string, ExportReachability> = {}
	for (const [key, value] of Object.entries(module)) {
		const reach = (value as { paramReachability?: ExportReachability })?.paramReachability
		if (reach) out[key] = reach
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

/**
 * Discover library parameter descriptors exported by a sculpt module.
 * Convention: an export is either a descriptor
 * (`{ package, config }` from `libraryParameterDescriptor`, config keys already
 * namespaced `lib:<pkg>:<label>`) or an array of them, under any export name
 * (typically `libraryParameters`). Returns the merged namespaced library config.
 */
export function libraryDescriptorsFromModule(module: Module): {
	descriptors: { package: string; config: ParametersConfig }[]
	config: ParametersConfig
} {
	const descriptors: { package: string; config: ParametersConfig }[] = []
	const consider = (value: unknown) => {
		if (!value || typeof value !== 'object') return
		if (Array.isArray(value)) {
			for (const item of value) consider(item)
			return
		}
		const candidate = value as { package?: unknown; config?: unknown }
		if (
			typeof candidate.package !== 'string' ||
			!candidate.config ||
			typeof candidate.config !== 'object'
		)
			return
		const prefix = `lib:${candidate.package}:`
		const entries = Object.entries(candidate.config as ParametersConfig).filter(([k]) =>
			k.startsWith(prefix)
		)
		if (entries.length === 0) return
		const existing = descriptors.find((d) => d.package === candidate.package)
		if (existing) {
			// Multiple granular descriptors for one package (e.g. separate
			// printer/material/fit descriptors from tsculpt/manufacturing)
			// merge their configs; later keys win.
			Object.assign(existing.config, Object.fromEntries(entries))
			return
		}
		descriptors.push({
			package: candidate.package,
			config: Object.fromEntries(entries),
		})
	}
	for (const [key, value] of Object.entries(module)) {
		if (key === metaKey) continue
		consider(value)
	}
	const implicit = implicitManufacturingParameters(moduleReachability(module))
	if (implicit && !descriptors.some((d) => d.package === implicit.package))
		descriptors.push(implicit)
	const config: ParametersConfig = {}
	for (const d of descriptors) Object.assign(config, d.config)
	return { descriptors, config }
}
