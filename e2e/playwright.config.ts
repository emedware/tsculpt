import { defineConfig } from '@playwright/test'

export default defineConfig({
	testDir: '.',
	// The press smoke runs against the built VitePress site, not the viewer.
	testIgnore: '**/press.spec.ts',
	// Cap parallelism: the default (50% of cores) oversubscribes
	// high-core dev machines and starves the per-test render workers,
	// flaking timing-sensitive specs (export renders, rack frame budget).
	// CI runs serially with retries: shared runners are slow enough that
	// a second concurrent browser starves renders (canvas timeouts,
	// inflated frame medians) even at 2 workers.
	workers: process.env.CI ? 1 : 2,
	retries: process.env.CI ? 2 : 0,
	timeout: 60_000,
	expect: {
		timeout: 30_000,
	},
	use: {
		baseURL: 'http://localhost:5473',
		browserName: 'chromium',
		headless: true,
		actionTimeout: 10_000,
	},
	webServer: {
		command: 'npm run dev',
		url: 'http://localhost:5473',
		reuseExistingServer: !process.env.CI,
		timeout: 30_000,
	},
	reporter: [['list'], ['html', { open: 'never' }]],
})
