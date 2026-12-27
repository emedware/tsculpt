import { describe, expect, it, vi } from 'vitest'
import { union } from '../algorithms'
import { generation, withGlobals } from '../globals'
import type { GenerationParameters } from '../globals'
import { box, circle, sphere, square } from '../public'
import { v3 } from '../types/builders'
import { Matrix3 } from '../types/bunches'
import type { AMesh } from '../types/mesh'
import {
	RuntimeComputation,
	createDerivedComputation,
	invalidateComputations,
	invalidateComputationsForParameters,
	invalidatePreviewCache,
} from './base'
import { computed } from './decorators'
import { computedClass, lift } from './factories'
import { computedRegistry } from './registry'
import type { Computed } from './types'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Mirrors the worker render path: selective invalidation inside withGlobals
 * (which serializes renders), then compute. Overlapping renders therefore
 * cannot invalidate or share a pending promise across parameters.
 */
async function render<T>(
	node: { compute(): Promise<T> },
	parameters: Partial<GenerationParameters>
): Promise<T> {
	return withGlobals(() => {
		invalidateComputationsForParameters(node as never, parameters)
		return node.compute()
	}, parameters)
}

describe('preview computation caching across parameters', () => {
	it('reuses the unchanged branch and recomputes only the affected branch', async () => {
		let grainCalls = 0
		let edgeCalls = 0
		let rootCalls = 0
		const grainBranch = lift(
			() => {
				grainCalls += 1
				return generation.grain * 10
			},
			{ previewEligible: true }
		)()
		const edgeBranch = lift(
			() => {
				edgeCalls += 1
				return generation.maxEdgeLength * 100
			},
			{ previewEligible: true }
		)()
		const root = lift(
			(a: number, b: number) => {
				rootCalls += 1
				return a + b
			},
			{ previewEligible: true }
		)(grainBranch, edgeBranch)

		expect(await render(root, { grain: 0.5, maxEdgeLength: 0 })).toBe(5)
		expect([grainCalls, edgeCalls, rootCalls]).toEqual([1, 1, 1])

		// Only grain changed: edge branch is reused, result matches fresh evaluation.
		expect(await render(root, { grain: 0.25, maxEdgeLength: 0 })).toBe(2.5)
		expect([grainCalls, edgeCalls]).toEqual([2, 1])

		// Only maxEdgeLength changed: grain branch is reused.
		expect(await render(root, { grain: 0.25, maxEdgeLength: 0.1 })).toBe(12.5)
		expect([grainCalls, edgeCalls]).toEqual([2, 2])

		// No parameter change: nothing recomputes.
		const before = rootCalls
		expect(await render(root, { grain: 0.25, maxEdgeLength: 0.1 })).toBe(12.5)
		expect(rootCalls).toBe(before)
	})

	it('preserves dynamic generation reads (only keys actually read invalidate)', async () => {
		let calls = 0
		const node = lift(
			() => {
				calls += 1
				return generation.grain > 0.3 ? generation.maxEdgeLength : -1
			},
			{ previewEligible: true }
		)()

		expect(await render(node, { grain: 0.5, maxEdgeLength: 10 })).toBe(10)
		expect(await render(node, { grain: 0.5, maxEdgeLength: 20 })).toBe(20)
		expect(calls).toBe(2)

		// Low-grain branch never reads maxEdgeLength, so changing it reuses.
		expect(await render(node, { grain: 0.1, maxEdgeLength: 20 })).toBe(-1)
		expect(calls).toBe(3)
		expect(await render(node, { grain: 0.1, maxEdgeLength: 99 })).toBe(-1)
		expect(calls).toBe(3)
	})

	it('re-evaluates mutable/opaque (ineligible) computations on parameter changes', async () => {
		let mutable = 1
		let opaqueCalls = 0
		const opaque = lift(() => {
			opaqueCalls += 1
			return mutable
		})()

		expect(await render(opaque, { grain: 0.5, maxEdgeLength: 0 })).toBe(1)
		mutable = 2
		// An unrelated parameter change still re-evaluates: no safe reuse info.
		expect(await render(opaque, { grain: 0.25, maxEdgeLength: 0 })).toBe(2)
		expect(opaqueCalls).toBe(2)

		// Ineligible even when its generation read is unchanged.
		let mixedCalls = 0
		const mixed = lift(() => {
			mixedCalls += 1
			return generation.grain + mutable
		})()
		expect(await render(mixed, { grain: 0.5, maxEdgeLength: 0 })).toBe(2.5)
		mutable = 10
		expect(await render(mixed, { grain: 0.5, maxEdgeLength: 5 })).toBe(10.5)
		expect(mixedCalls).toBe(2)
	})

	it('does not cache failures and retries on the next render', async () => {
		let calls = 0
		const node = lift(
			() => {
				calls += 1
				if (calls === 1) throw new Error('boom')
				return generation.grain
			},
			{ previewEligible: true }
		)()

		await expect(render(node, { grain: 0.5, maxEdgeLength: 0 })).rejects.toThrow('boom')
		expect(await render(node, { grain: 0.5, maxEdgeLength: 0 })).toBe(0.5)
		expect(calls).toBe(2)
		// Success is cached/snapshotted normally afterwards.
		expect(await render(node, { grain: 0.5, maxEdgeLength: 0 })).toBe(0.5)
		expect(calls).toBe(2)
	})

	it('restores snapshots on slider back-and-forth until the preview cache is invalidated', async () => {
		let calls = 0
		const node = lift(
			() => {
				calls += 1
				return generation.grain * 2
			},
			{ previewEligible: true }
		)()

		expect(await render(node, { grain: 0.5, maxEdgeLength: 0 })).toBe(1)
		expect(await render(node, { grain: 0.25, maxEdgeLength: 0 })).toBe(0.5)
		expect(calls).toBe(2)
		// Slider returns to a previously computed value: snapshot restored, no recompute.
		expect(await render(node, { grain: 0.5, maxEdgeLength: 0 })).toBe(1)
		expect(calls).toBe(2)

		// Reload/backend invalidation drops snapshots.
		invalidatePreviewCache()
		invalidateComputations(node)
		expect(await render(node, { grain: 0.5, maxEdgeLength: 0 })).toBe(1)
		expect(calls).toBe(3)
	})

	it('recomputes a derived node when a dependency value changed, even if its own reads did not', async () => {
		let sourceCalls = 0
		let derivedCalls = 0
		const source = lift(
			() => {
				sourceCalls += 1
				return generation.grain
			},
			{ previewEligible: true }
		)()
		const derived = createDerivedComputation(
			[source],
			([value]) => {
				derivedCalls += 1
				return (value as number) * 3
			},
			{ previewEligible: true }
		)

		expect(await render(derived, { grain: 0.5, maxEdgeLength: 0 })).toBe(1.5)
		expect(await render(derived, { grain: 0.25, maxEdgeLength: 0 })).toBe(0.75)
		expect([sourceCalls, derivedCalls]).toEqual([2, 2])
		// Back to the first grain: derived snapshot must not be restored across
		// the source's intervening recomputation with a different result identity;
		// the result is still equivalent to a fresh evaluation.
		expect(await render(derived, { grain: 0.5, maxEdgeLength: 0 })).toBe(1.5)
	})

	it('constant circle export observes changed grain and reuses when only unrelated parameters change', async () => {
		const constant = circle({ radius: 1 })
		// maxEdgeLength now bounds automatic circle sampling too, so it is no
		// longer an unrelated parameter for a circle; use a key nothing reads.
		const params = (grain: number, unrelated: number) => ({ grain, unrelatedParam: unrelated })

		const first = await render(constant, params(0.5, 0))
		const firstCount = first[0].polygon.length

		// Unrelated parameter: same cached geometry object.
		const reused = await render(constant, params(0.5, 5))
		expect(reused).toBe(first)

		// Changed grain: new tessellation, equivalent to a fresh constant at that grain.
		const changed = await render(constant, params(0.1, 5))
		const fresh = await withGlobals(() => circle({ radius: 1 }).compute(), params(0.1, 5))
		expect(changed[0].polygon.length).toBe(fresh[0].polygon.length)
		expect(changed[0].polygon.length).not.toBe(firstCount)
		expect(changed).not.toBe(first)
	})

	it('explicit invalidate() drops snapshots (no restore without an epoch bump)', async () => {
		let calls = 0
		const node = lift(
			() => {
				calls += 1
				return generation.grain * 2
			},
			{ previewEligible: true }
		)()

		expect(await render(node, { grain: 0.5, maxEdgeLength: 0 })).toBe(1)
		expect(await render(node, { grain: 0.25, maxEdgeLength: 0 })).toBe(0.5)
		expect(calls).toBe(2)
		// Explicit invalidation drops snapshots: returning to grain 0.5 recomputes
		// instead of restoring the snapshot taken earlier.
		node.invalidate()
		expect(await render(node, { grain: 0.5, maxEdgeLength: 0 })).toBe(1)
		expect(calls).toBe(3)

		// Same for subtree invalidation.
		expect(await render(node, { grain: 0.25, maxEdgeLength: 0 })).toBe(0.5)
		expect(calls).toBe(4)
		invalidateComputations(node)
		expect(await render(node, { grain: 0.25, maxEdgeLength: 0 })).toBe(0.5)
		expect(calls).toBe(5)
	})

	it('overlapping renders each observe their own parameters', async () => {
		let calls = 0
		const node = lift(
			async () => {
				calls += 1
				await sleep(10)
				return generation.grain
			},
			{ previewEligible: true }
		)()

		const [first, second] = await Promise.all([
			render(node, { grain: 0.5, maxEdgeLength: 0 }),
			render(node, { grain: 0.25, maxEdgeLength: 0 }),
		])
		expect(first).toBe(0.5)
		expect(second).toBe(0.25)
		expect(calls).toBe(2)
		// Settled result for the second render is the cached one afterwards.
		expect(await render(node, { grain: 0.25, maxEdgeLength: 0 })).toBe(0.25)
		expect(calls).toBe(2)
	})

	it('a pending promise is not treated as a reusable cache entry', async () => {
		let calls = 0
		let release!: () => void
		const gate = new Promise<void>((resolve) => {
			release = resolve
		})
		const node = lift(
			async () => {
				calls += 1
				await gate
				return generation.grain
			},
			{ previewEligible: true }
		)()

		const pending = withGlobals(() => node.compute(), { grain: 0.5, maxEdgeLength: 0 })
		await sleep(0)
		expect(calls).toBe(1)
		// Parameter-driven invalidation while pending: the pending caller keeps
		// its own outcome, but the result must not become the cached entry.
		invalidateComputationsForParameters(node as never, { grain: 0.25, maxEdgeLength: 0 })
		release()
		expect(await pending).toBe(0.5)
		expect(await render(node, { grain: 0.25, maxEdgeLength: 0 })).toBe(0.25)
		expect(calls).toBe(2)
	})

	it('concurrent async leaves never serve stale reads to each other', async () => {
		let grainCalls = 0
		let edgeCalls = 0
		const grainLeaf = lift(
			async () => {
				grainCalls += 1
				await sleep(10)
				return generation.grain * 10
			},
			{ previewEligible: true }
		)()
		const edgeLeaf = lift(
			async () => {
				edgeCalls += 1
				await sleep(1)
				return generation.maxEdgeLength * 100
			},
			{ previewEligible: true }
		)()

		const [g1, e1] = await withGlobals(
			() => Promise.all([grainLeaf.compute(), edgeLeaf.compute()]),
			{ grain: 0.5, maxEdgeLength: 1 }
		)
		expect([g1, e1]).toEqual([5, 100])

		// Grain changed: the grain leaf must not serve its stale pending-era value.
		const g2 = await render(grainLeaf, { grain: 0.25, maxEdgeLength: 1 })
		expect(g2).toBe(2.5)
		expect(grainCalls).toBe(2)
		// Edge leaf result stays correct under the new parameters.
		expect(await render(edgeLeaf, { grain: 0.25, maxEdgeLength: 2 })).toBe(200)
	})

	it('user computedClasses are not preview-eligible by default', async () => {
		let mutable = 1
		let calls = 0
		class MutableBase {
			public constructor(readonly value: number) {}
			@computed()
			public read(): number {
				calls += 1
				return this.value + mutable
			}
		}
		const Mutable = computedClass(MutableBase)
		const node = new Mutable(10).read()

		expect(await render(node, { grain: 0.5, maxEdgeLength: 0 })).toBe(11)
		mutable = 100
		// Ineligible: a parameter change re-evaluates instead of reusing, so the
		// mutable closure value is observed.
		expect(await render(node, { grain: 0.25, maxEdgeLength: 0 })).toBe(110)
		expect(calls).toBe(2)
	})

	it('mutated plain spec input defeats cache/snapshot reuse', async () => {
		let calls = 0
		const spec = { height: 1 }
		const node = lift(
			(input: { height: number }) => {
				calls += 1
				return input.height * 2 + generation.grain
			},
			{ previewEligible: true }
		)(spec)

		expect(await render(node, { grain: 0.5, maxEdgeLength: 0 })).toBe(2.5)
		spec.height = 10
		// Same parameters, mutated plain input: must recompute, not serve stale.
		expect(await render(node, { grain: 0.5, maxEdgeLength: 0 })).toBe(20.5)
		expect(calls).toBe(2)
		// And the new spec is snapshotted for slider revisits.
		expect(await render(node, { grain: 0.25, maxEdgeLength: 0 })).toBe(20.25)
		const before = calls
		expect(await render(node, { grain: 0.5, maxEdgeLength: 0 })).toBe(20.5)
		expect(calls).toBe(before)
	})

	it('replacing a registered facade invalidates preview snapshots (reload wiring)', async () => {
		class DummyBase {}
		const FacadeA = computedClass(DummyBase, { autoRegister: false })
		const FacadeB = computedClass(DummyBase, { autoRegister: false })
		computedRegistry.register(DummyBase, FacadeA)

		let calls = 0
		const node = lift(
			() => {
				calls += 1
				return generation.grain
			},
			{ previewEligible: true }
		)()
		expect(await render(node, { grain: 0.5, maxEdgeLength: 0 })).toBe(0.5)
		expect(await render(node, { grain: 0.25, maxEdgeLength: 0 })).toBe(0.25)
		expect(calls).toBe(2)

		// Facade/source identity replaced: snapshots from the old epoch must not
		// restore on the way back, even though this is only the selective path.
		computedRegistry.register(DummyBase, FacadeB)
		expect(await render(node, { grain: 0.5, maxEdgeLength: 0 })).toBe(0.5)
		expect(calls).toBe(3)
	})

	it('benchmark: slider sequence matches fresh evaluation element-by-element with snapshot reuse', async () => {
		let calls = 0
		const work = (grain: number) => {
			let acc = 0
			for (let i = 0; i < 2000; i += 1) acc += Math.sin(i * grain)
			return acc
		}
		const node = lift(
			() => {
				calls += 1
				return work(generation.grain)
			},
			{ previewEligible: true }
		)()

		const grains = [0.5, 0.45, 0.4, 0.45, 0.5, 0.5, 0.4]
		const results: number[] = []
		const fresh: number[] = []
		for (const grain of grains) {
			results.push(await render(node, { grain, maxEdgeLength: 0 }))
			fresh.push(await withGlobals(() => work(grain), { grain, maxEdgeLength: 0 }))
		}
		expect(results).toEqual(fresh)
		// Distinct grains computed once each; revisits restore snapshots.
		expect(calls).toBe(new Set(grains).size)
	})

	it('constant circle slider sequence matches fresh geometry element-by-element', async () => {
		const constant = circle({ radius: 1 })
		let previous: Awaited<ReturnType<typeof constant.compute>> | undefined
		let previousGrain: number | undefined
		for (const grain of [0.5, 0.25, 0.5, 0.5, 0.1]) {
			const params = { grain, maxEdgeLength: 0 }
			const cached = await render(constant, params)
			const fresh = await withGlobals(() => circle({ radius: 1 }).compute(), params)
			expect(cached[0].polygon.length).toBe(fresh[0].polygon.length)
			for (let index = 0; index < cached[0].polygon.length; index += 1) {
				expect(cached[0].polygon[index].x).toBeCloseTo(fresh[0].polygon[index].x, 12)
				expect(cached[0].polygon[index].y).toBeCloseTo(fresh[0].polygon[index].y, 12)
			}
			if (previous && grain === previousGrain) {
				// Consecutive identical parameters reuse the settled entry.
				expect(cached).toBe(previous)
			}
			previous = cached
			previousGrain = grain
		}
	})
})

describe('round2 regressions', () => {
	it('Map plain input is content-keyed: mutation defeats reuse, restored content restores snapshot', async () => {
		let calls = 0
		const spec = new Map<string, number>([['h', 1]])
		const node = lift(
			(m: Map<string, number>) => {
				calls += 1
				return (m.get('h') ?? 0) * 2 + generation.grain
			},
			{ previewEligible: true }
		)(spec)

		expect(await render(node, { grain: 0.5, maxEdgeLength: 0 })).toBe(2.5)
		spec.set('h', 10)
		expect(await render(node, { grain: 0.5, maxEdgeLength: 0 })).toBe(20.5)
		expect(calls).toBe(2)
		// Away and back with the mutated content: snapshot for that content restores.
		expect(await render(node, { grain: 0.25, maxEdgeLength: 0 })).toBe(20.25)
		expect(calls).toBe(3)
		const before = calls
		expect(await render(node, { grain: 0.5, maxEdgeLength: 0 })).toBe(20.5)
		expect(calls).toBe(before)
	})

	it('private-field class plain input is opaque: same-param mutation and param changes never restore stale state', async () => {
		class Secret {
			#value: number
			public constructor(value: number) {
				this.#value = value
			}
			public get(): number {
				return this.#value
			}
			public set(value: number): void {
				this.#value = value
			}
		}
		let calls = 0
		const secret = new Secret(3)
		const node = lift(
			(s: Secret) => {
				calls += 1
				return s.get() * 10 + generation.grain
			},
			{ previewEligible: true }
		)(secret)

		expect(await render(node, { grain: 0.5, maxEdgeLength: 0 })).toBe(30.5)
		secret.set(9)
		// Same parameters, mutated private state: the opaque input cannot be
		// proven unchanged, so reuse must be defeated and mutation observed.
		expect(await render(node, { grain: 0.5, maxEdgeLength: 0 })).toBe(90.5)
		expect(calls).toBe(2)
		// Parameter change invalidates; the grain-0.5 snapshot from the opaque
		// input must not restore, so recomputation observes the current state.
		expect(await render(node, { grain: 0.25, maxEdgeLength: 0 })).toBe(90.25)
		expect(await render(node, { grain: 0.5, maxEdgeLength: 0 })).toBe(90.5)
		expect(calls).toBe(4)
	})

	it('literal opaque-shaped strings are plain data and do not alias opaque tokens', async () => {
		let calls = 0
		const spec = { label: 'opaque#1#1' }
		const node = lift(
			(input: { label: string }) => {
				calls += 1
				return `${input.label}:${generation.grain}`
			},
			{ previewEligible: true }
		)(spec)

		expect(await render(node, { grain: 0.5, maxEdgeLength: 0 })).toBe('opaque#1#1:0.5')
		// Old regex normalization collapsed 'opaque#1#1'/'opaque#1#2' to the
		// same key; structured fingerprints keep plain strings distinct.
		spec.label = 'opaque#1#2'
		expect(await render(node, { grain: 0.5, maxEdgeLength: 0 })).toBe('opaque#1#2:0.5')
		expect(calls).toBe(2)
	})

	it('concurrent compute() after selective invalidation shares one in-flight promise and one run', async () => {
		let calls = 0
		const node = lift(
			async () => {
				calls += 1
				await sleep(10)
				return generation.grain
			},
			{ previewEligible: true }
		)()
		expect(await render(node, { grain: 0.5, maxEdgeLength: 0 })).toBe(0.5)
		expect(calls).toBe(1)

		const results = await withGlobals(
			() => {
				invalidateComputationsForParameters(node as never, { grain: 0.25, maxEdgeLength: 0 })
				const p1 = node.compute()
				const p2 = node.compute()
				const p3 = node.compute()
				expect(p2).toBe(p1)
				expect(p3).toBe(p1)
				return Promise.all([p1, p2, p3])
			},
			{ grain: 0.25, maxEdgeLength: 0 }
		)
		expect(results).toEqual([0.25, 0.25, 0.25])
		expect(calls).toBe(2)
	})

	it('settled eligible compute() with plain inputs returns the identical promise', async () => {
		let calls = 0
		const node = lift(
			(value: number) => {
				calls += 1
				return value + generation.grain
			},
			{ previewEligible: true }
		)(7)

		let p1!: Promise<number>
		const settled = await withGlobals(
			() => {
				p1 = node.compute()
				return p1
			},
			{ grain: 0.5, maxEdgeLength: 0 }
		)
		expect(settled).toBe(7.5)
		const p2 = node.compute()
		const p3 = node.compute()
		// Same settled promise object, no recomputation for unchanged plain inputs.
		expect(p2).toBe(p1)
		expect(p3).toBe(p2)
		expect(await p2).toBe(7.5)
		expect(calls).toBe(1)
	})

	it('opaque function input is not normalized into a matching reuse key', async () => {
		let value = 7
		let calls = 0
		const callback = () => {
			calls += 1
			return value
		}
		const node = lift((cb: () => number) => cb() + generation.grain, { previewEligible: true })(
			callback
		)

		expect(await render(node, { grain: 0.5, maxEdgeLength: 0 })).toBe(7.5)
		value = 10
		// Same parameters, opaque function input cannot be proven unchanged:
		// reuse must be defeated rather than serving the cached 7.5.
		expect(await render(node, { grain: 0.5, maxEdgeLength: 0 })).toBe(10.5)
		expect(calls).toBe(2)
	})

	it('epoch bump alone (unchanged params) makes a settled entry a miss', async () => {
		let calls = 0
		const node = lift(
			() => {
				calls += 1
				return generation.grain * 2
			},
			{ previewEligible: true }
		)()
		expect(await render(node, { grain: 0.5, maxEdgeLength: 0 })).toBe(1)
		expect(calls).toBe(1)
		// No invalidate()/invalidateComputations: epoch change alone must miss.
		invalidatePreviewCache()
		expect(await render(node, { grain: 0.5, maxEdgeLength: 0 })).toBe(1)
		expect(calls).toBe(2)
	})

	it('snapshot LRU keyed by reads+input: >8 varying inputs evict oldest, newest still restores', async () => {
		let calls = 0
		const spec = { v: 0 }
		const node = lift(
			(s: { v: number }) => {
				calls += 1
				return s.v * 100 + generation.grain
			},
			{ previewEligible: true }
		)(spec)

		for (let v = 0; v <= 8; v += 1) {
			spec.v = v
			expect(await render(node, { grain: 0.5, maxEdgeLength: 0 })).toBe(v * 100 + 0.5)
		}
		expect(calls).toBe(9)

		// v=0 was evicted (9 distinct input keys, cap 8): recomputes.
		spec.v = 0
		expect(await render(node, { grain: 0.5, maxEdgeLength: 0 })).toBe(0.5)
		expect(calls).toBe(10)

		// v=8 snapshot survived: restores without recomputing.
		spec.v = 8
		expect(await render(node, { grain: 0.5, maxEdgeLength: 0 })).toBe(800.5)
		expect(calls).toBe(10)
	})
})

describe('round3 regressions', () => {
	it('nested eligible parent with mutated dependency plain input never returns undefined or stale', async () => {
		let childCalls = 0
		let parentCalls = 0
		const childSpec = { height: 1 }
		const parentSpec = { offset: 1 }
		const child = lift(
			(input: { height: number }) => {
				childCalls += 1
				return input.height * 10 + generation.grain
			},
			{ previewEligible: true }
		)(childSpec)
		const parent = lift(
			(value: number, input: { offset: number }) => {
				parentCalls += 1
				return value + input.offset
			},
			{ previewEligible: true }
		)(child, parentSpec)

		const params = { grain: 0.5, maxEdgeLength: 0 }
		expect(await render(parent, params)).toBe(11.5)
		expect([childCalls, parentCalls]).toEqual([1, 1])

		// Dependency plain input mutates at unchanged params: parent validation
		// must invalidate cleanly and return a real recomputed promise.
		childSpec.height = 5
		expect(await withGlobals(() => parent.compute(), params)).toBe(51.5)
		expect([childCalls, parentCalls]).toEqual([2, 2])

		// Same through the render entry point as well.
		childSpec.height = 7
		expect(await render(parent, params)).toBe(71.5)
		expect([childCalls, parentCalls]).toEqual([3, 3])
	})

	it('epoch bump during in-flight compute does not cache the old result under the new epoch', async () => {
		let calls = 0
		let release!: () => void
		const gate = new Promise<void>((resolve) => {
			release = resolve
		})
		const node = lift(
			async () => {
				calls += 1
				const run = calls
				await gate
				return generation.grain + run * 100
			},
			{ previewEligible: true }
		)()
		const params = { grain: 0.5, maxEdgeLength: 0 }

		const pendingResult = withGlobals(() => node.compute(), params)
		await sleep(0)
		expect(calls).toBe(1)

		invalidatePreviewCache()
		release()

		// The original pending caller still receives its own (old-epoch) outcome.
		expect(await pendingResult).toBe(100.5)

		// The old-epoch result was left uncached: the next render runs afresh
		// and does not tag the old result with the new epoch.
		expect(await render(node, params)).toBe(200.5)
		expect(calls).toBe(2)
	})

	it('deep dependency chain validates synchronously without doubling dependency resolution', async () => {
		const depth = 8
		const calls = new Array<number>(depth).fill(0)
		let node = createDerivedComputation<number>(
			[],
			() => {
				calls[0] += 1
				return generation.grain
			},
			{ previewEligible: true }
		)
		for (let level = 1; level < depth; level += 1) {
			const dependency = node
			const index = level
			node = createDerivedComputation<number>(
				[dependency],
				([value]) => {
					calls[index] += 1
					return (value as number) + 1
				},
				{ previewEligible: true }
			)
		}
		const expected = (grain: number) => grain + (depth - 1)

		const spy = vi.spyOn(RuntimeComputation.prototype, 'compute')
		try {
			expect(await render(node, { grain: 0.5, maxEdgeLength: 0 })).toBe(expected(0.5))
			expect(calls).toEqual(new Array<number>(depth).fill(1))
			expect(spy.mock.calls.length).toBe(depth)

			// Same-parameter render: only the root compute() is invoked; no
			// dependency resolution or async re-validation cascades.
			spy.mockClear()
			expect(await render(node, { grain: 0.5, maxEdgeLength: 0 })).toBe(expected(0.5))
			expect(spy.mock.calls.length).toBe(1)
			expect(calls).toEqual(new Array<number>(depth).fill(1))

			// Parameter change: each node recomputes exactly once.
			spy.mockClear()
			expect(await render(node, { grain: 0.25, maxEdgeLength: 0 })).toBe(expected(0.25))
			expect(spy.mock.calls.length).toBe(depth)
			expect(calls).toEqual(new Array<number>(depth).fill(2))
		} finally {
			spy.mockRestore()
		}
	})
})

describe('round4 regressions', () => {
	it('snapshot restoration validates transitive dependency plain inputs first', async () => {
		let childCalls = 0
		let parentCalls = 0
		const spec = { h: 1 }
		const child = lift(
			(input: { h: number }) => {
				childCalls += 1
				return input.h * 10
			},
			{ previewEligible: true }
		)(spec)
		const parent = lift(
			(value: number) => {
				parentCalls += 1
				return value + generation.grain
			},
			{ previewEligible: true }
		)(child)

		expect(await render(parent, { grain: 0.5, maxEdgeLength: 0 })).toBe(10.5)
		expect([childCalls, parentCalls]).toEqual([1, 1])
		expect(await render(parent, { grain: 0.25, maxEdgeLength: 0 })).toBe(10.25)
		expect([childCalls, parentCalls]).toEqual([1, 2])

		// Child plain input mutates at unchanged parameters while the parent
		// has a matching grain-0.5 snapshot: validation must invalidate the
		// child/parent chain instead of restoring the stale snapshot.
		spec.h = 10
		expect(await render(parent, { grain: 0.5, maxEdgeLength: 0 })).toBe(100.5)
		expect([childCalls, parentCalls]).toEqual([2, 3])
	})

	it('plain input mutated while an async run is in flight is not cached under the post-run fingerprint', async () => {
		let calls = 0
		let release!: () => void
		const gate = new Promise<void>((resolve) => {
			release = resolve
		})
		const spec = { h: 1 }
		const node = lift(
			async (input: { h: number }) => {
				calls += 1
				const seenH = input.h
				await gate
				return seenH * 10 + generation.grain
			},
			{ previewEligible: true }
		)(spec)
		const params = { grain: 0.5, maxEdgeLength: 0 }

		const pending = withGlobals(() => node.compute(), params)
		await sleep(0)
		expect(calls).toBe(1)

		// Mutate the plain input mid-flight; the run read h=1.
		spec.h = 10
		release()
		expect(await pending).toBe(10.5)

		// The result must not be cached as if it were computed for {h:10}:
		// the next compute must rerun and observe h=10.
		expect(await render(node, params)).toBe(100.5)
		expect(calls).toBe(2)
	})

	it('promise input value mutated mid-flight is not cached under the mutated fingerprint', async () => {
		let calls = 0
		let release!: () => void
		let gate = new Promise<void>((resolve) => {
			release = resolve
		})
		const spec = { h: 1 }
		const promise = Promise.resolve(spec)
		const node = lift(
			async (input: { h: number }) => {
				calls += 1
				const seenH = input.h
				await gate
				return seenH * 10 + generation.grain
			},
			{ previewEligible: true }
		)(promise)
		const params = { grain: 0.5, maxEdgeLength: 0 }

		// First run resolves the promise, records its resolution fingerprint and
		// caches normally.
		const first = withGlobals(() => node.compute(), params)
		await sleep(0)
		expect(calls).toBe(1)
		release()
		expect(await first).toBe(10.5)
		expect(await render(node, params)).toBe(10.5)
		expect(calls).toBe(1)

		// Second run starts with the promise already fingerprinted as {h:1}
		// (parameter change forces a miss), then the resolved object mutates
		// while the run is in flight.
		gate = new Promise<void>((resolve) => {
			release = resolve
		})
		const otherParams = { grain: 0.25, maxEdgeLength: 0 }
		const second = render(node, otherParams)
		await sleep(0)
		expect(calls).toBe(2)
		spec.h = 10
		release()
		expect(await second).toBe(10.25)

		// Old result must not be cached under the post-run {h:10} fingerprint.
		expect(await render(node, otherParams)).toBe(100.25)
		expect(calls).toBe(3)
	})

	it('arrays with hidden own properties are opaque: same-param mutation recomputes', async () => {
		let calls = 0
		const spec: number[] = [1]
		Object.defineProperty(spec, 'hidden', {
			value: 1,
			enumerable: false,
			writable: true,
			configurable: true,
		})
		const node = lift(
			(input: number[]) => {
				calls += 1
				const hidden = (input as number[] & { hidden: number }).hidden
				return input[0] + hidden + generation.grain
			},
			{ previewEligible: true }
		)(spec)

		expect(await render(node, { grain: 0.5, maxEdgeLength: 0 })).toBe(2.5)
		Object.defineProperty(spec, 'hidden', {
			value: 10,
			enumerable: false,
			writable: true,
			configurable: true,
		})
		// Same parameters, hidden array property mutated: must recompute.
		expect(await render(node, { grain: 0.5, maxEdgeLength: 0 })).toBe(11.5)
		expect(calls).toBe(2)
	})
})

describe('round5 regressions', () => {
	it('Vector inputs are content-fingerprinted: reuse, snapshots, and element mutation detection', async () => {
		let calls = 0
		const vector = v3(1, 2, 3)
		const node = lift(
			(v: typeof vector) => {
				calls += 1
				return v.x + v.y * 10 + v.z * 100 + generation.grain
			},
			{ previewEligible: true }
		)(vector)
		const params = { grain: 0.5, maxEdgeLength: 0 }

		expect(await render(node, params)).toBe(321.5)
		expect(calls).toBe(1)
		// Same parameters: vector input is stable, reuse without recomputing.
		expect(await render(node, params)).toBe(321.5)
		expect(calls).toBe(1)
		// Slider change recomputes once; returning restores the snapshot.
		expect(await render(node, { grain: 0.25, maxEdgeLength: 0 })).toBe(321.25)
		expect(calls).toBe(2)
		expect(await render(node, params)).toBe(321.5)
		expect(calls).toBe(2)
		// Same parameters, element mutation: content fingerprint defeats reuse.
		vector[0] = 5
		expect(await render(node, params)).toBe(325.5)
		expect(calls).toBe(3)
	})

	it('box with Vector3 spec reuses and snapshots; translate keeps settled promise identity', async () => {
		const params = { grain: 0.5, maxEdgeLength: 0 }
		const b = box({ center: v3(1, 2, 3) })
		const firstBox = await render(b, params)
		// Same-parameter render reuses the vector-keyed settled entry.
		expect(await render(b, params)).toBe(firstBox)

		const mesh = b.translate(v3(4, 5, 6))
		let firstPromise!: Promise<unknown>
		const first = await withGlobals(() => {
			firstPromise = mesh.compute()
			return firstPromise
		}, params)
		const second = await withGlobals(() => mesh.compute(), params)
		expect(second).toBe(first)
		expect(await firstPromise).toBe(first)
	})

	it('Matrix inputs are content-fingerprinted and reusable', async () => {
		let calls = 0
		const matrix = new Matrix3()
		const node = lift(
			(m: Matrix3) => {
				calls += 1
				return m.m(0, 0) + m.m(1, 1) + m.m(2, 2) + generation.grain
			},
			{ previewEligible: true }
		)(matrix)
		const params = { grain: 0.5, maxEdgeLength: 0 }

		expect(await render(node, params)).toBe(3.5)
		expect(await render(node, params)).toBe(3.5)
		expect(calls).toBe(1)
		matrix[0] = 2
		expect(await render(node, params)).toBe(4.5)
		expect(calls).toBe(2)
	})

	it('custom Array subclasses remain opaque (private state mutation recomputes)', async () => {
		class HiddenArray extends Array<number> {
			#scale: number
			public constructor(scale: number, ...values: number[]) {
				super(...values)
				this.#scale = scale
			}
			public get scaled(): number {
				return this[0] * this.#scale
			}
			public setScale(scale: number): void {
				this.#scale = scale
			}
		}
		let calls = 0
		const array = new HiddenArray(1, 2, 3)
		const node = lift(
			(value: HiddenArray) => {
				calls += 1
				return value.scaled + generation.grain
			},
			{ previewEligible: true }
		)(array)

		expect(await render(node, { grain: 0.5, maxEdgeLength: 0 })).toBe(2.5)
		array.setScale(10)
		expect(await render(node, { grain: 0.5, maxEdgeLength: 0 })).toBe(20.5)
		expect(calls).toBe(2)
	})

	it('promise-input computation caches after first run and restores snapshots', async () => {
		let calls = 0
		const promise = Promise.resolve({ h: 1 })
		const node = lift(
			async (input: { h: number }) => {
				calls += 1
				await sleep(0)
				return input.h * 10 + generation.grain
			},
			{ previewEligible: true }
		)(promise)
		const params = { grain: 0.5, maxEdgeLength: 0 }

		expect(await render(node, params)).toBe(10.5)
		expect(calls).toBe(1)
		// Second render reuses the cached settled result.
		expect(await render(node, params)).toBe(10.5)
		expect(calls).toBe(1)
		// Parameter change recomputes and stores a snapshot.
		expect(await render(node, { grain: 0.25, maxEdgeLength: 0 })).toBe(10.25)
		expect(calls).toBe(2)
		// Returning restores the snapshot without recomputing.
		expect(await render(node, params)).toBe(10.5)
		expect(calls).toBe(2)
	})
})

describe('round6 regressions', () => {
	it('box.translate(v3) reuses across parameter changes', async () => {
		const translated = box({ center: v3(1, 2, 3) }).translate(v3(4, 5, 6))
		const first = await render(translated, { grain: 0.5, maxEdgeLength: 0 })
		const second = await render(translated, { grain: 0.25, maxEdgeLength: 0 })
		expect(second).toBe(first)
	})

	it('translated branch inside union is reused when the other branch changes', async () => {
		let branchCalls = 0
		const translated = box({ center: v3(1, 2, 3) }).translate(v3(4, 5, 6))
		const branch = lift(
			(value: unknown) => {
				branchCalls += 1
				return value as AMesh
			},
			{ previewEligible: true }
		)(translated) as unknown as Computed<AMesh>
		const other = sphere({ radius: 1 })
		const root = union(branch, other)

		const first = await render(root, { grain: 0.5, maxEdgeLength: 0 })
		expect(branchCalls).toBe(1)
		const second = await render(root, { grain: 0.25, maxEdgeLength: 0 })
		expect(second).not.toBe(first)
		expect(branchCalls).toBe(1)
	})

	it('method chain snapshots across generation parameter round-trip', async () => {
		const node = square({ size: 2 }).fillet(0.1)
		const params = { grain: 0.5, maxEdgeLength: 0 }
		const first = await render(node, params)
		const other = await render(node, { grain: 0.25, maxEdgeLength: 0 })
		expect(other).not.toBe(first)
		expect(await render(node, params)).toBe(first)
	})

	it('Vector own size/normalized props are only skipped when matching the @cached descriptor', async () => {
		let calls = 0
		const vector = v3(1, 2, 3)
		Object.defineProperty(vector, 'size', {
			value: 99,
			enumerable: false,
			writable: true,
			configurable: true,
		})
		const node = lift(
			(value: typeof vector) => {
				calls += 1
				return value.size + generation.grain
			},
			{ previewEligible: true }
		)(vector)
		const params = { grain: 0.5, maxEdgeLength: 0 }

		expect(await render(node, params)).toBe(99.5)
		;(vector as unknown as { size: number }).size = 100
		expect(await render(node, params)).toBe(100.5)
		expect(calls).toBe(2)
	})

	it('Vector @cached size and normalized own props still allow reuse', async () => {
		let calls = 0
		const vector = v3(3, 4, 0)
		void vector.size
		void vector.normalized
		const node = lift(
			(value: typeof vector) => {
				calls += 1
				return value.size + value.normalized.x + generation.grain
			},
			{ previewEligible: true }
		)(vector)
		const params = { grain: 0.5, maxEdgeLength: 0 }

		expect(await render(node, params)).toBe(6.1)
		expect(await render(node, params)).toBe(6.1)
		expect(calls).toBe(1)
	})
})
