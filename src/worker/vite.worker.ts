import { modules } from 'virtual:sculpt-modules'
import type { SourceFiles } from '@client/lib/source'
import {
	type Module,
	moduleDocumentation,
	moduleGlobalDescriptorsFromModule,
	moduleReachability,
	parameterizedExports,
	unionParametersConfig,
} from '@meta'
import {
	AMesh,
	type GenerationParameters,
	ModelDiagnostic,
	ParametersConfig,
	calibrationRecordsFromModule,
	globalsConfig,
	manufacturingGlobalsConfig,
	reconstructParameterArguments,
	standardPrintFeatureDeclarationFromModule,
	standardPrintFeatureHostReport,
	standardPrintFeatureHostRequest,
	validateModuleGlobalOverrides,
	withPrintingEvaluation,
} from '@tsculpt'
import { invalidateComputationsForGlobalValues, invalidatePreviewCache } from '@tsculpt/computed'
import {
	type DiagnosticScope,
	type DiagnosticsResult,
	assertDiagnosticScopeActive,
	attachErrorDiagnostics,
	withDiagnostics,
	withModuleInitialization,
} from '@tsculpt/diagnostics'
import {
	type ModuleGlobalValues,
	normalizeGlobalScopeOverrides,
	trackGenerationReads,
} from '@tsculpt/globals'
import { registerRuntimeAlgorithms } from '@tsculpt/ts/algorithmOrder'
import { MaybeComputable, isComputation, resolveComputable } from '@tsculpt/ts/async'
import { algorithmModules } from '../algorithms/registry'
import {
	type AnalyzedGeometryStats,
	MeshPack,
	packMeshForTransfer,
	unpackMesh,
} from '../client/lib/pack'
import { SCULPT_SUFFIXES, isSculptFileName, stripSculptSuffix } from '../sculptFile'
import expose, { transferResult } from './workerRef'

// ---------------------------------------------------------------------------
// Error boundary: report any worker crash back to the main thread with
// as much detail as possible.  This fires before `expose()` installs its
// own onmessage handler, so the main thread sees a `__worker_error`
// message instead of a silent ErrorEvent.
// ---------------------------------------------------------------------------
function reportError(context: string, detail: unknown) {
	try {
		const payload =
			typeof detail === 'object' && detail !== null ? detail : { message: String(detail) }
		self.postMessage({ __worker_error: true, context, ...(payload as Record<string, unknown>) })
	} catch {
		/* nothing we can do */
	}
}

self.addEventListener('error', (event: ErrorEvent) => {
	console.error('[worker] uncaught error event', event)
	reportError('error-event', {
		message: event.message || '',
		filename: event.filename || '',
		lineno: event.lineno,
		colno: event.colno,
		errorMessage: event.error instanceof Error ? event.error.message : String(event.error || ''),
		stack: event.error instanceof Error ? event.error.stack : '',
	})
})

self.addEventListener('unhandledrejection', (event: PromiseRejectionEvent) => {
	console.error('[worker] unhandled rejection', event.reason)
	reportError('unhandledrejection', {
		message: event.reason?.message || String(event.reason),
		stack: event.reason?.stack || '',
	})
})

// Explicit DI registration for the worker — the virtual:di-registrations
// module cannot resolve inside esbuild-bundled ?worker imports.
// The shared registrar iterates RUNTIME_ALGORITHMS over the name-keyed
// registry (WASM ts-csg before JSCAD); register() is first-wins per capability.
registerRuntimeAlgorithms(algorithmModules)

const actualPath = (path: string) => {
	const normalized = path.replace(/^\/+/, '')
	for (const suffix of SCULPT_SUFFIXES) {
		const candidate = `/${normalized}${suffix}`
		if (candidate in modules) return candidate
	}
	return `/${normalized}${SCULPT_SUFFIXES[0]}`
}
const logicalPath = (path: string) =>
	path.startsWith('/') && isSculptFileName(path) ? stripSculptSuffix(path.slice(1)) : undefined

const moduleCache = new Map<() => Promise<Module>, Promise<Module>>()
const workspaceModuleConfigs = new Map<string, Record<string, ParametersConfig>>()
/**
 * Retain findings from metadata- or render-initiated module loads until hot reload.
 * A render that initializes the module collects them directly; subsequent renders
 * include them once per pack so export checks see the same file-wide errors.
 */
const moduleInitDiagnostics = new Map<string, ModelDiagnostic[]>()
type RenderableEntry =
	| ((parameters: GenerationParameters) => MaybeComputable<AMesh>)
	| MaybeComputable<AMesh>

/**
 * Parameters of the last render per module entry. A module-level constant
 * export is a lazy computed shared across renders; its cached nodes must be
 * invalidated when parameters change so the next compute re-reads the
 * `generation` globals (grain, ...) that the nodes captured implicitly.
 */
const lastRenderParameters = new Map<string, string>()

async function readModule(path: string, owner?: DiagnosticScope): Promise<Module> {
	path = actualPath(path)
	const evaluate = modules[path] as () => Promise<Module>
	if (!evaluate) throw new Error(`Module ${path} not found`)
	if (moduleCache.has(evaluate)) return moduleCache.get(evaluate)!
	// Cache the decorated module so every reader receives the same metadata.
	// Explicit ownership decides where initialization findings go: render
	// passes its owner; metadata loading without an owner runs independently
	// and preserves initialization findings once for the first render.
	const parameterized = (async () => {
		const initDiagnostics: ModelDiagnostic[] = []
		const initialize = async () =>
			parameterizedExports(await withModuleInitialization(() => evaluate(), initDiagnostics))
		if (owner) {
			// The render callback already entered its generation entry; module
			// initialization runs directly in that entry, so ordinary model
			// overrides inherit the stable entry without nesting another scope.
			assertDiagnosticScopeActive(owner)
			const value = await initialize()
			if (initDiagnostics.length > 0) moduleInitDiagnostics.set(path, initDiagnostics)
			return value
		}
		const outcome = await withDiagnostics(async (scope) =>
			scope.withGlobals(async () => initialize(), {})
		)
		if (outcome.diagnostics.length > 0) moduleInitDiagnostics.set(path, outcome.diagnostics)
		return outcome.value
	})()
	moduleCache.set(evaluate, parameterized)
	// A rejected initialization must not be reused by a later independent
	// request: drop the cache entry so it re-evaluates instead of returning
	// the failed partial initialization again.
	void parameterized.then(undefined, () => {
		if (moduleCache.get(evaluate) === parameterized) moduleCache.delete(evaluate)
	})
	import.meta.hot?.accept(() => {
		self.postMessage({
			type: 'module-changed',
			path: logicalPath(path),
		})
		moduleCache.delete(evaluate)
		moduleInitDiagnostics.delete(path)
		// Reloaded source must not restore snapshots from the previous module.
		invalidatePreviewCache()
	})
	return parameterized
}
expose<SourceFiles>({
	modules() {
		return Object.keys(modules)
			.map(logicalPath)
			.filter((path): path is string => path !== undefined)
	},
	async entries(path: string): Promise<Record<string, ParametersConfig>> {
		const module = await readModule(path)
		return Object.fromEntries(
			Object.entries(module).map(([key, value]) => [
				key,
				(typeof value === 'function' && (value.params as ParametersConfig)) || {},
			])
		)
	},
	/** Union config across exports + per-export reachability + module-global descriptors for viewer discovery. */
	async workspace(path: string): Promise<{
		config: ParametersConfig
		reachability: ReturnType<typeof moduleReachability>
		globals: Record<string, ParametersConfig>
		globalModules: string[]
		libraryConfig: ParametersConfig
		libraryPackages: string[]
		notes: string[]
		exportNotes: Record<string, string[]>
	}> {
		const module = await readModule(path)
		const documentation = moduleDocumentation(module)
		const reachability = moduleReachability(module)
		const globals: Record<string, ParametersConfig> = {}
		for (const [moduleId, descriptor] of Object.entries(moduleGlobalDescriptorsFromModule(module)))
			globals[moduleId] = descriptor.fields
		// Built-in module declarations are always present in the runtime and
		// are filtered by per-export reachability; include their descriptors so
		// viewer classification can resolve accessed built-ins without leaking
		// registrations from unrelated entries.
		if (!globals['tsculpt/generation']) globals['tsculpt/generation'] = globalsConfig
		if (!globals['tsculpt/manufacturing']) {
			const usesManufacturing = Object.values(reachability).some((entry) =>
				Object.keys(entry.globals ?? {}).some((key) => key.includes('"tsculpt/manufacturing"'))
			)
			if (usesManufacturing) globals['tsculpt/manufacturing'] = manufacturingGlobalsConfig
		}
		workspaceModuleConfigs.set(actualPath(path), globals)
		return {
			config: unionParametersConfig(module),
			reachability,
			globals,
			globalModules: Object.keys(globals).sort(),
			libraryConfig: {},
			libraryPackages: [],
			notes: documentation.file,
			exportNotes: documentation.exports,
		}
	},
	async render(
		path: string,
		entry: string,
		parameters: ModuleGlobalValues | GenerationParameters,
		model?: Record<string, unknown>
	): Promise<MeshPack> {
		const modulePath = actualPath(path)
		// Keep initialization findings attached to every render pack for this
		// module so a later export evaluation still reports errors that were
		// emitted while the module initialized. Hot reload clears the entry.
		const pendingInit = moduleInitDiagnostics.get(modulePath)
		const globals = normalizeGlobalScopeOverrides(parameters as never)
		let outcome: DiagnosticsResult<{ pack: MeshPack; transfer: Transferable[] }>
		try {
			outcome = await withDiagnostics(async (scope) => {
				return scope.withGlobalsRoot(
					async (ownedScope) => {
						const modelValues = model ?? {}
						const { module, calibrationRecords } = await withPrintingEvaluation({}, async () => {
							const loaded = await readModule(path, ownedScope)
							const calibrationRecords = calibrationRecordsFromModule(
								loaded as unknown as Record<string, unknown>
							)
							return { module: loaded, calibrationRecords }
						})
						const entryConfigs: Record<string, ParametersConfig> = {
							'tsculpt/generation': globalsConfig,
							'tsculpt/manufacturing': manufacturingGlobalsConfig,
						}
						for (const [moduleId, descriptor] of Object.entries(
							moduleGlobalDescriptorsFromModule(module as unknown as Record<string, unknown>)
						))
							entryConfigs[moduleId] = descriptor.fields
						validateModuleGlobalOverrides(globals as ModuleGlobalValues, {
							moduleConfigs: entryConfigs,
						})
						entry ??= 'default'
						if (!module[entry]) throw new Error(`Entry ${entry} not found in module ${path}`)
						const generate = module[entry] as RenderableEntry
						const renderKey = `${path}#${entry}`
						const sortedEntries = (values: Record<string, unknown>) =>
							Object.keys(values)
								.sort()
								.map((key) => [key, values[key]])
						const parametersKey = JSON.stringify([
							sortedEntries(globals as Record<string, unknown>),
							sortedEntries(modelValues),
						])
						if (lastRenderParameters.get(renderKey) !== parametersKey) {
							lastRenderParameters.set(renderKey, parametersKey)
							if (isComputation(generate))
								invalidateComputationsForGlobalValues(generate, globals as ModuleGlobalValues)
						}
						const bindings = (
							generate as unknown as { paramBindings?: import('@tsculpt').ParameterBinding[] }
						).paramBindings
						const evaluateRender = () =>
							trackGenerationReads(() =>
								resolveComputable(
									typeof generate === 'function'
										? bindings && bindings.length > 0
											? generate(reconstructParameterArguments(bindings, modelValues) as never)
											: generate({ ...modelValues } as never)
										: generate
								)
							)
						const tracked = await withPrintingEvaluation(
							{
								...(calibrationRecords.length > 0 ? { calibrationRecords } : {}),
							},
							evaluateRender
						)
						const { mesh, generationReads } = {
							mesh: tracked.value,
							generationReads: [...tracked.reads.keys()],
						}
						const declaration = standardPrintFeatureDeclarationFromModule(
							module as unknown as Record<string, unknown>
						)
						const profileBinding =
							declaration !== undefined
								? ((bindings ?? []).find(
										(binding) => binding.path.join('.') === declaration.processProfile
									) ??
									(bindings ?? []).find((binding) => {
										const leaf = binding.path[binding.path.length - 1]
										return (
											leaf === declaration.processProfile ||
											binding.label === declaration.processProfile ||
											binding.caption === declaration.processProfile ||
											binding.binding === declaration.processProfile
										)
									}))
								: undefined
						let hostRequest: ReturnType<typeof standardPrintFeatureHostRequest>
						if (declaration && profileBinding) {
							const key = profileBinding.path.join('.')
							let value =
								modelValues[key] ??
								modelValues[profileBinding.label] ??
								modelValues[declaration.processProfile]
							if (
								value === undefined &&
								profileBinding.config.default !== undefined &&
								!(
									typeof profileBinding.config.default === 'object' &&
									profileBinding.config.default !== null &&
									'raw' in profileBinding.config.default &&
									Object.keys(profileBinding.config.default).length === 1
								)
							)
								value = profileBinding.config.default
							const hostValues =
								value !== undefined
									? {
											...modelValues,
											[key]: value,
											[declaration.processProfile]: value,
										}
									: modelValues
							hostRequest = standardPrintFeatureHostRequest(
								declaration,
								hostValues,
								entry ?? 'default'
							)
						}
						// Worker-owned copies, transferred zero-copy; source mesh/cache
						// buffers are never detached, so consecutive renders/export stay
						// correct. Geometry first: canonical stats and the optional host
						// print-feature report are computed later by analyzePack below
						// (separate worker instance) so analysis never delays the first frame.
						const { pack, transfer } = packMeshForTransfer(mesh, { analyze: false })
						pack.reads = generationReads
						if (hostRequest) pack.hostAnalysis = hostRequest
						return { pack, transfer }
					},
					globals as ModuleGlobalValues,
					workspaceModuleConfigs.has(modulePath)
						? { moduleConfigs: workspaceModuleConfigs.get(modulePath)! }
						: { allowUnknownModule: true }
				)
			})
		} catch (error) {
			if (pendingInit?.length) attachErrorDiagnostics(error, pendingInit)
			throw error
		}
		const { pack, transfer } = outcome.value
		pack.diagnostics = [...(pendingInit ?? []), ...outcome.diagnostics]
		return transferResult(pack, transfer) as unknown as MeshPack
	},
	async analyzePack(pack: MeshPack): Promise<AnalyzedGeometryStats> {
		// Canonical stats of the unpacked/exported form. The pack arrives as a
		// structured-clone copy, so analyzing it cannot detach viewer buffers.
		const mesh = unpackMesh(pack)
		const stats = mesh.analyze({ diagnostics: 'silent' }) as AnalyzedGeometryStats
		if (!pack.hostAnalysis) return stats
		const report = standardPrintFeatureHostReport(mesh as AMesh, pack.hostAnalysis)
		if (!report) return stats
		return {
			...stats,
			hostDiagnostics: [
				{
					severity: 'info',
					code: 'print-feature-report',
					source: 'host-standard-analysis',
					message: report.message,
					details: report.details,
				},
			],
		}
	},
})

// Send initial ready message when worker starts
self.postMessage({
	type: 'worker-ready',
	message: 'Worker is ready to work!',
	timestamp: Date.now(),
})
// E2E evidence of worker replacement: count starts on the main thread via a
// side-channel the manager forwards (harmless in production).
;(globalThis as any).__tsculptWorkerReadyPing = true
