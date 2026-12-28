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

import { type MeshPack } from '@client/lib/pack'
import type { GenerationParameters, GeometryStats, ParametersConfig } from '@tsculpt'
import ViteWorker from '../../worker/vite.worker?worker'
import { WorkerManager } from './worker-manager'

export type SourceFiles = {
	modules(): Promise<string[]>
	entries(module: string): Promise<Record<string, ParametersConfig>>
	/** Omit model for legacy flat parameters. An empty model supplies no overrides. */
	render(
		module: string,
		entry: string,
		parameters: GenerationParameters,
		model?: Record<string, unknown>
	): Promise<MeshPack>
	analyzePack(pack: MeshPack): Promise<GeometryStats>
}
export type ModulesChangedEvent = {
	type: 'add' | 'unlink'
	path: string
}
const viteWorker = new WorkerManager<SourceFiles>(new ViteWorker())

export const { modules, entries, render } = viteWorker.call

/**
 * Canonical pack analysis on a *separate* worker instance, scheduled only
 * after geometry is displayed. The pack is cloned by postMessage (never
 * transferred), so viewer buffers stay intact, and a slow analysis cannot
 * block renders queued on the render worker. Created lazily so startup pays
 * for one worker.
 */
let analyzeWorker: WorkerManager<SourceFiles> | null = null
export function analyzePackRemote(pack: MeshPack): Promise<GeometryStats> {
	analyzeWorker ??= new WorkerManager<SourceFiles>(new ViteWorker())
	const copy: MeshPack = { vertices: pack.vertices.slice(), indices: pack.indices.slice() }
	return analyzeWorker.call.analyzePack(copy)
}
export const onModuleChanged = (path: string, cb: () => void) =>
	viteWorker.listen((data) => data.type === 'module-changed' && data.path === path && cb())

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
