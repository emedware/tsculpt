import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { serialize as serializeAMF } from '@jscad/amf-serializer'
import { serialize as serializeDXF } from '@jscad/dxf-serializer'
import modeling from '@jscad/modeling'
import { serialize as serializeOBJ } from '@jscad/obj-serializer'
import { serialize as serializeSTL } from '@jscad/stl-serializer'
import { serialize as serializeSVG } from '@jscad/svg-serializer'
import { serialize as serializeX3D } from '@jscad/x3d-serializer'
import { algorithmModules } from '../algorithms/registry'
import { type MeshType, type Vector3 } from '../core'
import {
	type ParameterFieldLock,
	type ResolvedParameterPreset,
	composeParameterPresets,
	parameterFieldAddressKey,
	parameterPresetMap,
	parseParameterPresetDocumentText,
} from '../core/configuration-presets'
import {
	errorDiagnostics,
	formatDiagnostics,
	recordDiagnostic,
	withDiagnostics,
	withModuleInitialization,
} from '../core/diagnostics'
import { globalsConfig } from '../core/globals'
import {
	calibrationRecordsFromModule,
	manufacturingGlobalsConfig,
	standardPrintFeatureDeclarationFromModule,
	standardPrintFeatureHostReport,
	standardPrintFeatureHostRequest,
	withPrintingEvaluation,
} from '../core/manufacturing'
import { type ModuleGlobalValues, mergeModuleGlobalValues } from '../core/module-globals'
import {
	decodeParameterDocument,
	encodeParameterDocument,
	normalizeParameterSnapshot,
	parseParameterDocumentText,
	resolveParameterLayers,
} from '../core/parameter-files'
import { registerRuntimeAlgorithms } from '../core/ts/algorithmOrder'
import { resolveComputable } from '../core/ts/async'
import {
	type ParametersConfig,
	flattenModelValues,
	formatParameterConflicts,
	nestModelValues,
	reconstructParameterArguments,
} from '../core/types/parameters'
import { serializeBinaryStl } from '../io/binary-stl'
import { type MultipartExportOptions, exportMultipart } from '../io/multipart-export'
import { moduleGlobalDescriptorsFromModule } from '../meta'
import {
	extractParameterMetadata,
	injectGlobalRegistrationDescriptors,
} from '../vite/paramMetadata'

// The bundled CJS CLI and Vitest provide `__filename`; unbundled ESM (tsx,
// tsc output) does not, so fall back to this module's file URL there.
const modulePath = typeof __filename !== 'undefined' ? __filename : fileURLToPath(import.meta.url)
const require = createRequire(modulePath)

/** Structural subset of the `typescript` module used by rewriteTsculptImports. */
interface TsNode {
	moduleSpecifier?: TsStringLiteralNode
	arguments?: readonly TsNode[]
	expression?: { kind: number }
	moduleReference?: { expression?: TsStringLiteralNode }
}
interface TsStringLiteralNode extends TsNode {
	text: string
	getStart(sourceFile?: unknown): number
	getEnd(): number
}
interface TsModule {
	ScriptTarget: { ES2022: unknown }
	SyntaxKind: { ImportKeyword: number }
	createSourceFile(name: string, code: string, target: unknown, setParentNodes: boolean): unknown
	isImportDeclaration(node: TsNode): boolean
	isExportDeclaration(node: TsNode): boolean
	isCallExpression(node: TsNode): boolean
	isImportEqualsDeclaration(node: TsNode): boolean
	isExternalModuleReference(node: unknown): boolean
	isStringLiteral(node: TsNode): node is TsNode & TsStringLiteralNode
	forEachChild(node: TsNode, cb: (n: TsNode) => void): void
}

export interface CompileOptions {
	output?: string
	format: 'stl' | 'obj' | 'amf' | 'dxf' | 'svg' | 'x3d' | '3mf' | 'separate'
	exportName?: string
	params?: Record<string, unknown>
	/** Explicit inline `--params` values (highest layer; separate from project `params` defaults). */
	inlineParams?: Record<string, unknown>
	/** Portable YAML/JSON parameter document path (`--params-file`). Validated and normalized before any output write. */
	paramsFile?: string
	/** Normalized parameter document output path (`--save-params`). Written on a separate path from geometry. */
	saveParams?: string
	/** Ordered named profile layers (lowest first) merged between project defaults and the document. */
	profiles?: { values: Record<string, unknown>; source: string }[]
	/** Presets document (`--presets-file`): named partial snapshots with parents. */
	presetsFile?: string
	/** Ordered preset names to compose from `presetsFile` (repeatable `--preset`). */
	presetNames?: string[]
	/** Fields locked against preset writes (structured addresses or ids/bare model labels). */
	presetLocks?: ParameterFieldLock[]
	/** Pre-resolved preset snapshots (batch variants); skips file reading. */
	presetSnapshots?: ResolvedParameterPreset[]
	/**
	 * Declared module-global field descriptors keyed by module identity. When
	 * omitted, built-in registrations, statically extracted registrations and
	 * runtime module metadata are used; unknown modules are rejected.
	 */
	moduleConfigs?: Record<
		string,
		ParametersConfig | { fields: ParametersConfig | Record<string, unknown> }
	>
	/** Minimum diagnostic severity printed to stderr (`--verbose`); defaults to `warn`. */
	verbose?: DiagnosticVerbosity
	/** Alias for `verbose`. */
	verbosity?: DiagnosticVerbosity
}

type JSCADVertex = [number, number, number]
const { geom3, poly3 } = modeling.geometries

const serializers = {
	stl: serializeSTL,
	obj: serializeOBJ,
	amf: serializeAMF,
	dxf: serializeDXF,
	svg: serializeSVG,
	x3d: serializeX3D,
}

/** Write `buffer` to `target` atomically: write a unique sibling temp file, then rename over the target. A failure before the rename leaves any preexisting target untouched. */
export async function writeAtomicFile(target: string, buffer: Buffer | string): Promise<void> {
	const tempPath = `${target}.${randomUUID()}.tmp`
	try {
		await writeFile(tempPath, buffer, { flag: 'wx' })
		await rename(tempPath, target)
	} catch (error) {
		await unlink(tempPath).catch(() => {})
		throw error
	}
}

/**
 * Resolve the effective parameter layers into one typed snapshot.
 *
 * Order (lowest to highest): project `defaultParams` (`params`), ordered
 * profiles, document values, explicit inline `--params`; declaration
 * defaults are supplied later by reconstruction. Project defaults and inline
 * overrides stay separate layers so alias migration applies per layer before
 * merging. With no document or profiles the legacy merged `params`
 * path is preserved verbatim.
 *
 * When a `--params-file` document is supplied (or profiles/library
 * config are given), every layer is validated against the declared config and
 * normalized into one snapshot before the selected export is called. The
 * winning source per label is exposed so callers can display it.
 */
export interface ResolvedCompileParameters {
	/** Flat model map passed to per-export reconstruction. */
	params: Record<string, unknown>
	/** Model-only values, validated against the declared config. */
	model: Record<string, unknown>
	/** Validated structured module-global overrides keyed by module identity. */
	globals: ModuleGlobalValues
	/** The normalized typed snapshot (`model` / `globals` kept separate). */
	snapshot: import('../core/parameter-files').ParameterSnapshot
	/** Winning source per (canonical) label, lowest-to-highest layering. */
	sources: Record<string, string>
}

const BUILTIN_MODULE_CONFIGS: Record<string, ParametersConfig> = {
	'tsculpt/generation': globalsConfig,
	'tsculpt/manufacturing': manufacturingGlobalsConfig,
}

function staticModuleConfigs(
	extracted: ReturnType<typeof extractParameterMetadata>
): Record<string, ParametersConfig | { fields: ParametersConfig | Record<string, unknown> }> {
	const out: Record<
		string,
		ParametersConfig | { fields: ParametersConfig | Record<string, unknown> }
	> = {
		...BUILTIN_MODULE_CONFIGS,
	}
	for (const [moduleId, descriptor] of Object.entries(extracted.globals ?? {}))
		out[moduleId] = descriptor.fields
	return out
}

/**
 * Module-global configs usable for preflight validation before the sculpt
 * module is imported: explicit `moduleConfigs`, built-ins, and statically
 * extracted registrations.
 */
export function preflightModuleConfigs(
	options: Pick<CompileOptions, 'moduleConfigs'>,
	extracted: ReturnType<typeof extractParameterMetadata>
): Record<string, ParametersConfig | { fields: ParametersConfig | Record<string, unknown> }> {
	return options.moduleConfigs ?? staticModuleConfigs(extracted)
}

const IMPORT_SPECIFIER =
	/(?:^|\n)\s*(?:import\s+(?:[^'"]*?\s+from\s+)?|export\s+[^'"]*?\s+from\s+)['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)/g

async function resolveImportTarget(
	fromFile: string,
	specifier: string
): Promise<string | undefined> {
	const stem = specifier.replace(/\.(js|mjs|cjs|jsx)$/, '')
	const tryRead = async (candidate: string): Promise<boolean> => {
		try {
			await readFile(candidate, 'utf-8')
			return true
		} catch {
			return false
		}
	}
	if (specifier.startsWith('.')) {
		const base = resolve(dirname(fromFile), specifier)
		const candidates = [base]
		if (base !== stem) candidates.push(resolve(dirname(fromFile), stem))
		if (!/\.[a-z]+$/i.test(base)) {
			for (const ext of ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']) {
				candidates.push(base + ext)
				candidates.push(resolve(dirname(fromFile), stem) + ext)
			}
			for (const ext of ['.ts', '.tsx', '.js', '.mjs']) candidates.push(join(base, `index${ext}`))
		}
		for (const candidate of candidates) if (await tryRead(candidate)) return candidate
		return undefined
	}
	if (specifier.startsWith('node:')) return undefined
	try {
		const require = createRequire(fromFile)
		return require.resolve(specifier)
	} catch {
		return undefined
	}
}

/**
 * Statically discover module-global registrations in modules imported by a
 * sculpt entry (relative modules and packaged providers), without executing
 * geometry. Used so preflight validation accepts provider globals that are
 * not re-exported by the sculpt file itself.
 */
export async function discoverImportedModuleConfigs(
	entryPath: string,
	source: string,
	diagnostics: string[] = []
): Promise<
	Record<string, ParametersConfig | { fields: ParametersConfig | Record<string, unknown> }>
> {
	const out: Record<
		string,
		ParametersConfig | { fields: ParametersConfig | Record<string, unknown> }
	> = {}
	const seen = new Set<string>([resolve(entryPath)])
	const visit = async (filePath: string, code: string): Promise<void> => {
		const specifiers = new Set<string>()
		for (const match of code.matchAll(IMPORT_SPECIFIER))
			specifiers.add((match[1] ?? match[2] ?? '').trim())
		for (const specifier of specifiers) {
			if (
				!specifier ||
				specifier.endsWith('.css') ||
				specifier.endsWith('.json') ||
				specifier === 'tsculpt' ||
				specifier.startsWith('tsculpt/') ||
				specifier === '@tsculpt' ||
				specifier.startsWith('@tsculpt/')
			)
				continue
			const target = await resolveImportTarget(filePath, specifier)
			if (!target || seen.has(target)) continue
			seen.add(target)
			let text: string
			try {
				text = await readFile(target, 'utf-8')
			} catch {
				continue
			}
			const imported = extractParameterMetadata(text, { filePath: target })
			for (const diagnostic of imported.discoveryDiagnostics) diagnostics.push(diagnostic)
			for (const [moduleId, descriptor] of Object.entries(imported.globals ?? {}))
				out[moduleId] = descriptor.fields
			await visit(target, text)
		}
	}
	await visit(entryPath, source)
	// Expose the full registration metadata too so caller can add field defaults if needed.
	return out
}

/** Project defaults/profiles may supply a structured snapshot or model-only values. */
function parameterDefaults(
	values: Record<string, unknown>,
	source: string
): import('../core/parameter-files').ParameterSnapshot {
	if (
		!Object.prototype.hasOwnProperty.call(values, 'model') &&
		!Object.prototype.hasOwnProperty.call(values, 'globals')
	)
		return { model: values, globals: {} }
	for (const key of Object.keys(values))
		if (key !== 'model' && key !== 'globals')
			throw new Error(`${source}: unknown parameter bucket "${key}"`)
	for (const key of ['model', 'globals']) {
		const bucket = values[key]
		if (bucket !== undefined && (!bucket || typeof bucket !== 'object' || Array.isArray(bucket)))
			throw new Error(`${source}: "${key}" must be a mapping`)
	}
	return {
		model: (values.model ?? {}) as Record<string, unknown>,
		globals: (values.globals ?? {}) as ModuleGlobalValues,
	}
}

export function resolveCompileParameters(
	options: CompileOptions,
	config: Record<string, import('../core/types/parameters').ParameterConfig>,
	document?: import('../core/parameter-files').ParameterDocument | null
): ResolvedCompileParameters {
	// `params` carries project `defaultParams`; `inlineParams` carries explicit
	// `--params`. When a legacy caller passes only a pre-merged `params`,
	// layering still resolves the document above it and the inline layer last
	// (usually empty). Keeping the layers separate preserves winning-source
	// provenance per property path.
	const projectDefaults = parameterDefaults(options.params ?? {}, 'project defaultParams')
	const projectValues = projectDefaults.model
	const documentValues = document?.model ?? {}
	const inlineValues = options.inlineParams ?? {}
	const profileDefaults = (options.profiles ?? []).map((p) => ({
		snapshot: parameterDefaults(p.values, p.source),
		source: p.source,
	}))
	const profileLayers = profileDefaults.map((p) => ({ values: p.snapshot.model, source: p.source }))
	// Resolved presets (--presets-file / batch variants) are named partial
	// snapshots layered above profiles and below the document, exactly like
	// profiles — locks were already applied during resolution, so a locked
	// field simply does not appear in the preset layer.
	const presetSnapshots = options.presetSnapshots ?? []
	const presetLayers = presetSnapshots.map((p) => ({
		values: p.snapshot.model,
		source: `preset:${p.name}`,
	}))
	// Layer resolution flattens each nested model layer per leaf so later
	// sources win per property path while rejecting literal dotted keys.
	const layered = resolveParameterLayers([
		{ values: projectValues, source: 'project defaultParams' },
		...profileLayers,
		...presetLayers,
		...(document
			? [
					{
						values: documentValues,
						source: `params-file:${options.paramsFile ?? '<document>'}`,
					},
				]
			: []),
		{ values: inlineValues, source: 'params (--params)' },
	])
	const mergeGlobals = (): ModuleGlobalValues => {
		let out: ModuleGlobalValues = projectDefaults.globals
		for (const p of profileDefaults) out = mergeModuleGlobalValues(out, p.snapshot.globals)
		for (const p of presetSnapshots) out = mergeModuleGlobalValues(out, p.snapshot.globals ?? {})
		if (document?.globals) out = mergeModuleGlobalValues(out, document.globals)
		return out
	}
	const snapshot = normalizeParameterSnapshot(
		{
			model: nestModelValues(layered.values),
			globals: mergeGlobals(),
		},
		config,
		{
			path: options.paramsFile ?? options.presetsFile ?? '<params>',
			moduleConfigs: options.moduleConfigs,
			globalsConfig: options.moduleConfigs,
		}
	)
	const params: Record<string, unknown> = { ...flattenModelValues(snapshot.model) }
	const sources: Record<string, string> = { ...layered.sources }
	for (const preset of presetSnapshots) {
		for (const [id, name] of Object.entries(preset.provenance)) {
			if (id.startsWith('model:') && sources[id.slice(6)]?.startsWith('preset:'))
				sources[id.slice(6)] = `preset:${name}`
		}
	}
	for (const layer of [
		{ values: projectDefaults.globals, source: 'project defaultParams' },
		...profileDefaults.map((p) => ({ values: p.snapshot.globals, source: p.source })),
		...presetSnapshots.map((p) => ({
			values: p.snapshot.globals,
			source: `preset:${p.name}`,
			provenance: p.provenance,
		})),
		{
			values: document?.globals ?? {},
			source: `params-file:${options.paramsFile ?? '<document>'}`,
		},
	]) {
		for (const id of Object.keys(flattenGlobals(layer.values))) {
			const provenance =
				'provenance' in layer ? (layer.provenance as Record<string, string>) : undefined
			sources[id] = provenance?.[id] ? `preset:${provenance[id]}` : layer.source
		}
	}
	return {
		params,
		model: snapshot.model,
		globals: snapshot.globals as ModuleGlobalValues,
		snapshot,
		sources,
	}
}

function flattenGlobals(globals: ModuleGlobalValues): Record<string, unknown> {
	const out: Record<string, unknown> = {}
	for (const [moduleId, bucket] of Object.entries(globals ?? {})) {
		for (const [path, value] of Object.entries(flattenModelValues(bucket))) {
			const address = { scope: 'global' as const, module: moduleId, path: path.split('.') }
			out[parameterFieldAddressKey(address)] = value
		}
	}
	return out
}

/**
 * Transpile sculpt source to a uniquely named temporary `.mjs` beside the
 * source (so relative imports resolve as from the source itself), point
 * bare `tsculpt` imports at this bundle, and write it exclusively.
 * Returns the temp path; the caller owns deleting it. On a write failure
 * after creation the partial file is removed; on EEXIST the preexisting
 * file is not ours and is left untouched.
 */
async function writeTranspiledSculptModule(
	resolvedPath: string,
	fileContent: string,
	inserts: readonly import('../vite/paramMetadata').GlobalRegistrationInsert[] = []
): Promise<string> {
	// Transpile TypeScript to JavaScript
	const ts = require('typescript')
	fileContent = injectGlobalRegistrationDescriptors(fileContent, inserts)
	const result = ts.transpileModule(fileContent, {
		compilerOptions: {
			module: ts.ModuleKind.ESNext,
			target: ts.ScriptTarget.ES2022,
			moduleResolution: ts.ModuleResolutionKind.Bundler,
			esModuleInterop: true,
			allowSyntheticDefaultImports: true,
			skipLibCheck: true,
		},
	})

	// Point bare `tsculpt` imports at this bundle (the CLI's own module
	// graph, which re-exports the core surface — see src/cli/index.ts) so
	// the sculpt file shares one DI instance and mesh classes with the
	// registration above. Importing the installed package's dist/index.js
	// instead would load a second DI instance (booleans fail with
	// "No registration done/pending") whose AMesh class also fails
	// instanceof checks against meshes returned by this bundle's backends.
	const outputText = rewriteTsculptImports(result.outputText, modulePath, ts)
	const tempModulePath = `${resolvedPath}.${randomUUID()}.temp.mjs`
	try {
		await writeFile(tempModulePath, outputText, { flag: 'wx' })
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== 'EEXIST')
			await unlink(tempModulePath).catch(() => {})
		throw error
	}
	return tempModulePath
}

/**
 * Import a sculpt module once for metadata preflight (batch library
 * descriptors / star-export names when static extraction is incomplete).
 * The module top level runs — exactly as the first per-variant compile
 * would run it — but no scene export is called here. The temporary module
 * file is deleted before returning; the loaded module stays usable.
 */
export async function importSculptModule(
	filePath: string,
	fileContent?: string
): Promise<Record<string, unknown>> {
	registerRuntimeAlgorithms(algorithmModules)
	const resolvedPath = resolve(process.cwd(), filePath)
	const source = fileContent ?? (await readFile(resolvedPath, 'utf-8'))
	const extracted = extractParameterMetadata(source, { filePath: resolvedPath })
	if (extracted.discoveryDiagnostics.length > 0)
		throw new Error(`Parameter discovery failed:\n${extracted.discoveryDiagnostics.join('\n')}`)
	const tempModulePath = await writeTranspiledSculptModule(
		resolvedPath,
		source,
		extracted.globalRegistrationInserts ?? []
	)
	try {
		// `pathToFileURL` percent-encodes characters such as spaces and `#`
		// that would otherwise corrupt the URL.
		const outcome = await withDiagnostics(async (scope) =>
			scope.withGlobals(
				async () =>
					await withModuleInitialization(
						async () => await import(pathToFileURL(tempModulePath).href)
					),
				{}
			)
		)
		return outcome.value as Record<string, unknown>
	} finally {
		await unlink(tempModulePath).catch(() => {})
	}
}

export type DiagnosticVerbosity = 'info' | 'warn' | 'error'

const DIAGNOSTIC_VERBOSITY_RANK: Record<DiagnosticVerbosity, number> = {
	info: 0,
	warn: 1,
	error: 2,
}
const DIAGNOSTIC_SEVERITY_RANK: Record<import('../core/diagnostics').DiagnosticSeverity, number> = {
	info: 0,
	warning: 1,
	error: 2,
}

export function normalizeDiagnosticVerbosity(value: unknown): DiagnosticVerbosity {
	if (value === undefined) return 'warn'
	if (value === 'info' || value === 'warn' || value === 'error') return value
	throw new Error(`--verbose must be one of info, warn, error (got ${JSON.stringify(value)})`)
}

export function filterDiagnosticsByVerbosity<
	T extends { severity: import('../core/diagnostics').DiagnosticSeverity },
>(diagnostics: readonly T[], verbosity: DiagnosticVerbosity): T[] {
	const threshold = DIAGNOSTIC_VERBOSITY_RANK[verbosity]
	return diagnostics.filter((entry) => DIAGNOSTIC_SEVERITY_RANK[entry.severity] >= threshold)
}

export async function compileMesh(filePath: string, options: CompileOptions): Promise<void> {
	const verbosity = normalizeDiagnosticVerbosity(options.verbose ?? options.verbosity)
	// Initialize geometry services with the same backend preference as the
	// browser/worker (RUNTIME_ALGORITHMS over the shared registry: ts-csg WASM
	// before jscad). Idempotent: repeated compiles keep the first registration.
	registerRuntimeAlgorithms(algorithmModules)
	// Geometry and settings use separate paths (design requirement): if
	// `-o` and `--save-params` resolve to the same file, reject before any
	// read/evaluation/write instead of letting the settings write overwrite
	// the geometry (or vice versa).
	if (options.output && options.saveParams) {
		const outputPath = resolve(process.cwd(), options.output)
		const savePath = resolve(process.cwd(), options.saveParams)
		if (outputPath === savePath)
			throw new Error(
				`--save-params path "${options.saveParams}" must be separate from and different from the geometry output path "${options.output}" (both resolve to ${outputPath})`
			)
	}
	const resolvedPath = resolve(process.cwd(), filePath)
	const fileContent = await readFile(resolvedPath, 'utf-8')

	// Shared labels: extract the recursive binding tree (same code as the Vite
	// plugin) and stop on conflicting declarations — naming both paths —
	// before any transpilation, temp-module write, or import/evaluation of
	// the sculpt file.
	const extracted = extractParameterMetadata(fileContent, { filePath: resolvedPath })
	if (extracted.conflicts.length > 0) throw new Error(formatParameterConflicts(extracted.conflicts))
	if (extracted.discoveryDiagnostics.length > 0)
		throw new Error(`Parameter discovery failed:\n${extracted.discoveryDiagnostics.join('\n')}`)

	// Portable parameter document (`--params-file`): read, strictly decode and
	// validate its model/generation against this file's declared config before
	// importing or evaluating the sculpt; library buckets are validated
	// statically (see `preflightLibraryConfig`) — and, for the opaque-descriptor
	// fallback, as soon as the module's exported descriptors are available
	// (still before the export is called and before any output write) — so a
	// bad document (duplicate keys, unknown labels, incompatible version,
	// invalid library values, …) fails atomically with the document path and
	// leaves prior output untouched.
	// Union config (first declaration wins; conflicts already rejected).
	const unionConfig: Record<string, import('../core/types/parameters').ParameterConfig> = {}
	for (const fn of Object.values(extracted.functions))
		for (const [label, cfg] of Object.entries(fn)) unionConfig[label] ??= cfg
	const preflightModuleConfig = preflightModuleConfigs(options, extracted)
	let parameterDocument: ReturnType<typeof decodeParameterDocument> | null = null
	if (options.paramsFile) {
		const docPath = resolve(process.cwd(), options.paramsFile)
		let docText: string
		try {
			docText = await readFile(docPath, 'utf-8')
		} catch (error) {
			throw new Error(
				`${options.paramsFile}: failed to read parameter file: ${error instanceof Error ? error.message : String(error)}`
			)
		}
		parameterDocument = decodeParameterDocument(
			parseParameterDocumentText(docText, options.paramsFile),
			options.paramsFile
		)
	}
	// Configuration presets (`--presets-file` + `--preset`): read, strictly
	// decode, compose the requested presets (parents first, locked fields
	// skipped and reported) and validate the composed snapshot against the
	// declared config — before importing the sculpt when descriptors are
	// statically resolvable, otherwise (opaque/unresolved descriptors) in
	// the post-import pass below, still before the selected export is
	// evaluated or anything is written — so an incompatible or cyclic
	// preset fails atomically with the presets path.
	// Batch variants pass pre-resolved snapshots in `presetSnapshots` (their
	// own preflight already validated them against this same config).
	let presetSnapshots = options.presetSnapshots
	if (!presetSnapshots && options.presetsFile) {
		const presetsPath = resolve(process.cwd(), options.presetsFile)
		let presetsText: string
		try {
			presetsText = await readFile(presetsPath, 'utf-8')
		} catch (error) {
			throw new Error(
				`${options.presetsFile}: failed to read presets file: ${error instanceof Error ? error.message : String(error)}`
			)
		}
		const presetDocument = parseParameterPresetDocumentText(presetsText, options.presetsFile)
		const composed = composeParameterPresets(
			options.presetNames ?? [],
			parameterPresetMap(presetDocument),
			{
				locks: [...(presetDocument.locks ?? []), ...(options.presetLocks ?? [])],
			}
		)
		normalizeParameterSnapshot(composed.snapshot, unionConfig, {
			path: options.presetsFile,
			moduleConfigs: preflightModuleConfig,
		})
		for (const skipped of composed.skipped)
			console.error(
				`Preset "${skipped.preset}" skipped locked field "${skipped.id}" (attempted value ${JSON.stringify(skipped.attemptedValue)} kept from lower layers)`
			)
		presetSnapshots = [composed]
	}
	const compileOptions: CompileOptions = {
		...(presetSnapshots ? { ...options, presetSnapshots } : options),
		moduleConfigs: preflightModuleConfig,
	}
	// One typed snapshot via layered resolution (declaration defaults are
	// supplied by reconstruction; project/profile/document/inline layers
	// merge in order and each label keeps its winning source).
	const resolved = resolveCompileParameters(compileOptions, unionConfig, parameterDocument)
	const printingValuesFor = (_snapshot: typeof resolved) => ({})
	const runWithPrintingContext = async <T>(
		_values: Record<string, unknown>,
		fn: () => Promise<T>,
		calibrationRecords: ReturnType<typeof calibrationRecordsFromModule> = []
	): Promise<T> => {
		const context = calibrationRecords.length > 0 ? { calibrationRecords } : {}
		return await withPrintingEvaluation(context, fn)
	}

	// `--save-params` text and library-bucket semantic validation are
	// finalized after the sculpt module is imported below, once its exported
	// library descriptors are available — still before the export is called
	// and before any output write, so a failure leaves prior geometry and
	// save files untouched.
	let saveParamsText: string | undefined

	// Create a temporary module to evaluate the sculpt file (see
	// `writeTranspiledSculptModule`): beside the source so relative imports
	// resolve exactly as from the source, with an exclusively-created unique
	// filename so concurrent compiles cannot clobber each other or serve a
	// stale cached module after an edit.
	const tempModulePath = await writeTranspiledSculptModule(
		resolvedPath,
		fileContent,
		extracted.globalRegistrationInserts ?? []
	)

	// From here the import, evaluation, and cleanup of exactly this file all
	// happen in the try/finally below.

	try {
		// Import the transpiled module. `pathToFileURL` percent-encodes
		// characters such as spaces and `#` that would otherwise corrupt the URL.
		const moduleUrl = pathToFileURL(tempModulePath).href
		let mesh: unknown
		let evaluationDiagnostics: Awaited<ReturnType<typeof withDiagnostics>>['diagnostics']
		try {
			const outcome = await withDiagnostics(async (scope) => {
				// Lock order: globals (G) -> printing root (P), matching scene
				// evaluation below. P -> G here would invert locks against another
				// concurrent compile and deadlock in fallback hosts.
				const { module, calibrationRecords } = await scope.withGlobals(
					() =>
						runWithPrintingContext(printingValuesFor(resolved), async () => {
							const imported = await withModuleInitialization(async () => await import(moduleUrl))
							const calibrationRecords = calibrationRecordsFromModule(
								imported as unknown as Record<string, unknown>
							)
							return { module: imported, calibrationRecords }
						}),
					resolved.globals,
					{ moduleConfigs: preflightModuleConfig }
				)

				// Semantic validation of the resolved snapshot including library
				// global buckets. Model and statically resolved globals were
				// already validated before import; this pass also covers
				// registrations executed by imported package modules.
				if (
					parameterDocument !== null ||
					presetSnapshots?.length ||
					options.saveParams !== undefined
				) {
					const moduleConfigs: Record<
						string,
						ParametersConfig | { fields: ParametersConfig | Record<string, unknown> }
					> = { ...preflightModuleConfig }
					for (const [moduleId, descriptor] of Object.entries(
						moduleGlobalDescriptorsFromModule(module as unknown as Record<string, unknown>)
					))
						moduleConfigs[moduleId] = descriptor.fields
					if (options.moduleConfigs) Object.assign(moduleConfigs, options.moduleConfigs)
					const validated = normalizeParameterSnapshot(
						{
							model: resolved.model,
							globals: resolved.globals,
						},
						unionConfig,
						{
							path: options.presetsFile ?? options.paramsFile ?? options.saveParams ?? '<params>',
							moduleConfigs,
						}
					)
					resolved.model = validated.model
					resolved.globals = validated.globals as ModuleGlobalValues
					resolved.snapshot = validated
					resolved.params = { ...flattenModelValues(validated.model) }
					if (options.saveParams) {
						saveParamsText = encodeParameterDocument(
							{
								model: validated.model,
								globals: validated.globals,
							},
							options.saveParams.toLowerCase().endsWith('.json') ? 'json' : 'yaml'
						)
					}
				}

				// Get the specified export or default export
				let sceneFn: unknown
				if (options.exportName) {
					sceneFn = module[options.exportName]
					if (!sceneFn) {
						throw new Error(`Export "${options.exportName}" not found in sculpt file`)
					}
				} else {
					sceneFn =
						module.default || Object.values(module).find((fn: unknown) => typeof fn === 'function')
					if (!sceneFn) {
						throw new Error('No default export or function export found in sculpt file')
					}
				}

				// Ensure sceneFn is callable
				if (typeof sceneFn !== 'function') {
					throw new Error(`Export "${options.exportName || 'default'}" is not a function`)
				}

				// The selected export receives only its own declared arguments,
				// reconstructed from the flat label map (conflicts already reported
				// above, before this module was imported).
				const exportKey =
					options.exportName ??
					(typeof module.default === 'function'
						? 'default'
						: Object.keys(module).find((key) => module[key] === sceneFn))
				const bindings = exportKey ? extracted.bindings[exportKey] : undefined

				// Call the scene function with the normalized flat label map. The
				// document's `generation` bucket scopes tessellation for this
				// evaluation (explicit per-constructor `segments` still win inside).
				// Evaluation ALWAYS goes through `withGlobals` — even with `{}` when
				// this compile has no generation overrides — so top-level scopes
				// serialize on the shared globals semaphore. A compile that skipped
				// the scope while a concurrent compile was awaiting inside
				// `withGlobals(..., { grain: 0.25 })` would read the other compile's
				// overrides from the shared `generationTarget` and produce wrong
				// geometry; the scoped (even empty) evaluation queues instead and
				// reads the defaults.
				const params = resolved.params
				const globalOverrides = resolved.globals
				const evaluateScene = async () => {
					const raw = await (sceneFn as (params: Record<string, unknown>) => unknown)(
						bindings && bindings.length > 0
							? reconstructParameterArguments(bindings, params)
							: params
					)
					return resolveComputable(raw)
				}
				// Lock order: globals (G) -> printing root (P), matching module
				// import above.
				const evaluatedMesh = await scope.withGlobals(
					() =>
						runWithPrintingContext(printingValuesFor(resolved), evaluateScene, calibrationRecords),
					globalOverrides,
					{ moduleConfigs: preflightModuleConfig }
				)
				const declaration = standardPrintFeatureDeclarationFromModule(
					module as unknown as Record<string, unknown>
				)
				const profileBinding =
					declaration !== undefined
						? ((bindings ?? []).find(
								(binding) => binding.path.join('.') === declaration.processProfile
							) ??
							(bindings ?? []).find((binding) => {
								const leaf = binding.path[binding.path.length - 1]
								return (
									leaf === declaration.processProfile ||
									binding.label === declaration.processProfile ||
									binding.caption === declaration.processProfile ||
									binding.binding === declaration.processProfile
								)
							}))
						: undefined
				let hostRequest: ReturnType<typeof standardPrintFeatureHostRequest>
				if (declaration && profileBinding) {
					const key = profileBinding.path.join('.')
					let value = resolved.params[key] ?? resolved.params[profileBinding.label]
					if (
						value === undefined &&
						profileBinding.config.default !== undefined &&
						!(
							typeof profileBinding.config.default === 'object' &&
							profileBinding.config.default !== null &&
							'raw' in profileBinding.config.default &&
							Object.keys(profileBinding.config.default).length === 1
						)
					)
						value = profileBinding.config.default
					const hostValues =
						value !== undefined
							? {
									...resolved.params,
									[key]: value,
									[declaration.processProfile]: value,
								}
							: resolved.params
					hostRequest = standardPrintFeatureHostRequest(
						declaration,
						hostValues,
						exportKey ?? 'default'
					)
				}
				const hostReport = standardPrintFeatureHostReport(
					evaluatedMesh as import('../core').AMesh,
					hostRequest
				)
				if (hostReport) {
					recordDiagnostic({
						severity: 'info',
						code: 'print-feature-report',
						source: 'host-standard-analysis',
						message: hostReport.message,
						details: hostReport.details,
					})
				}
				return evaluatedMesh
			})
			mesh = outcome.value
			evaluationDiagnostics = outcome.diagnostics
		} catch (error) {
			const diagnostics = filterDiagnosticsByVerbosity(errorDiagnostics(error), verbosity)
			if (diagnostics.length > 0) console.error(formatDiagnostics(diagnostics))
			throw error
		}
		const printableDiagnostics = filterDiagnosticsByVerbosity(evaluationDiagnostics, verbosity)
		if (printableDiagnostics.length > 0) console.error(formatDiagnostics(printableDiagnostics))
		const errorCount = evaluationDiagnostics.filter((entry) => entry.severity === 'error').length
		if (errorCount > 0)
			throw new Error(`Model reported ${errorCount} error diagnostic(s); output was not written`)

		const multipartScene = !isMeshLike(mesh) && isMultipartExportOptions(mesh) ? mesh : null
		if (!isMeshLike(mesh) && !multipartScene) {
			throw new Error('Scene function must return a Mesh')
		}

		const wants3mf = options.format === '3mf'
		const wantsSeparate = options.format === 'separate'
		if (multipartScene && !wants3mf && !wantsSeparate)
			throw new Error('A multipart scene requires format "3mf" or "separate"')

		let outputBuffer: Buffer | null = null
		let separateFiles: { name: string; data: ArrayBuffer | string }[] | null = null
		if (multipartScene || wants3mf || wantsSeparate) {
			const exportOptions: MultipartExportOptions = multipartScene
				? { ...multipartScene, format: wantsSeparate ? 'separate' : '3mf' }
				: {
						parts: [
							{
								id: 'model',
								name: 'model',
								mesh: mesh as unknown as import('../io/multipart-export').MeshLikeInput,
							},
						],
						placements: [{ id: 'model', partId: 'model' }],
						format: wantsSeparate ? 'separate' : '3mf',
					}
			// Validation and serialization complete before any file is created or written.
			const exported = exportMultipart(exportOptions)
			if (wantsSeparate) {
				separateFiles = [...exported.partFiles, exported.manifestFile]
			} else {
				if (!exported.package) throw new Error('Multipart export did not produce a 3MF package')
				outputBuffer = Buffer.from(exported.package)
			}
		} else if (options.format === 'stl') {
			// Binary STL is written verbatim at exact vertex coordinates (no
			// epsilon-grid snapping, which could collapse thin triangles and
			// break shared-edge identity — see fix-boolean-mesh-quality). Other
			// formats go through the JSCAD serializers as before.
			const meshLike = mesh as unknown as {
				verticed: readonly (readonly [JSCADVertex, JSCADVertex, JSCADVertex])[]
			}
			outputBuffer = Buffer.from(serializeBinaryStl(meshLike.verticed))
		} else {
			// Convert mesh to JSCAD format
			const jscadMesh = meshToJSCAD(mesh as MeshType)

			// Serialize to the requested format
			const serializer = serializers[options.format as keyof typeof serializers]
			if (!serializer) {
				throw new Error(`Unsupported format: ${options.format}`)
			}

			const serialized = (
				serializer as (...args: unknown[]) => ArrayBuffer | ArrayBuffer[] | Buffer
			)({}, jscadMesh)

			// Convert ArrayBuffer to Buffer for output
			outputBuffer = Array.isArray(serialized)
				? Buffer.concat(serialized.map((item) => Buffer.from(item)))
				: serialized instanceof ArrayBuffer
					? Buffer.from(serialized)
					: serialized
		}

		// Output the result. Geometry and settings use separate paths and
		// both writes are atomic (unique temp sibling + rename), so a
		// failure never replaces prior output with partial content.
		if (separateFiles) {
			if (!options.output)
				throw new Error('Separate multipart export requires --output <directory>')
			await mkdir(options.output, { recursive: true })
			for (const file of separateFiles) {
				const data =
					typeof file.data === 'string' ? file.data : Buffer.from(new Uint8Array(file.data))
				await writeAtomicFile(join(options.output, file.name), data)
			}
			console.error(`Successfully compiled ${separateFiles.length} files to ${options.output}`)
		} else if (options.output) {
			await writeAtomicFile(options.output, outputBuffer!)
			// Status text goes to stderr so stdout stays pure geometry when
			// no output path is given and the binary is streamed.
			console.error(`Successfully compiled to ${options.output}`)
		} else {
			process.stdout.write(outputBuffer!)
		}
		if (options.saveParams) {
			// The text was normalized and encoded before the geometry write
			// above (model and libraries validated independently), so this
			// write cannot fail validation after geometry has been replaced.
			// Labels absent from the resolved layers keep declaration defaults
			// at evaluation time, so the file stays partial by design.
			await writeAtomicFile(options.saveParams, saveParamsText!)
			console.error(`Successfully saved parameters to ${options.saveParams}`)
		}
	} finally {
		// Clean up only this compilation's own temporary file.
		await unlink(tempModulePath).catch(() => {})
	}
}

/**
 * Point bare `tsculpt` / `tsculpt/core` module specifiers in transpiled
 * sculpt code at this bundle, so the sculpt file shares one DI instance
 * (and mesh classes) with the registration in compileMesh. `selfPath` is
 * this module's filename: a bundled CLI entry (CJS or ESM) points sculpts at
 * itself; a TypeScript source entry under `src/cli/` points at its package
 * source entry (`src/index.ts`), whose DI module is the one it also uses.
 *
 * Specifiers are located through the TypeScript AST — only the exact text
 * ranges of ImportDeclaration / ExportDeclaration / dynamic import() /
 * import-equals specifier literals are spliced. String literals and
 * comments that merely contain the text `import "tsculpt"` are untouched
 * (a regex replacement would corrupt them).
 */
export function rewriteTsculptImports(code: string, selfPath: string, ts: TsModule): string {
	const sourceEntry = selfPath.endsWith('.ts') || selfPath.endsWith('.tsx')
	const target = sourceEntry
		? pathToFileURL(resolve(dirname(selfPath), '..', 'index.ts')).href
		: pathToFileURL(selfPath).href
	const specifier = JSON.stringify(target)

	const sourceFile = ts.createSourceFile(
		'temp.sculpt.js',
		code,
		ts.ScriptTarget.ES2022,
		true
	) as TsNode
	const edits: { start: number; end: number }[] = []
	const visit = (node: TsNode): void => {
		let specifierNode: TsStringLiteralNode | undefined
		if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
			specifierNode = node.moduleSpecifier
		} else if (ts.isCallExpression(node) && node.expression?.kind === ts.SyntaxKind.ImportKeyword) {
			const first = node.arguments?.[0]
			if (first && ts.isStringLiteral(first)) specifierNode = first
		} else if (
			ts.isImportEqualsDeclaration(node) &&
			ts.isExternalModuleReference(node.moduleReference)
		) {
			specifierNode = node.moduleReference?.expression
		}
		if (
			specifierNode &&
			ts.isStringLiteral(specifierNode) &&
			(specifierNode.text === 'tsculpt' ||
				specifierNode.text === 'tsculpt/core' ||
				specifierNode.text === 'tsculpt/manufacturing')
		) {
			edits.push({ start: specifierNode.getStart(sourceFile), end: specifierNode.getEnd() })
		}
		ts.forEachChild(node, visit)
	}
	visit(sourceFile)

	// Splice back-to-front so earlier offsets stay valid.
	let output = code
	for (const edit of edits.sort((a, b) => b.start - a.start))
		output = output.slice(0, edit.start) + specifier + output.slice(edit.end)
	return output
}

function isMeshLike(value: unknown): value is MeshType {
	return typeof value === 'object' && value !== null && 'faces' in value && 'vectors' in value
}

function isMultipartExportOptions(value: unknown): value is MultipartExportOptions {
	if (typeof value !== 'object' || value === null) return false
	const record = value as Record<string, unknown>
	const parts = record.parts ?? record.bodies ?? record.definitions
	const placements = record.placements ?? record.instances
	return Array.isArray(parts) && Array.isArray(placements)
}

function meshToJSCAD(mesh: MeshType): unknown {
	// Convert tsculpt mesh to JSCAD geometry format
	// tsculpt uses faces (indices) and vectors (Vector3)
	// JSCAD expects polygons with vertices as [x, y, z] arrays
	const polygons = []

	// Access the faces and vectors through the public interface
	// Using type assertions to bypass computed property issues
	const faces = (mesh as unknown as { faces: readonly [number, number, number][] }).faces
	const vectors = (mesh as unknown as { vectors: readonly Vector3[] }).vectors

	for (const face of faces) {
		const vertices: JSCADVertex[] = []
		for (const index of face) {
			const vector = vectors[index]
			vertices.push([vector.x, vector.y, vector.z])
		}
		polygons.push(poly3.fromPoints(vertices))
	}

	return geom3.create(polygons)
}
