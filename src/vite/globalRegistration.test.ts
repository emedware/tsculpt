import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { globalAddressKey } from '../core/module-globals'
import { classifyParameters, reachabilityDiscovery } from '../core/parameter-workspace'
import { collectEntryLocalGlobals, extractParameterMetadata } from './paramMetadata'

describe('module-global registration metadata discovery', () => {
	it('resolves named default types, bounds, choices, units and JSDoc captions', () => {
		const source = `
import { registerGlobalParameters, type Decimal } from 'tsculpt'
/** Width of the part.
 * @unit mm */
const width = 20 as Decimal<10, 40>
export const reader = registerGlobalParameters('pkg/gear', {
  /** Tooth count */
  count: 12 as Integer<4, 64>,
  /** Width */
  width,
  /** Mode
   * @unit ratio */
  mode: 'auto' as 'auto' | 'manual',
  /** Nested */
  nested: {
    /** Offset
     * @unit mm */
    offset: 0 as Decimal<0, 5>,
  },
})
`
		const meta = extractParameterMetadata(source, { filePath: 'gear.sculpt.ts' })
		expect(meta.discoveryDiagnostics).toEqual([])
		const global = meta.globals['pkg/gear']
		expect(global).toBeTruthy()
		expect(global.defaults.width).toBe(20)
		expect(global.fields.count).toMatchObject({
			type: 'Integer',
			args: [4, 64],
			caption: 'Tooth count',
			default: 12,
		})
		expect(global.fields.width).toMatchObject({
			type: 'Decimal',
			args: [10, 40],
			unit: 'mm',
			caption: 'Width of the part.',
			default: 20,
		})
		expect(global.fields.mode).toMatchObject({
			type: 'Union',
			args: ['auto', 'manual'],
			caption: 'Mode',
			unit: 'ratio',
			default: 'auto',
		})
		expect((global.fields.nested as unknown as Record<string, unknown>).offset).toMatchObject({
			type: 'Decimal',
			args: [0, 5],
			unit: 'mm',
			caption: 'Offset',
			default: 0,
		})
		expect(meta.globalRegistrationInserts?.length).toBe(1)
	})

	it('reflects named defaults types, inherited fields and nested declarations', () => {
		const source = `
import { registerGlobalParameters, type Decimal, type Integer } from 'tsculpt'
interface Base {
  /** Part width
   * Width help text.
   * @unit mm */
  width: Decimal<10, 40>
}
interface Settings extends Base {
  /** Sampling */
  nested: {
    /** Number of steps */
    steps: Integer<1, 10>
  }
  /** Operation mode */
  mode: 'auto' | 'manual'
}
type Globals = Settings
export const defaultGlobals: Globals = { width: 20, nested: { steps: 2 }, mode: 'auto' }
export const reader = registerGlobalParameters('review/named', defaultGlobals)
`
		const meta = extractParameterMetadata(source)
		expect(meta.discoveryDiagnostics).toEqual([])
		const fields = meta.globals['review/named'].fields
		expect(fields.width).toMatchObject({
			type: 'Decimal',
			args: [10, 40],
			default: 20,
			unit: 'mm',
			caption: 'Part width',
			help: 'Width help text.',
		})
		expect(fields.nested).toMatchObject({
			steps: { type: 'Integer', args: [1, 10], default: 2, caption: 'Number of steps' },
		})
		expect(fields.mode).toMatchObject({ type: 'Union', args: ['auto', 'manual'] })
	})

	it('reflects defaults annotated with an imported named type', async () => {
		const dir = await mkdtemp(join(tmpdir(), 'tsculpt-named-globals-'))
		try {
			await writeFile(
				join(dir, 'settings.ts'),
				`import type { Decimal } from 'tsculpt'
export interface Settings {
  /** Imported width */
  width: Decimal<10, 40>
}`
			)
			const meta = extractParameterMetadata(
				`import type { Settings } from './settings'
import { registerGlobalParameters } from 'tsculpt'
const defaults: Settings = { width: 20 }
export const reader = registerGlobalParameters('review/imported', defaults)`,
				{ filePath: join(dir, 'entry.sculpt.ts') }
			)
			expect(meta.discoveryDiagnostics).toEqual([])
			expect(meta.globals['review/imported'].fields.width).toMatchObject({
				type: 'Decimal',
				args: [10, 40],
				caption: 'Imported width',
			})
		} finally {
			await rm(dir, { recursive: true, force: true })
		}
	})

	it('accepts an explicit serialized descriptor in packaged JavaScript', () => {
		const source = `
import { registerGlobalParameters } from 'tsculpt'
export const reader = registerGlobalParameters('pkg/packaged', { width: 20 }, {
  fields: { width: { default: 20, type: 'Decimal', args: [5, 30], unit: 'mm' } },
})
`
		const meta = extractParameterMetadata(source, { filePath: 'packaged.js' })
		expect(meta.discoveryDiagnostics).toEqual([])
		expect(meta.globals['pkg/packaged'].fields.width).toMatchObject({
			type: 'Decimal',
			args: [5, 30],
			unit: 'mm',
		})
	})

	it('fails discovery with actionable diagnostics when packaged metadata is missing', () => {
		const source = `
import { registerGlobalParameters } from 'tsculpt'
export const reader = registerGlobalParameters('pkg/plain', { width: 20 })
`
		const meta = extractParameterMetadata(source, { filePath: 'plain.js' })
		expect(meta.discoveryDiagnostics.join('\n')).toMatch(
			/module.global|descriptor|reflection metadata|annotate/i
		)
		expect(meta.globals['pkg/plain']).toBeUndefined()
	})

	it('extracts direct helper output', () => {
		const meta = extractParameterMetadata(
			`import { registerGlobalParameters } from 'tsculpt'
export const r = registerGlobalParameters('pkg/x', { n: 1 as Integer<0, 9> })`,
			{ filePath: 'x.ts' }
		)
		expect(meta.globals['pkg/x'].fields.n.type).toBe('Integer')
	})

	it('discovers imported provider controls, nested reader paths, cache/side-effect imports and isolation', async () => {
		const dir = await mkdtemp(join(tmpdir(), 'tsculpt-discovery-'))
		try {
			const providerA = join(dir, 'provider-a.ts')
			await writeFile(
				providerA,
				`export const readerA = registerGlobalParameters('pkg/a', { width: 10 }, {
  fields: { width: { default: 10, type: 'Decimal', args: [1, 20] } },
})
`
			)
			const providerNested = join(dir, 'provider-nested.ts')
			await writeFile(
				providerNested,
				`export const nested = registerGlobalParameters('pkg/nested', { group: { field: 2 } }, {
  fields: { group: { field: { default: 2, type: 'Integer', args: [0, 9] } } },
})
`
			)
			const providerB = join(dir, 'provider-b.ts')
			await writeFile(
				providerB,
				`export const readerB = registerGlobalParameters('pkg/shared', { width: 30 }, {
  fields: { width: { default: 30, type: 'Decimal', args: [1, 40] } },
})
`
			)
			const providerC = join(dir, 'provider-c.ts')
			await writeFile(
				providerC,
				`export const readerC = registerGlobalParameters('pkg/shared', { width: 40 }, {
  fields: { width: { default: 40, type: 'Decimal', args: [1, 50] } },
})
`
			)
			const entryA = join(dir, 'entry-a.ts')
			const sourceA = `import { readerA } from './provider-a'
import './provider-a'
import { nested } from './provider-nested'
export function part({ size = 2 as Integer<1, 5> } = {}) {
  return readerA.width + nested.group.field + size
}
`
			await writeFile(entryA, sourceA)
			const metaA = extractParameterMetadata(sourceA, { filePath: entryA })
			expect(metaA.discoveryDiagnostics).toEqual([])
			expect(Object.keys(metaA.globals).sort()).toEqual(['pkg/a', 'pkg/nested'])
			const keyA = globalAddressKey({ module: 'pkg/a', path: ['width'] })
			const keyNested = globalAddressKey({ module: 'pkg/nested', path: ['group', 'field'] })
			expect(metaA.reachability.part?.globals[keyA]).toBe('active')
			expect(metaA.reachability.part?.globals[keyNested]).toBe('active')
			expect(collectEntryLocalGlobals(entryA, sourceA, [])).toHaveProperty('pkg/a')

			// Same declarations reached twice (named + side-effect) dedupe cleanly.
			expect(collectEntryLocalGlobals(entryA, sourceA, [])).toHaveProperty('pkg/nested')

			// Two entries each see only their own provider; an entry without the
			// import acquires no provider registration from process-wide state.
			const sourceB = `import { readerB } from './provider-b'
export function part() { return readerB.width }
`
			const entryB = join(dir, 'entry-b.ts')
			await writeFile(entryB, sourceB)
			const metaB = extractParameterMetadata(sourceB, { filePath: entryB })
			expect(Object.keys(metaB.globals)).toEqual(['pkg/shared'])
			expect(metaB.globals['pkg/shared'].defaults).toEqual({ width: 30 })
			const entryEmpty = join(dir, 'entry-empty.ts')
			const metaEmpty = extractParameterMetadata('export function part() { return 1 }', {
				filePath: entryEmpty,
			})
			expect(metaEmpty.globals).toEqual({})
			const sourceC = `import { readerC } from './provider-c'
export function part() { return readerC.width }
`
			const metaC = extractParameterMetadata(sourceC, { filePath: entryB })
			expect(metaC.globals['pkg/shared'].defaults).toEqual({ width: 40 })

			// Two different provider declarations claiming one module identity in
			// one entry graph are a discovery collision (never last-wins).
			const conflictSource = `import { readerB } from './provider-b'
import { readerC } from './provider-c'
export function part() { return readerB.width + readerC.width }
`
			const conflictMeta = extractParameterMetadata(conflictSource, {
				filePath: join(dir, 'conflict.ts'),
			})
			expect(conflictMeta.discoveryDiagnostics.join('\n')).toMatch(
				/collision for "pkg\/shared".*provider-b\.ts.*provider-c\.ts/
			)
			expect(conflictMeta.globals['pkg/shared'].defaults).toEqual({ width: 30 })
		} finally {
			await rm(dir, { recursive: true, force: true })
		}
	}, 20000)

	it('resolves re-exports, default-exported readers, local aliases and ESM-only packages', async () => {
		const dir = await mkdtemp(join(tmpdir(), 'tsculpt-reexport-'))
		try {
			await writeFile(
				join(dir, 'b.ts'),
				`export const reader = registerGlobalParameters('pkg/b', { width: 8 }, {
  fields: { width: { default: 8, type: 'Decimal', args: [1, 20] } },
})
`
			)
			await writeFile(join(dir, 'a-re-export.ts'), "export { reader } from './b'\n")
			await writeFile(join(dir, 'a-star.ts'), "export * from './b'\n")
			const entryReexport = join(dir, 'entry-reexport.ts')
			const sourceReexport = `import { reader } from './a-re-export'
export function part() { return reader.width }
`
			await writeFile(entryReexport, sourceReexport)
			for (const [file, source, expected] of [
				[entryReexport, sourceReexport, 'pkg/b'],
				[
					join(dir, 'entry-star.ts'),
					`import { reader } from './a-star'
export function part() { return reader.width }
`,
					'pkg/b',
				],
			] as const) {
				const meta = extractParameterMetadata(source, { filePath: file })
				expect(meta.discoveryDiagnostics).toEqual([])
				expect(meta.globals[expected]).toBeTruthy()
				const key = globalAddressKey({ module: expected, path: ['width'] })
				expect(meta.reachability.part?.globals[key]).toBe('active')
			}

			// Direct default-exported registration.
			await writeFile(
				join(dir, 'default-provider.ts'),
				`export default registerGlobalParameters('pkg/d1', { width: 4 }, {
  fields: { width: { default: 4, type: 'Decimal', args: [1, 10] } },
})
`
			)
			const defaultEntry = join(dir, 'entry-default.ts')
			const defaultSource = `import reader from './default-provider'
export function part() { return reader.width }
`
			await writeFile(defaultEntry, defaultSource)
			const defaultMeta = extractParameterMetadata(defaultSource, { filePath: defaultEntry })
			expect(defaultMeta.discoveryDiagnostics).toEqual([])
			expect(defaultMeta.globals['pkg/d1']).toBeTruthy()
			expect(
				defaultMeta.reachability.part?.globals[
					globalAddressKey({ module: 'pkg/d1', path: ['width'] })
				]
			).toBe('active')

			// Local alias of an imported reader.
			const providerA = join(dir, 'provider-alias.ts')
			const providerASource = `export const reader = registerGlobalParameters('pkg/alias', { width: 6 }, {
  fields: { width: { default: 6, type: 'Decimal', args: [1, 10] } },
})
`
			await writeFile(providerA, providerASource)
			const aliasEntry = join(dir, 'entry-alias.ts')
			const aliasSource = `import { reader } from './provider-alias'
const r = reader
export function part() { return r.width }
`
			await writeFile(aliasEntry, aliasSource)
			const aliasMeta = extractParameterMetadata(aliasSource, { filePath: aliasEntry })
			expect(
				aliasMeta.reachability.part?.globals[
					globalAddressKey({ module: 'pkg/alias', path: ['width'] })
				]
			).toBe('active')

			// ESM-only package with exports: { ".": { "import": ... } }.
			const pkgDir = join(dir, 'node_modules', 'esm-only-provider')
			await mkdir(pkgDir, { recursive: true })
			await writeFile(
				join(pkgDir, 'package.json'),
				JSON.stringify({
					name: 'esm-only-provider',
					type: 'module',
					exports: { '.': { import: './index.mjs' } },
				})
			)
			await writeFile(
				join(pkgDir, 'provider.mjs'),
				`export const reader = registerGlobalParameters('pkg/esm', { width: 7 }, {\n  fields: { width: { default: 7, type: 'Decimal', args: [1, 20] } },\n})\n`
			)
			await writeFile(join(pkgDir, 'index.mjs'), "export { reader } from './provider.mjs'\n")
			const esmEntry = join(dir, 'entry-esm.ts')
			const esmSource = `import { reader } from 'esm-only-provider'
export function part() { return reader.width }
`
			await writeFile(esmEntry, esmSource)
			const esmMeta = extractParameterMetadata(esmSource, { filePath: esmEntry })
			expect(esmMeta.discoveryDiagnostics).toEqual([])
			expect(esmMeta.globals['pkg/esm']).toBeTruthy()
			expect(
				esmMeta.reachability.part?.globals[globalAddressKey({ module: 'pkg/esm', path: ['width'] })]
			).toBe('active')
		} finally {
			await rm(dir, { recursive: true, force: true })
		}
	}, 20000)

	it('imports packaged fixture provider controls into viewer schema/reachability without sculpt re-exports', async () => {
		const { readFileSync } = await import('node:fs')
		const entryPath = join(process.cwd(), 'example/packaged/packaged-box.sculpt.ts')
		const source = readFileSync(entryPath, 'utf-8')
		const meta = extractParameterMetadata(source, { filePath: entryPath })
		expect(meta.discoveryDiagnostics).toEqual([])
		expect(meta.globals['example/packaged-box']).toMatchObject({
			module: 'example/packaged-box',
			fields: { size: { default: 20, type: 'Decimal', args: [5, 30], unit: 'mm' } },
		})
		const key = globalAddressKey({
			module: 'example/packaged-box',
			path: ['size'],
		})
		expect(meta.reachability.default?.globals[key]).toBe('active')
		const discovery = reachabilityDiscovery(meta.reachability, key, 'global')!
		expect(discovery.reachable).toBe(true)
		const classified = classifyParameters({
			entries: [
				{
					key,
					label: 'size',
					config: meta.globals['example/packaged-box'].fields.size,
					source: 'global',
					namespace: 'example/packaged-box',
				},
			],
			selectedExport: 'default',
			discovery: { [key]: discovery },
			readKeys: new Set([key]),
		})
		expect(classified[0]).toMatchObject({
			address: { scope: 'global', module: 'example/packaged-box', path: ['size'] },
			status: 'active',
			visible: true,
		})
	})
})
