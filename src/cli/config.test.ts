import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadConfig } from './config'

const scratchDirs: string[] = []
async function scratch(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), 'tsculpt-config-'))
	scratchDirs.push(dir)
	return dir
}
afterEach(async () => {
	await Promise.all(scratchDirs.splice(0).map((d) => rm(d, { recursive: true, force: true })))
})

describe('loadConfig explicit file (-c)', () => {
	it('honours a nondefault filename exactly (json)', async () => {
		const dir = await scratch()
		await writeFile(
			join(dir, 'custom.json'),
			JSON.stringify({ defaultFormat: 'obj', port: '6123', defaultParams: { size: 7 } })
		)
		const cfg = await loadConfig(join(dir, 'custom.json'))
		expect(cfg.defaultFormat).toBe('obj')
		expect(cfg.port).toBe('6123')
		expect(cfg.defaultParams).toEqual({ size: 7 })
		// documented defaults still merged
		expect(cfg.host).toBe('localhost')
		expect(cfg.sculptDir).toBe('.')
	})

	it('loads paramAliases and rejects non-string alias targets (round-1 regression)', async () => {
		const dir = await scratch()
		const good = join(dir, 'aliases.json')
		await writeFile(good, JSON.stringify({ paramAliases: { 'Rod dia': 'Rod diameter' } }))
		const cfg = await loadConfig(good)
		expect(cfg.paramAliases).toEqual({ 'Rod dia': 'Rod diameter' })

		const bad = join(dir, 'bad-aliases.json')
		await writeFile(bad, JSON.stringify({ paramAliases: { 'Rod dia': 42 } }))
		await expect(loadConfig(bad)).rejects.toThrow(/paramAliases/)
	})

	it('keeps prototype-named and unsafe alias keys as own data properties', async () => {
		const dir = await scratch()
		const p = join(dir, 'proto-aliases.json')
		// Raw JSON so `__proto__` is an own data property rather than a literal
		// prototype setter.
		await writeFile(
			p,
			'{"paramAliases":{"toString":"Renamed","constructor":"Renamed","__proto__":"Renamed","prototype":"Renamed"}}'
		)
		const cfg = await loadConfig(p)
		const aliases = cfg.paramAliases!
		expect(Object.keys(aliases).sort()).toEqual([
			'__proto__',
			'constructor',
			'prototype',
			'toString',
		])
		expect(Object.prototype.hasOwnProperty.call(aliases, '__proto__')).toBe(true)
		for (const key of ['__proto__', 'constructor', 'prototype', 'toString']) {
			expect(Object.getOwnPropertyDescriptor(aliases, key)?.value).toBe('Renamed')
		}
		expect(Object.getPrototypeOf(aliases)).toBe(Object.prototype)
		expect(Object.prototype.hasOwnProperty.call({}, 'Renamed')).toBe(false)
	})

	it('resolves a relative explicit path against the cwd option', async () => {
		const dir = await scratch()
		await writeFile(join(dir, 'nested.json'), JSON.stringify({ port: '6124' }))
		const cfg = await loadConfig('nested.json', { cwd: dir })
		expect(cfg.port).toBe('6124')
	})

	it('throws for an explicit config that does not exist', async () => {
		const dir = await scratch()
		await expect(loadConfig(join(dir, 'missing.json'))).rejects.toThrow(/missing\.json/)
	})

	it('throws for a missing explicit path without a supported extension (no silent defaults)', async () => {
		const dir = await scratch()
		await expect(loadConfig(join(dir, 'missing-dir'))).rejects.toThrow(/missing-dir/)
		await expect(loadConfig(join(dir, 'config.yaml'))).rejects.toThrow(/config\.yaml/)
	})

	it('rejects an unsupported extension for an existing file', async () => {
		const dir = await scratch()
		const p = join(dir, 'notes.txt')
		await writeFile(p, 'not a config')
		await expect(loadConfig(p)).rejects.toThrow(/unsupported config extension/)
	})

	it('discovers a default-named config inside an explicit existing directory', async () => {
		const dir = await scratch()
		await writeFile(join(dir, 'tsculpt.config.json'), JSON.stringify({ port: '6125' }))
		const cfg = await loadConfig(dir)
		expect(cfg.port).toBe('6125')
	})

	it('does not reuse cached values for a later different config', async () => {
		const dir = await scratch()
		await writeFile(join(dir, 'a.json'), JSON.stringify({ port: '1111' }))
		await writeFile(join(dir, 'b.json'), JSON.stringify({ port: '2222' }))
		expect((await loadConfig(join(dir, 'a.json'))).port).toBe('1111')
		expect((await loadConfig(join(dir, 'b.json'))).port).toBe('2222')
		expect((await loadConfig(join(dir, 'a.json'))).port).toBe('1111')
	})
})

describe('loadConfig discovery (no explicit file)', () => {
	it('loads tsculpt.config.json from cwd', async () => {
		const dir = await scratch()
		await writeFile(join(dir, 'tsculpt.config.json'), JSON.stringify({ host: '127.0.0.1' }))
		const cfg = await loadConfig(dir)
		expect(cfg.host).toBe('127.0.0.1')
		expect(cfg.port).toBe('5573')
	})

	it('returns defaults when no config exists', async () => {
		const dir = await scratch()
		const cfg = await loadConfig(dir)
		expect(cfg).toEqual({ defaultFormat: 'stl', sculptDir: '.', port: '5573', host: 'localhost' })
	})

	it('prefers earlier discovery names (cjs over json, mjs over json)', async () => {
		const dir = await scratch()
		await writeFile(join(dir, 'tsculpt.config.json'), JSON.stringify({ host: 'json.invalid' }))
		await writeFile(join(dir, 'tsculpt.config.cjs'), "module.exports = { host: 'cjs.invalid' }\n")
		expect((await loadConfig(dir)).host).toBe('cjs.invalid')
		await rm(join(dir, 'tsculpt.config.cjs'))
		expect((await loadConfig(dir)).host).toBe('json.invalid')
		await writeFile(join(dir, 'tsculpt.config.mjs'), "export default { host: 'mjs.invalid' }\n")
		expect((await loadConfig(dir)).host).toBe('mjs.invalid')
	})
})

describe('loadConfig JS/CJS/TS evaluation', () => {
	it('evaluates .cjs via module.exports', async () => {
		const dir = await scratch()
		const p = join(dir, 'tsculpt.config.cjs')
		await writeFile(p, "module.exports = { defaultFormat: 'obj', port: '7001' }\n")
		const cfg = await loadConfig(p, { cwd: dir })
		expect(cfg.defaultFormat).toBe('obj')
		expect(cfg.port).toBe('7001')
	})

	it('resolves relative requires from the config directory (.cjs)', async () => {
		const dir = await scratch()
		await writeFile(join(dir, 'helper.cjs'), "module.exports = { port: '7006' }\n")
		const p = join(dir, 'custom.cjs')
		await writeFile(
			p,
			"const helper = require('./helper.cjs')\nmodule.exports = { port: helper.port }\n"
		)
		const cfg = await loadConfig(p, { cwd: dir })
		expect(cfg.port).toBe('7006')
	})

	it('supports a (sync or async) factory export (.cjs)', async () => {
		const dir = await scratch()
		const syncPath = join(dir, 'sync.cjs')
		await writeFile(syncPath, "module.exports = () => ({ port: '7007' })\n")
		expect((await loadConfig(syncPath, { cwd: dir })).port).toBe('7007')
		const asyncPath = join(dir, 'async.cjs')
		await writeFile(asyncPath, "module.exports = async () => ({ port: '7008' })\n")
		expect((await loadConfig(asyncPath, { cwd: dir })).port).toBe('7008')
	})

	it('evaluates .mjs default export', async () => {
		const dir = await scratch()
		const p = join(dir, 'custom.mjs')
		await writeFile(p, "export default { defaultFormat: 'amf', host: '0.0.0.0' }\n")
		const cfg = await loadConfig(p, { cwd: dir })
		expect(cfg.defaultFormat).toBe('amf')
		expect(cfg.host).toBe('0.0.0.0')
	})

	it('evaluates .mjs async factory and resolves relative imports', async () => {
		const dir = await scratch()
		await writeFile(join(dir, 'helper.mjs'), "export const port = '7009'\n")
		const p = join(dir, 'factory.mjs')
		await writeFile(
			p,
			"import { port } from './helper.mjs'\nexport default async () => ({ port })\n"
		)
		expect((await loadConfig(p, { cwd: dir })).port).toBe('7009')
	})

	it('evaluates .js as ESM when nearest package.json is type:module', async () => {
		const dir = await scratch()
		await writeFile(join(dir, 'package.json'), JSON.stringify({ type: 'module' }))
		const p = join(dir, 'custom.js')
		await writeFile(p, "export default { port: '7002' }\n")
		const cfg = await loadConfig(p, { cwd: dir })
		expect(cfg.port).toBe('7002')
	})

	it('evaluates .js as CJS (module.exports) when package is not type:module', async () => {
		const dir = await scratch()
		await writeFile(join(dir, 'package.json'), JSON.stringify({ name: 'fixture' }))
		const p = join(dir, 'custom.js')
		await writeFile(p, "module.exports = { port: '7004' }\n")
		const cfg = await loadConfig(p, { cwd: dir })
		expect(cfg.port).toBe('7004')
	})

	it('transpiles and evaluates .ts default export using typescript', async () => {
		const dir = await scratch()
		const p = join(dir, 'custom.ts')
		await writeFile(
			p,
			"import type { TsculptConfig } from './config-types'\nconst cfg: TsculptConfig = { defaultFormat: 'svg', defaultParams: { n: 3 } }\nexport default cfg\n"
		)
		const cfg = await loadConfig(p, { cwd: dir })
		expect(cfg.defaultFormat).toBe('svg')
		expect(cfg.defaultParams).toEqual({ n: 3 })
	})

	it('transpiles .mts as ESM', async () => {
		const dir = await scratch()
		const p = join(dir, 'custom.mts')
		await writeFile(p, "const cfg: { port: string } = { port: '7010' }\nexport default cfg\n")
		expect((await loadConfig(p, { cwd: dir })).port).toBe('7010')
	})

	it('transpiles .cts as CommonJS', async () => {
		const dir = await scratch()
		const p = join(dir, 'custom.cts')
		await writeFile(p, "const cfg: { port: string } = { port: '7011' }\nexport default cfg\n")
		expect((await loadConfig(p, { cwd: dir })).port).toBe('7011')
	})

	it('transpiles and resolves a relative runtime import from a TS config', async () => {
		const dir = await scratch()
		await writeFile(join(dir, 'helper.mjs'), "export const port = '7012'\n")
		const p = join(dir, 'imported.ts')
		await writeFile(p, "import { port } from './helper.mjs'\nexport default { port }\n")
		expect((await loadConfig(p, { cwd: dir })).port).toBe('7012')
	})

	it('supports async default export (TS)', async () => {
		const dir = await scratch()
		const p = join(dir, 'async.ts')
		await writeFile(p, "export default async () => ({ port: '7003' })\n")
		const cfg = await loadConfig(p, { cwd: dir })
		expect(cfg.port).toBe('7003')
	})

	it('leaves no temp module behind beside the config', async () => {
		const dir = await scratch()
		const tsPath = join(dir, 'tsculpt.config.ts')
		await writeFile(tsPath, "export default { port: '7013' }\n")
		const sentinel = '// user-owned sentinel - must survive\n'
		await writeFile(`${tsPath}.temp.mjs`, sentinel)
		expect((await loadConfig(dir)).port).toBe('7013')
		expect(await readFile(`${tsPath}.temp.mjs`, 'utf-8')).toBe(sentinel)
		await writeFile(join(dir, 'other.cts'), "export default { port: '7014' }\n")
		expect((await loadConfig(join(dir, 'other.cts'), { cwd: dir })).port).toBe('7014')
		const leftovers = (await readdir(dir)).filter((name) => name.includes('.temp.'))
		expect(leftovers).toEqual(['tsculpt.config.ts.temp.mjs'])
	})
})

describe('loadConfig validation & errors', () => {
	it('rejects invalid defaultFormat', async () => {
		const dir = await scratch()
		const p = join(dir, 'bad.json')
		await writeFile(p, JSON.stringify({ defaultFormat: 'png' }))
		await expect(loadConfig(p, { cwd: dir })).rejects.toThrow(/defaultFormat/)
	})

	it('rejects non-object config', async () => {
		const dir = await scratch()
		const p = join(dir, 'arr.json')
		await writeFile(p, '[1,2]')
		await expect(loadConfig(p, { cwd: dir })).rejects.toThrow(/expected a config object/)
	})

	it('rejects wrong types (port number, host number, defaultParams array)', async () => {
		const dir = await scratch()
		const p1 = join(dir, 'p.json')
		await writeFile(p1, JSON.stringify({ port: 123 }))
		await expect(loadConfig(p1, { cwd: dir })).rejects.toThrow(/port/)
		const p2 = join(dir, 'q.json')
		await writeFile(p2, JSON.stringify({ defaultParams: [] }))
		await expect(loadConfig(p2, { cwd: dir })).rejects.toThrow(/defaultParams/)
		const p3 = join(dir, 'r.json')
		await writeFile(p3, JSON.stringify({ host: 8080 }))
		await expect(loadConfig(p3, { cwd: dir })).rejects.toThrow(/host/)
	})

	it('ignores unknown keys with a warning and still loads', async () => {
		const dir = await scratch()
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
		try {
			const p = join(dir, 'example.json')
			await writeFile(p, JSON.stringify({ $schema: './schema.json', port: '7100' }))
			const cfg = await loadConfig(p, { cwd: dir })
			expect(cfg.port).toBe('7100')
			expect(warn).toHaveBeenCalledWith(expect.stringMatching(/unknown key\(s\): \$schema/))
		} finally {
			warn.mockRestore()
		}
	})

	it('reports JS evaluation failures (does not silently fall back to defaults)', async () => {
		const dir = await scratch()
		const p = join(dir, 'boom.mjs')
		await writeFile(p, "throw new Error('boom-config')\n")
		await expect(loadConfig(p, { cwd: dir })).rejects.toThrow(/boom-config|boom\.mjs/)
	})

	it('reports throwing config factories against the config path', async () => {
		const dir = await scratch()
		const p = join(dir, 'factory-boom.mjs')
		await writeFile(p, "export default () => {\n\tthrow new Error('factory-boom')\n}\n")
		await expect(loadConfig(p, { cwd: dir })).rejects.toThrow(
			/factory-boom\.mjs[\s\S]*factory-boom/
		)
	})

	it('reports TS evaluation failures against the config path, not the temp module', async () => {
		const dir = await scratch()
		const p = join(dir, 'boom.ts')
		await writeFile(p, "throw new Error('boom-ts')\n")
		let message = ''
		try {
			await loadConfig(p, { cwd: dir })
		} catch (error) {
			message = (error as Error).message
		}
		expect(message).toContain('boom.ts')
		expect(message).toContain('boom-ts')
		expect(message).not.toContain('.temp.mjs')
	})

	it('reports invalid JSON', async () => {
		const dir = await scratch()
		const p = join(dir, 'broken.json')
		await writeFile(p, '{not json')
		await expect(loadConfig(p, { cwd: dir })).rejects.toThrow(/broken\.json/)
	})
})

describe('loadConfig cache keying', () => {
	it('re-reads a file whose contents changed (no stale cache on mtime/size change)', async () => {
		const dir = await scratch()
		const p = join(dir, 'tsculpt.config.json')
		await writeFile(p, JSON.stringify({ port: '8001' }))
		expect((await loadConfig(dir)).port).toBe('8001')
		await writeFile(p, JSON.stringify({ port: '8002', host: 'example.invalid' }))
		const cfg = await loadConfig(dir)
		expect(cfg.port).toBe('8002')
		expect(cfg.host).toBe('example.invalid')
	})

	it('keeps discovery caches isolated per directory', async () => {
		const dirA = await scratch()
		const dirB = await scratch()
		await writeFile(join(dirA, 'tsculpt.config.json'), JSON.stringify({ port: '8101' }))
		await writeFile(join(dirB, 'tsculpt.config.json'), JSON.stringify({ port: '8102' }))
		expect((await loadConfig(dirA)).port).toBe('8101')
		expect((await loadConfig(dirB)).port).toBe('8102')
		expect((await loadConfig(dirA)).port).toBe('8101')
		const empty = await scratch()
		expect((await loadConfig(empty)).port).toBe('5573')
	})
})
