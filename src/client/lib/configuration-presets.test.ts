import type { GenerationParameters, ParametersConfig } from '@tsculpt'
import { describe, expect, it } from 'vitest'
import {
	type PresetStorageLike,
	applyPresetNamesToStore,
	decodeStorePresets,
	encodeStorePreset,
	loadLastUsedParameters,
	loadPresetLocks,
	removeLastUsedParameters,
	resetStoreParameters,
	resolveNamedPresetForExport,
	saveLastUsedParameters,
	savePresetLocks,
} from './configuration-presets'

const modelConfig: ParametersConfig = {
	Clearance: { default: 0.2, type: 'Decimal', args: [0, 1], unit: 'mm' },
	'Material density': { default: 1, type: 'Decimal', args: [0.5, 5] },
	'Part size': { default: 20, type: 'Decimal', args: [8, 40] },
}

const store = (): GenerationParameters =>
	({
		'model:Clearance': 0.2,
		'model:Material density': 1,
		'model:Part size': 20,
		grain: 0.5,
	}) as unknown as GenerationParameters

const defaults = (): GenerationParameters => store()

function memoryStorage(initial: Record<string, string> = {}): PresetStorageLike & {
	data: Map<string, string>
} {
	const data = new Map(Object.entries(initial))
	return {
		data,
		getItem: (key) => data.get(key) ?? null,
		setItem: (key, value) => void data.set(key, value),
		removeItem: (key) => void data.delete(key),
	}
}

describe('viewer configuration presets (task 1.1 scenario at the store)', () => {
	it('material preset tries locked clearance + unlocked density: clearance kept and listed, density applied', () => {
		const doc = decodeStorePresets(
			[
				'version: 1',
				'presets:',
				'  base:',
				'    model:',
				'      Clearance: 0.5',
				'  pla:',
				'    parents: [base]',
				'    model:',
				'      Material density: 1.24',
				'',
			].join('\n'),
			'presets.yaml'
		)
		const result = applyPresetNamesToStore(store(), doc, ['pla'], {
			locks: ['model:Clearance'],
			modelConfig,
		})
		expect(result.store['model:Clearance']).toBe(0.2)
		expect(result.store['model:Material density']).toBe(1.24)
		expect(result.skipped).toEqual([
			expect.objectContaining({
				id: 'model:Clearance',
				attemptedValue: 0.5,
				keptValue: 0.2,
				reason: 'locked',
			}),
		])
		expect(result.comparison.changes).toEqual([
			{ id: 'model:Material density', label: 'Material density', before: 1, after: 1.24 },
		])
		expect(result.applied).toContain('model:Material density')
	})

	it('document-level locks block preset writes even without user locks', () => {
		const doc = decodeStorePresets(
			[
				'version: 1',
				'locks: [model:Clearance]',
				'presets:',
				'  pla:',
				'    model:',
				'      Clearance: 0.5',
				'      Material density: 1.24',
				'',
			].join('\n'),
			'presets.yaml'
		)
		const result = applyPresetNamesToStore(store(), doc, ['pla'], { modelConfig })
		expect(result.store['model:Clearance']).toBe(0.2)
		expect(result.store['model:Material density']).toBe(1.24)
		expect(result.skipped).toEqual([
			expect.objectContaining({
				id: 'model:Clearance',
				attemptedValue: 0.5,
				keptValue: 0.2,
			}),
		])
	})

	it('an invalid value for a locked field is skipped before validation (unlocked fields still apply)', () => {
		const doc = decodeStorePresets(
			[
				'version: 1',
				'presets:',
				'  pla:',
				'    model:',
				'      Clearance: 99',
				'      Material density: 1.24',
				'',
			].join('\n'),
			'presets.yaml'
		)
		// Clearance 99 exceeds its Decimal<0,1> range, but it is locked, so it
		// is skipped before normalization (like the CLI) and density applies.
		const result = applyPresetNamesToStore(store(), doc, ['pla'], {
			locks: ['model:Clearance'],
			modelConfig,
		})
		expect(result.store['model:Clearance']).toBe(0.2)
		expect(result.store['model:Material density']).toBe(1.24)
		expect(result.skipped).toEqual([
			expect.objectContaining({
				id: 'model:Clearance',
				attemptedValue: 99,
				keptValue: 0.2,
			}),
		])
	})

	it('invalid preset values reject atomically (no new store, prior untouched)', () => {
		const doc = decodeStorePresets(
			'version: 1\npresets:\n  bad:\n    model:\n      Material density: 99\n',
			'presets.yaml'
		)
		expect(() => applyPresetNamesToStore(store(), doc, ['bad'], { modelConfig })).toThrow(
			/preset:bad.*Material density/
		)
	})

	it('rejects a preset using a caption instead of the declared property path', () => {
		const doc = decodeStorePresets(
			['version: 1', 'presets:', '  renamed:', '    model:', '      Density (old): 1.24', ''].join(
				'\n'
			),
			'presets.yaml'
		)
		expect(() => applyPresetNamesToStore(store(), doc, ['renamed'], { modelConfig })).toThrow(
			/Density \(old\)/
		)
	})

	it('preserves nested last-used model leaves and reports nested locked kept values', () => {
		const nestedConfig: ParametersConfig = {
			x: { default: 1, type: 'Decimal', args: [0, 10] },
			'target.x': { default: 3, type: 'Decimal', args: [0, 10] },
			'target.y': { default: 4, type: 'Decimal', args: [0, 10] },
		}
		const nestedStore = {
			'model:x': 2,
			'model:target.x': 9,
			'model:target.y': 8,
		} as unknown as GenerationParameters
		const values = new Map<string, string>()
		const memory: PresetStorageLike = {
			getItem: (key) => values.get(key) ?? null,
			setItem: (key, value) => {
				values.set(key, value)
			},
		}
		saveLastUsedParameters(memory, 'nested.sculpt.ts', 1, nestedStore)
		const restored = loadLastUsedParameters(memory, 'nested.sculpt.ts', 1, {
			modelLabels: ['x', 'target.x', 'target.y'],
		})
		expect(restored?.model).toEqual({ x: 2, target: { x: 9, y: 8 } })

		const doc = decodeStorePresets(
			['version: 1', 'presets:', '  p:', '    model:', '      target:', '        x: 7', ''].join(
				'\n'
			),
			'presets.yaml'
		)
		const result = applyPresetNamesToStore(nestedStore, doc, ['p'], {
			modelConfig: nestedConfig,
			locks: ['model:target.x'],
		})
		expect(result.store['model:target.x']).toBe(9)
		expect(result.skipped).toEqual([
			expect.objectContaining({
				id: 'model:target.x',
				attemptedValue: 7,
				keptValue: 9,
				reason: 'locked',
			}),
		])
	})

	it('save current store as a named preset and reload it byte-for-byte at the document level', () => {
		const text = encodeStorePreset(store(), 'mine', 'yaml')
		expect(text).toContain('mine:')
		expect(text).toContain('Clearance: 0.2')
		expect(text).toContain('grain: 0.5')
		const doc = decodeStorePresets(text, 'mine.yaml')
		expect(doc.presets.mine?.model).toEqual({
			Clearance: 0.2,
			'Material density': 1,
			'Part size': 20,
		})
		// Bucket-scoped save keeps only that bucket.
		const modelOnly = decodeStorePresets(encodeStorePreset(store(), 'm', 'json', 'model'), 'm.json')
		expect(modelOnly.presets.m?.generation).toBeUndefined()
	})
})

describe('viewer preset reset (task 1.3)', () => {
	it('resetting a field after a preset restores its declaration default only', () => {
		const presetStore = {
			...store(),
			'model:Clearance': 0.5,
			'model:Material density': 1.24,
		} as GenerationParameters
		const fieldReset = resetStoreParameters(presetStore, 'model:Clearance', defaults())
		expect(fieldReset['model:Clearance']).toBe(0.2)
		expect(fieldReset['model:Material density']).toBe(1.24)
	})

	it('resetting the model bucket restores every model default but keeps generation', () => {
		const presetStore = {
			...store(),
			'model:Clearance': 0.5,
			grain: 0.25,
		} as GenerationParameters
		const reset = resetStoreParameters(presetStore, 'model', defaults())
		expect(reset['model:Clearance']).toBe(0.2)
		expect(reset['model:Material density']).toBe(1)
		expect(reset.grain).toBe(0.25)
	})
})

describe('viewer export preset selection', () => {
	const doc = decodeStorePresets(
		'version: 1\npresets:\n  big:\n    model:\n      Part size: 30\n',
		'presets.yaml'
	)

	it('keeps the current store when no preset is selected and applies a named preset otherwise', () => {
		const current = store()
		expect(resolveNamedPresetForExport(current, doc, '').store).toBe(current)
		const resolved = resolveNamedPresetForExport(current, doc, 'big', { modelConfig })
		expect(resolved.store['model:Part size']).toBe(30)
		expect(resolved.skipped).toEqual([])
	})

	it('reports missing preset documents and names instead of exporting silently', () => {
		expect(() => resolveNamedPresetForExport(store(), null, 'big')).toThrow(/no presets file/i)
		expect(() => resolveNamedPresetForExport(store(), doc, 'missing')).toThrow(/not found/i)
	})
})

describe('viewer last-used state scoping (task 1.3)', () => {
	it('restores only for the same file and schema version, filters unknown labels, forgets on remove', () => {
		const storage = memoryStorage()
		const custom = { ...store(), 'model:Material density': 1.24 } as GenerationParameters
		saveLastUsedParameters(storage, 'example/model.sculpt.ts', 1, custom)
		// Same file + version restores.
		expect(loadLastUsedParameters(storage, 'example/model.sculpt.ts', 1)?.model).toEqual({
			Clearance: 0.2,
			'Material density': 1.24,
			'Part size': 20,
		})
		// Other file or schema version restores nothing.
		expect(loadLastUsedParameters(storage, 'example/other.sculpt.ts', 1)).toBeUndefined()
		expect(loadLastUsedParameters(storage, 'example/model.sculpt.ts', 2)).toBeUndefined()
		// Known-shape filtering drops labels the file no longer declares.
		const filtered = loadLastUsedParameters(storage, 'example/model.sculpt.ts', 1, {
			modelLabels: ['Clearance'],
		})
		expect(filtered?.model).toEqual({ Clearance: 0.2 })
		// Removing forgets it.
		removeLastUsedParameters(storage, 'example/model.sculpt.ts', 1)
		expect(loadLastUsedParameters(storage, 'example/model.sculpt.ts', 1)).toBeUndefined()
	})

	it('corrupt stored payloads restore nothing instead of throwing', () => {
		const storage = memoryStorage()
		saveLastUsedParameters(storage, 'f.sculpt.ts', 1, store())
		for (const key of [...storage.data.keys()]) storage.data.set(key, '{not json')
		expect(loadLastUsedParameters(storage, 'f.sculpt.ts', 1)).toBeUndefined()
	})

	it('locks persist per file and corrupt lock data falls back to no locks', () => {
		const storage = memoryStorage()
		savePresetLocks(storage, 'example/model.sculpt.ts', ['model:Clearance', 'Clearance'])
		expect(loadPresetLocks(storage, 'example/model.sculpt.ts')).toEqual(['model:Clearance'])
		expect(loadPresetLocks(storage, 'example/other.sculpt.ts')).toEqual([])
		for (const key of [...storage.data.keys()]) storage.data.set(key, 'bogus')
		expect(loadPresetLocks(storage, 'example/model.sculpt.ts')).toEqual([])
	})
})
