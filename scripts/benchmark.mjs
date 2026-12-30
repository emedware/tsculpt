// Documented geometry benchmark command (see press/docs/benchmarks.md).
//
// Runs the fixed fixtures in src/integration/benchmark.integration.test.ts
// under the real-backend integration config (real ts-csg WASM, so the DI
// instance and mesh classes match the CLI/browser runtime), then prints the
// machine-readable JSON report to stdout and writes it to --out.
//
// Usage:
//   npm run benchmark [-- --out <path>] [-- --warm <n>] [-- --cold <n>]
//   npm run benchmark -- --out benchmark-report.json --warm 5
//
// Timings are wall-clock and machine-dependent (informational only); the
// geometry/topology metrics in the report are exact for the fixed fixtures.

import { spawnSync } from 'node:child_process'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

function parseArgs(argv) {
	const opts = { out: 'benchmark-report.json', warm: '3', cold: '1' }
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i]
		const value = () => {
			if (i + 1 >= argv.length) throw new Error(`Missing value for ${arg}`)
			return argv[++i]
		}
		if (arg === '--out') opts.out = value()
		else if (arg.startsWith('--out=')) opts.out = arg.slice('--out='.length)
		else if (arg === '--warm') opts.warm = value()
		else if (arg.startsWith('--warm=')) opts.warm = arg.slice('--warm='.length)
		else if (arg === '--cold') opts.cold = value()
		else if (arg.startsWith('--cold=')) opts.cold = arg.slice('--cold='.length)
		else if (arg === '--help' || arg === '-h') {
			console.error('Usage: npm run benchmark -- [--out <path>] [--warm <n>] [--cold <n>]')
			process.exit(0)
		} else throw new Error(`Unknown argument: ${arg}`)
	}
	for (const [name, raw] of [
		['warm', opts.warm],
		['cold', opts.cold],
	]) {
		if (!/^\d+$/.test(raw) || Number(raw) < 1)
			throw new Error(`--${name} must be a positive integer, got ${JSON.stringify(raw)}`)
	}
	// Only the first run in a fixture's fresh process is cold; repeats in the
	// same process are warmed samples, however they are requested. Accepting
	// --cold > 1 would mislabel warmed repeats as cold, so refuse it (use
	// --warm for repeats).
	if (Number(opts.cold) !== 1)
		throw new Error(
			`--cold must be 1 (only the first run per fixture process is cold), got ${JSON.stringify(opts.cold)}; use --warm for repeats`
		)
	return opts
}

const opts = parseArgs(process.argv.slice(2))
const outPath = resolve(process.cwd(), opts.out)
const FIXTURE_IDS = [
	'coat-rack-hub-parameter-sequence',
	'coat-rack-hub-direct-parameter-sequence',
	'four-cylinder-cut',
	'angled-brackets-direct',
	'angled-brackets-frame',
	'planar-face-direct',
	'planar-face-public',
	'solid-loft-duct-direct',
	'solid-loft-duct-public',
	'branching-loft-direct',
	'branching-loft-public',
	'solid-fillet-rim-direct',
	'solid-fillet-rim-public',
	'variable-fillet-direct',
	'variable-fillet-public',
	'hole-plate-direct',
	'hole-plate-public',
	'persistent-selection-direct',
	'persistent-selection-public',
	'surface-sewing-direct',
	'surface-sewing-public',
	'guided-sweep-direct',
	'guided-sweep-public',
	'surface-patch-direct',
	'surface-patch-public',
	'nurbs-surface-direct',
	'nurbs-surface-public',
	'wall-draft-direct',
	'wall-draft-public',
	'solid-deformation-direct',
	'solid-deformation-public',
	'geometric-constraints-direct',
	'geometric-constraints-public',
	'target-extrusion-direct',
	'target-extrusion-public',
	'feature-pattern-direct',
	'feature-pattern-public',
	'local-mesh-edit-direct',
	'local-mesh-edit-public',
	'standard-brick',
]
// Per-fixture backend labels: the reference hub (original ID) and the
// four-cylinder control run the real ts-csg WASM backend; the direct hub
// fixture must be a plain Mesh with no Boolean at all.
const EXPECTED_BACKENDS = {
	'coat-rack-hub-parameter-sequence': 'ts-csg-wasm',
	'coat-rack-hub-direct-parameter-sequence': 'Mesh',
	'four-cylinder-cut': 'ts-csg-wasm',
	'angled-brackets-direct': 'Mesh',
	'angled-brackets-frame': 'Mesh',
	'planar-face-direct': 'Mesh',
	'planar-face-public': 'Mesh',
	'solid-loft-duct-direct': 'Mesh',
	'solid-loft-duct-public': 'Mesh',
	'branching-loft-direct': 'Mesh',
	'branching-loft-public': 'Mesh',
	'solid-fillet-rim-direct': 'Mesh',
	'solid-fillet-rim-public': 'Mesh',
	'variable-fillet-direct': 'Mesh',
	'variable-fillet-public': 'Mesh',
	'hole-plate-direct': 'Mesh',
	'hole-plate-public': 'Mesh',
	'persistent-selection-direct': 'Mesh',
	'persistent-selection-public': 'Mesh',
	'surface-sewing-direct': 'Mesh',
	'surface-sewing-public': 'Mesh',
	'guided-sweep-direct': 'Mesh',
	'guided-sweep-public': 'Mesh',
	'surface-patch-direct': 'Mesh',
	'surface-patch-public': 'Mesh',
	'nurbs-surface-direct': 'Mesh',
	'nurbs-surface-public': 'Mesh',
	'wall-draft-direct': 'Mesh',
	'wall-draft-public': 'Mesh',
	'solid-deformation-direct': 'Mesh',
	'solid-deformation-public': 'Mesh',
	'geometric-constraints-direct': 'Mesh',
	'geometric-constraints-public': 'Mesh',
	'target-extrusion-direct': 'Mesh',
	'target-extrusion-public': 'Mesh',
	'feature-pattern-direct': 'Mesh',
	'feature-pattern-public': 'Mesh',
	'local-mesh-edit-direct': 'Mesh',
	'local-mesh-edit-public': 'Mesh',
	'standard-brick': 'ts-csg-wasm',
}
const isWindows = process.platform === 'win32'
// npm is a .cmd shim on Windows, which Node cannot exec without a shell.
// In shell mode Node joins an args array into one unescaped command line and
// warns about it (DEP0190), so there the fixed command line is passed as a
// single string instead; the tokens are constants (no user input) and none
// need cmd.exe quoting.
const npmArgs = [
	'run',
	'--silent',
	'test:integration',
	'--',
	'src/integration/benchmark.integration.test.ts',
]
const npmCmd = isWindows ? `npm.cmd ${npmArgs.join(' ')}` : 'npm'
const npmCmdArgs = isWindows ? [] : npmArgs

rmSync(outPath, { force: true })
const partials = FIXTURE_IDS.map((id) => `${outPath}.partial-${id}.json`)
for (const p of partials) rmSync(p, { force: true })

function fail(message, result) {
	// Never discard the child output: forward both streams to stderr so a
	// failure is diagnosable, while stdout stays JSON-only on success.
	if (result?.stdout) process.stderr.write(result.stdout)
	if (result?.stderr) process.stderr.write(result.stderr)
	console.error(message)
	for (const p of partials) rmSync(p, { force: true })
	process.exit(result?.status && result.status !== 0 ? result.status : 1)
}

function runFixture(id, partialPath) {
	// One fresh vitest process per fixture (BENCHMARK_FIXTURE): otherwise
	// fixture 1 would warm DI/WASM init and fixture 2's "cold" group would
	// not be cold.
	const result = spawnSync(npmCmd, npmCmdArgs, {
		cwd: root,
		shell: isWindows,
		stdio: ['ignore', 'pipe', 'pipe'],
		encoding: 'utf8',
		env: {
			...process.env,
			BENCHMARK_OUT: partialPath,
			BENCHMARK_FIXTURE: id,
			BENCHMARK_WARM_RUNS: opts.warm,
			BENCHMARK_COLD_RUNS: opts.cold,
		},
	})
	// Child stderr is forwarded exactly once: by fail() on any failure path
	// below, or here on the success path after the partial report parses.
	// (Forwarding it unconditionally here *and* in fail() would duplicate it.)
	if (result.error) fail(`[benchmark] failed to spawn integration run: ${result.error}`, result)
	if (result.status !== 0)
		fail(`[benchmark] integration run for ${id} failed with exit code ${result.status}`, result)

	let partial
	try {
		partial = JSON.parse(readFileSync(partialPath, 'utf8'))
	} catch {
		fail(`[benchmark] no report written for ${id} to ${partialPath}`, result)
	}
	if (result.stderr) process.stderr.write(result.stderr)
	rmSync(partialPath, { force: true })
	return partial
}

const partialReports = FIXTURE_IDS.map((id, i) => runFixture(id, partials[i]))
const fixtures = partialReports.flatMap((r) => r.fixtures ?? [])
const backends = [
	...new Set(fixtures.flatMap((f) => f.groups.map((g) => g.geometry.backend))),
].sort()
const backendMismatches = fixtures.flatMap((f) =>
	f.groups.flatMap((g) =>
		g.geometry.backend === EXPECTED_BACKENDS[f.id]
			? []
			: [`${f.id}/${g.kind}=${g.geometry.backend} (expected ${EXPECTED_BACKENDS[f.id]})`]
	)
)
if (
	partialReports.some((r) => r.schemaVersion !== 1) ||
	fixtures.length !== FIXTURE_IDS.length ||
	JSON.stringify(fixtures.map((f) => f.id)) !== JSON.stringify(FIXTURE_IDS) ||
	backendMismatches.length > 0
) {
	fail(
		`[benchmark] merged report failed schema/backend check (fixtures=${fixtures.map((f) => f.id).join(',')}; backends=${backends.join(',')}; mismatches=${backendMismatches.join(',')})`
	)
}

const report = {
	schemaVersion: 1,
	generatedAt: new Date().toISOString(),
	environment: partialReports[0].environment,
	// Kept for schema-1 compatibility: the first (reference) fixture's backend.
	// `backends` lists every fixture backend actually used.
	backend: fixtures[0].groups[0].geometry.backend,
	backends,
	fixtures,
}
writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`)
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
console.error(`[benchmark] wrote ${outPath}`)
