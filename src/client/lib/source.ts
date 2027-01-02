/*import { type Ref, ref } from 'vue'

export const modules = import.meta.glob('/** /*.sculpt.ts')

const moduleCache = new Map<() => Promise<Module>, Ref<Promise<Module>>>()
export function module(path: string) {
	const module = modules[path] as () => Promise<Module>
	if (!module) throw new Error(`Module ${path} not found`)
	if (moduleCache.has(module)) return moduleCache.get(module)!
	const rv = ref(module())
	moduleCache.set(module, rv)
	async function refresh(source: any) {
		rv.value = source?.modules[path]()
		import.meta.hot?.accept(path, refresh)
	}
	import.meta.hot?.accept(path, refresh)
	return rv as Ref<Promise<Module>>
}
*/

import type { AnalyzedGeometryStats, MeshPack } from '@client/lib/pack'
import type { ParametersConfig } from '@tsculpt'
import ViteWorker from '../../worker/vite.worker?worker'
import { WorkerCancelledError, WorkerManager } from './worker-manager'

export { WorkerCancelledError } from './worker-manager'

export type SourceFiles = {
	modules(): Promise<string[]>
	entries(module: string): Promise<Record<string, ParametersConfig>>
	workspace(module: string): Promise<{
		config: ParametersConfig
		reachability: Record<
			string,
			{
				labels: Record<string, 'active' | 'conditional'>
				globals: Record<string, 'active' | 'conditional'>
				imports: string[]
				sources: string[]
				uncertain: boolean
			}
		>
		/** Module-global field configs keyed by module identity. */
		globals: Record<string, ParametersConfig>
		globalModules: string[]
		/** Legacy namespaced library controls (empty; structured globals replace them). */
		libraryConfig: ParametersConfig
		libraryPackages: string[]
		/** File-wide JSDoc descriptions. */
		notes: string[]
		/** Per-export JSDoc descriptions keyed by export name. */
		exportNotes: Record<string, string[]>
	}>
	/** Omit model for legacy flat parameters. An empty model supplies no overrides. */
	render(
		module: string,
		entry: string,
		globals: import('@tsculpt').ModuleGlobalValues,
		model?: Record<string, unknown>
	): Promise<MeshPack>
	analyzePack(pack: MeshPack): Promise<AnalyzedGeometryStats>
}
export type ModulesChangedEvent = {
	type: 'add' | 'unlink'
	path: string
}
const renderWorker = new WorkerManager<SourceFiles>(() => new ViteWorker())
const metadataWorker = new WorkerManager<SourceFiles>(() => new ViteWorker())

export const modules = metadataWorker.call.modules
export const entries = metadataWorker.call.entries
export const workspace = metadataWorker.call.workspace
export const render = renderWorker.call.render

/** Restart the render worker, discarding in-flight work. Used by preview cancel.
 * Render-only: metadata (modules/entries/workspace) lives on a separate
 * worker, so cancelling a render never rejects concurrent metadata requests. */
export function cancelRender(): void {
	renderWorker.restart(new WorkerCancelledError('Preview render cancelled', 'render'))
}
export function restartRenderWorker(): void {
	cancelRender()
}

/**
 * Canonical pack analysis on a *separate* worker instance, scheduled only
 * after geometry is displayed. The pack is cloned by postMessage (never
 * transferred), so viewer buffers stay intact, and a slow analysis cannot
 * block renders queued on the render worker. Created lazily so startup pays
 * for one worker.
 */
let analyzeWorker: WorkerManager<SourceFiles> | null = null
export function cancelAnalyze(): void {
	analyzeWorker?.restart(new WorkerCancelledError('Preview analysis cancelled', 'analyzePack'))
}
export function analyzePackRemote(pack: MeshPack): Promise<AnalyzedGeometryStats> {
	analyzeWorker ??= new WorkerManager<SourceFiles>(() => new ViteWorker())
	const copy: MeshPack = {
		vertices: pack.vertices.slice(),
		indices: pack.indices.slice(),
		...(pack.hostAnalysis ? { hostAnalysis: pack.hostAnalysis } : {}),
	}
	return analyzeWorker.call.analyzePack(copy)
}
export const onModuleChanged = (path: string, cb: () => void) =>
	metadataWorker.listen((data) => data.type === 'module-changed' && data.path === path && cb())

// Use the main thread's HMR (not the worker's) to listen for file-list
// change notifications sent by the tsculpt:file-watcher Vite plugin.
// This avoids the full page reload that happens when a web worker self-accepts an HMR update.
const modulesChangedCallbacks = new Set<(event: ModulesChangedEvent) => void>()
if (import.meta.hot) {
	import.meta.hot.on('tsculpt:modules-changed', (event: ModulesChangedEvent) => {
		for (const cb of modulesChangedCallbacks) cb(event)
	})
}
export const onModulesChanged = (cb: (event: ModulesChangedEvent) => void) => {
	modulesChangedCallbacks.add(cb)
	return () => {
		modulesChangedCallbacks.delete(cb)
	}
}
