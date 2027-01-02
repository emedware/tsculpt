import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { globalAddressKey } from '../core/module-globals'
import { decodeParameterDocument, parseParameterDocumentText } from '../core/parameter-files'
import { runBatch } from './batch'
import { compileMesh, resolveCompileParameters, rewriteTsculptImports } from './compiler'

const ts = createRequire(import.meta.url)('typescript')
const SELF = '/pkg/dist/cli/index.bundle.cjs'
const TARGET = JSON.stringify(`file://${SELF}`)

describe('rewriteTsculptImports', () => {
	it('rewrites tsculpt specifiers and preserves strings/comments', () => {
		const out = rewriteTsculptImports(
			`import { box } from 'tsculpt'\nimport { printJoint } from 'tsculpt/manufacturing'\nconst label = "import 'tsculpt'"`,
			SELF,
			ts
		)
		expect(out).toContain(`from ${TARGET}`)
		expect(out).toContain(`import { printJoint } from ${TARGET}`)
		expect(out).toContain(`const label = "import 'tsculpt'"`)
	})
})

const calibrationSource = () =>
	"import { type Decimal, box, v3 } from 'tsculpt'\n" +
	"import { manufacturing } from 'tsculpt/manufacturing'\n" +
	'export default function calibration({\n' +
	'\twidth = 20 as Decimal<10, 40>,\n' +
	'} = {}) {\n' +
	'\tconst thickness = manufacturing.compensationEnabled ? 10 : 5\n' +
	'\treturn box({ radius: v3(width / 2, width / 2, thickness), center: v3(0, 0, 5) })\n' +
	'}\n'

function stlExtents(data: Buffer): number[] {
	const triangles = data.readUInt32LE(80)
	const min = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY]
	const max = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY]
	for (let t = 0; t < triangles; t++) {
		const base = 84 + t * 50 + 12
		for (let v = 0; v < 3; v++)
			for (let axis = 0; axis < 3; axis++) {
				const value = data.readFloatLE(base + v * 12 + axis * 4)
				min[axis] = Math.min(min[axis]!, value)
				max[axis] = Math.max(max[axis]!, value)
			}
	}
	return [0, 1, 2].map((i) => max[i]! - min[i]!)
}

const scratchDirs: string[] = []
async function scratch(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), 'tsculpt-globals-'))
	scratchDirs.push(dir)
	return dir
}
afterEach(async () => {
	await Promise.all(scratchDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('review: parameter validation and project globals', () => {
	const config = { width: { default: 20, type: 'Decimal', args: [10, 40] } }
	it('validates plain inline parameters without documents or presets', () => {
		for (const inlineParams of [
			{ width: -1 },
			{ width: 'wrong' },
			{ typo: 1 },
			{ 'lib:tsculpt/manufacturing:XY shrinkage': 0.1 },
		]) {
			expect(() => resolveCompileParameters({ format: 'stl', inlineParams }, config)).toThrow()
		}
		expect(
			resolveCompileParameters({ format: 'stl', inlineParams: { width: 25 } }, config).model
		).toEqual({ width: 25 })
	})

	it('layers project and profile globals separately from model inputs and records sources', () => {
		const result = resolveCompileParameters(
			{
				format: 'stl',
				params: {
					model: { width: 21 },
					globals: { 'tsculpt/generation': { grain: 0.2, tolerance: 0.1 } },
				},
				profiles: [
					{ source: 'profile:fine', values: { globals: { 'tsculpt/generation': { grain: 0.1 } } } },
				],
				inlineParams: { width: 24 },
			},
			config
		)
		expect(result.params).toEqual({ width: 24 })
		expect(result.globals).toEqual({ 'tsculpt/generation': { grain: 0.1, tolerance: 0.1 } })
		expect(Object.values(result.sources)).toContain('profile:fine')
		expect(Object.values(result.sources)).toContain('project defaultParams')
		expect(result.sources.width).toBe('params (--params)')
		expect(() =>
			resolveCompileParameters(
				{ format: 'stl', params: { globals: { 'tsculpt/generation': { grain: -1 } } } },
				config
			)
		).toThrow()
	})

	it('applies structured project globals during a compile without a parameter file', async () => {
		const dir = await scratch()
		const file = join(dir, 'calibration.sculpt.ts')
		const output = join(dir, 'project.stl')
		await writeFile(file, calibrationSource())
		await compileMesh(file, {
			format: 'stl',
			output,
			params: {
				model: { width: 24 },
				globals: { 'tsculpt/manufacturing': { compensationEnabled: true } },
			},
		})
		const size = stlExtents(await readFile(output))
		expect(size[0]).toBeCloseTo(24, 2)
		expect(size[2]).toBeCloseTo(20, 2)
	})

	it('keeps existing geometry untouched when inline validation fails', async () => {
		const dir = await scratch()
		const file = join(dir, 'calibration.sculpt.ts')
		const output = join(dir, 'existing.stl')
		await writeFile(file, calibrationSource())
		await writeFile(output, 'existing geometry')
		await expect(
			compileMesh(file, { format: 'stl', output, inlineParams: { width: -1 } })
		).rejects.toThrow()
		expect(await readFile(output, 'utf8')).toBe('existing geometry')
		expect((await readdir(dir)).filter((name) => name.endsWith('.temp.mjs'))).toEqual([])
	})
})

describe('compileMesh module globals', () => {
	it('compiles model-only arguments and v2 globals, saving the structured snapshot', async () => {
		const dir = await scratch()
		const file = join(dir, 'calibration.sculpt.ts')
		await writeFile(file, calibrationSource())
		const paramsPath = join(dir, 'cal.yaml')
		await writeFile(
			paramsPath,
			'version: 2\nmodel:\n  width: 24\nglobals:\n  tsculpt/manufacturing:\n    compensationEnabled: true\n    xyShrinkage: 0.02\n    zShrinkage: 0.01\n'
		)
		const out = join(dir, 'cal.stl')
		const saved = join(dir, 'saved.yaml')
		await compileMesh(file, {
			format: 'stl',
			output: out,
			paramsFile: paramsPath,
			saveParams: saved,
		})
		const size = stlExtents(await readFile(out))
		expect(size[0]).toBeCloseTo(24, 2)
		expect(size[2]).toBeCloseTo(20, 2)
		const decoded = decodeParameterDocument(
			parseParameterDocumentText(await readFile(saved, 'utf-8'), saved),
			saved
		)
		expect(decoded.model).toEqual({ width: 24 })
		expect(decoded.globals).toEqual({
			'tsculpt/manufacturing': { compensationEnabled: true, xyShrinkage: 0.02, zShrinkage: 0.01 },
		})
	}, 15000)

	it('rejects legacy version-1/caption-key/unknown-global inputs before writing output', async () => {
		const dir = await scratch()
		const file = join(dir, 'calibration.sculpt.ts')
		await writeFile(file, calibrationSource())
		const out = join(dir, 'keep.stl')
		await writeFile(out, 'prior')
		const cases: [string, RegExp][] = [
			['version: 1\nmodel:\n  width: 20\n', /incompatible version/],
			['version: 2\nmodel:\n  width: 999\n', /maximum|exceeds/],
			['version: 2\nglobals:\n  tsculpt/generation:\n    nope: 1\n', /unknown global field/],
			['version: 2\nglobals:\n  missing/module:\n    x: 1\n', /unknown global module/],
		]
		for (const [text, error] of cases) {
			const params = join(dir, 'bad.yaml')
			await writeFile(params, text)
			await expect(
				compileMesh(file, { format: 'stl', output: out, paramsFile: params })
			).rejects.toThrow(error)
			expect(await readFile(out, 'utf-8')).toBe('prior')
		}
	}, 15000)

	it('discovers packaged provider registrations through relative imports', async () => {
		const dir = await scratch()
		await writeFile(
			join(dir, 'provider.mjs'),
			`import { registerGlobalParameters } from 'file://${process.cwd()}/src/index.ts'\nexport const reader = registerGlobalParameters('pkg/box', { size: 20 }, {\n  fields: { size: { default: 20, type: 'Decimal', args: [5, 30], unit: 'mm' } },\n})\n`
		)
		const file = join(dir, 'part.sculpt.ts')
		await writeFile(
			file,
			`import { registerGlobalParameters } from 'tsculpt'\n` +
				`import { reader } from './provider.mjs'\n` +
				`import { box, v3 } from 'tsculpt'\n` +
				'export default function part() { return box({ radius: v3(reader.size / 2, reader.size / 2, 2) }) }\n'
		)
		const params = join(dir, 'part.yaml')
		await writeFile(params, 'version: 2\nglobals:\n  pkg/box:\n    size: 26\n')
		const out = join(dir, 'part.stl')
		await compileMesh(file, { format: 'stl', output: out, paramsFile: params })
		expect(stlExtents(await readFile(out))[0]).toBeCloseTo(26, 2)
	}, 15000)

	it('rejects packaged provider discovery without reflection metadata', async () => {
		const dir = await scratch()
		const file = join(dir, 'plain.sculpt.ts')
		await writeFile(
			file,
			`import { registerGlobalParameters } from 'tsculpt'\n` +
				`import { box, v3 } from 'tsculpt'\n` +
				`export const reader = registerGlobalParameters('pkg/plain', { width: 20 })\n` +
				'export default function part() { return box({ radius: v3(5, 5, 2) }) }\n'
		)
		await expect(
			compileMesh(file, { format: 'stl', output: join(dir, 'out.stl') })
		).rejects.toThrow(/reflection metadata|descriptor|Parameter discovery failed/i)
	}, 15000)

	it('batch manifests carry resolved globals for every declared module', async () => {
		const dir = await scratch()
		const providerImport = `import { registerGlobalParameters } from 'file://${process.cwd()}/src/index.ts'`
		await writeFile(
			join(dir, 'provider-a.mjs'),
			`${providerImport}\nexport const readerA = registerGlobalParameters('pkg/a', { width: 10 }, {\n  fields: { width: { default: 10, type: 'Decimal', args: [1, 20] } },\n})\n`
		)
		await writeFile(
			join(dir, 'provider-b.mjs'),
			`${providerImport}\nexport const readerB = registerGlobalParameters('pkg/b', { width: 30 }, {\n  fields: { width: { default: 30, type: 'Decimal', args: [1, 40] } },\n})\n`
		)
		const file = join(dir, 'part.sculpt.ts')
		await writeFile(
			file,
			`import { box, v3 } from 'tsculpt'
import { readerA } from './provider-a.mjs'
import { readerB } from './provider-b.mjs'
export default function part() {
  return box({ radius: v3(readerA.width / 2, readerB.width / 2, 2) })
}
`
		)
		const presets = join(dir, 'presets.yaml')
		await writeFile(
			presets,
			'version: 2\npresets:\n  a:\n    globals:\n      pkg/a:\n        width: 12\naxes:\n  mod: [a]\nexports: [default]\n'
		)
		const outDir = join(dir, 'out')
		const manifest = await runBatch(file, { presetsFile: presets, outDir })
		expect(manifest.entries).toHaveLength(1)
		expect(manifest.entries[0]!.globals['pkg/a']).toEqual({ width: 12 })
		expect(manifest.entries[0]!.globals['pkg/b']).toEqual({ width: 30 })
	}, 15000)

	it('rejects entry-graph module global collisions before evaluation/writes', async () => {
		const dir = await scratch()
		const providerImport = `import { registerGlobalParameters } from 'file://${process.cwd()}/src/index.ts'`
		await writeFile(
			join(dir, 'provider-a.ts'),
			`${providerImport}\nexport const a = registerGlobalParameters('pkg/collision', { width: 10 }, {\n  fields: { width: { default: 10, type: 'Decimal', args: [1, 20] } },\n})\n`
		)
		await writeFile(
			join(dir, 'provider-b.ts'),
			`${providerImport}\nexport const b = registerGlobalParameters('pkg/collision', { width: 12 }, {\n  fields: { width: { default: 12, type: 'Decimal', args: [1, 20] } },\n})\n`
		)
		const file = join(dir, 'part.sculpt.ts')
		await writeFile(
			file,
			`import { box, v3 } from 'tsculpt'
import { a } from './provider-a'
import { b } from './provider-b'
export default function part() { return box({ radius: v3(a.width, b.width, 2) }) }
`
		)
		const out = join(dir, 'out.stl')
		await expect(compileMesh(file, { format: 'stl', output: out })).rejects.toThrow(
			/collision for "pkg\/collision".*provider-a\.ts.*provider-b\.ts/
		)
		await expect(readFile(out)).rejects.toThrow()
	}, 15000)

	it('installs resolved globals during module import and calibration callback reads', async () => {
		const dir = await scratch()
		const file = join(dir, 'part.sculpt.ts')
		await writeFile(
			file,
			"import { type Decimal, box, generation, v3 } from 'tsculpt'\n" +
				"import { createCalibrationRecord, currentPrintingSelection } from 'tsculpt/manufacturing'\n" +
				'const topGrain = generation.grain\n' +
				'export const calibrationRecords = () => {\n' +
				"\tconst material = currentPrintingSelection()?.material.id ?? 'pla'\n" +
				'\treturn [createCalibrationRecord({\n' +
				"\t\tprinterId: 'bambu-a1',\n" +
				'\t\tmaterialId: material,\n' +
				"\t\tprocess: 'fdm',\n" +
				"\t\torientation: 'vertical',\n" +
				"\t\tfeatureClass: 'bore',\n" +
				"\t\tfit: 'sliding',\n" +
				"\t\tnominalGapMm: material === 'petg' ? 20 : 2,\n" +
				'\t\tcorrectionPerSideMm: 0.1,\n' +
				'\t})]\n' +
				'}\n' +
				'const initialGap = calibrationRecords()[0]?.nominalGapMm ?? 0\n' +
				'export default function part({\n\twidth = 20 as Decimal<10, 40>,\n} = {}) {\n' +
				'\treturn box({ radius: v3(width / 2 + initialGap / 10, width / 2, topGrain * 10) })\n' +
				'}\n'
		)
		const params = join(dir, 'params.yaml')
		await writeFile(
			params,
			'version: 2\nglobals:\n  tsculpt/generation:\n    grain: 0.25\n  tsculpt/manufacturing:\n    material: petg\n'
		)
		const out = join(dir, 'part.stl')
		await compileMesh(file, { format: 'stl', output: out, paramsFile: params })
		const extents = stlExtents(await readFile(out))
		// width 20, plus initialGap 20 clamped to radius adjust +2 => x extent 24;
		// z radius topGrain*10 = 2.5 => z extent 5.
		expect(extents[0]).toBeCloseTo(24, 2)
		expect(extents[2]).toBeCloseTo(5, 2)
	}, 15000)

	it('batch preflight does not execute sculpt geometry before validation', async () => {
		const dir = await scratch()
		const marker = `__tsculpt_preflight_${Date.now()}`
		const file = join(dir, 'part.sculpt.ts')
		await writeFile(
			file,
			`;(globalThis as any)[${JSON.stringify(marker)}] = true\nimport { type Decimal, box, v3 } from 'tsculpt'\nexport default function part({ width = 20 as Decimal<10, 40> } = {}) {\n\treturn box({ radius: v3(width / 2, width / 2, 2) })\n}\n`
		)
		const presets = join(dir, 'presets.yaml')
		await writeFile(
			presets,
			'version: 2\npresets:\n  bad:\n    model:\n      width: 5\naxes:\n  kind: [bad]\nexports: [default]\n'
		)
		await expect(
			runBatch(file, { presetsFile: presets, outDir: join(dir, 'out') })
		).rejects.toThrow(/below the declared minimum|maximum/)
		expect((globalThis as any)[marker]).toBeUndefined()
	}, 15000)

	it('compiles a v2 document with only an unscoped module-global bucket', async () => {
		const dir = await scratch()
		await writeFile(
			join(dir, 'provider.mjs'),
			`import { registerGlobalParameters } from 'file://${process.cwd()}/src/index.ts'\nexport const reader = registerGlobalParameters('gear-lib', { toothCount: 12 }, {\n  fields: { toothCount: { default: 12, type: 'Integer', args: [1, 100] } },\n})\n`
		)
		const file = join(dir, 'part.sculpt.ts')
		await writeFile(
			file,
			`import { box, v3 } from 'tsculpt'
import { reader } from './provider.mjs'
export default function part() {
  return box({ radius: v3(reader.toothCount / 2, 5, 2) })
}
`
		)
		const params = join(dir, 'params.yaml')
		await writeFile(params, 'version: 2\nglobals:\n  gear-lib:\n    toothCount: 30\n')
		const out = join(dir, 'part.stl')
		await compileMesh(file, { format: 'stl', output: out, paramsFile: params })
		expect(stlExtents(await readFile(out))[0]).toBeCloseTo(30, 2)
	}, 15000)

	it('batch manifests carry structured globals and structured preset locks', async () => {
		const dir = await scratch()
		const file = join(dir, 'calibration.sculpt.ts')
		await writeFile(file, calibrationSource())
		const presets = join(dir, 'presets.yaml')
		const lockKey = globalAddressKey({
			module: 'tsculpt/manufacturing',
			path: ['compensationEnabled'],
		})
		await writeFile(
			presets,
			'version: 2\npresets:\n  comp:\n    globals:\n      tsculpt/manufacturing:\n        compensationEnabled: true\n        xyShrinkage: 0.02\naxes:\n  kind: [comp]\nexports: [default]\n'
		)
		const outDir = join(dir, 'out')
		const manifest = await runBatch(file, {
			presetsFile: presets,
			outDir,
			presetLocks: [lockKey],
		})
		expect(manifest.entries).toHaveLength(1)
		expect(manifest.entries[0]!.globals['tsculpt/manufacturing']).toMatchObject({
			compensationEnabled: false,
			xyShrinkage: 0.02,
			materialDensity: 1.24,
		})
		expect(await readdir(outDir)).toContain('comp-default.stl')
	}, 15000)
})
