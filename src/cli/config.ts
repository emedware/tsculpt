import { randomUUID } from 'node:crypto'
import type { Stats } from 'node:fs'
import { readFile, stat, unlink, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, extname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

// `require` for the `typescript` dependency (external in the CLI bundle, as
// in compiler.ts). The bundled CJS CLI and Vitest provide `__filename`; the
// tsc ESM output does not, so fall back to this module's file URL there.
// The guarded branch is never evaluated in the CJS bundle (where
// `import.meta.url` is meaningless), and vice versa.
const require = createRequire(
	typeof __filename !== 'undefined' ? __filename : fileURLToPath(import.meta.url)
)

export interface TsculptConfig {
	/** Default export name to use */
	defaultExport?: string
	/** Default output format */
	defaultFormat?: 'stl' | 'obj' | 'amf' | 'dxf' | 'svg' | 'x3d' | '3mf' | 'separate'
	/** Default output directory */
	outputDir?: string
	/** Sculpt files directory */
	sculptDir?: string
	/** Default port for dev server */
	port?: string
	/** Default host for dev server */
	host?: string
	/** Default parameters for sculpt functions */
	defaultParams?: Record<string, unknown>
	/** Alias migrations for renamed labels (old label -> current label). */
	paramAliases?: Record<string, string>
}

const DEFAULT_CONFIG: TsculptConfig = {
	defaultFormat: 'stl',
	sculptDir: '.',
	port: '5573',
	host: 'localhost',
}

/** Files searched (in order) when no explicit config file is given. */
const DISCOVERY_FILES = [
	'tsculpt.config.js',
	'tsculpt.config.cjs',
	'tsculpt.config.mjs',
	'tsculpt.config.json',
	'tsculpt.config.ts',
] as const

const SUPPORTED_EXTENSIONS = new Set(['.js', '.cjs', '.mjs', '.json', '.ts', '.mts', '.cts'])
const CONFIG_STRING_KEYS = ['defaultExport', 'outputDir', 'sculptDir', 'port', 'host'] as const
const CONFIG_FORMATS = new Set(['stl', 'obj', 'amf', 'dxf', 'svg', 'x3d', '3mf', 'separate'])

interface CacheEntry {
	mtimeMs: number
	size: number
	config: TsculptConfig
}

/**
 * Cache keyed by resolved config path, validated against the file's current
 * `mtimeMs`/`size` on every load. A later call for a different path never
 * reuses another path's values, and an edited file is re-evaluated.
 */
const configCache = new Map<string, CacheEntry>()

/** Drop every cached config (mainly useful for tests and long-lived hosts). */
export function clearConfigCache(): void {
	configCache.clear()
}

function fail(configPath: string, detail: string): never {
	throw new Error(`Failed to load config from ${configPath}: ${detail}`)
}

function errorDetail(error: unknown): string {
	return error instanceof Error ? error.message : String(error)
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Assign as an own data property so prototype-named/unsafe alias keys stay ordinary keys. */
function setOwn(record: Record<string, unknown>, key: string, value: unknown): void {
	Object.defineProperty(record, key, {
		value,
		enumerable: true,
		writable: true,
		configurable: true,
	})
}

/**
 * Validate an evaluated config value and merge it over the documented
 * defaults. Unknown keys are ignored with a warning (so a copied
 * `tsculpt.config.example.json` carrying a `$schema` key still loads);
 * wrongly typed known keys and an unsupported `defaultFormat` are errors.
 */
function validateConfig(raw: unknown, configPath: string): TsculptConfig {
	if (!isPlainObject(raw)) {
		fail(configPath, 'expected a config object (e.g. `export default { ... }`)')
	}

	const validated: TsculptConfig = {}
	for (const key of CONFIG_STRING_KEYS) {
		const value = raw[key]
		if (value === undefined) continue
		if (typeof value !== 'string') {
			const got = Array.isArray(value) ? 'array' : typeof value
			fail(configPath, `"${key}" must be a string, got ${got}`)
		}
		validated[key] = value as string
	}

	if (raw.defaultFormat !== undefined) {
		if (typeof raw.defaultFormat !== 'string' || !CONFIG_FORMATS.has(raw.defaultFormat)) {
			fail(
				configPath,
				`"defaultFormat" must be one of ${[...CONFIG_FORMATS].join(', ')}, got ${JSON.stringify(raw.defaultFormat)}`
			)
		}
		validated.defaultFormat = raw.defaultFormat as TsculptConfig['defaultFormat']
	}

	if (raw.defaultParams !== undefined) {
		if (!isPlainObject(raw.defaultParams)) {
			fail(configPath, '"defaultParams" must be a plain object')
		}
		validated.defaultParams = raw.defaultParams
	}

	if (raw.paramAliases !== undefined) {
		if (!isPlainObject(raw.paramAliases)) {
			fail(configPath, '"paramAliases" must be a plain object mapping old labels to new labels')
		}
		const aliases: Record<string, string> = {}
		for (const [oldLabel, newLabel] of Object.entries(raw.paramAliases)) {
			if (oldLabel === '' || typeof newLabel !== 'string' || newLabel === '') {
				fail(configPath, '"paramAliases" must map each old label to a non-empty new label string')
			}
			setOwn(aliases, oldLabel, newLabel)
		}
		validated.paramAliases = aliases
	}

	const known = new Set<string>([
		...CONFIG_STRING_KEYS,
		'defaultFormat',
		'defaultParams',
		'paramAliases',
	])
	const unknownKeys = Object.keys(raw).filter((key) => !known.has(key))
	if (unknownKeys.length > 0) {
		console.warn(`tsculpt config ${configPath}: ignoring unknown key(s): ${unknownKeys.join(', ')}`)
	}

	return { ...DEFAULT_CONFIG, ...validated }
}

/**
 * Accept the shapes user configs are written in: the value itself, an ES
 * module namespace / interop object with a `default` export, or a
 * (possibly async) factory function returning / resolving to either.
 */
async function unwrapConfig(raw: unknown): Promise<unknown> {
	let value: unknown = raw
	if (typeof value === 'function') value = await (value as () => unknown)()
	if (isPlainObject(value) && 'default' in value) {
		value = value.default
		if (typeof value === 'function') value = await (value as () => unknown)()
	}
	return value
}

function evaluateCjs(configPath: string, source: string): unknown {
	const moduleObject: { exports: unknown } = { exports: {} }
	// `require` is rooted at the config file so its relative requires resolve
	// beside it. Evaluating the source directly (instead of `require(path)`)
	// sidesteps Node's require cache, so an edited file always re-evaluates.
	const localRequire = createRequire(pathToFileURL(configPath).href)
	try {
		const evaluate = new Function(
			'module',
			'exports',
			'require',
			'__filename',
			'__dirname',
			source
		) as (...args: unknown[]) => void
		evaluate(moduleObject, moduleObject.exports, localRequire, configPath, dirname(configPath))
	} catch (error) {
		fail(configPath, errorDetail(error))
	}
	return moduleObject.exports
}

async function importEsmFile(
	filePath: string,
	cacheKey: string,
	displayPath: string = filePath
): Promise<unknown> {
	try {
		// The query busts Node's ESM module cache when the file changed, so a
		// re-load in the same process evaluates the current source. Resolving
		// through a file URL percent-encodes paths containing spaces or `#`.
		return await import(/* @vite-ignore */ `${pathToFileURL(filePath).href}?${cacheKey}`)
	} catch (error) {
		// A transpiled TS config is imported from a short-lived temp module;
		// report the config the user named rather than that temp path.
		const detail =
			displayPath === filePath
				? errorDetail(error)
				: errorDetail(error).split(filePath).join(displayPath)
		return fail(displayPath, detail)
	}
}

/** Read a config's source text, reporting fs failures against the config path. */
async function readConfigSource(configPath: string): Promise<string> {
	try {
		return await readFile(configPath, 'utf-8')
	} catch (error) {
		return fail(configPath, errorDetail(error))
	}
}

/** Nearest package.json `type` at or above `dir`, following Node's rules. */
async function nearestPackageType(dir: string): Promise<string | undefined> {
	let current = resolve(dir)
	for (;;) {
		try {
			const parsed: unknown = JSON.parse(await readFile(resolve(current, 'package.json'), 'utf-8'))
			return isPlainObject(parsed) && typeof parsed.type === 'string' ? parsed.type : undefined
		} catch (error) {
			const code = (error as NodeJS.ErrnoException).code
			if (code !== 'ENOENT' && code !== 'ENOTDIR') return undefined
		}
		const parent = dirname(current)
		if (parent === current) return undefined
		current = parent
	}
}

/**
 * Transpile a TS config with the existing `typescript` dependency (the same
 * `transpileModule` approach as compiler.ts).
 *
 * `.cts` is CommonJS and is evaluated in place (its `require` is rooted at the
 * config file). Other TS extensions are ESM and are evaluated from a uniquely
 * named temp module beside the config — so relative imports resolve as they
 * would from the config itself — and only that temp file is removed afterward.
 */
async function evaluateTsConfig(
	configPath: string,
	source: string,
	cacheKey: string
): Promise<unknown> {
	const isCjs = extname(configPath).toLowerCase() === '.cts'
	const ts = require('typescript') as {
		ModuleKind: { CommonJS: unknown; ESNext: unknown }
		ScriptTarget: { ES2022: unknown }
		transpileModule: (
			input: string,
			options: { compilerOptions: Record<string, unknown>; reportDiagnostics?: boolean }
		) => { outputText: string; diagnostics?: readonly { messageText?: unknown }[] }
	}
	const result = ts.transpileModule(source, {
		compilerOptions: {
			// Deliberately no `moduleResolution`: `Bundler` is rejected with
			// CommonJS (`TS5095`), and `transpileModule` does not resolve
			// imports anyway — Node resolves the emitted specifiers.
			module: isCjs ? ts.ModuleKind.CommonJS : ts.ModuleKind.ESNext,
			target: ts.ScriptTarget.ES2022,
			esModuleInterop: true,
			allowSyntheticDefaultImports: true,
			skipLibCheck: true,
		},
		reportDiagnostics: true,
	})
	if (result.diagnostics && result.diagnostics.length > 0) {
		const message =
			typeof result.diagnostics[0].messageText === 'string'
				? result.diagnostics[0].messageText
				: JSON.stringify(result.diagnostics[0].messageText)
		return fail(configPath, `TypeScript transpile failed: ${message}`)
	}

	if (isCjs) return evaluateCjs(configPath, result.outputText)

	const tempPath = `${configPath}.${randomUUID()}.temp.mjs`
	try {
		await writeFile(tempPath, result.outputText, { flag: 'wx' })
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== 'EEXIST') await unlink(tempPath).catch(() => {})
		return fail(configPath, errorDetail(error))
	}
	try {
		return await importEsmFile(tempPath, `tsculpt-config=${cacheKey}`, configPath)
	} finally {
		await unlink(tempPath).catch(() => {})
	}
}

async function evaluateConfigFile(configPath: string, cacheKey: string): Promise<unknown> {
	const extension = extname(configPath).toLowerCase()
	if (extension === '.json') {
		try {
			return JSON.parse(await readFile(configPath, 'utf-8')) as unknown
		} catch (error) {
			return fail(configPath, errorDetail(error))
		}
	}
	if (extension === '.cjs') return evaluateCjs(configPath, await readConfigSource(configPath))
	if (extension === '.ts' || extension === '.mts' || extension === '.cts') {
		return evaluateTsConfig(configPath, await readConfigSource(configPath), cacheKey)
	}
	// `.mjs` is always ESM; `.js` follows the nearest package.json `type`,
	// exactly as Node itself would load it.
	const isEsm =
		extension === '.mjs' ||
		(extension === '.js' && (await nearestPackageType(dirname(configPath))) === 'module')
	return isEsm
		? importEsmFile(configPath, `tsculpt-config=${cacheKey}`)
		: evaluateCjs(configPath, await readConfigSource(configPath))
}

async function loadConfigFile(configPath: string, fileStat: Stats): Promise<TsculptConfig> {
	const cacheKey = `${fileStat.mtimeMs}-${fileStat.size}`
	const cached = configCache.get(configPath)
	if (cached && cached.mtimeMs === fileStat.mtimeMs && cached.size === fileStat.size) {
		return { ...cached.config }
	}
	const evaluated = await evaluateConfigFile(configPath, cacheKey)
	let unwrapped: unknown
	try {
		// A factory export (or an `await`ed default) can throw; report it
		// against the config path like every other load failure.
		unwrapped = await unwrapConfig(evaluated)
	} catch (error) {
		return fail(configPath, errorDetail(error))
	}
	const config = validateConfig(unwrapped, configPath)
	configCache.set(configPath, { mtimeMs: fileStat.mtimeMs, size: fileStat.size, config })
	return { ...config }
}

async function loadDiscoveredConfig(dir: string): Promise<TsculptConfig> {
	for (const name of DISCOVERY_FILES) {
		const candidate = resolve(dir, name)
		try {
			const fileStat = await stat(candidate)
			if (fileStat.isFile()) return loadConfigFile(candidate, fileStat)
		} catch (error) {
			const code = (error as NodeJS.ErrnoException).code
			if (code !== 'ENOENT' && code !== 'ENOTDIR') {
				return fail(candidate, errorDetail(error))
			}
		}
	}
	return { ...DEFAULT_CONFIG }
}

export interface LoadConfigOptions {
	/** Base directory that relative config paths resolve against (default: `process.cwd()`). */
	cwd?: string
}

/**
 * Load tsculpt configuration.
 *
 * - `loadConfig()` / `loadConfig(dir)` — discover
 *   `tsculpt.config.{js,cjs,mjs,json,ts}` (in that order) in the directory
 *   (default: current working directory) and fall back to the documented
 *   defaults when none exists.
 * - `loadConfig(path)` with a path to a supported config file
 *   (`-c`/`--config`) — load exactly that file; a missing or unsupported
 *   file is an error rather than a silent fall back to defaults. An
 *   existing directory path runs the discovery search inside it, so the
 *   earlier `loadConfig(dir)` / `-c <dir>` usage keeps working.
 *
 * Supported files: `.json`, `.cjs` (`module.exports`), `.mjs` / ESM `.js`
 * (`export default`; `.js` follows the nearest package.json `type` as Node
 * does), and `.ts`/`.mts`/`.cts` transpiled with the `typescript`
 * dependency. The exported value may be a plain object or a (possibly
 * async) function returning one. Results are cached per resolved path and
 * re-evaluated when the file changes.
 */
export async function loadConfig(
	configPathOrDir?: string,
	options: LoadConfigOptions = {}
): Promise<TsculptConfig> {
	const baseDir = resolve(options.cwd ?? process.cwd())
	if (configPathOrDir === undefined) return loadDiscoveredConfig(baseDir)

	const resolved = resolve(baseDir, configPathOrDir)
	let fileStat: Stats
	try {
		fileStat = await stat(resolved)
	} catch (error) {
		const code = (error as NodeJS.ErrnoException).code
		if (code === 'ENOENT' || code === 'ENOTDIR') {
			return fail(resolved, 'config file not found')
		}
		return fail(resolved, errorDetail(error))
	}

	if (fileStat.isDirectory()) return loadDiscoveredConfig(resolved)

	const extension = extname(resolved).toLowerCase()
	if (!SUPPORTED_EXTENSIONS.has(extension)) {
		fail(
			resolved,
			`unsupported config extension "${extension || '(none)'}"; supported: ${[...SUPPORTED_EXTENSIONS].join(', ')}`
		)
	}
	return loadConfigFile(resolved, fileStat)
}

export function mergeConfig<T extends Record<string, unknown>>(
	config: TsculptConfig,
	options: T
): T & TsculptConfig {
	const definedOptions = Object.fromEntries(
		Object.entries(options).filter(([, value]) => value !== undefined)
	) as T

	return {
		...config,
		...definedOptions,
	}
}
