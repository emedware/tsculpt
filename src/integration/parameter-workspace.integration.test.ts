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
		expect(cfg.innerRadius?.derived?.expression).toContain('curveRadius')
		expect(cfg.curveRadius?.validate?.expression).toContain('wall')
		expect(cfg.curveRadius?.visibleWhen).toContain('showCurve')
		// Block-only export reaches no curve controls / curved globals.
		expect(reachability.block!.labels.curveRadius).toBeUndefined()
		expect(Object.keys(reachability.block!.globals)).toEqual([])
		expect(reachability.withCurve!.labels.curveRadius).toBe('conditional')
		expect(
			reachability.withCurve!.globals[
				JSON.stringify({ scope: 'global', module: 'tsculpt/generation', path: ['grain'] })
			]
		).toBe('conditional')
	})

	it('[round2] demo config: Curve radius stays conditional (not active) when Show curve is false', () => {
		const { functions, reachability } = meta()
		const config = functions.withCurve!
		const base = { curveRadius: 12, wall: 3, blockSize: 20, innerRadius: 9 }
		const off = evaluateDerivedParameters(config, { ...base, showCurve: false })
		// Its own @validate and the hidden derived context must not count as reads.
		expect(off.reads).not.toContain('curveRadius')
		const discovery = {
			curveRadius: reachabilityDiscovery(reachability, 'curveRadius', 'label')!,
		}
		const entries = [
			{
				key: 'curveRadius',
				label: 'curveRadius',
				config: config.curveRadius!,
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
				values: { ...base, showCurve: false },
			})
		).toEqual([])
		const on = evaluateDerivedParameters(config, { ...base, showCurve: true })
		expect(on.reads).toContain('curveRadius')
		expect(
			classifyParameters({
				entries,
				discovery,
				selectedExport: 'withCurve',
				readKeys: on.reads,
				values: { ...base, showCurve: true },
			})[0]?.status
		).toBe('active')
	})

	it('[round3] block export ignores withCurve derived reads; withCurve upgrades when shown', () => {
		const { functions, reachability } = meta()
		const config = functions.withCurve!
		const ev = evaluateDerivedParameters(config, {
			showCurve: true,
			curveRadius: 12,
			wall: 3,
			blockSize: 20,
			innerRadius: 9,
		})
		expect(ev.ok).toBe(true)
		expect(ev.reads).toEqual(expect.arrayContaining(['curveRadius', 'wall']))
		expect(derivedReadsForExport(ev.reads, reachability, 'block')).toEqual([])
		const entries = ['curveRadius', 'wall'].map((label) => ({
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
		const curved = await resolveComputable(withCurve({ showCurve: true }))
		expect(Math.abs(signedVolume(curved))).toBeGreaterThan(Math.abs(signedVolume(plain)))
		const b = bounds(curved)
		expect(b.maxX - b.minX).toBeCloseTo(24, 0)
		expect(Math.abs(signedVolume(await resolveComputable(block())))).toBeGreaterThan(0)
		// Range edges of the toggled defaults still build.
		await resolveComputable(withCurve({ showCurve: true, curveRadius: 30, wall: 1 }))
		await resolveComputable(withCurve({ showCurve: true, curveRadius: 4, wall: 1 }))
	})

	it('derived exceeding the wall fails validation and keeps the last valid values', async () => {
		const { functions } = meta()
		const config = functions.withCurve!
		const good = evaluateDerivedParameters(config, {
			curveRadius: 12,
			wall: 3,
			showCurve: true,
			blockSize: 20,
		})
		expect(good.values.innerRadius).toBe(9)
		const bad = evaluateDerivedParameters(
			config,
			{ curveRadius: 2, wall: 3, showCurve: true },
			good.values
		)
		expect(bad.ok).toBe(false)
		expect(bad.values.innerRadius).toBe(9)
		expect(() => withCurve({ showCurve: true, curveRadius: 2, wall: 3 })).toThrow(
			/exceed Wall thickness/
		)
	})
})
