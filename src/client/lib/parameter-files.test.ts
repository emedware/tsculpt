import { globalAddressKey, globalsConfig, manufacturingGlobalsConfig } from '@tsculpt'
import { describe, expect, it } from 'vitest'
import { decodeStoreParameters, encodeStoreParameters, snapshotFromStore } from './parameter-files'

const grainKey = globalAddressKey({ module: 'tsculpt/generation', path: ['grain'] })
const materialKey = globalAddressKey({ module: 'tsculpt/manufacturing', path: ['material'] })

const store = {
	'model:rodDiameter': 19,
	'model:showRods': true,
	[grainKey]: 0.25,
	[materialKey]: 'pla',
}

const modelConfig = {
	rodDiameter: { default: 18, type: 'Decimal' as const, args: [10, 30] },
	showRods: { default: false, type: 'boolean' as const, args: [] },
}
const moduleConfigs = {
	'tsculpt/generation': globalsConfig,
	'tsculpt/manufacturing': manufacturingGlobalsConfig,
}

describe('viewer parameter files v2', () => {
	it('round-trips model and structured globals through YAML and JSON', () => {
		for (const [format, file] of [
			['yaml', 'rack.yaml'],
			['json', 'rack.json'],
		] as const) {
			const text = encodeStoreParameters(store, format, 'full')
			const loaded = decodeStoreParameters(
				text,
				file,
				{},
				{
					modelConfig,
					moduleConfigs,
				}
			)
			expect(loaded).toEqual(store)
		}
		expect(snapshotFromStore(store)).toEqual({
			model: { rodDiameter: 19, showRods: true },
			globals: {
				'tsculpt/generation': { grain: 0.25 },
				'tsculpt/manufacturing': { material: 'pla' },
			},
		})
	})

	it('partial model/globals loads leave other buckets intact', () => {
		const modelOnly = encodeStoreParameters({ 'model:rodDiameter': 20 }, 'yaml', 'model')
		const loadedModel = decodeStoreParameters(modelOnly, 'model.yaml', store, 'model', {
			modelConfig,
			moduleConfigs,
		})
		expect(loadedModel['model:rodDiameter']).toBe(20)
		expect(loadedModel[grainKey]).toBe(0.25)
		expect(loadedModel[materialKey]).toBe('pla')

		const globalsOnly = encodeStoreParameters({ [grainKey]: 0.5 }, 'yaml', 'globals')
		const loadedGlobals = decodeStoreParameters(globalsOnly, 'globals.yaml', store, 'globals', {
			modelConfig,
			moduleConfigs,
		})
		expect(loadedGlobals[grainKey]).toBe(0.5)
		expect(loadedGlobals['model:rodDiameter']).toBe(19)
	})

	it('rejects legacy version-1/lib inputs atomically', () => {
		const prior = { ...store }
		expect(() =>
			decodeStoreParameters('version: 1\nmodel:\n  rodDiameter: 19\n', 'old.yaml', prior)
		).toThrow(/old\.yaml.*incompatible version/)
		expect(prior).toEqual(store)
		expect(() =>
			decodeStoreParameters(
				'version: 2\nmodel:\n  rodDiameter: 19\n  rodDiameter: 20\n',
				'dup.yaml',
				prior
			)
		).toThrow(/dup\.yaml/)
		expect(prior).toEqual(store)
	})

	it('rejects unknown fields, wrong types, bounds and unknown modules', () => {
		const bad = [
			'version: 2\nmodel:\n  bogus: 1\n',
			"version: 2\nmodel:\n  rodDiameter: 'wide'\n",
			'version: 2\nmodel:\n  rodDiameter: 5\n',
			'version: 2\nglobals:\n  tsclupt/generation:\n    grain: 0.5\n',
			'version: 2\nglobals:\n  tsculpt/generation:\n    grain: 1000\n',
		]
		for (const document of bad) {
			const prior = { ...store }
			expect(() =>
				decodeStoreParameters(document, 'rack.yaml', prior, {
					modelConfig,
					moduleConfigs,
				})
			).toThrow(/rack\.yaml/)
			expect(prior).toEqual(store)
		}
	})

	it('accepts an empty globals bucket for a known module', () => {
		const loaded = decodeStoreParameters(
			'version: 2\nglobals:\n  tsclupt/manufacturing: {}\n'.replace('tsclupt', 'tsculpt'),
			'x.yaml',
			{},
			{ moduleConfigs }
		)
		expect(loaded).toEqual({})
	})
})
