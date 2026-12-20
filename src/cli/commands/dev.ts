import { existsSync, rmSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { Command } from 'commander'
import { RUNTIME_ALGORITHMS } from '../../core/ts/algorithmPolicy'
import dependencyInject from '../../vite/di'
import meshPlugin from '../../vite/mesh'
import paramMetadataInjector from '../../vite/paramMetadata'
import sculptModulesPlugin from '../../vite/sculptModules'
import { loadConfig, mergeConfig } from '../config'

const currentDir = __dirname
const packageRoot =
	[resolve(currentDir, '../../..'), resolve(currentDir, '../..'), process.cwd()].find((path) =>
		existsSync(resolve(path, 'package.json'))
	) ?? process.cwd()
const sourceRoot = existsSync(resolve(packageRoot, 'src/client/main.ts')) ? packageRoot : null
const distRoot = resolve(packageRoot, 'dist')
const runtimeRoot = sourceRoot ?? distRoot
const clientRoot = sourceRoot ? resolve(sourceRoot, 'src/client') : resolve(distRoot, 'client')
const workerRoot = sourceRoot ? resolve(sourceRoot, 'src/worker') : resolve(distRoot, 'worker')
const coreRoot = sourceRoot ? resolve(sourceRoot, 'src/core') : resolve(distRoot, 'core')
const metaModule = sourceRoot ? resolve(sourceRoot, 'src/meta.ts') : resolve(distRoot, 'meta.js')
const algorithmImportBase = sourceRoot ? './src/algorithms' : resolve(distRoot, 'algorithms')

export const devCommand = new Command('dev')
	.description('Start development server for sculpt files')
	.option('-p, --port <port>', 'Port to run on')
	.option('-h, --host <host>', 'Host to run on')
	.option('-d, --dir <directory>', 'Directory containing sculpt files')
	.option('-e, --export <name>', 'Default export name to use (default: default export)')
	.option('-c, --config <path>', 'Path to config file')
	.action(async (options) => {
		try {
			const config = await loadConfig(options.config ? dirname(options.config) : undefined)
			const merged = mergeConfig(config, {
				port: options.port,
				host: options.host,
				sculptDir: options.dir,
				defaultExport: options.export,
			})

			const { createServer } = await import('vite')
			const vue = await import('@vitejs/plugin-vue')
			const Components = await import('unplugin-vue-components/vite')
			const { PrimeVueResolver } = await import('@primevue/auto-import-resolver')

			const sculptDir = merged.sculptDir || '.'
			const resolvedSculptDir = resolve(process.cwd(), sculptDir)

			// Clear any stale Vite cache from inside the installed package
			// (from before cacheDir was moved outside it).
			const staleCacheDir = resolve(runtimeRoot, 'node_modules', '.vite')
			if (existsSync(staleCacheDir)) rmSync(staleCacheDir, { recursive: true, force: true })

			const server = await createServer({
				plugins: [
					sculptModulesPlugin(resolvedSculptDir),
					vue.default(),
					paramMetadataInjector(),
					meshPlugin(),
					Components.default({
						dirs: [resolve(clientRoot, 'components')],
						globs: [`${clientRoot}/**/*.vue`],
						resolvers: [PrimeVueResolver()],
						// The client .vue files live under
						// example/node_modules/tsculpt/dist/client, but
						// unplugin-vue-components excludes everything under
						// node_modules by default. Override so the tsculpt
						// package's own components still get auto-imports.
						exclude: [
							/[\\/]node_modules[\\/](?!tsculpt[\\/])/,
							/[\\/]\.git[\\/]/,
							/[\\/]\.nuxt[\\/]/,
						],
					}),
					// Same backend policy as browser/worker: ts-csg WASM preferred, jscad fallback.
					dependencyInject([...RUNTIME_ALGORITHMS], {
						algorithmImportBase,
					}),
				],
				define: merged.defaultExport
					? {
							__TSCULPT_DEFAULT_EXPORT__: JSON.stringify(merged.defaultExport),
						}
					: {},
				root: runtimeRoot,
				// Serve the package's public/ dir (clipper2z.wasm, ts-*-wasm
				// bundles, favicon) at the site root. The default publicDir would
				// be <root>/public = dist/public, which doesn't exist.
				publicDir: resolve(packageRoot, 'public'),
				worker: {
					format: 'es',
				},
				server: {
					port: Number.parseInt(merged.port || '5573', 10),
					host: merged.host || 'localhost',
					fs: {
						allow: [runtimeRoot, resolvedSculptDir],
					},
					headers: {
						'Cross-Origin-Opener-Policy': 'same-origin',
						'Cross-Origin-Embedder-Policy': 'require-corp',
					},
				},
				css: {
					preprocessorOptions: {
						sass: {
							api: 'modern-compiler',
						},
					},
				},
				resolve: {
					alias: {
						'@client': clientRoot,
						'@tsculpt': coreRoot,
						'@worker': workerRoot,
						'@meta': metaModule,
						// Force bare "tsculpt" imports (.sculpt.ts files) to use the same
						// copy as the rest of the code, preventing dual DI container instances.
						tsculpt: coreRoot,
					},
					dedupe: ['three'],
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
				optimizeDeps: {
					noDiscovery: true,
					include: [
						'@jscad/modeling',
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
						'three',
						// Pre-bundle the full Vue ecosystem so that raw primevue/*
						// subpath imports (e.g. primevue/menubar importing
						// @vue/runtime-core directly) resolve to the SAME instance
						// as the app's own `vue` import. Without this, two Vue
						// runtimes exist → "Symbol(route location)" not found and
						// Menubar renderSlot crashes.
						'vue',
						'vue-router',
						'@vue/runtime-core',
						'@vue/runtime-dom',
						'@vue/reactivity',
						'@vue/shared',
					],
					esbuildOptions: {
						plugins: [
							{
								name: 'handle-vite-worker-imports',
								setup(build) {
									build.onResolve({ filter: /\?worker$/ }, () => ({
										external: true,
									}))
								},
							},
						],
					},
				},
				// Place the Vite cache outside the installed tsculpt package
				// so it survives npm reinstalls and doesn't get confused.
				cacheDir: resolve(resolvedSculptDir, 'node_modules', '.vite-tsculpt'),
			})

			await server.listen()
			console.log(
				`\n  tsculpt dev server running at http://${merged.host || 'localhost'}:${merged.port || '5573'}`
			)
			console.log(`  Serving sculpt files from: ${resolvedSculptDir}\n`)
		} catch (error) {
			console.error('Failed to start dev server:', error instanceof Error ? error.message : error)
			process.exit(1)
		}
	})
