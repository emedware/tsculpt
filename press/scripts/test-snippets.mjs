// test:snippets — extract the published "Try it" TypeScript snippets from
// the Guide pages and execute them: sculpt snippets (default export) are
// invoked and resolved like check:demos does, script snippets run top to
// bottom and must print their documented observable. A snippet that uses a
// computed facade as a plain value, exports a bare contour/object, or
// otherwise cannot run as published fails here, naming the page.
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as esbuild from 'esbuild'
import { aliasPlugin } from './demo-shared.mjs'

const pressDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const rootDir = resolve(pressDir, '..')
// Bundles live directly in .cache-check/ (two levels below the repo root, like
// check-demos) so the WASM helpers' ../../public/... reads resolve correctly.
const workDir = join(pressDir, '.cache-check')
mkdirSync(workDir, { recursive: true })

// [page, enHeading, zhHeading, expected stdout substring, observable check]
// The observable check runs in the runner with `mesh`, `mod`, `bb`
// (boundingBox), `near(a, b, eps?)` and async `invoke(fn)` in scope; it
// asserts the bounds/volume/printability the page prose documents, not
// merely that some faces exist. The zh-Hans snippet under the zh heading
// must match the English one (after example-link depth normalisation), so
// the two locales cannot drift apart unnoticed.
const entries = [
	[
		'quickstart.md',
		'2. Write a parametric washer',
		'2. 编写参数化垫圈',
		null,
		'near(bb.min[0], -15); near(bb.max[0], 15); near(bb.min[2], -2); near(bb.max[2], 2)',
	],
	[
		'parametric-curves.md',
		'Compare closed splines',
		'比较闭合样条曲线',
		null,
		`near(bb.min[2], 0); near(bb.max[2], 2)
		const rounded = await invoke(mod.roundedOutline)
		const roundedBounds = rounded.analyze().boundingBox
		near(roundedBounds.max[2], 2)
		if (!(roundedBounds.max[0] < bb.max[0])) throw new Error('B-spline should round inside the Catmull–Rom outline')`,
	],
	['parameter-controls.md', 'Try it', '动手试试'],
	[
		'contour-offset.md',
		'Try it',
		'动手试试',
		null,
		'near(bb.min[0], -8); near(bb.max[0], 8); near(bb.min[1], -8); near(bb.max[1], 8)',
	],
	[
		'planar-face-with-holes.md',
		'Try it',
		'动手试试',
		null,
		'near(bb.min[0], -5); near(bb.max[0], 5); near(bb.min[2], 0); near(bb.max[2], 2)',
	],
	[
		'solid-shell.md',
		'Try it',
		'动手试试',
		null,
		"if (mesh.analyze().printability !== 'printable') throw new Error('shell not printable'); near(mesh.analyze().volume, 624, 2)",
	],
	[
		'mirror.md',
		'Try it',
		'动手试试',
		null,
		'near(bb.min[0], -3); near(bb.max[0], 5); near((bb.min[0] + bb.max[0]) / 2, 1); near(mesh.analyze().volume, 32, 0.5)',
	],
	['mesh-section.md', 'Try it', '动手试试', 'area: 4'],
	['mesh-normals.md', 'Try it', '动手试试', 'face normals:'],
	[
		'mesh-smoothing.md',
		'Try it',
		'动手试试',
		null,
		"if (mesh.analyze().printability !== 'printable') throw new Error('smoothed mesh not printable')",
	],
	[
		'mesh-subdivision.md',
		'Try it',
		'动手试试',
		null,
		"if (mesh.faces.length !== 48) throw new Error('expected 48 faces, got ' + mesh.faces.length)",
	],
	[
		'mesh-decimation.md',
		'Try it',
		'动手试试',
		'decimate:',
		"if (mesh.faces.length > 24) throw new Error('expected <=24 faces, got ' + mesh.faces.length)",
	],
	['mesh-repair.md', 'Try it', '动手试试', 'repaired faces:'],
	['mesh-validation.md', 'Try it', '动手试试', 'printable'],
	[
		'control-parameters.md',
		'Try it',
		'动手试试',
		null,
		'near(bb.min[0], -10); near(bb.max[0], 10); near(bb.min[2], 0); near(bb.max[2], 2)',
	],
	[
		'polygon-smoothing.md',
		'Try it',
		'动手试试',
		null,
		'near(bb.min[0], -5); near(bb.max[0], 5); near(bb.min[1], -5); near(bb.max[1], 5)',
	],
	[
		'polygon-simplification.md',
		'Try it',
		'动手试试',
		null,
		'near(bb.min[0], -5); near(bb.max[0], 5)',
	],
	[
		'polygon-fillet-chamfer.md',
		'Try it',
		'动手试试',
		null,
		`near(bb.min[0], -5); near(bb.max[0], 5); near(bb.min[2], 0); near(bb.max[2], 2)
		const filleted = await invoke(mod.filletedPad)
		const fbb = filleted.analyze().boundingBox
		near(fbb.min[0], -5); near(fbb.max[0], 5)
		if (!(filleted.analyze().volume > mesh.analyze().volume)) throw new Error('filleted pad should keep more volume than chamfered pad')`,
	],
	[
		'solid-booleans.md',
		'Trimming with intersection',
		'用交集修剪',
		null,
		'near(bb.min[0], 2); near(bb.max[0], 3); near(mesh.analyze().volume, 4, 0.05)',
	],
	[
		'local-coordinate-frames.md',
		'Rotating about an arbitrary axis',
		'绕任意轴旋转',
		null,
		'near(bb.min[0], 1); near(bb.max[0], 3); near(bb.min[1], -3); near(bb.max[1], 3); near(bb.min[2], -2); near(bb.max[2], 2)',
	],
	[
		'mesh-projection.md',
		'From footprint to plate',
		'从足迹到板材：先投影，再加厚',
		null,
		'near(bb.min[0], 0); near(bb.max[0], 30); near(bb.min[1], 0); near(bb.max[1], 24, 0.5); near(bb.max[2] - bb.min[2], 2)',
	],
	[
		'solid-loft.md',
		'Square-to-circle: correspondence and seam placement',
		'方到圆：对应关系与接缝安置',
		null,
		"if (mesh.analyze().printability !== 'printable') throw new Error('square-to-circle loft not printable'); near(bb.min[0], -5); near(bb.max[0], 5); if (!(bb.max[2] > 6.5)) throw new Error('expected tilted top above z=6.5, got ' + bb.max[2])",
	],
]

function extractSnippet(page, heading, locale = '') {
	const text = readFileSync(join(pressDir, locale, 'docs', page), 'utf8')
	const at = text.indexOf(`## ${heading}`)
	if (at < 0) throw new Error(`heading "## ${heading}" not found`)
	const block = text.slice(at).match(/```ts\n([\s\S]*?)```/)
	if (!block) throw new Error('no ```ts block after heading')
	return block[1]
}

async function runCase(name, snippetImport, expectOut, check) {
	const runner = `
import { algorithmModules } from ${JSON.stringify(join(rootDir, 'src/algorithms/registry.ts'))}
import { registerRuntimeAlgorithms } from ${JSON.stringify(join(rootDir, 'src/core/ts/algorithmOrder.ts'))}
import { defaultGlobals, withGlobals } from ${JSON.stringify(join(rootDir, 'src/core/globals.ts'))}
import { resolveComputable } from ${JSON.stringify(join(rootDir, 'src/core/ts/async.ts'))}
registerRuntimeAlgorithms(algorithmModules)
const mod = await import(${JSON.stringify(snippetImport)})
const fn =
	typeof mod.default === 'function' ? mod.default
	: typeof mod.plate === 'function' ? mod.plate
	: typeof mod.squareToCircle === 'function' ? mod.squareToCircle
	: Object.values(mod).find((v) => typeof v === 'function')
const invoke = async (f) =>
	withGlobals(async () => resolveComputable(await f({})), { ...defaultGlobals })
if (fn) {
	const mesh = await invoke(fn)
	if (!mesh || !mesh.faces?.length) throw new Error('export produced no faces')
	const bb = mesh.analyze().boundingBox
	const near = (a, b, e = 0.02) => { if (Math.abs(a - b) > e) throw new Error('expected ' + a + ' ≈ ' + b) }
	${check ?? ''}
	console.log('SNIPPET-OK default faces=' + mesh.faces.length)
} else {
	console.log('SNIPPET-OK script')
}
`
	writeFileSync(join(workDir, `snippet-${name}.runner.ts`), runner)
	const bundle = join(workDir, `snippet-${name}.bundle.mjs`)
	await esbuild.build({
		entryPoints: [join(workDir, `snippet-${name}.runner.ts`)],
		bundle: true,
		format: 'esm',
		platform: 'node',
		target: 'es2022',
		external: ['node:*'],
		plugins: [aliasPlugin(rootDir)],
		outfile: bundle,
		logLevel: 'warning',
	})
	const run = spawnSync(process.execPath, [bundle], { encoding: 'utf8', timeout: 180_000 })
	const out = `${run.stdout ?? ''}\n${run.stderr ?? ''}`
	if (run.status !== 0) throw new Error(`snippet failed:\n${out}`)
	if (!out.includes('SNIPPET-OK')) throw new Error(`snippet did not report success:\n${out}`)
	if (expectOut && !out.includes(expectOut))
		throw new Error(`expected stdout to include "${expectOut}", got:\n${out}`)
	console.log(`ok ${name}`)
}

const normalize = (code) => code.replace(/(\.\.\/)+example\//g, 'example/').trim()
for (const [page, enHeading, zhHeading, expectOut, check] of entries) {
	const name = page.replace(/\.md$/, '')
	const en = extractSnippet(page, enHeading)
	const zh = extractSnippet(page, zhHeading, 'zh-Hans')
	if (normalize(en) !== normalize(zh))
		throw new Error(`${page}: zh-Hans snippet drifted from the English snippet`)
	writeFileSync(join(workDir, `snippet-${name}.mts`), en)
	await runCase(name, `./snippet-${name}.mts`, expectOut, check)
}

// text-contours: the published runnable source is the repository sculpt the
// page links to and tells readers to compile; execute that file directly.
if (
	normalize(extractSnippet('text-contours.md', 'Try it')) !==
	normalize(extractSnippet('text-contours.md', '动手试试', 'zh-Hans'))
)
	throw new Error('text-contours.md: zh-Hans snippet drifted from the English snippet')
await runCase('text-contours', join(rootDir, 'example/features/text.sculpt.ts'))

console.log('test:snippets: all published snippets ran')
