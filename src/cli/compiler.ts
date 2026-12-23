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
import { type MeshType, type Vector3 } from '../core'
import { registerOnce } from '../core/ts/algorithmOrder'
import { resolveComputable } from '../core/ts/async'
// Static algorithm imports, registered in documented preference order
// (RUNTIME_ALGORITHMS in ../core/ts/algorithmPolicy.ts: ts-csg WASM
// preferred, jscad fallback). These MUST be static imports here, not a
// dynamic `import('../algorithms/' + name)`: the CLI is shipped as a
// single esbuild CJS bundle, esbuild rewrites a literal dynamic import
// into a bundle-module lookup keyed by the resolved path
// ("../algorithms/ecmaPoly.ts"), so a computed extensionless specifier
// fails at runtime with "Module not found in bundle".
import clipper2 from '../algorithms/clipper2'
import earcut from '../algorithms/earcut'
import ecmaPoly from '../algorithms/ecmaPoly'
import jscad from '../algorithms/jscad'
import tsCsg from '../algorithms/ts-csg'
import tsExtrude from '../algorithms/ts-extrude'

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
	// browser/worker (ts-csg WASM preferred, jscad fallback). Idempotent:
	// repeated compiles in one process keep the first registration.
	registerOnce(ecmaPoly, earcut, tsCsg, clipper2, tsExtrude, jscad)
	const resolvedPath = resolve(process.cwd(), filePath)
	const fileContent = await readFile(resolvedPath, 'utf-8')

	// Create a temporary module to evaluate the sculpt file
	const tempModulePath = `${resolvedPath}.temp.mjs`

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
	// Write transpiled code to a temporary file
	await writeFile(tempModulePath, outputText)

	try {
		// Import the transpiled module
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

		// Call the scene function with parameters
		const params = options.params || {}
		const mesh = await resolveComputable(
			await (sceneFn as (params: Record<string, unknown>) => unknown)(params)
		)

		if (!isMeshLike(mesh)) {
			throw new Error('Scene function must return a Mesh')
		}

		// Convert mesh to JSCAD format
		const jscadMesh = meshToJSCAD(mesh)

		// Serialize to the requested format
		const serializer = serializers[options.format]
		if (!serializer) {
			throw new Error(`Unsupported format: ${options.format}`)
		}

		const serialized = (serializer as (...args: unknown[]) => ArrayBuffer | ArrayBuffer[] | Buffer)(
			{},
			jscadMesh
		)

		// Convert ArrayBuffer to Buffer for output
		const outputBuffer = Array.isArray(serialized)
			? Buffer.concat(serialized.map((item) => Buffer.from(item)))
			: serialized instanceof ArrayBuffer
				? Buffer.from(serialized)
				: serialized

		// Output the result
		if (options.output) {
			await writeFile(options.output, outputBuffer)
			console.log(`Successfully compiled to ${options.output}`)
		} else {
			process.stdout.write(outputBuffer)
		}
	} finally {
		// Clean up temporary file
		await unlink(tempModulePath).catch(() => {})
	}
}

/**
 * Point bare `tsculpt` / `tsculpt/core` module specifiers in transpiled
 * sculpt code at this bundle, so the sculpt file shares one DI instance
 * (and mesh classes) with the registration in compileMesh. `selfPath` is
 * this module's filename: the bundle path when bundled; under tsx (source
 * run) it is src/cli/compiler.ts, whose package entry is ../index.ts.
 *
 * Specifiers are located through the TypeScript AST — only the exact text
 * ranges of ImportDeclaration / ExportDeclaration / dynamic import() /
 * import-equals specifier literals are spliced. String literals and
 * comments that merely contain the text `import "tsculpt"` are untouched
 * (a regex replacement would corrupt them).
 */
export function rewriteTsculptImports(code: string, selfPath: string, ts: TsModule): string {
	const target = selfPath.endsWith('.cjs')
		? pathToFileURL(selfPath).href
		: pathToFileURL(resolve(dirname(selfPath), '..', 'index.ts')).href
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
