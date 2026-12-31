import { Command } from 'commander'
import { runBatch } from '../batch'
import { compileMesh, normalizeDiagnosticVerbosity } from '../compiler'
import { loadConfig, mergeConfig } from '../config'

function hasOwn(record: object, key: string): boolean {
	return Object.prototype.hasOwnProperty.call(record, key)
}

/** Assign as an own data property so prototype-named labels/unsafe keys stay ordinary keys. */
function setOwn(record: Record<string, unknown>, key: string, value: unknown): void {
	Object.defineProperty(record, key, {
		value,
		enumerable: true,
		writable: true,
		configurable: true,
	})
}

/** Build a fresh compile command. Exported so tests get independent option state. */
export function createCompileCommand(): Command {
	const collect = (value: string, previous: string[] = []) => [...previous, value]
	return new Command('compile')
		.description('Compile a sculpt file to a mesh')
		.argument('<file>', 'Path to the sculpt file')
		.option('-o, --output <file>', 'Output file path (default: stdout)')
		.option('-f, --format <format>', 'Output format (stl, obj, amf, dxf, svg, x3d, 3mf, separate)')
		.option(
			'-e, --export <name>',
			'Export name to use (default: default export; repeatable with --batch)',
			collect
		)
		.option('--params <json>', 'Parameters as JSON string (highest-precedence inline override)')
		.option('--params-file <path>', 'Portable YAML/JSON parameter document (version 1)')
		.option(
			'--presets-file <path>',
			'Presets document (version 1): named partial presets with parents, axes and variants'
		)
		.option(
			'--preset <name>',
			'Preset to compose from --presets-file (repeatable, in order)',
			collect
		)
		.option(
			'--lock <field>',
			'Lock a field against preset writes (stable id like model:Clearance or bare label; repeatable)',
			collect
		)
		.option(
			'--batch',
			'Expand the presets document axes/variants over the selected exports and write one output per combination'
		)
		.option('--variant <name>', 'Restrict --batch to this named variant (repeatable)', collect)
		.option('--out-dir <dir>', 'Output directory for --batch (required with --batch)')
		.option(
			'--manifest <path>',
			'Manifest JSON path for --batch (default: <out-dir>/manifest.json)'
		)
		.option(
			'--output-pattern <pattern>',
			'Batch output name pattern ({variant} {export} {ext} {axis:name}; default: {variant}-{export}.{ext})'
		)
		.option(
			'--save-params <path>',
			'Write the normalized effective parameters to this YAML/JSON path'
		)
		.option(
			'--param-alias <old=new>',
			'Alias migration for a renamed label, old=new (repeatable; overrides config paramAliases)',
			(value: string, previous: string[] = []) => [...previous, value]
		)
		.option('--verbose <level>', 'Minimum diagnostic severity to print (info, warn, error)', 'warn')
		.option('-c, --config <path>', 'Path to config file (default: discovered tsculpt.config.*)')
		.action(async (file, options) => {
			try {
				const config = await loadConfig(options.config)
				const verbose = normalizeDiagnosticVerbosity(options.verbose)
				const merged = mergeConfig(config, {
					output: options.output,
					format: options.format ?? config.defaultFormat,
					exportName:
						(Array.isArray(options.export) ? options.export[0] : options.export) ??
						config.defaultExport,
				})

				const inlineParams = options.params ? JSON.parse(options.params) : undefined
				if (
					inlineParams !== undefined &&
					(typeof inlineParams !== 'object' || inlineParams === null || Array.isArray(inlineParams))
				)
					throw new Error('--params must be a JSON object of label to value')

				// Alias migrations: config `paramAliases`, overridden per old
				// label by repeatable `--param-alias old=new` flags. The compiler
				// applies them per layer before merging (see compiler.ts).
				const cliAliases: Record<string, string> = {}
				for (const entry of (options.paramAlias ?? []) as string[]) {
					const eq = entry.indexOf('=')
					if (eq <= 0 || eq === entry.length - 1)
						throw new Error(`--param-alias "${entry}" must be in the form old=new`)
					const oldLabel = entry.slice(0, eq)
					const newLabel = entry.slice(eq + 1)
					if (hasOwn(cliAliases, oldLabel) && cliAliases[oldLabel] !== newLabel)
						throw new Error(`conflicting --param-alias values for "${oldLabel}"`)
					setOwn(cliAliases, oldLabel, newLabel)
				}
				const mergedAliases = { ...config.paramAliases, ...cliAliases }
				const paramAliases = Object.keys(mergedAliases).length ? mergedAliases : undefined

				// Layering (lowest to highest): project defaultParams, then the
				// --params-file document, then explicit --params. The compiler
				// re-resolves these layers (plus ordered profiles) into one typed
				// snapshot before calling the export, exposing the winning
				// source per label. Project defaults and inline overrides always
				// stay separate layers so aliases apply per layer before merging
				// (an inline old spelling overrides a canonical project default
				// instead of conflicting with it).
				const projectParams = config.defaultParams ?? {}

				if (options.batch) {
					if (!options.presetsFile)
						throw new Error(
							'--batch requires --presets-file (axes/variants come from the presets document)'
						)
					if (!options.outDir) throw new Error('--batch requires --out-dir')
					// Export fallback order (same as the manifest's own `exports`):
					// CLI `--export` (repeatable) wins, then the document's
					// `exports`, then the project `defaultExport` (`merged.exportName`
					// carries the CLI first value or the config default).
					const batchFallbackExport = merged.exportName
					await runBatch(file, {
						presetsFile: options.presetsFile,
						outDir: options.outDir,
						manifest: options.manifest,
						outputPattern: options.outputPattern,
						format: merged.format as
							| 'stl'
							| 'obj'
							| 'amf'
							| 'dxf'
							| 'svg'
							| 'x3d'
							| '3mf'
							| 'separate',
						exports: options.export,
						defaultExport: batchFallbackExport,
						variants: options.variant,
						presetLocks: options.lock,
						params: projectParams,
						inlineParams,
						paramsFile: options.paramsFile,
						paramAliases,
						verbose,
					})
					return
				}

				await compileMesh(file, {
					output: merged.output,
					format: merged.format as
						| 'stl'
						| 'obj'
						| 'amf'
						| 'dxf'
						| 'svg'
						| 'x3d'
						| '3mf'
						| 'separate',
					exportName: merged.exportName,
					params: projectParams,
					inlineParams,
					paramsFile: options.paramsFile,
					presetsFile: options.presetsFile,
					presetNames: options.preset,
					presetLocks: options.lock,
					saveParams: options.saveParams,
					paramAliases,
					verbose,
				})
			} catch (error) {
				console.error('Compilation failed:', error instanceof Error ? error.message : error)
				process.exit(1)
			}
		})
}

export const compileCommand = createCompileCommand()
