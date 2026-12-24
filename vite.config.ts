/// <reference types="vitest" />
import { relative, resolve } from 'node:path'
import { URL, fileURLToPath } from 'node:url'
import { PrimeVueResolver } from '@primevue/auto-import-resolver'
import vue from '@vitejs/plugin-vue'
import Components from 'unplugin-vue-components/vite'
import { type PluginOption, defineConfig } from 'vite'
import { RUNTIME_ALGORITHMS, TEST_ALGORITHMS } from './src/core/ts/algorithmPolicy'
import dependencyInject from './src/vite/di'
import meshPlugin from './src/vite/mesh'
import paramMetadataInjector from './src/vite/paramMetadata'
import sculptModulesPlugin from './src/vite/sculptModules'

const sculptDir = resolve(process.cwd(), process.env.TSCULPT_SCULPT_DIR || './example')

/**
 * Real-backend integration run (vitest.integration.config.ts). Detected from
 * the env flag the npm script sets, or the config filename in argv — the
 * integration config sets the flag before importing this module, but ESM
 * imports are hoisted, so argv is the reliable signal for direct invocations.
 */
const isRealBackendRun =
	!!process.env.TSCULPT_REAL_BACKENDS ||
	process.argv.some((arg) => arg.includes('vitest.integration'))

/**
 * Notify the client when .sculpt.ts files are added or removed so the
 * home-page file list can update without asking the worker's static glob
 * snapshot or triggering worker HMR.
 */
function sculptFileWatcher(): PluginOption {
	return {
		name: 'tsculpt:file-watcher',
		configureServer(server) {
			const notify = (type: 'add' | 'unlink', path: string) => {
				if (!path.endsWith('.sculpt.ts')) return
				const modulePath = relative(server.config.root, path)
					.split('\\')
					.join('/')
					.replace(/\.sculpt\.ts$/, '')

				server.ws.send({
					type: 'custom',
					event: 'tsculpt:modules-changed',
					data: { type, path: modulePath },
				})
			}
			server.watcher.on('add', (path) => notify('add', path))
			server.watcher.on('unlink', (path) => notify('unlink', path))
		},
	}
}

export default defineConfig({
	plugins: [
		sculptModulesPlugin(sculptDir),
		vue(),
		paramMetadataInjector(),
		meshPlugin(),
		sculptFileWatcher(),
		Components({
			dirs: ['./src/client/components'],
			globs: ['src/client/**/*.vue'],
			resolvers: [PrimeVueResolver()],
		}),
		dependencyInject(
			// Real-backend integration tests (TSCULPT_REAL_BACKENDS=1, see
			// vitest.integration.config.ts): the full runtime order, so DI picks
			// the real WASM backends exactly as the browser/worker/CLI do.
			// Fast facade tests: only the polygon/triangulation backends needed
			// by computation unit tests plus the fakes — never a runtime entry point.
			isRealBackendRun
				? [...RUNTIME_ALGORITHMS]
				: process.env.NODE_ENV === 'test' || process.env.VITEST
					? ['ecmaPoly', 'earcut', ...TEST_ALGORITHMS]
					: [...RUNTIME_ALGORITHMS]
		),
	],
	worker: {
		format: 'es',
	},
	resolve: {
		alias: {
			'@client': fileURLToPath(new URL('./src/client', import.meta.url)),
			'@tsculpt': fileURLToPath(new URL('./src/core', import.meta.url)),
			'@worker': fileURLToPath(new URL('./src/worker', import.meta.url)),
			'@meta': fileURLToPath(new URL('./src/meta.ts', import.meta.url)),
			// Force all "tsculpt" imports (bare package name used by .sculpt.ts files)
			// to resolve to the same source copy of di.ts, preventing dual DI instances.
			tsculpt: fileURLToPath(new URL('./src/core', import.meta.url)),
		},
		dedupe: ['three'],
	},
	css: {
		preprocessorOptions: {
			sass: {
				api: 'modern-compiler',
			},
		},
	},
	server: {
		fs: {
			allow: ['.'],
		},
		headers: {
			'Cross-Origin-Opener-Policy': 'same-origin',
			'Cross-Origin-Embedder-Policy': 'require-corp',
		},
	},
	assetsInclude: [
		'**/*.amf',
		'**/*.dxf',
		'**/*.obj',
		'**/*.stl',
		'**/*.svg',
		'**/*.wasm',
		'**/*.x3d',
	],
	build: {
		rollupOptions: {
			output: {
				manualChunks: {
					primevue: ['primevue'],
					themes: ['@primeuix/themes'],
					vue: ['vue', 'vue-router'],
					three: ['three'],
					jscad: ['@jscad/modeling'],
				},
			},
		},
		outDir: 'dist',
		assetsDir: 'assets',
	},
	test: {
		// Fast facade suite by default. The real-backend suite
		// (vitest.integration.config.ts) sets include to *.integration.test.ts;
		// Vitest concatenates both `include` and `exclude` across mergeConfig,
		// so both must be conditional here to keep the two runs disjoint.
		include: isRealBackendRun ? [] : ['src/**/*.test.ts'],
		exclude: isRealBackendRun
			? ['**/node_modules/**', '**/dist/**']
			: ['**/*.integration.test.ts', '**/node_modules/**', '**/dist/**'],

		coverage: {
			provider: 'v8',
			reporter: ['text', 'html'],
			include: ['src/**/*.ts'],
			exclude: ['src/**/*.test.ts'],
		},
	},
	optimizeDeps: {
		include: [
			'@jscad/amf-deserializer',
			'@jscad/amf-serializer',
			'@jscad/dxf-deserializer',
			'@jscad/dxf-serializer',
			'@jscad/obj-deserializer',
			'@jscad/obj-serializer',
			'@jscad/stl-deserializer',
			'@jscad/stl-serializer',
			'@jscad/svg-deserializer',
			'@jscad/svg-serializer',
			'@jscad/x3d-deserializer',
			'@jscad/x3d-serializer',
		],
		exclude: ['tsculpt', 'example/*.ts'],
	},
})
