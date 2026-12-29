import { describe, expect, expectTypeOf, it } from 'vitest'
import { isComputed } from './computed/base'
import { box } from './geometries'
import { analyzeGeometry } from './geometry-utils'
import { planarFaceBase } from './planar-face'
import { sewSurfaces } from './public'
import {
	type SurfaceSewingOptions,
	type SurfaceSewingResult,
	sewSurfacesBase,
} from './surface-sewing'
import { v3 } from './types/builders'
import { Vector3 } from './types/bunches'
import { MeshBase } from './types/mesh'

type P3 = readonly [number, number, number]

async function panel(points: readonly P3[]): Promise<MeshBase> {
	return await planarFaceBase({ outer: points })
}

function quad(points: readonly P3[]): MeshBase {
	return MeshBase.preservingTopology(
		[
			[0, 1, 2],
			[0, 2, 3],
		],
		points.map(([x, y, z]) => new Vector3(x, y, z))
	)
}

async function cubePanels(side = 10, lidSegments = 4): Promise<MeshBase[]> {
	const s = side
	const lid: P3[] = []
	for (let i = 0; i <= lidSegments; i++) lid.push([(s * i) / lidSegments, 0, s])
	lid.push([s, s, s], [0, s, s])
	return await Promise.all([
		// bottom (normal -z)
		panel([
			[0, 0, 0],
			[0, s, 0],
			[s, s, 0],
			[s, 0, 0],
		]),
		// top/lid (normal +z) with the y = 0 edge subdivided
		panel(lid),
		// front (normal -y)
		panel([
			[0, 0, 0],
			[s, 0, 0],
			[s, 0, s],
			[0, 0, s],
		]),
		// back (normal +y)
		panel([
			[0, s, 0],
			[0, s, s],
			[s, s, s],
			[s, s, 0],
		]),
		// right (normal +x)
		panel([
			[s, 0, 0],
			[s, s, 0],
			[s, s, s],
			[s, 0, s],
		]),
		// left (normal -x)
		panel([
			[0, 0, 0],
			[0, 0, s],
			[0, s, s],
			[0, s, 0],
		]),
	])
}

function openHalfBox(zMin: number, zMax: number, open: 'top' | 'bottom'): MeshBase {
	const closed = box({
		radius: v3(5, 5, (zMax - zMin) / 2),
		center: v3(0, 0, (zMin + zMax) / 2),
	})
	const vertices = closed.vectors
	const kept = closed.faces.filter((face) => {
		const [a, b, c] = face
		const pa = vertices[a]
		const pb = vertices[b]
		const pc = vertices[c]
		const nx = (pb[1] - pa[1]) * (pc[2] - pa[2]) - (pb[2] - pa[2]) * (pc[1] - pa[1])
		const ny = (pb[2] - pa[2]) * (pc[0] - pa[0]) - (pb[0] - pa[0]) * (pc[2] - pa[2])
		const nz = (pb[0] - pa[0]) * (pc[1] - pa[1]) - (pb[1] - pa[1]) * (pc[0] - pa[0])
		const n = Math.hypot(nx, ny, nz)
		if (n === 0) return true
		const zSide = nz / n
		return open === 'top' ? zSide < 0.9 : zSide > -0.9
	})
	return MeshBase.preservingTopology(kept, vertices)
}

function componentCount(mesh: MeshBase): number {
	const parent = mesh.vectors.map((_, i) => i)
	const find = (i: number): number => {
		let root = i
		while (parent[root] !== root) root = parent[root]
		let node = i
		while (parent[node] !== root) {
			const next = parent[node]
			parent[node] = root
			node = next
		}
		return root
	}
	const union = (a: number, b: number) => {
		const ra = find(a)
		const rb = find(b)
		if (ra !== rb) parent[rb] = ra
	}
	for (const face of mesh.faces) {
		union(face[0], face[1])
		union(face[1], face[2])
	}
	return new Set(mesh.vectors.map((_, i) => find(i))).size
}

function snapshot(mesh: MeshBase): string {
	return JSON.stringify({
		vectors: mesh.vectors.map((v) => [v[0], v[1], v[2]]),
		faces: mesh.faces.map((f) => [f[0], f[1], f[2]]),
	})
}

describe('surface sewing', () => {
	it('stays synchronous for concrete inputs and typed through the computed facade', async () => {
		const panels = await cubePanels(2, 1)
		const result = sewSurfacesBase(panels, { tolerance: 1e-6 })
		expectTypeOf(result).toEqualTypeOf<SurfaceSewingResult>()
		expect(result.report.ok).toBe(true)
		expect(sewSurfaces(panels)).toBeTypeOf('object')
	})

	it('sews a six-panel cube with a subdivided lid edge without Boolean calls', async () => {
		const side = 10
		const panels = await cubePanels(side, 4)
		const before = panels.map(snapshot)
		const result = sewSurfacesBase(panels, { tolerance: 1e-6 })
		const stats = analyzeGeometry(result.mesh)
		expect(result.report.ok).toBe(true)
		expect(result.report.ambiguous).toEqual([])
		expect(result.report.overlaps).toEqual([])
		expect(result.report.gaps).toEqual([])
		expect(result.report.separated).toEqual([])
		expect(result.report.unmatchedEdges).toBe(0)
		expect(result.report.sewnEdges).toBe(27)
		expect(stats.boundaryEdges).toBe(0)
		expect(stats.nonManifoldEdges).toBe(0)
		expect(stats.isConsistentOrientation).toBe(true)
		expect(stats.isWatertight).toBe(true)
		expect(stats.printability).toBe('printable')
		expect(stats.volume).toBeCloseTo(side ** 3, 6)
		expect(stats.surfaceArea).toBeCloseTo(6 * side ** 2, 6)
		expect(stats.boundingBox.size[0]).toBeCloseTo(side, 6)
		expect(stats.boundingBox.size[1]).toBeCloseTo(side, 6)
		expect(stats.boundingBox.size[2]).toBeCloseTo(side, 6)
		// The subdivided lid/front seam is reused as one ordered seam of five samples.
		const subdivided = result.report.seams.find((seam) => seam.vertices.length === 5)
		expect(subdivided).toBeDefined()
		expect(subdivided!.surfaces).toEqual([1, 2])
		expect(subdivided!.closed).toBe(false)
		expect(subdivided!.length).toBeCloseTo(side, 6)
		const xs = subdivided!.vertices.map((v) => v[0]).sort((a, b) => a - b)
		expect(xs).toEqual([0, 2.5, 5, 7.5, 10])
		// Input panels are never mutated.
		expect(panels.map(snapshot)).toEqual(before)
	})

	it('resolves computed planar faces through the public computed facade', async () => {
		const concrete = await cubePanels(8, 3)
		const tolerance = 1e-6
		const computed = sewSurfaces(concrete, { tolerance })
		expect(isComputed(computed)).toBe(true)
		const direct = await computed.compute()
		const concreteResult = sewSurfacesBase(concrete, { tolerance })
		expect(direct.report.ok).toBe(true)
		expect(direct.mesh.faces.length).toBe(concreteResult.mesh.faces.length)
		expect(analyzeGeometry(direct.mesh).volume).toBeCloseTo(512, 6)
		// A computed tolerance option resolves with the same semantics.
		const toleranceComputed = await sewSurfaces(concrete, {
			tolerance: Promise.resolve(tolerance),
		}).compute()
		expect(toleranceComputed.report.ok).toBe(true)
	})

	it('returns competing edge IDs and leaves panels intact for an ambiguous seam', async () => {
		const sharedA = await panel([
			[0, 0, 0],
			[10, 0, 0],
			[10, 10, 0],
			[0, 10, 0],
		])
		const sharedB = await panel([
			[10, 0, 0],
			[0, 0, 0],
			[0, 0, 10],
			[10, 0, 10],
		])
		const sharedC = await panel([
			[10, 0, 0],
			[0, 0, 0],
			[0, -10, 0],
			[10, -10, 0],
		])
		const panels = [sharedA, sharedB, sharedC]
		const before = panels.map(snapshot)
		const result = sewSurfacesBase(panels, { tolerance: 1e-6 })
		expect(result.report.ok).toBe(false)
		expect(result.report.ambiguous).toHaveLength(1)
		const competing = result.report.ambiguous[0]
		expect(competing.surfaces).toEqual([0, 1, 2])
		expect(competing.edgeIds).toHaveLength(3)
		const sharedEdgeIds = result.report.boundaryEdges
			.filter(
				(edge) =>
					Math.abs(edge.from[0] - edge.to[0]) === 10 &&
					edge.from[1] === 0 &&
					edge.to[1] === 0 &&
					edge.from[2] === 0 &&
					edge.to[2] === 0
			)
			.map((edge) => edge.id)
		expect([...competing.edgeIds].sort()).toEqual([...sharedEdgeIds].sort())
		// Panels remain byte-for-byte identical (only concatenated, no welding).
		expect(result.mesh.faces).toEqual(
			panels.flatMap((mesh, surface) => {
				const offset = panels.slice(0, surface).reduce((sum, p) => sum + p.vectors.length, 0)
				return mesh.faces.map((face) => [face[0] + offset, face[1] + offset, face[2] + offset])
			})
		)
		expect(panels.map(snapshot)).toEqual(before)
		// Explicit pairing resolves the seam and leaves the third panel's edge as a gap.
		const resolved = sewSurfacesBase(panels, { tolerance: 1e-6, pairs: [[0, 1]] })
		expect(resolved.report.ok).toBe(true)
		expect(resolved.report.seams).toHaveLength(1)
		expect(resolved.report.seams[0].surfaces).toEqual([0, 1])
		expect(resolved.report.gaps.some((gap) => gap.surfaces.includes(2))).toBe(true)
	})

	it('preserves a marked-separate gap and independent components', () => {
		const gap = 0.0005
		const shellA = openHalfBox(-5, 0, 'top')
		const shellB = openHalfBox(gap, 5, 'bottom')
		const separated = sewSurfacesBase([shellA, shellB], {
			tolerance: 0.001,
			separate: [[0, 1]],
		})
		expect(separated.report.ok).toBe(true)
		expect(separated.report.separated.length).toBeGreaterThan(0)
		expect(separated.report.seams).toEqual([])
		expect(componentCount(separated.mesh)).toBe(2)
		const zs = separated.mesh.vectors.map((v) => v[2])
		expect(Math.min(...zs.filter((z) => z > 1e-9))).toBeCloseTo(gap, 10)
		expect(Math.max(...zs.filter((z) => z <= 1e-9))).toBeCloseTo(0, 10)
		expect(analyzeGeometry(separated.mesh).boundaryEdges).toBe(8)
		// Without `separate`, the same rims lie within tolerance and close.
		const sewn = sewSurfacesBase([shellA, shellB], { tolerance: 0.001 })
		expect(sewn.report.ok).toBe(true)
		expect(sewn.report.seams.length).toBeGreaterThan(0)
		expect(componentCount(sewn.mesh)).toBe(1)
		const sewnStats = analyzeGeometry(sewn.mesh)
		expect(sewnStats.boundaryEdges).toBe(0)
		expect(sewnStats.nonManifoldEdges).toBe(0)
		expect(sewnStats.isConsistentOrientation).toBe(true)
	})

	it('matches facing seams only within the requested tolerance', async () => {
		const tolerance = 1e-6
		const make = async (offset: number) => {
			const a = await panel([
				[0, 0, 0],
				[10, 0, 0],
				[10, 10, 0],
				[0, 10, 0],
			])
			const b = await panel([
				[10, offset, 0],
				[0, offset, 0],
				[0, offset, -10],
				[10, offset, -10],
			])
			return sewSurfacesBase([a, b], { tolerance })
		}
		const beyond = await make(1.2e-6)
		expect(beyond.report.ok).toBe(true)
		expect(beyond.report.seams).toEqual([])
		expect(beyond.report.unmatchedEdges).toBe(8)
		expect(beyond.report.gaps).toHaveLength(8)
		expect(componentCount(beyond.mesh)).toBe(2)
		const within = await make(0.9e-6)
		expect(within.report.ok).toBe(true)
		expect(within.report.seams).toHaveLength(1)
		expect(within.report.sewnEdges).toBe(2)
		expect(within.report.unmatchedEdges).toBe(6)
	})

	it('rejects combined lateral and longitudinal overhang beyond tolerance', () => {
		const tolerance = 1e-6
		const make = (d: number, y: number) => {
			const a = quad([
				[0, 0, 0],
				[10, 0, 0],
				[10, 10, 0],
				[0, 10, 0],
			])
			const b = quad([
				[10 + d, y, 0],
				[d, y, 0],
				[d, y, -10],
				[10 + d, y, -10],
			])
			return sewSurfacesBase([a, b], { tolerance })
		}
		const beyond = make(0.9e-6, 0.9e-6)
		expect(beyond.report.ok).toBe(true)
		expect(beyond.report.seams).toEqual([])
		expect(beyond.report.sewnEdges).toBe(0)
		expect(beyond.report.unmatchedEdges).toBe(8)
		expect(beyond.report.gaps).toHaveLength(8)
		expect(analyzeGeometry(beyond.mesh).boundaryEdges).toBe(8)
		expect(componentCount(beyond.mesh)).toBe(2)
		const within = make(0.6e-6, 0.6e-6)
		expect(within.report.ok).toBe(true)
		expect(within.report.seams).toHaveLength(1)
		expect(within.report.sewnEdges).toBe(2)
		expect(within.report.unmatchedEdges).toBe(6)
		expect(analyzeGeometry(within.mesh).boundaryEdges).toBe(6)
		expect(componentCount(within.mesh)).toBe(1)
	})

	it('reports boundary edges shorter than tolerance as gaps instead of dropping them', () => {
		const tiny = 5e-7
		const a = MeshBase.preservingTopology(
			[[0, 1, 2]],
			[new Vector3(0, 0, 0), new Vector3(tiny, 0, 0), new Vector3(0, 1, 0)]
		)
		const b = MeshBase.preservingTopology(
			[[0, 1, 2]],
			[new Vector3(tiny, 0, 0), new Vector3(0, 0, 0), new Vector3(0, 0, 1)]
		)
		const result = sewSurfacesBase([a, b], { tolerance: 1e-6 })
		expect(result.report.ok).toBe(true)
		expect(result.report.seams).toEqual([])
		expect(result.report.unmatchedEdges).toBe(6)
		expect(result.report.gaps.flatMap((gap) => gap.edgeIds).sort()).toEqual(
			result.report.boundaryEdges.map((edge) => edge.id).sort()
		)
	})

	it('reports gaps outside tolerance and overlapping same-facing seams', async () => {
		const a = await panel([
			[0, 0, 0],
			[10, 0, 0],
			[10, 10, 0],
			[0, 10, 0],
		])
		const b = await panel([
			[10, 0.01, 0],
			[0, 0.01, 0],
			[0, 0.01, -10],
			[10, 0.01, -10],
		])
		const gap = sewSurfacesBase([a, b], { tolerance: 1e-6 })
		expect(gap.report.ok).toBe(true)
		expect(gap.report.seams).toEqual([])
		expect(gap.report.gaps.length).toBeGreaterThan(0)
		expect(gap.report.unmatchedEdges).toBe(8)
		expect(componentCount(gap.mesh)).toBe(2)
		// Same-facing coincident boundary edges are an overlap, not a seam.
		const sameFacingB = await panel([
			[0, 0, 0],
			[10, 0, 0],
			[10, 0, 10],
			[0, 0, 10],
		])
		const overlap = sewSurfacesBase([a, sameFacingB], { tolerance: 1e-6 })
		expect(overlap.report.ok).toBe(false)
		expect(overlap.report.overlaps.length).toBeGreaterThan(0)
		expect(overlap.report.ambiguous).toEqual([])
		expect(overlap.report.seams).toEqual([])
	})

	it('validates inputs options orientation and incidence', async () => {
		const square = await panel([
			[0, 0, 0],
			[10, 0, 0],
			[10, 10, 0],
			[0, 10, 0],
		])
		expect(() => sewSurfacesBase([])).toThrow(/non-empty array/)
		expect(() => sewSurfacesBase([square], null as unknown as SurfaceSewingOptions)).toThrow(
			/options must be an object/
		)
		expect(() => sewSurfacesBase([square], [] as unknown as SurfaceSewingOptions)).toThrow(
			/options must be an object/
		)
		expect(() => sewSurfacesBase([square], { tolerance: -1 })).toThrow(/tolerance/)
		expect(() => sewSurfacesBase([square], { tolerance: Number.NaN })).toThrow(/tolerance/)
		expect(() => sewSurfacesBase([square], { tolerance: null as unknown as number })).toThrow(
			/tolerance/
		)
		await expect(
			sewSurfaces([square], { tolerance: null as unknown as number }).compute()
		).rejects.toThrow(/tolerance/)
		expect(sewSurfacesBase([square], { tolerance: undefined }).report.tolerance).toBe(1e-6)
		expect(() => sewSurfacesBase([square], { pairs: [[0, 1]] })).toThrow(/unknown surface/)
		expect(() => sewSurfacesBase([square], { pairs: [[0, 0]] })).toThrow(/distinct surfaces/)
		expect(() =>
			sewSurfacesBase([square, square], { pairs: [[0, 1]], separate: [[1, 0]] })
		).toThrow(/both paired and separate/)
		// Inconsistent winding on an interior edge is rejected before any sewing.
		const badWinding = new MeshBase(
			[
				[0, 1, 2],
				[1, 2, 3],
			],
			[new Vector3(0, 0, 0), new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(1, 1, 0)]
		)
		expect(() => sewSurfacesBase([badWinding])).toThrow(/inconsistent face winding/)
		// Non-manifold interior edge incidence is rejected too.
		const nonManifold = new MeshBase(
			[
				[0, 1, 2],
				[1, 0, 3],
				[0, 1, 4],
			],
			[
				new Vector3(0, 0, 0),
				new Vector3(1, 0, 0),
				new Vector3(0, 1, 0),
				new Vector3(1, 1, 0),
				new Vector3(0, 0, 1),
			]
		)
		expect(() => sewSurfacesBase([nonManifold])).toThrow(/non-manifold/)
	})
})
