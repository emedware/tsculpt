import { Command } from 'commander'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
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
			const config = await loadConfig(options.config ? require('path').dirname(options.config) : undefined)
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

			const server = await createServer({
				plugins: [
					vue.default(),
					paramMetadataInjector(),
					meshPlugin(),
					Components.default({
						dirs: [resolve(clientRoot, 'components')],
						globs: [`${clientRoot}/**/*.vue`],
						resolvers: [PrimeVueResolver()],
					}),
					dependencyInject(
						['ecmaPoly', 'earcut', 'jscad', 'clipper2', 'ts-extrude', 'ts-csg'],
						{ algorithmImportBase }
					),
				],
				define: merged.defaultExport ? {
					'__TSCULPT_DEFAULT_EXPORT__': JSON.stringify(merged.defaultExport)
				} : {},
				root: runtimeRoot,
				server: {
					port: parseInt(merged.port || '5173', 10),
					host: merged.host || 'localhost',
					fs: {
						allow: [runtimeRoot, resolvedSculptDir],
					},
					headers: {
						'Cross-Origin-Opener-Policy': 'same-origin',
						'Cross-Origin-Embedder-Policy': 'require-corp',
					},
				},
				resolve: {
					alias: {
						'@client': clientRoot,
						'@tsculpt': coreRoot,
						'@worker': workerRoot,
						'@meta': metaModule,
					},
				},
				assetsInclude: ['**/*.amf', '**/*.dxf', '**/*.obj', '**/*.stl', '**/*.svg', '**/*.wasm', '**/*.x3d'],
				optimizeDeps: {
					exclude: ['example/*.ts', `${sculptDir}/*.ts`],
				},
			})

			await server.listen()
			console.log(`\n  tsculpt dev server running at http://${merged.host || 'localhost'}:${merged.port || '5173'}`)
			console.log(`  Serving sculpt files from: ${resolvedSculptDir}\n`)
		} catch (error) {
			console.error('Failed to start dev server:', error instanceof Error ? error.message : error)
			process.exit(1)
		}
	})
