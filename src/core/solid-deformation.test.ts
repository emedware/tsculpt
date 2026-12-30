import { describe, expect, expectTypeOf, it } from 'vitest'
import { isComputed } from './computed/base'
import { lift } from './computed/factories'
import { Mesh } from './facades'
import { box } from './geometries'
import { analyzeGeometry } from './geometry-utils'
import { type LocalFrameBase, frameBase } from './local-coordinate-frames'
import { deform, deformSolid, box as publicBox } from './public'
import { type SolidDeformationResult, deformMesh, deformSolidBase } from './solid-deformation'
import { MeshBase, Vector3, v3 } from './types'

function bar(): MeshBase {
	// x,y in [-1,1], z in [0,10]
	return box({ radius: v3(1, 1, 5), center: v3(0, 0, 5) })
}

function cube(): MeshBase {
	return box({ radius: v3(1, 1, 1) })
}

function hasVertex(mesh: MeshBase, point: readonly number[], tolerance = 1e-7): boolean {
	return mesh.vectors.some(
		(vertex) =>
			Math.hypot(vertex[0] - point[0], vertex[1] - point[1], vertex[2] - point[2]) <= tolerance
	)
}

function snapshot(mesh: MeshBase): { vectors: number[][]; faces: number[][] } {
	return {
		vectors: mesh.vectors.map((v) => [v[0], v[1], v[2]]),
		faces: mesh.faces.map((f) => [f[0], f[1], f[2]]),
	}
}

function expectClosed(mesh: MeshBase): void {
	const stats = analyzeGeometry(mesh)
	expect(stats.boundaryEdges, 'boundary edges').toBe(0)
	expect(stats.nonManifoldEdges, 'non-manifold edges').toBe(0)
	expect(stats.isConsistentOrientation, 'orientation').toBe(true)
	expect(stats.isWatertight, 'watertight').toBe(true)
	expect(stats.isManifold, 'manifold').toBe(true)
	expect(stats.printability, 'printability').toBe('printable')
}

describe('solid deformation', () => {
	it('exposes concrete and computed APIs with types', async () => {
		const mesh = cube()
		const concrete = deformSolidBase(mesh, { twistAngle: Math.PI / 2, segments: 2 })
		expectTypeOf(concrete).toEqualTypeOf<SolidDeformationResult>()
		expect(concrete.report.ok).toBe(true)
		expect(deformMesh).toBe(deformSolidBase)

		const body = publicBox({ radius: v3(1, 1, 1) })
		const twist = lift(() => Math.PI / 2)()
		const computed = deformSolid(body, {
			twistAngle: twist,
			segments: lift(() => 2)(),
		})
		expect(isComputed(computed)).toBe(true)
		const resolved = await computed.compute()
		expect(resolved.report.ok).toBe(true)
		expect(resolved.mesh).toBeDefined()
		expect(analyzeGeometry(resolved.mesh!).volume).toBeCloseTo(concrete.report.volume, 8)

		const viaMethod = await body.deform({ twistAngle: Math.PI / 2, segments: 2 }).compute()
		expect(viaMethod.report.ok).toBe(true)
		expect(analyzeGeometry(viaMethod.mesh!).volume).toBeCloseTo(concrete.report.volume, 8)

		const alias = await deform(body, { twistAngle: Math.PI / 2, segments: 2 }).compute()
		expect(alias.report.ok).toBe(true)
	})

	it('twists a closed bar 90 degrees over its height with the base fixed and end rotated', () => {
		const mesh = bar()
		const before = snapshot(mesh)
		const result = deformSolidBase(mesh, { twistAngle: Math.PI / 2 })
		expect(result.report.ok).toBe(true)
		const deformed = result.mesh as MeshBase
		expectClosed(deformed)
		expect(result.report.status).toBe('deformed')
		expect(result.report.twistAngle).toBe(Math.PI / 2)
		expect(result.report.from).toBe(0)
		expect(result.report.to).toBe(10)
		expect(result.report.vertices).toBe(deformed.vectors.length)
		expect(result.report.triangles).toBe(deformed.faces.length)
		expect(result.report.refinedVertices).toBeGreaterThan(0)
		expect(result.report.refinedEdges).toBeGreaterThan(0)
		// Inputs are never mutated.
		expect(snapshot(mesh)).toEqual(before)

		// Original bottom corners (indices 0..3) stay fixed at z = 0.
		for (let index = 0; index < 4; index++) {
			expect([
				deformed.vectors[index][0],
				deformed.vectors[index][1],
				deformed.vectors[index][2],
			]).toEqual(before.vectors[index])
		}
		// Original top corners (indices 4..7) rotate 90 degrees CCW about Z.
		for (let index = 4; index < 8; index++) {
			const [x, y, z] = before.vectors[index]
			expect(deformed.vectors[index][2]).toBeCloseTo(z, 10)
			expect(deformed.vectors[index][0]).toBeCloseTo(-y, 10)
			expect(deformed.vectors[index][1]).toBeCloseTo(x, 10)
		}
		// Intermediate vertices stay within the twisted bounds and follow the
		// proportional twist angle.
		for (const vertex of deformed.vectors) {
			expect(Math.hypot(vertex[0], vertex[1])).toBeLessThanOrEqual(Math.hypot(1, 1) + 1e-9)
			expect(vertex[2]).toBeGreaterThanOrEqual(-1e-9)
			expect(vertex[2]).toBeLessThanOrEqual(10 + 1e-9)
		}
		expect(hasVertex(deformed, [1, -1, 2.5])).toBe(false)
		// (1, -1) rotated 45 degrees at z = 5.
		const angle = (Math.PI / 2) * 0.5
		expect(
			hasVertex(deformed, [
				Math.cos(angle) * 1 - Math.sin(angle) * -1,
				Math.sin(angle) * 1 + Math.cos(angle) * -1,
				5,
			])
		).toBe(true)
	})

	it('bends with a signed radius, refines long edges and carries endpoint frames outside the interval', () => {
		const mesh = bar()
		const result = deformSolidBase(mesh, { bendRadius: 10 })
		expect(result.report.ok).toBe(true)
		const deformed = result.mesh as MeshBase
		expectClosed(deformed)
		expect(result.report.refinedVertices).toBeGreaterThan(0)
		const angle = 10 / 10
		const cos = Math.cos(angle)
		const sin = Math.sin(angle)
		// Bottom face (z = 0) stays fixed.
		for (let index = 0; index < 4; index++) {
			const original = mesh.vectors[index]
			expect([
				deformed.vectors[index][0],
				deformed.vectors[index][1],
				deformed.vectors[index][2],
			]).toEqual([original[0], original[1], original[2]])
		}
		// Top corner (1, 1, 10) maps onto the bent arc frame.
		const top = deformed.vectors[6]
		expect(top[0]).toBeCloseTo(1, 10)
		expect(top[1]).toBeCloseTo(10 * (1 - cos) + cos, 10)
		expect(top[2]).toBeCloseTo(10 * sin - sin, 10)
		// Negative radius bends toward -Y: the outer +Y side has radius 11.
		const opposite = deformSolidBase(mesh, { bendRadius: -10 })
		expect(opposite.report.ok).toBe(true)
		const oppositeTop = (opposite.mesh as MeshBase).vectors[6]
		expect(oppositeTop[1]).toBeCloseTo(-10 * (1 - cos) + cos, 10)
		expect(oppositeTop[2]).toBeCloseTo(11 * sin, 10)

		// Bounded interval: original vertices below `from` stay put; vertices
		// above `to` are carried rigidly by the end frame.
		const tall = box({ radius: v3(1, 1, 6), center: v3(0, 0, 6) }) // z in [0, 12]
		const bounded = deformSolidBase(tall, { bendRadius: 10, from: 2, to: 8 })
		expect(bounded.report.ok).toBe(true)
		expectClosed(bounded.mesh as MeshBase)
		const boundedMesh = bounded.mesh as MeshBase
		for (let index = 0; index < 4; index++) {
			const original = tall.vectors[index]
			expect([
				boundedMesh.vectors[index][0],
				boundedMesh.vectors[index][1],
				boundedMesh.vectors[index][2],
			]).toEqual([original[0], original[1], original[2]])
		}
		const endAngle = 6 / 10
		const endCos = Math.cos(endAngle)
		const endSin = Math.sin(endAngle)
		// Top corner (1, 1, 12): end frame at z = 8 plus 4 units along tangent.
		const carried = boundedMesh.vectors[6]
		expect(carried[0]).toBeCloseTo(1, 10)
		expect(carried[1]).toBeCloseTo(10 * (1 - endCos) + endCos + 4 * endSin, 10)
		expect(carried[2]).toBeCloseTo(2 + 10 * endSin - endSin + 4 * endCos, 10)
	})

	it('maps shared vertices once in the chosen frame and preserves seams and inputs', () => {
		const mesh = cube()
		const frame = frameBase({ origin: [0, 0, 0], z: [0, 0, 1], xHint: [1, 0, 0] })
		let calls = 0
		const result = deformSolidBase(mesh, {
			frame,
			map: (point) => {
				calls++
				return v3(point[0] * 2, point[1], point[2])
			},
		})
		expect(result.report.ok).toBe(true)
		const deformed = result.mesh as MeshBase
		expectClosed(deformed)
		// Each unique vertex after refinement is mapped exactly once (not per face).
		expect(calls).toBe(result.report.vertices)
		expect(result.report.vertices).toBe(mesh.vectors.length)
		// Frame is used for local coordinates: a rotated frame keeps the same map.
		const rotated = frameBase({ z: [1, 0, 0], xHint: [0, 1, 0] })
		const rotatedResult = deformSolidBase(mesh, {
			frame: rotated,
			map: (point) => {
				calls++
				return v3(point[0] * 2, point[1], point[2])
			},
		})
		expect(rotatedResult.report.ok).toBe(true)
		expectClosed(rotatedResult.mesh as MeshBase)
	})

	it('keeps seams closed and inputs unchanged when bend followed by a custom map is evaluated twice', async () => {
		const mesh = bar()
		const before = snapshot(mesh)
		const options = {
			bendRadius: 20,
			map: (point: Vector3) => v3(point.x, point.y * 0.9, point.z),
		}
		const first = deformSolidBase(mesh, options)
		const second = deformSolidBase(mesh, options)
		expect(first.report.ok).toBe(true)
		expect(second.report.ok).toBe(true)
		expectClosed(first.mesh as MeshBase)
		expectClosed(second.mesh as MeshBase)
		expect(snapshot(mesh)).toEqual(before)
		expect((second.mesh as MeshBase).vectors.length).toBe((first.mesh as MeshBase).vectors.length)
		expect((second.mesh as MeshBase).faces.length).toBe((first.mesh as MeshBase).faces.length)
		expect(analyzeGeometry(second.mesh as MeshBase).volume).toBeCloseTo(
			analyzeGeometry(first.mesh as MeshBase).volume,
			10
		)
		// Computed evaluation twice yields the same closed geometry and leaves the
		// source mesh untouched.
		const computed = deformSolid(publicBox({ radius: v3(1, 1, 5), center: v3(0, 0, 5) }), options)
		const a = await computed.compute()
		const b = await computed.compute()
		expect(a.report.ok).toBe(true)
		expect(b.report.ok).toBe(true)
		expectClosed(a.mesh as MeshBase)
		expectClosed(b.mesh as MeshBase)
		expect(snapshot(mesh)).toEqual(before)
		expect((b.mesh as MeshBase).vectors.length).toBe((a.mesh as MeshBase).vectors.length)
	})

	it('reports collapsed faces and preserves the original when a mapping collapses faces to zero area', () => {
		const mesh = cube()
		const before = snapshot(mesh)
		const result = deformSolidBase(mesh, {
			interval: [-1, 1],
			map: (point) => v3(point.x, point.y, 0),
		})
		expect(result.report.ok).toBe(false)
		expect(result.report.status).toBe('collapsed')
		expect(result.mesh).toBeUndefined()
		// The 8 side faces (box faces 4..11) collapse to zero area; top and bottom
		// (0..3) stay nonzero before collision checking.
		expect([...result.report.collapsedFaces]).toEqual([4, 5, 6, 7, 8, 9, 10, 11])
		expect([...result.report.failedFaces]).toEqual([4, 5, 6, 7, 8, 9, 10, 11])
		expect(result.report.message).toContain('original preserved')
		// Original is preserved exactly.
		expect(snapshot(mesh)).toEqual(before)
	})

	it('reports non-finite maps as invalid without mutating the input', () => {
		const mesh = cube()
		const before = snapshot(mesh)
		const result = deformSolidBase(mesh, {
			map: (point) => v3(point.x, point.y, Number.NaN),
		})
		expect(result.report.ok).toBe(false)
		expect(result.report.status).toBe('invalid')
		expect(result.mesh).toBeUndefined()
		expect(result.report.failedFaces.length).toBe(mesh.faces.length)
		expect(snapshot(mesh)).toEqual(before)
	})

	it('reports orientation inversion and collisions without returning a partial mesh', () => {
		const mesh = bar()
		const before = snapshot(mesh)
		const reflected = deformSolidBase(mesh, {
			// Reflection across x = 0 flips orientation (negative signed volume).
			map: (point) => v3(-point.x, point.y, point.z),
		})
		expect(reflected.report.ok).toBe(false)
		expect(reflected.report.status).toBe('orientation')
		expect(reflected.mesh).toBeUndefined()
		expect(snapshot(mesh)).toEqual(before)

		// A bend radius smaller than half the bar thickness folds the inner wall
		// through itself and must be reported as a collision.
		const folded = deformSolidBase(mesh, { bendRadius: 0.25, segments: 4 })
		expect(folded.report.ok).toBe(false)
		expect(['collision', 'orientation', 'collapsed']).toContain(folded.report.status)
		expect(folded.mesh).toBeUndefined()
		expect(snapshot(mesh)).toEqual(before)
	})

	it('supports a mirrored frame without inverting the solid', () => {
		const mesh = cube()
		const mirroredFrame: LocalFrameBase = frameBase().mirror('x')
		const result = deformSolidBase(mesh, {
			frame: mirroredFrame,
			twistAngle: Math.PI / 2,
			segments: 2,
		})
		expect(result.report.ok).toBe(true)
		expectClosed(result.mesh as MeshBase)
		expect(result.report.frame.handedness).toBe(-1)
	})

	it('throws for malformed options and non-solid inputs', () => {
		const mesh = cube()
		expect(() => deformSolidBase(mesh, { from: 2, to: 2 })).toThrow(/from < to/)
		expect(() => deformSolidBase(mesh, { from: 3, to: 2 })).toThrow(/from < to/)
		expect(() => deformSolidBase(mesh, { bendRadius: Number.NaN })).toThrow(/bendRadius/)
		expect(() => deformSolidBase(mesh, { twistAngle: Number.POSITIVE_INFINITY })).toThrow(
			/twistAngle/
		)
		expect(() => deformSolidBase(mesh, { maxEdgeLength: 0 })).toThrow(/maxEdgeLength/)
		expect(() => deformSolidBase(mesh, { segments: 0 })).toThrow(/segments/)
		expect(() => deformSolidBase(mesh, { tolerance: -1 })).toThrow(/tolerance/)
		expect(() => deformSolidBase(mesh, { validate: 'yes' as unknown as boolean })).toThrow(
			/validate/
		)
		expect(() => deformSolidBase(mesh, { frame: 'bad' as unknown as LocalFrameBase })).toThrow(
			/frame/
		)
		expect(() =>
			deformSolidBase(mesh, { map: 'bad' as unknown as (point: Vector3) => Vector3 })
		).toThrow(/map/)
		expect(() => deformSolidBase(mesh, { map: () => [1, 2] as unknown as Vector3 })).toThrow(
			/map result/
		)
		// Open mesh (remove one face): rejected as non-solid.
		const open = MeshBase.preservingTopology(
			mesh.faces.slice(0, -1),
			mesh.vectors.map((v) => new Vector3(v[0], v[1], v[2]))
		)
		expect(() => deformSolidBase(open, {})).toThrow(/closed manifold solid/)
		expect(() => deformSolidBase(mesh, { interval: [0] as unknown as [number, number] })).toThrow(
			/interval/
		)
	})

	it('leaves unchanged geometry as an identity copy with preserved selections', () => {
		const mesh = cube()
		const handle = mesh.select('front', {
			kind: 'face',
			predicate: (face) => face.normal[1] < -0.99,
		})
		const result = deformSolidBase(mesh, {})
		expect(result.report.ok).toBe(true)
		const identity = result.mesh as MeshBase
		expectClosed(identity)
		expect(identity.vectors.length).toBe(mesh.vectors.length)
		expect(identity.faces.length).toBe(mesh.faces.length)
		expect(handle.name).toBe('front')
		for (let index = 0; index < mesh.vectors.length; index++)
			expect([
				identity.vectors[index][0],
				identity.vectors[index][1],
				identity.vectors[index][2],
			]).toEqual([mesh.vectors[index][0], mesh.vectors[index][1], mesh.vectors[index][2]])
		expect(result.report.volume).toBeCloseTo(analyzeGeometry(mesh).volume, 10)
	})

	it('computed facade observes plain option mutations between evaluations', async () => {
		const options = { twistAngle: Math.PI / 2, segments: 2 }
		const part = publicBox({ radius: v3(1, 1, 1) })
		const computation = deformSolid(part, options)
		const first = await computation.compute()
		expect(first.report.ok, first.report.message).toBe(true)
		expect(first.report.twistAngle).toBeCloseTo(Math.PI / 2, 12)
		expect(first.report.volume).toBeGreaterThan(5)
		expect(first.report.volume).not.toBeCloseTo(8, 4)
		const firstVolume = first.report.volume
		options.twistAngle = 0
		const second = await computation.compute()
		expect(second.report.ok, second.report.message).toBe(true)
		expect(second.report.twistAngle).toBe(0)
		expect(second.report.volume).toBeCloseTo(8, 6)
		expect(second.report.volume).not.toBeCloseTo(firstVolume, 4)

		// Plain array/interval fields are also dependency-tracked in place.
		const interval: [number, number] = [0, 10]
		const tall = publicBox({ radius: v3(1, 1, 5), center: v3(0, 0, 5) })
		const intervalComputation = deformSolid(tall, { interval, twistAngle: Math.PI / 2 })
		const before = await intervalComputation.compute()
		expect(before.report.ok, before.report.message).toBe(true)
		expect(before.report.to).toBe(10)
		interval[1] = 5
		const after = await intervalComputation.compute()
		expect(after.report.ok, after.report.message).toBe(true)
		expect(after.report.to).toBe(5)
		expect(after.report.volume).not.toBeCloseTo(before.report.volume, 4)

		// Plain frame option objects are observed when their fields mutate.
		const frameOptions = { origin: v3(0, 0, 0), z: v3(0, 0, 1) }
		const frameComputation = deformSolid(tall, { frame: frameOptions, twistAngle: Math.PI / 2 })
		const frameBefore = await frameComputation.compute()
		expect(frameBefore.report.ok, frameBefore.report.message).toBe(true)
		expect(frameBefore.report.from).toBe(0)
		frameOptions.origin[2] = 5
		const frameAfter = await frameComputation.compute()
		expect(frameAfter.report.ok, frameAfter.report.message).toBe(true)
		expect(frameAfter.report.from).toBe(-5)
	})

	it('reports collapse and failure face indices against original input faces after refinement', () => {
		const mesh = cube()
		const result = deformSolidBase(mesh, {
			twistAngle: 0.5,
			segments: 2,
			map: (point) => v3(0, point.y, point.z),
		})
		expect(result.report.ok).toBe(false)
		expect(result.report.status).toBe('collapsed')
		expect(result.mesh).toBeUndefined()
		expect(result.report.triangles).toBeGreaterThan(result.report.originalTriangles)
		expect(result.report.refinedFaces).toBeGreaterThan(0)
		expect(result.report.collapsedFaces.length).toBeGreaterThan(0)
		for (const face of result.report.collapsedFaces) {
			expect(Number.isInteger(face)).toBe(true)
			expect(face).toBeGreaterThanOrEqual(0)
			expect(face).toBeLessThan(result.report.originalTriangles)
		}
		expect([...result.report.collapsedFaces]).toEqual(
			[...new Set(result.report.collapsedFaces)].sort((a, b) => a - b)
		)
		expect([...result.report.failedFaces]).toEqual([...result.report.collapsedFaces])
	})

	it('refines only axial edges crossing the active interval', () => {
		const tall = box({ radius: v3(2, 2, 10), center: v3(0, 0, 10) }) // z in [0, 20]
		const result = deformSolidBase(tall, {
			from: 8,
			to: 12,
			twistAngle: Math.PI / 2,
			segments: 2,
		})
		expect(result.report.ok, result.report.message).toBe(true)
		const deformed = result.mesh as MeshBase
		expectClosed(deformed)
		expect(result.report.refinedVertices).toBeGreaterThan(0)
		expect(result.report.refinedVertices).toBeLessThan(100)
		const zLevels = [...new Set(deformed.vectors.map((v) => Math.round(v[2] * 1e9) / 1e9))].sort(
			(a, b) => a - b
		)
		expect(zLevels).toEqual([0, 8, 10, 12, 20])
		// Cross-section faces at the ends and wholly outside the interval stay
		// unrefined: only the four original corners remain at each end.
		expect(deformed.vectors.filter((v) => Math.abs(v[2]) < 1e-9)).toHaveLength(4)
		expect(deformed.vectors.filter((v) => Math.abs(v[2] - 20) < 1e-9)).toHaveLength(4)
	})

	it('computed Mesh.deform observes plain scalar and interval mutations between evaluations', async () => {
		const base = cube()
		const computedMesh = new Mesh({ faces: base.faces, vectors: base.vectors })
		const scalarOptions = { twistAngle: Math.PI / 2 }
		const scalarComputation = computedMesh.deform(scalarOptions)
		const first = await scalarComputation.compute()
		expect(first.report.ok, first.report.message).toBe(true)
		expect(first.report.twistAngle).toBeCloseTo(Math.PI / 2, 12)
		expect(first.report.volume).not.toBeCloseTo(8, 4)
		const firstVolume = first.report.volume
		scalarOptions.twistAngle = 0
		const second = await scalarComputation.compute()
		expect(second.report.ok, second.report.message).toBe(true)
		expect(second.report.twistAngle).toBe(0)
		expect(second.report.volume).toBeCloseTo(8, 6)
		expect(second.report.volume).not.toBeCloseTo(firstVolume, 4)

		const tallBase = bar()
		const tallMesh = new Mesh({ faces: tallBase.faces, vectors: tallBase.vectors })
		const interval: [number, number] = [0, 10]
		const intervalComputation = tallMesh.deform({
			interval,
			twistAngle: Math.PI / 2,
		})
		const before = await intervalComputation.compute()
		expect(before.report.ok, before.report.message).toBe(true)
		expect(before.report.to).toBe(10)
		expect(before.report.twistAngle).toBeCloseTo(Math.PI / 2, 12)
		interval[1] = 5
		const after = await intervalComputation.compute()
		expect(after.report.ok, after.report.message).toBe(true)
		expect(after.report.to).toBe(5)
		expect(after.report.volume).not.toBeCloseTo(before.report.volume, 4)
	})

	it('maps refined collision reports to original input faces without self-pairs', () => {
		const mesh = bar()
		const result = deformSolidBase(mesh, { bendRadius: 0.9 })
		expect(result.report.ok).toBe(false)
		expect(result.report.status).toBe('collision')
		expect(result.mesh).toBeUndefined()
		expect(result.report.triangles).toBeGreaterThan(result.report.originalTriangles)
		expect(result.report.refinedFaces).toBeGreaterThan(0)
		const pairKeys = new Set<string>()
		for (const [a, b] of result.report.collisionPairs) {
			expect(a).toBeLessThan(b)
			expect(a).toBeGreaterThanOrEqual(0)
			expect(b).toBeLessThan(result.report.originalTriangles)
			pairKeys.add(`${a}:${b}`)
		}
		expect(pairKeys.size).toBe(result.report.collisionPairs.length)
		expect(result.report.selfIntersectingFaces.length).toBeGreaterThan(0)
		expect(result.report.selfIntersectingFaces).toContain(4)
		for (const face of result.report.selfIntersectingFaces) {
			expect(Number.isInteger(face)).toBe(true)
			expect(face).toBeGreaterThanOrEqual(0)
			expect(face).toBeLessThan(result.report.originalTriangles)
		}
		expect([...result.report.selfIntersectingFaces]).toEqual(
			[...new Set(result.report.selfIntersectingFaces)].sort((a, b) => a - b)
		)
		const failed = new Set<number>()
		for (const [a, b] of result.report.collisionPairs) {
			failed.add(a)
			failed.add(b)
		}
		for (const face of result.report.selfIntersectingFaces) failed.add(face)
		expect([...result.report.failedFaces]).toEqual([...failed].sort((a, b) => a - b))
		expect(result.report.message).toContain('self-intersecting')
	})

	it('always validates orientation even when validate is false', () => {
		const mesh = cube()
		const reflected = deformSolidBase(mesh, {
			validate: false,
			map: (point) => v3(-point.x, point.y, point.z),
		})
		expect(reflected.report.ok).toBe(false)
		expect(reflected.report.status).toBe('orientation')
		expect(reflected.mesh).toBeUndefined()
		const valid = deformSolidBase(mesh, {
			validate: false,
			twistAngle: Math.PI / 2,
			segments: 2,
		})
		expect(valid.report.ok, valid.report.message).toBe(true)
		expectClosed(valid.mesh as MeshBase)
	})

	it('uses a chosen frame origin and axis for the active interval', () => {
		const mesh = bar() // z in [0,10]
		// Frame origin at z = 5 with +Z: local z = world z - 5, so local [0,5]
		// selects the upper half world z in [5,10].
		const frame = frameBase({ origin: [0, 0, 5], z: [0, 0, 1] })
		const result = deformSolidBase(mesh, {
			frame,
			from: 0,
			to: 5,
			twistAngle: Math.PI / 2,
		})
		expect(result.report.ok).toBe(true)
		const deformed = result.mesh as MeshBase
		expectClosed(deformed)
		expect(result.report.from).toBe(0)
		expect(result.report.to).toBe(5)
		// World bottom (z = 0) is local z = -5, below `from` => stays fixed.
		for (let index = 0; index < 4; index++) {
			const original = mesh.vectors[index]
			expect([
				deformed.vectors[index][0],
				deformed.vectors[index][1],
				deformed.vectors[index][2],
			]).toEqual([original[0], original[1], original[2]])
		}
		// World top (z = 10) is local z = 5 = `to`, rotated 90 degrees about Z.
		for (let index = 4; index < 8; index++) {
			const [x, y, z] = mesh.vectors[index]
			expect(deformed.vectors[index][2]).toBeCloseTo(z, 10)
			expect(deformed.vectors[index][0]).toBeCloseTo(-y, 10)
			expect(deformed.vectors[index][1]).toBeCloseTo(x, 10)
		}
	})
})
