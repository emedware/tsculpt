import { Dirent, readdirSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import type { Plugin } from 'vite'

/**
 * Virtual module that exposes the list of `.sculpt.ts` files found in the
 * configured sculpt directory, along with a lazy loader for each one.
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
			} else if (entry.name.endsWith('.sculpt.ts')) {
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
		resolveId(id) {
			if (id === VIRTUAL_SCULPT_MODULES_ID) return resolvedId
		},
		load(id) {
			if (id !== resolvedId) return
			const files = listSculptFiles(sculptDir)
			const entries = files.map((file) => {
				// Keys mirror what import.meta.glob used to return for a
				// root-relative pattern: '/<relative-path>.sculpt.ts'.
				const logical = `/${relative(sculptDir, file).split(sep).join('/')}`
				// Load via Vite's /@fs/ prefix so the file resolves outside the root.
				const url = `/@fs${file}`
				return `\t${JSON.stringify(logical)}: () => import(${JSON.stringify(url)}),`
			})
			return `export const modules = {\n${entries.join('\n')}\n}\n`
		},
	}
}
