import { describe, expect, it } from 'vitest'
import {
	libraryDescriptorsFromModule,
	moduleReachability,
	parameterizedExports,
	unionParametersConfig,
} from '../meta'
import { extractParameterMetadata } from '../vite/paramMetadata'
import { lift } from './computed/factories'
import { generation, withGlobals } from './globals'
import {
	ParameterSnapshotCache,
	buildParameterGroupTree,
	classifyParameters,
	createScopedParameterReader,
	derivedReadsForExport,
	evaluateDerivedParameters,
	evaluateParameterExpression,
	isParameterVisible,
	libraryPackageFromKey,
	libraryParameterDescriptor,
	libraryReachabilityDiscovery,
	namespacedLibraryConfig,
	parameterSnapshotKey,
	reachabilityDiscovery,
	resolveQualityParameters,
	splitParameterConfigs,
	validateParameters,
	validationErrorsForEvaluation,
} from './parameter-workspace'
import type { ParametersConfig } from './types/parameters'

const cfg = (over: Partial<ParametersConfig[string]> = {}): ParametersConfig[string] => ({
	default: 1,
	type: 'Decimal',
	args: [0, 100],
	...over,
})

describe('parameter-workspace discovery (task 2.1)', () => {
	const code = `
import { type Decimal, box, sphere } from 'tsculpt'
import { gear } from 'gear-lib'
export function block({ 'Block size': size = 10 as Decimal<1, 20> } = {}) {
	return box({ radius: size })
}
export function curved({
	'Show curve': show = false as boolean,
	'Curve radius': radius = 5 as Decimal<1, 20>,
} = {}) {
	return show ? sphere({ radius }) : box({ radius: 1 })
}
`
	it('box-only model importing an unused library, then a conditional curved part is added', () => {
		const { reachability } = extractParameterMetadata(code)
		// Unused library import is not a reachable source for any export.
		for (const r of Object.values(reachability)) expect(r.sources).not.toContain('gear-lib')
		// Box-only export reaches no curved-builtin generation keys.
		expect(Object.keys(reachability.block!.globals)).toEqual([])
		expect(reachability.block!.labels['Block size']).toBe('active')
		// Conditional curved part: radius read only on the shown branch (conditional),
		// and curve generation keys become discoverable before the branch runs.
		expect(reachability.curved!.labels['Curve radius']).toBe('conditional')
		expect(reachability.curved!.globals.grain).toBe('conditional')
		expect(reachability.curved!.sources).toContain('tsculpt')

		const entries = [
			{ key: 'Block size', label: 'Block size', config: cfg(), source: 'model' as const },
			{ key: 'Curve radius', label: 'Curve radius', config: cfg(), source: 'model' as const },
			{
				key: 'lib:gear-lib:Teeth',
				label: 'Teeth',
				config: cfg(),
				source: 'library' as const,
				namespace: 'gear-lib',
			},
			{ key: 'grain', label: 'grain', config: cfg(), source: 'builtin' as const },
		]
		const discovery: Record<string, any> = {}
		for (const e of entries) {
			const d =
				e.source === 'builtin'
					? reachabilityDiscovery(reachability, e.key, 'global')
					: reachabilityDiscovery(reachability, e.label, 'label')
			if (d) discovery[e.key] = e.source === 'library' ? { exports: [], reachable: false } : d
		}
		const forBlock = classifyParameters({ entries, selectedExport: 'block', discovery })
		const byKey = Object.fromEntries(forBlock.map((c) => [c.key, c]))
		// Unused library settings stay hidden.
		expect(byKey['lib:gear-lib:Teeth']).toBeUndefined()
		const withHidden = classifyParameters({
			entries,
			selectedExport: 'block',
			discovery,
			includeHidden: true,
		})
		expect(withHidden.find((c) => c.key === 'lib:gear-lib:Teeth')?.status).toBe('hidden')
		// Unrelated exports show curve/grain controls disabled.
		expect(byKey['Curve radius']?.status).toBe('disabled')
		expect(byKey['Curve radius']?.disabled).toBe(true)
		expect(byKey.grain?.status).toBe('disabled')

		const forCurved = classifyParameters({ entries, selectedExport: 'curved', discovery })
		const curvedByKey = Object.fromEntries(forCurved.map((c) => [c.key, c]))
		// Discoverable even before the branch runs, marked conditional.
		expect(curvedByKey['Curve radius']?.status).toBe('conditional')
		expect(curvedByKey.grain?.status).toBe('conditional')
		// Relevant-only keeps active+conditional, drops disabled.
		const relevant = classifyParameters({
			entries,
			selectedExport: 'curved',
			discovery,
			relevantOnly: true,
		})
		expect(relevant.map((c) => c.key)).toEqual(expect.arrayContaining(['Curve radius', 'grain']))
		expect(relevant.map((c) => c.key)).not.toContain('Block size')
		// Search finds conditional controls; hidden values are preserved in the store regardless.
		const searched = classifyParameters({
			entries,
			selectedExport: 'curved',
			discovery,
			search: 'curve',
		})
		expect(searched.map((c) => c.key)).toContain('Curve radius')
	})
})

describe('parameter-workspace scoped updates (task 2.2)', () => {
	it('two previews with different grain stay isolated; changing one reuses unaffected nodes', async () => {
		let grainCalls = 0
		let edgeCalls = 0
		const grainLeaf = lift(
			() => {
				grainCalls++
				return generation.grain * 10
			},
			{ previewEligible: true }
		)()
		const edgeLeaf = lift(
			() => {
				edgeCalls++
				return generation.maxEdgeLength * 10
			},
			{ previewEligible: true }
		)()
		const root = lift((a: number, b: number) => a + b, { previewEligible: true })(
			grainLeaf,
			edgeLeaf
		)
		const { invalidateComputationsForParameters } = await import('./computed/base')
		const render = async (params: Record<string, unknown>) =>
			withGlobals(() => {
				invalidateComputationsForParameters(root as never, params as never)
				return root.compute()
			}, params as never)
		expect(await render({ grain: 0.5, maxEdgeLength: 1 })).toBe(15)
		// First preview changes grain only: edge leaf reused.
		expect(await render({ grain: 0.25, maxEdgeLength: 1 })).toBe(12.5)
		expect(edgeCalls).toBe(1)
		expect(grainCalls).toBe(2)
		// Second preview (different grain) retains its own sampling: back to 0.5
		// recomputes grain but still reuses the unaffected edge node.
		expect(await render({ grain: 0.5, maxEdgeLength: 1 })).toBe(15)
		expect(edgeCalls).toBe(1)
		// Snapshot keys bind values to cache keys; unrelated keys do not collide.
		expect(parameterSnapshotKey({ grain: 0.5 })).not.toBe(parameterSnapshotKey({ grain: 0.25 }))
		const cache = new ParameterSnapshotCache<number>()
		cache.set({ grain: 0.5, unrelated: 1 }, 50, ['grain'])
		expect(cache.get({ grain: 0.5, unrelated: 2 }, ['grain'])).toBe(50)
		expect(cache.get({ grain: 0.25, unrelated: 1 }, ['grain'])).toBeUndefined()
	})

	it('preview and final quality are independent; library buckets are namespaced and scoped', () => {
		const base = { grain: 0.5, maxEdgeLength: 0 }
		expect(
			resolveQualityParameters(
				base,
				{ preview: { grain: 0.25 }, final: { grain: 0.05 } },
				'preview'
			).grain
		).toBe(0.25)
		expect(
			resolveQualityParameters(base, { preview: { grain: 0.25 }, final: { grain: 0.05 } }, 'final')
				.grain
		).toBe(0.05)
		expect(base.grain).toBe(0.5)

		const lib = namespacedLibraryConfig('gear-lib', { Teeth: cfg({ default: 12 }) })
		expect(Object.keys(lib)).toEqual(['lib:gear-lib:Teeth'])
		expect(lib['lib:gear-lib:Teeth']?.namespace).toBe('gear-lib')
		const desc = libraryParameterDescriptor('gear-lib', { Teeth: cfg() })
		expect(desc.package).toBe('gear-lib')
		const values = { 'lib:gear-lib:Teeth': 24, 'lib:other:Teeth': 3, 'Curve radius': 5 }
		const reader = createScopedParameterReader('gear-lib', values)
		expect(reader.read('Teeth')).toBe(24)
		expect(reader.read('Curve radius')).toBe(5) // plain-label fallback
		expect(reader.snapshot()).toEqual({ Teeth: 24 })
		expect([...reader.reads]).toEqual(['Teeth', 'Curve radius'])
	})
})

describe('parameter-workspace dependencies (task 2.3)', () => {
	const config: ParametersConfig = {
		'Curve radius': cfg({ default: 10 }),
		'Wall thickness': cfg({ default: 3 }),
		'Inner radius': cfg({
			default: 7,
			derived: { expression: `'Curve radius' - 'Wall thickness'` },
			validate: {
				expression: `'Inner radius' > 0`,
				message: 'Inner radius must be positive: Curve radius must exceed Wall thickness',
			},
		}),
		'Foot angle': cfg({ default: 10 }),
	}

	it('evaluates derived values in dependency order', () => {
		const ev = evaluateDerivedParameters(config, {
			'Curve radius': 12,
			'Wall thickness': 3,
			'Foot angle': 10,
		})
		expect(ev.ok).toBe(true)
		expect(ev.values['Inner radius']).toBe(9)
		expect(ev.order.indexOf('Curve radius')).toBeLessThan(ev.order.indexOf('Inner radius'))
	})

	it('derived radius exceeding the wall is reported and last valid result retained', () => {
		const good = evaluateDerivedParameters(config, { 'Curve radius': 12, 'Wall thickness': 3 })
		const bad = evaluateDerivedParameters(
			config,
			{ 'Curve radius': 2, 'Wall thickness': 3 },
			good.values as Record<string, unknown>
		)
		expect(bad.ok).toBe(false)
		expect(bad.issues.map((i) => i.message).join('\n')).toContain(
			'Curve radius must exceed Wall thickness'
		)
		expect(bad.values).toEqual(good.values)
		expect(
			validateParameters(config, { 'Curve radius': 2, 'Wall thickness': 3 }).length
		).toBeGreaterThan(0)
	})

	it('self-dependency cycle identifies its path', () => {
		const cyclic: ParametersConfig = {
			A: cfg({ derived: { expression: 'B + 1' } }),
			B: cfg({ derived: { expression: 'A + 1' } }),
		}
		const ev = evaluateDerivedParameters(cyclic, { A: 1, B: 2 })
		expect(ev.ok).toBe(false)
		expect(ev.errors.join('\n')).toContain('A -> B -> A')
		const self: ParametersConfig = { A: cfg({ derived: { expression: 'A + 1' } }) }
		expect(evaluateDerivedParameters(self, { A: 1 }).errors.join('\n')).toContain('A -> A')
	})

	it('pure expressions: arithmetic, comparisons, functions, ternary', () => {
		expect(
			evaluateParameterExpression(`'Curve radius' / 2 + min(1, 2)`, { 'Curve radius': 10 })
		).toBe(6)
		expect(evaluateParameterExpression('clamp(x, 0, 5)', { x: 9 })).toBe(5)
		expect(evaluateParameterExpression('x > 3 && y < 2 ? 1 : 0', { x: 4, y: 1 })).toBe(1)
		expect(() => evaluateParameterExpression('globalThis.process', {})).toThrow()
	})

	it('recursive groups are keyed by source and label path', () => {
		const classified = classifyParameters({
			entries: [
				{ key: 'a', label: 'a', config: cfg({ group: 'Dimensions > Inner' }), source: 'model' },
				{
					key: 'lib:p:b',
					label: 'b',
					config: cfg({ group: 'Dims' }),
					source: 'library',
					namespace: 'p',
				},
			],
		})
		const roots = buildParameterGroupTree(classified)
		expect(roots.map((r) => r.key)).toEqual(['model:', 'library:p'])
		expect(roots[0]!.children[0]!.name).toBe('Dimensions')
		expect(roots[0]!.children[0]!.children[0]!.name).toBe('Inner')
	})
})

describe('parameter-workspace review blockers', () => {
	it('[P0] workspace path: parameterizedExports keeps metadata for union/reachability', () => {
		// Mirrors the worker: readModule -> parameterizedExports, then
		// workspace() -> unionParametersConfig/moduleReachability on the result.
		const raw = {
			tsculptMetadata: {
				functions: { block: { 'Block size': cfg() }, curved: { 'Curve radius': cfg() } },
				bindings: { block: [], curved: [] },
				reachability: {
					block: {
						labels: { 'Block size': 'active' },
						globals: {},
						imports: [],
						sources: [],
						uncertain: false,
					},
					curved: {
						labels: { 'Curve radius': 'conditional' },
						globals: { grain: 'conditional' },
						imports: [],
						sources: [],
						uncertain: false,
					},
				},
			},
			block: Object.assign(() => {}, {}),
			curved: Object.assign(() => {}, {}),
		}
		const mod = parameterizedExports(raw as any)
		expect(unionParametersConfig(mod)).toHaveProperty('Block size')
		expect(unionParametersConfig(mod)).toHaveProperty('Curve radius')
		expect(moduleReachability(mod).curved?.labels['Curve radius']).toBe('conditional')
		// Metadata must not surface as an enumerable entry.
		expect(Object.keys(mod)).not.toContain('tsculptMetadata')
		// Also works when metadata was stripped entirely (per-export fallback).
		const stripped = { block: mod.block, curved: mod.curved }
		expect(unionParametersConfig(stripped as any)).toHaveProperty('Curve radius')
		expect(moduleReachability(stripped as any).curved?.labels['Curve radius']).toBe('conditional')
	})

	it('[P1] per-export status resolves only against the selected export', () => {
		const reachability = {
			cond: { labels: { X: 'conditional' as const }, globals: {}, uncertain: true },
			active: { labels: { X: 'active' as const }, globals: {}, uncertain: false },
			none: { labels: {}, globals: {}, uncertain: true },
		}
		const info = reachabilityDiscovery(reachability, 'X', 'label')!
		expect(info.perExport).toEqual({
			cond: { status: 'conditional', uncertain: true },
			active: { status: 'active', uncertain: false },
		})
		const entries = [{ key: 'X', label: 'X', config: cfg(), source: 'model' as const }]
		const discovery = { X: info }
		// Active in selected export despite conditional+uncertain elsewhere.
		expect(classifyParameters({ entries, discovery, selectedExport: 'active' })[0]?.status).toBe(
			'active'
		)
		expect(classifyParameters({ entries, discovery, selectedExport: 'cond' })[0]?.status).toBe(
			'conditional'
		)
		// Not reached by selected (model): disabled, not leaked conditional.
		expect(classifyParameters({ entries, discovery, selectedExport: 'none' })[0]?.status).toBe(
			'disabled'
		)
		// Unused library with exports: [] stays hidden even when uncertain elsewhere.
		const libEntries = [
			{
				key: 'lib:gear-lib:Teeth',
				label: 'Teeth',
				config: cfg(),
				source: 'library' as const,
				namespace: 'gear-lib',
			},
		]
		const libDiscovery = {
			'lib:gear-lib:Teeth': { exports: [], reachable: false, uncertain: true, perExport: {} },
		}
		expect(
			classifyParameters({
				entries: libEntries,
				discovery: libDiscovery,
				selectedExport: 'cond',
				includeHidden: true,
			})[0]?.status
		).toBe('hidden')
	})

	it('[P1] library discovery classifies by package source (used vs unused)', () => {
		const reachability = {
			block: { labels: {}, globals: {}, imports: [], sources: ['tsculpt'], uncertain: false },
			curved: {
				labels: {},
				globals: {},
				imports: ['gear'],
				sources: ['tsculpt', 'gear-lib'],
				uncertain: true,
			},
		}
		const used = libraryReachabilityDiscovery(reachability, 'gear-lib')!
		expect(used.exports).toEqual(['curved'])
		const unused = libraryReachabilityDiscovery(reachability, 'unused-lib')!
		expect(unused.exports).toEqual([])
		const entries = [
			{
				key: 'lib:gear-lib:Teeth',
				label: 'Teeth',
				config: cfg(),
				source: 'library' as const,
				namespace: 'gear-lib',
			},
		]
		expect(
			classifyParameters({
				entries,
				discovery: { 'lib:gear-lib:Teeth': used },
				selectedExport: 'curved',
			})[0]?.status
		).toBe('conditional')
		expect(
			classifyParameters({
				entries,
				discovery: { 'lib:gear-lib:Teeth': used },
				selectedExport: 'block',
				includeHidden: true,
			})[0]?.status
		).toBe('hidden')
		// Worker discovery: descriptors exported from the module are found.
		const mod = {
			libraryParameters: [libraryParameterDescriptor('gear-lib', { Teeth: cfg() })],
			block: () => {},
		}
		const found = libraryDescriptorsFromModule(mod as any)
		expect(found.descriptors.map((d) => d.package)).toEqual(['gear-lib'])
		expect(found.config).toHaveProperty('lib:gear-lib:Teeth')
	})

	it('[P2] readKeys upgrade a conditional control actually read this evaluation; reads are tracked', () => {
		const config: ParametersConfig = {
			A: cfg({ derived: { expression: 'B + 1' } }),
			B: cfg(),
		}
		const ev = evaluateDerivedParameters(config, { A: 0, B: 2 })
		expect(ev.reads).toContain('B')
		const reachability = {
			e: { labels: { B: 'conditional' as const }, globals: {}, uncertain: false },
		}
		const entries = [{ key: 'B', label: 'B', config: cfg(), source: 'model' as const }]
		const discovery = { B: reachabilityDiscovery(reachability, 'B', 'label')! }
		expect(classifyParameters({ entries, discovery, selectedExport: 'e' })[0]?.status).toBe(
			'conditional'
		)
		expect(
			classifyParameters({ entries, discovery, selectedExport: 'e', readKeys: ev.reads })[0]?.status
		).toBe('active')
	})

	it('[P2] initial cyclic evaluation reports errors (validationErrorsForEvaluation)', () => {
		const cyclic: ParametersConfig = {
			A: cfg({ derived: { expression: 'B + 1' } }),
			B: cfg({ derived: { expression: 'A + 1' } }),
		}
		// This is the exact value Parameters.vue's immediate watcher receives on load.
		const ev = evaluateDerivedParameters(cyclic, { A: 1, B: 2 })
		expect(validationErrorsForEvaluation(ev).join('\n')).toContain('A -> B -> A')
		expect(
			validationErrorsForEvaluation(evaluateDerivedParameters({ A: cfg() }, { A: 1 }))
		).toEqual([])
	})

	it('[P1 round2] search filters non-matching and does not reveal conditionally hidden controls', () => {
		const entries = [
			{
				key: 'Curve radius',
				label: 'Curve radius',
				config: cfg({ visibleWhen: `'Show curve'` }),
				source: 'model' as const,
			},
			{ key: 'Block size', label: 'Block size', config: cfg(), source: 'model' as const },
		]
		const values = { 'Curve radius': 12, 'Block size': 20, 'Show curve': false }
		expect(classifyParameters({ entries, search: 'zzz', values })).toEqual([])
		// Matching search does not leak a visibleWhen-hidden control.
		expect(classifyParameters({ entries, search: 'curve', values }).map((c) => c.key)).toEqual([])
		expect(
			classifyParameters({
				entries,
				search: 'curve',
				values: { ...values, 'Show curve': true },
			}).map((c) => c.key)
		).toEqual(['Curve radius'])
	})

	it('[P1 round2] namespaced library derived/validate/visibleWhen refs are rewritten', () => {
		const lib = namespacedLibraryConfig('gear-lib', {
			Teeth: cfg({ default: 12 }),
			Gap: cfg({
				default: 2,
				derived: { expression: `'Teeth' / 6` },
				validate: { expression: `'Gap' > 0` },
			}),
			Detail: cfg({ default: 1, visibleWhen: { label: 'Teeth', gt: 10 } }),
		})
		expect(lib['lib:gear-lib:Gap']?.derived?.expression).toContain(`'lib:gear-lib:Teeth'`)
		expect(lib['lib:gear-lib:Gap']?.validate?.expression).toContain(`'lib:gear-lib:Gap'`)
		expect(lib['lib:gear-lib:Detail']?.visibleWhen).toMatchObject({ label: 'lib:gear-lib:Teeth' })
		const ev = evaluateDerivedParameters(lib, {
			'lib:gear-lib:Teeth': 12,
			'lib:gear-lib:Gap': 2,
			'lib:gear-lib:Detail': 1,
		})
		expect(ev.ok).toBe(true)
		expect(ev.values['lib:gear-lib:Gap']).toBe(2)
		expect(ev.reads).toContain('lib:gear-lib:Teeth')
		expect(isParameterVisible(lib['lib:gear-lib:Detail']!, { 'lib:gear-lib:Teeth': 12 })).toBe(true)
		expect(isParameterVisible(lib['lib:gear-lib:Detail']!, { 'lib:gear-lib:Teeth': 4 })).toBe(false)
	})

	it('[P1 round2] render readKeys rescue a statically-unreached generation key (active)', () => {
		const entries = [{ key: 'grain', label: 'grain', config: cfg(), source: 'builtin' as const }]
		const discovery = { grain: { exports: [], reachable: false, uncertain: true, perExport: {} } }
		// Uncertain static analysis retains the key as conditional (not hidden);
		// a real render read upgrades it to active.
		expect(classifyParameters({ entries, discovery, selectedExport: 'e' })[0]?.status).toBe(
			'conditional'
		)
		expect(
			classifyParameters({ entries, discovery, selectedExport: 'e', readKeys: ['grain'] })[0]
				?.status
		).toBe('active')
	})

	it('[P2 round2] library groups are not prefixed with the package again', () => {
		const lib = namespacedLibraryConfig('gear-lib', { Teeth: cfg({ default: 12, group: 'Dims' }) })
		expect(lib['lib:gear-lib:Teeth']?.group).toBe('Dims')
		const classified = classifyParameters({
			entries: [
				{
					key: 'lib:gear-lib:Teeth',
					label: 'Teeth',
					config: lib['lib:gear-lib:Teeth']!,
					source: 'library' as const,
					namespace: 'gear-lib',
				},
			],
		})
		const roots = buildParameterGroupTree(classified)
		expect(roots).toHaveLength(1)
		expect(roots[0]!.name).toBe('gear-lib')
		expect(roots[0]!.children.map((c) => c.name)).toEqual(['Dims'])
	})

	it('[P1 round3] union derived reads do not activate controls of another export', () => {
		const config: ParametersConfig = {
			'Show curve': cfg({ default: true }),
			'Block size': cfg(),
			'Curve radius': cfg(),
			'Wall thickness': cfg(),
			'Inner radius': cfg({
				derived: { expression: `'Curve radius' - 'Wall thickness'` },
			}),
		}
		const ev = evaluateDerivedParameters(config, {
			'Show curve': true,
			'Block size': 20,
			'Curve radius': 12,
			'Wall thickness': 3,
			'Inner radius': 9,
		})
		expect(ev.ok).toBe(true)
		expect(ev.reads).toEqual(expect.arrayContaining(['Curve radius', 'Wall thickness']))
		const reachability = {
			block: {
				labels: { 'Block size': 'active' as const },
				globals: {},
				imports: ['tsculpt'],
				sources: ['tsculpt'],
				uncertain: false,
			},
			withCurve: {
				labels: {
					'Show curve': 'active' as const,
					'Block size': 'active' as const,
					'Curve radius': 'conditional' as const,
					'Wall thickness': 'conditional' as const,
				},
				globals: {},
				imports: ['tsculpt'],
				sources: ['tsculpt'],
				uncertain: false,
			},
		}
		// Derived reads evaluated over the union belong only to exports that reach them.
		expect(derivedReadsForExport(ev.reads, reachability, 'block')).toEqual([])
		expect(derivedReadsForExport(ev.reads, reachability, 'withCurve')).toEqual(
			expect.arrayContaining(['Curve radius', 'Wall thickness'])
		)
		const entries = ['Curve radius', 'Wall thickness'].map((label) => ({
			key: `model:${label}`,
			label,
			config: config[label]!,
			source: 'model' as const,
		}))
		const discovery = Object.fromEntries(
			entries.map((e) => [e.key, reachabilityDiscovery(reachability, e.label, 'label')!])
		)
		// No read kind may override an export that does not reach the control.
		for (const opts of [
			{ readKeys: ev.reads, derivedReadKeys: [] },
			{ readKeys: [], derivedReadKeys: ev.reads },
			{ readKeys: [], derivedReadKeys: derivedReadsForExport(ev.reads, reachability, 'block') },
		]) {
			const classified = classifyParameters({
				entries,
				discovery,
				selectedExport: 'block',
				...opts,
			})
			for (const p of classified) {
				expect(p.status).toBe('disabled')
				expect(p.disabled).toBe(true)
			}
		}
		// On the reached export, the active-context derived read upgrades conditional -> active.
		const onCurve = classifyParameters({
			entries,
			discovery,
			selectedExport: 'withCurve',
			derivedReadKeys: derivedReadsForExport(ev.reads, reachability, 'withCurve'),
		})
		expect(onCurve.map((p) => p.status)).toEqual(['active', 'active'])
	})

	it('[P1 round3] unused library derived reads never activate or reveal sibling controls', () => {
		const lib = namespacedLibraryConfig('gear-lib', {
			Teeth: cfg({ default: 12 }),
			Gap: cfg({ default: 2, derived: { expression: `'Teeth' / 6` } }),
		})
		const ev = evaluateDerivedParameters(lib, {
			'lib:gear-lib:Teeth': 12,
			'lib:gear-lib:Gap': 2,
		})
		expect(ev.ok).toBe(true)
		expect(ev.reads).toContain('lib:gear-lib:Teeth')
		expect(libraryPackageFromKey('lib:gear-lib:Teeth')).toBe('gear-lib')
		const reachability = {
			block: {
				labels: { 'Block size': 'active' as const },
				globals: {},
				imports: ['tsculpt'],
				sources: ['tsculpt'],
				uncertain: false,
			},
		}
		const discovery = {
			'lib:gear-lib:Teeth': libraryReachabilityDiscovery(reachability, 'gear-lib')!,
		}
		expect(discovery['lib:gear-lib:Teeth']?.perExport).toEqual({})
		expect(derivedReadsForExport(ev.reads, reachability, 'block')).toEqual([])
		const entries = [
			{
				key: 'lib:gear-lib:Teeth',
				label: 'Teeth',
				config: lib['lib:gear-lib:Teeth']!,
				source: 'library' as const,
				namespace: 'gear-lib',
			},
		]
		for (const opts of [
			{ readKeys: ev.reads, derivedReadKeys: [] },
			{ readKeys: [], derivedReadKeys: ev.reads },
		]) {
			expect(
				classifyParameters({
					entries,
					discovery,
					selectedExport: 'block',
					...opts,
				})
			).toEqual([])
			expect(
				classifyParameters({
					entries,
					discovery,
					selectedExport: 'block',
					includeHidden: true,
					...opts,
				})[0]?.status
			).toBe('hidden')
		}
	})

	it('[P1 round3] lib keys in model config props never duplicate or reveal unused library controls', () => {
		const lib = namespacedLibraryConfig('gear-lib', { Teeth: cfg() })
		// Simulate EntryViewer's old merged model config containing both props.
		const parametersConfig = { 'model:Block size': cfg(), ...lib }
		const libraryConfig = { ...lib }
		const parts = splitParameterConfigs(parametersConfig, libraryConfig)
		expect(Object.keys(parts.model)).toEqual(['model:Block size'])
		expect(Object.keys(parts.library)).toEqual(['lib:gear-lib:Teeth'])
		const reachability = {
			block: {
				labels: { 'Block size': 'active' as const },
				globals: {},
				imports: [],
				sources: ['tsculpt'],
				uncertain: true,
			},
		}
		const modelEntries = Object.entries(parts.model).map(([key, config]) => ({
			key,
			label: key.startsWith('model:') ? key.slice('model:'.length) : key,
			config,
			source: 'model' as const,
		}))
		const libraryEntries = Object.entries(parts.library).map(([key, config]) => ({
			key,
			label: key.replace(/^lib:[^:]+:/, ''),
			config,
			source: 'library' as const,
			namespace: config.namespace ?? key.split(':')[1],
		}))
		const discovery: Record<string, any> = {}
		for (const e of modelEntries)
			discovery[e.key] = reachabilityDiscovery(reachability, e.label, 'label')!
		for (const e of libraryEntries)
			discovery[e.key] = libraryReachabilityDiscovery(reachability, e.namespace!)!
		const classified = classifyParameters({
			entries: [...modelEntries, ...libraryEntries],
			discovery,
			selectedExport: 'block',
		})
		// Only the model control is visible; the unused library control stays hidden
		// despite the uncertain export (and never appears as a model entry).
		expect(classified.map((c) => c.key)).toEqual(['model:Block size'])
		expect(classified.find((c) => c.key === 'lib:gear-lib:Teeth')).toBeUndefined()
		expect(classified.filter((c) => c.source === 'library')).toEqual([])
		const withHidden = classifyParameters({
			entries: [...modelEntries, ...libraryEntries],
			discovery,
			selectedExport: 'block',
			includeHidden: true,
		})
		expect(withHidden.filter((c) => c.key === 'lib:gear-lib:Teeth')).toHaveLength(1)
		expect(withHidden.find((c) => c.key === 'lib:gear-lib:Teeth')?.status).toBe('hidden')
		expect(withHidden.filter((c) => c.source === 'library')).toHaveLength(1)
	})

	it('[P2 round3] uncertain selected export does not borrow sibling derived reads', () => {
		const config: ParametersConfig = {
			X: cfg(),
			Y: cfg({ default: 2, derived: { expression: 'X * 2' } }),
		}
		const ev = evaluateDerivedParameters(config, { X: 2, Y: 4 })
		expect(ev.reads).toContain('X')
		expect(ev.readOwners.X).toEqual(['Y'])
		const reachability = {
			E: {
				labels: { X: 'conditional' as const },
				globals: {},
				imports: [],
				sources: [],
				derived: {},
				uncertain: true,
			},
			F: {
				labels: { X: 'conditional' as const, Y: 'active' as const },
				globals: {},
				imports: [],
				sources: [],
				derived: { Y: ['X'] },
				uncertain: false,
			},
		}
		// X was read by sibling F's derived Y, not by E.
		expect(derivedReadsForExport(ev.reads, reachability, 'E')).toEqual([])
		// F owns the derived expression, so its read is retained.
		expect(derivedReadsForExport(ev.reads, reachability, 'F')).toEqual(['X'])
		const entries = [{ key: 'X', label: 'X', config: cfg(), source: 'model' as const }]
		const discovery = { X: reachabilityDiscovery(reachability, 'X', 'label')! }
		const forE = classifyParameters({
			entries,
			discovery,
			selectedExport: 'E',
			derivedReadKeys: derivedReadsForExport(ev.reads, reachability, 'E'),
		})
		expect(forE[0]?.status).toBe('conditional')
		// Without ownership metadata, the uncertain export still cannot upgrade a
		// conditional read from an un-attributed derived evaluation.
		expect(derivedReadsForExport(['X'], reachability, 'E')).toEqual([])
	})

	it('[P2 round4] library derived reads require package reference and owner attribution', () => {
		const config: ParametersConfig = {
			'F-derived': cfg({ derived: { expression: `'lib:gear-lib:Teeth' * 2` } }),
			'lib:gear-lib:Teeth': cfg({ default: 12 }),
		}
		const ev = evaluateDerivedParameters(config, {
			'F-derived': 24,
			'lib:gear-lib:Teeth': 12,
		})
		expect(ev.reads).toContain('lib:gear-lib:Teeth')
		expect(ev.readOwners['lib:gear-lib:Teeth']).toEqual(['F-derived'])
		const reachability = {
			E: {
				labels: {},
				globals: {},
				imports: ['gear'],
				sources: ['gear-lib'],
				derived: {},
				uncertain: false,
			},
			F: {
				labels: { 'F-derived': 'active' as const },
				globals: {},
				imports: ['gear'],
				sources: ['gear-lib'],
				derived: { 'F-derived': ['lib:gear-lib:Teeth'] },
				uncertain: false,
			},
		}
		// E also references the package, but F's derived expression is the owner.
		expect(derivedReadsForExport(ev.reads, reachability, 'E')).toEqual([])
		expect(derivedReadsForExport(ev.reads, reachability, 'F')).toEqual(['lib:gear-lib:Teeth'])
		const discovery = {
			'lib:gear-lib:Teeth': libraryReachabilityDiscovery(reachability, 'gear-lib')!,
		}
		const entries = [
			{
				key: 'lib:gear-lib:Teeth',
				label: 'Teeth',
				config: config['lib:gear-lib:Teeth']!,
				source: 'library' as const,
				namespace: 'gear-lib',
			},
		]
		const forE = classifyParameters({
			entries,
			discovery,
			selectedExport: 'E',
			derivedReadKeys: derivedReadsForExport(ev.reads, reachability, 'E'),
		})
		expect(forE[0]?.status).toBe('conditional')
		const forF = classifyParameters({
			entries,
			discovery,
			selectedExport: 'F',
			derivedReadKeys: derivedReadsForExport(ev.reads, reachability, 'F'),
		})
		expect(forF[0]?.status).toBe('active')
		// A library package's own derived expression reads its control: any export
		// referencing that package may claim the read.
		const libOwnedConfig: ParametersConfig = {
			'lib:gear-lib:Teeth': cfg({ default: 12 }),
			'lib:gear-lib:Gap': cfg({ default: 2, derived: { expression: `'lib:gear-lib:Teeth' / 6` } }),
		}
		const libEv = evaluateDerivedParameters(libOwnedConfig, {
			'lib:gear-lib:Teeth': 12,
			'lib:gear-lib:Gap': 2,
		})
		expect(libEv.readOwners['lib:gear-lib:Teeth']).toEqual(['lib:gear-lib:Gap'])
		expect(derivedReadsForExport(libEv.reads, reachability, 'E')).toEqual(['lib:gear-lib:Teeth'])
	})

	it('[P2 round4] bare model derived reads do not activate namespaced library controls', () => {
		const reachability = {
			e: {
				labels: { Teeth: 'conditional' as const },
				globals: {},
				imports: ['gear'],
				sources: ['gear-lib'],
				uncertain: false,
			},
		}
		const entries = [
			{
				key: 'model:Teeth',
				label: 'Teeth',
				config: cfg(),
				source: 'model' as const,
			},
			{
				key: 'lib:gear-lib:Teeth',
				label: 'Teeth',
				config: cfg(),
				source: 'library' as const,
				namespace: 'gear-lib',
			},
		]
		const discovery = {
			'model:Teeth': reachabilityDiscovery(reachability, 'Teeth', 'label')!,
			'lib:gear-lib:Teeth': libraryReachabilityDiscovery(reachability, 'gear-lib')!,
		}
		// Parameters.vue expands a model derived read "Teeth" into both the
		// model-prefixed key and the bare label. The bare label must only match
		// model/builtin entries, never the library entry with stripped label Teeth.
		const classified = classifyParameters({
			entries,
			discovery,
			selectedExport: 'e',
			derivedReadKeys: ['model:Teeth', 'Teeth'],
		})
		const byKey = Object.fromEntries(classified.map((c) => [c.key, c]))
		expect(byKey['model:Teeth']?.status).toBe('active')
		expect(byKey['lib:gear-lib:Teeth']?.status).toBe('conditional')
		// Conversely a library namespaced read matches only the library entry.
		const libRead = classifyParameters({
			entries,
			discovery,
			selectedExport: 'e',
			derivedReadKeys: ['lib:gear-lib:Teeth'],
		})
		const libByKey = Object.fromEntries(libRead.map((c) => [c.key, c]))
		expect(libByKey['model:Teeth']?.status).toBe('conditional')
		expect(libByKey['lib:gear-lib:Teeth']?.status).toBe('active')
	})

	it('uses JSDoc caption with property identifier fallback without leaking model: prefix', () => {
		const classified = classifyParameters({
			entries: [
				{
					key: 'model:rodDiameter',
					label: 'rodDiameter',
					config: cfg({ default: 18 }),
					source: 'model',
				},
				{
					key: 'model:target.x',
					label: 'X position',
					config: cfg({ caption: 'X position', help: 'Horizontal offset' }),
					source: 'model',
				},
			],
			selectedExport: 'part',
		})
		expect(classified[0]!.caption).toBe('rodDiameter')
		expect(classified[0]!.config.caption).toBeUndefined()
		expect(classified[1]!.caption).toBe('X position')
		const searched = classifyParameters({
			entries: [
				{
					key: 'model:target.x',
					label: 'X position',
					config: cfg({ caption: 'X position', help: 'Horizontal offset' }),
					source: 'model',
				},
			],
			selectedExport: 'part',
			search: 'horizontal offset',
		})
		expect(searched.map((p) => p.key)).toEqual(['model:target.x'])
	})

	it('[P2] loop-body reads are conditional; init/iterator reads stay active', () => {
		const { reachability } = extractParameterMetadata(`
export function m({
	'Count': count = 3 as any,
	'In body': inBody = 1 as any,
	'In iter': inIter = [1] as any,
	'After': after = 1 as any,
} = {}) {
	let total = after
	for (let i = 0; i < count; i++) total += inBody
	for (const x of inIter) total += inBody
	return total
}
`)
		expect(reachability.m!.labels['In body']).toBe('conditional')
		expect(reachability.m!.labels.Count).toBe('active')
		expect(reachability.m!.labels['In iter']).toBe('active')
		expect(reachability.m!.labels.After).toBe('active')
	})
})
