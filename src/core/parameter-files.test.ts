import { describe, expect, it } from 'vitest'
import { globalsConfig } from './globals'
import { manufacturingGlobalsConfig } from './manufacturing'
import { registerGlobalParameters } from './module-globals'
import {
	PARAMETER_DOCUMENT_VERSION,
	decodeParameterDocument,
	encodeParameterDocument,
	formatParameterDocument,
	normalizeParameterSnapshot,
	parseParameterDocumentText,
	resolveParameterLayers,
} from './parameter-files'
import type { ParametersConfig } from './types/parameters'

const modelConfig: ParametersConfig = {
	width: { default: 20, type: 'Decimal', args: [10, 40], unit: 'mm', caption: 'Width' },
	enabled: { default: false, type: 'boolean', args: [] },
	target: { default: 1, type: 'Decimal', args: [0, 10] },
	'target.x': { default: 1, type: 'Decimal', args: [0, 10] },
}

const moduleConfigs = {
	'tsculpt/generation': globalsConfig,
	'tsculpt/manufacturing': manufacturingGlobalsConfig,
}

describe('parameter documents v2', () => {
	it('round-trips model and structured globals in YAML and JSON', () => {
		for (const format of ['yaml', 'json'] as const) {
			const snapshot = {
				model: { width: 25, enabled: true },
				globals: {
					'tsculpt/generation': { grain: 0.25 },
					'tsculpt/manufacturing': { printer: 'generic-fdm-220', xyShrinkage: 0.004 },
				},
			}
			const encoded = encodeParameterDocument(snapshot, format)
			const decoded = decodeParameterDocument(
				parseParameterDocumentText(encoded, `p.${format}`),
				`p.${format}`
			)
			expect(decoded.version).toBe(PARAMETER_DOCUMENT_VERSION)
			expect(normalizeParameterSnapshot(decoded, modelConfig, { moduleConfigs })).toEqual(snapshot)
		}
	})

	it('preserves partial documents and defaults', () => {
		const doc = decodeParameterDocument({ version: 2, model: { target: { x: 4 } } }, 'partial.yaml')
		expect(doc.globals).toEqual({})
		const normalized = normalizeParameterSnapshot(doc, modelConfig, { moduleConfigs })
		expect(normalized).toEqual({ model: { target: { x: 4 } }, globals: {} })
	})

	it('rejects version 1 and legacy generation/libraries/lib keys atomically', () => {
		expect(() =>
			decodeParameterDocument(
				parseParameterDocumentText('version: 1\nmodel:\n  width: 20\n', 'old.yaml'),
				'old.yaml'
			)
		).toThrow(/incompatible version 1.*expected version 2/)
		expect(() =>
			normalizeParameterSnapshot({ model: {}, generation: { grain: 0.5 } } as never, modelConfig, {
				moduleConfigs,
			})
		).toThrow(/version 1 parameter buckets.*globals/)
		expect(() =>
			decodeParameterDocument(
				{ version: 2, model: {}, libraries: { 'gear-lib': { width: 2 } } },
				'legacy.json'
			)
		).toThrow(/removed version 1 parameter buckets.*"libraries".*version 2 "globals"/)
		expect(() =>
			normalizeParameterSnapshot(
				{ model: { 'lib:pkg:width': 2 }, globals: {} } as never,
				modelConfig,
				{ moduleConfigs }
			)
		).toThrow(/removed encoded parameter key/)
		expect(() =>
			normalizeParameterSnapshot(
				{ model: {}, globals: { 'lib:pkg:width': { width: 2 } } } as never,
				modelConfig,
				{ moduleConfigs }
			)
		).toThrow(/removed encoded library module "lib:pkg:width".*module "pkg"/)
	})

	it('rejects unknown model/global fields, unsafe keys, duplicate and non-finite values with paths', () => {
		const normalize = (snapshot: any, config = modelConfig) =>
			normalizeParameterSnapshot(snapshot, config, { path: 'doc.yaml', moduleConfigs })
		expect(() => normalize({ model: { 'X position': 3 }, globals: {} })).toThrow(
			/doc\.yaml.*unknown model parameter/
		)
		expect(() => normalize({ model: { width: 5 }, globals: {} })).toThrow(
			/doc\.yaml.*below the declared minimum/
		)
		expect(() => normalize({ model: { width: { value: 20, unit: 'cm' } }, globals: {} })).toThrow(
			/doc\.yaml.*unit mismatch/
		)
		expect(() => normalize({ model: {}, globals: { 'tsculpt/generation': { nope: 1 } } })).toThrow(
			/unknown global field "nope"/
		)
		expect(() =>
			normalize({ model: {}, globals: { 'tsculpt/manufacturing': { material: 'unobtainium' } } })
		).toThrow(/must be one of/)
		expect(() =>
			normalize({ model: { width: Number.POSITIVE_INFINITY } as never, globals: {} })
		).toThrow(/non-finite/)
		expect(() =>
			parseParameterDocumentText('version: 2\nmodel:\n  width: 20\n  width: 25\n', 'dup.yaml')
		).toThrow(/duplicate|unique|width/i)
		expect(() =>
			decodeParameterDocument(
				JSON.parse('{"version":2,"model":{"__proto__":1},"globals":{}}'),
				'proto.yaml'
			)
		).toThrow(/unsafe (model )?key/)
	})

	it('accepts unit-qualified values only when unit matches and normalizes to bare numbers', () => {
		const normalized = normalizeParameterSnapshot(
			{ model: { width: { value: 22, unit: 'mm' } }, globals: {} },
			modelConfig,
			{ moduleConfigs }
		)
		expect(normalized.model).toEqual({ width: 22 })
	})

	it('layers leaf-wise by declaration defaults, project, profile, document and inline order', () => {
		const resolved = resolveParameterLayers([
			{ values: { width: 20, target: { x: 1, y: 2 } }, source: 'declaration defaults' },
			{ values: { width: 21, target: { x: 3 } }, source: 'params-file:p.yaml' },
		])
		expect(resolved.values).toEqual({ width: 21, 'target.x': 3, 'target.y': 2 })
		expect(resolved.sources?.width).toBe('params-file:p.yaml')
	})

	it('reports removed representations with actionable replacements', () => {
		expect(() =>
			decodeParameterDocument({ version: 1, model: {}, generation: {}, libraries: {} }, 'old.yaml')
		).toThrow(/removed version 1 parameter buckets.*"generation"\/"libraries".*version 2 "globals"/)
		expect(() =>
			normalizeParameterSnapshot(
				{
					model: {},
					globals: { 'tsculpt/manufacturing': { 'Input allowance per side': 0.2 } },
				} as never,
				modelConfig,
				{ path: 'caption.yaml', moduleConfigs }
			)
		).toThrow(
			/caption\.yaml.*legacy caption-keyed global field "Input allowance per side".*identifier "inputAllowancePerSide".*globals\.tsculpt\/manufacturing\.inputAllowancePerSide/
		)
		expect(() =>
			decodeParameterDocument(
				{ version: 2, model: {}, globals: { 'lib:gear-lib': { toothCount: 12 } } },
				'lib.yaml'
			)
		).toThrow(/removed encoded library module "lib:gear-lib".*module "gear-lib"/)
	})

	it('does not fall back to process registry when explicit moduleConfigs omit a module', () => {
		registerGlobalParameters(
			'entry-local-test',
			{ width: 10 },
			{ fields: { width: { default: 10, type: 'Decimal', args: [1, 20] } } }
		)
		expect(() =>
			normalizeParameterSnapshot(
				{ model: {}, globals: { 'entry-local-test': { width: 12 } } },
				modelConfig,
				{ path: 'entry.yaml', moduleConfigs: {} }
			)
		).toThrow(/entry\.yaml.*unknown global module "entry-local-test"/)
		expect(
			normalizeParameterSnapshot(
				{ model: {}, globals: { 'entry-local-test': { width: 12 } } },
				modelConfig,
				{ path: 'entry.yaml' }
			).globals
		).toEqual({ 'entry-local-test': { width: 12 } })
	})

	it('formats preset/document consistently', () => {
		const text = formatParameterDocument(
			{ version: 2, model: { width: 20 }, globals: { 'tsculpt/generation': { grain: 0.5 } } },
			'json'
		)
		const parsed = JSON.parse(text)
		expect(parsed.version).toBe(2)
		expect(parsed.globals['tsculpt/generation'].grain).toBe(0.5)
	})
})
