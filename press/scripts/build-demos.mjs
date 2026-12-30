// Build-time demo pipeline (see openspec change add-press-documentation).
// For each press/demos/*.sculpt.ts: append parameter metadata with the same
// Vite plugin the dev viewer uses, transpile like the CLI compiler, then
// bundle with esbuild (code splitting) into a versioned, gitignored asset
// directory under press/public/demos/. Writes press/demos.gen.json.
import { createHash } from 'node:crypto'
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	rmSync,
	statSync,
	writeFileSync,
} from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as esbuild from 'esbuild'
import { aliasPlugin, metadataOf, transpile, withMetadata } from './demo-shared.mjs'

const pressDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const rootDir = resolve(pressDir, '..')
const demosDir = join(pressDir, 'demos')
const srcDir = join(pressDir, '.vitepress', 'cache', 'demo-src')
const rootPkg = JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf8'))

const demoFiles = readdirSync(demosDir)
	.filter((f) => f.endsWith('.sculpt.ts'))
	.sort()
if (!demoFiles.length) throw new Error('build-demos: no press/demos/*.sculpt.ts files')

const hashOf = (text) => createHash('sha256').update(text).digest('hex')

/** Repo-root-relative import specifier from the generated boot module, so
 * the boot source (and therefore the asset key) is machine-independent. */
const relImport = (target) => {
	const rel = relative(srcDir, target).split(sep).join('/')
	return rel.startsWith('.') ? rel : `./${rel}`
}
const bootTemplate = `import { algorithmModules } from ${JSON.stringify(relImport(join(rootDir, 'src/algorithms/registry.ts')))}
import { registerRuntimeAlgorithms } from ${JSON.stringify(relImport(join(rootDir, 'src/core/ts/algorithmOrder.ts')))}
;(globalThis as any).__TSCULPT_CLIPPER_WASM__ = '__ASSET_DIR__/clipper2z.wasm'
registerRuntimeAlgorithms(algorithmModules)
export { defaultGlobals, withGlobals, withGlobalsRoot } from ${JSON.stringify(relImport(join(rootDir, 'src/core/globals.ts')))}
export { withDiagnostics, withModuleInitialization } from ${JSON.stringify(relImport(join(rootDir, 'src/core/diagnostics.ts')))}
export { reconstructParameterArguments } from ${JSON.stringify(relImport(join(rootDir, 'src/core/types/parameters.ts')))}
export { resolveComputable } from ${JSON.stringify(relImport(join(rootDir, 'src/core/ts/async.ts')))}
export { parameterizedExports } from ${JSON.stringify(relImport(join(rootDir, 'src/meta.ts')))}
`

/** Serialized esbuild configuration: part of the asset key, so a build-config
 * change publishes demo assets under new URLs. */
const buildConfig = {
	bundle: true,
	splitting: true,
	format: 'esm',
	platform: 'browser',
	target: 'es2022',
	external: ['node:*'],
	entryNames: '[dir]/[name]',
	chunkNames: '[name]-[hash]',
}

mkdirSync(srcDir, { recursive: true })

const demos = []
const hashParts = [
	rootPkg.version,
	bootTemplate,
	JSON.stringify(buildConfig),
	readFileSync(fileURLToPath(import.meta.url), 'utf8'),
	readFileSync(join(pressDir, 'scripts/demo-shared.mjs'), 'utf8'),
]
for (const file of demoFiles) {
	const name = file.replace(/\.sculpt\.ts$/, '')
	const source = readFileSync(join(demosDir, file), 'utf8')
	const transformed = await withMetadata(source, join(demosDir, file))
	writeFileSync(join(srcDir, `${name}.sculpt.mjs`), transpile(transformed))
	const hash = hashOf(source)
	hashParts.push(file, hash)
	demos.push({
		name,
		entry: `${name}.js`,
		source: `demos/${file}`,
		sourceHash: hash,
		parameters: metadataOf(transformed),
	})
}

const key = `v${rootPkg.version}-${hashOf(hashParts.join('\n')).slice(0, 12)}`
const assetDir = `/demos/${key}`
writeFileSync(join(srcDir, 'boot.ts'), bootTemplate.replaceAll('__ASSET_DIR__', assetDir))
const outDir = join(pressDir, 'public', 'demos', key)
rmSync(join(pressDir, 'public', 'demos'), { recursive: true, force: true })
mkdirSync(outDir, { recursive: true })

const entryPoints = [
	join(srcDir, 'boot.ts'),
	...demos.map((d) => join(srcDir, `${d.name}.sculpt.mjs`)),
]
await esbuild.build({
	...buildConfig,
	entryPoints,
	plugins: [aliasPlugin(rootDir)],
	outdir: outDir,
	logLevel: 'warning',
})
// esbuild names demo entries after the temp files (plate.sculpt.js); rename
// is unnecessary because the manifest records the emitted names below.

// WASM: glue in the shared chunks resolves binaries via import.meta.url, so
// the binaries sit beside the chunks. clipper2's binary is placed in the
// same versioned directory and pointed at via __TSCULPT_CLIPPER_WASM__ in
// the boot module, so it gets the same immutable caching as every other
// demo asset (no fixed unversioned /clipper2z.wasm URL).
const wasmCopies = [
	['public/ts-csg-wasm/ts_csg_bg.wasm', join(outDir, 'ts_csg_bg.wasm')],
	['public/ts-extrude-wasm/ts_extrude_bg.wasm', join(outDir, 'ts_extrude_bg.wasm')],
]
for (const [from, to] of wasmCopies) {
	const src = join(rootDir, from)
	if (!existsSync(src))
		throw new Error(
			`build-demos: missing ${from} — build the WASM artifacts first (npm run build:wasm / build:wasm:csg at the repo root)`
		)
	copyFileSync(src, to)
}
const clipperCandidates = [
	join(rootDir, 'node_modules/clipper2-wasm/dist/es/clipper2z.wasm'),
	join(pressDir, 'node_modules/clipper2-wasm/dist/es/clipper2z.wasm'),
	join(rootDir, 'public/clipper2z.wasm'),
]
const clipper = clipperCandidates.find((p) => existsSync(p))
if (!clipper)
	throw new Error('build-demos: clipper2z.wasm not found (root node_modules or public/)')
copyFileSync(clipper, join(outDir, 'clipper2z.wasm'))

// Record the entry file esbuild actually emitted for each demo.
for (const demo of demos) {
	const emitted = `${demo.name}.sculpt.js`
	if (!existsSync(join(outDir, emitted)))
		throw new Error(`build-demos: expected emitted entry ${emitted} in ${outDir}`)
	demo.entry = emitted
}

const manifest = { version: rootPkg.version, key, assetDir, boot: 'boot.js', demos }
writeFileSync(join(pressDir, 'demos.gen.json'), `${JSON.stringify(manifest, null, 2)}\n`)

const sizes = readdirSync(outDir)
	.map((f) => `${f} ${statSync(join(outDir, f)).size}`)
	.sort()
console.log(`build-demos: ${assetDir}`)
for (const line of sizes) console.log(`  ${line}`)
