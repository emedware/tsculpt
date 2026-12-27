import { describe, expect, expectTypeOf, it } from 'vitest'
import { isComputed } from './computed/base'
import { invalidateComputationsForParameters } from './computed/base'
import { lift } from './computed/factories'
import type { Computed } from './computed/types'
import { box as boxConcrete } from './geometries'
import { analyzeGeometry } from './geometry-utils'
import { withGlobals } from './globals'
import { generation } from './globals'
import { LocalFrameBase, frameBase } from './local-coordinate-frames'
import { box, frame } from './public'
import { v3 } from './types/builders'
import { MeshBase } from './types/mesh'

const close = (v: readonly number[], expected: readonly number[]) => {
	expect(v).toHaveLength(expected.length)
	for (let i = 0; i < expected.length; i++) expect(v[i]).toBeCloseTo(expected[i], 9)
}

describe('local coordinate frames (concrete)', () => {
	it('type-level: frame() is a computed LocalFrameBase for concrete and computed callers', () => {
		expectTypeOf(frame({ origin: v3(1, 2, 3), z: v3(0, 0, 1) })).toEqualTypeOf<
			Computed<LocalFrameBase>
		>()
		const origin = lift(() => v3(1, 0, 0))()
		expectTypeOf(frame({ origin })).toEqualTypeOf<Computed<LocalFrameBase>>()
		expectTypeOf(frameBase()).toEqualTypeOf<LocalFrameBase>()
	})

	it('defaults to identity axes and least-aligned X hint with XYZ tie order', () => {
		const identity = frameBase()
		close(identity.point([1, 2, 3]), [1, 2, 3])
		close(identity.xAxis, [1, 0, 0])
		close(identity.yAxis, [0, 1, 0])
		close(identity.zAxis, [0, 0, 1])
		expect(identity.handedness).toBe(1)

		// z = +Y: X and Z are equally (least) aligned; XYZ tie order picks X,
		// projected onto the plane perpendicular to Y, so xAxis stays +X.
		const tie = frameBase({ z: [0, 1, 0] })
		close(tie.xAxis, [1, 0, 0])
		close(tie.yAxis, [0, 0, -1]) // Y = Z × X
	})

	it('normalizes z, projects xHint and derives Y by cross product', () => {
		const f = frameBase({ origin: [10, 0, 0], z: [0, 0, 5], xHint: [1, 1, 0] })
		const inv = 1 / Math.SQRT2
		close(f.zAxis, [0, 0, 1])
		close(f.xAxis, [inv, inv, 0])
		close(f.yAxis, [-inv, inv, 0])
		close(f.point([1, 0, 0]), [10 + inv, inv, 0])
	})

	it('parent translation composed with child rotating X onto Y maps (1,0,0) to (2,1,0)', () => {
		const parent = frameBase({ origin: [2, 0, 0], z: [0, 0, 1], xHint: [1, 0, 0] })
		// Child rotates X onto Y (90° about Z): xAxis = +Y, yAxis = -X.
		const child = frameBase({ origin: [0, 0, 0], z: [0, 0, 1], xHint: [0, 1, 0] })
		close(child.xAxis, [0, 1, 0])
		close(child.yAxis, [-1, 0, 0])
		const composed = parent.compose(child)
		close(composed.point([1, 0, 0]), [2, 1, 0])
		// Directions omit translation.
		close(composed.direction([1, 0, 0]), [0, 1, 0])
		close(parent.direction([1, 0, 0]), [1, 0, 0])
		// Inverse recovers the input, both ways.
		close(composed.inverse().point(composed.point([1, 2, 3])), [1, 2, 3])
		close(composed.point(composed.inverse().point([5, 6, 7])), [5, 6, 7])
		expect(composed.handedness).toBe(1)
	})

	it('least-aligned default picks Y when z is closest to X and Z', () => {
		// z along (1,0,1)/√2: dot with X = dot with Z = .707, Y is least aligned.
		const f = frameBase({ z: [1, 0, 1] })
		close(f.xAxis, [0, 1, 0])
	})

	it('reflecting a closed asymmetric part twice keeps positive volume and restores exact coordinates', () => {
		// Fully asymmetric source: distinct spans/offsets on every axis
		// (x: 1..5, y: 2..9, z: 3..20), so negating the wrong axis, or
		// reflecting about the wrong origin, changes the expected values.
		const source = boxConcrete([v3(1, 2, 3), v3(5, 9, 20)])
		const origin: [number, number, number] = [10, 20, 30]
		const baseFrame = frameBase({ origin })
		const placed = baseFrame.place(source)
		const once = placed.analyze().signedVolume
		expect(once).toBeGreaterThan(0)
		// Exact placed bounds: source bounds translated by the frame origin.
		const expectBounds = (mesh: MeshBase, expected: readonly (readonly [number, number])[]) => {
			for (let a = 0; a < 3; a++) {
				const coords = mesh.vectors.map((v) => v[a])
				expect(Math.min(...coords)).toBeCloseTo(expected[a][0], 9)
				expect(Math.max(...coords)).toBeCloseTo(expected[a][1], 9)
			}
		}
		expectBounds(placed, [
			[11, 15],
			[22, 29],
			[33, 50],
		])

		for (const [axis, idx] of [
			['x', 0],
			['y', 1],
			['z', 2],
		] as const) {
			const mirroredFrame = baseFrame.mirror(axis)
			expect(mirroredFrame.handedness).toBe(-1)
			const reflected = mirroredFrame.place(source)
			expect(reflected.analyze().signedVolume).toBeGreaterThan(0)
			expect(reflected.analyze().signedVolume).toBeCloseTo(once, 6)
			// Exact reflected coordinates: only axis `idx` is reflected,
			// about the frame origin component on that axis.
			for (let i = 0; i < placed.vectors.length; i++) {
				const expected = [...placed.vectors[i]]
				expected[idx] = 2 * origin[idx] - expected[idx]
				close(reflected.vectors[i], expected)
			}
			// Winding swapped exactly once.
			expect(reflected.faces).toEqual(placed.faces.map((f) => [f[0], f[2], f[1]]))
			// Mirroring the mirrored frame again restores exact placement.
			const restored = mirroredFrame.mirror(axis).place(source)
			expect(restored.analyze().signedVolume).toBeCloseTo(once, 6)
			for (let i = 0; i < placed.vectors.length; i++) close(restored.vectors[i], placed.vectors[i])
			expect(restored.faces).toEqual(placed.faces)
		}
		// Exact bounds for the x-reflection specifically: x 11..15 about
		// origin.x=10 becomes 5..9; y/z bounds are untouched.
		expectBounds(baseFrame.mirror('x').place(source), [
			[5, 9],
			[22, 29],
			[33, 50],
		])
	})

	it('mirror(normal, origin) reflects placements and twice restores', () => {
		const source = boxConcrete([v3(1, 2, 3), v3(5, 9, 20)])
		const f = frameBase({ origin: [5, 0, 0] })
		const m = f.mirror(v3(1, 0, 0), v3(0, 0, 0))
		expect(m.handedness).toBe(-1)
		close(m.origin, [-5, 0, 0])
		const reflected = m.place(source)
		expect(reflected.analyze().signedVolume).toBeGreaterThan(0)
		// Exact: placed x span is 6..10, reflected across x=0 to -10..-6;
		// y (2..9) and z (3..20) spans are unchanged.
		for (let i = 0; i < f.place(source).vectors.length; i++) {
			const placed = f.place(source).vectors[i]
			close(reflected.vectors[i], [-placed[0], placed[1], placed[2]])
		}
		const restored = m.mirror(v3(1, 0, 0), v3(0, 0, 0)).place(source)
		for (let i = 0; i < f.place(source).vectors.length; i++)
			close(restored.vectors[i], f.place(source).vectors[i])
		expect(restored.faces).toEqual(f.place(source).faces)
	})

	it('handedness is stored through composition', () => {
		const mirrored = frameBase().mirror('x')
		const plain = frameBase({ origin: [1, 0, 0] })
		expect(plain.compose(mirrored).handedness).toBe(-1)
		expect(mirrored.compose(plain).handedness).toBe(-1)
		expect(mirrored.compose(mirrored).handedness).toBe(1)
		expect(mirrored.inverse().handedness).toBe(-1)
	})

	it('place transforms each unique vertex once, preserves counts, and does not mutate source', () => {
		const source = boxConcrete()
		const beforeVectors = source.vectors.map((v) => [...v])
		const beforeFaces = source.faces.map((f) => [...f])
		const placed = frameBase({ origin: [2, 0, 0], z: [0, 0, 1], xHint: [0, 1, 0] }).place(source)
		expect(placed.vectors).toHaveLength(source.vectors.length)
		expect(placed.faces).toHaveLength(source.faces.length)
		expect(placed.faces).toEqual(source.faces)
		expect(source.vectors.map((v) => [...v])).toEqual(beforeVectors)
		expect(source.faces.map((f) => [...f])).toEqual(beforeFaces)
		const stats = analyzeGeometry(placed)
		expect(stats.printability).toBe('printable')
		expect(stats.boundaryEdges).toBe(0)
		expect(stats.nonManifoldEdges).toBe(0)
	})

	it('rejects every invalid input naming it, leaving source buffers unchanged', () => {
		const source = boxConcrete()
		const beforeVectors = source.vectors.map((v) => [...v])
		const beforeFaces = source.faces.map((f) => [...f])

		expect(() => frameBase({ z: [0, 0, 0] })).toThrow(/frame z/)
		expect(() => frameBase({ z: [Number.NaN, 0, 1] })).toThrow(/frame z/)
		expect(() => frameBase({ origin: [Number.POSITIVE_INFINITY, 0, 0] })).toThrow(/frame origin/)
		expect(() => frameBase({ origin: [1, 2] as never })).toThrow(/frame origin/)
		expect(() => frameBase({ z: [0, 0, 1], xHint: [0, 0, 0] })).toThrow(/frame xHint/)
		expect(() => frameBase({ z: [0, 0, 1], xHint: [0, 0, 2] })).toThrow(/parallel/)
		expect(() => frameBase({ z: [0, 0, 1], xHint: [0, 0, -1] })).toThrow(/parallel/)
		expect(() => frameBase({ xHint: [Number.NaN, 1, 0] })).toThrow(/frame xHint/)

		const f = frameBase()
		expect(() => f.point([Number.NaN, 0, 0])).toThrow(/frame point/)
		expect(() => f.direction([0, Number.POSITIVE_INFINITY, 0])).toThrow(/frame direction/)
		expect(() => f.mirror(v3(0, 0, 0))).toThrow(/mirror normal/)
		expect(() => f.mirror(v3(1, 0, 0), v3(Number.NaN, 0, 0))).toThrow(/mirror origin/)
		expect(() => f.compose({} as never)).toThrow(/compose/)
		expect(() => f.place(null as never)).toThrow(/place/)

		// Non-finite source vertex / bad index: throws, source unchanged.
		const badVectors = source.vectors.map((v, i) => (i === 0 ? v3(Number.NaN, 0, 0) : v))
		const badMesh = MeshBase.preservingTopology(source.faces, badVectors)
		const badBefore = badMesh.vectors.map((v) => [...v])
		expect(() => f.place(badMesh)).toThrow(/place/)
		expect(badMesh.vectors.map((v) => [...v].map((c) => (Number.isNaN(c) ? 'NaN' : c)))).toEqual(
			badBefore.map((v) => v.map((c) => (Number.isNaN(c) ? 'NaN' : c)))
		)
		const badIndex = MeshBase.preservingTopology([[0, 1, 999]], source.vectors)
		expect(() => f.place(badIndex)).toThrow(/place/)

		expect(source.vectors.map((v) => [...v])).toEqual(beforeVectors)
		expect(source.faces.map((x) => [...x])).toEqual(beforeFaces)
	})
})

describe('computed frame facade', () => {
	it('resolves concrete inputs with the same semantics as eager evaluation', async () => {
		const computed = frame({ origin: v3(2, 0, 0), z: v3(0, 0, 1), xHint: v3(0, 1, 0) })
		expect(isComputed(computed)).toBe(true)
		const resolved = await computed.compute()
		expect(resolved).toBeInstanceOf(LocalFrameBase)
		close(resolved.point([1, 0, 0]), [2, 1, 0])
		close([...(await computed.point(v3(1, 0, 0)).compute())], [2, 1, 0])
		close([...(await computed.direction(v3(1, 0, 0)).compute())], [0, 1, 0])
		const roundTrip = await computed
			.inverse()
			.point(v3(2, 1, 0))
			.compute()
		close(roundTrip, [1, 0, 0])
	})

	it('places a computed mesh and mirrors through the facade', async () => {
		const mesh = box({})
		const inclined = frame({ origin: v3(5, 0, 0), z: v3(0, 1, 0), xHint: v3(1, 0, 0) })
		const placed = inclined.place(mesh)
		expect(isComputed(placed)).toBe(true)
		const resolved = await placed.compute()
		expect(resolved).toBeInstanceOf(MeshBase)
		expect(resolved.analyze().printability).toBe('printable')
		const eager = frameBase({ origin: [5, 0, 0], z: [0, 1, 0], xHint: [1, 0, 0] }).place(
			await box({}).compute()
		)
		expect(resolved.vectors.map((v) => [...v])).toEqual(eager.vectors.map((v) => [...v]))
		expect(resolved.faces).toEqual(eager.faces)

		const mirrored = inclined.mirror('x').place(mesh)
		const mirroredResolved = await mirrored.compute()
		expect(mirroredResolved.analyze().signedVolume).toBeGreaterThan(0)
		expect(mirroredResolved.analyze().volume).toBeCloseTo(resolved.analyze().volume, 6)
	})

	it('composes computed frames', async () => {
		const parent = frame({ origin: v3(2, 0, 0) })
		const child = frame({ z: v3(0, 0, 1), xHint: v3(0, 1, 0) })
		const composed = parent.compose(child)
		expect(isComputed(composed)).toBe(true)
		close(await composed.point(v3(1, 0, 0)).compute(), [2, 1, 0])
	})

	it('changing a parameter twice matches eager evaluation (cache invalidation)', async () => {
		const origin = lift(() => v3(generation.grain * 4, 0, 0), { previewEligible: true })()
		const placed = frame({ origin }).place(box({}))
		const render = async (grain: number) =>
			withGlobals(
				() => {
					invalidateComputationsForParameters(placed as never, { grain })
					return placed.compute()
				},
				{ grain }
			)

		const first = await render(0.5)
		const eagerFirst = frameBase({ origin: [2, 0, 0] }).place(await box({}).compute())
		expect(first.vectors.map((v) => [...v])).toEqual(eagerFirst.vectors.map((v) => [...v]))

		const second = await render(1)
		const eagerSecond = frameBase({ origin: [4, 0, 0] }).place(await box({}).compute())
		expect(second.vectors.map((v) => [...v])).toEqual(eagerSecond.vectors.map((v) => [...v]))
		expect(second.bbox().min[0]).toBeCloseTo(3, 9)

		// Change back: recomputes (or restores snapshot) to the first values.
		const third = await render(0.5)
		expect(third.vectors.map((v) => [...v])).toEqual(eagerFirst.vectors.map((v) => [...v]))
	})

	it('resolves computed z, xHint and a computed options object like eager evaluation', async () => {
		const computedZ = lift(() => v3(0, 0, 2))()
		const computedHint = lift(() => v3(0, 3, 0))()
		const computedOrigin = lift(() => v3(2, 0, 0))()

		// Each field computed independently.
		for (const opts of [
			frame({ z: computedZ }) as Computed<LocalFrameBase>,
			frame({ xHint: computedHint }) as Computed<LocalFrameBase>,
			frame({
				origin: computedOrigin,
				z: computedZ,
				xHint: computedHint,
			}) as Computed<LocalFrameBase>,
		]) {
			expect(isComputed(opts)).toBe(true)
		}
		const zOnly = await frame({ z: computedZ }).compute()
		const eagerZOnly = frameBase({ z: [0, 0, 2] })
		close(zOnly.point([1, 2, 3]), eagerZOnly.point([1, 2, 3]))
		close(zOnly.xAxis, eagerZOnly.xAxis)
		close(zOnly.yAxis, eagerZOnly.yAxis)

		const hintOnly = await frame({ xHint: computedHint }).compute()
		const eagerHintOnly = frameBase({ xHint: [0, 3, 0] })
		close(hintOnly.point([1, 2, 3]), eagerHintOnly.point([1, 2, 3]))
		close(hintOnly.xAxis, eagerHintOnly.xAxis)

		const allComputed = await frame({
			origin: computedOrigin,
			z: computedZ,
			xHint: computedHint,
		}).compute()
		const eagerAll = frameBase({ origin: [2, 0, 0], z: [0, 0, 2], xHint: [0, 3, 0] })
		close(allComputed.point([1, 0, 0]), [2, 1, 0])
		close(allComputed.point([1, 2, 3]), eagerAll.point([1, 2, 3]))
		close(allComputed.direction([1, 2, 3]), eagerAll.direction([1, 2, 3]))

		// Whole options object computed (Computed<FrameOptions>), and as a promise.
		const optionsObject = lift(() => ({
			origin: v3(2, 0, 0),
			z: v3(0, 0, 1),
			xHint: v3(0, 1, 0),
		}))()
		expectTypeOf(frame(optionsObject)).toEqualTypeOf<Computed<LocalFrameBase>>()
		close((await frame(optionsObject).compute()).point([1, 0, 0]), [2, 1, 0])
		close(
			(await frame(Promise.resolve({ origin: v3(2, 0, 0), xHint: v3(0, 1, 0) })).compute()).point([
				1, 0, 0,
			]),
			[2, 1, 0]
		)
		// Computed placement through a computed-options frame matches eager.
		const placedComputed = await frame(optionsObject).place(box({})).compute()
		const placedEager = frameBase({ origin: [2, 0, 0], z: [0, 0, 1], xHint: [0, 1, 0] }).place(
			await box({}).compute()
		)
		expect(placedComputed.vectors.map((v) => [...v])).toEqual(
			placedEager.vectors.map((v) => [...v])
		)
	})

	it('rejects malformed options with the same error as frameBase (array/null/non-object)', async () => {
		// frameBase throws synchronously for malformed options.
		expect(() => frameBase([] as never)).toThrow(
			'frame: options must be an object { origin, z, xHint }'
		)
		expect(() => frameBase(null as never)).toThrow(
			'frame: options must be an object { origin, z, xHint }'
		)
		// The computed facade must reject the same inputs the same way,
		// synchronously for plain malformed options (not silently identity).
		expect(() => frame([] as never)).toThrow(
			'frame: options must be an object { origin, z, xHint }'
		)
		expect(() => frame(null as never)).toThrow(
			'frame: options must be an object { origin, z, xHint }'
		)
		expect(() => frame('x' as never)).toThrow(
			'frame: options must be an object { origin, z, xHint }'
		)
		// A computed options object resolving to an array rejects on compute
		// with the identical message.
		const badOptions = lift(() => [] as never)()
		await expect(frame(badOptions).compute()).rejects.toThrow(
			'frame: options must be an object { origin, z, xHint }'
		)
	})

	it('rejects computed invalid input on compute, naming the input (parity with frameBase)', async () => {
		// Concrete invalid inputs through the computed facade reject on
		// compute with the same messages frameBase throws synchronously.
		for (const [opts, pattern] of [
			[{ z: v3(0, 0, 0) }, /frame z/],
			[{ z: v3(Number.NaN, 0, 1) }, /frame z/],
			[{ origin: v3(Number.POSITIVE_INFINITY, 0, 0) }, /frame origin/],
			[{ xHint: v3(0, 0, 0) }, /frame xHint/],
			[{ z: v3(0, 0, 1), xHint: v3(0, 0, -2) }, /parallel/],
			[{ xHint: v3(Number.NaN, 1, 0) }, /frame xHint/],
		] as const) {
			const eagerOpts = Object.fromEntries(
				Object.entries(opts).map(([k, v]) => [k, [...(v as ReturnType<typeof v3>)]])
			)
			expect(() => frameBase(eagerOpts as never)).toThrow(pattern)
			await expect(frame(opts).compute()).rejects.toThrow(pattern)
		}
		// Invalid values arriving through computed fields reject the same way.
		const badZ = lift(() => v3(0, 0, 0))()
		await expect(frame({ z: badZ }).compute()).rejects.toThrow(/frame z/)
		const badOrigin = lift(() => v3(Number.NaN, 0, 0))()
		await expect(frame({ origin: badOrigin }).compute()).rejects.toThrow(/frame origin/)
		const parallelHint = lift(() => v3(0, 0, 3))()
		await expect(frame({ z: v3(0, 0, 1), xHint: parallelHint }).compute()).rejects.toThrow(
			/parallel/
		)
		const badOptionsObject = lift(() => ({ z: v3(0, 0, 0) }))()
		await expect(frame(badOptionsObject).compute()).rejects.toThrow(/frame z/)
	})
})
