import { describe, expect, expectTypeOf, it } from 'vitest'
import { lift } from './computed'
import {
	createComputation,
	invalidateComputationsForParameters,
	isComputation,
	isComputed,
} from './computed/base'
import { computedRegistry } from './computed/registry'
import { analyzeGeometry } from './geometry-utils'
import { generation, withGlobals } from './globals'
import { loftSolid } from './public'
import { rect as rectBase, square as squareBase } from './shapes'
import { regularPolygon } from './shapes'
import {
	type LoftHolesInput,
	type LoftSection,
	type LoftSolidOptions,
	loftSolidBase,
} from './solid-loft'
import { v2, v3 } from './types/builders'
import { Contour, Polygon, Shape } from './types/contour'
import { MeshBase } from './types/mesh'

const squareContour = (size = 10) => squareBase({ size })
const section = (
	contour: LoftSection['contour'],
	origin = v3(0, 0, 0),
	xAxis = v3(1, 0, 0),
	yAxis = v3(0, 1, 0)
): LoftSection => ({ contour, origin, xAxis, yAxis })

const boundaryEdgeCount = (mesh: MeshBase) => {
	const counts = new Map<string, number>()
	for (const f of mesh.faces)
		for (let i = 0; i < 3; i++) {
			const a = f[i]
			const b = f[(i + 1) % 3]
			const k = `${Math.min(a, b)}-${Math.max(a, b)}`
			counts.set(k, (counts.get(k) ?? 0) + 1)
		}
	return [...counts.values()].filter((c) => c === 1).length
}

describe('loftSolid', () => {
	it('two 10x10 squares 4 apart: volume 400, bounds, printable', async () => {
		const mesh = await loftSolidBase([
			section(squareContour(), v3(0, 0, 0)),
			section(squareContour(), v3(0, 0, 4)),
		])
		const stats = mesh.analyze()
		expect(stats.volume).toBeCloseTo(400, 6)
		expect(stats.signedVolume).toBeGreaterThan(0)
		expect(stats.printability).toBe('printable')
		expect(stats.boundingBox.min).toEqual([-5, -5, 0])
		expect(stats.boundingBox.max).toEqual([5, 5, 4])
	})

	it('three tapered tilted sections are closed and printable', async () => {
		const a = squareContour(10)
		const b = squareContour(6)
		const c = squareContour(4)
		// Tilt the middle frame slightly around X, top frame more.
		const mesh = await loftSolidBase([
			section(a, v3(0, 0, 0)),
			section(b, v3(1, 0, 4), v3(1, 0, 0), v3(0, 1, 0.2)),
			section(c, v3(2, 0.5, 8), v3(1, 0, 0.3), v3(0, 1, 0.3)),
		])
		const stats = mesh.analyze()
		expect(stats.isWatertight).toBe(true)
		expect(stats.isConsistentOrientation).toBe(true)
		expect(stats.printability).toBe('printable')
	})

	it('caps exist by default and are absent with caps:false (boundary edges appear once)', async () => {
		const capped = await loftSolidBase([
			section(squareContour()),
			section(squareContour(), v3(0, 0, 4)),
		])
		expect(capped.analyze().isWatertight).toBe(true)
		expect(boundaryEdgeCount(capped)).toBe(0)

		const open = await loftSolidBase(
			[section(squareContour()), section(squareContour(), v3(0, 0, 4))],
			{ caps: false }
		)
		// 4 boundary edges on each end ring.
		expect(boundaryEdgeCount(open)).toBe(8)
		expect(open.faces.length).toBeLessThan(capped.faces.length)
	})

	it('rejects fewer than two sections', async () => {
		await expect(loftSolidBase([])).rejects.toThrow(/at least two sections/)
		await expect(loftSolidBase([section(squareContour())])).rejects.toThrow(/at least two sections/)
	})

	it('rejects mismatched vertex counts in strict index mode, matches automatically by default', async () => {
		const sections = [
			section(squareContour()),
			section(regularPolygon({ sides: 6, radius: 5 }), v3(0, 0, 4)),
		]
		await expect(loftSolidBase(sections, { correspondence: 'index' })).rejects.toThrow(
			/vertex-count mismatch.*same vertex count/
		)
		const mesh = await loftSolidBase(sections)
		expect(mesh.analyze().printability).toBe('printable')
	})

	it('rejects a section hole without a persistent id', async () => {
		const holed = new Contour(
			new Shape(squareBase({ size: 10 })[0].polygon, [squareBase({ size: 4 })[0].polygon])
		)
		await expect(
			loftSolidBase([section(holed), section(squareContour(), v3(0, 0, 4))])
		).rejects.toThrow(/missing hole ID/)
	})

	it('rejects multiple shapes in a section', async () => {
		const sq = (cx: number) =>
			new Shape(new Polygon(v2(cx, 0), v2(cx + 2, 0), v2(cx + 2, 2), v2(cx, 2)))
		const two = new Contour(sq(0), sq(10))
		await expect(
			loftSolidBase([section(two), section(squareContour(), v3(0, 0, 4))])
		).rejects.toThrow(/single outer polygon/)
	})

	it('rejects inconsistent winding', async () => {
		const reversed = Contour.from(
			new Polygon(...[...squareContour().flatPolygons[0].array].reverse())
		)
		await expect(
			loftSolidBase([section(squareContour()), section(reversed, v3(0, 0, 4))])
		).rejects.toThrow(/winding inconsistency.*consistent winding/)
	})

	it('rejects invalid frames naming the section and field', async () => {
		await expect(
			loftSolidBase([
				section(squareContour(), v3(Number.NaN, 0, 0)),
				section(squareContour(), v3(0, 0, 4)),
			])
		).rejects.toThrow(/section 0.*invalid frame origin.*finite/)
		await expect(
			loftSolidBase([
				section(squareContour(), v3(0, 0, 0), v3(0, 0, 0)),
				section(squareContour(), v3(0, 0, 4)),
			])
		).rejects.toThrow(/section 0.*invalid frame xAxis.*non-zero/)
		await expect(
			loftSolidBase([
				section(squareContour(), v3(0, 0, 0), v3(1, 0, 0), v3(2, 0, 0)),
				section(squareContour(), v3(0, 0, 4)),
			])
		).rejects.toThrow(/section 0.*invalid frame.*non-parallel/)
	})

	it('rejects coincident consecutive sections', async () => {
		await expect(
			loftSolidBase([section(squareContour()), section(squareContour(), v3(0, 0, 0))])
		).rejects.toThrow(/coincident consecutive sections 0 and 1/)
	})

	it('throws when the built mesh fails validation (reversed progression gives negative volume)', async () => {
		await expect(
			loftSolidBase([section(squareContour(), v3(0, 0, 4)), section(squareContour(), v3(0, 0, 0))])
		).rejects.toThrow(/failed validation/)
	})

	it('public computed loftSolid resolves computed contours to a mesh', async () => {
		const { square } = await import('./public')
		const mesh = loftSolid([
			section(square({ size: 10 }) as never, v3(0, 0, 0)),
			section(square({ size: 10 }) as never, v3(0, 0, 4)),
		])
		expect(isComputed(mesh)).toBe(true)
		const resolved = (await mesh.compute()) as MeshBase
		expect(resolved).toBeInstanceOf(MeshBase)
		expect(resolved.analyze().volume).toBeCloseTo(400, 6)
		expect(resolved.analyze().printability).toBe('printable')
	})

	it('consistent CW sections are flipped to an outward printable solid', async () => {
		const reversed = () =>
			Contour.from(new Polygon(...[...squareContour().flatPolygons[0].array].reverse()))
		const mesh = await loftSolidBase([
			section(reversed(), v3(0, 0, 0)),
			section(reversed(), v3(0, 0, 4)),
		])
		const stats = mesh.analyze()
		expect(stats.printability).toBe('printable')
		expect(stats.volume).toBeCloseTo(400, 6)
		expect(stats.signedVolume).toBeCloseTo(400, 6)
	})

	it('rejects a mirrored frame that produces a degenerate sliver solid', async () => {
		await expect(
			loftSolidBase([
				section(squareContour(), v3(0, 0, 0)),
				section(squareContour(), v3(0, 0, 4), v3(-1, 0, 0), v3(0, 1, 0)),
			])
		).rejects.toThrow(/intersecting strips|failed validation.*printability=|failed validation/)
	})

	it('accepts a valid tiny-volume loft (scale-relative volume check)', async () => {
		// side 3e-4 (area 9e-8) x height 1e-5 => volume 9e-13: tiny in absolute
		// terms but full-scale relative to its own bounding box, so it is valid.
		const mesh = await loftSolidBase([
			section(squareContour(3e-4), v3(0, 0, 0)),
			section(squareContour(3e-4), v3(0, 0, 1e-5)),
		])
		const stats = analyzeGeometry(mesh)
		expect(stats.printability).toBe('printable')
		expect(stats.volume).toBeCloseTo(9e-13, 18)
	})

	it('caps:false still rejects an inside-out strip (reversed progression)', async () => {
		await expect(
			loftSolidBase(
				[section(squareContour(), v3(0, 0, 4)), section(squareContour(), v3(0, 0, 0))],
				{ caps: false }
			)
		).rejects.toThrow(/failed validation.*inside-out/)
	})

	it('90°-twisted frame loft is accepted capped and with caps:false', async () => {
		// Second frame rotated 90° about the progression axis (z):
		// xAxis (1,0,0)->(0,1,0), yAxis (0,1,0)->(-1,0,0); frame normal stays +z.
		const twisted = [
			section(squareContour(), v3(0, 0, 0)),
			section(squareContour(), v3(0, 0, 4), v3(0, 1, 0), v3(-1, 0, 0)),
		]
		const capped = await loftSolidBase(twisted)
		expect(capped.analyze().printability).toBe('printable')
		expect(capped.analyze().signedVolume).toBeGreaterThan(0)

		const open = await loftSolidBase(twisted, { caps: false })
		expect(open.analyze().isManifold).toBe(true)
		expect(open.analyze().isConsistentOrientation).toBe(true)
		expect(boundaryEdgeCount(open)).toBe(8)
	})

	it('three-section 180° twist (two 90° steps) is accepted capped and with caps:false', async () => {
		const sections = [
			section(squareContour(), v3(0, 0, 0)),
			section(squareContour(), v3(0, 0, 4), v3(0, 1, 0), v3(-1, 0, 0)),
			section(squareContour(), v3(0, 0, 8), v3(-1, 0, 0), v3(0, -1, 0)),
		]
		const capped = await loftSolidBase(sections)
		expect(capped.analyze().printability).toBe('printable')
		expect(capped.analyze().signedVolume).toBeGreaterThan(0)

		const open = await loftSolidBase(sections, { caps: false })
		expect(open.analyze().isManifold).toBe(true)
		expect(open.analyze().isConsistentOrientation).toBe(true)
		expect(boundaryEdgeCount(open)).toBe(8)
	})

	it('computed options ({caps:false} as a real Computation) produce no cap faces', async () => {
		const options = computedRegistry.wrap(createComputation(() => ({ caps: false })))
		expect(isComputation(options)).toBe(true)
		const mesh = loftSolid(
			[section(squareContour(), v3(0, 0, 0)), section(squareContour(), v3(0, 0, 4))],
			options as never
		)
		const resolved = (await mesh.compute()) as MeshBase
		// Open square strip: 4 edges x 2 triangles, no cap triangles.
		expect(resolved.faces.length).toBe(8)
		expect(boundaryEdgeCount(resolved)).toBe(8)
	})

	it('unequal tilted sections: square to shifted 96-point circle through a tilted hexagon', async () => {
		const circle = regularPolygon({ sides: 96, radius: 5 })
		const sections = [
			section(squareContour(10), v3(0, 0, 0)),
			section(regularPolygon({ sides: 6, radius: 5 }), v3(0.5, 0, 4), v3(1, 0, 0), v3(0, 1, 0.25)),
			section(circle, v3(1, 0.5, 8)),
		]
		const mesh = await loftSolidBase(sections)
		const stats = mesh.analyze()
		expect(stats.printability).toBe('printable')
		expect(stats.isWatertight).toBe(true)
		// Every source boundary vertex is kept.
		for (const s of sections) {
			for (const p of s.contour[0].polygon.array) {
				const placed = [
					s.origin[0] + p.x * s.xAxis[0] + p.y * s.yAxis[0],
					s.origin[1] + p.x * s.xAxis[1] + p.y * s.yAxis[1],
					s.origin[2] + p.x * s.xAxis[2] + p.y * s.yAxis[2],
				]
				const found = mesh.vectors.some(
					(v) => Math.hypot(v[0] - placed[0], v[1] - placed[1], v[2] - placed[2]) < 1e-6
				)
				expect(found, `boundary vertex ${placed}`).toBe(true)
			}
		}
		// Repeated evaluations choose identical seams (identical faces).
		const again = await loftSolidBase(sections)
		expect(again.faces).toEqual(mesh.faces)
		expect(again.vectors.map((v) => [...v])).toEqual(mesh.vectors.map((v) => [...v]))
	})

	it('hollow reducer: bores swapping list order stay matched by id, caps leave passages open', async () => {
		const holePoly = (cx: number, size: number) =>
			new Polygon(
				v2(cx - size / 2, -size / 2),
				v2(cx + size / 2, -size / 2),
				v2(cx + size / 2, size / 2),
				v2(cx - size / 2, size / 2)
			)
		const holed = (order: 'ab' | 'ba', z: number): LoftSection => ({
			...section(squareContour(20), v3(0, 0, z)),
			holes:
				order === 'ab'
					? [
							{ id: 'bore-a', polygon: holePoly(-5, 2) },
							{ id: 'bore-b', polygon: holePoly(5, 4) },
						]
					: [
							{ id: 'bore-b', polygon: holePoly(5, 4) },
							{ id: 'bore-a', polygon: holePoly(-5, 2) },
						],
		})
		const mesh = await loftSolidBase([holed('ab', 0), holed('ba', 4), holed('ba', 8)])
		const stats = mesh.analyze()
		expect(stats.printability).toBe('printable')
		// Outer 20x20=400 minus bores 4 and 16 => 380 per unit height, over 8.
		expect(stats.volume).toBeCloseTo(380 * 8, 4)
	})

	it('rejects missing hole ids / topology changes and leaves sources unchanged', async () => {
		const holePoly = (cx: number) =>
			new Polygon(v2(cx - 1, -1), v2(cx + 1, -1), v2(cx + 1, 1), v2(cx - 1, 1))
		const base: LoftSection = {
			...section(squareContour(20)),
			holes: [{ id: 'a', polygon: holePoly(-5) }],
		}
		const snapshot = [...base.contour[0].polygon.array].map((v) => [v.x, v.y])
		const missing: LoftSection = { ...section(squareContour(20), v3(0, 0, 4)) }
		await expect(loftSolidBase([base, missing])).rejects.toThrow(/missing hole ID.*topology change/)
		const renamed: LoftSection = {
			...section(squareContour(20), v3(0, 0, 4)),
			holes: [{ id: 'other', polygon: holePoly(-5) }],
		}
		await expect(loftSolidBase([base, renamed])).rejects.toThrow(/missing hole ID/)
		expect([...base.contour[0].polygon.array].map((v) => [v.x, v.y])).toEqual(snapshot)
	})

	it('keyed explicit holes match arrays across reordered mixed sections', async () => {
		const holePoly = (cx: number, size: number) =>
			new Polygon(
				v2(cx - size / 2, -size / 2),
				v2(cx + size / 2, -size / 2),
				v2(cx + size / 2, size / 2),
				v2(cx - size / 2, size / 2)
			)
		const keyed: LoftSection[] = [
			{
				...section(squareContour(20)),
				holes: {
					'bore-a': { polygon: holePoly(-5, 2) },
					'bore-b': { polygon: holePoly(5, 4) },
				},
			},
			{
				...section(squareContour(20), v3(0, 0, 4)),
				holes: [
					{ id: 'bore-b', polygon: holePoly(5, 4) },
					{ id: 'bore-a', polygon: holePoly(-5, 2) },
				],
			},
		]
		const arrays: LoftSection[] = [
			{
				...section(squareContour(20)),
				holes: [
					{ id: 'bore-a', polygon: holePoly(-5, 2) },
					{ id: 'bore-b', polygon: holePoly(5, 4) },
				],
			},
			{
				...section(squareContour(20), v3(0, 0, 4)),
				holes: [
					{ id: 'bore-b', polygon: holePoly(5, 4) },
					{ id: 'bore-a', polygon: holePoly(-5, 2) },
				],
			},
		]
		const mesh = await loftSolidBase(keyed)
		const reference = await loftSolidBase(arrays)
		expect(mesh.analyze().printability).toBe('printable')
		expect(boundaryEdgeCount(mesh)).toBe(0)
		expect(mesh.analyze().volume).toBeCloseTo((400 - 4 - 16) * 4, 4)
		expect(mesh.analyze().volume).toBeCloseTo(reference.analyze().volume, 6)
	})

	it('rejects keyed hole missing IDs and duplicate identified arrays with section context', async () => {
		const holePoly = (cx: number) =>
			new Polygon(v2(cx - 1, -1), v2(cx + 1, -1), v2(cx + 1, 1), v2(cx - 1, 1))
		const base: LoftSection = {
			...section(squareContour(20)),
			holes: { a: { polygon: holePoly(-5) } },
		}
		const missing: LoftSection = {
			...section(squareContour(20), v3(0, 0, 4)),
			holes: { b: { polygon: holePoly(-5) } },
		}
		await expect(loftSolidBase([base, missing])).rejects.toThrow(/missing hole ID.*"a".*section 1/)
		const duplicate: LoftSection = {
			...section(squareContour(20)),
			holes: [
				{ id: 'a', polygon: holePoly(-5) },
				{ id: 'a', polygon: holePoly(-5) },
			],
		}
		await expect(
			loftSolidBase([duplicate, { ...section(squareContour(20), v3(0, 0, 4)), holes: base.holes! }])
		).rejects.toThrow(/duplicate hole ID "a"/)
	})

	it('computed keyed holes preserve an own __proto__ key like concrete lofting', async () => {
		const holePoly = (cx: number, size: number) =>
			new Polygon(
				v2(cx - size / 2, -size / 2),
				v2(cx + size / 2, -size / 2),
				v2(cx + size / 2, size / 2),
				v2(cx - size / 2, size / 2)
			)
		const holes = Object.fromEntries([['__proto__', { polygon: holePoly(0, 2) }]]) as LoftHolesInput
		expect(Object.prototype.hasOwnProperty.call(holes, '__proto__')).toBe(true)
		const sections: LoftSection[] = [
			{ ...section(squareContour(20)), holes },
			{ ...section(squareContour(20), v3(0, 0, 4)), holes },
		]
		const concrete = await loftSolidBase(sections)
		const computed = (await loftSolid(sections).compute()) as MeshBase
		expect(concrete.analyze().volume).toBeCloseTo((400 - 4) * 4, 4)
		expect(computed.analyze().volume).toBeCloseTo(concrete.analyze().volume, 4)
		expect(computed.analyze().printability).toBe('printable')
	})

	it('computed loftSolid resolves keyed hole collections, entries and changing loop fields', async () => {
		const holePoly = (cx: number, size: number) =>
			new Polygon(
				v2(cx - size / 2, -size / 2),
				v2(cx + size / 2, -size / 2),
				v2(cx + size / 2, size / 2),
				v2(cx - size / 2, size / 2)
			)
		// (a) Whole computed collection resolving to a keyed record.
		const collectionC = lift(() => ({ bore: { polygon: holePoly(-5, 2) } }))()
		const whole = loftSolid([
			{ ...section(squareContour(20)), holes: collectionC as never },
			{ ...section(squareContour(20), v3(0, 0, 4)), holes: collectionC as never },
		])
		expect(((await whole.compute()) as MeshBase).analyze().volume).toBeCloseTo((400 - 4) * 4, 4)

		// (b) Computed entry whose record key supplies the missing id.
		const entryC = lift(() => ({ polygon: holePoly(5, 4) }))()
		const entry = loftSolid([
			{ ...section(squareContour(20)), holes: { bore: entryC as never } },
			{ ...section(squareContour(20), v3(0, 0, 4)), holes: { bore: entryC as never } },
		])
		expect(((await entry.compute()) as MeshBase).analyze().volume).toBeCloseTo((400 - 16) * 4, 4)

		// (c) Computed loop field inside a keyed entry changing with params.
		const holeC = lift(() => {
			const s = generation.grain * 8 // .5 -> 4 ; 1 -> 8
			return holePoly(0, s)
		})()
		const changing = loftSolid([
			{ ...section(squareContour(20)), holes: { bore: { polygon: holeC as never } } },
			{
				...section(squareContour(20), v3(0, 0, 4)),
				holes: { bore: { polygon: holeC as never } },
			},
		])
		const render = async (grain: number) =>
			withGlobals(
				() => {
					invalidateComputationsForParameters(changing as never, { grain })
					return changing.compute()
				},
				{ grain }
			)
		const first = (await render(0.5)) as MeshBase
		expect(first.analyze().volume).toBeCloseTo((400 - 16) * 4, 4)
		const second = (await render(1)) as MeshBase
		expect(second.analyze().volume).toBeCloseTo((400 - 64) * 4, 4)
		const third = (await render(0.5)) as MeshBase
		expect(third.faces).toEqual(first.faces)
	})

	it('seam anchors pin a rotated starting vertex; crossed anchors reject', async () => {
		const rotatedPts = [...squareContour(10)[0].polygon.array]
		const rotated = Contour.from(new Polygon(...[...rotatedPts.slice(1), rotatedPts[0]]))
		const sections = [section(squareContour(10)), section(rotated, v3(0, 0, 4))]
		// Vertex 0 of the first square is vertex 3 of the rotated square.
		const mesh = await loftSolidBase(sections, {
			anchors: [
				{ a: 0, b: 3 },
				{ a: 2, b: 1 },
			],
		})
		expect(mesh.analyze().printability).toBe('printable')
		expect(mesh.analyze().volume).toBeCloseTo(400, 6)
		const snapshot = rotated[0].polygon.array.map((v) => [v.x, v.y])
		await expect(
			loftSolidBase(sections, {
				anchors: [
					{ a: 0, b: 3 },
					{ a: 1, b: 1 },
					{ a: 2, b: 0 },
				],
			})
		).rejects.toThrow(/crossed seam anchors/)
		expect(rotated[0].polygon.array.map((v) => [v.x, v.y])).toEqual(snapshot)
		await expect(loftSolidBase(sections, { anchors: [{ a: 0, b: 9 }] })).rejects.toThrow(
			/out of range/
		)
	})

	it('rejects an invalid correspondence mode', async () => {
		await expect(
			loftSolidBase([section(squareContour()), section(squareContour(), v3(0, 0, 4))], {
				correspondence: 'bogus' as never,
			})
		).rejects.toThrow(/invalid correspondence/)
	})

	it('shape-carried holes matched by holeIds keep passages open', async () => {
		const holedContour = (reverseList: boolean) => {
			const a = new Polygon(v2(-6, -1), v2(-4, -1), v2(-4, 1), v2(-6, 1))
			const b = new Polygon(v2(4, -2), v2(8, -2), v2(8, 2), v2(4, 2))
			return reverseList
				? new Contour(new Shape(squareBase({ size: 20 })[0].polygon, [b, a]))
				: new Contour(new Shape(squareBase({ size: 20 })[0].polygon, [a, b]))
		}
		const s0: LoftSection = { ...section(holedContour(false)), holeIds: ['a', 'b'] }
		const s1: LoftSection = { ...section(holedContour(true), v3(0, 0, 4)), holeIds: ['b', 'a'] }
		const mesh = await loftSolidBase([s0, s1])
		expect(mesh.analyze().printability).toBe('printable')
		expect(mesh.analyze().volume).toBeCloseTo((400 - 4 - 16) * 4, 4)
	})

	it('computed loftSolid: changing a parameter twice matches eager evaluation', async () => {
		const topSize = lift(() => {
			const s = generation.grain * 8 // grain .5 -> 4 ; grain 1 -> 8
			return squareBase({ size: s })
		})()
		const mesh = loftSolid([
			section(squareContour(10), v3(0, 0, 0)),
			section(topSize as never, v3(0, 0, 4)),
		])
		const render = async (grain: number) =>
			withGlobals(
				() => {
					invalidateComputationsForParameters(mesh as never, { grain })
					return mesh.compute()
				},
				{ grain }
			)
		const first = (await render(0.5)) as MeshBase
		const eagerFirst = await loftSolidBase([
			section(squareContour(10), v3(0, 0, 0)),
			section(squareContour(4), v3(0, 0, 4)),
		])
		expect(first.faces).toEqual(eagerFirst.faces)
		const second = (await render(1)) as MeshBase
		const eagerSecond = await loftSolidBase([
			section(squareContour(10), v3(0, 0, 0)),
			section(squareContour(8), v3(0, 0, 4)),
		])
		expect(second.faces).toEqual(eagerSecond.faces)
		expect(second.vectors.map((v) => [...v])).toEqual(eagerSecond.vectors.map((v) => [...v]))
		const third = (await render(0.5)) as MeshBase
		expect(third.faces).toEqual(eagerFirst.faces)
	})

	it('index mode emits direct per-index quads (no perimeter merge)', async () => {
		// Lower ring has a collinear midpoint on its first edge; perimeter
		// merging would advance the lower ring alone there, index mode
		// must join vertex 1 to vertex 1 / vertex 2 to vertex 2.
		const lower = Contour.from(new Polygon(v2(-5, -5), v2(0, -5), v2(5, -5), v2(5, 5), v2(-5, 5)))
		const upper = Contour.from(new Polygon(v2(-5, -5), v2(5, -5), v2(5, 5), v2(-5, 5), v2(-5, 0)))
		void lower
		void upper
		// 5 vertices each, non-uniformly spaced around the perimeter.
		const a = Contour.from(new Polygon(v2(-5, -5), v2(0, -5), v2(5, -5), v2(5, 5), v2(-5, 5)))
		const b = Contour.from(new Polygon(v2(-5, -5), v2(5, -5), v2(5, 5), v2(-5, 5), v2(-5, 0)))
		const mesh = await loftSolidBase([section(a), section(b, v3(0, 0, 4))])
		// Vertex indices follow first-use order: a=0..4, b=5..9.
		const has = (t: [number, number, number]) =>
			mesh.faces.some((f) => f[0] === t[0] && f[1] === t[1] && f[2] === t[2])
		// Quad j=1: [a1,a2,b1] and [a2,b2,b1] must be present.
		expect(has([1, 2, 6])).toBe(true)
		expect(has([2, 7, 6])).toBe(true)
		// Perimeter merging would instead have produced [a1,a2,b0]=[1,2,5].
		expect(has([1, 2, 5])).toBe(false)
		expect(mesh.analyze().printability).toBe('printable')
	})

	it('single seam anchor matches the full ring (docs example form)', async () => {
		const rotatedPts = [...squareContour(10)[0].polygon.array]
		const rotated = Contour.from(new Polygon(...[...rotatedPts.slice(1), rotatedPts[0]]))
		const mesh = await loftSolidBase([section(squareContour(10)), section(rotated, v3(0, 0, 4))], {
			anchors: [{ a: 0, b: 3 }],
		})
		expect(mesh.analyze().printability).toBe('printable')
		expect(mesh.analyze().volume).toBeCloseTo(400, 6)
	})

	it('unequal hole counts match automatically by default; strict index rejects', async () => {
		const hole4 = [{ id: 'bore', polygon: [v2(-2, -2), v2(2, -2), v2(2, 2), v2(-2, 2)] }]
		const hexPts = regularPolygon({ sides: 6, radius: 2.5 })[0].polygon.array
		const s0: LoftSection = { ...section(squareContour(20)), holes: hole4 }
		const s1: LoftSection = {
			...section(squareContour(20), v3(0, 0, 4)),
			holes: [{ id: 'bore', polygon: hexPts }],
		}
		const mesh = await loftSolidBase([s0, s1])
		expect(mesh.analyze().printability).toBe('printable')
		await expect(loftSolidBase([s0, s1], { correspondence: 'index' })).rejects.toThrow(
			/vertex-count mismatch in hole "bore".*strict index/
		)
	})

	it('rejects hole winding mismatch and duplicate hole ids', async () => {
		const hole = (pts: ReturnType<typeof v2>[]) => [{ id: 'bore', polygon: pts }]
		const cw = [v2(-2, -2), v2(2, -2), v2(2, 2), v2(-2, 2)]
		const s0: LoftSection = { ...section(squareContour(20)), holes: hole(cw) }
		const s1: LoftSection = {
			...section(squareContour(20), v3(0, 0, 4)),
			holes: hole([...cw].reverse()),
		}
		await expect(loftSolidBase([s0, s1])).rejects.toThrow(/winding inconsistency for hole "bore"/)
		const dup: LoftSection = {
			...section(squareContour(20)),
			holes: [
				{ id: 'bore', polygon: cw },
				{ id: 'bore', polygon: cw },
			],
		}
		await expect(
			loftSolidBase([dup, { ...section(squareContour(20), v3(0, 0, 4)), holes: hole(cw) }])
		).rejects.toThrow(/duplicate hole ID "bore"/)
	})

	it('explicit holes: [] does not silently discard shape holes', async () => {
		const holed = new Contour(
			new Shape(squareBase({ size: 20 })[0].polygon, [squareBase({ size: 4 })[0].polygon])
		)
		const s0: LoftSection = { ...section(holed), holes: [] }
		const s1: LoftSection = { ...section(holed, v3(0, 0, 4)), holeIds: ['x'] }
		await expect(loftSolidBase([s0, s1])).rejects.toThrow(/supplied both in the section 'holes'/)
		// Without the explicit list, shape holes are used (with ids).
		const t0: LoftSection = { ...section(holed), holeIds: ['x'] }
		const t1: LoftSection = { ...section(holed, v3(0, 0, 4)), holeIds: ['x'] }
		const mesh = await loftSolidBase([t0, t1])
		expect(mesh.analyze().printability).toBe('printable')
	})

	it('single-step 180° twist is rejected as intersecting strips naming both pairs', async () => {
		const twisted = [
			section(squareContour(), v3(0, 0, 0)),
			section(squareContour(), v3(0, 0, 4), v3(-1, 0, 0), v3(0, -1, 0)),
		]
		await expect(loftSolidBase(twisted)).rejects.toThrow(
			/intersecting strips between sections 0 and 1 and sections 0 and 1: side faces \d+ \(sections 0-1\) and \d+ \(sections 0-1\)/
		)
	})

	it('computed facade resolves computed holes, holeIds, correspondence and anchors', async () => {
		const { square: squareC } = await import('./public')
		// (a) Computed hole loop sized by generation.grain, changed twice.
		const holeC = lift(() => {
			const s = generation.grain * 8 // .5 -> 4 ; 1 -> 8
			return new Polygon(v2(-s / 2, -s / 2), v2(s / 2, -s / 2), v2(s / 2, s / 2), v2(-s / 2, s / 2))
		})()
		const holedMesh = loftSolid([
			{
				...section(squareContour(20)),
				holes: [{ id: 'bore', polygon: holeC as never }],
			},
			{
				...section(squareContour(20), v3(0, 0, 4)),
				holes: [{ id: 'bore', polygon: holeC as never }],
			},
		])
		const renderHoled = async (grain: number) =>
			withGlobals(
				() => {
					invalidateComputationsForParameters(holedMesh as never, { grain })
					return holedMesh.compute()
				},
				{ grain }
			)
		const h1 = (await renderHoled(0.5)) as MeshBase
		expect(h1.analyze().volume).toBeCloseTo((400 - 16) * 4, 4)
		const h2 = (await renderHoled(1)) as MeshBase
		expect(h2.analyze().volume).toBeCloseTo((400 - 64) * 4, 4)
		const h3 = (await renderHoled(0.5)) as MeshBase
		expect(h3.faces).toEqual(h1.faces)

		// (b) Computed holeIds for shape-carried holes.
		const holedContour = new Contour(
			new Shape(squareContour(20)[0].polygon, [squareBase({ size: 4 })[0].polygon])
		)
		const idC = lift(() => 'bore')()
		const byIds = loftSolid([
			{ ...section(holedContour), holeIds: [idC as never] },
			{ ...section(holedContour, v3(0, 0, 4)), holeIds: [idC as never] },
		])
		const byIdsResolved = (await byIds.compute()) as MeshBase
		expect(byIdsResolved.analyze().volume).toBeCloseTo((400 - 16) * 4, 4)

		// (c) Per-field computed correspondence: 'index' rejects unequal
		// counts on compute; the same sections resolve under 'auto'.
		const corrIndex = lift(() => 'index' as const)()
		const unequal = loftSolid(
			[
				section(squareC({ size: 10 }) as never),
				section(regularPolygon({ sides: 6, radius: 5 }), v3(0, 0, 4)),
			],
			{ correspondence: corrIndex as never }
		)
		await expect(unequal.compute()).rejects.toThrow(/vertex-count mismatch/)
		const corrAuto = lift(() => 'auto' as const)()
		const auto = loftSolid(
			[section(squareContour(10)), section(regularPolygon({ sides: 6, radius: 5 }), v3(0, 0, 4))],
			{ correspondence: corrAuto as never }
		)
		expect(((await auto.compute()) as MeshBase).analyze().printability).toBe('printable')

		// (d) Per-field computed anchors pin a rotated starting vertex.
		const rotatedPts = [...squareContour(10)[0].polygon.array]
		const rotated = Contour.from(new Polygon(...[...rotatedPts.slice(1), rotatedPts[0]]))
		const anchorC = lift(() => ({ a: 0, b: 3 }))()
		const anchored = loftSolid([section(squareContour(10)), section(rotated, v3(0, 0, 4))], {
			anchors: [anchorC as never],
		})
		const anchoredMesh = (await anchored.compute()) as MeshBase
		expect(anchoredMesh.analyze().volume).toBeCloseTo(400, 6)
	})

	it('explicit index correspondence stays strict with anchors; default anchors allow unequal counts', async () => {
		const sections = [
			section(squareContour(10)),
			section(regularPolygon({ sides: 6, radius: 5 }), v3(0, 0, 4)),
		]
		await expect(
			loftSolidBase(sections, { correspondence: 'index', anchors: [{ a: 0, b: 0 }] })
		).rejects.toThrow(/vertex-count mismatch in outer ring.*strict index/)
		await expect(
			loftSolidBase(sections, {
				correspondence: 'index',
				anchors: [
					{ a: 0, b: 0 },
					{ a: 2, b: 3 },
				],
			})
		).rejects.toThrow(/vertex-count mismatch.*strict index/)
		// Without an explicit correspondence, the same anchors match the
		// unequal rings automatically (span by span).
		const mesh = await loftSolidBase(sections, { anchors: [{ a: 0, b: 4 }] })
		expect(mesh.analyze().printability).toBe('printable')
	})

	it('nearest seam finishes promptly for far-offset and large-aspect unequal rings', async () => {
		// Section coordinates far outside the other ring's bounding box:
		// the first contour lives around (-10000, -10000) in section space,
		// the second around the origin; frames align them in 3D.
		const farSquare = Contour.from(
			new Polygon(v2(-10005, -10005), v2(-9995, -10005), v2(-9995, -9995), v2(-10005, -9995))
		)
		// The nearest seam in section coordinates pairs the facing points,
		// which twists the loft 180° in 3D, so the result is (correctly
		// and promptly) rejected as intersecting — the regression being
		// guarded here is the seam search terminating at all, which the
		// old cell-ring grid did not for far-off-bbox queries.
		await expect(
			loftSolidBase([
				section(farSquare, v3(0, 0, 0)),
				section(regularPolygon({ sides: 96, radius: 5 }), v3(-10000, -10000, 4)),
			])
		).rejects.toThrow(/intersecting strips/)

		// Large sampled rings (nearest-seam search must stay prompt).
		const bigMesh = await loftSolidBase([
			section(regularPolygon({ sides: 600, radius: 5 })),
			section(regularPolygon({ sides: 96, radius: 4 }), v3(0, 0, 4)),
		])
		expect(bigMesh.analyze().printability).toBe('printable')

		// Large aspect ratio: wide flat ellipses (1000:2).
		const ellipsePts = (rx: number, ry: number, n: number) =>
			Contour.from(
				new Polygon(
					...Array.from({ length: n }, (_, i) => {
						const t = (2 * Math.PI * i) / n
						return v2(rx * Math.cos(t), ry * Math.sin(t))
					})
				)
			)
		const aspectMesh = await loftSolidBase([
			section(ellipsePts(1000, 2, 64)),
			section(ellipsePts(900, 1.8, 96), v3(0, 0, 4)),
		])
		expect(aspectMesh.analyze().printability).toBe('printable')
		expect(aspectMesh.analyze().volume).toBeGreaterThan(0)
	})

	it('type-level: concrete sections and computed sections both accept correspondence options', () => {
		expectTypeOf<LoftSolidOptions['correspondence']>().toEqualTypeOf<'auto' | 'index' | undefined>()
		expectTypeOf<LoftSection['holes']>().toEqualTypeOf<LoftHolesInput | undefined>()
	})

	it('pad-to-neck transition (coat-rack foot profile) via sections, no manual triangle loops', async () => {
		// Planar rings of the foot pad rising into the inclined neck ring,
		// expressed as placed sections instead of hand-built triangle strips.
		const ring = (r: number) => regularPolygon({ sides: 24, radius: r })
		const neck = (r: number, h: number, slope: number) => ({
			contour: ring(r),
			origin: v3(h * Math.sin(slope), 0, 7 + h * Math.cos(slope)),
			xAxis: v3(Math.cos(slope), 0, -Math.sin(slope)),
			yAxis: v3(0, 1, 0),
		})
		const mesh = await loftSolidBase([
			section(ring(22), v3(0, 0, 0)),
			section(ring(25), v3(0, 0, 5)),
			neck(14, 20, 0.55),
			neck(13, 23, 0.55),
		])
		expect(mesh.analyze().printability).toBe('printable')
		expect(mesh.analyze().volume).toBeGreaterThan(0)
	})

	it('documented example: two-channel duct reducer (square pad to octagonal neck, swapped bore order)', async () => {
		const bore = (cx: number, size: number) => [
			v2(cx - size / 2, -size / 2),
			v2(cx + size / 2, -size / 2),
			v2(cx + size / 2, size / 2),
			v2(cx - size / 2, size / 2),
		]
		const ductSection = (
			contour: LoftSection['contour'],
			z: number,
			flip: boolean
		): LoftSection => ({
			contour,
			origin: v3(0, 0, z),
			xAxis: v3(1, 0, 0),
			yAxis: v3(0, 1, 0),
			holes: flip
				? [
						{ id: 'bore-b', polygon: bore(3, 3) },
						{ id: 'bore-a', polygon: bore(-3, 2) },
					]
				: [
						{ id: 'bore-a', polygon: bore(-4, 2) },
						{ id: 'bore-b', polygon: bore(4, 3) },
					],
		})
		const mesh = await loftSolidBase([
			ductSection(rectBase({ size: 20 }), 0, false),
			ductSection(rectBase({ size: 16 }), 3, true),
			ductSection(regularPolygon({ sides: 8, radius: 7 }), 6, true),
		])
		const stats = mesh.analyze()
		expect(stats.printability).toBe('printable')
		expect(stats.volume).toBeGreaterThan(0)
	})

	it('documented example: two rect squares lofted 4 apart has volume 400', async () => {
		const mesh = await loftSolidBase([
			{
				contour: rectBase({ size: 10 }),
				origin: v3(0, 0, 0),
				xAxis: v3(1, 0, 0),
				yAxis: v3(0, 1, 0),
			},
			{
				contour: rectBase({ size: 10 }),
				origin: v3(0, 0, 4),
				xAxis: v3(1, 0, 0),
				yAxis: v3(0, 1, 0),
			},
		])
		expect(mesh.analyze().volume).toBeCloseTo(400, 6)
		expect(mesh.analyze().printability).toBe('printable')
		void v2
	})
})
