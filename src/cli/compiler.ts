import { randomUUID } from 'node:crypto'
import { readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { serialize as serializeAMF } from '@jscad/amf-serializer'
import { serialize as serializeDXF } from '@jscad/dxf-serializer'
import modeling from '@jscad/modeling'
import { serialize as serializeOBJ } from '@jscad/obj-serializer'
import { serialize as serializeSTL } from '@jscad/stl-serializer'
import { serialize as serializeSVG } from '@jscad/svg-serializer'
import { serialize as serializeX3D } from '@jscad/x3d-serializer'
import { algorithmModules } from '../algorithms/registry'
import { type MeshType, type Vector3 } from '../core'
import { withGlobals } from '../core/globals'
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
	formatParameterConflicts,
	reconstructParameterArguments,
} from '../core/types/parameters'
import { serializeBinaryStl } from '../io/binary-stl'
import { libraryDescriptorsFromModule } from '../meta'
import { extractParameterMetadata } from '../vite/paramMetadata'

// Use createRequire with __filename (will be transpiled correctly)
const require = createRequire(__filename)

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
	format: 'stl' | 'obj' | 'amf' | 'dxf' | 'svg' | 'x3d'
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
	/** Alias migrations for renamed labels (old -> new). */
	paramAliases?: Record<string, string>
	/**
	 * Declared library configs used to validate library buckets (per-package
	 * map or flat viewer-style `lib:<pkg>:<label>` keys). When omitted,
	 * `compileMesh` uses the sculpt module's exported library descriptors; with
	 * no declared descriptors an explicit empty config rejects library buckets.
	 */
	libraryConfig?: Record<string, ParametersConfig> | ParametersConfig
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
async function writeAtomicFile(target: string, buffer: Buffer | string): Promise<void> {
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
 * merging. With no document, profiles or aliases the legacy merged `params`
 * path is preserved verbatim.
 *
 * When a `--params-file` document is supplied (or profiles/aliases/library
 * config are given), every layer is validated against the declared config and
 * normalized into one snapshot before the selected export is called. The
 * winning source per label is exposed so callers can display it.
 */
export interface ResolvedCompileParameters {
	/** Flat label map passed to per-export reconstruction. */
	params: Record<string, unknown>
	/** Model-only values (never flattened with `lib:` keys); validated against the declared config. */
	model: Record<string, unknown>
	/** Validated generation overrides (empty when no document supplied one). */
	generation: Record<string, unknown>
	/** The normalized typed snapshot (`model` / `generation` / `libraries` kept separate). */
	snapshot: import('../core/parameter-files').ParameterSnapshot
	/** Winning source per (canonical) label, lowest-to-highest layering. */
	sources: Record<string, string>
	/** Library values (`lib:<pkg>:<label>`) merged into the flat map. */
	libraries: Record<string, Record<string, unknown>>
}

export function resolveCompileParameters(
	options: CompileOptions,
	config: Record<string, import('../core/types/parameters').ParameterConfig>,
	document?: import('../core/parameter-files').ParameterDocument | null
): ResolvedCompileParameters {
	// `params` carries project `defaultParams`; `inlineParams` carries explicit
	// `--params`. When a legacy caller passes only a pre-merged `params`,
	// layering still resolves the document above it and the inline layer last
	// (usually empty). Keeping the layers separate lets aliases apply per layer.
	const projectValues = options.params ?? {}
	const documentValues = document?.model ?? {}
	const inlineValues = options.inlineParams ?? {}
	const profileLayers = (options.profiles ?? []).map((p) => ({
		values: p.values,
		source: p.source,
	}))
	// Alias migration is applied per layer before merging (inside
	// `resolveParameterLayers`): a later layer using the old spelling
	// overrides an earlier canonical spelling instead of conflicting with
	// it, ambiguous old/new pairs within a single layer still reject, and
	// `sources` ends up keyed by the canonical label that won.
	const layered = resolveParameterLayers(
		[
			{ values: projectValues, source: 'project defaultParams' },
			...profileLayers,
			...(document
				? [
						{
							values: documentValues,
							source: `params-file:${options.paramsFile ?? '<document>'}`,
						},
					]
				: []),
			{ values: inlineValues, source: 'params (--params)' },
		],
		options.paramAliases
	)
	// Without a document (and without profiles/aliases), preserve the legacy
	// flat merge exactly: callers already merged defaultParams + --params.
	if (!document && !profileLayers.length && !options.paramAliases) {
		const model = { ...projectValues, ...inlineValues }
		return {
			params: { ...model },
			model,
			generation: {},
			snapshot: { model: { ...model }, generation: {}, libraries: {} },
			sources: layered.sources,
			libraries: {},
		}
	}
	// Model values and library buckets stay separate through resolution:
	// the model-only map is validated against the declared config and the
	// libraries are validated/normalized as their own bucket. Flattening
	// `lib:<pkg>:<label>` keys into the model map happens only for the flat
	// reconstruction map below — never before validation (re-normalizing the
	// flattened map as `model` would reject the library keys).
	const snapshot = normalizeParameterSnapshot(
		{
			model: layered.values,
			generation: document?.generation ?? {},
			libraries: document?.libraries ?? {},
		},
		config,
		{ path: options.paramsFile ?? '<params>', libraryConfig: options.libraryConfig }
	)
	const params: Record<string, unknown> = { ...snapshot.model }
	for (const [pkg, bucket] of Object.entries(snapshot.libraries))
		for (const [label, value] of Object.entries(bucket)) params[`lib:${pkg}:${label}`] = value
	return {
		params,
		model: snapshot.model,
		generation: snapshot.generation,
		snapshot,
		sources: layered.sources,
		libraries: snapshot.libraries,
	}
}

export async function compileMesh(filePath: string, options: CompileOptions): Promise<void> {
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
	const extracted = extractParameterMetadata(fileContent)
	if (extracted.conflicts.length > 0) throw new Error(formatParameterConflicts(extracted.conflicts))

	// Portable parameter document (`--params-file`): read, strictly decode and
	// validate its model/generation against this file's declared config before
	// importing or evaluating the sculpt; library buckets are validated as soon
	// as the module's exported descriptors are available (still before the
	// export is called and before any output write), so a bad document
	// (duplicate keys, unknown labels, incompatible version, invalid library
	// values, …) fails atomically with the document path and leaves prior
	// output untouched.
	// Union config (first declaration wins; conflicts already rejected).
	const unionConfig: Record<string, import('../core/types/parameters').ParameterConfig> = {}
	for (const fn of Object.values(extracted.functions))
		for (const [label, cfg] of Object.entries(fn)) unionConfig[label] ??= cfg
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
	// One typed snapshot via layered resolution (declaration defaults are
	// supplied by reconstruction; project/profile/document/inline layers
	// merge in order and each label keeps its winning source).
	const resolved = resolveCompileParameters(options, unionConfig, parameterDocument)

	// `--save-params` text and library-bucket semantic validation are
	// finalized after the sculpt module is imported below, once its exported
	// library descriptors are available — still before the export is called
	// and before any output write, so a failure leaves prior geometry and
	// save files untouched.
	let saveParamsText: string | undefined

	// Create a temporary module to evaluate the sculpt file. It must sit
	// beside the source so relative imports in the sculpt resolve exactly as
	// they would from the source itself, but each compilation gets its own
	// exclusively-created filename: a shared predictable path would let
	// concurrent compiles clobber/delete each other's module, let Node's ESM
	// cache serve a stale module after the source is edited, and overwrite
	// (then delete) any preexisting file at that path.
	const tempModulePath = `${resolvedPath}.${randomUUID()}.temp.mjs`

	// Transpile TypeScript to JavaScript
	const ts = require('typescript')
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
	const outputText = rewriteTsculptImports(result.outputText, __filename, ts)
	// Write transpiled code to our own temporary file, failing rather than
	// overwriting if the (unique) path somehow already exists. On a write
	// failure after the file was created (ENOSPC/EIO/short write), remove the
	// partial file; on EEXIST the file is not ours, so leave it untouched.
	try {
		await writeFile(tempModulePath, outputText, { flag: 'wx' })
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== 'EEXIST')
			await unlink(tempModulePath).catch(() => {})
		throw error
	}

	// From here the import, evaluation, and cleanup of exactly this file all
	// happen in the try/finally below.

	try {
		// Import the transpiled module. `pathToFileURL` percent-encodes
		// characters such as spaces and `#` that would otherwise corrupt the URL.
		const moduleUrl = pathToFileURL(tempModulePath).href
		const module = await import(moduleUrl)

		// Semantic validation of the resolved snapshot including library
		// buckets. Document model/generation were validated before import;
		// library buckets need the module's declared descriptors (exported
		// `libraryParameters` convention, same discovery as the viewer).
		// With no declared descriptors an explicit empty config rejects any
		// library package, so a typo or wrong type/bound cannot slip through
		// unvalidated. Validation and `--save-params` encoding complete before
		// the export is evaluated and before any output write.
		if (parameterDocument !== null || options.saveParams !== undefined) {
			const libraryConfig = options.libraryConfig ?? libraryDescriptorsFromModule(module).config
			const validated = normalizeParameterSnapshot(
				{
					model: resolved.model,
					generation: resolved.generation,
					libraries: resolved.libraries,
				},
				unionConfig,
				{
					path: options.paramsFile ?? options.saveParams ?? '<params>',
					libraryConfig,
				}
			)
			// Evaluate with the validated snapshot (unit-qualified values are
			// unwrapped to bare numbers by normalization).
			resolved.model = validated.model
			resolved.generation = validated.generation
			resolved.libraries = validated.libraries
			resolved.snapshot = validated
			resolved.params = { ...validated.model }
			for (const [pkg, bucket] of Object.entries(validated.libraries))
				for (const [label, value] of Object.entries(bucket))
					resolved.params[`lib:${pkg}:${label}`] = value
			if (options.saveParams) {
				saveParamsText = encodeParameterDocument(
					{
						model: validated.model,
						generation: validated.generation,
						libraries: validated.libraries,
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
		const generationOverrides = resolved.generation
		const evaluateScene = async () => {
			const raw = await (sceneFn as (params: Record<string, unknown>) => unknown)(
				bindings && bindings.length > 0 ? reconstructParameterArguments(bindings, params) : params
			)
			return resolveComputable(raw)
		}
		const mesh = await withGlobals(evaluateScene, generationOverrides as never)

		if (!isMeshLike(mesh)) {
			throw new Error('Scene function must return a Mesh')
		}

		// Binary STL is written verbatim at exact vertex coordinates (no
		// epsilon-grid snapping, which could collapse thin triangles and
		// break shared-edge identity — see fix-boolean-mesh-quality). Other
		// formats go through the JSCAD serializers as before.
		let outputBuffer: Buffer
		if (options.format === 'stl') {
			const meshLike = mesh as unknown as {
				verticed: readonly (readonly [JSCADVertex, JSCADVertex, JSCADVertex])[]
			}
			outputBuffer = Buffer.from(serializeBinaryStl(meshLike.verticed))
		} else {
			// Convert mesh to JSCAD format
			const jscadMesh = meshToJSCAD(mesh)

			// Serialize to the requested format
			const serializer = serializers[options.format]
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
		if (options.output) {
			await writeAtomicFile(options.output, outputBuffer)
			// Status text goes to stderr so stdout stays pure geometry when
			// no output path is given and the binary is streamed.
			console.error(`Successfully compiled to ${options.output}`)
		} else {
			process.stdout.write(outputBuffer)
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
			(specifierNode.text === 'tsculpt' || specifierNode.text === 'tsculpt/core')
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
