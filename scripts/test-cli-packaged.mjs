// Packaged-CLI regression for fix-cli-algorithm-registration.
//
// Packs the library (npm pack), installs the tarball into a scratch consumer
// project, and compiles a sculpt containing subtraction through the packaged
// `tsculpt` bin. Before the CLI registered the runtime backends before
// evaluating sculpts (and before sculpt `tsculpt` imports were rewritten to
// the CLI bundle so both sides share one DI instance), this failed with
// "No registration done/pending" from src/core/ts/di.ts.
//
// Assertions cover the CLI-visible contract (see
// openspec/changes/fix-cli-algorithm-registration/specs/cli-geometry-compilation/spec.md):
// exit 0, no "No registration done/pending" DI error, valid nonempty binary
// STL, expected bounding box, and analytic volume within tolerance.
// Since ensure-watertight-csg-subtraction, the subtraction STL must also be
// topologically closed: zero degenerate triangles and every undirected edge
// incident to exactly two faces with opposite traversal. The topology
// assertions are their own checks against the STL metrics, kept separate
// from the CLI registration assertions above; together with the backend
// attribution (which runs before the STL is measured), they ensure the
// closed-topology requirement is attributed to ts-csg and not to a JSCAD
// fallback-produced STL.
//
// Also covers fix-cli-temp-files: compiling `sub dir #1/model.sculpt.ts`
// through the packaged bin proves `pathToFileURL` escaping (spaces and `#`
// percent-encoded) under plain Node — something Vitest cannot exercise, since
// its module runner re-resolves file URLs itself — and that a preexisting
// file at the legacy predictable `<sculpt>.temp.mjs` path survives untouched
// while no unique temp file is left behind.
//
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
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
import { prepareTestTarball } from './pack-test-tarball.mjs'

const repoRoot = join(import.meta.dirname, '..')
const cwd = mkdtempSync(join(tmpdir(), 'tsculpt-cli-packaged-'))
const run = (bin, args, opts = {}) =>
	execFileSync(bin, args, { cwd, encoding: 'utf8', stdio: 'pipe', timeout: 300_000, ...opts })

/**
 * Run the packaged CLI capturing exit status and BOTH stdout and stderr.
 * execFileSync returns only stdout on success, so a DI diagnostic written
 * to stderr would escape a stdout-only check; spawnSync keeps both streams
 * (and a nonzero exit surfaces as status instead of a thrown error with
 * only partial output attached).
 */
function runCli(args) {
	const result = spawnSync(join(cwd, 'node_modules/.bin/tsculpt'), args, {
		cwd,
		encoding: 'utf8',
		timeout: 300_000,
	})
	assert.equal(result.error, undefined, `packaged CLI spawned: ${result.error?.message ?? ''}`)
	const stdout = result.stdout ?? ''
	const stderr = result.stderr ?? ''
	return { status: result.status, stdout, stderr, diagnostics: stdout + stderr }
}

/** Assert a successful CLI compile with no DI registration error anywhere. */
function assertSuccessfulCompile(result, label) {
	assert.equal(
		result.status,
		0,
		`${label}: packaged CLI exits 0 (got ${result.status})\n${result.diagnostics}`
	)
	assert.doesNotMatch(
		result.diagnostics,
		/No registration done\/pending/,
		`${label}: no DI registration error in stdout or stderr`
	)
}
const write = (file, data) => writeFileSync(join(cwd, file), data)

// --- minimal STL validator (same checks as skills/tsculpt-validation/scripts/check-stl.mjs)
function checkStl(file) {
	const data = readFileSync(file)
	const triangles = data.readUInt32LE(80)
	assert.ok(triangles > 0 && data.length === 84 + 50 * triangles, 'nonempty binary STL size')
	const edges = new Map()
	const min = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY]
	const max = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY]
	let volume = 0
	let degenerate = 0
	const vertex = (offset) =>
		min.map((_, i) => {
			const value = data.readFloatLE(offset + i * 4)
			assert.ok(Number.isFinite(value), 'finite coordinate')
			min[i] = Math.min(min[i], value)
			max[i] = Math.max(max[i], value)
			return value
		})
	for (let offset = 96; offset < data.length; offset += 50) {
		const a = vertex(offset)
		const b = vertex(offset + 12)
		const c = vertex(offset + 24)
		const u = b.map((_, i) => b[i] - a[i])
		const v = c.map((_, i) => c[i] - a[i])
		const normal = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
		if (normal.every((x) => x === 0)) degenerate++
		volume += (normal[0] * a[0] + normal[1] * a[1] + normal[2] * a[2]) / 6
		const points = [a, b, c].map(String)
		for (const [i, p] of points.entries()) {
			const q = points[(i + 1) % 3]
			const key = p < q ? `${p}|${q}` : `${q}|${p}`
			const edge = edges.get(key) ?? { count: 0, balance: 0 }
			edge.count++
			edge.balance += p < q ? 1 : -1
			edges.set(key, edge)
		}
	}
	const badEdges = [...edges.values()].filter((e) => e.count !== 2 || e.balance !== 0).length
	return { triangles, size: max.map((x, i) => x - min[i]), volume, degenerate, badEdges }
}

try {
	const archive = prepareTestTarball(cwd, repoRoot)
	write('package.json', '{"private":true,"type":"module"}')
	run('npm', ['install', '--no-audit', '--no-fund', '--prefer-offline', `./${archive}`])

	const dist = join(cwd, 'node_modules', 'tsculpt', 'dist')
	for (const file of readdirSync(dist, { recursive: true })) {
		assert.doesNotMatch(file, /\.(test|spec)\.|(?<!\.d)\.ts$/, `Unexpected packaged file: ${file}`)
	}
	assert.match(readFileSync(join(dist, 'index.html'), 'utf8'), /src="\/client\/main\.js"/)
	for (const file of ['client/main.js', 'client/App.vue', 'worker/vite.worker.js']) {
		assert.ok(existsSync(join(dist, file)), `Missing packaged dev asset: ${file}`)
	}

	write(
		'package-exports.ts',
		"import { box } from 'tsculpt'\nimport { box as coreBox } from 'tsculpt/core'\nexport const models = [box({ radius: 5 }), coreBox({ radius: 5 })]\n"
	)
	for (const [module, resolution] of [
		['NodeNext', 'NodeNext'],
		['ESNext', 'bundler'],
	]) {
		run(process.execPath, [
			'node_modules/typescript/bin/tsc',
			'--noEmit',
			'--strict',
			'--target',
			'ES2022',
			'--module',
			module,
			'--moduleResolution',
			resolution,
			'package-exports.ts',
		])
	}
	run(process.execPath, [
		'--input-type=module',
		'-e',
		"import assert from 'node:assert/strict'; import { Mesh, generation } from 'tsculpt'; import * as core from 'tsculpt/core'; assert.equal(Mesh, core.Mesh); assert.equal(generation, core.generation)",
	])

	// Subtraction through the packaged CLI: box r=10 (20^3 = 8000) minus a
	// through-cylinder r=3 (pi * 3^2 * 20 of material removed).
	write(
		'subtract.sculpt.ts',
		[
			"import { box, cylinder } from 'tsculpt'",
			'export default () => box({ radius: 10 }).subtract(cylinder({ radius: 3, height: 30 }))',
			'',
		].join('\n')
	)
	const subtractRun = runCli(['compile', 'subtract.sculpt.ts', '-o', 'subtract.stl'])
	assertSuccessfulCompile(subtractRun, 'subtraction')
	assert.match(
		subtractRun.diagnostics,
		/Successfully compiled to subtract\.stl/,
		'subtraction: CLI reports success'
	)
	// Backend attribution (finding P2-1): geometry checks alone cannot tell
	// ts-csg WASM output from the JSCAD fallback. Require the ts-csg
	// execution markers and reject the fallback markers before the STL
	// metrics below may be labeled ts-csg.
	assert.match(
		subtractRun.diagnostics,
		/\[CsgResultMesh\] faces:/,
		'subtraction: ts-csg WASM executed (CsgResultMesh evidence)'
	)
	assert.doesNotMatch(
		subtractRun.diagnostics,
		/ts-csg WASM failed to initialize; falling back to JSCAD/,
		'subtraction: no ts-csg→JSCAD fallback'
	)
	assert.doesNotMatch(
		subtractRun.diagnostics,
		/\[jscad\] subtract/,
		'subtraction: JSCAD backend did not compute the boolean'
	)

	const stl = checkStl(join(cwd, 'subtract.stl'))
	assert.ok(stl.volume > 0, 'positive volume')
	for (const [i, expected] of [20, 20, 20].entries())
		assert.ok(
			Math.abs(stl.size[i] - expected) < 1e-3,
			`size[${i}] is ${expected}, got ${stl.size[i]}`
		)
	const expectedVolume = 20 ** 3 - Math.PI * 3 ** 2 * 20
	assert.ok(
		Math.abs(stl.volume - expectedVolume) < expectedVolume * 0.02,
		`volume ~${expectedVolume.toFixed(1)}, got ${stl.volume.toFixed(1)}`
	)
	// ensure-watertight-csg-subtraction: closed, consistently oriented topology
	// on the exported STL (coincident STL vertices matched exactly by checkStl).
	assert.equal(stl.degenerate, 0, `subtraction STL: degenerate triangles, got ${stl.degenerate}`)
	assert.equal(
		stl.badEdges,
		0,
		`subtraction STL: bad edges (count!=2 or same-direction), got ${stl.badEdges}`
	)

	// Primitive-only regression guard: no boolean, no DI boolean path needed.
	write(
		'primitive.sculpt.ts',
		"import { box } from 'tsculpt'\nexport default () => box({ radius: 5 })\n"
	)
	const primitiveRun = runCli(['compile', 'primitive.sculpt.ts', '-o', 'primitive.stl'])
	assertSuccessfulCompile(primitiveRun, 'primitive')
	const primitive = checkStl(join(cwd, 'primitive.stl'))
	assert.ok(
		Math.abs(primitive.volume - 1000) < 1,
		`primitive volume ~1000, got ${primitive.volume}`
	)

	// Planar mesh repair through the packaged CLI (fix-packaged-cli-mesh-repair):
	// a concave L-shaped prism with its top cap missing (and one locally
	// reversed side triangle) repaired via repairMesh(). The cap is a
	// concave hexagon, whose triangulation is the earcut path that failed in
	// the CJS CLI bundle (`import_earcut.default is not a function`) because
	// earcut is ESM-only and was external. A closed, consistently wound STL
	// (badEdges/degen checks below) proves the cap is nonoverlapping.
	write(
		'repair.sculpt.ts',
		[
			"import { Mesh, repairMesh, resolveComputable, v3 } from 'tsculpt'",
			'const ring = [[0, 0], [2, 0], [2, 1], [1, 1], [1, 2], [0, 2]]',
			'const vectors = [...ring.map(([x, y]) => v3(x, y, 0)), ...ring.map(([x, y]) => v3(x, y, 1))]',
			'const faces = [',
			'\t[0, 2, 1], [0, 3, 2], [0, 4, 3], [0, 5, 4],',
			'\t[0, 7, 1], [0, 7, 6], [1, 2, 8], [1, 8, 7],',
			'\t[2, 3, 9], [2, 9, 8], [3, 4, 10], [3, 10, 9],',
			'\t[4, 5, 11], [4, 11, 10], [5, 0, 6], [5, 6, 11],',
			']',
			'export default async () => {',
			'\tconst { repaired, report } = repairMesh(await resolveComputable(new Mesh(faces, vectors)))',
			"\tif (report.holesFilled !== 1) throw new Error(`expected 1 hole filled, got ${report.holesFilled}: ${report.issues.join('; ')}`)",
			'\treturn repaired',
			'}',
			'',
		].join('\n')
	)
	const repairRun = runCli(['compile', 'repair.sculpt.ts', '-o', 'repair.stl'])
	assertSuccessfulCompile(repairRun, 'mesh-repair')
	assert.doesNotMatch(
		repairRun.diagnostics,
		/import_earcut\.default is not a function|earcut.*not a function/,
		'mesh-repair: earcut interop error absent'
	)
	const repair = checkStl(join(cwd, 'repair.stl'))
	assert.equal(repair.degenerate, 0, `repair STL: degenerate triangles, got ${repair.degenerate}`)
	assert.equal(
		repair.badEdges,
		0,
		`repair STL: bad edges (count!=2 or same-direction), got ${repair.badEdges}`
	)
	assert.ok(
		Math.abs(repair.volume - 3) < 1e-3,
		`repair volume ~3 (L area 3 x height 1), got ${repair.volume}`
	)
	for (const [i, expected] of [2, 2, 1].entries())
		assert.ok(
			Math.abs(repair.size[i] - expected) < 1e-3,
			`repair size[${i}] is ${expected}, got ${repair.size[i]}`
		)

	// Escaped-path scenario (fix-cli-temp-files): the sculpt lives under a
	// directory and filename containing spaces and `#`, which only import
	// correctly if the temp module URL is built with pathToFileURL under
	// plain Node. A sentinel at the legacy predictable temp path must
	// survive, and no unique temp file may be left behind.
	const escDir = join(cwd, 'sub dir #1')
	mkdirSync(escDir, { recursive: true })
	writeFileSync(
		join(escDir, 'model.sculpt.ts'),
		"import { box } from 'tsculpt'\nexport default () => box({ radius: 2 })\n"
	)
	const sentinel = '// user-owned sentinel - must survive compilation\n'
	writeFileSync(join(escDir, 'model.sculpt.ts.temp.mjs'), sentinel)
	const escapedRun = runCli([
		'compile',
		join('sub dir #1', 'model.sculpt.ts'),
		'-o',
		join('sub dir #1', 'out.stl'),
	])
	assertSuccessfulCompile(escapedRun, 'escaped-path')
	const escaped = checkStl(join(escDir, 'out.stl'))
	assert.ok(Math.abs(escaped.volume - 64) < 1, `escaped-path volume ~64, got ${escaped.volume}`)
	assert.equal(
		readFileSync(join(escDir, 'model.sculpt.ts.temp.mjs'), 'utf8'),
		sentinel,
		'escaped-path: legacy <sculpt>.temp.mjs sentinel untouched'
	)
	const escLeftovers = readdirSync(escDir).filter(
		(name) => name.endsWith('.temp.mjs') && name !== 'model.sculpt.ts.temp.mjs'
	)
	assert.deepEqual(
		escLeftovers,
		[],
		`escaped-path: no temp leftovers, got ${escLeftovers.join(', ')}`
	)
	assert.ok(existsSync(join(escDir, 'out.stl')), 'escaped-path: output exists')

	// Packaged provider package globals (register-module-global-parameters):
	// a provider importing its own installed `tsculpt` copy must still observe
	// the CLI evaluation's validated active overrides (shared module-global
	// state across bundled CLI and installed package instances).
	write(
		'provider.mjs',
		[
			"import { registerGlobalParameters } from 'tsculpt'",
			"export const reader = registerGlobalParameters('pkg/box', { size: 20 }, {",
			"  fields: { size: { default: 20, type: 'Decimal', args: [5, 30], unit: 'mm' } },",
			'})',
			'',
		].join('\n')
	)
	write(
		'provider-entry.sculpt.ts',
		[
			"import { box, v3 } from 'tsculpt'",
			"import { reader } from './provider.mjs'",
			'export default () => box({ radius: v3(reader.size / 2, reader.size / 2, 2) })',
			'',
		].join('\n')
	)
	write('provider-params.yaml', 'version: 2\nglobals:\n  pkg/box:\n    size: 26\n')
	const providerDefaultRun = runCli([
		'compile',
		'provider-entry.sculpt.ts',
		'-o',
		'provider-default.stl',
	])
	assertSuccessfulCompile(providerDefaultRun, 'provider-default')
	const providerDefault = checkStl(join(cwd, 'provider-default.stl'))
	assert.ok(
		Math.abs(providerDefault.size[0] - 20) < 1e-3,
		`provider default size ~20, got ${providerDefault.size[0]}`
	)
	const providerRun = runCli([
		'compile',
		'provider-entry.sculpt.ts',
		'--params-file',
		'provider-params.yaml',
		'-o',
		'provider.stl',
	])
	assertSuccessfulCompile(providerRun, 'provider-globals')
	const provider = checkStl(join(cwd, 'provider.stl'))
	assert.ok(
		Math.abs(provider.size[0] - 26) < 1e-3,
		`provider resolved global size ~26, got ${provider.size[0]}`
	)

	// ts-csg backend quality metrics (asserted above — see header).
	console.log(
		`ts-csg metrics for subtraction STL: degenerate=${stl.degenerate}, badEdges=${stl.badEdges}`
	)
	console.log(
		`Packaged CLI compiled subtraction (${stl.triangles} triangles, volume ${stl.volume.toFixed(1)}) from ${archive}`
	)
} finally {
	rmSync(cwd, { recursive: true, force: true })
}
