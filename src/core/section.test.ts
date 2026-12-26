import { describe, expect, it } from 'vitest'
import { sectionMesh } from './geometry-utils'
import { v3 } from './types'
import type { APolygon, Surface } from './types/contour'
import { type AMesh, Mesh } from './types/mesh'

// Closed cube (side 2, centred at origin), faces wound CCW from outside.
const cubeVectors = [
	v3(-1, -1, -1),
	v3(1, -1, -1),
	v3(1, 1, -1),
	v3(-1, 1, -1),
	v3(-1, -1, 1),
	v3(1, -1, 1),
	v3(1, 1, 1),
	v3(-1, 1, 1),
]
const cubeFaces: [number, number, number][] = [
	[0, 2, 1],
	[0, 3, 2],
	[5, 6, 4],
	[6, 7, 4],
	[1, 2, 6],
	[1, 6, 5],
	[4, 7, 3],
	[4, 3, 0],
	[3, 7, 6],
	[3, 6, 2],
	[1, 5, 4],
	[1, 4, 0],
]

function cube(halfSide = 1, offset = v3(0, 0, 0)): Mesh {
	const vectors = cubeVectors.map((p) =>
		v3(p.x * halfSide + offset.x, p.y * halfSide + offset.y, p.z * halfSide + offset.z)
	)
	return new Mesh(cubeFaces, vectors)
}

function combined(...meshes: Mesh[]): Mesh {
	const vectors = meshes.flatMap((m) => [...m.vectors])
	const faces: [number, number, number][] = []
	let offset = 0
	for (const m of meshes) {
		for (const f of m.faces) faces.push([f[0] + offset, f[1] + offset, f[2] + offset])
		offset += m.vectors.length
	}
	return new Mesh(faces, vectors)
}

function signedArea(polygon: APolygon): number {
	let twice = 0
	for (let i = 0; i < polygon.length; i++) {
		const a = polygon[i]
		const b = polygon[(i + 1) % polygon.length]
		twice += a.x * b.y - b.x * a.y
	}
	return twice / 2
}

function allPolygons(contour: { flatPolygons: APolygon[] }): APolygon[] {
	return contour.flatPolygons
}

function triangulatedArea(triangles: Surface): number {
	return triangles.reduce(
		(sum, [a, b, c]) => sum + Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) / 2,
		0
	)
}

describe('mesh section', () => {
	it('sections a centered cube with normal (0,0,1) to a 4-vertex rectangle of area 4', () => {
		const result = cube().section(v3(0, 0, 1))

		expect(result.length).toBe(1)
		const shape = result[0]
		expect(shape.holes).toHaveLength(0)
		expect(shape.polygon.length).toBe(4)
		expect(signedArea(shape.polygon)).toBeCloseTo(4, 9)
		// Frame for n=(0,0,1) is u=x, v=y: corners are (±1, ±1).
		for (const p of shape.polygon) {
			expect(Math.abs(Math.abs(p.x) - 1)).toBeLessThan(1e-9)
			expect(Math.abs(Math.abs(p.y) - 1)).toBeLessThan(1e-9)
		}
	})

	it('sections with an offset plane origin to the expected rectangle', () => {
		const result = cube().section(v3(0, 0, 1), v3(0.5, 0, 0.5))

		expect(result.length).toBe(1)
		expect(result[0].polygon.length).toBe(4)
		expect(signedArea(result[0].polygon)).toBeCloseTo(4, 9)
		const xs = result[0].polygon.map((p) => p.x)
		const ys = result[0].polygon.map((p) => p.y)
		expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(2, 9)
		expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(2, 9)
		// 2D coordinates are relative to the plane origin (0.5 in u=x).
		expect(Math.min(...xs)).toBeCloseTo(-1.5, 9)
		expect(Math.max(...xs)).toBeCloseTo(0.5, 9)
	})

	it('sections with a diagonal normal in the deterministic frame', () => {
		const result = cube().section(v3(1, 1, 0))

		expect(result.length).toBe(1)
		// Rectangle 2 (z) by 2√2 (diagonal across x/y): area 4√2.
		expect(signedArea(result[0].polygon)).toBeCloseTo(4 * Math.SQRT2, 6)
	})

	it('returns an empty contour when the plane misses the mesh', () => {
		const result = cube().section(v3(0, 0, 1), v3(0, 0, 5))

		expect(result.length).toBe(0)
	})

	it('maps a nested inner loop to a CW hole and triangulates', async () => {
		// Outer cube side 2 with an inner cube side 1 (reversed winding),
		// merged as one mesh: sectioning yields one shape with one hole.
		const inner = new Mesh(
			cubeFaces.map((f) => [f[0], f[2], f[1]] as [number, number, number]),
			cubeVectors.map((p) => v3(p.x * 0.5, p.y * 0.5, p.z * 0.5))
		)
		const hollow = combined(cube(), inner)

		const result = hollow.section(v3(0, 0, 1))

		expect(result.length).toBe(1)
		const shape = result[0]
		expect(shape.holes).toHaveLength(1)
		expect(signedArea(shape.polygon)).toBeCloseTo(4, 9) // outer CCW
		expect(signedArea(shape.holes[0])).toBeCloseTo(-1, 9) // hole CW
		expect(shape.holes[0].length).toBeGreaterThanOrEqual(3)
		const surface = await shape.triangulate()
		expect(surface.length).toBeGreaterThan(0)
		expect(surface.every((triangle) => triangle.length === 3)).toBe(true)
		expect(triangulatedArea(surface)).toBeCloseTo(3, 9) // outer area 4 − hole area 1
	})

	it('returns two shapes for two loops touching at a single point', () => {
		// Cubes [-2,0]×[-2,0]×[-1,1] and [0,2]×[0,2]×[-1,1] share only the
		// edge x=0, y=0 (z∈[-1,1]); sectioning at z=0 yields two rectangles
		// touching at the single point (0,0).
		const pair = combined(cube(1, v3(-1, -1, 0)), cube(1, v3(1, 1, 0)))

		const result = pair.section(v3(0, 0, 1))

		expect(result.length).toBe(2)
		for (const shape of result) {
			expect(shape.holes).toHaveLength(0)
			expect(signedArea(shape.polygon)).toBeCloseTo(4, 9)
			expect([...shape.polygon].some((p) => Math.abs(p.x) < 1e-9 && Math.abs(p.y) < 1e-9)).toBe(
				true
			)
		}
	})

	it('returns separate shapes for two disjoint solids on one plane', () => {
		const pair = combined(cube(1, v3(-3, 0, 0)), cube(1, v3(3, 0, 0)))

		const result = pair.section(v3(0, 0, 1))

		expect(result.length).toBe(2)
		for (const shape of result) {
			expect(signedArea(shape.polygon)).toBeCloseTo(4, 9)
			expect(shape.holes).toHaveLength(0)
		}
	})

	it('returns an empty contour for a single open triangle', () => {
		const open = new Mesh([[v3(0, 0, -1), v3(2, 0, 1), v3(0, 2, -1)]])

		const result = open.section(v3(0, 0, 1))

		expect(result.length).toBe(0)
	})

	it('keeps a closed loop when an open flap segment shares a section node', () => {
		// Flap triangle crossing z=0 along (1,0,0)-(2,0,0): the (1,0,0)
		// endpoint coincides with a cube section node. Inserting its face
		// early (position 5) used to make greedy chaining follow the flap
		// off that degree-3 node and discard the whole square loop.
		const vectors = [...cube().vectors, v3(1, 0, 0), v3(2, 0, 1), v3(2, 0, -1)]
		const faces: [number, number, number][] = [...cubeFaces]
		faces.splice(5, 0, [8, 9, 10])
		const mesh = new Mesh(faces, vectors)

		const result = mesh.section(v3(0, 0, 1))

		expect(result.length).toBe(1)
		expect(result[0].polygon.length).toBe(4)
		expect(signedArea(result[0].polygon)).toBeCloseTo(4, 9)
	})

	it('throws for a zero normal and for non-finite normals', () => {
		expect(() => cube().section(v3(0, 0, 0))).toThrow(/section normal/)
		expect(() => cube().section(v3(Number.NaN, 0, 1))).toThrow(/section normal/)
		expect(() => cube().section(v3(0, 0, 1), v3(Number.POSITIVE_INFINITY, 0, 0))).toThrow(
			/section origin/
		)
	})

	it('produces no NaN or degenerate loops for a plane coincident with a face', () => {
		const result = cube().section(v3(0, 0, 1), v3(0, 0, 1))

		for (const polygon of allPolygons(result)) {
			expect(polygon.length).toBeGreaterThanOrEqual(3)
			for (const p of polygon) {
				expect(Number.isFinite(p.x)).toBe(true)
				expect(Number.isFinite(p.y)).toBe(true)
			}
			expect(Math.abs(signedArea(polygon))).toBeGreaterThan(0)
		}
	})

	it('agrees with sectionMesh and contains no NaN vertices', () => {
		const mesh = cube()
		const viaMethod = mesh.section(v3(0, 0, 1))
		const viaHelper = sectionMesh(mesh, v3(0, 0, 2))

		expect(viaHelper.length).toBe(viaMethod.length)
		expect(signedArea(viaHelper[0].polygon)).toBeCloseTo(signedArea(viaMethod[0].polygon), 9)
		for (const polygon of allPolygons(viaHelper)) {
			expect(polygon.length).toBeGreaterThanOrEqual(3)
			for (const p of polygon) expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true)
		}
	})

	it('terminates and stays finite with a far finite plane origin', () => {
		// An origin 1e20 away pushed the weld grid index beyond the
		// exact-integer range, where `cx + 1 === cx` looped forever.
		const triangle = new Mesh([[0, 1, 2]], [v3(0, 0, -1), v3(1, 0, 1), v3(0, 1, 1)])
		const result = triangle.section(v3(0, 0, 1), v3(1e20, 0, 0))
		for (const polygon of allPolygons(result)) {
			for (const p of polygon) expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true)
		}
	})

	it('reads mesh.vectors and mesh.faces once per section', () => {
		let vectorReads = 0
		let faceReads = 0
		const mesh = {
			get faces() {
				faceReads++
				return cubeFaces
			},
			get vectors() {
				vectorReads++
				return cubeVectors
			},
		} as unknown as AMesh
		const result = sectionMesh(mesh, v3(0, 0, 1))
		expect(result.length).toBe(1)
		expect(vectorReads).toBe(1)
		expect(faceReads).toBe(1)
	})
})
