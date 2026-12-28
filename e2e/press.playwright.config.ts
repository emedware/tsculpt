import { defineConfig } from '@playwright/test'

export default defineConfig({
	testDir: '.',
	testMatch: 'press.spec.ts',
	timeout: 180_000,
	expect: {
		timeout: 90_000,
	},
	use: {
		baseURL: 'http://localhost:5673',
		browserName: 'chromium',
		headless: true,
		actionTimeout: 10_000,
	},
	webServer: {
		// webServer runs in this config's directory (e2e/).
		command: 'npm --prefix ../press run preview',
		url: 'http://localhost:5673',
		reuseExistingServer: !process.env.CI,
		timeout: 60_000,
	},
	reporter: [['list'], ['html', { open: 'never' }]],
})
