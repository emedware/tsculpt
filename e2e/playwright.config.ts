import { defineConfig } from '@playwright/test'

export default defineConfig({
	testDir: '.',
	// The press smoke runs against the built VitePress site, not the viewer.
	testIgnore: '**/press.spec.ts',
	// Cap local parallelism: the default (50% of cores) oversubscribes
	// high-core dev machines and starves the per-test render workers,
	// flaking timing-sensitive specs (export renders, rack frame budget).
	// CI runners keep the default.
	workers: process.env.CI ? undefined : 2,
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
