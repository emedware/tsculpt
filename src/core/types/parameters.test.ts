import { describe, expect, it } from 'vitest'
import {
	type ParameterBinding,
	deleteModelPathValue,
	findParameterConflicts,
	flattenModelValues,
	formatParameterConflicts,
	hasUnresolvedMetadata,
	nestModelValues,
	parameterBucket,
	reconstructParameterArguments,
	setModelPathValue,
} from './parameters'

const rod = (over: Partial<ParameterBinding> = {}): ParameterBinding => ({
	label: 'Rod diameter',
	path: ['Rod diameter'],
	binding: 'rodDiameter',
	exportName: 'pin',
	config: { default: 18, type: 'Decimal', args: [10, 30] },
	...over,
})

describe('parameterBucket runtime', () => {
	const positionBucket = parameterBucket({
		/** X position */ x: 0,
		/** Y position */ y: 0,
		/** Steps */ steps: 1,
	})

	it('fills absent/undefined fields in place while preserving provided falsy values and unrelated fields', () => {
		const input: Record<string, unknown> = { x: 0, y: undefined, extra: 'keep' }
		const resolved = positionBucket(input)
		expect(resolved).toBe(input)
		expect(resolved).toEqual({ x: 0, y: 0, steps: 1, extra: 'keep' })
		expect(Object.keys(positionBucket()).sort()).toEqual(['steps', 'x', 'y'])
		expect(positionBucket().x).toBe(0)
		const second = positionBucket()
		second.x = 5
		expect(positionBucket().x).toBe(0)
		expect(positionBucket.defaults).toEqual({ x: 0, y: 0, steps: 1 })
	})

	it('projects explicit fields with pick without filling unpicked fields', () => {
		const footprint = positionBucket.pick('x', 'y')
		expect(footprint.defaults).toEqual({ x: 0, y: 0 })
		const target: Record<string, unknown> = {}
		footprint(target)
		expect(target).toEqual({ x: 0, y: 0 })
		expect('steps' in target).toBe(false)
	})

	it('fills own fields even when inherited properties shadow bucket keys', () => {
		const inheritedBucket = parameterBucket({ toString: 5, x: 1 })
		const own = inheritedBucket()
		expect(Object.prototype.hasOwnProperty.call(own, 'toString')).toBe(true)
		expect(own.toString).toBe(5)
		const supplied = Object.create({ x: 99 }) as Record<string, unknown>
		const resolved = inheritedBucket(supplied as never)
		expect(Object.prototype.hasOwnProperty.call(resolved, 'x')).toBe(true)
		expect(resolved.x).toBe(1)
	})

	it('does not pollute Object.prototype through unsafe path segments', () => {
		const raw = JSON.parse('{"__proto__":{"polluted":1}}') as Record<string, unknown>
		const nested = nestModelValues(flattenModelValues(raw))
		expect(({} as { polluted?: unknown }).polluted).toBeUndefined()
		expect(Object.prototype.hasOwnProperty.call(nested, '__proto__')).toBe(true)
		const target: Record<string, unknown> = {}
		setModelPathValue(target, ['__proto__', 'polluted'], 1)
		expect(({} as { polluted?: unknown }).polluted).toBeUndefined()
		deleteModelPathValue(target, ['__proto__', 'polluted'])
		expect(({} as { polluted?: unknown }).polluted).toBeUndefined()
		expect(Object.prototype.hasOwnProperty.call(target, '__proto__')).toBe(false)
		expect(target).toEqual({})
	})
})

describe('shared parameter declarations (parameter-buckets)', () => {
	it('creates ordinary argument objects and treats prototype names as own properties', () => {
		const args = reconstructParameterArguments(
			[rod({ label: 'constructor', path: ['__proto__', 'constructor'] })],
			{ '__proto__.constructor': 19 }
		)
		expect(Object.getPrototypeOf(args)).toBe(Object.prototype)
		expect(Object.getPrototypeOf(args.__proto__)).toBe(Object.prototype)
		expect(args.__proto__.constructor).toBe(19)
		expect(args.toString()).toBe('[object Object]')
	})

	it('reconstructs nested arguments from matching property paths regardless of export order or binding name', () => {
		const bindings: ParameterBinding[] = [
			rod({
				exportName: 'hangerHub',
				path: ['Dimensions', 'Rod diameter'],
				binding: 'diameter',
			}),
			rod({ exportName: 'foot', path: ['Socket', 'Rod diameter'], binding: 'rodDiameter' }),
			rod(),
		]
		const values = { Dimensions: { 'Rod diameter': 19 }, Socket: { 'Rod diameter': 19 } }
		expect(reconstructParameterArguments(bindings.slice(0, 1), values)).toEqual({
			Dimensions: { 'Rod diameter': 19 },
		})
		expect(reconstructParameterArguments(bindings.slice(1, 2), values)).toEqual({
			Socket: { 'Rod diameter': 19 },
		})
	})

	it('honours an already-nested value and falls back to concrete defaults', () => {
		const bindings = [rod({ path: ['Pin', 'Rod diameter'] })]
		expect(reconstructParameterArguments(bindings, { Pin: { 'Rod diameter': 22 } })).toEqual({
			Pin: { 'Rod diameter': 22 },
		})
		expect(reconstructParameterArguments(bindings, {})).toEqual({
			Pin: { 'Rod diameter': 18 },
		})
	})

	it('treats a {raw} sentinel already stored in values as absent (flat and nested)', () => {
		const flat = [rod()]
		expect(reconstructParameterArguments(flat, { 'Rod diameter': { raw: 'v3(0, 0, 0)' } })).toEqual(
			{
				'Rod diameter': 18,
			}
		)
		const nested = [rod({ path: ['Pin', 'Rod diameter'] })]
		expect(
			reconstructParameterArguments(nested, { Pin: { 'Rod diameter': { raw: 'x' } } })
		).toEqual({ Pin: { 'Rod diameter': 18 } })
		// With no concrete fallback the leaf is omitted entirely, never the sentinel.
		const raw = [rod({ config: { default: { raw: 'expr' }, type: 'Decimal', args: [10, 30] } })]
		expect(reconstructParameterArguments(raw, { 'Rod diameter': { raw: 'expr' } })).toEqual({})
	})

	it('omits unresolved {raw} defaults so the original function default stays authoritative', () => {
		const bindings = [
			rod({
				config: { default: { raw: 'someConstant' }, type: 'Decimal', args: [10, 30] },
			}),
		]
		expect(reconstructParameterArguments(bindings, {})).toEqual({})
		expect(reconstructParameterArguments(bindings, { 'Rod diameter': 21 })).toEqual({
			'Rod diameter': 21,
		})
	})

	it('keeps distinct labels independent even with matching defaults, and group is presentation-only', () => {
		const bindings: ParameterBinding[] = [
			rod(),
			rod({
				label: 'Socket depth',
				path: ['Socket depth'],
				config: { default: 18, type: 'Decimal', args: [10, 30], group: 'Other' },
			}),
			rod({
				exportName: 'foot',
				config: { default: 18, type: 'Decimal', args: [10, 30], group: 'Elsewhere' },
			}),
		]
		expect(findParameterConflicts(bindings)).toEqual([])
	})

	it('reports both declaration paths for conflicting ranges and neither wins by order', () => {
		const a = rod({
			exportName: 'hangerHub',
			path: ['Socket', 'Socket depth'],
			label: 'Socket depth',
			config: { default: 25, type: 'Decimal', args: [20, 30] },
		})
		const b = rod({
			exportName: 'foot',
			path: ['Socket', 'Socket depth'],
			label: 'Socket depth',
			binding: 'depth',
			config: { default: 25, type: 'Decimal', args: [15, 30] },
		})
		for (const order of [
			[a, b],
			[b, a],
		]) {
			const conflicts = findParameterConflicts(order)
			expect(conflicts).toHaveLength(1)
			const text = formatParameterConflicts(conflicts)
			expect(text).toContain('"Socket.Socket depth"')
			expect(text).toContain('hangerHub > Socket.Socket depth')
			expect(text).toContain('foot > Socket.Socket depth')
		}
	})

	it('keeps independent paths separate and reports scalar/group collisions', () => {
		const root = rod({ path: ['x'] })
		const nested = rod({ exportName: 'part', path: ['target', 'x'] })
		expect(findParameterConflicts([root, nested])).toEqual([])
		const collision = findParameterConflicts([
			rod({ path: ['board'] }),
			rod({ path: ['board', 'length'] }),
		])
		expect(collision).toHaveLength(1)
		expect(collision[0]!.kind).toBe('collision')
	})

	it('treats conflicting defaults, types and unresolved shared defaults as conflicts', () => {
		const base = rod()
		const diffDefault = rod({ config: { default: 20, type: 'Decimal', args: [10, 30] } })
		const diffType = rod({ config: { default: 18, type: 'Integer', args: [10, 30] } })
		const rawA = rod({ config: { default: { raw: 'A' }, type: 'Decimal', args: [10, 30] } })
		const rawB = rod({ config: { default: { raw: 'B' }, type: 'Decimal', args: [10, 30] } })
		expect(findParameterConflicts([base, diffDefault])).toHaveLength(1)
		expect(findParameterConflicts([base, diffType])).toHaveLength(1)
		expect(findParameterConflicts([rawA, rawB])).toHaveLength(1)
		expect(findParameterConflicts([rawA, { ...rawA }])).toHaveLength(1)
	})

	it('formats unresolved bounds and Infinity readably in conflict diagnostics (never [object Object])', () => {
		const rawBound = rod({
			config: { default: 5, type: 'Decimal', args: [0, { raw: 'MAX' }] },
		})
		const concrete = rod({
			exportName: 'foot',
			config: { default: 5, type: 'Decimal', args: [0, 10] },
		})
		const text = formatParameterConflicts(findParameterConflicts([rawBound, concrete]))
		expect(text).toContain('Decimal<0, MAX>')
		expect(text).not.toContain('[object Object]')

		const infinite = rod({
			config: { default: 5, type: 'Decimal', args: [0, Number.POSITIVE_INFINITY] },
		})
		const infiniteText = formatParameterConflicts(findParameterConflicts([infinite, concrete]))
		expect(infiniteText).toContain('Decimal<0, Infinity>')
	})

	it('flags unresolved bounds (not only defaults) as unresolved metadata', () => {
		expect(hasUnresolvedMetadata({ default: 5, type: 'Decimal', args: [0, { raw: 'MAX' }] })).toBe(
			true
		)
		expect(hasUnresolvedMetadata({ default: 5, type: 'Decimal', args: [0, 10] })).toBe(false)
		expect(
			hasUnresolvedMetadata({ default: 5, type: 'Decimal', args: [0, Number.POSITIVE_INFINITY] })
		).toBe(false)
	})

	it('treats differing units as a conflict naming both paths', () => {
		const mm = rod({ config: { default: 18, type: 'Decimal', args: [10, 30], unit: 'mm' } })
		const cm = rod({
			exportName: 'foot',
			config: { default: 18, type: 'Decimal', args: [10, 30], unit: 'cm' },
		})
		const conflicts = findParameterConflicts([mm, cm])
		expect(conflicts).toHaveLength(1)
		const text = formatParameterConflicts(conflicts)
		expect(text).toContain('(mm)')
		expect(text).toContain('(cm)')
		// Same unit on both declarations agrees.
		expect(findParameterConflicts([mm, { ...mm, exportName: 'foot' }])).toEqual([])
	})
})
