import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { lastUsedParameterStorageKey } from '../core/configuration-presets'
import { decodeParameterDocument, parseParameterDocumentText } from '../core/parameter-files'
import { runBatch } from './batch'
import {
	compileMesh,
	importSculptModule,
	resolveCompileParameters,
	rewriteTsculptImports,
} from './compiler'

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

	it('rewrites tsculpt/manufacturing specifiers to the same bundle', () => {
		const out = rewriteTsculptImports(
			`import { compensateMesh } from "tsculpt/manufacturing"`,
			SELF,
			ts
		)
		expect(out).toBe(`import { compensateMesh } from ${TARGET}`)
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

	it('does not treat an unrelated Process profile choice as a manufacturing preset', async () => {
		const dir = await scratch()
		const file = join(dir, 'draft.sculpt.ts')
		await writeFile(
			file,
			[
				"import { box } from 'tsculpt'",
				'export default function draft({ "Process profile": profile = "draft" } = {}) {',
				'  if (profile !== "draft") throw new Error("unexpected draft profile")',
				'  return box({ radius: 1 })',
				'}',
			].join('\n')
		)
		const out = join(dir, 'draft.stl')
		const messages: string[] = []
		const spy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
			messages.push(args.map(String).join(' '))
		})
		try {
			await compileMesh(file, {
				format: 'stl',
				output: out,
				inlineParams: { 'Process profile': 'draft' },
				verbose: 'info',
			})
		} finally {
			spy.mockRestore()
		}
		expect((await readFile(out)).length).toBeGreaterThan(0)
		expect(messages.join('\n')).not.toContain('print features')
		expect(messages.join('\n')).not.toContain('unknown process profile')
	})

	it('collects deferred lazy Computed findings before gating writes and drains pending work on rejection', async () => {
		const dir = await scratch()
		const file = join(process.cwd(), 'example/deferred-diagnostics-fixture.sculpt.ts')
		const yamlPath = join(dir, 'generation.yaml')
		await writeFile(yamlPath, 'version: 1\ngeneration:\n  maxEdgeLength: 0.25\n')
		const deferredOut = join(dir, 'deferred.stl')
		const messages: string[] = []
		const spy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
			messages.push(args.map(String).join(' '))
		})
		let error: unknown
		try {
			await compileMesh(file, {
				format: 'stl',
				output: deferredOut,
				inlineParams: { Width: 16 },
				paramsFile: yamlPath,
				verbose: 'info',
			})
		} catch (caught) {
			error = caught
		} finally {
			spy.mockRestore()
		}
		const stderr = messages.join('\n')
		expect(error).toBeInstanceOf(Error)
		expect((error as Error).message).toContain('Model reported 2 error diagnostic(s)')
		expect(stderr).toContain('deferred helper width=16 maxEdge=0.25')
		expect(stderr).toContain('constraint-conflict')
		expect(stderr).toContain('deferred segment width=16 maxEdge=0.25')
		expect(stderr.indexOf('deferred helper width=16')).toBeLessThan(
			stderr.indexOf('constraint-conflict')
		)
		expect(stderr.indexOf('constraint-conflict')).toBeLessThan(
			stderr.indexOf('deferred segment width=16')
		)
		expect(await readdir(dir)).not.toContain('deferred.stl')
		expect(stderr.match(/deferred helper width=16/g)).toHaveLength(1)

		const rejectOut = join(dir, 'reject.stl')
		const rejectYaml = join(dir, 'reject-generation.yaml')
		await writeFile(rejectYaml, 'version: 1\ngeneration:\n  maxEdgeLength: 0.4\n')
		const rejectMessages: string[] = []
		const rejectSpy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
			rejectMessages.push(args.map(String).join(' '))
		})
		let rejectError: unknown
		try {
			await compileMesh(file, {
				format: 'stl',
				output: rejectOut,
				exportName: 'deferredReject',
				paramsFile: rejectYaml,
			})
		} catch (caught) {
			rejectError = caught
		} finally {
			rejectSpy.mockRestore()
		}
		const rejectStderr = rejectMessages.join('\n')
		expect(rejectError).toBeInstanceOf(Error)
		expect((rejectError as Error).message).toContain('deferred diagnostics failure')
		expect(rejectStderr).toContain('deferred failure width=12')
		expect(rejectStderr).toContain('pending framework branch width=12 maxEdge=0.4 grain=0.1')
		expect(rejectStderr.indexOf('deferred failure width=12')).toBeLessThan(
			rejectStderr.indexOf('pending framework branch width=12')
		)
		expect(await readdir(dir)).not.toContain('reject.stl')

		const clean = join(dir, 'clean.sculpt.ts')
		await writeFile(
			clean,
			"import { box } from 'tsculpt'\nexport default () => box({ radius: 1 })\n"
		)
		const cleanOut = join(dir, 'clean.stl')
		await compileMesh(clean, { format: 'stl', output: cleanOut })
		expect(await readdir(dir)).toContain('clean.stl')
	})

	it('gates output on error diagnostics, reports all of them and writes advisory success', async () => {
		const dir = await scratch()
		const captureStderr = async (fn: () => Promise<void>) => {
			const messages: string[] = []
			const spy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
				messages.push(args.map(String).join(' '))
			})
			let error: unknown
			try {
				await fn()
			} catch (caught) {
				error = caught
			} finally {
				spy.mockRestore()
			}
			return { messages, stderr: messages.join('\n'), error }
		}

		const failing = join(dir, 'failing.sculpt.ts')
		await writeFile(
			failing,
			"import { assert, box } from 'tsculpt'\n" +
				"assert(false, 'module init failed')\n" +
				'export default () => {\n' +
				"  assert(false, 'first model error')\n" +
				"  assert(false, 'second model error')\n" +
				'  return box({ radius: 1 })\n' +
				'}\n'
		)
		const failingOut = join(dir, 'failing.stl')
		await writeFile(failingOut, 'preexisting output')
		const failed = await captureStderr(() =>
			compileMesh(failing, { format: 'stl', output: failingOut })
		)
		expect(failed.error).toBeInstanceOf(Error)
		expect((failed.error as Error).message).toContain('Model reported 3 error diagnostic(s)')
		expect(failed.stderr).toContain('module init failed')
		expect(failed.stderr).toContain('first model error')
		expect(failed.stderr).toContain('second model error')
		expect(failed.stderr).toContain('error:')
		expect(await readFile(failingOut, 'utf-8')).toBe('preexisting output')

		const absentOut = join(dir, 'absent.stl')
		const absent = await captureStderr(() =>
			compileMesh(failing, { format: 'stl', output: absentOut })
		)
		expect(absent.error).toBeInstanceOf(Error)
		expect(await readdir(dir)).not.toContain('absent.stl')

		const advisory = join(dir, 'advisory.sculpt.ts')
		await writeFile(
			advisory,
			'/**\n * Advisory JSDoc documentation must never reach stderr.\n */\n' +
				"import { box, info, warn } from 'tsculpt'\n" +
				'export default () => {\n' +
				'  warn`advisory note`\n' +
				'  info`measurement note`\n' +
				'  return box({ radius: 1 })\n' +
				'}\n'
		)
		const advisoryOut = join(dir, 'advisory.stl')
		const advisedDefault = await captureStderr(() =>
			compileMesh(advisory, { format: 'stl', output: advisoryOut })
		)
		expect(advisedDefault.error).toBeUndefined()
		expect(advisedDefault.stderr).toContain('warning:')
		expect(advisedDefault.stderr).toContain('advisory note')
		expect(advisedDefault.stderr).not.toContain('measurement note')
		expect(advisedDefault.stderr).not.toContain('Advisory JSDoc documentation')

		const advisedInfo = await captureStderr(() =>
			compileMesh(advisory, { format: 'stl', output: advisoryOut, verbose: 'info' })
		)
		expect(advisedInfo.error).toBeUndefined()
		expect(advisedInfo.stderr).toContain('warning:')
		expect(advisedInfo.stderr).toContain('advisory note')
		expect(advisedInfo.stderr).toContain('info:')
		expect(advisedInfo.stderr).toContain('measurement note')
		expect(advisedInfo.stderr).not.toContain('Advisory JSDoc documentation')

		const advisedErrorOnly = await captureStderr(() =>
			compileMesh(advisory, { format: 'stl', output: advisoryOut, verbose: 'error' })
		)
		expect(advisedErrorOnly.error).toBeUndefined()
		expect(advisedErrorOnly.stderr).not.toContain('advisory note')
		expect(advisedErrorOnly.stderr).not.toContain('measurement note')
		expect(await readdir(dir)).toContain('advisory.stl')

		const invalidVerbose = await captureStderr(() =>
			compileMesh(advisory, {
				format: 'stl',
				output: advisoryOut,
				verbose: 'debug' as never,
			})
		)
		expect(invalidVerbose.error).toBeInstanceOf(Error)
		expect((invalidVerbose.error as Error).message).toMatch(/--verbose/)
		expect(await readdir(dir)).toContain('advisory.stl')
	})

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

	it('awaits suspended module-init findings before export selection and cleans up', async () => {
		const dir = await scratch()
		const file = join(dir, 'suspended-init.sculpt.ts')
		await writeFile(
			file,
			'/**\n * Suspended init documentation must never reach stderr.\n */\n' +
				"import { box, info, warn, withGlobals } from 'tsculpt'\n" +
				'withGlobals(async () => {\n' +
				'  await Promise.resolve()\n' +
				'  warn`cli suspended init warning`\n' +
				'  info`cli suspended init info`\n' +
				'}, { maxEdgeLength: 0.5 })\n' +
				'export default () => box({ radius: 1 })\n'
		)
		const output = join(dir, 'suspended.stl')
		const messages: string[] = []
		const spy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
			messages.push(args.map(String).join(' '))
		})
		try {
			await compileMesh(file, { format: 'stl', output, verbose: 'info' })
		} finally {
			spy.mockRestore()
		}
		const stderr = messages.join('\n')
		expect(stderr.match(/cli suspended init warning/g)).toHaveLength(1)
		expect(stderr.match(/cli suspended init info/g)).toHaveLength(1)
		expect(stderr).not.toContain('Suspended init documentation')
		expect(await readdir(dir)).toContain('suspended.stl')
		expect((await readdir(dir)).filter((name) => name.endsWith('.mjs'))).toEqual([])
	})

	it('fails on rejected tracked module-init work, leaves output untouched and removes its temp file', async () => {
		const dir = await scratch()
		const file = join(dir, 'reject-init.sculpt.ts')
		await writeFile(
			file,
			"import { assert, box, withGlobals } from 'tsculpt'\n" +
				'withGlobals(async () => {\n' +
				'  await Promise.resolve()\n' +
				"  assert(false, 'cli rejected init finding')\n" +
				"  throw new Error('cli init reject boom')\n" +
				'}, { maxEdgeLength: 0.5 })\n' +
				'export default () => box({ radius: 1 })\n'
		)
		const output = join(dir, 'rejected.stl')
		await writeFile(output, 'preexisting output')
		const messages: string[] = []
		const spy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
			messages.push(args.map(String).join(' '))
		})
		let failure: unknown
		try {
			await compileMesh(file, { format: 'stl', output })
		} catch (error) {
			failure = error
		} finally {
			spy.mockRestore()
		}
		expect(failure).toBeInstanceOf(Error)
		expect((failure as Error).message).toContain('cli init reject boom')
		expect(messages.join('\n')).toContain('cli rejected init finding')
		expect(await readFile(output, 'utf-8')).toBe('preexisting output')
		expect((await readdir(dir)).filter((name) => name.endsWith('.mjs'))).toEqual([])
	})

	it('awaits tracked module-init work during importSculptModule preflight without duplicating compilation findings', async () => {
		const dir = await scratch()
		const file = join(dir, 'preflight-init.sculpt.ts')
		await writeFile(
			file,
			"import { box, warn, withGlobals } from 'tsculpt'\n" +
				'let ready = false\n' +
				'withGlobals(async () => {\n' +
				'  await new Promise((resolve) => setTimeout(resolve, 10))\n' +
				'  ready = true\n' +
				"  warn(false, 'cli preflight init finding')\n" +
				'}, { maxEdgeLength: 0.5 })\n' +
				'export function isReady() { return ready }\n' +
				'export default () => box({ radius: 1 })\n'
		)
		const preflightMessages: string[] = []
		let preflightSpy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
			preflightMessages.push(args.map(String).join(' '))
		})
		let module: Record<string, unknown>
		try {
			module = await importSculptModule(file)
		} finally {
			preflightSpy.mockRestore()
		}
		expect((module.isReady as () => boolean)()).toBe(true)
		expect(preflightMessages.join('\n')).not.toContain('cli preflight init finding')
		expect((await readdir(dir)).filter((name) => name.endsWith('.mjs'))).toEqual([])

		const output = join(dir, 'preflight.stl')
		const compileMessages: string[] = []
		preflightSpy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
			compileMessages.push(args.map(String).join(' '))
		})
		try {
			await compileMesh(file, { format: 'stl', output })
		} finally {
			preflightSpy.mockRestore()
		}
		expect(compileMessages.join('\n').match(/cli preflight init finding/g)).toHaveLength(1)
		expect(await readdir(dir)).toContain('preflight.stl')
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

describe('configuration presets & batch compile (add-configuration-presets tasks 2.1-2.3)', () => {
	const dirs: string[] = []
	async function scratch(): Promise<string> {
		const dir = await mkdtemp(join(tmpdir(), 'tsculpt-presets-'))
		dirs.push(dir)
		return dir
	}
	afterEach(async () => {
		await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
		vi.unstubAllGlobals()
	})

	const presetSculpt = () =>
		"import { type Decimal, box } from 'tsculpt'\n" +
		'export function pin({\n' +
		'\tClearance: clearance = 0.2 as Decimal<0, 1>,\n' +
		"\t'Material density': density = 1 as Decimal<0.5, 5>,\n" +
		"\t'Part size': size = 20 as Decimal<8, 40>,\n" +
		'}) {\n' +
		'\treturn box({ radius: (size / 2 + clearance) * density })\n' +
		'}\n' +
		'export function socket({\n' +
		'\tClearance: clearance = 0.2 as Decimal<0, 1>,\n' +
		"\t'Material density': density = 1 as Decimal<0.5, 5>,\n" +
		"\t'Part size': size = 20 as Decimal<8, 40>,\n" +
		'}) {\n' +
		'\treturn box({ radius: size / 2 + clearance })\n' +
		'}\n'

	const presetsYaml = () =>
		[
			'version: 1',
			'presets:',
			'  base:',
			'    model:',
			'      Clearance: 0.2',
			'  small:',
			'    parents: [base]',
			'    model:',
			'      Part size: 12',
			'  large:',
			'    parents: [base]',
			'    model:',
			'      Part size: 32',
			'  pla:',
			'    parents: [base]',
			'    model:',
			'      Material density: 1.24',
			'  abs:',
			'    parents: [base]',
			'    model:',
			'      Material density: 1.05',
			'  petg:',
			'    parents: [base]',
			'    model:',
			'      Material density: 1.27',
			'axes:',
			'  size: [small, large]',
			'  material: [pla, abs, petg]',
			'exports: [pin, socket]',
			'',
		].join('\n')

	it('[2.1] material preset changes unlocked density but locked clearance stays; CLI ignores poisoned viewer history', async () => {
		const dir = await scratch()
		const file = join(dir, 'model.sculpt.ts')
		await writeFile(file, presetSculpt())
		const presetsPath = join(dir, 'presets.yaml')
		// The pla preset also tries Clearance 0.5 via the base+pla chain below.
		await writeFile(
			presetsPath,
			'version: 1\npresets:\n  base:\n    model:\n      Clearance: 0.5\n  pla:\n    parents: [base]\n    model:\n      Material density: 1.24\n'
		)
		const errors: string[] = []
		const stderrSpy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
			errors.push(args.map(String).join(' '))
		})
		// Poisoned viewer last-used history (density 99) under the viewer key:
		// the CLI must never read it.
		const poisoned = JSON.stringify({
			version: 1,
			fileId: file,
			schemaVersion: 1,
			snapshot: {
				model: { 'Material density': 99, Clearance: 0.9 },
				generation: {},
				libraries: {},
			},
		})
		vi.stubGlobal('localStorage', {
			getItem: (key: string) => (key === lastUsedParameterStorageKey(file, 1) ? poisoned : null),
			setItem: () => {},
			removeItem: () => {},
		})
		const lockedOut = join(dir, 'locked.stl')
		try {
			await compileMesh(file, {
				format: 'stl',
				output: lockedOut,
				exportName: 'pin',
				params: { Clearance: 0.2 },
				presetsFile: presetsPath,
				presetNames: ['pla'],
				presetLocks: ['model:Clearance'],
			})
		} finally {
			stderrSpy.mockRestore()
		}
		// extent = 2 * ((20/2 + 0.2 locked) * 1.24 preset density) = 25.296;
		// the poisoned density 99 and attempted clearance 0.5 must not appear.
		expect(stlExtent(await readFile(lockedOut))).toBeCloseTo(25.296, 3)
		expect(errors.join('\n')).toMatch(/skipped locked field "model:Clearance"/)
		// Without the lock the same preset applies clearance 0.5.
		const unlockedOut = join(dir, 'unlocked.stl')
		await compileMesh(file, {
			format: 'stl',
			output: unlockedOut,
			exportName: 'pin',
			params: { Clearance: 0.2 },
			presetsFile: presetsPath,
			presetNames: ['pla'],
		})
		expect(stlExtent(await readFile(unlockedOut))).toBeCloseTo(26.04, 3)
		vi.unstubAllGlobals()
	})

	it('[2.1] compile command wires --presets-file/--preset/--lock end to end', async () => {
		const dir = await scratch()
		await writeFile(join(dir, 'model.sculpt.ts'), presetSculpt())
		await writeFile(
			join(dir, 'presets.yaml'),
			'version: 1\npresets:\n  pla:\n    model:\n      Clearance: 0.5\n      Material density: 1.24\n'
		)
		const { createCompileCommand } = await import('./commands/compile')
		const previousCwd = process.cwd()
		const errors: string[] = []
		const stderrSpy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
			errors.push(args.map(String).join(' '))
		})
		try {
			process.chdir(dir)
			await createCompileCommand().parseAsync(
				[
					'model.sculpt.ts',
					'--presets-file',
					'presets.yaml',
					'--preset',
					'pla',
					'--lock',
					'model:Clearance',
					'-e',
					'pin',
					'-o',
					'out.stl',
				],
				{ from: 'user' }
			)
		} finally {
			process.chdir(previousCwd)
			stderrSpy.mockRestore()
		}
		// Locked clearance stays at the declaration default 0.2.
		expect(stlExtent(await readFile(join(dir, 'out.stl')))).toBeCloseTo(25.296, 3)
		expect(errors.join('\n')).toMatch(/skipped locked field "model:Clearance"/)
	})

	it('[2.2] compile command --batch writes outputs and manifest', async () => {
		const dir = await scratch()
		await writeFile(join(dir, 'model.sculpt.ts'), presetSculpt())
		await writeFile(join(dir, 'presets.yaml'), presetsYaml())
		const { createCompileCommand } = await import('./commands/compile')
		const previousCwd = process.cwd()
		try {
			process.chdir(dir)
			await createCompileCommand().parseAsync(
				[
					'model.sculpt.ts',
					'--presets-file',
					'presets.yaml',
					'--batch',
					'--out-dir',
					'batch-out',
					'--variant',
					'small-pla',
				],
				{ from: 'user' }
			)
		} finally {
			process.chdir(previousCwd)
		}
		const manifest = JSON.parse(
			await readFile(join(dir, 'batch-out', 'manifest.json'), 'utf-8')
		) as { entries: { variant: string; export: string }[] }
		expect(manifest.entries.map((e) => `${e.variant}:${e.export}`)).toEqual([
			'small-pla:pin',
			'small-pla:socket',
		])
	})

	it('[2.2] batch expands 2 sizes x 3 materials x 2 exports to 12 outputs in repeatable order with a manifest', async () => {
		const dir = await scratch()
		const file = join(dir, 'model.sculpt.ts')
		await writeFile(file, presetSculpt())
		const presetsPath = join(dir, 'presets.yaml')
		await writeFile(presetsPath, presetsYaml())
		const outDir = join(dir, 'out')
		const manifest = await runBatch(file, { presetsFile: presetsPath, outDir })
		expect(manifest.entries).toHaveLength(12)
		expect(manifest.failures).toEqual([])
		expect(manifest.entries.map((e) => `${e.variant}:${e.export}`)).toEqual([
			'small-pla:pin',
			'small-pla:socket',
			'small-abs:pin',
			'small-abs:socket',
			'small-petg:pin',
			'small-petg:socket',
			'large-pla:pin',
			'large-pla:socket',
			'large-abs:pin',
			'large-abs:socket',
			'large-petg:pin',
			'large-petg:socket',
		])
		const first = manifest.entries[0]!
		expect(first.values).toEqual({ Clearance: 0.2, 'Material density': 1.24, 'Part size': 12 })
		expect(first.sources['Part size']).toBe('preset:small')
		expect(first.sources['Material density']).toBe('preset:pla')
		expect(first.sources.Clearance).toBe('preset:base')
		expect(first.output).toBe('small-pla-pin.stl')
		for (const entry of manifest.entries)
			expect((await readFile(join(outDir, entry.output))).length).toBeGreaterThan(84)
		// Geometry actually differs per variant (large-pla-pin is widest).
		expect(stlExtent(await readFile(join(outDir, 'large-pla-pin.stl')))).toBeCloseTo(40.176, 3)
		expect(stlExtent(await readFile(join(outDir, 'small-pla-pin.stl')))).toBeCloseTo(15.376, 3)
		// Repeatable order: a second run produces the identical entry order.
		const outDir2 = join(dir, 'out2')
		const manifest2 = await runBatch(file, { presetsFile: presetsPath, outDir: outDir2 })
		expect(manifest2.entries.map((e) => `${e.variant}:${e.export}`)).toEqual(
			manifest.entries.map((e) => `${e.variant}:${e.export}`)
		)
		expect(manifest2.entries.map((e) => e.values)).toEqual(manifest.entries.map((e) => e.values))
	}, 30_000)

	it('[2.3] duplicate batch output is a preflight error naming both combinations and overwrites nothing', async () => {
		const dir = await scratch()
		const file = join(dir, 'model.sculpt.ts')
		await writeFile(file, presetSculpt())
		const presetsPath = join(dir, 'presets.yaml')
		await writeFile(presetsPath, presetsYaml())
		const outDir = join(dir, 'out')
		await mkdir(outDir, { recursive: true })
		await writeFile(join(outDir, 'pin.stl'), 'sentinel')
		const attempt = runBatch(file, {
			presetsFile: presetsPath,
			outDir,
			outputPattern: '{export}.stl',
		})
		await expect(attempt).rejects.toThrow(/duplicate batch output path/)
		await expect(
			runBatch(file, { presetsFile: presetsPath, outDir, outputPattern: '{export}.stl' })
		).rejects.toThrow(
			/variant "small-pla" \(size=small, material=pla\) \(export "pin"\) and variant "small-abs" \(size=small, material=abs\) \(export "pin"\)/
		)
		expect(await readFile(join(outDir, 'pin.stl'), 'utf-8')).toBe('sentinel')
		expect(await readdir(outDir)).toEqual(['pin.stl'])
	})

	it('batch preflight rejects cyclic and incompatible presets before any write', async () => {
		const dir = await scratch()
		const file = join(dir, 'model.sculpt.ts')
		await writeFile(file, presetSculpt())
		const cyclicPath = join(dir, 'cyclic.yaml')
		await writeFile(
			cyclicPath,
			'version: 1\npresets:\n  a:\n    parents: [b]\n  b:\n    parents: [a]\naxes:\n  size: [a]\nexports: [pin]\n'
		)
		const outDir = join(dir, 'cyclic-out')
		await expect(runBatch(file, { presetsFile: cyclicPath, outDir })).rejects.toThrow(
			/batch variant "a": cyclic preset inheritance: a -> b -> a/i
		)
		await expect(readdir(outDir)).rejects.toThrow()

		const incompatiblePath = join(dir, 'incompatible.yaml')
		await writeFile(
			incompatiblePath,
			'version: 1\npresets:\n  big:\n    model:\n      Part size: 999\naxes:\n  size: [big]\nexports: [pin]\n'
		)
		const outDir2 = join(dir, 'incompatible-out')
		await expect(
			runBatch(file, { presetsFile: incompatiblePath, outDir: outDir2 })
		).rejects.toThrow(/batch variant "big": .*Part size/)
		await expect(readdir(outDir2)).rejects.toThrow()
	})

	const libraryPresetSculpt = () =>
		"import { type Decimal, box, libraryParameterDescriptor, v3 } from 'tsculpt'\n" +
		"export const libraryParameters = libraryParameterDescriptor('gear-lib', {\n" +
		"  'Tooth count': { default: 12, type: 'Integer', args: [1, 100] },\n" +
		'})\n' +
		'export function pin({\n' +
		"\t'Part size': size = 20 as Decimal<8, 40>,\n" +
		'}) {\n' +
		'\treturn box({ radius: v3(size / 2, size / 2, 1) })\n' +
		'}\n' +
		'export function socket({\n' +
		"\t'Part size': size = 20 as Decimal<8, 40>,\n" +
		'}) {\n' +
		'\treturn box({ radius: v3(size / 2, size / 2, 1) })\n' +
		'}\n'

	it('[P1] batch preflight rejects an invalid library preset before any write, and normalizes valid library values', async () => {
		const dir = await scratch()
		const file = join(dir, 'model.sculpt.ts')
		await writeFile(file, libraryPresetSculpt())
		const invalidPath = join(dir, 'bad-library.yaml')
		await writeFile(
			invalidPath,
			[
				'version: 1',
				'presets:',
				'  good:',
				'    libraries:',
				'      gear-lib:',
				'        Tooth count: 12',
				'  bad:',
				'    libraries:',
				'      gear-lib:',
				'        Tooth count: 999',
				'axes:',
				'  gear: [good, bad]',
				'exports: [pin]',
				'',
			].join('\n')
		)
		const outDir = join(dir, 'batch-out')
		await expect(runBatch(file, { presetsFile: invalidPath, outDir })).rejects.toThrow(
			/batch variant "bad".*Tooth count.*999|batch variant "bad".*exceeds the declared maximum/s
		)
		// No variant (not even the leading valid one) wrote anything.
		await expect(readdir(outDir)).rejects.toThrow()

		const unknownPkgPath = join(dir, 'unknown-library.yaml')
		await writeFile(
			unknownPkgPath,
			[
				'version: 1',
				'presets:',
				'  rogue:',
				'    libraries:',
				'      mystery-lib:',
				'        Tooth count: 12',
				'axes:',
				'  gear: [rogue]',
				'exports: [pin]',
				'',
			].join('\n')
		)
		const outDir2 = join(dir, 'batch-out2')
		await expect(runBatch(file, { presetsFile: unknownPkgPath, outDir: outDir2 })).rejects.toThrow(
			/batch variant "rogue".*unknown library "mystery-lib"/s
		)
		await expect(readdir(outDir2)).rejects.toThrow()

		// Valid unit-qualified library values normalize for the manifest.
		const validPath = join(dir, 'valid-library.yaml')
		await writeFile(
			validPath,
			[
				'version: 1',
				'presets:',
				'  good:',
				'    libraries:',
				'      gear-lib:',
				'        Tooth count: 24',
				'axes:',
				'  gear: [good]',
				'exports: [pin]',
				'',
			].join('\n')
		)
		const manifest = await runBatch(file, {
			presetsFile: validPath,
			outDir: join(dir, 'batch-out3'),
		})
		expect(manifest.entries).toHaveLength(1)
		expect(manifest.entries[0]!.libraries).toEqual({ 'gear-lib': { 'Tooth count': 24 } })
	})

	it('[P2] batch preflight honors the project defaultExport fallback (compile command)', async () => {
		const dir = await scratch()
		await writeFile(join(dir, 'model.sculpt.ts'), presetSculpt())
		await writeFile(
			join(dir, 'presets.yaml'),
			'version: 1\npresets:\n  small:\n    model:\n      Part size: 12\naxes:\n  size: [small]\n'
		)
		await writeFile(join(dir, 'tsculpt.config.json'), JSON.stringify({ defaultExport: 'pin' }))
		const { createCompileCommand } = await import('./commands/compile')
		const previousCwd = process.cwd()
		try {
			process.chdir(dir)
			await createCompileCommand().parseAsync(
				['model.sculpt.ts', '--presets-file', 'presets.yaml', '--batch', '--out-dir', 'batch-out'],
				{ from: 'user' }
			)
		} finally {
			process.chdir(previousCwd)
		}
		const manifest = JSON.parse(
			await readFile(join(dir, 'batch-out', 'manifest.json'), 'utf-8')
		) as { entries: { variant: string; export: string }[] }
		// Without the config fallback the axes-only document would look for
		// export "default", which this sculpt does not declare.
		expect(manifest.entries.map((e) => `${e.variant}:${e.export}`)).toEqual(['small:pin'])
	})

	it('[P2] batch export preflight accepts `export default localFn` and rejects unknown exports unconditionally', async () => {
		const dir = await scratch()
		const file = join(dir, 'model.sculpt.ts')
		await writeFile(
			file,
			"import { type Decimal, box } from 'tsculpt'\n" +
				'function assembly({\n' +
				"\t'Part size': size = 20 as Decimal<8, 40>,\n" +
				'}) {\n' +
				'\treturn box({ radius: size / 2 })\n' +
				'}\n' +
				'export function pin({\n' +
				"\t'Part size': size = 20 as Decimal<8, 40>,\n" +
				'}) {\n' +
				'\treturn box({ radius: size / 2 })\n' +
				'}\n' +
				'export default assembly\n'
		)
		const okPath = join(dir, 'ok.yaml')
		await writeFile(
			okPath,
			'version: 1\npresets:\n  small:\n    model:\n      Part size: 12\naxes:\n  size: [small]\nexports: [default, pin]\n'
		)
		const manifest = await runBatch(file, {
			presetsFile: okPath,
			outDir: join(dir, 'ok-out'),
		})
		expect(manifest.entries.map((e) => e.export)).toEqual(['default', 'pin'])

		const bogusPath = join(dir, 'bogus.yaml')
		await writeFile(
			bogusPath,
			'version: 1\npresets:\n  small:\n    model:\n      Part size: 12\naxes:\n  size: [small]\nexports: [bogus]\n'
		)
		const bogusOut = join(dir, 'bogus-out')
		await expect(runBatch(file, { presetsFile: bogusPath, outDir: bogusOut })).rejects.toThrow(
			/batch variant "small": export "bogus" not found/
		)
		await expect(readdir(bogusOut)).rejects.toThrow()
	})

	it('[P2] single-compile library mismatch fails with the presets path and no output write', async () => {
		const dir = await scratch()
		const file = join(dir, 'model.sculpt.ts')
		await writeFile(file, libraryPresetSculpt())
		const presetsPath = join(dir, 'presets.yaml')
		await writeFile(
			presetsPath,
			'version: 1\npresets:\n  bad:\n    libraries:\n      gear-lib:\n        Tooth count: 999\n'
		)
		const output = join(dir, 'out.stl')
		await writeFile(output, 'prior-output')
		await expect(
			compileMesh(file, {
				format: 'stl',
				output,
				exportName: 'pin',
				presetsFile: presetsPath,
				presetNames: ['bad'],
			})
		).rejects.toThrow(/presets\.yaml/)
		await expect(
			compileMesh(file, {
				format: 'stl',
				output,
				exportName: 'pin',
				presetsFile: presetsPath,
				presetNames: ['bad'],
			})
		).rejects.toThrow(/Tooth count/)
		expect(await readFile(output, 'utf-8')).toBe('prior-output')
	})

	it('batch isolates a failing variant, reports it by name, and keeps the others plus manifest', async () => {
		const dir = await scratch()
		const file = join(dir, 'model.sculpt.ts')
		await writeFile(
			file,
			"import { type Decimal, box } from 'tsculpt'\n" +
				'export function pin({\n' +
				'\tClearance: clearance = 0.2 as Decimal<0, 1>,\n' +
				"\t'Material density': density = 1 as Decimal<0.5, 5>,\n" +
				"\t'Part size': size = 20 as Decimal<8, 40>,\n" +
				'}) {\n' +
				"\tif (density > 2) throw new Error('density too high')\n" +
				'\treturn box({ radius: (size / 2 + clearance) * density })\n' +
				'}\n'
		)
		const presetsPath = join(dir, 'presets.yaml')
		await writeFile(
			presetsPath,
			'version: 1\npresets:\n  small:\n    model:\n      Part size: 12\n  pla:\n    model:\n      Material density: 1.24\n  dense:\n    model:\n      Material density: 3\naxes:\n  size: [small]\n  material: [pla, dense]\nexports: [pin]\n'
		)
		const outDir = join(dir, 'out')
		await expect(runBatch(file, { presetsFile: presetsPath, outDir })).rejects.toThrow(
			/variant "small-dense" \(export "pin"\)/
		)
		const manifest = JSON.parse(await readFile(join(outDir, 'manifest.json'), 'utf-8')) as {
			entries: { variant: string }[]
			failures: { variant: string; error: string }[]
		}
		expect(manifest.entries.map((e) => e.variant)).toEqual(['small-pla'])
		expect(manifest.failures).toHaveLength(1)
		expect(manifest.failures[0]!.variant).toBe('small-dense')
		expect(manifest.failures[0]!.error).toContain('density too high')
		expect((await readFile(join(outDir, 'small-pla-pin.stl'))).length).toBeGreaterThan(84)
		await expect(readFile(join(outDir, 'small-dense-pin.stl'))).rejects.toThrow()
	})

	const gearBatchYaml = (exportsLine = 'exports: [pin]') =>
		[
			'version: 1',
			'presets:',
			'  good:',
			'    libraries:',
			'      gear-lib:',
			'        Tooth count: 24',
			'  bad:',
			'    libraries:',
			'      gear-lib:',
			'        Tooth count: 999',
			'axes:',
			'  gear: [good, bad]',
			exportsLine,
			'',
		].join('\n')

	it('[P1 round2] batch preflight rejects invalid library values when a literal export would have made descriptors opaque', async () => {
		const dir = await scratch()
		const file = join(dir, 'model.sculpt.ts')
		// Counterexample from the round-2 review: `export const label = 'x'`
		// used to set `libraryDescriptorsOpaque`, silently skipping library
		// validation in phase 1 so `good` wrote before `bad` failed.
		await writeFile(file, `${libraryPresetSculpt()}export const label = 'x'\n`)
		const presetsPath = join(dir, 'presets.yaml')
		await writeFile(presetsPath, gearBatchYaml())
		const outDir = join(dir, 'batch-out')
		await expect(runBatch(file, { presetsFile: presetsPath, outDir })).rejects.toThrow(
			/batch variant "bad".*Tooth count/s
		)
		await expect(readdir(outDir)).rejects.toThrow()
	})

	it('[P1 round2] batch preflight resolves opaque re-exported library descriptors before phase 1', async () => {
		const dir = await scratch()
		await writeFile(
			join(dir, 'gear.mjs'),
			'export const libraryParameters = {\n' +
				"  package: 'gear-lib',\n" +
				"  config: { 'lib:gear-lib:Tooth count': { default: 12, type: 'Integer', args: [1, 100] } },\n" +
				'}\n'
		)
		const file = join(dir, 'model.sculpt.ts')
		await writeFile(
			file,
			"import { type Decimal, box, v3 } from 'tsculpt'\n" +
				"export { libraryParameters } from './gear.mjs'\n" +
				'export function pin({\n' +
				"\t'Part size': size = 20 as Decimal<8, 40>,\n" +
				'}) {\n' +
				'\treturn box({ radius: v3(size / 2, size / 2, 1) })\n' +
				'}\n'
		)
		const presetsPath = join(dir, 'presets.yaml')
		await writeFile(presetsPath, gearBatchYaml())
		const outDir = join(dir, 'batch-out')
		await expect(runBatch(file, { presetsFile: presetsPath, outDir })).rejects.toThrow(
			/batch variant "bad".*Tooth count/s
		)
		await expect(readdir(outDir)).rejects.toThrow()

		// A valid value still compiles (descriptors resolved via metadata).
		const goodPath = join(dir, 'good.yaml')
		await writeFile(
			goodPath,
			gearBatchYaml().replace('axes:\n  gear: [good, bad]', 'axes:\n  gear: [good]')
		)
		const manifest = await runBatch(file, {
			presetsFile: goodPath,
			outDir: join(dir, 'good-out'),
		})
		expect(manifest.entries[0]!.libraries).toEqual({ 'gear-lib': { 'Tooth count': 24 } })
	})

	it('[P1 round2] batch preflight resolves an imported (statically unresolved) library config before phase 1', async () => {
		const dir = await scratch()
		await writeFile(
			join(dir, 'gear.mjs'),
			'export const gearConfig = {\n' +
				"  'Tooth count': { default: 12, type: 'Integer', args: [1, 100] },\n" +
				'}\n'
		)
		const file = join(dir, 'model.sculpt.ts')
		await writeFile(
			file,
			"import { gearConfig } from './gear.mjs'\n" +
				"import { type Decimal, box, libraryParameterDescriptor, v3 } from 'tsculpt'\n" +
				"export const libraryParameters = libraryParameterDescriptor('gear-lib', gearConfig)\n" +
				'export function pin({\n' +
				"\t'Part size': size = 20 as Decimal<8, 40>,\n" +
				'}) {\n' +
				'\treturn box({ radius: v3(size / 2, size / 2, 1) })\n' +
				'}\n'
		)
		const presetsPath = join(dir, 'presets.yaml')
		await writeFile(presetsPath, gearBatchYaml())
		const outDir = join(dir, 'batch-out')
		await expect(runBatch(file, { presetsFile: presetsPath, outDir })).rejects.toThrow(
			/batch variant "bad".*Tooth count/s
		)
		await expect(readdir(outDir)).rejects.toThrow()

		const goodPath = join(dir, 'good.yaml')
		await writeFile(
			goodPath,
			gearBatchYaml().replace('axes:\n  gear: [good, bad]', 'axes:\n  gear: [good]')
		)
		const manifest = await runBatch(file, {
			presetsFile: goodPath,
			outDir: join(dir, 'good-out'),
		})
		expect(manifest.entries[0]!.libraries).toEqual({ 'gear-lib': { 'Tooth count': 24 } })
	})

	it('[P2 round2] batch export preflight rejects type-only exports before any write', async () => {
		const dir = await scratch()
		const file = join(dir, 'model.sculpt.ts')
		await writeFile(
			file,
			`${presetSculpt()}export type Foo = number\nexport interface Bar { readonly x: number }\n`
		)
		for (const [docName, exportName] of [
			['foo', 'Foo'],
			['bar', 'Bar'],
		] as const) {
			const presetsPath = join(dir, `${docName}.yaml`)
			await writeFile(
				presetsPath,
				`version: 1\npresets:\n  small:\n    model:\n      Part size: 12\naxes:\n  size: [small]\nexports: [pin, ${exportName}]\n`
			)
			const outDir = join(dir, `${docName}-out`)
			await expect(runBatch(file, { presetsFile: presetsPath, outDir })).rejects.toThrow(
				new RegExp(`batch variant "small": export "${exportName}" not found`)
			)
			// The leading valid `pin` output must not have been written.
			await expect(readdir(outDir)).rejects.toThrow()
		}
	})

	it('[P2 round2] batch export preflight validates star exports before any write (and accepts valid ones)', async () => {
		const dir = await scratch()
		const indexUrl = new URL('../index.ts', import.meta.url).href
		await writeFile(
			join(dir, 'parts.mjs'),
			`import { box } from ${JSON.stringify(indexUrl)}\nexport function pin() { return box({ radius: 10 }) }\n`
		)
		const file = join(dir, 'model.sculpt.ts')
		await writeFile(file, "export * from './parts.mjs'\n")

		const bogusPath = join(dir, 'bogus.yaml')
		await writeFile(
			bogusPath,
			'version: 1\npresets:\n  plain:\n    generation:\n      grain: 0.5\naxes:\n  kind: [plain]\nexports: [pin, bogus]\n'
		)
		const bogusOut = join(dir, 'bogus-out')
		await expect(runBatch(file, { presetsFile: bogusPath, outDir: bogusOut })).rejects.toThrow(
			/batch variant "plain": export "bogus" not found/
		)
		await expect(readdir(bogusOut)).rejects.toThrow()

		const okPath = join(dir, 'ok.yaml')
		await writeFile(
			okPath,
			'version: 1\npresets:\n  plain:\n    generation:\n      grain: 0.5\naxes:\n  kind: [plain]\nexports: [pin]\n'
		)
		const manifest = await runBatch(file, {
			presetsFile: okPath,
			outDir: join(dir, 'ok-out'),
		})
		expect(manifest.entries.map((e) => `${e.variant}:${e.export}`)).toEqual(['plain:pin'])
	})

	it('[P2 round2] single-compile preset preflight honours configured label aliases', async () => {
		const dir = await scratch()
		const file = join(dir, 'model.sculpt.ts')
		await writeFile(file, presetSculpt())
		const presetsPath = join(dir, 'presets.yaml')
		await writeFile(
			presetsPath,
			'version: 1\npresets:\n  renamed:\n    model:\n      Old size: 12\n'
		)
		const output = join(dir, 'out.stl')
		// Without alias-aware preflight this fails "unknown model parameter
		// Old size" before layered migration can map it to `Part size`.
		await compileMesh(file, {
			format: 'stl',
			output,
			exportName: 'pin',
			presetsFile: presetsPath,
			presetNames: ['renamed'],
			paramAliases: { 'Old size': 'Part size' },
		})
		expect((await readFile(output)).length).toBeGreaterThan(84)
		expect(stlExtent(await readFile(output))).toBeCloseTo(2 * (12 / 2 + 0.2) * 1, 3)

		// Round-3 regression: a lock on the canonical label blocks a preset
		// written with the old spelling after alias migration.
		const lockedOutput = join(dir, 'locked.stl')
		await compileMesh(file, {
			format: 'stl',
			output: lockedOutput,
			exportName: 'pin',
			presetsFile: presetsPath,
			presetNames: ['renamed'],
			presetLocks: ['model:Part size'],
			paramAliases: { 'Old size': 'Part size' },
		})
		expect(stlExtent(await readFile(lockedOutput))).toBeCloseTo(2 * (20 / 2 + 0.2) * 1, 3)
	})

	it('[P2 round3] star-export static preflight does not expose a target default export', async () => {
		const dir = await scratch()
		const indexUrl = new URL('../index.ts', import.meta.url).href
		await writeFile(
			join(dir, 'parts.mjs'),
			`import { box } from ${JSON.stringify(indexUrl)}\nexport function pin() { return box({ radius: 10 }) }\nexport default function other() { return box({ radius: 5 }) }\n`
		)
		const file = join(dir, 'model.sculpt.ts')
		await writeFile(file, "export * from './parts.mjs'\n")
		const presetsPath = join(dir, 'presets.yaml')
		await writeFile(
			presetsPath,
			'version: 1\npresets:\n  plain:\n    generation:\n      grain: 0.5\naxes:\n  kind: [plain]\nexports: [pin, default]\n'
		)
		const outDir = join(dir, 'default-star-out')
		await expect(runBatch(file, { presetsFile: presetsPath, outDir })).rejects.toThrow(
			/batch variant "plain": export "default" not found/
		)
		// The leading valid `pin` output must not have been written.
		await expect(readdir(outDir)).rejects.toThrow()
	})

	it('[P1 round3] batch library preflight fails closed when opaque descriptors cannot be imported', async () => {
		const dir = await scratch()
		const file = join(dir, 'model.sculpt.ts')
		await writeFile(
			file,
			"import { type Decimal, box } from 'tsculpt'\n" +
				"export { libraryParameters } from './missing.mjs'\n" +
				'export function pin({\n' +
				"\t'Part size': size = 20 as Decimal<8, 40>,\n" +
				'}) {\n' +
				'\treturn box({ radius: size / 2 })\n' +
				'}\n'
		)
		const presetsPath = join(dir, 'presets.yaml')
		await writeFile(
			presetsPath,
			gearBatchYaml().replace('axes:\n  gear: [good, bad]', 'axes:\n  gear: [good]')
		)
		const outDir = join(dir, 'fail-closed-out')
		await expect(runBatch(file, { presetsFile: presetsPath, outDir })).rejects.toThrow(
			/batch variant "good": cannot validate library value\(s\).*runtime metadata import failed/s
		)
		await expect(readdir(outDir)).rejects.toThrow()
	})

	it('[P2 round2] batch output planning rejects an output resolving to the output directory itself', async () => {
		const dir = await scratch()
		const file = join(dir, 'model.sculpt.ts')
		await writeFile(file, presetSculpt())
		const presetsPath = join(dir, 'presets.yaml')
		await writeFile(
			presetsPath,
			'version: 1\npresets:\n  small:\n    model:\n      Part size: 12\naxes:\n  size: [small]\nexports: [pin]\n'
		)
		for (const [label, outputPattern] of [
			['empty', ''],
			['dot', '.'],
		] as const) {
			const outDir = join(dir, `${label}-out`)
			await expect(
				runBatch(file, { presetsFile: presetsPath, outDir, outputPattern })
			).rejects.toThrow(/output path .* resolves to the output directory itself/s)
			// Boundary: preflight fails before evaluation, so nothing (not
			// even the output directory) was created.
			await expect(readdir(outDir)).rejects.toThrow()
		}
	})
})
