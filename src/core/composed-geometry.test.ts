import { describe, expect, expectTypeOf, it } from 'vitest'
import { subtract, union } from './algorithms'
import { createDerivedComputation, isComputed } from './computed/base'
import { lift } from './computed/factories'
import type { Computed } from './computed/types'
import { box as boxBase, cylinder as cylinderBase } from './geometries'
import { type ComputableBoxOptions, type ComputableCylinderOptions, box, cylinder } from './public'
import { v3 } from './types/builders'
import type { MeshBase } from './types/mesh'

describe('composable geometry facade', () => {
	it('type-level: box and cylinder accept concrete, deferred and mixed option fields', () => {
		const center = lift(() => v3(1, 2, 3))()
		const radius = lift(() => v3(2, 3, 4))()
		const segments = lift(() => 24)()
		expectTypeOf(box({ radius: v3(1, 1, 1) })).toEqualTypeOf<Computed<MeshBase>>()
		expectTypeOf(box({ radius, center })).toEqualTypeOf<Computed<MeshBase>>()
		expectTypeOf(box([radius, center])).toEqualTypeOf<Computed<MeshBase>>()
		expectTypeOf(cylinder({ radius: 2, height: 5, center, segments })).toEqualTypeOf<
			Computed<MeshBase>
		>()
	})

	it('resolves mixed concrete and deferred operands through the facade', async () => {
		const deferredCenter = lift(() => v3(3, 0, 0))()
		const deferredSegments = lift(() => 16)()
		const computedBox = box({
			radius: v3(2, 3, 4),
			center: deferredCenter,
		})
		const concreteBox = boxBase({ radius: v3(2, 3, 4), center: v3(3, 0, 0) })
		const resolvedBox = await computedBox.compute()
		expect(resolvedBox.analyze().boundingBox).toEqual(concreteBox.analyze().boundingBox)

		const computedCylinder = cylinder({
			radius: 1.5,
			height: 4,
			center: deferredCenter,
			segments: deferredSegments,
		})
		const concreteCylinder = cylinderBase({
			radius: 1.5,
			height: 4,
			center: v3(3, 0, 0),
			segments: 16,
		})
		const resolvedCylinder = await computedCylinder.compute()
		expect(resolvedCylinder.analyze().boundingBox).toEqual(concreteCylinder.analyze().boundingBox)

		const computedTuple = box([lift(() => v3(-1, -2, -3))(), lift(() => v3(1, 2, 3))()])
		expect((await computedTuple.compute()).analyze().boundingBox).toEqual(
			boxBase([v3(-1, -2, -3), v3(1, 2, 3)]).analyze().boundingBox
		)
	})

	it('composes mixed concrete and deferred meshes through patterns, transforms, union and subtract', async () => {
		const concrete: MeshBase = boxBase({ radius: v3(1, 1, 1) })
		const deferred = box({ radius: v3(1, 1, 1) })
		expect(isComputed(deferred)).toBe(true)
		expect(isComputed(deferred.gridArray(v3(2, 1, 1), v3(3, 0, 0)))).toBe(true)

		const merged = union(concrete, deferred)
		expect(isComputed(merged)).toBe(true)
		const mergedResult = (await merged.compute()) as unknown as { inputs?: MeshBase[] }
		expect(mergedResult.inputs?.length ?? 2).toBe(2)
		const cut = subtract(deferred, concrete)
		expect(isComputed(cut)).toBe(true)
		expect(await cut.compute()).toBeTruthy()

		const deferredOffset = lift(() => v3(0, 0, 4))()
		const moved = await deferred.translate(deferredOffset).compute()
		expect(moved.analyze().boundingBox.min[2]).toBeCloseTo(3, 9)
		expect(moved.analyze().boundingBox.max[2]).toBeCloseTo(5, 9)

		const deferredCounts = lift(() => v3(2, 1, 1))()
		const patterned = (await deferred
			.gridArray(deferredCounts, v3(4, 0, 0))
			.compute()) as unknown as { inputs?: MeshBase[] }
		expect(patterned.inputs).toHaveLength(2)
		const boxes = patterned.inputs!.map((mesh) => mesh.bbox())
		expect(Math.min(...boxes.map((box) => box.min[0]))).toBeCloseTo(-1, 9)
		expect(Math.max(...boxes.map((box) => box.max[0]))).toBeCloseTo(5, 9)

		const methodUnion = deferred.union(concrete)
		expect(isComputed(methodUnion)).toBe(true)
		expect(await methodUnion.compute()).toBeTruthy()
		const methodCut = deferred.subtract(concrete)
		expect(isComputed(methodCut)).toBe(true)
		expect(await methodCut.compute()).toBeTruthy()
	})

	it('reuses settled concrete specs and observes computed or mutated option fields', async () => {
		const concrete = box({ radius: v3(2, 2, 2) })
		const settled = await concrete.compute()
		expect(await concrete.compute()).toBe(settled)

		const mutableSpec = { radius: v3(2, 1, 1) }
		const mutable = box(mutableSpec)
		expect((await mutable.compute()).analyze().boundingBox.max[0]).toBeCloseTo(2, 9)
		mutableSpec.radius = v3(3, 1, 1)
		expect((await mutable.compute()).analyze().boundingBox.max[0]).toBeCloseTo(3, 9)

		const holder = { radius: 2 }
		const radius = createDerivedComputation([holder], ([h]) => (h as { radius: number }).radius, {
			previewEligible: true,
		})
		const primitive = box({ radius })
		expect((await primitive.compute()).analyze().boundingBox.max[0]).toBeCloseTo(2, 9)
		holder.radius = 3
		radius.invalidate()
		expect((await primitive.compute()).analyze().boundingBox.max[0]).toBeCloseTo(3, 9)
	})

	it('tracks mutation of box tuple specs between evaluations', async () => {
		const tupleSpec: [ReturnType<typeof v3>, ReturnType<typeof v3>] = [v3(0, 0, 0), v3(1, 1, 1)]
		const tupleBox = box(tupleSpec)
		const first = await tupleBox.compute()
		expect(first.analyze().boundingBox.max).toEqual([1, 1, 1])

		tupleSpec[1] = v3(2, 2, 2)
		const second = await tupleBox.compute()
		expect(second).not.toBe(first)
		expect(second.analyze().boundingBox.max).toEqual([2, 2, 2])
	})

	it('resolves option fields mutated from concrete to computed for box and cylinder', async () => {
		const boxSpec: ComputableBoxOptions = { radius: 3 }
		const mutatedBox = box(boxSpec)
		expect((await mutatedBox.compute()).analyze().boundingBox.max[0]).toBeCloseTo(3, 9)
		boxSpec.radius = lift(() => 5)()
		expect((await mutatedBox.compute()).analyze().boundingBox.max[0]).toBeCloseTo(5, 9)

		const holder = { radius: 6 }
		const liveRadius = createDerivedComputation(
			[holder],
			([h]) => (h as { radius: number }).radius,
			{ previewEligible: true }
		)
		boxSpec.radius = liveRadius
		expect((await mutatedBox.compute()).analyze().boundingBox.max[0]).toBeCloseTo(6, 9)
		holder.radius = 7
		liveRadius.invalidate()
		expect((await mutatedBox.compute()).analyze().boundingBox.max[0]).toBeCloseTo(7, 9)
		boxSpec.radius = 4
		expect((await mutatedBox.compute()).analyze().boundingBox.max[0]).toBeCloseTo(4, 9)

		const cylinderSpec: ComputableCylinderOptions = { radius: 2, height: 4 }
		const mutatedCylinder = cylinder(cylinderSpec)
		const firstCylinder = (await mutatedCylinder.compute()).analyze().boundingBox
		expect(firstCylinder.max[0]).toBeCloseTo(2, 9)
		expect(firstCylinder.max[2]).toBeCloseTo(2, 9)
		cylinderSpec.radius = lift(() => 3)()
		cylinderSpec.height = lift(() => 6)()
		const secondCylinder = (await mutatedCylinder.compute()).analyze().boundingBox
		expect(secondCylinder.max[0]).toBeCloseTo(3, 9)
		expect(secondCylinder.max[2]).toBeCloseTo(3, 9)
		cylinderSpec.radius = 4
		cylinderSpec.height = 8
		const thirdCylinder = (await mutatedCylinder.compute()).analyze().boundingBox
		expect(thirdCylinder.max[0]).toBeCloseTo(4, 9)
		expect(thirdCylinder.max[2]).toBeCloseTo(4, 9)
	})

	it('fingerprints known computations distinctly from undefined and each other', async () => {
		const boxSpec: ComputableBoxOptions = { radius: lift(() => 2)() }
		const computedBox = box(boxSpec)
		expect((await computedBox.compute()).analyze().boundingBox.max[0]).toBeCloseTo(2, 9)
		boxSpec.radius = undefined
		expect((await computedBox.compute()).analyze().boundingBox.max[0]).toBeCloseTo(1, 9)

		const centerSpec: ComputableBoxOptions = { center: lift(() => v3(3, 0, 0))() }
		const centeredBox = box(centerSpec)
		expect((await centeredBox.compute()).analyze().boundingBox.min[0]).toBeCloseTo(2, 9)
		delete centerSpec.center
		expect((await centeredBox.compute()).analyze().boundingBox.min[0]).toBeCloseTo(-1, 9)

		const cylinderSpec: ComputableCylinderOptions = { height: lift(() => 7)() }
		const computedCylinder = cylinder(cylinderSpec)
		expect((await computedCylinder.compute()).analyze().boundingBox.max[2]).toBeCloseTo(3.5, 9)
		cylinderSpec.height = undefined
		expect((await computedCylinder.compute()).analyze().boundingBox.max[2]).toBeCloseTo(1, 9)

		const radiusA = lift(() => v3(2, 1, 1))()
		const radiusB = lift(() => v3(1, 3, 1))()
		const swapSpec: ComputableBoxOptions = { radius: radiusA, center: radiusB }
		const swappedBox = box(swapSpec)
		const first = (await swappedBox.compute()).analyze().boundingBox
		expect(first.min).toEqual([-1, 2, 0])
		expect(first.max).toEqual([3, 4, 2])
		swapSpec.radius = radiusB
		swapSpec.center = radiusA
		const second = (await swappedBox.compute()).analyze().boundingBox
		expect(second.min).toEqual([1, -2, 0])
		expect(second.max).toEqual([3, 4, 2])
	})

	it('resolves replaced deferred option fields without waiting on obsolete dependencies', async () => {
		const rejectedBoxRadius = Promise.reject(new Error('obsolete box radius'))
		rejectedBoxRadius.catch(() => {})
		const boxSpec: ComputableBoxOptions = { radius: rejectedBoxRadius }
		const replacedBox = box(boxSpec)
		boxSpec.radius = 3
		expect((await replacedBox.compute()).analyze().boundingBox.max[0]).toBeCloseTo(3, 9)

		const pendingCylinderRadius = new Promise<number>(() => {})
		const cylinderSpec: ComputableCylinderOptions = {
			radius: pendingCylinderRadius,
			height: 4,
		}
		const replacedCylinder = cylinder(cylinderSpec)
		cylinderSpec.radius = lift(() => 2)()
		cylinderSpec.height = 6
		const cylinderBounds = (await replacedCylinder.compute()).analyze().boundingBox
		expect(cylinderBounds.max[0]).toBeCloseTo(2, 9)
		expect(cylinderBounds.max[2]).toBeCloseTo(3, 9)
	})

	it('ignores undeclared extra spec fields and cyclic references', async () => {
		let extraEvaluations = 0
		const extra = lift(() => {
			extraEvaluations++
			return 99
		})()
		const boxSpec: ComputableBoxOptions & { self?: unknown; extra?: unknown; trap?: unknown } = {
			radius: 3,
			extra,
		}
		boxSpec.self = boxSpec
		Object.defineProperty(boxSpec, 'trap', {
			enumerable: true,
			get: () => {
				throw new Error('undeclared spec field should not be read')
			},
		})
		expect(() => box(boxSpec)).not.toThrow()
		const cylinderSpec: ComputableCylinderOptions & { self?: unknown; extra?: unknown } = {
			radius: 3,
			extra,
		}
		cylinderSpec.self = cylinderSpec
		expect(() => cylinder(cylinderSpec)).not.toThrow()
		const resolved = await box(boxSpec).compute()
		expect(resolved.analyze().boundingBox.max).toEqual([3, 3, 3])
		expect(extraEvaluations).toBe(0)
	})
})
