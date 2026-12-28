import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { decodeParameterDocument, parseParameterDocumentText } from '../core/parameter-files'
import { compileMesh, resolveCompileParameters, rewriteTsculptImports } from './compiler'

const ts = createRequire(import.meta.url)('typescript')
const SELF = '/pkg/dist/cli/index.bundle.cjs'
const TARGET = JSON.stringify(`file://${SELF}`)

describe('rewriteTsculptImports (AST-based specifier rewriting)', () => {
	it('emits valid JavaScript when the bundle path contains an apostrophe', () => {
		const out = rewriteTsculptImports(`import { box } from 'tsculpt'`, "/pkg/user's/cli.cjs", ts)
		const parsed = ts.createSourceFile('model.js', out, ts.ScriptTarget.ES2022, true)
		expect(parsed.parseDiagnostics).toEqual([])
		expect(parsed.statements[0].moduleSpecifier.text).toBe("file:///pkg/user's/cli.cjs")
	})
	it('rewrites static import specifiers to the bundle', () => {
		const out = rewriteTsculptImports(`import { box } from 'tsculpt'`, SELF, ts)
		expect(out).toBe(`import { box } from ${TARGET}`)
	})

	it('rewrites tsculpt/core specifiers', () => {
		const out = rewriteTsculptImports(`import { box } from "tsculpt/core"`, SELF, ts)
		expect(out).toBe(`import { box } from ${TARGET}`)
	})

	it('rewrites side-effect imports, export-from, and dynamic import()', () => {
		const code = [
			`import 'tsculpt'`,
			`export * from 'tsculpt'`,
			`const m = await import('tsculpt')`,
		].join('\n')
		const out = rewriteTsculptImports(code, SELF, ts)
		expect(out).toBe(
			[`import ${TARGET}`, `export * from ${TARGET}`, `const m = await import(${TARGET})`].join(
				'\n'
			)
		)
	})

	it('does not modify string literals containing import-like text', () => {
		const code = `const label = 'import "tsculpt"'\nconst tpl = \`from 'tsculpt'\``
		expect(rewriteTsculptImports(code, SELF, ts)).toBe(code)
	})

	it('does not modify comments containing import-like text', () => {
		const code = `// import "tsculpt"\n/* from 'tsculpt' */\nconst x = 1`
		expect(rewriteTsculptImports(code, SELF, ts)).toBe(code)
	})

	it('rewrites the specifier but preserves surrounding string contents verbatim', () => {
		const code = `import { box } from 'tsculpt'\nconst label = 'import "tsculpt"'`
		const out = rewriteTsculptImports(code, SELF, ts)
		expect(out).toBe(`import { box } from ${TARGET}\nconst label = 'import "tsculpt"'`)
	})

	it('leaves unrelated specifiers and computed import() arguments alone', () => {
		const code = `import fs from 'node:fs'\nconst name = 'tsculpt'\nawait import(name)\nawait import('tscul' + 'pt')`
		expect(rewriteTsculptImports(code, SELF, ts)).toBe(code)
	})

	it('ignores similar-but-different package names', () => {
		const code = `import x from 'tsculpt-foo'\nimport y from '@tsculpt/core'`
		expect(rewriteTsculptImports(code, SELF, ts)).toBe(code)
	})

	it('points a source-mode entry at the package source entry', () => {
		const out = rewriteTsculptImports(
			`import { box } from 'tsculpt'`,
			'/pkg/src/cli/compiler.ts',
			ts
		)
		expect(out).toBe('import { box } from "file:///pkg/src/index.ts"')
	})

	it('points sculpts at a non-CJS bundle at the bundle itself', () => {
		const out = rewriteTsculptImports(
			`import { box } from 'tsculpt'`,
			'/pkg/dist/cli/index.bundle.mjs',
			ts
		)
		expect(out).toBe('import { box } from "file:///pkg/dist/cli/index.bundle.mjs"')
	})
})

/**
 * Parse a binary STL buffer: an 80-byte header, a uint32 triangle count,
 * then 50-byte records (12-byte normal + 3 vertices × 3 float32 coordinates
 * + uint16 attribute). Returns every vertex coordinate, in file order.
 */
function stlVertices(data: Buffer): number[] {
	const triangles = data.readUInt32LE(80)
	const coords: number[] = []
	for (let t = 0; t < triangles; t++) {
		const base = 84 + t * 50 + 12 // skip the 12-byte facet normal
		for (let v = 0; v < 3; v++) {
			for (let axis = 0; axis < 3; axis++) {
				coords.push(data.readFloatLE(base + (v * 3 + axis) * 4))
			}
		}
	}
	return coords
}

/** Overall axis-aligned extent (max − min over all coordinates). Fixture boxes are cubes, so this equals 2 × radius. */
function stlExtent(data: Buffer): number {
	const coords = stlVertices(data)
	return Math.max(...coords) - Math.min(...coords)
}

type Tri = [number[], number[], number[]]

/** Decode a binary STL buffer into triangles, in file order. */
function stlTriangles(data: Buffer): Tri[] {
	const triangles = data.readUInt32LE(80)
	const tris: Tri[] = []
	for (let t = 0; t < triangles; t++) {
		const base = 84 + t * 50 + 12 // skip the 12-byte facet normal
		const tri: Tri = [[], [], []]
		for (let v = 0; v < 3; v++) {
			for (let axis = 0; axis < 3; axis++) {
				tri[v]!.push(data.readFloatLE(base + (v * 3 + axis) * 4))
			}
		}
		tris.push(tri)
	}
	return tris
}

function signedVolume(tris: Tri[]): number {
	let v = 0
	for (const [a, b, c] of tris)
		v +=
			(a[0]! * (b[1]! * c[2]! - b[2]! * c[1]!) -
				a[1]! * (b[0]! * c[2]! - b[2]! * c[0]!) +
				a[2]! * (b[0]! * c[1]! - b[1]! * c[0]!)) /
			6
	return v
}

function extents(tris: Tri[]) {
	const mins = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY]
	const maxs = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY]
	for (const t of tris)
		for (const v of t)
			for (let i = 0; i < 3; i++) {
				mins[i] = Math.min(mins[i]!, v[i]!)
				maxs[i] = Math.max(maxs[i]!, v[i]!)
			}
	return { mins, sizes: maxs.map((m, i) => m - mins[i]!) }
}

// Note: source paths needing URL escaping (spaces, `#`) are not exercised
// here — Vitest's module runner re-resolves the file URL passed to
// `import()` and mangles `#` regardless of `pathToFileURL`. That escaping is
// a plain-Node property of the shipped bundle and is covered end-to-end by
// the packaged-CLI regression (scripts/test-cli-packaged.mjs).
describe('compileMesh temporary module handling', () => {
	const scratchDirs: string[] = []

	async function scratch(prefix = 'tsculpt-compiler-'): Promise<string> {
		const dir = await mkdtemp(join(tmpdir(), prefix))
		scratchDirs.push(dir)
		return dir
	}

	afterEach(async () => {
		await Promise.all(scratchDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
	})

	const boxSculpt = (radius: number, extra = '') =>
		`import { box } from 'tsculpt'\n${extra}\nexport default () => box({ radius: ${radius} })\n`

	let outputCounter = 0
	// Compile to a distinct output file per call (safe under concurrency,
	// unlike capturing the shared process.stdout) and return its bytes.
	async function compileToBuffer(file: string): Promise<Buffer> {
		const output = `${file}.out-${++outputCounter}.stl`
		await compileMesh(file, { format: 'stl', output })
		return readFile(output)
	}

	it('evaluates the current source when recompiling after an edit (no stale module cache)', async () => {
		const dir = await scratch()
		const file = join(dir, 'model.sculpt.ts')
		await writeFile(file, boxSculpt(1))
		const first = await compileToBuffer(file)
		expect(stlExtent(first)).toBeCloseTo(2, 4)

		await writeFile(file, boxSculpt(3))
		const second = await compileToBuffer(file)
		expect(stlExtent(second)).toBeCloseTo(6, 4)
	})

	it('compiles the same source concurrently, each evaluating its own source and cleaning only its own temp file', async () => {
		const dir = await scratch()
		const file = join(dir, 'model.sculpt.ts')
		// Record this module's own URL at evaluation time. With a shared
		// predictable temp path all three compiles would load one cached
		// module (one recorded URL); unique temp files must evaluate three
		// times under three distinct URLs — deterministically, not by timing.
		const recorder = ';(globalThis.__tsculptEvalUrls ??= []).push(import.meta.url)\n'
		await writeFile(file, boxSculpt(2, recorder))
		;(globalThis as { __tsculptEvalUrls?: string[] }).__tsculptEvalUrls = []

		const results = await Promise.all([
			compileToBuffer(file),
			compileToBuffer(file),
			compileToBuffer(file),
		])
		for (const stl of results) expect(stlExtent(stl)).toBeCloseTo(4, 4)

		const urls = (globalThis as unknown as { __tsculptEvalUrls: string[] }).__tsculptEvalUrls
		expect(urls).toHaveLength(3)
		expect(new Set(urls).size).toBe(3)
		for (const url of urls) {
			expect(decodeURIComponent(new URL(url).pathname)).toContain(file)
			expect(decodeURIComponent(new URL(url).pathname)).toMatch(/\.temp\.mjs$/)
		}

		const leftovers = (await readdir(dir)).filter((name) => name.endsWith('.mjs'))
		expect(leftovers).toEqual([])
	})

	it('does not overwrite or delete a preexisting file at the legacy predictable temp path', async () => {
		const dir = await scratch()
		const file = join(dir, 'model.sculpt.ts')
		const legacyTemp = `${file}.temp.mjs`
		await writeFile(file, boxSculpt(2))
		await writeFile(legacyTemp, '// user-owned sentinel — must survive compilation\n')

		const stl = await compileToBuffer(file)
		expect(stlExtent(stl)).toBeCloseTo(4, 4)
		expect(await readFile(legacyTemp, 'utf-8')).toBe(
			'// user-owned sentinel — must survive compilation\n'
		)
	})

	it('preserves relative imports from the sculpt (temp module stays beside the source)', async () => {
		const dir = await scratch()
		await mkdir(join(dir, 'parts'))
		await writeFile(
			join(dir, 'parts', 'helper.ts'),
			`import { box } from 'tsculpt'\nexport const helperBox = () => box({ radius: 2 })\n`
		)
		const file = join(dir, 'model.sculpt.ts')
		await writeFile(
			file,
			`import { helperBox } from './parts/helper.ts'\nexport default () => helperBox()\n`
		)

		const stl = await compileToBuffer(file)
		expect(stlExtent(stl)).toBeCloseTo(4, 4)
	})

	it('exports an asymmetric translated solid in source coordinates with outward winding', async () => {
		const dir = await scratch()
		const file = join(dir, 'model.sculpt.ts')
		// Same solid as the browser-handler regression in jscadGen.test.ts:
		// sizes 2x3x4 at corner (10,20,30), so both paths must decode to
		// mins (10,20,30), sizes (2,3,4), signed volume +24.
		await writeFile(
			file,
			`import { box, v3 } from 'tsculpt'\nexport default () => box({ radius: v3(1, 1.5, 2), center: v3(11, 21.5, 32) })\n`
		)
		const tris = stlTriangles(await compileToBuffer(file))
		expect(tris).toHaveLength(12)
		const { mins, sizes } = extents(tris)
		mins.forEach((m, i) => expect(m).toBeCloseTo([10, 20, 30][i]!, 3))
		sizes.forEach((s, i) => expect(s).toBeCloseTo([2, 3, 4][i]!, 3))
		expect(signedVolume(tris)).toBeCloseTo(24, 3)
	})

	it('reconstructs nested arguments from a flat Rod diameter label (shared-label buckets)', async () => {
		const dir = await scratch()
		const file = join(dir, 'nested.sculpt.ts')
		await writeFile(
			file,
			`import { box, v3 } from 'tsculpt'\n` +
				`export default ({ Pin: { 'Rod diameter': d = 18 as import('tsculpt').Decimal<10, 30> } = {} } = {}) => box({ radius: v3(d / 2, d / 2, 1) })\n` +
				`export function other({ Socket: { 'Rod diameter': e = 18 as import('tsculpt').Decimal<10, 30> } = {} } = {}) { return box({ radius: e }) }\n`
		)
		const output = join(dir, 'out.stl')
		await compileMesh(file, { format: 'stl', output, params: { 'Rod diameter': 19 } })
		// Default export selected: pin radius is 19/2 = 9.5, so extent is 19.
		expect(stlExtent(await readFile(output))).toBeCloseTo(19, 3)
	})

	it('stops managed evaluation on conflicting shared declarations, naming both paths', async () => {
		const dir = await scratch()
		const file = join(dir, 'conflict.sculpt.ts')
		await writeFile(
			file,
			`import { box } from 'tsculpt'\n` +
				// Top-level side effect proves whether the module was imported at all.
				'(globalThis.__bucketConflictEval = true)\n' +
				`export default ({ 'Socket depth': a = 25 as import('tsculpt').Decimal<20, 30> } = {}) => box({ radius: a })\n` +
				`export function foot({ 'Socket depth': b = 25 as import('tsculpt').Decimal<15, 30> } = {}) { return box({ radius: b }) }\n`
		)
		;(globalThis as { __bucketConflictEval?: boolean }).__bucketConflictEval = undefined
		const output = join(dir, 'out.stl')
		await expect(compileMesh(file, { format: 'stl', output })).rejects.toThrow(
			/default > Socket depth/
		)
		await expect(compileMesh(file, { format: 'stl', output })).rejects.toThrow(
			/foot > Socket depth/
		)
		// Conflict is detected before the sculpt module is ever imported.
		expect((globalThis as { __bucketConflictEval?: boolean }).__bucketConflictEval).toBeUndefined()
		expect((await readdir(dir)).filter((name) => name.endsWith('.mjs'))).toEqual([])
	})

	it('cleans up its own temp file when evaluation throws', async () => {
		const dir = await scratch()
		const file = join(dir, 'model.sculpt.ts')
		await writeFile(file, `export default () => { throw new Error('boom') }\n`)

		await expect(compileToBuffer(file)).rejects.toThrow('boom')
		expect((await readdir(dir)).filter((name) => name.endsWith('.mjs'))).toEqual([])
	})
})

describe('compileMesh parameter files (add-parameter-files)', () => {
	const scratchDirs: string[] = []

	async function scratch(prefix = 'tsculpt-params-'): Promise<string> {
		const dir = await mkdtemp(join(tmpdir(), prefix))
		scratchDirs.push(dir)
		return dir
	}

	async function runCompileCli(args: string[], cwd: string): Promise<void> {
		const { createCompileCommand } = await import('./commands/compile')
		const previousCwd = process.cwd()
		try {
			process.chdir(cwd)
			await createCompileCommand().parseAsync(args, { from: 'user' })
		} finally {
			process.chdir(previousCwd)
		}
	}

	afterEach(async () => {
		await Promise.all(scratchDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
	})

	const rackSculpt = () =>
		"import { type Decimal, box, libraryParameterDescriptor, v3 } from 'tsculpt'\n" +
		"export const libraryParameters = libraryParameterDescriptor('gear-lib', {\n" +
		"  'Tooth count': { default: 12, type: 'Integer', args: [1, 100] },\n" +
		'})\n' +
		'export default function hub({\n' +
		"\t'Rod diameter': d = 18 as Decimal<10, 30>,\n" +
		"\t'Show rods': show = false as boolean,\n" +
		'} = {}) { return box({ radius: v3(d / 2, d / 2, show ? 50 : 5) }) }\n' +
		'export function foot({\n' +
		"\t'Rod diameter': d = 18 as Decimal<10, 30>,\n" +
		'} = {}) { return box({ radius: v3(d / 2, d / 2, 5) }) }\n'

	it('round trip: --params-file rack.yaml selecting foot gives Ø19 without Show rods; JSON identical; hub restores Show rods', async () => {
		const dir = await scratch()
		const file = join(dir, 'rack.sculpt.ts')
		await writeFile(file, rackSculpt())
		const yamlPath = join(dir, 'rack.yaml')
		await writeFile(yamlPath, 'version: 1\nmodel:\n  Rod diameter: 19\n  Show rods: true\n')
		const jsonPath = join(dir, 'rack.json')
		await writeFile(
			jsonPath,
			JSON.stringify({ version: 1, model: { 'Rod diameter': 19, 'Show rods': true } })
		)

		const yamlOut = join(dir, 'foot-yaml.stl')
		await compileMesh(file, {
			format: 'stl',
			output: yamlOut,
			exportName: 'foot',
			paramsFile: yamlPath,
		})
		const jsonOut = join(dir, 'foot-json.stl')
		await compileMesh(file, {
			format: 'stl',
			output: jsonOut,
			exportName: 'foot',
			paramsFile: jsonPath,
		})
		const yamlStl = await readFile(yamlOut)
		const jsonStl = await readFile(jsonOut)
		expect(stlExtent(yamlStl)).toBeCloseTo(19, 3)
		// JSON equivalent produces identical geometry.
		expect(jsonStl.equals(yamlStl)).toBe(true)

		// Switching back to the hub restores Show rods (tall preview box).
		const hubOut = join(dir, 'hub.stl')
		await compileMesh(file, { format: 'stl', output: hubOut, paramsFile: yamlPath })
		const hubTris = stlTriangles(await readFile(hubOut))
		expect(extents(hubTris).sizes[0]).toBeCloseTo(19, 3)
		expect(extents(hubTris).sizes[2]).toBeCloseTo(100, 3)
	})

	it('layering: project 17, file 18, inline 19 — 19 wins and its source is the inline override', async () => {
		const dir = await scratch()
		const file = join(dir, 'rack.sculpt.ts')
		await writeFile(file, rackSculpt())
		const yamlPath = join(dir, 'rack.yaml')
		await writeFile(yamlPath, 'version: 1\nmodel:\n  Rod diameter: 18\n')

		const { extractParameterMetadata } = await import('../vite/paramMetadata')
		const { functions } = extractParameterMetadata(rackSculpt())
		const union: Record<string, (typeof functions)[string][string]> = {}
		for (const fn of Object.values(functions))
			for (const [label, cfg] of Object.entries(fn)) union[label] ??= cfg
		const document = decodeParameterDocument(
			parseParameterDocumentText(await readFile(yamlPath, 'utf-8'), yamlPath),
			yamlPath
		)
		const resolved = resolveCompileParameters(
			{
				format: 'stl',
				params: { 'Rod diameter': 17 },
				inlineParams: { 'Rod diameter': 19 },
				paramsFile: yamlPath,
			},
			union,
			document
		)
		expect(resolved.params['Rod diameter']).toBe(19)
		expect(resolved.sources['Rod diameter']).toBe('params (--params)')

		const out = join(dir, 'layered.stl')
		await compileMesh(file, {
			format: 'stl',
			output: out,
			exportName: 'foot',
			params: { 'Rod diameter': 17 },
			inlineParams: { 'Rod diameter': 19 },
			paramsFile: yamlPath,
		})
		expect(stlExtent(await readFile(out))).toBeCloseTo(19, 3)
	})

	it('atomic validation: duplicate model key exits unsuccessfully with no output replacement', async () => {
		const dir = await scratch()
		const file = join(dir, 'rack.sculpt.ts')
		await writeFile(file, rackSculpt())
		const yamlPath = join(dir, 'rack.yaml')
		await writeFile(yamlPath, 'version: 1\nmodel:\n  Rod diameter: 19\n  Rod diameter: 20\n')
		const out = join(dir, 'keep.stl')
		await writeFile(out, 'prior-output')
		await expect(
			compileMesh(file, { format: 'stl', output: out, paramsFile: yamlPath })
		).rejects.toThrow(/rack\.yaml/)
		expect(await readFile(out, 'utf-8')).toBe('prior-output')
	})

	it('--save-params writes the normalized snapshot on a separate path from geometry', async () => {
		const dir = await scratch()
		const file = join(dir, 'rack.sculpt.ts')
		await writeFile(file, rackSculpt())
		const yamlPath = join(dir, 'rack.yaml')
		await writeFile(yamlPath, 'version: 1\nmodel:\n  Rod diameter: 19\n  Show rods: true\n')
		const out = join(dir, 'hub.stl')
		const saved = join(dir, 'saved.yaml')
		await compileMesh(file, {
			format: 'stl',
			output: out,
			paramsFile: yamlPath,
			saveParams: saved,
		})
		expect(extents(stlTriangles(await readFile(out))).sizes[0]).toBeCloseTo(19, 3)
		const decoded = decodeParameterDocument(
			parseParameterDocumentText(await readFile(saved, 'utf-8'), saved),
			saved
		)
		expect(decoded.model).toEqual({ 'Rod diameter': 19, 'Show rods': true })
	})

	it('--save-params succeeds for a library-only document (libraries validated independently)', async () => {
		const dir = await scratch()
		const file = join(dir, 'rack.sculpt.ts')
		await writeFile(file, rackSculpt())
		const yamlPath = join(dir, 'rack.yaml')
		await writeFile(
			yamlPath,
			'version: 1\nmodel:\n  Rod diameter: 19\nlibraries:\n  gear-lib:\n    Tooth count: 12\n'
		)
		const out = join(dir, 'hub.stl')
		const saved = join(dir, 'saved.yaml')
		await compileMesh(file, {
			format: 'stl',
			output: out,
			paramsFile: yamlPath,
			saveParams: saved,
		})
		expect(extents(stlTriangles(await readFile(out))).sizes[0]).toBeCloseTo(19, 3)
		const decoded = decodeParameterDocument(
			parseParameterDocumentText(await readFile(saved, 'utf-8'), saved),
			saved
		)
		expect(decoded.model).toEqual({ 'Rod diameter': 19 })
		expect(decoded.libraries).toEqual({ 'gear-lib': { 'Tooth count': 12 } })
	})

	it('--save-params validation fails before replacing geometry output', async () => {
		const dir = await scratch()
		const file = join(dir, 'rack.sculpt.ts')
		await writeFile(file, rackSculpt())
		const out = join(dir, 'keep.stl')
		await writeFile(out, 'prior-output')
		const saved = join(dir, 'saved.yaml')
		await expect(
			compileMesh(file, {
				format: 'stl',
				output: out,
				params: { Bogus: 1 },
				saveParams: saved,
			})
		).rejects.toThrow(/Bogus/)
		expect(await readFile(out, 'utf-8')).toBe('prior-output')
	})

	it('rejects --save-params equal to the geometry output path before any write', async () => {
		const dir = await scratch()
		const file = join(dir, 'rack.sculpt.ts')
		await writeFile(file, rackSculpt())
		const same = join(dir, 'same.out')
		await writeFile(same, 'prior-content')
		await expect(
			compileMesh(file, { format: 'stl', output: same, saveParams: same })
		).rejects.toThrow(/save-params.*(separate|different)/i)
		expect(await readFile(same, 'utf-8')).toBe('prior-content')
	})

	it('applies aliases per layer: document old spelling wins and sources stay canonical', async () => {
		const dir = await scratch()
		const file = join(dir, 'rack.sculpt.ts')
		await writeFile(file, rackSculpt())
		const yamlPath = join(dir, 'rack.yaml')
		await writeFile(yamlPath, 'version: 1\nmodel:\n  Rod dia: 18\n')

		const { extractParameterMetadata } = await import('../vite/paramMetadata')
		const { functions } = extractParameterMetadata(rackSculpt())
		const union: Record<string, (typeof functions)[string][string]> = {}
		for (const fn of Object.values(functions))
			for (const [label, cfg] of Object.entries(fn)) union[label] ??= cfg
		const document = decodeParameterDocument(
			parseParameterDocumentText(await readFile(yamlPath, 'utf-8'), yamlPath),
			yamlPath
		)
		const resolved = resolveCompileParameters(
			{
				format: 'stl',
				params: { 'Rod diameter': 17 },
				paramsFile: yamlPath,
				paramAliases: { 'Rod dia': 'Rod diameter' },
			},
			union,
			document
		)
		expect(resolved.params['Rod diameter']).toBe(18)
		expect(resolved.model).toEqual({ 'Rod diameter': 18 })
		expect(resolved.sources['Rod diameter']).toBe(`params-file:${yamlPath}`)
		expect('Rod dia' in resolved.sources).toBe(false)

		const out = join(dir, 'alias.stl')
		await compileMesh(file, {
			format: 'stl',
			output: out,
			exportName: 'foot',
			params: { 'Rod diameter': 17 },
			paramsFile: yamlPath,
			paramAliases: { 'Rod dia': 'Rod diameter' },
		})
		expect(stlExtent(await readFile(out))).toBeCloseTo(18, 3)
	})

	it('compile command plumbs config paramAliases and --param-alias into compilation', async () => {
		const dir = await scratch()
		const file = join(dir, 'rack.sculpt.ts')
		await writeFile(file, rackSculpt())
		const yamlPath = join(dir, 'rack.yaml')
		await writeFile(yamlPath, 'version: 1\nmodel:\n  Rod dia: 18\n')
		await writeFile(
			join(dir, 'tsculpt.config.json'),
			JSON.stringify({
				paramAliases: { 'Rod dia': 'Rod diameter' },
				defaultParams: { 'Rod diameter': 17 },
			})
		)
		const out = join(dir, 'cli-alias.stl')
		const { compileCommand } = await import('./commands/compile')
		const previousCwd = process.cwd()
		try {
			process.chdir(dir)
			await compileCommand.parseAsync(
				[
					file,
					'-e',
					'foot',
					'--params-file',
					yamlPath,
					'--param-alias',
					'Rod dia=Rod diameter',
					'-o',
					out,
				],
				{ from: 'user' }
			)
		} finally {
			process.chdir(previousCwd)
		}
		expect(stlExtent(await readFile(out))).toBeCloseTo(18, 3)
	})

	it('CLI alias migration without --params-file: canonical project default + old-spelling inline override', async () => {
		const dir = await scratch()
		const file = join(dir, 'rack.sculpt.ts')
		await writeFile(file, rackSculpt())
		await writeFile(
			join(dir, 'tsculpt.config.json'),
			JSON.stringify({
				defaultParams: { 'Rod diameter': 17 },
				paramAliases: { 'Rod dia': 'Rod diameter' },
			})
		)
		const out = join(dir, 'canonical-project-alias-inline.stl')
		await runCompileCli([file, '-e', 'foot', '--params', '{"Rod dia":18}', '-o', out], dir)
		expect(stlExtent(await readFile(out))).toBeCloseTo(18, 3)
	})

	it('CLI alias migration without --params-file: old-spelling project default + canonical inline override', async () => {
		const dir = await scratch()
		const file = join(dir, 'rack.sculpt.ts')
		await writeFile(file, rackSculpt())
		await writeFile(
			join(dir, 'tsculpt.config.json'),
			JSON.stringify({
				defaultParams: { 'Rod dia': 17 },
				paramAliases: { 'Rod dia': 'Rod diameter' },
			})
		)
		const out = join(dir, 'alias-project-canonical-inline.stl')
		await runCompileCli([file, '-e', 'foot', '--params', '{"Rod diameter":19}', '-o', out], dir)
		expect(stlExtent(await readFile(out))).toBeCloseTo(19, 3)
	})

	it('CLI --param-alias accepts prototype-named and unsafe old labels as own keys', async () => {
		for (const oldLabel of ['toString', 'constructor', '__proto__', 'prototype']) {
			const dir = await scratch()
			const file = join(dir, 'rack.sculpt.ts')
			await writeFile(file, rackSculpt())
			const out = join(dir, 'proto-alias.stl')
			const paramsJson = JSON.stringify({ [oldLabel]: 18 })
			await runCompileCli(
				[
					file,
					'-e',
					'foot',
					'--params',
					paramsJson,
					'--param-alias',
					`${oldLabel}=Rod diameter`,
					'-o',
					out,
				],
				dir
			)
			expect(stlExtent(await readFile(out))).toBeCloseTo(18, 3)
		}
		expect(Object.prototype.hasOwnProperty.call(Object.prototype, 'Rod diameter')).toBe(false)
		expect(({} as Record<string, unknown>)['Rod diameter']).toBeUndefined()
	})
	it('compile command preserves config paramAliases with unsafe own keys', async () => {
		const dir = await scratch()
		const file = join(dir, 'rack.sculpt.ts')
		await writeFile(file, rackSculpt())
		await writeFile(
			join(dir, 'tsculpt.config.json'),
			'{"paramAliases":{"__proto__":"Rod diameter","prototype":"Rod diameter"}}'
		)
		for (const oldLabel of ['__proto__', 'prototype']) {
			const out = join(dir, `config-proto-${oldLabel}.stl`)
			await runCompileCli(
				[file, '-e', 'foot', '--params', JSON.stringify({ [oldLabel]: 18 }), '-o', out],
				dir
			)
			expect(stlExtent(await readFile(out))).toBeCloseTo(18, 3)
		}
	})
	it('validates library buckets semantically: unknown labels, types, bounds and undeclared packages reject before output replacement', async () => {
		const dir = await scratch()
		const file = join(dir, 'rack.sculpt.ts')
		await writeFile(file, rackSculpt())
		const cases: [string, RegExp][] = [
			['version: 1\nlibraries:\n  gear-lib:\n    Nope: 1\n', /unknown library parameter "Nope"/],
			[
				"version: 1\nlibraries:\n  gear-lib:\n    Tooth count: 'many'\n",
				/libraries\.gear-lib\.Tooth count/,
			],
			['version: 1\nlibraries:\n  gear-lib:\n    Tooth count: 0\n', /below the declared minimum/],
			[
				'version: 1\nlibraries:\n  gear-lib:\n    Tooth count: 101\n',
				/exceeds the declared maximum/,
			],
			[
				'version: 1\nlibraries:\n  other-lib:\n    Tooth count: 12\n',
				/unknown library "other-lib"/,
			],
		]
		for (const [index, [documentText, expectedError]] of cases.entries()) {
			const yamlPath = join(dir, `bad-library-${index}.yaml`)
			await writeFile(yamlPath, documentText)
			const out = join(dir, `bad-library-${index}.stl`)
			await writeFile(out, 'prior-output')
			const saved = join(dir, `bad-library-${index}-saved.yaml`)
			await expect(
				compileMesh(file, { format: 'stl', output: out, paramsFile: yamlPath, saveParams: saved })
			).rejects.toThrow(expectedError)
			expect(await readFile(out, 'utf-8')).toBe('prior-output')
			await expect(readFile(saved, 'utf-8')).rejects.toThrow()
		}
		// A sculpt exporting no library descriptors rejects any library bucket.
		const plain = join(dir, 'plain.sculpt.ts')
		await writeFile(
			plain,
			"import { box } from 'tsculpt'\nexport default () => box({ radius: 1 })\n"
		)
		const plainYaml = join(dir, 'plain.yaml')
		await writeFile(plainYaml, 'version: 1\nlibraries:\n  gear-lib:\n    Tooth count: 12\n')
		const plainOut = join(dir, 'plain.stl')
		await writeFile(plainOut, 'prior-plain')
		await expect(
			compileMesh(plain, { format: 'stl', output: plainOut, paramsFile: plainYaml })
		).rejects.toThrow(/unknown library "gear-lib"/)
		expect(await readFile(plainOut, 'utf-8')).toBe('prior-plain')
	})

	it('resolveCompileParameters validates library buckets when libraryConfig is supplied', async () => {
		const dir = await scratch()
		const file = join(dir, 'rack.sculpt.ts')
		const source = rackSculpt()
		await writeFile(file, source)
		const yamlPath = join(dir, 'library-wrong-type.yaml')
		await writeFile(yamlPath, "version: 1\nlibraries:\n  gear-lib:\n    Tooth count: 'many'\n")
		const { extractParameterMetadata } = await import('../vite/paramMetadata')
		const { functions } = extractParameterMetadata(source)
		const union: Record<string, (typeof functions)[string][string]> = {}
		for (const fn of Object.values(functions))
			for (const [label, cfg] of Object.entries(fn)) union[label] ??= cfg
		const document = decodeParameterDocument(
			parseParameterDocumentText(await readFile(yamlPath, 'utf-8'), yamlPath),
			yamlPath
		)
		expect(() =>
			resolveCompileParameters(
				{
					format: 'stl',
					paramsFile: yamlPath,
					libraryConfig: {
						'gear-lib': {
							'Tooth count': { default: 12, type: 'Integer', args: [1, 100] },
						},
					},
				},
				union,
				document
			)
		).toThrow(/libraries\.gear-lib\.Tooth count/)
	})

	it('--save-params without -o streams exact geometry bytes to stdout and routes status to stderr', async () => {
		const dir = await scratch()
		const file = join(dir, 'rack.sculpt.ts')
		await writeFile(file, rackSculpt())
		const yamlPath = join(dir, 'rack.yaml')
		await writeFile(yamlPath, 'version: 1\nmodel:\n  Rod diameter: 19\n')
		const expectedOut = join(dir, 'expected.stl')
		await compileMesh(file, {
			format: 'stl',
			output: expectedOut,
			exportName: 'foot',
			paramsFile: yamlPath,
		})
		const expected = await readFile(expectedOut)
		const saved = join(dir, 'streamed-saved.yaml')
		const stdoutChunks: Buffer[] = []
		const statusMessages: string[] = []
		const stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation(((
			chunk: string | Uint8Array,
			encodingOrCallback?: unknown,
			callback?: unknown
		) => {
			stdoutChunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk))
			const cb = typeof encodingOrCallback === 'function' ? encodingOrCallback : callback
			if (typeof cb === 'function') (cb as () => void)()
			return true
		}) as typeof process.stdout.write)
		const stderrSpy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
			statusMessages.push(args.map(String).join(' '))
		})
		try {
			await compileMesh(file, {
				format: 'stl',
				exportName: 'foot',
				paramsFile: yamlPath,
				saveParams: saved,
			})
		} finally {
			stdoutSpy.mockRestore()
			stderrSpy.mockRestore()
		}
		const stdout = Buffer.concat(stdoutChunks)
		expect(stdout.equals(expected)).toBe(true)
		expect(stdout.readUInt32LE(80)).toBeGreaterThan(0)
		expect(stdout.length).toBe(84 + 50 * stdout.readUInt32LE(80))
		const stderr = statusMessages.join('\n')
		expect(stderr).toContain(`Successfully saved parameters to ${saved}`)
		expect(stderr).not.toContain('Successfully compiled')
		expect(await readFile(saved, 'utf-8')).toContain('Rod diameter: 19')
	})

	it('concurrent compiles do not leak generation overrides into an unscoped compile', async () => {
		const dir = await scratch()
		const file = join(dir, 'grain.sculpt.ts')
		await writeFile(
			file,
			"import { box, generation } from 'tsculpt'\n" +
				'export default async () => {\n' +
				'\tawait new Promise((resolve) => setTimeout(resolve, 120))\n' +
				'\treturn box({ radius: generation.grain as number })\n' +
				'}\n'
		)
		const yamlPath = join(dir, 'grain.yaml')
		await writeFile(yamlPath, 'version: 1\ngeneration:\n  grain: 2\n')
		const scopedOut = join(dir, 'scoped.stl')
		const plainOut = join(dir, 'plain.stl')
		await Promise.all([
			compileMesh(file, { format: 'stl', output: scopedOut, paramsFile: yamlPath }),
			compileMesh(file, { format: 'stl', output: plainOut }),
		])
		// Scoped compile reads grain 2 (extent 4); the concurrent compile
		// without a document must read the default 0.5 (extent 1), not leak 2.
		expect(stlExtent(await readFile(scopedOut))).toBeCloseTo(4, 3)
		expect(stlExtent(await readFile(plainOut))).toBeCloseTo(1, 3)
	})
})
