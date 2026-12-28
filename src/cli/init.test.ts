import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	rmSync,
	writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { loadConfig } from './config'
import { createProject, initProject, packageNameForDirectory } from './init'

const scratchDirs: string[] = []
function scratch(pkg?: Record<string, unknown> | string): string {
	const dir = mkdtempSync(join(tmpdir(), 'tsculpt-init-'))
	scratchDirs.push(dir)
	if (pkg !== undefined) {
		writeFileSync(
			join(dir, 'package.json'),
			typeof pkg === 'string' ? pkg : JSON.stringify(pkg, null, 2)
		)
	}
	return dir
}
afterEach(() => {
	for (const dir of scratchDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** Fake installer: records the call and simulates a populated node_modules/tsculpt. */
function stubInstaller(calls: string[]): (cwd: string) => void {
	return (cwd) => {
		calls.push(cwd)
		const installed = join(cwd, 'node_modules', 'tsculpt')
		mkdirSync(installed, { recursive: true })
		writeFileSync(
			join(installed, 'package.json'),
			JSON.stringify({ name: 'tsculpt', version: '0.1.0' })
		)
	}
}

const readPkg = (dir: string): Record<string, any> =>
	JSON.parse(readFileSync(join(dir, 'package.json'), 'utf-8'))

describe('initProject', () => {
	it('scaffolds config, tsconfig, starter sculpt, gitignore, dev script, dependency and skills', async () => {
		const dir = scratch({ name: 'my-part', private: true })
		const calls: string[] = []
		const result = await initProject({ cwd: dir, runInstall: stubInstaller(calls) })

		expect(calls).toEqual([dir])
		const pkg = readPkg(dir)
		expect(pkg.scripts.dev).toBe('tsculpt dev')
		expect(pkg.dependencies.tsculpt).toMatch(/^\^\d+\.\d+\.\d+/)
		expect(existsSync(join(dir, 'tsculpt.config.json'))).toBe(true)
		expect(await loadConfig(dir)).toMatchObject({ defaultFormat: 'stl', sculptDir: 'src' })
		expect(existsSync(join(dir, 'tsconfig.json'))).toBe(true)
		expect(readFileSync(join(dir, 'src', 'model.sculpt.ts'), 'utf-8')).toContain("from 'tsculpt'")
		expect(readFileSync(join(dir, 'tsconfig.json'), 'utf-8')).toContain('src/**/*.ts')
		expect(readFileSync(join(dir, '.gitignore'), 'utf-8')).toContain('node_modules/')
		expect(readdirSync(join(dir, '.agents', 'skills'))).toHaveLength(8)
		expect(result.nextSteps).toContain('npm run dev')
	})

	it('is idempotent and preserves user edits on a second run', async () => {
		const dir = scratch({ name: 'my-part' })
		const firstCalls: string[] = []
		await initProject({ cwd: dir, runInstall: stubInstaller(firstCalls) })
		writeFileSync(join(dir, 'src', 'model.sculpt.ts'), '// custom sculpt\n')
		writeFileSync(join(dir, 'tsconfig.json'), '{"custom":true}\n')
		writeFileSync(
			join(dir, 'tsculpt.config.json'),
			JSON.stringify({ defaultFormat: 'obj', port: '9999' })
		)

		const secondCalls: string[] = []
		const second = await initProject({ cwd: dir, runInstall: stubInstaller(secondCalls) })

		expect(secondCalls).toEqual([])
		expect(second.actions.find((a) => a.item === 'node_modules/tsculpt')?.status).toBe(
			'already-installed'
		)
		expect(readFileSync(join(dir, 'src', 'model.sculpt.ts'), 'utf-8')).toBe('// custom sculpt\n')
		expect(readFileSync(join(dir, 'tsconfig.json'), 'utf-8')).toBe('{"custom":true}\n')
		expect((await loadConfig(dir)).defaultFormat).toBe('obj')
		expect(readFileSync(join(dir, '.gitignore'), 'utf-8').match(/node_modules/g)).toHaveLength(1)
		expect(second.actions.find((a) => a.item.startsWith('skills'))?.status).toBe('skipped')
	})

	it('keeps an existing dev script and existing tsculpt dependency', async () => {
		const dir = scratch({
			name: 'web-app',
			scripts: { dev: 'vite' },
			dependencies: { tsculpt: 'file:../tsculpt' },
		})
		const installed = join(dir, 'node_modules', 'tsculpt')
		mkdirSync(installed, { recursive: true })
		writeFileSync(join(installed, 'package.json'), '{"name":"tsculpt","version":"0.1.0"}')

		const calls: string[] = []
		const result = await initProject({ cwd: dir, runInstall: stubInstaller(calls) })

		expect(calls).toEqual([])
		const pkg = readPkg(dir)
		expect(pkg.scripts.dev).toBe('vite')
		expect(result.nextSteps).toEqual(['npx tsculpt dev'])
		expect(pkg.dependencies.tsculpt).toBe('file:../tsculpt')
		expect(result.actions.find((a) => a.item === 'dev script')?.status).toBe('skipped')
		expect(result.actions.find((a) => a.item === 'tsculpt dependency')?.status).toBe('skipped')
		expect(result.actions.find((a) => a.item === 'node_modules/tsculpt')?.status).toBe(
			'already-installed'
		)
	})

	it('installs when tsculpt is listed but not present in node_modules', async () => {
		const dir = scratch({ name: 'app', dependencies: { tsculpt: '^0.1.0' } })
		const calls: string[] = []
		await initProject({ cwd: dir, runInstall: stubInstaller(calls) })
		expect(calls).toEqual([dir])
	})

	it('skips the npm installer with skipInstall but still records the dependency', async () => {
		const dir = scratch({ name: 'app' })
		const calls: string[] = []
		const result = await initProject({
			cwd: dir,
			skipInstall: true,
			runInstall: stubInstaller(calls),
		})
		expect(calls).toEqual([])
		expect(readPkg(dir).dependencies.tsculpt).toMatch(/^\^/)
		expect(result.actions.find((a) => a.item === 'npm install')?.status).toBe('skipped')
		expect(result.nextSteps).toEqual(['npm install', 'npm run dev'])
	})

	it('uses a custom dependency specifier when provided', async () => {
		const dir = scratch({ name: 'app' })
		await initProject({ cwd: dir, skipInstall: true, skills: false, dependency: 'file:../tsculpt' })
		expect(readPkg(dir).dependencies.tsculpt).toBe('file:../tsculpt')
	})

	it('preserves existing package.json indentation when rewriting it', async () => {
		const dir = scratch('{\n  "name": "spaced",\n  "private": true\n}\n')
		await initProject({ cwd: dir, skipInstall: true, skills: false })
		const text = readFileSync(join(dir, 'package.json'), 'utf-8')
		expect(text).toContain('\n  "name": "spaced"')
		expect(readPkg(dir).scripts.dev).toBe('tsculpt dev')
	})

	it('does not create a starter sculpt when sculpt files already exist', async () => {
		const dir = scratch({ name: 'app' })
		mkdirSync(join(dir, 'src'), { recursive: true })
		writeFileSync(join(dir, 'src', 'part.sculpt.ts'), '// existing\n')
		const result = await initProject({ cwd: dir, skipInstall: true, skills: false })
		expect(existsSync(join(dir, 'src', 'model.sculpt.ts'))).toBe(false)
		expect(result.actions.find((a) => a.item === 'src/model.sculpt.ts')?.status).toBe('skipped')
	})

	it('also detects former .tsculpt.ts files anywhere in the project', async () => {
		const dir = scratch({ name: 'app' })
		writeFileSync(join(dir, 'part.tsculpt.ts'), '// existing\n')
		await initProject({ cwd: dir, skipInstall: true, skills: false })
		expect(existsSync(join(dir, 'src', 'model.sculpt.ts'))).toBe(false)
	})

	it('appends missing gitignore entries once and keeps existing ones', async () => {
		const dir = scratch({ name: 'app' })
		writeFileSync(join(dir, '.gitignore'), 'dist\nnode_modules')
		await initProject({ cwd: dir, skipInstall: true, skills: false })
		const gitignore = readFileSync(join(dir, '.gitignore'), 'utf-8')
		expect(gitignore).toBe('dist\nnode_modules\noutput/\n')
		await initProject({ cwd: dir, skipInstall: true, skills: false })
		expect(readFileSync(join(dir, '.gitignore'), 'utf-8')).toBe(gitignore)
	})

	it('installs skills into a custom directory and can be disabled', async () => {
		const dir = scratch({ name: 'app' })
		await initProject({ cwd: dir, skipInstall: true, skillsDir: '.claude/skills' })
		expect(readdirSync(join(dir, '.claude', 'skills'))).toHaveLength(8)
		expect(existsSync(join(dir, '.agents'))).toBe(false)

		const noSkills = scratch({ name: 'app' })
		const result = await initProject({ cwd: noSkills, skipInstall: true, skills: false })
		expect(existsSync(join(noSkills, '.agents'))).toBe(false)
		expect(result.actions.find((a) => a.item === 'skills')?.detail).toBe('disabled')
	})

	it('initializes a missing package.json even when dependency installation is skipped', async () => {
		const dir = scratch()
		const result = await initProject({ cwd: dir, skipInstall: true })
		expect(result.actions).toContainEqual({
			item: 'package.json',
			status: 'created',
			detail: 'npm init -y',
		})
		expect(readPkg(dir)).toMatchObject({
			dependencies: { tsculpt: expect.any(String) },
			scripts: { dev: 'tsculpt dev' },
		})
	})

	it('reports invalid package.json', async () => {
		const dir = scratch('{not json')
		await expect(initProject({ cwd: dir })).rejects.toThrow(/Failed to parse/)
	})

	it('skips dependency setup when run inside the tsculpt package', async () => {
		const dir = scratch({ name: 'tsculpt' })
		const calls: string[] = []
		const result = await initProject({ cwd: dir, runInstall: stubInstaller(calls) })
		expect(calls).toEqual([])
		expect(readPkg(dir).dependencies).toBeUndefined()
		expect(result.actions.find((a) => a.item === 'tsculpt dependency')?.status).toBe('skipped')
	})
})

describe('createProject', () => {
	it('creates the directory, package.json and initializes it', async () => {
		const base = scratch()
		const calls: string[] = []
		const result = await createProject('My Part', { cwd: base, runInstall: stubInstaller(calls) })

		expect(result.directory).toBe(join(base, 'My Part'))
		expect(calls).toEqual([result.directory])
		const pkg = readPkg(result.directory)
		expect(pkg).toMatchObject({ name: 'my-part', version: '0.1.0', private: true, type: 'module' })
		expect(pkg.scripts.dev).toBe('tsculpt dev')
		expect(pkg.dependencies.tsculpt).toMatch(/^\^/)
		expect(existsSync(join(result.directory, 'tsculpt.config.json'))).toBe(true)
		expect(existsSync(join(result.directory, 'src', 'model.sculpt.ts'))).toBe(true)
		expect(readdirSync(join(result.directory, '.agents', 'skills'))).toHaveLength(8)
		expect(result.nextSteps).toContain('npm run dev')
	})

	it('accepts an existing empty directory', async () => {
		const base = scratch()
		mkdirSync(join(base, 'empty'))
		const result = await createProject('empty', {
			cwd: base,
			skipInstall: true,
			skills: false,
		})
		expect(readPkg(result.directory)).toMatchObject({ name: 'empty', type: 'module' })
	})

	it('rejects a non-empty directory and a non-directory path', async () => {
		const base = scratch()
		mkdirSync(join(base, 'taken'))
		writeFileSync(join(base, 'taken', 'file.txt'), 'x')
		await expect(createProject('taken', { cwd: base })).rejects.toThrow(/not empty/)
		writeFileSync(join(base, 'afile'), 'x')
		await expect(createProject('afile', { cwd: base })).rejects.toThrow(/not a directory/)
	})

	it('sanitizes directory names into package names', () => {
		expect(packageNameForDirectory('/tmp/My Part!')).toBe('my-part')
		expect(packageNameForDirectory('/tmp/___')).toBe('tsculpt-project')
	})
})
