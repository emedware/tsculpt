import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const cwd = mkdtempSync(join(tmpdir(), 'tsculpt-skills-'))
const run = (bin, ...args) => execFileSync(bin, args, { cwd, encoding: 'utf8', stdio: 'pipe' })
const cli = (...args) => run(join(cwd, 'node_modules/.bin/tsculpt'), ...args)
const read = (file) => readFileSync(join(cwd, file), 'utf8')
const write = (file, data) => writeFileSync(join(cwd, file), data)

try {
	const archive = execFileSync('npm', ['pack', '--silent', '--pack-destination', cwd], {
		encoding: 'utf8',
	}).trim()
	write('package.json', '{"private":true,"type":"commonjs"}')
	run('npm', 'install', '--no-audit', '--no-fund', '--prefer-offline', './' + archive)
	cli('skills', 'install')
	const root = '.agents/skills'
	const names = readdirSync(join(cwd, root))
	assert.equal(names.length, 8)
	const referencePath = 'tsculpt-modeling/api-reference.md'
	const reference = read(root + '/' + referencePath)
	assert.equal(reference, read('node_modules/tsculpt/dist/api-reference.md'))
	for (const name of ['loftSolid', 'HoleSpec', 'Mesh', 'Contour', 'withGlobals', 'register']) {
		assert.ok(reference.includes(`### ${name}\n`), name)
	}
	assert.match(reference, /rotateX\(angle: number\)/)
	for (const name of names) {
		const example = read(root + '/' + name + '/SKILL.md').match(/```ts\n([\s\S]+?)\n```/)
		assert.ok(example, name)
		write(name + '.sculpt.ts', example[1])
		cli('compile', name + '.sculpt.ts', '-o', name + '.stl')
		assert.ok(readFileSync(join(cwd, name + '.stl')).length > 84)
	}
	const checker = root + '/tsculpt-validation/scripts/check-stl.mjs'
	const stats = JSON.parse(
		run(process.execPath, checker, 'tsculpt-validation.stl', '20', '10', '4')
	)
	assert.ok(Math.abs(stats.volume - 800) < 0.01)
	assert.throws(() => run(process.execPath, checker, 'tsculpt-validation.stl', '30', '10', '4'))
	cli(
		'compile',
		'tsculpt-export.sculpt.ts',
		'-e',
		'small',
		'--params',
		'{"Radius":4}',
		'-o',
		'small.stl'
	)
	run(process.execPath, checker, 'small.stl', '8', '8', '8')
	cli('skills', 'install', '--dir', '.claude/skills')
	assert.equal(read('.claude/skills/' + referencePath), reference)
	const path = '.claude/skills/tsculpt-modeling/SKILL.md'
	const original = read(path)
	write(path, 'local edits')
	cli('skills', 'install', '--dir', '.claude/skills')
	assert.equal(read(path), 'local edits')
	cli('skills', 'install', '--dir', '.claude/skills', '--force')
	assert.equal(read(path), original)
	console.log('Installed and compiled all eight skills from', archive)
} finally {
	rmSync(cwd, { recursive: true, force: true })
}
