// check:demos — evaluate every press demo in Node at its declared defaults
// and at each parameter's declared limits, with the same metadata injection
// and runtime registration the site uses. A failure names the demo and case.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as esbuild from 'esbuild'
import {
	aliasPlugin,
	metadataOf,
	numericDeclarationProblem,
	transpile,
	withMetadata,
} from './demo-shared.mjs'

const pressDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const rootDir = resolve(pressDir, '..')
const demosDir = join(pressDir, 'demos')
// Two levels below the repo root, like src/algorithms and dist/cli, so the
// wasm helpers' ../../public/... relative reads resolve to root/public.
const workDir = join(pressDir, '.cache-check')
mkdirSync(workDir, { recursive: true })

const failures = []
// This demo deliberately rejects its hard maximum to demonstrate Status errors.
// Match the exact case and error; an unexpected success must also fail the check.
const expectedErrors = {
	diagnostics: { 'Width=max': 'diagnostics demo: Width reached the hard maximum' },
}
const only = process.argv[2]
for (const file of readdirSync(demosDir)
	.filter((f) => f.endsWith('.sculpt.ts') && (!only || f.replace(/\.sculpt\.ts$/, '') === only))
	.sort()) {
	const name = file.replace(/\.sculpt\.ts$/, '')
	try {
		await checkDemo(name, join(demosDir, file))
		console.log(`check:demos: ${name} ok`)
	} catch (error) {
		failures.push(`${name}: ${error instanceof Error ? error.message : String(error)}`)
	}
}
if (failures.length) {
	console.error('check:demos FAILED:')
	for (const failure of failures) console.error(`  ${failure}`)
	process.exit(1)
}
console.log('check:demos: all demos evaluated at defaults and limits')

async function checkDemo(name, demoPath) {
	const source = readFileSync(demoPath, 'utf8')
	const transformed = await withMetadata(source, demoPath)
	const metadata = metadataOf(transformed)
	writeFileSync(join(workDir, `${name}.sculpt.mjs`), transpile(transformed))

	const params = metadata.default ?? {}
	for (const [param, meta] of Object.entries(params)) {
		if (!param) throw new Error('parameter with empty label')
		const problem = numericDeclarationProblem(meta)
		if (problem) throw new Error(`invalid declaration for parameter "${param}": ${problem}`)
	}
	const defaults = Object.fromEntries(Object.entries(params).map(([k, v]) => [k, v.default]))
	const cases = [{ label: 'defaults', params: defaults }]
	for (const [param, meta] of Object.entries(params)) {
		if ((meta.type === 'Decimal' || meta.type === 'Integer') && Array.isArray(meta.args)) {
			const [min, max] = meta.args
			if (typeof min === 'number')
				cases.push({ label: `${param}=min`, params: { ...defaults, [param]: min } })
			if (typeof max === 'number')
				cases.push({ label: `${param}=max`, params: { ...defaults, [param]: max } })
		}
	}
	writeFileSync(join(workDir, 'cases.json'), JSON.stringify(cases))

	const runner = `
import { readFileSync } from 'node:fs'
import { algorithmModules } from ${JSON.stringify(join(rootDir, 'src/algorithms/registry.ts'))}
import { registerRuntimeAlgorithms } from ${JSON.stringify(join(rootDir, 'src/core/ts/algorithmOrder.ts'))}
import { defaultGlobals, withGlobals } from ${JSON.stringify(join(rootDir, 'src/core/globals.ts'))}
import { withDiagnostics, withModuleInitialization } from ${JSON.stringify(join(rootDir, 'src/core/diagnostics.ts'))}
import { resolveComputable } from ${JSON.stringify(join(rootDir, 'src/core/ts/async.ts'))}
import { parameterizedExports } from ${JSON.stringify(join(rootDir, 'src/meta.ts'))}
import { reconstructParameterArguments } from ${JSON.stringify(join(rootDir, 'src/core/types/parameters.ts'))}
registerRuntimeAlgorithms(algorithmModules)
const demo = await withDiagnostics(async (scope) =>
	scope.withGlobals(async () => {
		const demoRaw = await withModuleInitialization(() => import('./${name}.sculpt.mjs'))
		return parameterizedExports(demoRaw)
	}, { ...defaultGlobals })
).then((outcome) => outcome.value)
const fn = demo.default
if (typeof fn !== 'function') throw new Error('demo has no default export function')
const expectedErrors = ${JSON.stringify(expectedErrors[name] ?? {})}
const cases = JSON.parse(readFileSync(new URL('./cases.json', import.meta.url), 'utf8'))
for (const c of cases) {
	try {
		const mesh = await withGlobals(async () => resolveComputable(await fn(fn.paramBindings?.length ? reconstructParameterArguments(fn.paramBindings, c.params) : c.params)), { ...defaultGlobals })
		const faces = mesh?.faces?.length ?? 0
		if (!mesh || !faces) throw new Error('demo produced no faces')
		const { isWatertight, signedVolume } = mesh.analyze()
		if (isWatertight && signedVolume < 0) {
			throw new Error('closed mesh has inward-facing winding')
		}
		if (expectedErrors[c.label]) throw new Error('Expected demo error was not raised: ' + expectedErrors[c.label])
		console.log('CASE-OK ' + c.label + ' faces=' + faces)
	} catch (error) {
		if (expectedErrors[c.label] && error instanceof Error && error.message === expectedErrors[c.label]) {
			console.log('CASE-OK ' + c.label + ' expected error: ' + error.message)
			continue
		}
		console.error('CASE-FAIL ' + c.label + ': ' + (error instanceof Error ? error.message : String(error)))
		process.exitCode = 1
	}
}
`
	writeFileSync(join(workDir, 'runner.ts'), runner)
	const bundle = join(workDir, `${name}.check.mjs`)
	await esbuild.build({
		entryPoints: [join(workDir, 'runner.ts')],
		bundle: true,
		format: 'esm',
		platform: 'node',
		target: 'es2022',
		external: ['node:*'],
		plugins: [aliasPlugin(rootDir)],
		outfile: bundle,
		logLevel: 'warning',
	})
	try {
		const out = execFileSync(process.execPath, [bundle], { encoding: 'utf8', timeout: 180_000 })
		for (const line of out.trim().split('\n'))
			if (line.startsWith('CASE-OK')) console.log(`  ${name}: ${line}`)
	} catch (error) {
		const stdout = error.stdout?.toString() ?? ''
		const stderr = error.stderr?.toString() ?? ''
		const bad = [...stdout.split('\n'), ...stderr.split('\n')].filter((l) =>
			l.includes('CASE-FAIL')
		)
		const tail = [...stdout.split('\n'), ...stderr.split('\n')].filter((l) => l.trim()).slice(-3)
		throw new Error(bad.length ? bad.join('; ') : tail.join(' | ') || String(error))
	}
	if (!existsSync(join(workDir, 'cases.json'))) throw new Error('runner did not run')
}
