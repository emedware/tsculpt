import { describe, expect, it } from 'vitest'
import {
	type ParameterBucket,
	applySnapshotToStore,
	decodeStoreParameters,
	encodeStoreParameters,
	snapshotFromStore,
} from './parameter-files'

const store = {
	'model:Rod diameter': 19,
	'model:Show rods': true,
	grain: 0.25,
	'lib:gear-lib:Tooth count': 12,
}

describe('viewer parameter files (add-parameter-files)', () => {
	it('full save/load round trip preserves inactive values and library namespaces', () => {
		const text = encodeStoreParameters(store, 'yaml', 'full')
		const loaded = decodeStoreParameters(text, 'rack.yaml', {})
		expect(loaded).toEqual(store)
		const snapshot = snapshotFromStore(store)
		expect(snapshot).toEqual({
			model: { 'Rod diameter': 19, 'Show rods': true },
			generation: { grain: 0.25 },
			libraries: { 'gear-lib': { 'Tooth count': 12 } },
		})
	})

	it('JSON equivalent decodes identically to YAML', () => {
		const yaml = encodeStoreParameters(store, 'yaml')
		const json = encodeStoreParameters(store, 'json')
		expect(decodeStoreParameters(json, 'rack.json', {})).toEqual(
			decodeStoreParameters(yaml, 'rack.yaml', {})
		)
	})

	it('partial bucket load leaves other buckets intact', () => {
		const partial = encodeStoreParameters(
			{ 'model:Rod diameter': 20 },
			'yaml',
			'model' as ParameterBucket
		)
		const loaded = decodeStoreParameters(partial, 'model.yaml', store, 'model')
		expect(loaded['model:Rod diameter']).toBe(20)
		expect(loaded['model:Show rods']).toBe(true)
		expect(loaded.grain).toBe(0.25)
		expect(loaded['lib:gear-lib:Tooth count']).toBe(12)
	})

	it('atomic load: a duplicate-key document retains prior settings', () => {
		const prior = { ...store }
		const bad = 'version: 1\nmodel:\n  Rod diameter: 19\n  Rod diameter: 20\n'
		expect(() => decodeStoreParameters(bad, 'rack.yaml', prior)).toThrow(/rack\.yaml/)
		expect(prior).toEqual(store)
	})

	it('encode/apply are inverses for the full bucket', () => {
		const snapshot = snapshotFromStore(store)
		expect(applySnapshotToStore({}, snapshot)).toEqual(store)
	})
})

describe('viewer semantic validation on load (round-1 regression)', () => {
	const modelConfig = {
		'Rod diameter': { default: 18, type: 'Decimal', args: [10, 30] },
		'Show rods': { default: false, type: 'boolean', args: [] },
	}
	const libraryConfig = {
		'gear-lib': {
			'Tooth count': { default: 12, type: 'Integer', args: [1, 100] },
		},
	}
	const loadOptions = { modelConfig, libraryConfig }

	it('rejects unknown model keys, wrong types and out-of-range values before applying', () => {
		for (const bad of [
			'version: 1\nmodel:\n  Bogus: 1\n',
			"version: 1\nmodel:\n  Rod diameter: 'wide'\n",
			'version: 1\nmodel:\n  Rod diameter: 5\n',
			'version: 1\nmodel:\n  Rod diameter: 35\n',
		]) {
			const prior = { ...store }
			expect(() => decodeStoreParameters(bad, 'rack.yaml', prior, 'full', loadOptions)).toThrow(
				/rack\.yaml/
			)
			expect(prior).toEqual(store)
		}
		expect(() =>
			decodeStoreParameters(
				'version: 1\nmodel:\n  Bogus: 1\n',
				'rack.yaml',
				{ ...store },
				'full',
				loadOptions
			)
		).toThrow(/Bogus/)
		expect(() =>
			decodeStoreParameters(
				"version: 1\nmodel:\n  Rod diameter: 'wide'\n",
				'rack.yaml',
				{ ...store },
				'full',
				loadOptions
			)
		).toThrow(/Rod diameter/)
	})

	it('rejects invalid generation values (unknown keys and Exponential grain bounds)', () => {
		for (const bad of [
			'version: 1\ngeneration:\n  Bogus: 1\n',
			'version: 1\ngeneration:\n  grain: 1000\n',
			'version: 1\ngeneration:\n  grain: 0\n',
			'version: 1\ngeneration:\n  grain: 0.01\n',
		])
			expect(() =>
				decodeStoreParameters(bad, 'rack.yaml', { ...store }, 'full', loadOptions)
			).toThrow(/rack\.yaml/)
		// Generation is validated even without explicit configs (legacy calls).
		expect(() =>
			decodeStoreParameters('version: 1\ngeneration:\n  grain: 1000\n', 'rack.yaml', { ...store })
		).toThrow(/grain/)
	})

	it('rejects unknown library packages/labels when a library config is supplied', () => {
		expect(() =>
			decodeStoreParameters(
				'version: 1\nlibraries:\n  gear-lib:\n    Nope: 1\n',
				'rack.yaml',
				{ ...store },
				'full',
				loadOptions
			)
		).toThrow(/Nope|rack\.yaml/)
		const ok = decodeStoreParameters(
			'version: 1\nlibraries:\n  gear-lib:\n    Tooth count: 20\n',
			'rack.yaml',
			{ ...store },
			'libraries',
			loadOptions
		)
		expect(ok['lib:gear-lib:Tooth count']).toBe(20)
		expect(ok['model:Rod diameter']).toBe(19)
	})

	it('accepts a valid full document through the options-object call form', () => {
		const text =
			'version: 1\nmodel:\n  Rod diameter: 21\n  Show rods: false\ngeneration:\n  grain: 0.25\nlibraries:\n  gear-lib:\n    Tooth count: 14\n'
		const loaded = decodeStoreParameters(
			text,
			'rack.yaml',
			{ ...store },
			{
				modelConfig,
				libraryConfig,
			}
		)
		expect(loaded).toEqual({
			'model:Rod diameter': 21,
			'model:Show rods': false,
			grain: 0.25,
			'lib:gear-lib:Tooth count': 14,
		})
	})

	it('partial generation load leaves model and library buckets intact', () => {
		const loaded = decodeStoreParameters(
			'version: 1\ngeneration:\n  grain: 0.5\n',
			'generation.yaml',
			{ ...store },
			'generation',
			loadOptions
		)
		expect(loaded.grain).toBe(0.5)
		expect(loaded['model:Rod diameter']).toBe(19)
		expect(loaded['lib:gear-lib:Tooth count']).toBe(12)
	})
})
