import { randomUUID } from 'node:crypto'
import { readFile, unlink, writeFile } from 'node:fs/promises'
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
import { registerRuntimeAlgorithms } from '../core/ts/algorithmOrder'
import { resolveComputable } from '../core/ts/async'
import { formatParameterConflicts, reconstructParameterArguments } from '../core/types/parameters'
import { serializeBinaryStl } from '../io/binary-stl'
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

export async function compileMesh(filePath: string, options: CompileOptions): Promise<void> {
	// Initialize geometry services with the same backend preference as the
	// browser/worker (RUNTIME_ALGORITHMS over the shared registry: ts-csg WASM
	// before jscad). Idempotent: repeated compiles keep the first registration.
	registerRuntimeAlgorithms(algorithmModules)
	const resolvedPath = resolve(process.cwd(), filePath)
	const fileContent = await readFile(resolvedPath, 'utf-8')

	// Shared labels: extract the recursive binding tree (same code as the Vite
	// plugin) and stop on conflicting declarations — naming both paths —
	// before any transpilation, temp-module write, or import/evaluation of
	// the sculpt file.
	const extracted = extractParameterMetadata(fileContent)
	if (extracted.conflicts.length > 0) throw new Error(formatParameterConflicts(extracted.conflicts))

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

		// Call the scene function with parameters
		const params = options.params || {}
		const mesh = await resolveComputable(
			await (sceneFn as (params: Record<string, unknown>) => unknown)(
				bindings && bindings.length > 0 ? reconstructParameterArguments(bindings, params) : params
			)
		)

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

		// Output the result
		if (options.output) {
			await writeFile(options.output, outputBuffer)
			console.log(`Successfully compiled to ${options.output}`)
		} else {
			process.stdout.write(outputBuffer)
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
