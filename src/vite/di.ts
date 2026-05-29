import type { Plugin } from 'vite'

export interface DiInjectOptions {
	algorithmImportBase?: string
}

export default function diInject(deps: string[], options: DiInjectOptions = {}): Plugin {
	const virtualModuleId = 'virtual:di-registrations'
	const resolvedVirtualModuleId = `\0${virtualModuleId}`
	const algorithmImportBase = options.algorithmImportBase ?? './src/algorithms'

	return {
		name: 'vite-plugin-di-inject',
		enforce: 'pre',

		resolveId(id) {
			if (id === virtualModuleId) {
				return resolvedVirtualModuleId
			}
		},

		load(id) {
			if (id === resolvedVirtualModuleId) {
				// Default: Generate a minimal DI registration
				return `
import { register } from '@tsculpt/ts/di'
${deps.map((path, i) => `import dep${i} from ${JSON.stringify(`${algorithmImportBase}/${path}`)}`).join('\n')}

// Register dependencies
register(${deps.map((_, i) => `dep${i}`).join(',')})`
			}
		},
		// 3. Inject into ALL entry points (app + tests + workers)
		transform(code, id) {
			// Inject into main.ts/main.js, worker files, and test files
			const entryPoint =
				id.endsWith('main.ts') ||
				id.includes('worker_file') ||
				id.includes('.worker.') ||
				id.includes('.spec.') ||
				id.includes('.test.') ||
				id.includes('__tests__')

			return entryPoint ? `import '${virtualModuleId}';${code}` : code
		},
	}
}
