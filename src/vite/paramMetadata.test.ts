import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parameterizedExports } from '../meta'
import paramMetadataInjector, { extractParameterMetadata } from './paramMetadata'

const sharedSource = `
import { type Decimal } from 'tsculpt'
export default function hangerHub({
	Dimensions: {
		'Rod diameter': diameter = 18 as Decimal<10, 30>,
		'Socket depth': depth = 25 as Decimal<20, 30>,
	} = {},
	Assembly: { 'Show rods': showRods = false as boolean } = {},
} = {}) {}
export function foot({
	Socket: {
		'Rod diameter': rodDiameter = 18 as Decimal<10, 30>,
		'Socket depth': socketDepth = 25 as Decimal<20, 30>,
	} = {},
} = {}) {}
export function centerHooks({
	// @group Hooks
	'Rod diameter': rodDia = 18 as Decimal<10, 30>,
} = {}) {}
`

describe('extractParameterMetadata (recursive binding tree)', () => {
	it('leaves function calls unresolved and diagnoses repeated unverifiable defaults', () => {
		const source = `
			export function a({ Dimensions: { Width = Math.random() as Decimal<0, 1> } = {} } = {}) {}
			export function b({ Dimensions: { Width = Math.random() as Decimal<0, 1> } = {} } = {}) {}
		`
		const { bindings, conflicts } = extractParameterMetadata(source)
		expect(bindings.a?.[0]?.config.default).toEqual({ raw: 'Math.random()' })
		expect(conflicts[0]?.declarations.map(({ path }) => path)).toEqual([
			'a > Dimensions.Width',
			'b > Dimensions.Width',
		])
	})

	it('resolves constant arithmetic and leaves mutable bindings unresolved', () => {
		const { functions } = extractParameterMetadata(`
			const width = 5 + 2 * 3
			let height = 5
			export function scene({ Width = width as Decimal<1, 20>, Height = height as Decimal<1, 20> } = {}) {}
		`)
		expect(functions.scene?.Width?.default).toBe(11)
		expect(functions.scene?.Height?.default).toEqual({ raw: 'height' })
	})

	it('indexes nested leaves by exact label with per-export paths, renamed bindings and groups', () => {
		const { functions, bindings, conflicts } = extractParameterMetadata(sharedSource)
		expect(conflicts).toEqual([])

		expect(functions.default!['Dimensions.Rod diameter']).toMatchObject({
			default: 18,
			type: 'Decimal',
			args: [10, 30],
		})
		expect(functions.default!['Dimensions.Rod diameter']!.group).toBe('Dimensions')
		expect(functions.foot!['Socket.Rod diameter']).toMatchObject({ default: 18, args: [10, 30] })
		expect(functions.centerHooks!['Rod diameter']).toMatchObject({ default: 18 })

		expect(bindings.default).toContainEqual(
			expect.objectContaining({
				label: 'Rod diameter',
				path: ['Dimensions', 'Rod diameter'],
				binding: 'diameter',
			})
		)
		expect(bindings.foot).toContainEqual(
			expect.objectContaining({
				label: 'Rod diameter',
				path: ['Socket', 'Rod diameter'],
				binding: 'rodDiameter',
			})
		)
		// @group presentation still honoured for flat leaves.
		expect(bindings.centerHooks![0]).toMatchObject({
			label: 'Rod diameter',
			path: ['Rod diameter'],
			config: { group: 'Hooks' },
		})
	})

	it('keeps Show rods exclusive to the export that declares it', () => {
		const { functions } = extractParameterMetadata(sharedSource)
		expect(functions.default).toHaveProperty('Assembly.Show rods')
		expect(functions.foot).not.toHaveProperty('Assembly.Show rods')
		expect(functions.centerHooks).not.toHaveProperty('Assembly.Show rods')
	})

	it('reports both paths when shared path ranges disagree, in either order', () => {
		const conflicted = `
import { type Decimal } from 'tsculpt'
export function a({ Socket: { Depth: depth = 25 as Decimal<20, 30> } = {} } = {}) {}
export function b({ Socket: { Depth: depth = 25 as Decimal<15, 30> } = {} } = {}) {}
`
		const reordered = conflicted.replace(
			'export function a({ Socket: { Depth: depth = 25 as Decimal<20, 30> } = {} } = {})\nexport function b({ Socket: { Depth: depth = 25 as Decimal<15, 30> } = {} } = {})',
			'export function b({ Socket: { Depth: depth = 25 as Decimal<15, 30> } = {} } = {})\nexport function a({ Socket: { Depth: depth = 25 as Decimal<20, 30> } = {} } = {})'
		)
		for (const source of [conflicted, reordered]) {
			const { conflicts } = extractParameterMetadata(source)
			expect(conflicts).toHaveLength(1)
			expect(conflicts[0]!.label).toBe('Socket.Depth')
			expect(conflicts[0]!.declarations.map((d) => d.path)).toEqual(
				expect.arrayContaining(['a > Socket.Depth', 'b > Socket.Depth'])
			)
		}
	})

	it('rejects the Vite transform with both paths before the module can run', async () => {
		const conflicted = `
import { type Decimal } from 'tsculpt'
export function a({ Socket: { Depth: depth = 25 as Decimal<20, 30> } = {} } = {}) {}
export function b({ Socket: { Depth: depth = 25 as Decimal<15, 30> } = {} } = {}) {}
`
		const transform = paramMetadataInjector().transform as (
			code: string,
			id: string
		) => Promise<string>
		await expect(transform(conflicted, '/test.sculpt.ts')).rejects.toThrow(
			/a > Socket.Depth[\s\S]*b > Socket.Depth/
		)
	})

	it('coat-rack declares Rod diameter once per export (Ø18 reference) with Show rods hub-only and no conflicts', () => {
		const source = readFileSync(
			new URL('../../example/coat-rack.sculpt.ts', import.meta.url),
			'utf8'
		)
		const { functions, conflicts } = extractParameterMetadata(source)
		expect(conflicts).toEqual([])
		for (const fn of ['default', 'foot', 'centerHooks', 'sideHooks']) {
			expect(functions[fn]).toHaveProperty('rodDiameter')
			expect(functions[fn]!.rodDiameter).toMatchObject({
				default: 18,
				type: 'Decimal',
				args: [10, 30],
				caption: 'Rod diameter',
			})
		}
		expect(functions.default).toHaveProperty('showRods')
		for (const fn of ['foot', 'centerHooks', 'sideHooks'])
			expect(functions[fn]).not.toHaveProperty('showRods')
	})

	it('leaves uncast defaults unmanaged', () => {
		const source = `
import { type Decimal, v3 } from 'tsculpt'
export default function scene({ radius = 5 as Decimal<1, 100>, center = v3(0, 0, 0), tilt = 3, label = 'x', offset = [1, 2] }) {}
`
		const { functions, bindings, conflicts } = extractParameterMetadata(source)
		expect(conflicts).toEqual([])
		// Only explicitly declared controls appear in the metadata.
		expect(Object.keys(functions.default!)).toEqual(['radius'])
		expect(bindings.default!.map((b) => b.label)).toEqual(['radius'])
		expect(functions.default!.radius).toMatchObject({ default: 5, type: 'Decimal' })
	})

	it('threads a container @group through its subtree without leaking to siblings', () => {
		const source = `
import { type Decimal } from 'tsculpt'
export default function scene({
	'Before': before = 1 as Decimal<0, 5>,
	// @group Outer
	Group: {
		'A': a = 1 as Decimal<0, 5>,
		// @group Inner
		'B': b = 2 as Decimal<0, 5>,
		'C': c = 3 as Decimal<0, 5>,
	} = {},
	'After': after = 4 as Decimal<0, 5>,
} = {}) {}
`
		const { functions, bindings } = extractParameterMetadata(source)
		const groupOf = (label: string) =>
			bindings.default!.find((b) => b.label === label)?.config.group
		expect(groupOf('A')).toBe('Outer')
		expect(groupOf('B')).toBe('Inner')
		expect(groupOf('C')).toBe('Inner')
		// No leak past the container, and no structural-path fallback inside it.
		expect(groupOf('After')).toBeUndefined()
		expect(groupOf('Before')).toBeUndefined()
		expect(functions.default!['Group.A']!.group).toBe('Outer')
	})

	it('reads // @unit declarations and conflicts on differing units', () => {
		const source = `
import { type Decimal } from 'tsculpt'
export default function a({
	// @unit mm
	'Rod diameter': d = 18 as Decimal<10, 30>,
} = {}) {}
export function b({
	// @unit cm
	'Rod diameter': d = 18 as Decimal<10, 30>,
} = {}) {}
`
		const { functions, conflicts } = extractParameterMetadata(source)
		expect(functions.default!['Rod diameter']).toMatchObject({ unit: 'mm' })
		expect(functions.b!['Rod diameter']).toMatchObject({ unit: 'cm' })
		expect(conflicts).toHaveLength(1)
		expect(conflicts[0]!.label).toBe('Rod diameter')
	})

	it('resolves standard numeric constants in defaults and bounds (Math.PI, Infinity)', () => {
		const source = `
import { type Decimal } from 'tsculpt'
export default function scene({
	'Pi': pi = Math.PI as Decimal<0, Infinity>,
	'E': e = Math.E as Decimal<0, Number.POSITIVE_INFINITY>,
	'Neg': neg = 1 as Decimal<Number.NEGATIVE_INFINITY, 10>,
	'Twice pi': twice = Math.PI * 2 as Decimal<0, 10>,
} = {}) {}
export function other({
	'Pi': pi = Math.PI as Decimal<0, Infinity>,
} = {}) {}
`
		const { functions, conflicts } = extractParameterMetadata(source)
		expect(conflicts).toEqual([])
		expect(functions.default!.Pi!.default).toBeCloseTo(Math.PI)
		expect(functions.default!.Pi!.args).toEqual([0, Number.POSITIVE_INFINITY])
		expect(functions.default!.E!.default).toBeCloseTo(Math.E)
		expect(functions.default!.E!.args).toEqual([0, Number.POSITIVE_INFINITY])
		expect(functions.default!.Neg!.args).toEqual([Number.NEGATIVE_INFINITY, 10])
		expect(functions.default!['Twice pi']!.default).toBeCloseTo(Math.PI * 2)
	})

	it('attaches params and paramBindings to each export when declarations agree', () => {
		const { functions, bindings } = extractParameterMetadata(
			`${sharedSource}\nexport function __bindings({ Size = 3 as Decimal<1, 5> } = {}) {}`
		)
		const fakeModule: Record<string, unknown> = {
			default: () => {},
			foot: () => {},
			__bindings: () => {},
			__helper: 1,
			tsculptMetadata: { functions, bindings },
		}
		const out = parameterizedExports(fakeModule)
		expect(out.default.params).toHaveProperty('Dimensions.Rod diameter')
		expect(out.default.paramBindings).toHaveLength(3)
		expect(out.foot.params).not.toHaveProperty('Assembly.Show rods')
		expect(out.__bindings.params.Size.default).toBe(3)
		expect(out.__helper).toBe(1)
		// Metadata stays reachable for workspace() but not as an enumerable entry.
		expect(Object.keys(out)).not.toContain('tsculptMetadata')
		expect(out.tsculptMetadata).toBe(fakeModule.tsculptMetadata)
	})
})

describe('extractParameterMetadata static exports and library descriptors', () => {
	it('lists every export name however default is spelled, and skips validation for star exports', () => {
		const aliasDefault = extractParameterMetadata(`
			export function pin({ Size = 1 as Decimal<0, 5> } = {}) {}
			const assembly = ({ Size = 1 as Decimal<0, 5> } = {}) => {}
			export const label = 'x'
			export default assembly
		`)
		expect(aliasDefault.exports).toEqual(['default', 'label', 'pin'])
		// A plain string-literal export can never be a library descriptor,
		// so it must not make the static descriptor set opaque (otherwise
		// preflight would skip library validation for such sculpts).
		expect(aliasDefault.libraryDescriptorsOpaque).toBe(false)

		const localDefault = extractParameterMetadata(`
			function assembly({ Size = 1 as Decimal<0, 5> } = {}) {}
			export function pin({ Size = 1 as Decimal<0, 5> } = {}) {}
			export default assembly
		`)
		expect(localDefault.exports).toEqual(['default', 'pin'])
		expect(localDefault.libraryDescriptorsOpaque).toBe(false)

		const star = extractParameterMetadata(`
			export * from './parts'
			export default () => {}
		`)
		expect(star.exports).toContain('*')
		expect(star.libraryDescriptorsOpaque).toBe(true)
		expect(star.starExports).toEqual(['./parts'])
	})

	it('excludes type-only exports from runtime export names (round-2 regression)', () => {
		const extracted = extractParameterMetadata(`
			export type Foo = number
			export interface Bar { readonly x: number }
			export type Baz = string
			interface Local { readonly y: number }
			export { Local }
			export function pin({ Size = 1 as Decimal<0, 5> } = {}) {}
			export const label = 'x'
			export type { Foo as FooAlias }
			export { type Bar as BarAlias, pin as pinAlias }
			export type * from './types-only'
			export declare const Ambient: number
			export declare function ambientFn(): void
			export default pin
		`)
		// `Foo`/`Bar`/`Baz`/`Local` and their type-only aliases have no
		// runtime value; only real runtime exports are listed.
		expect(extracted.exports).toEqual(['default', 'label', 'pin', 'pinAlias'])
		expect(extracted.starExports).toEqual([])
		expect(extracted.libraryDescriptorsOpaque).toBe(false)
	})

	it('excludes type-only local imports re-exported under local names (round-3 regression)', () => {
		const extracted = extractParameterMetadata(`
			import type ImportedDefault, { ImportedType } from './types'
			import { type InlineType, runtime } from './parts'
			export { ImportedDefault, ImportedType, InlineType, runtime }
			export function pin() {}
		`)
		expect(extracted.exports).toEqual(['pin', 'runtime'])
	})

	it('resolves libraryParameterDescriptor calls statically (direct, array, re-exported variable)', () => {
		const config = `{
			'Tooth count': { default: 12, type: 'Integer', args: [1, 100] },
		}`
		const direct = extractParameterMetadata(`
			import { libraryParameterDescriptor } from 'tsculpt'
			export const libraryParameters = libraryParameterDescriptor('gear-lib', ${config})
			export default () => {}
		`)
		expect(direct.libraryDescriptorsOpaque).toBe(false)
		expect(direct.libraryDescriptors).toEqual([
			{
				package: 'gear-lib',
				config: {
					'lib:gear-lib:Tooth count': { default: 12, type: 'Integer', args: [1, 100] },
				},
			},
		])

		const array = extractParameterMetadata(`
			import { libraryParameterDescriptor } from 'tsculpt'
			const gear = libraryParameterDescriptor('gear-lib', ${config})
			export const libraryParameters = [gear]
			export default () => {}
		`)
		expect(array.libraryDescriptors).toEqual(direct.libraryDescriptors)

		const reExported = extractParameterMetadata(`
			import { libraryParameterDescriptor } from 'tsculpt'
			const gear = libraryParameterDescriptor('gear-lib', ${config})
			export { gear as libraryParameters }
			export default () => {}
		`)
		expect(reExported.libraryDescriptors).toEqual(direct.libraryDescriptors)
	})

	it('resolves { package, config } object literals with bare or namespaced labels', () => {
		const bare = extractParameterMetadata(`
			export const gear = {
				package: 'gear-lib',
				config: { 'Tooth count': { default: 12, type: 'Integer', args: [1, 100] } },
			}
			export default () => {}
		`)
		expect(bare.libraryDescriptors.map((d) => d.package)).toEqual(['gear-lib'])
		expect(bare.libraryDescriptors[0]?.config).toHaveProperty('lib:gear-lib:Tooth count')

		const namespaced = extractParameterMetadata(`
			export const gear = {
				package: 'gear-lib',
				config: { 'lib:gear-lib:Tooth count': { default: 12, type: 'Integer', args: [1, 100] } },
			}
			export default () => {}
		`)
		expect(namespaced.libraryDescriptors[0]?.config).toHaveProperty('lib:gear-lib:Tooth count')
	})

	it('marks unresolvable descriptor configs opaque per package (package known, config undefined)', () => {
		const fromImport = extractParameterMetadata(`
			import { gearConfig } from './gear'
			import { libraryParameterDescriptor } from 'tsculpt'
			export const libraryParameters = libraryParameterDescriptor('gear-lib', gearConfig)
			export default () => {}
		`)
		expect(fromImport.libraryDescriptors).toEqual([{ package: 'gear-lib', config: undefined }])
		expect(fromImport.libraryDescriptorsOpaque).toBe(false)

		const reExport = extractParameterMetadata(`
			export { libraryParameters } from './gear'
			export default () => {}
		`)
		expect(reExport.libraryDescriptorsOpaque).toBe(true)
		expect(reExport.exports).toContain('libraryParameters')
	})
})

describe('extractParameterMetadata JSDoc notes', () => {
	it('keeps leading blocks before an initial import file-wide and preserves Markdown', () => {
		const source = `/**
 * # File title
 *
 * First paragraph.
 */
/** Second file block. */
import { box } from 'tsculpt'

/**
 * Model description.
 *
 *     indented code
 *
 * @param value ignored tag
 */
export default function model() {}
`
		const metadata = extractParameterMetadata(source)
		expect(metadata.notes).toEqual(['# File title\n\nFirst paragraph.', 'Second file block.'])
		expect(metadata.exportNotes.default).toEqual(['Model description.\n\n    indented code'])
	})

	it('assigns leading blocks to the first model in an import-free file', () => {
		const metadata = extractParameterMetadata(`/**
 * Standalone model.
 */
export function model() {}
`)
		expect(metadata.notes).toEqual([])
		expect(metadata.exportNotes.model).toEqual(['Standalone model.'])
	})

	it('resolves named, default, alias and constant export documentation', () => {
		const source = `/** Shared local doc. */
function helper() {}
/** Named declaration doc. */
export function named() {}
const aliasTarget = () => {}
export { aliasTarget as alias }
/** Local default doc. */
const defaultValue = () => {}
export default defaultValue
/** Constant export doc. */
export const constant = 1
/** Export-site doc overrides local. */
function override() {}
export { override }
/** Unrelated helper doc. */
function unrelated() {}
`
		const metadata = extractParameterMetadata(source)
		expect(metadata.exportNotes.named).toEqual(['Named declaration doc.'])
		expect(metadata.exportNotes.alias).toBeUndefined()
		expect(metadata.exportNotes.default).toEqual(['Local default doc.'])
		expect(metadata.exportNotes.constant).toEqual(['Constant export doc.'])
		expect(metadata.exportNotes.override).toEqual(['Export-site doc overrides local.'])
		expect(metadata.exportNotes).not.toHaveProperty('unrelated')
	})

	it('uses a documented local declaration when aliases have no export-site doc', () => {
		const source = `/** Local alias doc. */
const target = () => {}
export { target as alias }
/** Local constant doc. */
const value = {}
export default value
`
		const metadata = extractParameterMetadata(source)
		expect(metadata.exportNotes.alias).toEqual(['Local alias doc.'])
		expect(metadata.exportNotes.default).toEqual(['Local constant doc.'])
	})

	it('emits metadata for documented parameterless exports and survives the Press transform', async () => {
		const transform = paramMetadataInjector().transform as (
			code: string,
			id: string
		) => Promise<string>
		const source = `/** Parameterless documentation. */
export default function plain() {}
`
		const transformed = await transform(source, '/plain.sculpt.ts')
		expect(transformed).toContain('export const tsculptMetadata')
		const marker = 'export const tsculptMetadata = JSON.parse('
		const at = transformed.lastIndexOf(marker)
		const json = transformed
			.slice(at + marker.length)
			.trim()
			.replace(/\);$/, '')
		expect(JSON.parse(JSON.parse(json)).exportNotes.default).toEqual([
			'Parameterless documentation.',
		])

		const demo = readFileSync(
			new URL('../../press/demos/diagnostics.sculpt.ts', import.meta.url),
			'utf8'
		)
		const transformedDemo = await transform(demo, '/diagnostics.sculpt.ts')
		const demoAt = transformedDemo.lastIndexOf(marker)
		const demoJson = transformedDemo
			.slice(demoAt + marker.length)
			.trim()
			.replace(/\);$/, '')
		const demoMetadata = JSON.parse(JSON.parse(demoJson))
		expect(demoMetadata.exportNotes.default?.join('\n')).toContain('Expected behaviour')
		expect(demoMetadata.notes).toEqual([])
	})
})

describe('parameter buckets discovery (refactor-parameter-buckets)', () => {
	it('discovers positionBucket on root rest and named target with independent identical captions', () => {
		const source = `
import { parameterBucket, type Integer } from 'tsculpt'
const positionBucket = parameterBucket({
  /** X position */ x: 0,
  /** Y position
   * Horizontal offset in mm
   */ y: 0,
  /** Steps */ steps: 1 as Integer<0, 10>,
})
type PositionInput = typeof positionBucket.Input
export function part(
  { target = {}, ...root }: PositionInput & { target?: PositionInput } = {},
) {
  const from = positionBucket(root)
  const to = positionBucket(target)
  return from.x + from.y + to.x + to.y + from.steps + to.steps
}
`
		const metadata = extractParameterMetadata(source)
		expect(metadata.conflicts).toEqual([])
		expect(metadata.discoveryDiagnostics).toEqual([])
		expect(Object.keys(metadata.functions.part!).sort()).toEqual([
			'steps',
			'target.steps',
			'target.x',
			'target.y',
			'x',
			'y',
		])
		expect(metadata.functions.part!.x).toMatchObject({
			default: 0,
			type: 'Decimal',
			caption: 'X position',
		})
		expect(metadata.functions.part!.y).toMatchObject({
			caption: 'Y position',
			help: 'Horizontal offset in mm',
		})
		expect(metadata.functions.part!['target.x']!.caption).toBe('X position')
		expect(metadata.bindings.part!.map((b) => b.path.join('.'))).toEqual(
			expect.arrayContaining(['x', 'y', 'steps', 'target.x', 'target.y', 'target.steps'])
		)
	})

	it('discovers boardBucket and narrowed .pick projections away from excluded fields', () => {
		const source = `
import { parameterBucket, type Decimal } from 'tsculpt'
const boardBucket = parameterBucket({
  /** Board length */ length: 60 as Decimal<40, 100>,
  /** Board width */ width: 40 as Decimal<25, 80>,
  /** Board thickness */ thickness: 1.6 as Decimal<0.8, 3>,
})
const footprintBucket = boardBucket.pick('length', 'width')
export function lid({ board = {}, include = true }: Record<string, any> = {}) {
  if (include) {
    const { length, width } = footprintBucket(board)
    return length + width
  }
  return 0
}
export function pcb({ board = {} }: Record<string, any> = {}) {
  const { length, width, thickness } = boardBucket(board)
  return length + width + thickness
}
`
		const metadata = extractParameterMetadata(source)
		expect(metadata.conflicts).toEqual([])
		expect(metadata.discoveryDiagnostics).toEqual([])
		expect(Object.keys(metadata.functions.lid!)).toEqual(['board.length', 'board.width'])
		expect(metadata.functions.pcb!['board.thickness']).toMatchObject({
			default: 1.6,
			args: [0.8, 3],
			caption: 'Board thickness',
		})
	})

	it('reports actionable discoveryDiagnostics for unsupported dynamic mounts', () => {
		const source = `
import { parameterBucket } from 'tsculpt'
const positionBucket = parameterBucket({ x: 0 })
export function part({ target = {} }: Record<string, any> = {}) {
  return positionBucket(getTarget(target))
}
`
		const metadata = extractParameterMetadata(source)
		expect(metadata.discoveryDiagnostics.join('\n')).toMatch(
			/part.*unsupported dynamic parameter bucket.*pass a root rest or named input binding/
		)
	})
})
