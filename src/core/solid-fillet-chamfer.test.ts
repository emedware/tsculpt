import { describe, expect, it } from 'vitest'
import { isComputed } from './computed/base'
import { box, cylinder, prism, sphere } from './geometries'
import { withGlobals } from './globals'
import { box as computedBox } from './public'
import { analyzeSolidFacets, chamferMesh, filletMesh } from './solid-fillet-chamfer'
import { v3 } from './types/builders'
import { Vector3 } from './types/bunches'
import { MeshBase } from './types/mesh'

const cube10 = () => box({ radius: 5 })

function extrudeProfile(points: [number, number][], height: number, fanFrom: number) {
	const bottom = points.map(([x, y]) => v3(x, y, 0))
	const top = points.map(([x, y]) => v3(x, y, height))
	const faces: [Vector3, Vector3, Vector3][] = []
	const n = points.length
	const idx = (i: number) => ((i % n) + n) % n
	for (let i = 1; i + 1 < n; i++) {
		faces.push([bottom[fanFrom], bottom[idx(fanFrom + i + 1)], bottom[idx(fanFrom + i)]])
		faces.push([top[fanFrom], top[idx(fanFrom + i)], top[idx(fanFrom + i + 1)]])
	}
	for (let i = 0; i < n; i++) {
		const j = (i + 1) % n
		faces.push([bottom[i], bottom[j], top[j]])
		faces.push([bottom[i], top[j], top[i]])
	}
	return new MeshBase(faces)
}

const lPrism = () =>
	extrudeProfile(
		[
			[0, 0],
			[2, 0],
			[2, 1],
			[1, 1],
			[1, 2],
			[0, 2],
		],
		3,
		3
	)

describe('solid facet analysis', () => {
	it('groups a cube into 6 facets and 12 edges, 3 facets per vertex', () => {
		const a = analyzeSolidFacets(cube10())
		expect(a.facets).toHaveLength(6)
		expect(a.edges).toHaveLength(12)
		expect(a.vertexFacetCounts).toEqual([3, 3, 3, 3, 3, 3, 3, 3])
		expect(a.concaveEdges).toHaveLength(0)
	})

	it('groups a prism into side and cap facets with convex edges', () => {
		const a = analyzeSolidFacets(prism({ sides: 3, radius: 2, height: 3 }))
		// 3 side facets + 2 caps (cap centre vertices join only the cap)
		expect(a.facets).toHaveLength(5)
		expect(a.concaveEdges).toHaveLength(0)
	})

	it('finds exactly one concave edge in an L-shaped extrusion', () => {
		const a = analyzeSolidFacets(lPrism())
		expect(a.facets).toHaveLength(8)
		expect(a.concaveEdges).toHaveLength(1)
	})
})

describe('solid chamfer', () => {
	it('chamfers a 10-cube by 1 into 24 vertices / 44 triangles, printable, smaller volume, same bounds', () => {
		const src = cube10()
		const out = src.chamfer(1)
		expect(out.vectors).toHaveLength(24)
		expect(out.faces).toHaveLength(44)
		const stats = out.analyze()
		expect(stats.printability).toBe('printable')
		expect(stats.volume).toBeLessThan(1000)
		expect(stats.boundingBox.min).toEqual([-5, -5, -5])
		expect(stats.boundingBox.max).toEqual([5, 5, 5])
	})

	it('clamps distance to half the shortest edge (4-cube edge, distance 5 -> 2)', () => {
		const src = box({ radius: v3(2, 5, 5) })
		const clamped = src.chamfer(5)
		const direct = src.chamfer(2)
		expect(clamped.analyze().printability).toBe('printable')
		expect(clamped.analyze().volume).toBeCloseTo(direct.analyze().volume, 6)
	})

	it('returns an unchanged copy for distance 0 and throws for invalid sizes', () => {
		const src = cube10()
		const out = src.chamfer(0)
		expect(out).not.toBe(src)
		expect(out.vectors.map((v) => [...v])).toEqual(src.vectors.map((v) => [...v]))
		expect(out.faces).toEqual(src.faces)
		expect(() => src.chamfer(-1)).toThrow(/chamfer distance/)
		expect(() => src.chamfer(Number.NaN)).toThrow(/chamfer distance/)
		expect(() => chamferMesh(src, Number.POSITIVE_INFINITY)).toThrow(/chamfer distance/)
	})
})

describe('solid fillet', () => {
	it('fillets a 10-cube with radius 1, segments 4: printable, volume between chamfer(1) and source', () => {
		const src = cube10()
		const out = src.fillet(1, 4)
		const stats = out.analyze()
		expect(stats.printability).toBe('printable')
		expect(stats.isWatertight && stats.isManifold).toBe(true)
		expect(stats.volume).toBeLessThan(1000)
		expect(stats.volume).toBeGreaterThan(src.chamfer(1).analyze().volume)
	})

	it('watertight/manifold with every edge shared by exactly two faces', () => {
		const stats = cube10().fillet(1, 4).analyze()
		expect(stats.boundaryEdges).toBe(0)
		expect(stats.nonManifoldEdges).toBe(0)
	})

	it('derives more segments from a smaller generation.grain by default', async () => {
		const src = cube10()
		const coarse = filletMesh(src, 1).faces.length
		const fine = await withGlobals(() => filletMesh(src, 1).faces.length, { grain: 0.1 })
		expect(fine).toBeGreaterThan(coarse)
	})

	it('returns unchanged copy for radius 0 and throws for invalid radius/segments', () => {
		const src = cube10()
		const out = src.fillet(0)
		expect(out.vectors.map((v) => [...v])).toEqual(src.vectors.map((v) => [...v]))
		expect(out.faces).toEqual(src.faces)
		expect(() => src.fillet(1, 0)).toThrow(/segments must be a positive integer/)
		expect(() => src.fillet(1, 1.5)).toThrow(/segments must be a positive integer/)
		expect(() => src.fillet(Number.NaN)).toThrow(/fillet radius/)
		expect(() => src.fillet(-1)).toThrow(/fillet radius/)
	})
})

describe('qualification', () => {
	it('accepts curved tessellations by selecting only feature edges (rims), sphere unchanged', () => {
		// Many-segment cylinder: side seams are below the 30° turn threshold
		// and stay sharp; only the two rims are treated.
		expect(cylinder({ radius: 2, height: 4 }).chamfer(0.5).analyze().printability).toBe(
			'printable'
		)
		expect(cylinder({ radius: 2, height: 4 }).fillet(0.5, 2).analyze().printability).toBe(
			'printable'
		)
		// Sphere has no qualifying creases: unchanged copy.
		const sphereMesh = sphere({ radius: 2 })
		const out = sphereMesh.fillet(0.5)
		expect(out.analyze().printability).toBe('printable')
		expect(out.faces).toHaveLength(sphereMesh.faces.length)
		expect(out.analyze().volume).toBeCloseTo(sphereMesh.analyze().volume, 6)
	})

	it('treats concave edges (adds material in the recess)', () => {
		expect(lPrism().chamfer(0.2).analyze().printability).toBe('printable')
		expect(lPrism().fillet(0.2, 3).analyze().printability).toBe('printable')
	})

	it('rejects open and non-manifold input as requiring a closed manifold solid', () => {
		const src = cube10()
		const open = MeshBase.preservingTopology(src.faces.slice(0, -1), src.vectors)
		expect(() => open.chamfer(1)).toThrow(/closed manifold solid is required|closed.*manifold/)
		const nonManifold = MeshBase.preservingTopology([...src.faces, src.faces[0]], src.vectors)
		expect(() => nonManifold.fillet(1)).toThrow(/closed.*manifold/)
	})

	it('rejects out-of-range face indices with the descriptive closed-manifold error (not a TypeError)', () => {
		const src = cube10()
		const bad = MeshBase.preservingTopology([[0, 1, 99], ...src.faces.slice(1)], src.vectors)
		expect(() => bad.chamfer(1)).toThrow(/closed manifold solid is required/)
		expect(() => analyzeSolidFacets(bad)).toThrow(/closed manifold solid is required/)
	})

	it('defines curved purely by facet turn angle: decagonal cylinder/prism12 qualify, many-segment cylinder is rejected', () => {
		// 10 segments => 36° facet turn (>= 30°): a decagonal prism qualifies.
		const decagonal = cylinder({ radius: 2, height: 4, segments: 10 })
		expect(decagonal.chamfer(1).analyze().printability).toBe('printable')
		expect(decagonal.fillet(0.5, 4).analyze().printability).toBe('printable')
		// 12-sided prism => 30° turn: qualifies within coordinate-precision
		// tolerance across scales (epsilon quantization perturbs facet normals
		// by O(epsilon / shortest edge), which is largest on small prisms).
		const boundaryPrisms = [
			prism({ sides: 12 }), // default radius 1, height 2
			prism({ sides: 12, radius: 1, height: 1 }),
			prism({ sides: 12, radius: 2 }), // default height
			prism({ sides: 12, radius: 2, height: 4 }),
			prism({ sides: 12, radius: 2, height: 100 }),
			prism({ sides: 12, radius: 0.5, height: 4 }),
			prism({ sides: 12, radius: 3, height: 4 }),
			cylinder({ radius: 2, height: 4, segments: 12 }),
		]
		for (const solid of boundaryPrisms) {
			expect(solid.chamfer(0.05).analyze().printability).toBe('printable')
			expect(solid.fillet(0.05, 2).analyze().printability).toBe('printable')
		}
		// 13-sided prism => 27.7° side turns are below the feature
		// threshold: only the cap rims are treated and the result is printable.
		expect(prism({ sides: 13, radius: 1 }).chamfer(0.05).analyze().printability).toBe(
			'printable'
		)
		expect(
			prism({ sides: 13, radius: 2, height: 4 }).fillet(0.05, 2).analyze().printability
		).toBe('printable')
		// Many-segment cylinder => rim-only treatment succeeds.
		expect(cylinder({ radius: 2, height: 4 }).chamfer(0.5).analyze().printability).toBe(
			'printable'
		)
	})
})

const tetra = () => {
	const vs = [v3(0, 0, 0), v3(10, 0, 0), v3(0, 10, 0), v3(0, 0, 10)]
	return new MeshBase([
		[vs[0], vs[2], vs[1]],
		[vs[0], vs[1], vs[3]],
		[vs[0], vs[3], vs[2]],
		[vs[1], vs[2], vs[3]],
	])
}

const flatTetra = () => {
	const vs = [v3(0, 0, 0), v3(10, 0, 0), v3(0, 10, 0), v3(0, 0, 1)]
	return new MeshBase([
		[vs[0], vs[2], vs[1]],
		[vs[0], vs[1], vs[3]],
		[vs[0], vs[3], vs[2]],
		[vs[1], vs[2], vs[3]],
	])
}

describe('non-cube solids and clamping', () => {
	it('chamfers and fillets a triangular prism (cap-centre vertices ignored), normally and clamped', () => {
		const src = prism({ sides: 3, radius: 2, height: 3 })
		for (const out of [src.chamfer(1), src.fillet(0.2, 4), src.chamfer(10), src.fillet(10, 4)]) {
			const stats = out.analyze()
			expect(stats.printability).toBe('printable')
			expect(stats.volume).toBeLessThan(src.analyze().volume)
		}
	})

	it('chamfers and fillets a tetrahedron, normally and clamped', () => {
		const src = tetra()
		for (const out of [src.chamfer(1), src.fillet(0.2, 4), src.chamfer(10), src.fillet(10, 4)]) {
			const stats = out.analyze()
			expect(stats.printability).toBe('printable')
			expect(stats.volume).toBeLessThan(src.analyze().volume)
		}
	})

	it('clamps a fillet on a flat tetrahedron to a printable result', () => {
		const src = flatTetra()
		const out = src.fillet(10, 4)
		expect(out.analyze().printability).toBe('printable')
		expect(out.analyze().volume).toBeLessThan(src.analyze().volume)
		expect(src.fillet(2, 4).analyze().printability).toBe('printable')
	})

	it('chamfers and fillets an extruded triangular profile, normally and clamped', () => {
		const src = extrudeProfile(
			[
				[0, 0],
				[6, 0],
				[0, 4],
			],
			5,
			0
		)
		for (const out of [src.chamfer(0.5), src.fillet(0.5, 4), src.chamfer(10), src.fillet(10, 4)]) {
			const stats = out.analyze()
			expect(stats.printability).toBe('printable')
			expect(stats.volume).toBeLessThan(src.analyze().volume)
		}
	})
})

describe('straight and interior vertices', () => {
	it('ignores midpoint-subdivided edges (2-facet straight vertices) and face centres, matching the plain cube', () => {
		// 10-cube with each face split into a 2x2 grid: edge-midpoint
		// vertices join 2 facets (straight), face centres join 1 facet.
		const facesSpec: [Vector3, Vector3, Vector3][] = []
		const faceDefs: [Vector3, Vector3, Vector3][] = [
			[v3(5, -5, -5), v3(0, 10, 0), v3(0, 0, 10)],
			[v3(-5, 5, -5), v3(0, -10, 0), v3(0, 0, 10)],
			[v3(5, 5, -5), v3(-10, 0, 0), v3(0, 0, 10)],
			[v3(-5, -5, -5), v3(10, 0, 0), v3(0, 0, 10)],
			[v3(-5, -5, 5), v3(10, 0, 0), v3(0, 10, 0)],
			[v3(5, -5, -5), v3(-10, 0, 0), v3(0, 10, 0)],
		]
		for (const [origin, u, v] of faceDefs) {
			const p = (i: number, j: number) =>
				v3(
					origin[0] + (u[0] * i + v[0] * j) / 2,
					origin[1] + (u[1] * i + v[1] * j) / 2,
					origin[2] + (u[2] * i + v[2] * j) / 2
				)
			for (let i = 0; i < 2; i++)
				for (let j = 0; j < 2; j++) {
					facesSpec.push([p(i, j), p(i + 1, j), p(i + 1, j + 1)])
					facesSpec.push([p(i, j), p(i + 1, j + 1), p(i, j + 1)])
				}
		}
		const subdivided = new MeshBase(facesSpec)
		const analysis = analyzeSolidFacets(subdivided)
		expect(analysis.facets).toHaveLength(6)
		expect(analysis.edges).toHaveLength(12)
		expect(analysis.vertexFacetCounts).toContain(1)
		expect(analysis.vertexFacetCounts).toContain(2)
		expect(analysis.vertexFacetCounts).toContain(3)

		const plain = cube10()
		const chamfered = subdivided.chamfer(1)
		expect(chamfered.vectors).toHaveLength(24)
		expect(chamfered.faces).toHaveLength(44)
		expect(chamfered.analyze().printability).toBe('printable')
		expect(chamfered.analyze().volume).toBeCloseTo(plain.chamfer(1).analyze().volume, 6)

		const filleted = subdivided.fillet(1, 4)
		expect(filleted.analyze().printability).toBe('printable')
		expect(filleted.analyze().volume).toBeCloseTo(plain.fillet(1, 4).analyze().volume, 6)
	})
})

describe('computed facade', () => {
	it('resolves box({}).chamfer(0.1) and box({}).fillet(0.1, 2)', async () => {
		const chamfered = computedBox({}).chamfer(0.1)
		const filleted = computedBox({}).fillet(0.1, 2)
		expect(isComputed(chamfered)).toBe(true)
		expect(isComputed(filleted)).toBe(true)
		const c = await chamfered.compute()
		const f = await filleted.compute()
		expect(c.analyze().printability).toBe('printable')
		expect(c.analyze().volume).toBeLessThan(8)
		expect(f.analyze().printability).toBe('printable')
		expect(f.analyze().volume).toBeLessThan(8)
		expect(f.analyze().volume).toBeGreaterThan(c.analyze().volume)
	})
})
