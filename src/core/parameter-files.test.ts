import { describe, expect, it } from 'vitest'
import { extractParameterMetadata } from '../vite/paramMetadata'
import {
	type ParameterDocument,
	type ParameterFileEntry,
	type ParameterSnapshot,
	decodeParameterDocument,
	encodeParameterDocument,
	formatParameterDocument,
	normalizeParameterSnapshot,
	parseParameterDocumentText,
	resolveParameterLayers,
	resolveParameterSources,
} from './parameter-files'
import type { ParametersConfig } from './types/parameters'
import { reconstructParameterArguments } from './types/parameters'

const rackCode = `
import { type Decimal, box, v3 } from 'tsculpt'

export default function hangerHub({
	'Rod diameter': rodDiameter = 18 as Decimal<10, 30>,
	'Show rods': showRods = false as boolean,
} = {}) {
	return box({ radius: v3(rodDiameter / 2, rodDiameter / 2, showRods ? 100 : 10) })
}

export function foot({
	'Rod diameter': diameter = 18 as Decimal<10, 30>,
} = {}) {
	return box({ radius: v3(diameter / 2, diameter / 2, 10) })
}
`

const rackConfig = (): ParametersConfig => {
	const { bindings } = extractParameterMetadata(rackCode)
	const out: ParametersConfig = {}
	for (const list of Object.values(bindings)) for (const b of list) out[b.label] ??= b.config
	return out
}

const doc = (over: Partial<ParameterDocument> = {}): ParameterDocument => ({
	version: 1,
	model: { 'Rod diameter': 19, 'Show rods': true },
	generation: {},
	libraries: {},
	...over,
})

describe('parameter-files (task 1.1/2.1 round trip)', () => {
	it('viewer saves Rod diameter 19 and Show rods true; compile selecting foot receives its diameter without Show rods', () => {
		const config = rackConfig()
		const snapshot: ParameterSnapshot = {
			model: { 'Rod diameter': 19, 'Show rods': true },
			generation: {},
			libraries: {},
		}
		const normalized = normalizeParameterSnapshot(snapshot, config)
		const { bindings } = extractParameterMetadata(rackCode)
		const footArgs = reconstructParameterArguments(bindings.foot ?? [], normalized.model)
		expect(footArgs).toEqual({ 'Rod diameter': 19 })
		expect('Show rods' in footArgs).toBe(false)
		const hubArgs = reconstructParameterArguments(bindings.default ?? [], normalized.model)
		expect(hubArgs).toEqual({ 'Rod diameter': 19, 'Show rods': true })
	})

	it('JSON equivalent produces an identical normalized snapshot and foot geometry inputs', () => {
		const config = rackConfig()
		const yamlText = formatParameterDocument(doc(), 'yaml')
		const jsonText = formatParameterDocument(doc(), 'json')
		const fromYaml = normalizeParameterSnapshot(
			decodeParameterDocument(parseParameterDocumentText(yamlText, 'rack.yaml'), 'rack.yaml'),
			config
		)
		const fromJson = normalizeParameterSnapshot(
			decodeParameterDocument(parseParameterDocumentText(jsonText, 'rack.json'), 'rack.json'),
			config
		)
		expect(fromJson).toEqual(fromYaml)
		const { bindings } = extractParameterMetadata(rackCode)
		expect(reconstructParameterArguments(bindings.foot ?? [], fromJson.model)).toEqual({
			'Rod diameter': 19,
		})
	})

	it('switching back to the hub restores Show rods (inactive values preserved)', () => {
		const config = rackConfig()
		const snapshot: ParameterSnapshot = {
			model: { 'Rod diameter': 19, 'Show rods': true },
			generation: { grain: 0.25 },
			libraries: { 'gear-lib': { 'Tooth count': 12 } },
		}
		const encoded = encodeParameterDocument(snapshot, 'json')
		const decoded = decodeParameterDocument(
			parseParameterDocumentText(encoded, 'rack.json'),
			'rack.json'
		)
		expect(decoded).toEqual({ version: 1, ...snapshot })
		const normalized = normalizeParameterSnapshot(decoded, config)
		const { bindings } = extractParameterMetadata(rackCode)
		expect(reconstructParameterArguments(bindings.default ?? [], normalized.model)).toEqual({
			'Rod diameter': 19,
			'Show rods': true,
		})
		expect(normalized.generation).toEqual({ grain: 0.25 })
		expect(normalized.libraries).toEqual({ 'gear-lib': { 'Tooth count': 12 } })
	})

	it('partial documents leave unspecified defaults intact', () => {
		const config = rackConfig()
		const partial = decodeParameterDocument(
			parseParameterDocumentText('version: 1\nmodel:\n  Rod diameter: 20\n', 'rack.yaml'),
			'rack.yaml'
		)
		const normalized = normalizeParameterSnapshot(partial, config)
		expect(normalized.model).toEqual({ 'Rod diameter': 20 })
	})
})

describe('parameter-files layering (task 2.2)', () => {
	it('project 17, file 18, inline 19 — 19 wins and the winning source is the inline override', () => {
		const entries: ParameterFileEntry[] = [
			{ values: { 'Rod diameter': 17 }, source: 'project' },
			{ values: { 'Rod diameter': 18 }, source: 'params-file:rack.yaml' },
			{ values: { 'Rod diameter': 19 }, source: 'params (--params)' },
		]
		const resolved = resolveParameterLayers(entries)
		expect(resolved.values['Rod diameter']).toBe(19)
		expect(resolved.sources['Rod diameter']).toBe('params (--params)')
		const exposed = resolveParameterSources(entries)
		expect(exposed['Rod diameter']).toEqual({ value: 19, source: 'params (--params)' })
	})

	it('later layers override earlier ones per key without dropping other keys', () => {
		const resolved = resolveParameterLayers([
			{ values: { a: 1, b: 1 }, source: 'declaration defaults' },
			{ values: { b: 2 }, source: 'project defaultParams' },
		])
		expect(resolved.values).toEqual({ a: 1, b: 2 })
		expect(resolved.sources).toEqual({
			a: 'declaration defaults',
			b: 'project defaultParams',
		})
	})
})

describe('parameter-files atomic validation (task 2.3)', () => {
	const duplicateYaml = 'version: 1\nmodel:\n  Rod diameter: 19\n  Rod diameter: 20\n'

	it('rejects a repeated model key with the document path, before any state change', () => {
		const prior = { 'Rod diameter': 18 }
		expect(() => {
			const parsed = parseParameterDocumentText(duplicateYaml, 'rack.yaml')
			decodeParameterDocument(parsed, 'rack.yaml')
			// only reached on success; decode must throw first
			Object.assign(prior, { 'Rod diameter': 999 })
		}).toThrow(/rack\.yaml/)
		expect(prior).toEqual({ 'Rod diameter': 18 })
	})

	it('rejects duplicate JSON keys', () => {
		const text = '{"version":1,"model":{"Rod diameter":19,"Rod diameter":20}}'
		expect(() =>
			decodeParameterDocument(parseParameterDocumentText(text, 'rack.json'), 'rack.json')
		).toThrow(/rack\.json/)
	})

	it('rejects unknown top-level keys, incompatible versions, tags, nonfinite values and unsafe keys', () => {
		expect(() =>
			decodeParameterDocument(
				parseParameterDocumentText('version: 1\nbogus: 1\n', 'rack.yaml'),
				'rack.yaml'
			)
		).toThrow(/rack\.yaml.*bogus|bogus.*rack\.yaml/)
		expect(() =>
			decodeParameterDocument(
				parseParameterDocumentText('version: 2\nmodel: {}\n', 'rack.yaml'),
				'rack.yaml'
			)
		).toThrow(/rack\.yaml.*version/i)
		expect(() =>
			decodeParameterDocument(
				parseParameterDocumentText('version: 1\nmodel:\n  Rod diameter: !foo 19\n', 'rack.yaml'),
				'rack.yaml'
			)
		).toThrow(/rack\.yaml/)
		expect(() =>
			decodeParameterDocument(
				parseParameterDocumentText('version: 1\nmodel:\n  Rod diameter: .inf\n', 'rack.yaml'),
				'rack.yaml'
			)
		).toThrow(/rack\.yaml/)
		expect(() =>
			decodeParameterDocument(
				parseParameterDocumentText('{"version":1,"model":{"__proto__":1}}', 'rack.json'),
				'rack.json'
			)
		).toThrow(/rack\.json/)
	})

	it('rejects invalid types, units and bounds against the declared config', () => {
		const config = rackConfig()
		expect(() =>
			normalizeParameterSnapshot(
				{ model: { 'Rod diameter': 'wide' }, generation: {}, libraries: {} },
				config
			)
		).toThrow(/Rod diameter/)
		expect(() =>
			normalizeParameterSnapshot(
				{ model: { 'Rod diameter': 5 }, generation: {}, libraries: {} },
				config
			)
		).toThrow(/Rod diameter/)
		expect(() =>
			normalizeParameterSnapshot(
				{ model: { 'Rod diameter': 19, Nope: 1 }, generation: {}, libraries: {} },
				config
			)
		).toThrow(/Nope/)
	})

	it('rejects literal dotted keys instead of reinterpreting them as nested paths', () => {
		const config = { 'target.x': { default: 1, type: 'Decimal', args: [0, 10] } }
		expect(() =>
			normalizeParameterSnapshot(
				{ model: { 'target.x': 5 }, generation: {}, libraries: {} },
				config
			)
		).toThrow(/unsafe model key "target\.x"/)
	})

	it('rejects a caption used as a document key when the schema declares the property path', () => {
		const config = { x: { default: 1, type: 'Decimal', args: [0, 10], caption: 'X position' } }
		expect(() =>
			normalizeParameterSnapshot(
				{ model: { 'X position': 5 }, generation: {}, libraries: {} },
				config
			)
		).toThrow(/unknown model parameter "X position"/)
	})
})

describe('parameter-files YAML aliases (round-1 regression)', () => {
	const decodeYaml = (text: string) =>
		decodeParameterDocument(parseParameterDocumentText(text, 'rack.yaml'), 'rack.yaml')

	it('rejects a scalar alias in a library bucket instead of leaking AST metadata', () => {
		const text = 'version: 1\nlibraries:\n  gear-lib:\n    a: &x 1\n    b: *x\n'
		expect(() => decodeYaml(text)).toThrow(/rack\.yaml.*(anchor|alias)/i)
	})

	it('rejects a map alias and a bare anchored scalar', () => {
		const mapAlias =
			'version: 1\nlibraries:\n  gear-lib: &g\n    Tooth count: 12\n  other-lib: *g\n'
		expect(() => decodeYaml(mapAlias)).toThrow(/rack\.yaml.*(anchor|alias)/i)
		const anchored = 'version: 1\nmodel:\n  Rod diameter: &d 19\n'
		expect(() => decodeYaml(anchored)).toThrow(/rack\.yaml.*(anchor|alias)/i)
	})

	it('rejects an alias used as a model value', () => {
		const text = 'version: 1\nmodel:\n  Rod diameter: &d 19\n  Show rods: *d\n'
		expect(() => decodeYaml(text)).toThrow(/rack\.yaml/)
	})
})

describe('parameter-files prototype-chain safety (round-1 regression)', () => {
	it('rejects toString model/generation keys as unknown (never inherited configs)', () => {
		const config = rackConfig()
		expect(() =>
			normalizeParameterSnapshot({ model: { toString: 5 }, generation: {}, libraries: {} }, config)
		).toThrow(/unknown model parameter "toString"/)
		expect(() =>
			normalizeParameterSnapshot({ model: {}, generation: { toString: 7 }, libraries: {} }, config)
		).toThrow(/unknown generation key "toString"/)
	})

	it('rejects prototype-named model keys as unknown instead of reading inherited configs', () => {
		const config = rackConfig()
		expect(() =>
			normalizeParameterSnapshot(
				{ model: { constructor: 5 }, generation: {}, libraries: {} },
				config
			)
		).toThrow(/unsafe model key "constructor"|unknown model parameter "constructor"/)
	})
})

describe('parameter-files Exponential bounds (round-1 regression)', () => {
	it('validates generation grain against the Exponential<20> range 0.05..20', () => {
		const config = rackConfig()
		for (const bad of [0, -1, 0.04, 21, 1000])
			expect(() =>
				normalizeParameterSnapshot({ model: {}, generation: { grain: bad }, libraries: {} }, config)
			).toThrow(/generation\.grain/)
		for (const good of [0.05, 0.25, 1, 20])
			expect(
				normalizeParameterSnapshot(
					{ model: {}, generation: { grain: good }, libraries: {} },
					config
				).generation
			).toEqual({ grain: good })
	})

	it('validates model Exponential parameters against their declared range', () => {
		const config: ParametersConfig = {
			Scale: { default: 1, type: 'Exponential', args: [10] },
		}
		expect(
			normalizeParameterSnapshot({ model: { Scale: 0.1 }, generation: {}, libraries: {} }, config)
				.model
		).toEqual({ Scale: 0.1 })
		for (const bad of [0, -2, 0.09, 11])
			expect(() =>
				normalizeParameterSnapshot({ model: { Scale: bad }, generation: {}, libraries: {} }, config)
			).toThrow(/Scale/)
	})
})

describe('parameter-files units (round-1 regression)', () => {
	const unitConfig: ParametersConfig = {
		'Rod diameter': { default: 18, type: 'Decimal', args: [10, 30], unit: 'mm' },
		'Show rods': { default: false, type: 'boolean', args: [] },
	}
	const normalizeModel = (value: unknown, config: ParametersConfig = unitConfig) =>
		normalizeParameterSnapshot(
			{ model: { 'Rod diameter': value }, generation: {}, libraries: {} },
			config
		)

	it('accepts bare numbers and matching unit-qualified values (normalized to bare)', () => {
		expect(normalizeModel(19).model).toEqual({ 'Rod diameter': 19 })
		expect(normalizeModel({ value: 19, unit: 'mm' }).model).toEqual({ 'Rod diameter': 19 })
	})

	it('rejects mismatched units, units where none is declared, malformed and string units', () => {
		expect(() => normalizeModel({ value: 19, unit: 'cm' })).toThrow(/unit mismatch.*mm/)
		expect(() => normalizeModel({ value: 19, unit: 'mm', extra: 1 })).toThrow(/unit-qualified/)
		expect(() => normalizeModel('19mm')).toThrow(/unit/)
		expect(() => normalizeModel({ value: 19 })).toThrow(/Rod diameter/)
		// No declared unit: any unit annotation mismatches.
		expect(() => normalizeModel({ value: 19, unit: 'mm' }, rackConfig())).toThrow(/unit/)
		// Generation keys declare no unit.
		expect(() =>
			normalizeParameterSnapshot(
				{ model: {}, generation: { grain: { value: 0.25, unit: 'mm' } }, libraries: {} },
				unitConfig
			)
		).toThrow(/generation\.grain.*unit/)
	})
})

describe('parameter-files library validation (round-1 regression)', () => {
	const libraryConfig = {
		'gear-lib': {
			'Tooth count': { default: 12, type: 'Integer', args: [1, 100] } as ParametersConfig[string],
		},
	}

	it('rejects an explicit null libraries bucket (YAML `libraries:` and JSON null)', () => {
		for (const text of [
			'version: 1\nlibraries: null\n',
			'version: 1\nlibraries:\n',
			'{"version":1,"libraries":null}',
		]) {
			const path = text.startsWith('{') ? 'rack.json' : 'rack.yaml'
			expect(() => decodeParameterDocument(parseParameterDocumentText(text, path), path)).toThrow(
				new RegExp(`${path.replace('.', '\\.')}.*libraries`)
			)
		}
	})

	it('validates library buckets against a supplied per-package config', () => {
		const config = rackConfig()
		const ok = normalizeParameterSnapshot(
			{
				model: { 'Rod diameter': 19 },
				generation: {},
				libraries: { 'gear-lib': { 'Tooth count': 12 } },
			},
			config,
			{ libraryConfig }
		)
		expect(ok.libraries).toEqual({ 'gear-lib': { 'Tooth count': 12 } })
		expect(() =>
			normalizeParameterSnapshot(
				{ model: {}, generation: {}, libraries: { 'gear-lib': { 'Tooth count': 'many' } } },
				config,
				{ libraryConfig }
			)
		).toThrow(/libraries\.gear-lib\.Tooth count/)
		expect(() =>
			normalizeParameterSnapshot(
				{ model: {}, generation: {}, libraries: { 'gear-lib': { Nope: 1 } } },
				config,
				{ libraryConfig }
			)
		).toThrow(/unknown library parameter "Nope"/)
		expect(() =>
			normalizeParameterSnapshot(
				{ model: {}, generation: {}, libraries: { 'other-lib': { 'Tooth count': 12 } } },
				config,
				{ libraryConfig }
			)
		).toThrow(/unknown library "other-lib"/)
	})

	it('rejects an unknown library package even when its bucket is empty', () => {
		const config = rackConfig()
		expect(() =>
			normalizeParameterSnapshot(
				{ model: {}, generation: {}, libraries: { 'typo-lib': {} } },
				config,
				{ libraryConfig }
			)
		).toThrow(/unknown library "typo-lib"/)
		// A declared package with an empty bucket still normalizes normally.
		const ok = normalizeParameterSnapshot(
			{ model: {}, generation: {}, libraries: { 'gear-lib': {} } },
			config,
			{ libraryConfig }
		)
		expect(ok.libraries).toEqual({ 'gear-lib': {} })
	})
})

describe('parameter-files YAML sequences (configuration-presets regression)', () => {
	it('decodes block and flow sequences as plain arrays instead of crashing in the map walk', () => {
		const block = decodeParameterDocument(
			parseParameterDocumentText(
				'version: 1\nmodel:\n  Rod diameter:\n    - 10\n    - 20\n',
				'rack.yaml'
			),
			'rack.yaml'
		)
		expect(block.model['Rod diameter']).toEqual([10, 20])
		const flow = decodeParameterDocument(
			parseParameterDocumentText('version: 1\nmodel:\n  Rod diameter: [10, 20]\n', 'rack.yaml'),
			'rack.yaml'
		)
		expect(flow.model['Rod diameter']).toEqual([10, 20])
	})
})

describe('parameter-files nested model paths and leaf-wise layering', () => {
	const config: ParametersConfig = {
		x: { default: 1, type: 'Decimal', args: [0, 10] },
		y: { default: 2, type: 'Decimal', args: [0, 10] },
		'target.x': { default: 3, type: 'Decimal', args: [0, 10] },
		'target.y': { default: 4, type: 'Decimal', args: [0, 10] },
	}

	it('normalizes nested documents and merges layers per leaf with dotted sources', () => {
		const normalized = normalizeParameterSnapshot(
			{ model: { x: 5, target: { x: 9 } }, generation: {}, libraries: {} },
			config
		)
		expect(normalized.model).toEqual({ x: 5, target: { x: 9 } })
		const entries: ParameterFileEntry[] = [
			{ values: { x: 1, target: { x: 2, y: 3 } }, source: 'project' },
			{ values: { target: { x: 7 } }, source: 'params-file:rack.yaml' },
		]
		const resolved = resolveParameterLayers(entries)
		expect(resolved.values).toEqual({ x: 1, 'target.x': 7, 'target.y': 3 })
		expect(resolved.sources).toEqual({
			x: 'project',
			'target.x': 'params-file:rack.yaml',
			'target.y': 'project',
		})
		expect(resolveParameterSources(entries)).toEqual({
			x: { value: 1, source: 'project' },
			'target.x': { value: 7, source: 'params-file:rack.yaml' },
			'target.y': { value: 3, source: 'project' },
		})
	})

	it('rejects literal dotted keys in documents and layers before flattening them', () => {
		const yaml = 'version: 1\nmodel:\n  board:\n    length: 60\n    width: 40\n  board.length: 70\n'
		expect(() =>
			decodeParameterDocument(parseParameterDocumentText(yaml, 'nested.yaml'), 'nested.yaml')
		).toThrow(/nested\.yaml.*unsafe model key "board\.length"/)
		expect(() =>
			resolveParameterLayers([
				{
					values: { board: { length: 60, width: 40 }, 'board.length': 70 },
					source: 'params-file:nested.yaml',
				},
			])
		).toThrow(/board\.length/)
	})

	it('independent x and target.x round-trip nested YAML/JSON without collisions', () => {
		const snapshot: ParameterSnapshot = {
			model: { x: 2, target: { x: 9 } },
			generation: {},
			libraries: {},
		}
		for (const format of ['yaml', 'json'] as const) {
			const text = encodeParameterDocument(snapshot, format)
			const decoded = decodeParameterDocument(
				parseParameterDocumentText(text, format === 'yaml' ? 'p.yaml' : 'p.json'),
				format === 'yaml' ? 'p.yaml' : 'p.json'
			)
			expect(normalizeParameterSnapshot(decoded, config)).toEqual(snapshot)
		}
	})
})
