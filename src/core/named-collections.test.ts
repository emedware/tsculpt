import { describe, expect, expectTypeOf, it } from 'vitest'
import {
	type FilletOptions,
	type LoftHolePayload,
	type LoftHolesInput,
	type MatingFeaturePayload,
	type MatingFeaturesInput,
	type MatingPairOptions,
	type NamedCollection,
	type NamedOrAnonymousCollection,
	type RadiusStationPayload,
	normalizeNamedCollection,
} from './index'
import type { LoftSection } from './solid-loft'

type Payload = { at: number; radius: number }

describe('public collection types', () => {
	it('accepts anonymous readonly arrays only as NamedOrAnonymousCollection', () => {
		const anonymous = [{ at: 0, radius: 1 }] as const
		const named: NamedCollection<Payload> = { base: { at: 0, radius: 1 } }
		expectTypeOf(anonymous).toMatchTypeOf<NamedOrAnonymousCollection<Payload>>()
		expectTypeOf(named).toMatchTypeOf<NamedOrAnonymousCollection<Payload>>()
		// @ts-expect-error anonymous arrays are not a NamedCollection
		const notNamed: NamedCollection<Payload> = anonymous
		// @ts-expect-error inline ids are forbidden in record values
		const inlineId: NamedCollection<Payload> = { base: { id: 'base', at: 0, radius: 1 } }
		void notNamed
		void inlineId
	})

	it('keeps required array ids for holes and features while accepting keyed records', () => {
		const holes: LoftHolesInput = [{ id: 'bore', points: [{ x: 0, y: 0 }] }]
		const keyedHoles: LoftSection['holes'] = { bore: { points: [{ x: 0, y: 0 }] } }
		// @ts-expect-error explicit hole arrays require an id
		const anonymousHoles: LoftHolesInput = [{ points: [{ x: 0, y: 0 }] }]
		const features: MatingFeaturesInput = [{ id: 'key', points: [[0, 0]] }]
		const keyedFeatures: MatingFeaturesInput = { key: { points: [[0, 0]] } }
		// @ts-expect-error mating feature arrays require an id
		const anonymousFeatures: MatingFeaturesInput = [{ points: [[0, 0]] }]
		const options: MatingPairOptions = {
			features: { key: { points: [[0, 0]] } },
		}
		const filletOptions: FilletOptions = {
			radiusStations: { base: { at: 0, radius: 1 } },
			stations: { base: { at: 0, radius: 1 } },
		}
		void holes
		void keyedHoles
		void anonymousHoles
		void features
		void keyedFeatures
		void anonymousFeatures
		void options
		void filletOptions
	})

	it('rejects inline ids in keyed payloads for holes, features and stations', () => {
		// @ts-expect-error inline id on keyed hole payload
		const hole: NamedCollection<LoftHolePayload> = { a: { id: 'a', points: [{ x: 0, y: 0 }] } }
		// @ts-expect-error inline id on keyed mating feature payload
		const feature: NamedCollection<MatingFeaturePayload> = { a: { id: 'a', points: [[0, 0]] } }
		// @ts-expect-error inline id on keyed station payload
		const station: NamedCollection<RadiusStationPayload> = { a: { id: 'a', at: 0, radius: 1 } }
		void hole
		void feature
		void station
	})
})

describe('shared collection normalization', () => {
	it('accepts frozen inputs without mutating them and creates fresh identified entries', () => {
		const payload = Object.freeze({ at: 0, radius: 1 })
		const input = Object.freeze({ base: payload, tip: Object.freeze({ at: 10, radius: 3 }) })
		const out = normalizeNamedCollection(input, 'stations')
		expect(out).toEqual([
			{ at: 0, radius: 1, id: 'base' },
			{ at: 10, radius: 3, id: 'tip' },
		])
		expect(out[0]).not.toBe(payload)
		expect('id' in payload).toBe(false)
	})

	it('reads only own enumerable keys and ignores inherited entries', () => {
		const inherited = { hidden: { at: 5, radius: 5 } }
		const record = Object.create(inherited) as Record<string, unknown>
		record.visible = { at: 1, radius: 2 }
		const out = normalizeNamedCollection(record as never, 'stations')
		expect(out).toEqual([{ at: 1, radius: 2, id: 'visible' }])
	})

	it('passes arrays through unchanged and treats an empty record like an empty array', () => {
		const array = Object.freeze([{ id: 'a', at: 0, radius: 1 }])
		expect(normalizeNamedCollection(array, 'stations')).toBe(array)
		expect(normalizeNamedCollection({}, 'stations')).toEqual([])
		expect(normalizeNamedCollection([], 'stations')).toEqual([])
	})

	it('rejects malformed collection values and non-object payloads with collection and key context', () => {
		expect(() => normalizeNamedCollection(null as never, 'stations')).toThrow(
			/stations.*array or a record/
		)
		expect(() => normalizeNamedCollection(42 as never, 'stations')).toThrow(
			/stations.*array or a record/
		)
		expect(() => normalizeNamedCollection({ bad: null } as never, 'mating features')).toThrow(
			/mating features.*"bad".*entry must be an object/
		)
		expect(() => normalizeNamedCollection({ bad: 'nope' } as never, 'mating features')).toThrow(
			/mating features.*"bad".*entry must be an object/
		)
		expect(() => normalizeNamedCollection({ bad: [] } as never, 'mating features')).toThrow(
			/mating features.*"bad".*entry must be an object/
		)
	})

	it('rejects empty keys and conflicting inline ids with collection and key context', () => {
		expect(() => normalizeNamedCollection({ '': { at: 0, radius: 1 } }, 'stations')).toThrow(
			/stations.*non-empty string/
		)
		expect(() =>
			normalizeNamedCollection({ left: { id: 'right', at: 0, radius: 1 } } as never, 'stations')
		).toThrow(/stations.*"left".*inline "id"/)
	})
})
