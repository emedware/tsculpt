import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { block, withCurve } from '../../example/parameters/controls.sculpt'
import {
	classifyParameters,
	derivedReadsForExport,
	evaluateDerivedParameters,
	reachabilityDiscovery,
} from '../core/parameter-workspace'
import { resolveComputable } from '../core/ts/async'
import { extractParameterMetadata } from '../vite/paramMetadata'
import { bounds, signedVolume } from './helpers'

const file = 'example/parameters/controls.sculpt.ts'
const meta = () =>
	extractParameterMetadata(readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8'))

describe('parameter-workspace demo (example/parameters/controls.sculpt.ts)', () => {
	it('metadata carries derived/validate/visibleWhen directives and reachability', () => {
		const { functions, reachability } = meta()
		const cfg = functions.withCurve!
		expect(cfg['Inner radius']?.derived?.expression).toContain('Curve radius')
		expect(cfg['Curve radius']?.validate?.expression).toContain('Wall thickness')
		expect(cfg['Curve radius']?.visibleWhen).toContain('Show curve')
		// Block-only export reaches no curve controls / curved globals.
		expect(reachability.block!.labels['Curve radius']).toBeUndefined()
		expect(Object.keys(reachability.block!.globals)).toEqual([])
		expect(reachability.withCurve!.labels['Curve radius']).toBe('conditional')
		expect(reachability.withCurve!.globals.grain).toBe('conditional')
	})

	it('[round2] demo config: Curve radius stays conditional (not active) when Show curve is false', () => {
		const { functions, reachability } = meta()
		const config = functions.withCurve!
		const base = { 'Curve radius': 12, 'Wall thickness': 3, 'Block size': 20, 'Inner radius': 9 }
		const off = evaluateDerivedParameters(config, { ...base, 'Show curve': false })
		// Its own @validate and the hidden derived context must not count as reads.
		expect(off.reads).not.toContain('Curve radius')
		const discovery = {
			'Curve radius': reachabilityDiscovery(reachability, 'Curve radius', 'label')!,
		}
		const entries = [
			{
				key: 'Curve radius',
				label: 'Curve radius',
				config: config['Curve radius']!,
				source: 'model' as const,
			},
		]
		expect(
			classifyParameters({
				entries,
				discovery,
				selectedExport: 'withCurve',
				readKeys: off.reads,
			})[0]?.status
		).toBe('conditional')
		// And with visibility values applied it is filtered out entirely when off.
		expect(
			classifyParameters({
				entries,
				discovery,
				selectedExport: 'withCurve',
				readKeys: off.reads,
				values: { ...base, 'Show curve': false },
			})
		).toEqual([])
		const on = evaluateDerivedParameters(config, { ...base, 'Show curve': true })
		expect(on.reads).toContain('Curve radius')
		expect(
			classifyParameters({
				entries,
				discovery,
				selectedExport: 'withCurve',
				readKeys: on.reads,
				values: { ...base, 'Show curve': true },
			})[0]?.status
		).toBe('active')
	})

	it('[round3] block export ignores withCurve derived reads; withCurve upgrades when shown', () => {
		const { functions, reachability } = meta()
		const config = functions.withCurve!
		const ev = evaluateDerivedParameters(config, {
			'Show curve': true,
			'Curve radius': 12,
			'Wall thickness': 3,
			'Block size': 20,
			'Inner radius': 9,
		})
		expect(ev.ok).toBe(true)
		expect(ev.reads).toEqual(expect.arrayContaining(['Curve radius', 'Wall thickness']))
		expect(derivedReadsForExport(ev.reads, reachability, 'block')).toEqual([])
		const entries = ['Curve radius', 'Wall thickness'].map((label) => ({
			key: `model:${label}`,
			label,
			config: config[label]!,
			source: 'model' as const,
		}))
		const discovery = Object.fromEntries(
			entries.map((e) => [e.key, reachabilityDiscovery(reachability, e.label, 'label')!])
		)
		const forBlock = classifyParameters({
			entries,
			discovery,
			selectedExport: 'block',
			derivedReadKeys: ev.reads,
		})
		expect(forBlock.map((p) => p.status)).toEqual(['disabled', 'disabled'])
		const forCurve = classifyParameters({
			entries,
			discovery,
			selectedExport: 'withCurve',
			derivedReadKeys: derivedReadsForExport(ev.reads, reachability, 'withCurve'),
		})
		expect(forCurve.map((p) => p.status)).toEqual(['active', 'active'])
	})

	it('defaults and boundary values compile; toggling Show curve changes geometry', async () => {
		const plain = await resolveComputable(withCurve())
		expect(Math.abs(signedVolume(plain))).toBeGreaterThan(0)
		const curved = await resolveComputable(withCurve({ Assembly: { 'Show curve': true } }))
		expect(Math.abs(signedVolume(curved))).toBeGreaterThan(Math.abs(signedVolume(plain)))
		const b = bounds(curved)
		expect(b.maxX - b.minX).toBeCloseTo(24, 0)
		expect(Math.abs(signedVolume(await resolveComputable(block())))).toBeGreaterThan(0)
		// Range edges of the toggled defaults still build.
		await resolveComputable(
			withCurve({
				Assembly: { 'Show curve': true },
				Dimensions: { 'Curve radius': 30, 'Wall thickness': 1 },
			})
		)
		await resolveComputable(
			withCurve({
				Assembly: { 'Show curve': true },
				Dimensions: { 'Curve radius': 4, 'Wall thickness': 1 },
			})
		)
	})

	it('derived exceeding the wall fails validation and keeps the last valid values', async () => {
		const { functions } = meta()
		const config = functions.withCurve!
		const good = evaluateDerivedParameters(config, {
			'Curve radius': 12,
			'Wall thickness': 3,
			'Show curve': true,
			'Block size': 20,
		})
		expect(good.values['Inner radius']).toBe(9)
		const bad = evaluateDerivedParameters(
			config,
			{ 'Curve radius': 2, 'Wall thickness': 3, 'Show curve': true },
			good.values
		)
		expect(bad.ok).toBe(false)
		expect(bad.values['Inner radius']).toBe(9)
		expect(() =>
			withCurve({
				Assembly: { 'Show curve': true },
				Dimensions: { 'Curve radius': 2, 'Wall thickness': 3 },
			})
		).toThrow(/exceed Wall thickness/)
	})
})
