import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { compileMesh, rewriteTsculptImports } from './compiler'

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
