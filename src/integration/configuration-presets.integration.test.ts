import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { pin, socket } from '../../example/parameters/presets.sculpt'
import {
	applyResolvedPreset,
	composeParameterPresets,
	expandParameterPresetAxes,
	parameterPresetMap,
	parseParameterPresetDocumentText,
	resolveParameterPreset,
} from '../core/configuration-presets'
import { resolveComputable } from '../core/ts/async'
import { planBatchOutputs } from '../cli/batch'
import { bounds, signedVolume } from './helpers'

const presetsText = readFileSync(
	new URL('../../example/parameters/presets.yaml', import.meta.url),
	'utf8'
)
const doc = parseParameterPresetDocumentText(presetsText, 'presets.yaml')

describe('configuration-presets demo (example/parameters/presets.sculpt.ts)', () => {
	it('defaults and boundary values compile for both exports', async () => {
		for (const mesh of [await resolveComputable(pin()), await resolveComputable(socket())])
			expect(Math.abs(signedVolume(mesh))).toBeGreaterThan(0)
		await resolveComputable(pin({ 'Part size': 8, 'Material density': 0.5, Clearance: 0 }))
		await resolveComputable(pin({ 'Part size': 40, 'Material density': 5, Clearance: 1 }))
		await resolveComputable(socket({ 'Part size': 40, Clearance: 1 }))
	})

	it('demo presets.yaml expands 2 sizes x 3 materials x 2 exports into 12 unique planned outputs', () => {
		const combinations = expandParameterPresetAxes(doc)
		expect(combinations.map((c) => c.name)).toEqual([
			'small-pla',
			'small-abs',
			'small-petg',
			'large-pla',
			'large-abs',
			'large-petg',
		])
		const inputs = combinations.map((combination) => ({
			name: combination.name,
			axisValues: combination.axisValues,
			presetNames: combination.presetNames,
			resolved: composeParameterPresets(combination.presetNames, parameterPresetMap(doc)),
		}))
		const { plans } = planBatchOutputs({
			combinations: inputs,
			exports: doc.exports ?? [],
			outDir: '/tmp/tsculpt-presets-demo',
			format: 'stl',
		})
		expect(plans).toHaveLength(12)
		expect(new Set(plans.map((p) => p.absoluteOutput)).size).toBe(12)
		expect(plans[0]).toMatchObject({ variant: 'small-pla', exportName: 'pin' })
		expect(plans[11]).toMatchObject({ variant: 'large-petg', exportName: 'socket' })
	})

	it('material preset vs locked clearance change geometry exactly as skipped', async () => {
		const current = {
			model: { Clearance: 0.2, 'Material density': 1.2, 'Part size': 20 },
			generation: {},
			libraries: {},
		}
		const resolved = resolveParameterPreset('pla', {
			pla: { model: { Clearance: 0.9, 'Material density': 2 } },
		})
		const locked = applyResolvedPreset(current, resolved, ['model:Clearance'])
		expect(locked.skipped.map((s) => s.id)).toEqual(['model:Clearance'])
		const lockedMesh = await resolveComputable(pin(locked.snapshot.model))
		const b = bounds(lockedMesh)
		// Clearance kept at 0.2: width = 2*(20/2 + 0.2); height follows density 2.
		expect(b.maxX - b.minX).toBeCloseTo(20.4, 5)
		expect(b.maxZ - b.minZ).toBeCloseTo(40, 5)
		const unlocked = applyResolvedPreset(current, resolved, [])
		const unlockedMesh = await resolveComputable(pin(unlocked.snapshot.model))
		const ub = bounds(unlockedMesh)
		expect(ub.maxX - ub.minX).toBeCloseTo(21.8, 5)
	})

	it('composed demo presets drive both exports at the preset values', async () => {
		const smallPla = composeParameterPresets(['small', 'pla'], parameterPresetMap(doc))
		expect(smallPla.snapshot.model).toEqual({
			Clearance: 0.2,
			'Material density': 1.24,
			'Part size': 12,
		})
		const pinBounds = bounds(await resolveComputable(pin(smallPla.snapshot.model)))
		expect(pinBounds.maxX - pinBounds.minX).toBeCloseTo(12.4, 5)
		const socketBounds = bounds(await resolveComputable(socket(smallPla.snapshot.model)))
		expect(socketBounds.maxX - socketBounds.minX).toBeCloseTo(12.4, 5)
	})
})
