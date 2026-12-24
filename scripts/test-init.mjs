// Packaged-CLI test for the `init` and `create` commands.
//
// Installs the tarball in a scratch consumer, scaffolds projects, and
// exports a nested model through the installed CLI and browser viewer.
import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import {
	existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { chromium } from '@playwright/test'

const repoRoot = join(import.meta.dirname, '..')
const cwd = mkdtempSync(join(tmpdir(), 'tsculpt-init-'))
const run = (bin, args, opts = {}) =>
	execFileSync(bin, args, { cwd, encoding: 'utf8', stdio: 'pipe', timeout: 300_000, ...opts })
const cli = (...args) => {
	const result = spawnSync(join(cwd, 'node_modules/.bin/tsculpt'), args, {
		cwd,
		encoding: 'utf8',
		timeout: 300_000,
	})
	return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' }
}
const read = (file) => readFileSync(join(cwd, file), 'utf8')
const readJson = (file) => JSON.parse(read(file))

async function checkPackagedViewer() {
	const browser = await chromium.launch()
	const bin = join(cwd, 'node_modules/.bin/tsculpt')
	const server = spawn(bin, ['dev', '--host', '127.0.0.1', '--port', '0'], {
		cwd,
		env: { ...process.env, NO_COLOR: '1' },
		stdio: ['ignore', 'pipe', 'inherit'],
	})
	const closed = once(server, 'close')
	const timeout = setTimeout(() => server.kill(), 90_000)
	try {
		const lines = createInterface({ input: server.stdout })
		let url
		for await (const line of lines) {
			url = line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0]
			if (url) break
		}
		assert.ok(url, 'packaged dev server started')
		const page = await browser.newPage()
		page.setDefaultTimeout(30_000)
		for (const asset of [
			'clipper2z.wasm',
			'ts-csg-wasm/ts_csg_bg.wasm',
			'ts-math-wasm/ts_math_bg.wasm',
			'ts-extrude-wasm/ts_extrude_bg.wasm',
		]) {
			const response = await page.request.get(url + '/' + asset)
			assert.ok(response.ok() && WebAssembly.validate(await response.body()), asset)
		}
		const errors = []
		page.on('pageerror', (error) => errors.push(error.message))
		await page.goto(url)
		await page.getByRole('link', { name: 'model' }).waitFor()
		mkdirSync(join(cwd, 'src/nested'))
		writeFileSync(join(cwd, 'src/nested/part.tsculpt.ts'), read('src/model.tsculpt.ts'))
		const folder = page.locator('[aria-expanded="false"]').filter({ hasText: 'nested' })
		await folder.getByRole('button').click()
		await page.getByRole('link', { name: 'part' }).click()
		await page.waitForSelector('canvas')
		await page.getByText('Export', { exact: true }).first().click()
		await page.getByText('Export STL', { exact: true }).click()
		const [download] = await Promise.all([
			page.waitForEvent('download'),
			page.getByRole('button', { name: 'Export' }).last().click(),
		])
		const mesh = readFileSync(await download.path())
		assert.equal(mesh.readUInt32LE(80), 12, 'starter box exports twelve triangles')
		assert.deepEqual(errors, [])
	} finally {
		clearTimeout(timeout)
		server.kill()
		await browser.close()
		await closed
	}
}

try {
	const archive = execFileSync('npm', ['pack', '--silent', '--pack-destination', cwd], {
		cwd: repoRoot,
		encoding: 'utf8',
		timeout: 300_000,
	}).trim()
	writeFileSync(
		join(cwd, 'package.json'),
		JSON.stringify({ name: 'scratch-init', private: true }, null, 2)
	)
	run('npm', ['install', '--no-audit', '--no-fund', '--prefer-offline', './' + archive])

	// The commands are registered and documented in --help.
	const help = cli('--help')
	assert.equal(help.status, 0, help.stderr)
	assert.match(help.stdout, /\binit\b/)
	assert.match(help.stdout, /\bcreate\b/)

	// init in an existing package: dependency already installed from the tarball,
	// so no registry access is needed.
	const init = cli('init')
	assert.equal(init.status, 0, init.stdout + init.stderr)
	const pkg = readJson('package.json')
	assert.equal(pkg.scripts.dev, 'tsculpt dev')
	assert.ok(pkg.dependencies.tsculpt, 'tsculpt dependency present')
	assert.equal(readJson('tsculpt.config.json').defaultFormat, 'stl')
	assert.ok(existsSync(join(cwd, 'tsconfig.json')))
	assert.ok(existsSync(join(cwd, 'src/model.tsculpt.ts')))
	assert.ok(read('.gitignore').includes('node_modules/'))
	assert.equal(readdirSync(join(cwd, '.agents/skills')).length, 8)

	// The starter sculpt compiles through the packaged CLI.
	const compiled = cli('compile', 'src/model.tsculpt.ts', '-o', 'model.stl')
	assert.equal(compiled.status, 0, compiled.stdout + compiled.stderr)
	assert.ok(readFileSync(join(cwd, 'model.stl')).length > 84, 'starter STL is nonempty')

	await checkPackagedViewer()

	// A second init keeps user edits and does not duplicate package/gitignore entries.
	writeFileSync(join(cwd, 'src/model.tsculpt.ts'), '// custom sculpt\n')
	const second = cli('init')
	assert.equal(second.status, 0, second.stdout + second.stderr)
	assert.equal(read('src/model.tsculpt.ts'), '// custom sculpt\n')
	assert.equal(read('.gitignore').match(/node_modules/g).length, 1)

	// create scaffolds a new project (skip npm install: no registry access here).
	const created = cli('create', 'new-part', '--no-install')
	assert.equal(created.status, 0, created.stdout + created.stderr)
	const createdPkg = readJson('new-part/package.json')
	assert.equal(createdPkg.name, 'new-part')
	assert.equal(createdPkg.type, 'module')
	assert.equal(createdPkg.private, true)
	assert.equal(createdPkg.scripts.dev, 'tsculpt dev')
	assert.ok(createdPkg.dependencies.tsculpt)
	assert.equal(readJson('new-part/tsculpt.config.json').sculptDir, 'src')
	assert.ok(existsSync(join(cwd, 'new-part/src/model.tsculpt.ts')))
	assert.equal(readdirSync(join(cwd, 'new-part/.agents/skills')).length, 8)

	// create refuses a non-empty target.
	const rejected = cli('create', 'new-part', '--no-install')
	assert.notEqual(rejected.status, 0)
	assert.match(rejected.stdout + rejected.stderr, /not empty/)

	// create supports custom skills directories and disabling skills.
	const claude = cli('create', 'for-claude', '--no-install', '--skills-dir', '.claude/skills')
	assert.equal(claude.status, 0, claude.stdout + claude.stderr)
	assert.equal(readdirSync(join(cwd, 'for-claude/.claude/skills')).length, 8)
	assert.ok(!existsSync(join(cwd, 'for-claude/.agents')))
	const bare = cli('create', 'no-skills', '--no-install', '--no-skills')
	assert.equal(bare.status, 0, bare.stdout + bare.stderr)
	assert.ok(!existsSync(join(cwd, 'no-skills/.agents')))

	console.log('init/create verified from', archive)
} finally {
	rmSync(cwd, { recursive: true, force: true })
}
