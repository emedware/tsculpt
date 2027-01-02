import { describe, expect, it } from 'vitest'
import { extractParameterMetadata } from '../vite/paramMetadata'
import { generation, setGenerationForTests, withGlobals } from './globals'
import { globalAddressKey } from './module-globals'
import {
	buildParameterGroupTree,
	classifyParameters,
	evaluateDerivedParameters,
	evaluateParameterExpression,
	parameterSnapshotKey,
	resolveQualityParameters,
	validateParameters,
} from './parameter-workspace'
import type { ParametersConfig } from './types/parameters'

const cfg = (over: Partial<ParametersConfig[string]> = {}): ParametersConfig[string] => ({
	default: 1,
	type: 'Decimal',
	args: [0, 100],
	...over,
})

describe('parameter-workspace globals and reachability', () => {
	const code = `
import { type Decimal, box, sphere } from 'tsculpt'
import { manufacturing } from 'tsculpt/manufacturing'
export function block({ size = 10 as Decimal<1, 20> } = {}) {
	return box({ radius: size })
}
export function curved({
  show = false as boolean,
  radius = 5 as Decimal<1, 20>,
} = {}) {
	return show ? sphere({ radius }) : box({ radius: 1 })
}
export function printPart() {
	return manufacturing.compensationEnabled ? box({ radius: 2 }) : box({ radius: 1 })
}
`
	it('distinguishes model controls from module globals, with reachable/conditional split', () => {
		const { reachability } = extractParameterMetadata(code)
		const grainKey = globalAddressKey({ module: 'tsculpt/generation', path: ['grain'] })
		const compKey = globalAddressKey({
			module: 'tsculpt/manufacturing',
			path: ['compensationEnabled'],
		})
		expect(Object.keys(reachability.block!.globals)).toEqual([])
		expect(reachability.block!.labels.size).toBe('active')
		expect(reachability.curved!.labels.radius).toBe('conditional')
		expect(reachability.curved!.globals[grainKey]).toBe('conditional')
		expect(reachability.printPart!.globals[compKey]).toBe('active')
	})

	it('keeps identical captions in different modules independent by structured address', () => {
		const keyA = globalAddressKey({ module: 'pkg/a', path: ['width'] })
		const keyB = globalAddressKey({ module: 'pkg/b', path: ['width'] })
		const entries = [
			{
				key: keyA,
				label: 'width',
				config: cfg({ caption: 'Width' }),
				source: 'global' as const,
				namespace: 'pkg/a',
			},
			{
				key: keyB,
				label: 'width',
				config: cfg({ caption: 'Width' }),
				source: 'global' as const,
				namespace: 'pkg/b',
			},
		]
		const classified = classifyParameters({
			entries,
			selectedExport: 'default',
			discovery: {},
			readKeys: new Set([keyA]),
		})
		expect(classified.find((e) => e.key === keyA)?.status).toBe('active')
		expect(classified.find((e) => e.key === keyB)?.status).toBe('active')
		expect(keyA).not.toBe(keyB)
		expect(classified.find((e) => e.key === keyA)?.address).toEqual({
			scope: 'global',
			module: 'pkg/a',
			path: ['width'],
		})
		const roots = buildParameterGroupTree(classified)
		expect(roots.map((r) => r.name).sort()).toEqual(['pkg/a', 'pkg/b'])
	})

	it('derives values/reads within a module-global config and validates bounds', () => {
		const config: ParametersConfig = {
			enabled: { default: false, type: 'boolean', args: [] },
			width: { default: 10, type: 'Decimal', args: [0, 20] },
			effective: {
				default: 0,
				type: 'Decimal',
				args: [0, 20],
				readOnly: true,
				derived: { expression: 'enabled * width', dependsOn: ['enabled', 'width'] },
			},
		}
		const evaluated = evaluateDerivedParameters(config, { enabled: true, width: 12 })
		expect(evaluated.ok).toBe(true)
		if (evaluated.ok) {
			expect(evaluated.values.effective).toBe(12)
			expect(evaluated.reads).toContain('width')
		}
		expect(evaluateParameterExpression('enabled ? width : 0', { enabled: false, width: 4 })).toBe(0)
		expect(validateParameters(config, { width: 10 })).toBeTruthy()
	})

	it('evaluates pure arithmetic/comparison/ternary expressions without eval', () => {
		expect(evaluateParameterExpression('clamp(width * 2, 0, 20)', { width: 15 })).toBe(20)
		expect(
			evaluateParameterExpression('enabled && width >= 10 ? 1 : 0', {
				enabled: true,
				width: 12,
			})
		).toBe(1)
		expect(evaluateParameterExpression('abs(a - b) + max(a, b) + round(2.6)', { a: 2, b: 5 })).toBe(
			3 + 5 + 3
		)
		expect(evaluateParameterExpression("'quoted label' + 1", { 'quoted label': 4 })).toBe(5)
		expect(() => evaluateParameterExpression('width +', { width: 1 })).toThrow()
	})

	it('evaluates validation expressions and reports derived cycles cleanly', () => {
		const validationConfig: ParametersConfig = {
			minW: { default: 2, type: 'Decimal', args: [0, 10] },
			maxW: { default: 8, type: 'Decimal', args: [0, 10] },
			size: {
				default: 5,
				type: 'Decimal',
				args: [0, 10],
				validate: { expression: 'size >= minW && size <= maxW', message: 'size out of range' },
			},
		}
		const bad = evaluateDerivedParameters(validationConfig, { minW: 2, maxW: 8, size: 9 })
		expect(bad.ok).toBe(false)
		expect(bad.errors.join('\n')).toMatch(/size out of range/)
		const cycleConfig: ParametersConfig = {
			a: {
				default: 0,
				type: 'Decimal',
				args: [0, 10],
				derived: { expression: 'b + 1', dependsOn: ['b'] },
			},
			b: {
				default: 0,
				type: 'Decimal',
				args: [0, 10],
				derived: { expression: 'a + 1', dependsOn: ['a'] },
			},
		}
		const cycle = evaluateDerivedParameters(cycleConfig, { a: 1, b: 2 })
		expect(cycle.ok).toBe(false)
		expect(cycle.errors.join('\n')).toMatch(/cycle|circular/i)
	})

	it('groups controls under nested config groups and hides unreachable controls', () => {
		const entries = [
			{
				key: 'model:width',
				label: 'width',
				config: cfg({ group: 'Frame > Size', caption: 'Width' }),
				source: 'model' as const,
			},
			{
				key: 'model:gone',
				label: 'gone',
				config: cfg({ caption: 'Gone' }),
				source: 'model' as const,
			},
			{
				key: 'model:otherOnly',
				label: 'otherOnly',
				config: cfg({ caption: 'Other only' }),
				source: 'model' as const,
			},
		]
		const discovery = {
			width: {
				reachable: true,
				exports: ['part'],
				perExport: { part: { status: 'active' as const, uncertain: false } },
			},
			gone: { reachable: false, exports: [] },
			otherOnly: {
				reachable: true,
				exports: ['other'],
				perExport: { other: { status: 'active' as const, uncertain: false } },
			},
		}
		const classified = classifyParameters({
			entries,
			selectedExport: 'part',
			discovery,
			relevantOnly: false,
		})
		expect(classified.find((c) => c.label === 'gone')).toBeUndefined()
		expect(classified.find((c) => c.label === 'otherOnly')?.status).toBe('disabled')
		const roots = buildParameterGroupTree(classified.filter((c) => c.visible))
		expect(roots[0]?.children[0]?.name).toBe('Frame')
		expect(roots[0]?.children[0]?.children[0]?.name).toBe('Size')
	})

	it('resolves independent preview/final quality profiles without mutating inputs', () => {
		expect(
			resolveQualityParameters(
				{ grain: 0.5 },
				{ preview: { grain: 0.25 }, final: { grain: 0.05 } },
				'preview'
			)
		).toEqual({ grain: 0.25 })
		expect(
			resolveQualityParameters(
				{ grain: 0.5 },
				{ preview: { grain: 0.25 }, final: { grain: 0.05 } },
				'final'
			)
		).toEqual({ grain: 0.05 })
	})

	it('tracks generation reads through scopes and snapshots', async () => {
		expect(generation.grain).toBe(0.5)
		const snapA = parameterSnapshotKey({ grain: 0.5 })
		expect(snapA).toBe(parameterSnapshotKey({ grain: 0.5 }))
		await withGlobals(
			async () => {
				expect(generation.grain).toBe(0.25)
			},
			{ grain: 0.25 }
		)
		setGenerationForTests({ grain: 0.5 })
	})
})
