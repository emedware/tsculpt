// Runs every test type for a tier through one command.
//
// Usage:
//   npm run test:smoke   # fast developer/openspec-loop tier (~20-30s)
//   npm run test:ci      # full CI tier (unit, integration, e2e, packaged, Rust)
//   npm run test:all     # both tiers in sequence (smoke, then full CI)
//
// The tier selects the fast/complete variant of each test type; the Vitest
// configs read TSCULPT_TEST_TIER through the individual `test:*:smoke`
// scripts so direct invocations keep the complete suite by default.
import { spawnSync } from 'node:child_process'
import { platform } from 'node:os'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const tier = process.argv[2]
if (tier !== 'smoke' && tier !== 'ci') {
	console.error('Usage: node scripts/run-tests.mjs <smoke|ci>')
	process.exit(2)
}

const steps =
	tier === 'smoke'
		? [
				['unit', 'test:unit:smoke'],
				['integration', 'test:integration:smoke'],
				['e2e', 'test:e2e:smoke'],
				['rust', 'test:rust:workspace'],
			]
		: [
				['unit', 'test:unit'],
				['integration', 'test:integration'],
				['rust', 'test:rust:workspace'],
				['e2e', 'e2e'],
				['packaged', 'test:packaged'],
			]

const isWindows = platform() === 'win32'
const npm = isWindows ? 'npm.cmd' : 'npm'
const started = Date.now()

for (const [label, script] of steps) {
	const stepStarted = Date.now()
	console.log(`\n[test:${tier}] ${label} (${script})`)
	const result = spawnSync(npm, ['run', '--silent', script], {
		cwd: root,
		stdio: 'inherit',
		shell: isWindows,
	})
	if (result.error) {
		console.error(`[test:${tier}] failed to start ${label}: ${result.error.message}`)
		process.exit(1)
	}
	if (result.status !== 0) {
		console.error(`\n[test:${tier}] ${label} failed with exit code ${result.status}`)
		process.exit(result.status ?? 1)
	}
	console.log(
		`[test:${tier}] ${label} passed in ${((Date.now() - stepStarted) / 1000).toFixed(1)}s`
	)
}

console.log(
	`\n[test:${tier}] all ${tier} test types passed in ${((Date.now() - started) / 1000).toFixed(1)}s`
)
