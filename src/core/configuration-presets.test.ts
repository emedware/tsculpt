import { describe, expect, it } from 'vitest'
import {
	type ParameterPresetDocument,
	applyResolvedPreset,
	compareParameterSnapshots,
	composeParameterPresets,
	createLastUsedParameterState,
	decodeParameterPresetDocument,
	encodeParameterPresetDocument,
	expandParameterPresetAxes,
	flattenParameterSnapshot,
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
		model: { Clearance: 0.2, 'Material density': 1.0, 'Part size': 20 },
	},
	pla: {
		parents: ['base'],
		model: { Clearance: 0.5, 'Material density': 1.24 },
		libraries: { 'gear-lib': { 'Tooth count': 12 } },
	},
	abs: {
		parents: ['base'],
		model: { 'Material density': 1.05 },
	},
}

const snapshot = (model: Record<string, unknown> = {}): ParameterSnapshot => ({
	model,
	generation: {},
	libraries: {},
})

describe('configuration-presets composition (task 1.1/1.2)', () => {
	it('material preset tries to change a locked clearance and an unlocked density: clearance stays with a visible skip, density updates', () => {
		const current = snapshot({ Clearance: 0.2, 'Material density': 1.0, 'Part size': 20 })
		const resolved = resolveParameterPreset('pla', presets)
		const applied = applyResolvedPreset(current, resolved, ['model:Clearance'])
		expect(applied.snapshot.model).toEqual({
			Clearance: 0.2,
			'Material density': 1.24,
			'Part size': 20,
		})
		expect(applied.skipped).toEqual([
			expect.objectContaining({
				id: 'model:Clearance',
				label: 'Clearance',
				attemptedValue: 0.5,
				keptValue: 0.2,
				preset: 'pla',
				reason: 'locked',
			}),
		])
		expect(applied.applied).toContain('model:Material density')
		expect(applied.applied).not.toContain('model:Clearance')
		// The library bucket of the preset composes too.
		expect(applied.snapshot.libraries).toEqual({ 'gear-lib': { 'Tooth count': 12 } })
	})

	it('expands parents first, retains per-key provenance, and child wins', () => {
		const resolved = resolveParameterPreset('pla', presets)
		expect(resolved.chain).toEqual(['base', 'pla'])
		expect(resolved.snapshot.model).toEqual({
			Clearance: 0.5,
			'Material density': 1.24,
			'Part size': 20,
		})
		expect(resolved.provenance['model:Clearance']).toBe('pla')
		expect(resolved.provenance['model:Part size']).toBe('base')
		expect(resolved.provenance['libraries:gear-lib:Tooth count']).toBe('pla')
	})

	it('ordered parents: later parent wins over earlier, child wins over both', () => {
		const input = {
			a: { model: { X: 1, Y: 1 } },
			b: { model: { X: 2 } },
			child: { parents: ['a', 'b'], model: { Y: 3 } },
		}
		const resolved = resolveParameterPreset('child', input)
		expect(resolved.snapshot.model).toEqual({ X: 2, Y: 3 })
		expect(resolved.chain).toEqual(['a', 'b', 'child'])
	})

	it('diamond inheritance is not a cycle and applies the shared parent once', () => {
		const input = {
			root: { model: { X: 1 } },
			left: { parents: ['root'], model: { L: 1 } },
			right: { parents: ['root'], model: { R: 1 } },
			top: { parents: ['left', 'right'] },
		}
		const resolved = resolveParameterPreset('top', input)
		expect(resolved.chain).toEqual(['root', 'left', 'right', 'top'])
		expect(resolved.snapshot.model).toEqual({ X: 1, L: 1, R: 1 })
	})

	it('detects cycles by active path and names the cycle', () => {
		const input = {
			a: { parents: ['b'] },
			b: { parents: ['a'] },
		}
		expect(() => resolveParameterPreset('a', input)).toThrow(
			/cyclic preset inheritance: a -> b -> a/i
		)
		expect(() => resolveParameterPreset('self', { self: { parents: ['self'] } })).toThrow(
			/cyclic preset inheritance: self -> self/i
		)
	})

	it('rejects unknown presets and unknown parents by name', () => {
		expect(() => resolveParameterPreset('nope', presets)).toThrow(/unknown preset "nope"/)
		expect(() => resolveParameterPreset('child', { child: { parents: ['ghost'] } })).toThrow(
			/unknown preset "ghost"/
		)
	})

	it('accepts an array of named presets with a name field', () => {
		const resolved = resolveParameterPreset('pla', [
			{ name: 'base', model: { Clearance: 0.2 } },
			{ name: 'pla', parents: ['base'], model: { 'Material density': 1.24 } },
		])
		expect(resolved.snapshot.model).toEqual({ Clearance: 0.2, 'Material density': 1.24 })
	})

	it('compose applies several presets in order and reports locked skips at resolution', () => {
		const composed = composeParameterPresets(['pla', 'abs'], presets, {
			locks: ['Clearance'],
		})
		// Bare labels lock the model field.
		expect(composed.snapshot.model).toEqual({ 'Material density': 1.05, 'Part size': 20 })
		expect(composed.skipped.map((s) => s.id)).toEqual(['model:Clearance'])
		expect(composed.provenance['model:Material density']).toBe('abs')
		expect(composed.provenance['model:Part size']).toBe('base')
	})

	it('merges nested model presets per leaf and reports nested lock skips with kept values', () => {
		const current = {
			model: { x: 1, target: { x: 9, y: 2 } },
			generation: {},
			libraries: {},
		}
		const resolved = composeParameterPresets(
			['position'],
			{ position: { model: { x: 4, target: { x: 7, y: 8 } } } },
			{ locks: ['model:target.x'] }
		)
		expect(resolved.snapshot.model).toEqual({ x: 4, target: { y: 8 } })
		expect(resolved.skipped).toEqual([
			expect.objectContaining({ id: 'model:target.x', label: 'target.x', attemptedValue: 7 }),
		])
		const applied = applyResolvedPreset(current, resolved)
		expect(applied.snapshot.model).toEqual({ x: 4, target: { x: 9, y: 8 } })
		const lockedApply = applyResolvedPreset(
			current,
			{
				...resolved,
				snapshot: { model: { x: 4, target: { x: 7, y: 8 } }, generation: {}, libraries: {} },
			},
			['model:target.x']
		)
		expect(lockedApply.skipped).toEqual([
			expect.objectContaining({
				id: 'model:target.x',
				attemptedValue: 7,
				keptValue: 9,
			}),
		])
	})

	it('rejects literal dotted model keys instead of reinterpreting them as nested paths', () => {
		expect(() => composeParameterPresets(['p'], { p: { model: { 'target.x': 7 } } })).toThrow(
			/target\.x/
		)
		expect(() =>
			parseParameterPresetDocumentText(
				'version: 1\npresets:\n  p:\n    model:\n      target.x: 7\n',
				'presets.yaml'
			)
		).toThrow(/presets\.yaml.*target\.x/)
	})
})

describe('configuration-presets compare by stable identifier and unit (task 1.3)', () => {
	const config: ParametersConfig = {
		Clearance: { default: 0.2, type: 'Decimal', args: [0, 1], unit: 'mm' },
		'Material density': { default: 1, type: 'Decimal', args: [0.5, 5] },
	}

	it('reports changes by stable id with declared units, order-insensitively', () => {
		const before = snapshot({ Clearance: 0.2, 'Material density': 1.0 })
		const after = snapshot({ 'Material density': 1.24, Clearance: 0.5 })
		const comparison = compareParameterSnapshots(before, after, { config })
		expect(comparison.equal).toBe(false)
		expect(comparison.changes).toEqual([
			{ id: 'model:Clearance', label: 'Clearance', before: 0.2, after: 0.5, unit: 'mm' },
			{ id: 'model:Material density', label: 'Material density', before: 1.0, after: 1.24 },
		])
		const sameReordered = compareParameterSnapshots(
			after,
			snapshot({ Clearance: 0.5, 'Material density': 1.24 }),
			{
				config,
			}
		)
		expect(sameReordered.equal).toBe(true)
		expect(sameReordered.changes).toEqual([])
	})

	it('stable snapshot ids are identical for equal snapshots regardless of key order', () => {
		const a = snapshot({ Clearance: 0.2, 'Material density': 1.0 })
		const b = snapshot({ 'Material density': 1.0, Clearance: 0.2 })
		expect(parameterSnapshotStableId(a, { config })).toBe(parameterSnapshotStableId(b, { config }))
		const c = snapshot({ Clearance: 0.3, 'Material density': 1.0 })
		expect(parameterSnapshotStableId(c, { config })).not.toBe(
			parameterSnapshotStableId(a, { config })
		)
		// The declared unit participates in the id.
		const noUnit = parameterSnapshotStableId(a)
		expect(parameterSnapshotStableId(a, { config })).not.toBe(noUnit)
	})

	it('flattens all buckets under stable ids', () => {
		expect(
			flattenParameterSnapshot({
				model: { Clearance: 0.2 },
				generation: { grain: 0.25 },
				libraries: { 'gear-lib': { 'Tooth count': 12 } },
			})
		).toEqual({
			'model:Clearance': 0.2,
			'generation:grain': 0.25,
			'libraries:gear-lib:Tooth count': 12,
		})
	})
})

describe('configuration-presets reset (task 1.3)', () => {
	const base = (): ParameterSnapshot => ({
		model: { Clearance: 0.5, 'Material density': 1.24 },
		generation: { grain: 0.25 },
		libraries: { 'gear-lib': { 'Tooth count': 12 } },
	})

	it('resetting a field removes only that key so the declaration default shows through', () => {
		const reset = resetParameterSnapshot(base(), 'model:Clearance')
		expect(reset.model).toEqual({ 'Material density': 1.24 })
		expect(reset.generation).toEqual({ grain: 0.25 })
	})

	it('resetting a bucket or the whole model clears only that scope', () => {
		expect(resetParameterSnapshot(base(), 'model').model).toEqual({})
		expect(resetParameterSnapshot(base(), { bucket: 'generation' })).toEqual({
			model: { Clearance: 0.5, 'Material density': 1.24 },
			generation: {},
			libraries: { 'gear-lib': { 'Tooth count': 12 } },
		})
		expect(resetParameterSnapshot(base(), 'all')).toEqual({
			model: {},
			generation: {},
			libraries: {},
		})
	})

	it('removing the selected override layer reveals lower layers/defaults', () => {
		const entries: ParameterFileEntry[] = [
			{ values: { Clearance: 0.2 }, source: 'declaration defaults' },
			{ values: { Clearance: 0.5, 'Material density': 1.24 }, source: 'preset:pla' },
		]
		expect(removeParameterLayer(entries, 'preset:pla')).toEqual([
			{ values: { Clearance: 0.2 }, source: 'declaration defaults' },
		])
		expect(resolveParameterLayersWithoutSource(entries, 'preset:pla').values).toEqual({
			Clearance: 0.2,
		})
		expect(resolveParameterLayers(entries).values).toEqual({
			Clearance: 0.5,
			'Material density': 1.24,
		})
		expect(() => removeParameterLayer(entries, 'preset:abs')).toThrow(/preset:abs/)
	})
})

describe('configuration-presets last-used scoping (task 1.3)', () => {
	const snap = snapshot({ Clearance: 0.5 })

	it('restores only for the same file and schema version', () => {
		const state = createLastUsedParameterState('example/presets.sculpt.ts', 1, snap)
		expect(restoreLastUsedParameterState(state, 'example/presets.sculpt.ts', 1)).toEqual(snap)
		expect(restoreLastUsedParameterState(state, 'example/other.sculpt.ts', 1)).toBeUndefined()
		expect(restoreLastUsedParameterState(state, 'example/presets.sculpt.ts', 2)).toBeUndefined()
	})

	it('rejects corrupt or foreign payloads without throwing', () => {
		expect(restoreLastUsedParameterState(null, 'f', 1)).toBeUndefined()
		expect(restoreLastUsedParameterState({ version: 99 }, 'f', 1)).toBeUndefined()
		expect(restoreLastUsedParameterState('nope', 'f', 1)).toBeUndefined()
	})
})

describe('configuration-presets document (tasks 1.2/1.4)', () => {
	const doc: ParameterPresetDocument = {
		version: 1,
		presets: {
			base: { model: { Clearance: 0.2 } },
			small: { parents: ['base'], model: { 'Part size': 12 } },
			large: { parents: ['base'], model: { 'Part size': 32 } },
			pla: { parents: ['base'], model: { 'Material density': 1.24 } },
			abs: { parents: ['base'], model: { 'Material density': 1.05 } },
			petg: { parents: ['base'], model: { 'Material density': 1.27 } },
		},
		axes: {
			size: ['small', 'large'],
			material: ['pla', 'abs', 'petg'],
		},
		exports: ['pin', 'socket'],
		locks: ['model:Clearance'],
	}

	it('round-trips YAML and JSON with declaration order preserved', () => {
		for (const format of ['yaml', 'json'] as const) {
			const text = encodeParameterPresetDocument(doc, format)
			const parsed = parseParameterPresetDocumentText(
				text,
				format === 'json' ? 'presets.json' : 'presets.yaml'
			)
			expect(parsed).toEqual(doc)
		}
		const text = encodeParameterPresetDocument(doc, 'yaml')
		expect(text.indexOf('size:')).toBeLessThan(text.indexOf('material:'))
	})

	it('expands finite named axes in declaration order (2 sizes x 3 materials)', () => {
		const combinations = expandParameterPresetAxes(doc)
		expect(combinations.map((c) => c.name)).toEqual([
			'small-pla',
			'small-abs',
			'small-petg',
			'large-pla',
			'large-abs',
			'large-petg',
		])
		expect(combinations[0]).toEqual({
			name: 'small-pla',
			axisValues: { size: 'small', material: 'pla' },
			presetNames: ['small', 'pla'],
		})
		const smallPla = composeParameterPresets(combinations[0]!.presetNames, parameterPresetMap(doc))
		expect(smallPla.snapshot.model).toEqual({
			Clearance: 0.2,
			'Part size': 12,
			'Material density': 1.24,
		})
	})

	it('supports inline axis entries alongside named presets', () => {
		const withInline: ParameterPresetDocument = {
			version: 1,
			presets: { base: { model: { Clearance: 0.2 } } },
			axes: { density: [{ name: 'dense', model: { 'Material density': 2 } }] },
		}
		const combinations = expandParameterPresetAxes(withInline)
		expect(combinations).toHaveLength(1)
		expect(combinations[0]!.name).toBe('dense')
		const resolved = composeParameterPresets(
			combinations[0]!.presetNames,
			parameterPresetMap(withInline)
		)
		expect(resolved.snapshot.model).toEqual({ 'Material density': 2 })
	})

	it('rejects colliding expanded combination names, naming both axis assignments', () => {
		const colliding: ParameterPresetDocument = {
			version: 1,
			presets: {
				a: { model: { X: 1 } },
				'a-b': { model: { X: 2 } },
				'b-c': { model: { Y: 1 } },
				c: { model: { Y: 2 } },
			},
			axes: { x: ['a', 'a-b'], y: ['b-c', 'c'] },
		}
		// Both (a, b-c) and (a-b, c) join to "a-b-c": the expansion must fail
		// naming both combinations, not emit two indistinguishable variants.
		expect(() => expandParameterPresetAxes(colliding)).toThrow(
			/duplicate expanded combination name "a-b-c".*x=a, y=b-c.*x=a-b, y=c/s
		)
	})

	it('strictly rejects unknown keys, bad parents, empty axes and duplicate axis names', () => {
		expect(() =>
			parseParameterPresetDocumentText('version: 1\nbogus: 1\n', 'presets.yaml')
		).toThrow(/presets\.yaml.*bogus/)
		expect(() =>
			parseParameterPresetDocumentText('version: 1\npresets:\n  a:\n    bogus: 1\n', 'presets.yaml')
		).toThrow(/presets\.yaml.*bogus/)
		expect(() =>
			parseParameterPresetDocumentText(
				'version: 1\npresets:\n  a:\n    parents: a\n',
				'presets.yaml'
			)
		).toThrow(/presets\.yaml.*parents/)
		expect(() =>
			parseParameterPresetDocumentText('version: 1\naxes:\n  size: []\n', 'presets.yaml')
		).toThrow(/presets\.yaml.*size/)
		expect(() =>
			parseParameterPresetDocumentText(
				'version: 1\naxes:\n  size: [small, small]\n',
				'presets.yaml'
			)
		).toThrow(/presets\.yaml.*small/)
		expect(() =>
			decodeParameterPresetDocument({ version: 2, presets: {} }, 'presets.yaml')
		).toThrow(/presets\.yaml.*version/i)
	})
})
