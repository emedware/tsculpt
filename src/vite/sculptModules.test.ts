import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import sculptModulesPlugin, { VIRTUAL_SCULPT_MODULES_ID } from './sculptModules'

const scratchDirs: string[] = []
afterEach(() => {
	for (const dir of scratchDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('sculptModulesPlugin', () => {
	it('lists .sculpt.ts and former .tsculpt.ts files recursively with their extensions', () => {
		const dir = mkdtempSync(join(tmpdir(), 'tsculpt-modules-'))
		scratchDirs.push(dir)
		mkdirSync(join(dir, 'nested'), { recursive: true })
		writeFileSync(join(dir, 'a.sculpt.ts'), 'export default () => {}\n')
		writeFileSync(join(dir, 'nested', 'b.tsculpt.ts'), 'export default () => {}\n')
		writeFileSync(join(dir, 'nested', 'helper.ts'), 'export {}\n')

		const plugin = sculptModulesPlugin(dir)
		const resolved = (plugin.resolveId as (id: string) => string)(VIRTUAL_SCULPT_MODULES_ID)
		const code = (plugin.load as (id: string) => string)(resolved)

		expect(code).toContain('"/a.sculpt.ts"')
		expect(code).toContain('"/nested/b.tsculpt.ts"')
		expect(code).not.toContain('helper')
	})
})
