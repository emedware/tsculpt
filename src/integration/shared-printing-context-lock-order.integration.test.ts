import { execFile } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it } from 'vitest'

const execFileAsync = promisify(execFile)
const scratchDirs: string[] = []
afterEach(() => {
	for (const dir of scratchDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('fallback CLI PRINTING/G lock order', () => {
	it('completes concurrent compiles without deadlocking printing and globals locks', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'tsculpt-context-lock-'))
		scratchDirs.push(dir)
		const fixture = resolve(
			'src/integration/shared-printing-context-function-calibration.sculpt.ts'
		)
		const script = join(dir, 'concurrent-compile.mts')
		writeFileSync(
			script,
			`const host = globalThis
host.__TSCULPT_FORCE_PRINTING_CONTEXT_FALLBACK__ = true
host.__TSCULPT_FORCE_GLOBALS_FALLBACK__ = true
const { compileMesh } = await import(${JSON.stringify(resolve('src/cli/compiler.ts'))})
const { writeFileSync } = await import('node:fs')
const { join } = await import('node:path')
const fixture = ${JSON.stringify(fixture)}
const dir = ${JSON.stringify(dir)}
const paramsFile = (material) => {
	const file = join(dir, material + '.yaml')
	writeFileSync(file, 'version: 1\\nlibraries:\\n  tsculpt/manufacturing:\\n    Printer: bambu-a1\\n    Material: ' + material + '\\n')
	return file
}
const compile = (material) =>
	compileMesh(fixture, { format: 'stl', output: join(dir, material + '.stl'), paramsFile: paramsFile(material) })
const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('concurrent fallback compiles timed out')), 15000))
try {
	await Promise.race([Promise.all([compile('pla'), compile('petg')]), timeout])
	process.exit(0)
} catch (error) {
	console.error(error)
	process.exit(1)
}
`
		)
		await execFileAsync(resolve('node_modules/.bin/tsx'), [script], {
			cwd: resolve('.'),
			timeout: 25000,
		})
		expect(readFileSync(join(dir, 'pla.stl')).length).toBeGreaterThan(0)
		expect(readFileSync(join(dir, 'petg.stl')).length).toBeGreaterThan(0)
	}, 30000)
})
