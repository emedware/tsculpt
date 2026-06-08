import { existsSync, rmSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { Command } from 'commander'
import dependencyInject from '../../vite/di'
import meshPlugin from '../../vite/mesh'
import paramMetadataInjector from '../../vite/paramMetadata'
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
					{
						// Inject the absolute sculpt-dir into the worker's glob
						// BEFORE vite:import-glob processes it (enforce: 'pre').
						name: 'tsculpt:inject-sculpt-glob',
						enforce: 'pre',
						transform(code, id) {
							if (id.includes('vite.worker')) {
								return code.replace(
									'/__TSCULPT_SCULPT_DIR__/',
									resolvedSculptDir + '/',
								)
							}
						},
					},
					vue.default(),
					paramMetadataInjector(),
					meshPlugin(),
					Components.default({
						dirs: [resolve(clientRoot, 'components')],
						globs: [`${clientRoot}/**/*.vue`],
						resolvers: [PrimeVueResolver()],
					}),
					dependencyInject(['ecmaPoly', 'earcut', 'jscad', 'clipper2', 'ts-extrude', 'ts-csg'], {
						algorithmImportBase,
					}),
				],
				define: merged.defaultExport
					? {
							__TSCULPT_DEFAULT_EXPORT__: JSON.stringify(merged.defaultExport),
						}
					: {},
				root: runtimeRoot,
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
