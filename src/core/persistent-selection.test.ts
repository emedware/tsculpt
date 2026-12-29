import { describe, expect, it } from 'vitest'
import { box, cylinder } from './geometries'
import { cutMeshByPlane } from './geometry-utils'
import { frameBase } from './local-coordinate-frames'
import { subdivideMesh } from './mesh-subdivision-decimation'
import {
	type SelectionHandle,
	nameSelectionBase,
	resolveSelection,
	resolveSelectionBase,
	selectNamed,
} from './persistent-selection'
import { box as publicBox, cylinder as publicCylinder } from './public'
import { AMesh, MeshBase, Vector3, v3 } from './types'

const topRimSeed = (radius: number, height: number, segments: number) => {
	const angle = Math.PI / segments
	return v3(radius * Math.cos(angle), radius * Math.sin(angle), height / 2)
}

const topRimCriteria = (radius: number, height: number, segments: number) => ({
	kind: 'edge' as const,
	at: topRimSeed(radius, height, segments),
	tolerance: 1,
	loop: true,
})

function mergeMeshes(meshes: readonly AMesh[]): MeshBase {
	const vectors: Vector3[] = []
	const faces: [number, number, number][] = []
	for (const mesh of meshes) {
		const offset = vectors.length
		vectors.push(...mesh.vectors.map((p) => new Vector3(p[0], p[1], p[2])))
		for (const face of mesh.faces)
			faces.push([face[0] + offset, face[1] + offset, face[2] + offset])
	}
	return MeshBase.preservingTopology(faces, vectors)
}

describe('persistent selection', () => {
	it('resamples a named rim at twice the resolution and keeps the new edges', () => {
		const radius = 10
		const height = 6
		const coarse = cylinder({ radius, height, segments: 8 })
		const rim = nameSelectionBase(coarse, 'top rim', topRimCriteria(radius, height, 8))

		expect(rim.kind).toBe('edge')
		expect(rim.name).toBe('top rim')
		expect(rim.snapshot.kind).toBe('edge')
		if (rim.snapshot.kind !== 'edge') throw new Error('expected edge snapshot')
		expect(rim.snapshot.loop?.closed).toBe(true)
		expect(rim.snapshot.loop?.edges).toHaveLength(8)

		const fine = cylinder({ radius, height, segments: 16 })
		const resolved = resolveSelectionBase(fine, rim)

		expect(resolved.status).toBe('resolved')
		expect(resolved.loop).toBe(true)
		expect(resolved.closed).toBe(true)
		expect(resolved.edges).toHaveLength(16)
		expect(resolved.vertices).toHaveLength(16)
		expect(resolved.points).toHaveLength(16)
		for (const point of resolved.points) {
			expect(point[2]).toBeCloseTo(height / 2, 6)
			expect(Math.hypot(point[0], point[1])).toBeCloseTo(radius, 6)
		}
		// The returned edges are the fine mesh's actual edges, not the old coarse ones.
		const fineEdgeKeys = new Set(
			fine.faces.flatMap((face) =>
				[0, 1, 2].map((i) => {
					const a = face[i]
					const b = face[(i + 1) % 3]
					return a < b ? `${a}:${b}` : `${b}:${a}`
				})
			)
		)
		for (const [a, b] of resolved.edges) {
			expect(fineEdgeKeys.has(a < b ? `${a}:${b}` : `${b}:${a}`)).toBe(true)
		}
	})

	it('keeps persistent face, edge and vertex selections on an unchanged mesh', () => {
		const mesh = box({ radius: v3(2, 2, 2) })
		const face = nameSelectionBase(mesh, 'top face', { kind: 'face', index: 0 })
		const edge = nameSelectionBase(mesh, 'edge', { kind: 'edge', edges: [[0, 1]] })
		const vertex = nameSelectionBase(mesh, 'vertex', { kind: 'vertex', index: 0 })

		expect(resolveSelectionBase(mesh, face).status).toBe('resolved')
		expect(resolveSelectionBase(mesh, edge).status).toBe('resolved')
		expect(resolveSelectionBase(mesh, vertex).status).toBe('resolved')
		expect(resolveSelectionBase(mesh, face).faces).toEqual([0])
		expect(resolveSelectionBase(mesh, edge).edges).toEqual([[0, 1]])
		expect(resolveSelectionBase(mesh, vertex).vertices).toEqual([0])
	})

	it('reports ambiguity and both candidates when a face splits into indistinguishable descendants', () => {
		const source = MeshBase.preservingTopology(
			[[0, 1, 2]],
			[new Vector3(0, 0, 0), new Vector3(2, 0, 0), new Vector3(0, 2, 0)]
		)
		const face = nameSelectionBase(source, 'face', { kind: 'face', index: 0 })
		const split = MeshBase.preservingTopology(
			[
				[0, 1, 3],
				[0, 3, 2],
			],
			[new Vector3(0, 0, 0), new Vector3(2, 0, 0), new Vector3(0, 2, 0), new Vector3(1, 1, 0)]
		)

		const resolved = resolveSelectionBase(split, face)
		expect(resolved.status).toBe('ambiguous')
		expect(resolved.candidates).toHaveLength(2)
		expect(resolved.candidates.map((c) => c.faces?.[0]).sort()).toEqual([0, 1])
		expect(resolved.faces).toEqual([])
	})

	it('reports a lost reference without redirecting when a named vertex is trimmed away', () => {
		const mesh = box({ radius: v3(1, 1, 1) })
		const topIndex = mesh.vectors.findIndex(
			(p) => Math.abs(p[0] - 1) < 1e-9 && Math.abs(p[1] - 1) < 1e-9 && Math.abs(p[2] - 1) < 1e-9
		)
		const bottomIndex = mesh.vectors.findIndex(
			(p) => Math.abs(p[0] - 1) < 1e-9 && Math.abs(p[1] - 1) < 1e-9 && Math.abs(p[2] + 1) < 1e-9
		)
		expect(topIndex).toBeGreaterThanOrEqual(0)
		expect(bottomIndex).toBeGreaterThanOrEqual(0)
		const top = nameSelectionBase(mesh, 'top corner', { kind: 'vertex', index: topIndex })
		const bottom = nameSelectionBase(mesh, 'bottom corner', { kind: 'vertex', index: bottomIndex })

		const trimmed = cutMeshByPlane(mesh, v3(0, 0, -1), v3(0, 0, 0))
		const lost = resolveSelectionBase(trimmed, top)
		expect(lost.status).toBe('lost')
		expect(lost.candidates).toEqual([])
		expect(lost.vertices).toEqual([])

		const kept = resolveSelectionBase(trimmed, bottom)
		expect(kept.status).toBe('resolved')
		expect(kept.vertices).toHaveLength(1)
		const keptPoint = kept.points[0]
		expect(keptPoint[0]).toBeCloseTo(1, 9)
		expect(keptPoint[1]).toBeCloseTo(1, 9)
		expect(keptPoint[2]).toBeCloseTo(-1, 9)
	})

	it('preserves face and loop orientation through mirror and mirrored placement', () => {
		const triangle = MeshBase.preservingTopology(
			[[0, 1, 2]],
			[new Vector3(0, 0, 0), new Vector3(2, 0, 0), new Vector3(0, 2, 0)]
		)
		const face = nameSelectionBase(triangle, 'face', { kind: 'face', index: 0 })

		const mirroredFace = triangle.mirror(v3(0, 0, 1))
		const resolvedFace = resolveSelectionBase(mirroredFace, face)
		expect(resolvedFace.status).toBe('resolved')
		expect(resolvedFace.faces).toEqual([0])

		const placedFace = frameBase({}).mirror('z').place(triangle)
		const resolvedPlacedFace = resolveSelectionBase(placedFace, face)
		expect(resolvedPlacedFace.status).toBe('resolved')
		expect(resolvedPlacedFace.faces).toEqual([0])

		const radius = 10
		const height = 6
		const segments = 8
		const source = cylinder({ radius, height, segments })
		const rim = nameSelectionBase(source, 'top rim', topRimCriteria(radius, height, segments))

		const mirroredRim = source.mirror(v3(1, 0, 0))
		const resolvedRim = resolveSelectionBase(mirroredRim, rim)
		expect(resolvedRim.status).toBe('resolved')
		expect(resolvedRim.loop).toBe(true)
		expect(resolvedRim.edges).toHaveLength(segments)

		const placedRim = frameBase({}).mirror('x').place(source)
		const resolvedPlacedRim = resolveSelectionBase(placedRim, rim)
		expect(resolvedPlacedRim.status).toBe('resolved')
		expect(resolvedPlacedRim.loop).toBe(true)
		expect(resolvedPlacedRim.edges).toHaveLength(segments)
	})

	it('propagates correspondence through placement and records lineage', () => {
		const radius = 10
		const height = 6
		const source = cylinder({ radius, height, segments: 8 })
		const rim = nameSelectionBase(source, 'top rim', topRimCriteria(radius, height, 8))
		const placed = frameBase({ origin: v3(5, 0, 0) }).place(source)

		const resolved = resolveSelectionBase(placed, rim)
		expect(resolved.status).toBe('resolved')
		expect(resolved.edges).toHaveLength(8)
		for (const point of resolved.points) {
			expect(point[2]).toBeCloseTo(height / 2, 6)
			expect(Math.hypot(point[0] - 5, point[1])).toBeCloseTo(radius, 6)
		}
		expect(resolved.lineage.some((step) => step.operation === 'place')).toBe(true)
	})

	it('propagates correspondence through triangulation', () => {
		const radius = 10
		const height = 6
		const source = cylinder({ radius, height, segments: 8 })
		const rim = nameSelectionBase(source, 'top rim', topRimCriteria(radius, height, 8))
		const subdivided = subdivideMesh(source, 1)

		const resolved = resolveSelectionBase(subdivided, rim)
		expect(resolved.status).toBe('resolved')
		expect(resolved.loop).toBe(true)
		expect(resolved.edges).toHaveLength(16)
		expect(resolved.lineage.some((step) => step.operation === 'subdivide')).toBe(true)
	})

	it('uses position only to disambiguate identical candidates within tolerance', () => {
		const radius = 5
		const height = 4
		const left = cylinder({ radius, height, segments: 8 })
		const right = cylinder({ radius, height, segments: 8 }).translate(v3(20, 0, 0))
		const merged = mergeMeshes([left, right])
		const rim = nameSelectionBase(left, 'top rim', topRimCriteria(radius, height, 8))

		const resolved = resolveSelectionBase(merged, rim)
		expect(resolved.status).toBe('resolved')
		expect(resolved.edges).toHaveLength(8)
		for (const point of resolved.points) expect(point[0]).toBeLessThan(10)

		// A handle between the two identical loops cannot be disambiguated by
		// position within the stated tolerance, so both candidates are reported.
		const ambiguousHandle: SelectionHandle = {
			...rim,
			snapshot: {
				...rim.snapshot,
				...(rim.snapshot.kind === 'edge' && rim.snapshot.loop
					? {
							loop: {
								...rim.snapshot.loop,
								centroid: [10, 0, height / 2] as [number, number, number],
							},
						}
					: {}),
			},
		}
		const ambiguous = resolveSelectionBase(merged, ambiguousHandle, { tolerance: 1 })
		expect(ambiguous.status).toBe('ambiguous')
		expect(ambiguous.candidates).toHaveLength(2)
	})

	it('exposes the public computed facade and named functions', async () => {
		const radius = 10
		const height = 6
		const coarse = publicCylinder({ radius, height, segments: 8 })
		const rim = coarse.select('top rim', topRimCriteria(radius, height, 8))
		const fine = publicCylinder({ radius, height, segments: 16 })

		const resolved = await resolveSelection(fine, rim).compute()
		expect(resolved.status).toBe('resolved')
		expect(resolved.edges).toHaveLength(16)

		const selected = await selectNamed(publicBox({ radius: v3(1, 1, 1) }), 'face', {
			kind: 'face',
			index: 0,
		}).compute()
		expect(selected.kind).toBe('face')
	})

	it('rejects invalid naming and resolution inputs', () => {
		const mesh = box({ radius: v3(1, 1, 1) })
		expect(() => nameSelectionBase(mesh, '', { kind: 'vertex', index: 0 })).toThrow(/name/)
		expect(() => nameSelectionBase(mesh, 'bad', { kind: 'vertex', index: 999 })).toThrow(/vertex/)
		expect(() => nameSelectionBase(mesh, 'bad', { kind: 'edge', edges: [[0, 999]] })).toThrow(
			/edge/
		)
		expect(() =>
			nameSelectionBase(mesh, 'bad', { kind: 'vertex', index: 0 }, { tolerance: -1 })
		).toThrow(/tolerance/)
	})
})
