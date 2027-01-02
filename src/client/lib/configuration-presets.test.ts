import { globalAddressKey } from '@tsculpt'
import { describe, expect, it } from 'vitest'
import {
	applyPresetNamesToStore,
	decodeStorePresets,
	encodeStorePreset,
	loadLastUsedParameters,
	loadPresetLocks,
	resetStoreParameters,
	saveLastUsedParameters,
	savePresetLocks,
	storeKeyForFieldId,
} from './configuration-presets'

const grainKey = globalAddressKey({ module: 'tsculpt/generation', path: ['grain'] })

const defaults = () => ({
	'model:clearance': 0.2,
	'model:partSize': 20,
	[grainKey]: 0.5,
})

const store = () => ({
	...defaults(),
	'model:materialDensity': 1.2,
	[grainKey]: 0.25,
})

const memoryStorage = () => {
	const map = new Map<string, string>()
	return {
		getItem: (key: string) => map.get(key) ?? null,
		setItem: (key: string, value: string) => {
			map.set(key, value)
		},
	}
}

describe('viewer presets with structured globals', () => {
	it('saves and reloads current model and structured globals', () => {
		const text = encodeStorePreset(store(), 'mine', 'yaml')
		expect(text).toContain('mine:')
		expect(text).toContain('grain: 0.25')
		const doc = decodeStorePresets(text, 'mine.yaml')
		expect(doc.presets.mine?.model).toEqual({ clearance: 0.2, partSize: 20, materialDensity: 1.2 })
		expect(doc.presets.mine?.globals).toEqual({ 'tsculpt/generation': { grain: 0.25 } })
		const modelOnly = decodeStorePresets(encodeStorePreset(store(), 'm', 'json', 'model'), 'm.json')
		expect(modelOnly.presets.m?.globals).toBeUndefined()
		const globalsOnly = decodeStorePresets(
			encodeStorePreset(store(), 'g', 'json', 'globals'),
			'g.json'
		)
		expect(globalsOnly.presets.g?.model).toBeUndefined()
		expect(globalsOnly.presets.g?.globals).toEqual({
			'tsculpt/generation': { grain: 0.25 },
		})
	})

	it('applies a preset with locked global address, reporting structured skip', () => {
		const result = applyPresetNamesToStore(
			store(),
			{
				version: 2,
				presets: {
					base: {
						model: { clearance: 0.4 },
						globals: { 'tsculpt/generation': { grain: 0.1 } },
					},
				},
			},
			['base'],
			{ locks: [grainKey] }
		)
		expect(result.store['model:clearance']).toBe(0.4)
		expect(result.store[grainKey]).toBe(0.25)
		expect(result.skipped).toEqual([
			expect.objectContaining({
				address: { scope: 'global', module: 'tsculpt/generation', path: ['grain'] },
				attemptedValue: 0.1,
				keptValue: 0.25,
			}),
		])
	})

	it('persists locks as structured objects', () => {
		const storage = memoryStorage()
		savePresetLocks(storage, 'file.ts', [grainKey, 'model:clearance'])
		expect(loadPresetLocks(storage, 'file.ts')).toEqual([
			{ scope: 'global', module: 'tsculpt/generation', path: ['grain'] },
			{ scope: 'model', path: ['clearance'] },
		])
	})

	it('resets a global field to its default and preserves other modules', () => {
		const result = resetStoreParameters(store(), grainKey, defaults())
		expect(result[grainKey]).toBe(0.5)
		expect(result['model:materialDensity']).toBe(1.2)
	})

	it('scopes last-used state by file, version and known modules', () => {
		const storage = memoryStorage()
		saveLastUsedParameters(storage, 'file.ts', 1, store())
		expect(loadLastUsedParameters(storage, 'file.ts', 1)).toEqual({
			model: { clearance: 0.2, partSize: 20, materialDensity: 1.2 },
			globals: { 'tsculpt/generation': { grain: 0.25 } },
		})
		expect(loadLastUsedParameters(storage, 'other.ts', 1)).toBeUndefined()
		expect(
			loadLastUsedParameters(storage, 'file.ts', 1, {
				globalModules: [],
			})?.globals
		).toEqual({})
		expect(storeKeyForFieldId(grainKey)).toBe(grainKey)
	})
})
