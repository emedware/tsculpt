import { Dirent, readdirSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import type { Plugin } from 'vite'
import { isSculptFileName, stripSculptSuffix } from '../sculptFile'

/**
 * Virtual module that exposes the list of sculpt files (`.sculpt.ts`, and the
 * former `.tsculpt.ts`) found in the configured sculpt directory, along with a lazy
 * loader for each one.
 *
 * This replaces `import.meta.glob('/__TSCULPT_SCULPT_DIR__/**')` which cannot
 * work for a dynamic, out-of-root directory: Vite treats a leading `/` glob as
 * relative to the project root, so an absolute filesystem path matches nothing.
 */
export const VIRTUAL_SCULPT_MODULES_ID = 'virtual:sculpt-modules'
const resolvedId = `\0${VIRTUAL_SCULPT_MODULES_ID}`

function listSculptFiles(dir: string): string[] {
	const results: string[] = []
	const walk = (current: string) => {
		let entries: Dirent[]
		try {
			entries = readdirSync(current, { withFileTypes: true })
		} catch {
			return
		}
		for (const entry of entries) {
			const full = join(current, entry.name)
			if (entry.isDirectory()) {
				if (entry.name === 'node_modules' || entry.name === '.git') continue
				walk(full)
			} else if (isSculptFileName(entry.name)) {
				results.push(full)
			}
		}
	}
	walk(dir)
	return results.sort()
}

export default function sculptModulesPlugin(sculptDir: string): Plugin {
	return {
		name: 'tsculpt:sculpt-modules',
		enforce: 'pre',
		// The sculpt directory may live outside the Vite root (e.g. a consumer
		// project's `src/` while the root is the installed package's `dist/`).
		// Watch it explicitly so adding/removing/fixing sculpt files reloads.
		configureServer(server) {
			server.watcher.add(sculptDir)
			const notify = (type: 'add' | 'unlink', file: string) => {
				if (!isSculptFileName(file)) return
				const relativePath = relative(sculptDir, file).split(sep).join('/')
				if (!relativePath || relativePath.startsWith('..')) return
				const manifest = server.moduleGraph.getModuleById(resolvedId)
				if (manifest) server.moduleGraph.invalidateModule(manifest)
				server.ws.send({
					type: 'custom',
					event: 'tsculpt:modules-changed',
					// The client and worker key modules without their extension.
					data: { type, path: stripSculptSuffix(relativePath) },
				})
			}
			server.watcher.on('add', (file) => notify('add', file))
			server.watcher.on('unlink', (file) => notify('unlink', file))
		},
		resolveId(id) {
			if (id === VIRTUAL_SCULPT_MODULES_ID) return resolvedId
		},
		load(id) {
			if (id !== resolvedId) return
			const files = listSculptFiles(sculptDir)
			const entries = files.map((file) => {
				// Keys mirror what import.meta.glob used to return for a
				// root-relative pattern: '/<relative-path>.<sculpt-extension>'.
				const logical = `/${relative(sculptDir, file).split(sep).join('/')}`
				// Load via Vite's /@fs/ prefix so the file resolves outside the root.
				const url = `/@fs${file}`
				return `\t${JSON.stringify(logical)}: () => import(${JSON.stringify(url)}),`
			})
			return `export const modules = {\n${entries.join('\n')}\n}\n`
		},
	}
}
