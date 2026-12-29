import { describe, expect, expectTypeOf, it } from 'vitest'
import { isComputed } from './computed/base'
import { lift } from './computed/factories'
import { analyzeGeometry } from './geometry-utils'
import { box } from './geometries'
import { nameSelectionBase, resolveSelectionBase } from './persistent-selection'
import { box as publicBox, draftWalls } from './public'
import { AMesh, MeshBase, Vector3, v3 } from './types'
import {
	type WallDraftResult,
	draftMesh,
	draftWallsBase,
} from './wall-draft'

const BOX_RADIUS = 10
const DEG = Math.PI / 180

function tallBox(): MeshBase {
	// x,y in [-10,10], z in [0,20]
	return box({ radius: v3(BOX_RADIUS, BOX_RADIUS, BOX_RADIUS), center: v3(0, 0, BOX_RADIUS) })
}

function wallSelection(mesh: AMesh, axis: 'x' | 'y' | 'z', sign = 1, name = 'wall') {
	const index = axis === 'x' ? 0 : axis === 'y' ? 1 : 2
	return nameSelectionBase(mesh, name, {
		kind: 'face',
		predicate: (face) => face.normal[index] * sign > 0.99,
	})
}

function hasVertex(mesh: AMesh, point: readonly number[], tolerance = 1e-7): boolean {
	return mesh.vectors.some(
		(vertex) =>
			Math.hypot(vertex[0] - point[0], vertex[1] - point[1], vertex[2] - point[2]) <= tolerance
	)
}

describe('wall draft', () => {
	it('exposes concrete and computed APIs', async () => {
		const mesh = tallBox()
		const handle = wallSelection(mesh, 'x')
		const concrete = draftMesh(mesh, {
			selection: handle,
			pull: v3(0, 0, 1),
			neutral: v3(0, 0, 0),
			angle: 5 * DEG,
		})
		expectTypeOf(concrete).toEqualTypeOf<WallDraftResult>()
		expect(concrete.report.ok).toBe(true)
		expect(draftWallsBase).toBe(draftMesh)

		const body = publicBox({
			radius: v3(BOX_RADIUS, BOX_RADIUS, BOX_RADIUS),
			center: v3(0, 0, BOX_RADIUS),
		})
		const computedWall = body.select('right wall', {
			kind: 'face',
			predicate: (face) => face.normal[0] > 0.99,
		})
		const computed = draftWalls(body, {
			selection: computedWall,
			pull: lift(() => v3(0, 0, 1))(),
			neutral: v3(0, 0, 0),
			angle: lift(() => 5 * DEG)(),
		})
		expect(isComputed(computed)).toBe(true)
		const resolved = await computed.compute()
		expect(resolved.report.ok).toBe(true)
		expect(resolved.mesh).toBeDefined()
		expect(resolved.mesh?.faces.length).toBe(concrete.mesh?.faces.length)
		expect(analyzeGeometry(resolved.mesh!).volume).toBeCloseTo(concrete.report.volume, 8)

		// The computed facade method also resolves a computed selection handle passed
		// as its top-level first argument.
		const viaMethod = await body
			.draft(computedWall, { pull: v3(0, 0, 1), neutral: v3(0, 0, 0), angle: 5 * DEG })
			.compute()
		expect(viaMethod.report.ok).toBe(true)
		expect(analyzeGeometry(viaMethod.mesh!).volume).toBeCloseTo(concrete.report.volume, 8)

		// The documented single-argument options form resolves nested computed
		// selection and option fields on the Computed<Mesh> facade.
		const viaOptions = await body
			.draft({
				selection: computedWall,
				pull: lift(() => v3(0, 0, 1))(),
				neutral: lift(() => v3(0, 0, 0))(),
				angle: lift(() => 5 * DEG)(),
			})
			.compute()
		expect(viaOptions.report.ok).toBe(true)
		expect(viaOptions.report.selectedFaces).toEqual(concrete.report.selectedFaces)
		expect(analyzeGeometry(viaOptions.mesh!).volume).toBeCloseTo(concrete.report.volume, 8)
	})

	it('drafts 5 degrees over 20 mm with the neutral edge fixed and opposite edge moved by 20*tan(5 deg)', () => {
		const mesh = tallBox()
		const handle = wallSelection(mesh, 'x', 1, 'right wall')
		const angle = 5 * DEG
		const result = draftMesh(mesh, {
			selection: handle,
			pull: v3(0, 0, 1),
			neutral: v3(0, 0, 0),
			angle,
		})
		expect(result.report.ok).toBe(true)
		expect(result.report.status).toBe('drafted')
		expect(result.mesh).toBeDefined()
		const out = result.mesh!
		const movement = 20 * Math.tan(angle)

		// Neutral edge (z = 0) stays exactly at x = 10 on both y corners.
		for (const y of [-BOX_RADIUS, BOX_RADIUS]) {
			expect(hasVertex(out, [BOX_RADIUS, y, 0])).toBe(true)
			// Opposite edge at z = 20 moves inward by 20 * tan(5 deg).
			expect(hasVertex(out, [BOX_RADIUS - movement, y, 20])).toBe(true)
			expect(hasVertex(out, [BOX_RADIUS, y, 20])).toBe(false)
		}
		expect(result.report.walls).toHaveLength(1)
		expect(result.report.walls[0].verticesMoved).toBeGreaterThan(0)

		// Incident neighbors retrim: the solid remains closed, manifold,
		// consistently wound and has positive oriented volume.
		const stats = analyzeGeometry(out)
		expect(stats.boundaryEdges).toBe(0)
		expect(stats.nonManifoldEdges).toBe(0)
		expect(stats.isWatertight).toBe(true)
		expect(stats.isConsistentOrientation).toBe(true)
		expect(stats.printability).toBe('printable')
		expect(result.report.volume).toBeGreaterThan(0)
		expect(stats.volume).toBeCloseTo(result.report.volume, 10)
		expect(result.report.minFaceArea).toBeGreaterThan(0)

		// Trapezoidal cross-section: average width (20 + (20 - movement)) / 2
		// times depth 20 times height 20.
		const expectedVolume = ((20 + (20 - movement)) / 2) * 20 * 20
		expect(stats.volume).toBeCloseTo(expectedVolume, 6)

		// Inputs are never mutated and the neutral section did not gain or lose
		// width: the z = 0 section spans exactly [-10, 10] in x.
		expect(mesh.vectors.every((v) => Math.abs(v[0]) <= BOX_RADIUS + 1e-12)).toBe(true)
		const sectionVertices = out.vectors.filter((v) => Math.abs(v.z) < 1e-9)
		expect(Math.min(...sectionVertices.map((v) => v.x))).toBeCloseTo(-BOX_RADIUS, 9)
		expect(Math.max(...sectionVertices.map((v) => v.x))).toBeCloseTo(BOX_RADIUS, 9)
	})

	it('splits the selected wall at an interior neutral plane and keeps that section fixed', () => {
		const mesh = tallBox()
		const handle = wallSelection(mesh, 'x', 1, 'right wall')
		const angle = 5 * DEG
		const result = draftMesh(mesh, {
			selection: handle,
			pull: v3(0, 0, 1),
			neutral: v3(0, 0, 10),
			angle,
		})
		expect(result.report.ok).toBe(true)
		const out = result.mesh!
		const movement = 10 * Math.tan(angle)
		// Neutral section at z = 10 stays at x = 10; top moves inward and
		// bottom moves outward (opposite signed axial distance).
		for (const y of [-BOX_RADIUS, BOX_RADIUS]) {
			expect(hasVertex(out, [BOX_RADIUS, y, 10])).toBe(true)
			expect(hasVertex(out, [BOX_RADIUS - movement, y, 20])).toBe(true)
			expect(hasVertex(out, [BOX_RADIUS + movement, y, 0])).toBe(true)
		}
		const stats = analyzeGeometry(out)
		expect(stats.printability).toBe('printable')
		expect(stats.boundaryEdges).toBe(0)
	})

	it('reverses the wall slope when the pull axis reverses while neutral-plane dimensions stay fixed', () => {
		const mesh = tallBox()
		const handle = wallSelection(mesh, 'x', 1, 'right wall')
		const angle = 5 * DEG
		const forward = draftMesh(mesh, {
			selection: handle,
			pull: v3(0, 0, 1),
			neutral: v3(0, 0, 0),
			angle,
		})
		const reverse = draftMesh(mesh, {
			selection: handle,
			pull: v3(0, 0, -1),
			neutral: v3(0, 0, 0),
			angle,
		})
		expect(forward.report.ok).toBe(true)
		expect(reverse.report.ok).toBe(true)
		const movement = 20 * Math.tan(angle)
		const f = forward.mesh!
		const r = reverse.mesh!
		// Forward: top edge moves inward (-x); reversed: top edge moves outward (+x).
		for (const y of [-BOX_RADIUS, BOX_RADIUS]) {
			expect(hasVertex(f, [BOX_RADIUS - movement, y, 20])).toBe(true)
			expect(hasVertex(r, [BOX_RADIUS + movement, y, 20])).toBe(true)
			// Neutral edge (z = 0) is fixed in both directions.
			expect(hasVertex(f, [BOX_RADIUS, y, 0])).toBe(true)
			expect(hasVertex(r, [BOX_RADIUS, y, 0])).toBe(true)
		}
		// Neutral-plane dimensions stay fixed: the z = 0 section has the same
		// width in x and y for both directions.
		const sectionBounds = (mesh: AMesh) => {
			const points = mesh.vectors.filter((v) => Math.abs(v.z) < 1e-9)
			return {
				minX: Math.min(...points.map((v) => v.x)),
				maxX: Math.max(...points.map((v) => v.x)),
				minY: Math.min(...points.map((v) => v.y)),
				maxY: Math.max(...points.map((v) => v.y)),
			}
		}
		expect(sectionBounds(r)).toEqual(sectionBounds(f))
		// The two slopes reverse: forward narrows toward +pull, reversed widens.
		const expectedForward = ((20 + (20 - movement)) / 2) * 20 * 20
		const expectedReverse = ((20 + (20 + movement)) / 2) * 20 * 20
		expect(forward.report.volume).toBeCloseTo(expectedForward, 6)
		expect(reverse.report.volume).toBeCloseTo(expectedReverse, 6)
		expect(analyzeGeometry(r).printability).toBe('printable')
	})

	it('tapers multiple selected walls together', () => {
		const mesh = tallBox()
		const right = wallSelection(mesh, 'x', 1, 'right wall')
		const top = wallSelection(mesh, 'y', 1, 'back wall')
		const result = draftMesh(mesh, {
			selection: [right, top],
			pull: v3(0, 0, 1),
			neutral: v3(0, 0, 0),
			angle: 5 * DEG,
		})
		expect(result.report.ok).toBe(true)
		expect(result.report.walls).toHaveLength(2)
		const movement = 20 * Math.tan(5 * DEG)
		const out = result.mesh!
		expect(hasVertex(out, [BOX_RADIUS - movement, BOX_RADIUS - movement, 20])).toBe(true)
		expect(analyzeGeometry(out).printability).toBe('printable')
	})

	it('identifies the face and returns no modified mesh when the displacement collapses a wall', () => {
		const mesh = tallBox()
		const handle = wallSelection(mesh, 'x', 1, 'right wall')
		const result = draftMesh(mesh, {
			selection: handle,
			pull: v3(0, 0, 1),
			neutral: v3(0, 0, 0),
			angle: 50 * DEG,
		})
		expect(result.report.ok).toBe(false)
		expect(result.report.status).toBe('collapsed')
		expect(result.report.failedFace).toBeDefined()
		expect(result.report.failedFace).toBeLessThan(mesh.faces.length)
		expect(result.report.failedName).toBe('right wall')
		expect(result.report.message).toContain('right wall')
		expect(result.mesh).toBeUndefined()
	})

	it('returns no mesh for unresolved selections and identifies the selection face', () => {
		const mesh = tallBox()
		const vertex = nameSelectionBase(mesh, 'corner', { kind: 'vertex', index: 0 })
		const result = draftMesh(mesh, {
			selection: vertex,
			pull: v3(0, 0, 1),
			angle: 5 * DEG,
		})
		expect(result.report.ok).toBe(false)
		expect(result.report.status).toBe('unresolved')
		expect(result.report.failedName).toBe('corner')
		expect(result.mesh).toBeUndefined()

		const lost = nameSelectionBase(box({ radius: v3(1, 1, 1) }), 'missing face', {
			kind: 'face',
			index: 0,
		})
		const lostResult = draftMesh(mesh, {
			selection: lost,
			pull: v3(0, 0, 1),
			angle: 5 * DEG,
		})
		expect(lostResult.report.status).toBe('unresolved')
		expect(lostResult.mesh).toBeUndefined()
	})

	it('rejects walls whose normal is parallel to the pull direction and invalid options', () => {
		const mesh = tallBox()
		const top = wallSelection(mesh, 'z', 1, 'top face')
		const parallel = draftMesh(mesh, {
			selection: top,
			pull: v3(0, 0, 1),
			angle: 5 * DEG,
		})
		expect(parallel.report.ok).toBe(false)
		expect(parallel.report.status).toBe('collapsed')
		expect(parallel.report.failedName).toBe('top face')
		expect(parallel.mesh).toBeUndefined()

		const right = wallSelection(mesh, 'x', 1, 'right wall')
		expect(() => draftMesh(mesh, { selection: right, pull: v3(0, 0, 0) })).toThrow(/pull/)
		expect(() =>
			draftMesh(mesh, { selection: right, pull: v3(0, 0, 1), angle: Number.NaN })
		).toThrow(/angle/)
		expect(() => draftMesh(mesh, { pull: v3(0, 0, 1) })).toThrow(/selection/)
		expect(() =>
			draftMesh(mesh, { selection: right, pull: v3(0, 0, 1), tolerance: -1 })
		).toThrow(/tolerance/)

		const open = MeshBase.preservingTopology(
			[[0, 1, 2]],
			[new Vector3(0, 0, 0), new Vector3(1, 0, 0), new Vector3(0, 1, 0)]
		)
		expect(() =>
			draftMesh(open, {
				selection: nameSelectionBase(open, 'face', { kind: 'face', index: 0 }),
				pull: v3(0, 0, 1),
				angle: 5 * DEG,
			})
		).toThrow(/closed manifold/)
	})

	it('returns an unchanged copy at a zero draft angle without splitting topology', () => {
		// Centered box whose neutral plane z = 0 cuts every side wall.
		const mesh = box({ radius: v3(BOX_RADIUS, BOX_RADIUS, BOX_RADIUS) })
		expect(mesh.vectors).toHaveLength(8)
		expect(mesh.faces).toHaveLength(12)
		const right = wallSelection(mesh, 'x', 1, 'right wall')
		const left = wallSelection(mesh, 'x', -1, 'left wall')
		const result = draftMesh(mesh, {
			selection: right,
			pull: v3(0, 0, 1),
			angle: 0,
		})
		expect(result.report.ok).toBe(true)
		expect(result.report.verticesMoved).toBe(0)
		expect(analyzeGeometry(result.mesh!).volume).toBeCloseTo(8000, 9)
		const out = result.mesh as MeshBase
		expect(out).not.toBe(mesh)
		expect(out.vectors).toHaveLength(mesh.vectors.length)
		expect(out.faces).toHaveLength(mesh.faces.length)
		expect(out.faces).toEqual(mesh.faces)
		expect(out.vectors.map((v) => [v[0], v[1], v[2]])).toEqual(
			mesh.vectors.map((v) => [v[0], v[1], v[2]])
		)
		// Even faces cut by the neutral plane keep their selection resolution.
		for (const handle of [right, left]) {
			expect(resolveSelectionBase(mesh, handle).status).toBe('resolved')
			const resolved = resolveSelectionBase(out, handle)
			expect(resolved.status).toBe('resolved')
			expect(resolved.kind).toBe('face')
			expect(resolved.faces).toHaveLength(2)
		}
	})
})
