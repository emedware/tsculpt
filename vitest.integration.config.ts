import { existsSync } from 'node:fs'
// Real-backend integration suite: distinct from the fast facade tests
// (vite.config.ts `test` block, fake `op3.tester`/`op2.tester` services).
// Everything here runs against the real WASM backends under Node.
//
// Set BEFORE loading vite.config.ts: its DI plugin chooses the registered
// backend order from this flag (full RUNTIME_ALGORITHMS = real ts-csg /
// ts-extrude / clipper2 WASM), instead of the fake test algorithms.
process.env.TSCULPT_REAL_BACKENDS = '1'

import { defineConfig, mergeConfig } from 'vitest/config'
import baseConfig from './vite.config'

const REQUIRED_WASM = [
	'public/ts-csg-wasm/ts_csg_bg.wasm',
	'public/ts-extrude-wasm/ts_extrude_bg.wasm',
	'public/ts-math-wasm/ts_math_bg.wasm',
] as const

// Heavy suites that exercise the same real backends as the smoke integration
// files but spend most of their time on exhaustive strategy sweeps, benchmark
// sampling, stage profiling or spawning the CLI for every demo variant. They
// stay in the full/CI tier; the smoke tier runs every other integration file.
export const CI_ONLY_INTEGRATION = [
	'src/integration/benchmark.integration.test.ts',
	'src/integration/brick-stage-profile.integration.test.ts',
	'src/integration/feature-demos.integration.test.ts',
	'src/integration/reduction-strategies.integration.test.ts',
] as const

const isSmokeTier = process.env.TSCULPT_TEST_TIER === 'smoke'

export default mergeConfig(
	baseConfig,
	defineConfig({
		test: {
			include: ['src/**/*.integration.test.ts'],
			// Vitest concatenates `exclude` on mergeConfig, so restate the base
			// excludes here (vite.config.ts drops the integration glob in this
			// mode). `include` is replaced by the merge, so only integration
			// files run — the fast facade suite (which mocks WASM) stays fast.
			exclude: [
				...(isSmokeTier ? [...CI_ONLY_INTEGRATION] : []),
				'**/node_modules/**',
				'**/dist/**',
			],
			coverage: { enabled: false },
			// Fail visibly (instead of silently skipping or falling back to
			// fakes/JSCAD) when the required WASM artifacts are missing.
			globalSetup: ['./src/integration/requireWasm.ts'],
			testTimeout: 120_000,
			hookTimeout: 120_000,
		},
	})
)

// Re-exported for the globalSetup guard's error messages / docs.
export { REQUIRED_WASM }

// Fail fast at config load when required WASM artifacts are missing, so a
// stale checkout fails visibly here instead of degrading to fake services
// or JSCAD fallbacks inside individual tests.
for (const rel of REQUIRED_WASM) {
	if (!existsSync(rel)) {
		throw new Error(
			`[tsculpt integration] required WASM missing: ${rel}\nBuild it with \`npm run build:wasm && npm run build:wasm:math && npm run build:wasm:csg\`, then re-run \`npm run test:integration\`. The fast facade suite (\`npm test\`) does not need WASM.`
		)
	}
}
