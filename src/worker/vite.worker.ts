import type { SourceFiles } from '@client/lib/source'
import { type Module, parameterizedExports } from '@meta'
import { AMesh, GenerationParameters, ParametersConfig } from '@tsculpt'
import { withGlobals } from '@tsculpt/globals'
import { MaybeComputable, resolveComputable } from '@tsculpt/ts/async'
import { DIError, register } from '@tsculpt/ts/di'
import clipper2 from '../algorithms/clipper2'
import earcut from '../algorithms/earcut'
import ecmaPoly from '../algorithms/ecmaPoly'
import jscad from '../algorithms/jscad'
import tsCsg from '../algorithms/ts-csg'
import tsExtrude from '../algorithms/ts-extrude'
import { MeshPack, packMesh } from '../client/lib/pack'
import expose from './workerRef'

// Explicit DI registration for the worker — the virtual:di-registrations
// module cannot resolve inside esbuild-bundled ?worker imports.
try {
	register(ecmaPoly, earcut, jscad, clipper2, tsExtrude, tsCsg)
} catch (error) {
	if (!(error instanceof DIError) || !error.message.includes('already')) throw error
}

const actualPath = (path: string) => `/${path}.sculpt.ts`
const logicalPath = (path: string) => path.match(/^\/(.*)\.sculpt\.ts$/)?.[1]

// The Vite plugin tsculpt:inject-sculpt-glob (enforce: 'pre') replaces
// /__TSCULPT_SCULPT_DIR__/ with the absolute sculpt-dir path before
// Vite's import-glob transform runs, so the glob is valid and static.
const modules = import.meta.glob('/__TSCULPT_SCULPT_DIR__/**/*.sculpt.ts')
const moduleCache = new Map<() => Promise<Module>, Promise<Module>>()
type RenderableEntry =
	| ((parameters: GenerationParameters) => MaybeComputable<AMesh>)
	| MaybeComputable<AMesh>

/*export function module(path: string) {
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
async function readModule(path: string): Promise<Module> {
	path = actualPath(path)
	const evaluate = modules[path] as () => Promise<Module>
	if (!evaluate) throw new Error(`Module ${path} not found`)
	if (moduleCache.has(evaluate)) return moduleCache.get(evaluate)!
	const module = evaluate()
	moduleCache.set(evaluate, module)
	import.meta.hot?.accept(() => {
		self.postMessage({
			type: 'module-changed',
			path: logicalPath(path),
		})
		moduleCache.delete(evaluate)
	})
	return parameterizedExports(await module)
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
	async render(path: string, entry: string, parameters: GenerationParameters): Promise<MeshPack> {
		const module = await readModule(path)
		entry ??= 'default'
		if (!module[entry]) throw new Error(`Entry ${entry} not found in module ${path}`)
		const generate = module[entry] as RenderableEntry
		const mesh = await withGlobals(() => {
			const generated = typeof generate === 'function' ? generate(parameters) : generate
			return resolveComputable(generated)
		}, parameters)
		return packMesh(mesh)
	},
})

// Send initial ready message when worker starts
self.postMessage({
	type: 'worker-ready',
	message: 'Worker is ready to work!',
	timestamp: Date.now(),
})
