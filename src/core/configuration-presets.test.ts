import { describe, expect, it } from 'vitest'
import {
	applyResolvedPreset,
	compareParameterSnapshots,
	composeParameterPresets,
	createLastUsedParameterState,
	decodeParameterPresetDocument,
	encodeParameterPresetDocument,
	expandParameterPresetAxes,
	flattenParameterSnapshot,
	globalFieldAddress,
	modelFieldAddress,
	parameterFieldAddressKey,
	parameterPresetMap,
	parameterSnapshotStableId,
	parseParameterPresetDocumentText,
	removeParameterLayer,
	resetParameterSnapshot,
	resolveParameterLayersWithoutSource,
	resolveParameterPreset,
	restoreLastUsedParameterState,
} from './configuration-presets'
import {
	type ParameterFileEntry,
	type ParameterSnapshot,
	resolveParameterLayers,
} from './parameter-files'
import type { ParametersConfig } from './types/parameters'

const presets = {
	base: {
		model: { clearance: 0.2, materialDensity: 1.0, partSize: 20 },
	},
	pla: {
		parents: ['base'],
		model: { clearance: 0.5, materialDensity: 1.24 },
		globals: { 'gear-lib': { toothCount: 12 } },
	},
	abs: {
		parents: ['base'],
		model: { materialDensity: 1.05 },
	},
}

const snapshot = (model: Record<string, unknown> = {}): ParameterSnapshot => ({
	model,
	globals: {},
})

const lock = (id: string) => id

describe('configuration-presets composition', () => {
	it('applies presets with locked fields skipped and structured globals kept independent', () => {
		const current = snapshot({ clearance: 0.2, materialDensity: 1.0, partSize: 20 })
		const resolved = resolveParameterPreset('pla', presets)
		const applied = applyResolvedPreset(current, resolved, [lock('model:clearance')])
		expect(applied.snapshot.model).toEqual({
			clearance: 0.2,
			materialDensity: 1.24,
			partSize: 20,
		})
		expect(applied.skipped).toEqual([
			expect.objectContaining({
				id: 'model:clearance',
				address: { scope: 'model', path: ['clearance'] },
				label: 'clearance',
				attemptedValue: 0.5,
				keptValue: 0.2,
				preset: 'pla',
				reason: 'locked',
			}),
		])
		expect(applied.applied).toContain('model:materialDensity')
		expect(applied.snapshot.globals).toEqual({ 'gear-lib': { toothCount: 12 } })
	})

	it('expands parents first, retains provenance, and detects cycles/unknowns', () => {
		const resolved = resolveParameterPreset('pla', presets)
		expect(resolved.chain).toEqual(['base', 'pla'])
		expect(resolved.snapshot.model).toEqual({
			clearance: 0.5,
			materialDensity: 1.24,
			partSize: 20,
		})
		expect(resolved.provenance['model:clearance']).toBe('pla')
		expect(resolved.provenance['model:partSize']).toBe('base')
		expect(
			resolved.provenance[parameterFieldAddressKey(globalFieldAddress('gear-lib', 'toothCount'))]
		).toBe('pla')
		expect(() =>
			resolveParameterPreset('a', { a: { parents: ['b'] }, b: { parents: ['a'] } })
		).toThrow(/cyclic preset inheritance: a -> b -> a/i)
		expect(() => resolveParameterPreset('nope', presets)).toThrow(/unknown preset "nope"/)
		expect(() => resolveParameterPreset('x', { x: { parents: ['ghost'] } })).toThrow(
			/unknown preset "ghost"/
		)
	})

	it('composes ordered presets and reports structured lock skips', () => {
		const composed = composeParameterPresets(['pla', 'abs'], presets, {
			locks: ['clearance'],
		})
		expect(composed.snapshot.model).toEqual({ materialDensity: 1.05, partSize: 20 })
		expect(composed.skipped.map((s) => s.id)).toEqual(['model:clearance'])
		expect(composed.provenance['model:materialDensity']).toBe('abs')
	})

	it('locks a global leaf by structured address without affecting same-named fields in another module', () => {
		const resolved = composeParameterPresets(
			['multi'],
			{
				multi: {
					globals: {
						'pkg/a': { width: 12 },
						'pkg/b': { width: 30 },
					},
				},
			},
			{ locks: [globalFieldAddress('pkg/a', 'width')] }
		)
		expect(resolved.snapshot.globals).toEqual({ 'pkg/b': { width: 30 } })
		expect(resolved.skipped).toEqual([
			expect.objectContaining({
				address: { scope: 'global', module: 'pkg/a', path: ['width'] },
				attemptedValue: 12,
			}),
		])
		const applied = applyResolvedPreset(
			{ model: {}, globals: { 'pkg/a': { width: 5 }, 'pkg/b': { width: 1 } } },
			resolved,
			[globalFieldAddress('pkg/a', 'width')]
		)
		expect(applied.snapshot.globals).toEqual({ 'pkg/a': { width: 5 }, 'pkg/b': { width: 30 } })
	})

	it('merges nested model presets per leaf and rejects literal dotted keys', () => {
		const resolved = composeParameterPresets(
			['position'],
			{ position: { model: { x: 4, target: { x: 7, y: 8 } } } },
			{ locks: ['model:target.x'] }
		)
		expect(resolved.snapshot.model).toEqual({ x: 4, target: { y: 8 } })
		expect(resolved.skipped[0]).toEqual(
			expect.objectContaining({ id: 'model:target.x', attemptedValue: 7 })
		)
		expect(() => composeParameterPresets(['p'], { p: { model: { 'target.x': 7 } } })).toThrow(
			/target\.x/
		)
	})
})

describe('configuration-presets compare/reset', () => {
	const config: ParametersConfig = {
		clearance: { default: 0.2, type: 'Decimal', args: [0, 1], unit: 'mm' },
		materialDensity: { default: 1, type: 'Decimal', args: [0.5, 5] },
	}

	it('reports structured changes with units', () => {
		const before = snapshot({ clearance: 0.2, materialDensity: 1 })
		const after = snapshot({ materialDensity: 1.24, clearance: 0.5 })
		const comparison = compareParameterSnapshots(before, after, { config })
		expect(comparison.equal).toBe(false)
		expect(comparison.changes).toEqual([
			expect.objectContaining({
				address: { scope: 'model', path: ['clearance'] },
				id: 'model:clearance',
				before: 0.2,
				after: 0.5,
				unit: 'mm',
			}),
			expect.objectContaining({
				address: { scope: 'model', path: ['materialDensity'] },
				id: 'model:materialDensity',
				before: 1,
				after: 1.24,
			}),
		])
		expect(
			compareParameterSnapshots(after, snapshot({ clearance: 0.5, materialDensity: 1.24 }), {
				config,
			}).equal
		).toBe(true)
		expect(parameterSnapshotStableId(before, { config })).toBe(
			parameterSnapshotStableId(snapshot({ materialDensity: 1, clearance: 0.2 }), { config })
		)
	})

	it('flattens model and module globals under structured ids', () => {
		expect(
			flattenParameterSnapshot({
				model: { clearance: 0.2 },
				globals: { 'pkg/a': { width: 12 }, 'pkg/b': { width: 30 } },
			})
		).toEqual({
			'model:clearance': 0.2,
			[parameterFieldAddressKey(globalFieldAddress('pkg/a', 'width'))]: 12,
			[parameterFieldAddressKey(globalFieldAddress('pkg/b', 'width'))]: 30,
		})
	})

	it('resets field, module bucket, globals bucket and all', () => {
		const base = (): ParameterSnapshot => ({
			model: { clearance: 0.5, materialDensity: 1.24 },
			globals: { 'pkg/a': { width: 12 }, 'pkg/b': { width: 30 } },
		})
		expect(resetParameterSnapshot(base(), 'model:clearance').model).toEqual({
			materialDensity: 1.24,
		})
		const globalReset = resetParameterSnapshot(base(), globalFieldAddress('pkg/a', 'width'))
		expect(globalReset.globals).toEqual({ 'pkg/b': { width: 30 } })
		expect(
			resetParameterSnapshot(base(), { kind: 'bucket', bucket: 'globals', module: 'pkg/a' }).globals
		).toEqual({
			'pkg/b': { width: 30 },
		})
		expect(resetParameterSnapshot(base(), 'all')).toEqual({ model: {}, globals: {} })
	})

	it('removes selected override layer revealing lower layers', () => {
		const entries: ParameterFileEntry[] = [
			{ values: { clearance: 0.2 }, source: 'declaration defaults' },
			{ values: { clearance: 0.5, materialDensity: 1.24 }, source: 'preset:pla' },
		]
		expect(removeParameterLayer(entries, 'preset:pla')).toEqual([
			{ values: { clearance: 0.2 }, source: 'declaration defaults' },
		])
		expect(resolveParameterLayersWithoutSource(entries, 'preset:pla').values).toEqual({
			clearance: 0.2,
		})
		expect(resolveParameterLayers(entries).values).toEqual({
			clearance: 0.5,
			materialDensity: 1.24,
		})
	})
})

describe('configuration-presets last-used/document', () => {
	const snap = snapshot({ clearance: 0.5 })
	it('restores only same file/version', () => {
		const state = createLastUsedParameterState('a.ts', 1, snap)
		expect(restoreLastUsedParameterState(state, 'a.ts', 1)).toEqual(snap)
		expect(restoreLastUsedParameterState(state, 'b.ts', 1)).toBeUndefined()
		expect(restoreLastUsedParameterState(state, 'a.ts', 2)).toBeUndefined()
		expect(restoreLastUsedParameterState({ version: 99 }, 'a.ts', 1)).toBeUndefined()
	})

	const doc = {
		version: 2 as const,
		presets: {
			base: { model: { clearance: 0.2 } },
			small: { parents: ['base'], model: { partSize: 12 } },
			large: { parents: ['base'], model: { partSize: 32 } },
			pla: { parents: ['base'], model: { materialDensity: 1.24 } },
			abs: { parents: ['base'], model: { materialDensity: 1.05 } },
		},
		axes: { size: ['small', 'large'], material: ['pla', 'abs'] },
		exports: ['pin', 'socket'],
		locks: [modelFieldAddress('clearance')],
	}

	it('round-trips version-2 presets with structured locks', () => {
		for (const format of ['yaml', 'json'] as const) {
			const text = encodeParameterPresetDocument(doc, format)
			expect(
				parseParameterPresetDocumentText(text, format === 'json' ? 'p.json' : 'p.yaml')
			).toEqual(doc)
		}
		expect(() => parseParameterPresetDocumentText('version: 1\npresets: {}\n', 'p.yaml')).toThrow(
			/incompatible version/i
		)
	})

	it('expands axes in order and composes global values', () => {
		const combinations = expandParameterPresetAxes(doc)
		expect(combinations.map((c) => c.name)).toEqual([
			'small-pla',
			'small-abs',
			'large-pla',
			'large-abs',
		])
		const resolved = composeParameterPresets(combinations[0]!.presetNames, parameterPresetMap(doc))
		expect(resolved.snapshot.model).toEqual({
			clearance: 0.2,
			partSize: 12,
			materialDensity: 1.24,
		})
	})

	it('rejects unknown keys and legacy lock strings', () => {
		expect(() => parseParameterPresetDocumentText('version: 2\nbogus: 1\n', 'p.yaml')).toThrow(
			/p\.yaml.*bogus/
		)
		expect(() =>
			parseParameterPresetDocumentText(
				'version: 2\npresets: {}\nlocks: ["libraries:gear-lib:Tooth count"]\n',
				'p.yaml'
			)
		).toThrow(/legacy colon-namespaced parameter id/)
		expect(() => decodeParameterPresetDocument({ version: 1, presets: {} }, 'p.yaml')).toThrow(
			/incompatible version/i
		)
	})
})
