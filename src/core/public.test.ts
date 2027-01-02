import { describe, expect, it } from 'vitest'
import { isComputed, resolveComputable } from './computed/base'
import { contour as contourExpr, mesh as meshExpr, vector as vectorExpr } from './expression/linear'
import { generation, linearExtrude, union, withGlobals } from './index'
import { box, circle, square } from './public'
import { v2, v3 } from './types/builders'
import { AContour } from './types/contour'
import { AMesh, MeshBase } from './types/mesh'

describe('public computed geometry surface', () => {
	it('returns computed contours from public shape constructors', async () => {
		const contour = square({ size: 2 })

		expect(isComputed(contour)).toBe(true)
		expect(await contour.translate(v2(1, 0)).compute()).toBeInstanceOf(AContour)
	})

	it('returns computed meshes from public extrusion and algorithm helpers', async () => {
		const left = linearExtrude(square({ size: 1 }), { height: 1 })
		const right = linearExtrude(circle({ radius: 0.75 }), { height: 1 })
		const combined = union(left, right)

		expect(isComputed(left)).toBe(true)
		expect(isComputed(combined)).toBe(true)
		expect(await left.compute()).toBeInstanceOf(MeshBase)
		expect(await combined.translate(v3(1, 0, 0)).compute()).toBeInstanceOf(AMesh)
	})

	it('resolves a computed mirrored mesh through the Mesh facade', async () => {
		const mirrored = box({ center: v3(2, 0, 0) }).mirrorX()

		expect(isComputed(mirrored)).toBe(true)
		const resolved = await mirrored.compute()
		expect(resolved).toBeInstanceOf(AMesh)
		expect([...resolved.vectors].every((v) => v[0] <= 0)).toBe(true)
		expect(resolved.bbox().max[0]).toBeLessThan(0)
		expect(resolved.analyze().printability).toBe('printable')
	})

	it('resolves a computed mirrored contour through the Contour facade', async () => {
		const mirrored = square({ size: 2 }).translate(v2(3, 0)).mirror(v2(0, 1))

		expect(isComputed(mirrored)).toBe(true)
		const resolved = await mirrored.compute()
		expect(resolved).toBeInstanceOf(AContour)
		const xs = resolved.flatPolygons.flatMap((p) => [...p.array].map((v) => v.x))
		expect(xs.every((x) => x < 0)).toBe(true)
	})

	it('resolves a computed smoothed contour through the Contour facade', async () => {
		const smoothed = square({ size: 2 }).smooth(1)

		expect(isComputed(smoothed)).toBe(true)
		const resolved = await smoothed.compute()
		expect(resolved).toBeInstanceOf(AContour)
		expect(resolved.length).toBe(1)
		expect(resolved[0].polygon.length).toBe(8)
		expect((await resolved.triangulate()).length).toBeGreaterThan(0)
	})

	it('resolves a computed filleted contour through the Contour facade', async () => {
		const filleted = square({ size: 2 }).fillet(0.2, 4)

		expect(isComputed(filleted)).toBe(true)
		const resolved = await filleted.compute()
		expect(resolved).toBeInstanceOf(AContour)
		expect(resolved.length).toBe(1)
		// 4 corners x (4 arc segments + 1 endpoint)
		expect(resolved[0].polygon.length).toBe(20)
		expect((await resolved.triangulate()).length).toBeGreaterThan(0)
	})

	it('resolves a computed chamfered contour through the Contour facade', async () => {
		const chamfered = square({ size: 2 }).chamfer(0.2)

		expect(isComputed(chamfered)).toBe(true)
		const resolved = await chamfered.compute()
		expect(resolved).toBeInstanceOf(AContour)
		expect(resolved[0].polygon.length).toBe(8)
		expect((await resolved.triangulate()).length).toBeGreaterThan(0)
	})

	it('resolves a computed simplified contour through the Contour facade', async () => {
		const simplified = circle({ radius: 1, segments: 64 }).simplify(0.1)

		expect(isComputed(simplified)).toBe(true)
		const resolved = await simplified.compute()
		expect(resolved).toBeInstanceOf(AContour)
		expect(resolved.length).toBe(1)
		expect(resolved[0].polygon.length).toBeLessThan(64)
		expect(resolved[0].polygon.length).toBeGreaterThanOrEqual(3)
		expect((await resolved.triangulate()).length).toBeGreaterThan(0)
	})

	it('resolves a computed mesh linearArray through the Mesh facade', async () => {
		const cube = box({})
		const patterned = cube.linearArray(3, v3(5, 0, 0))

		expect(isComputed(patterned)).toBe(true)
		// Unit tests use the fake union3 backend, which records its inputs.
		const resolved = (await patterned.compute()) as unknown as {
			inputs: AMesh[]
		}
		expect(resolved.inputs).toHaveLength(3)
		const boxes = resolved.inputs.map((m) => m.bbox())
		expect(Math.min(...boxes.map((b) => b.min[0]))).toBeCloseTo(-1, 6)
		expect(Math.max(...boxes.map((b) => b.max[0]))).toBeCloseTo(11, 6)
		const totalVolume = resolved.inputs.reduce((s, m) => s + m.analyze().volume, 0)
		expect(totalVolume).toBeCloseTo(24, 6) // 3 copies of the unit box (volume 8)
		// Merge mode through the facade resolves to the actual merged mesh.
		const merged = (await cube
			.linearArray(3, v3(5, 0, 0), { mode: 'merge' })
			.compute()) as unknown as AMesh
		expect(merged).toBeInstanceOf(AMesh)
		expect(merged.bbox().max[0]).toBeCloseTo(11, 6)
	})

	it('resolves a computed contour linearArray through the Contour facade', async () => {
		const patterned = square({ size: 1 }).linearArray(2, v2(2, 0))

		expect(isComputed(patterned)).toBe(true)
		const resolved = (await patterned.compute()) as unknown as {
			inputs: AContour[]
		}
		expect(resolved.inputs).toHaveLength(2)
	})

	it('exposes withGlobals publicly to scope generation controls', async () => {
		const before = generation.grain
		const coarse = await withGlobals(
			async () => (await circle({ radius: 10 }).compute())[0].polygon.length,
			{ grain: 10 }
		)
		const fine = await withGlobals(
			async () => (await circle({ radius: 10 }).compute())[0].polygon.length,
			{ grain: 0.1 }
		)
		expect(fine).toBeGreaterThan(coarse)
		// Previous values are restored when the scope ends.
		expect(generation.grain).toBe(before)
	})

	it('runs a sculpt-level nested withGlobals inside an outer scope without deadlocking', async () => {
		// Mirrors the preview worker, whose render scope already wraps
		// evaluation in withGlobals: a nested sculpt-level scope must merge
		// over the outer values (and restore them), not deadlock.
		const counts = await withGlobals(
			async () => {
				const outer = (await circle({ radius: 10 }).compute())[0].polygon.length
				const inner = await withGlobals(
					async () => (await circle({ radius: 10 }).compute())[0].polygon.length,
					{ grain: 0.1 }
				)
				const restored = (await circle({ radius: 10 }).compute())[0].polygon.length
				return { outer, inner, restored }
			},
			{ grain: 2 }
		)
		expect(counts.inner).toBeGreaterThan(counts.outer)
		expect(counts.restored).toBe(counts.outer)
	})

	it('resolves computed face and vertex normals as values', async () => {
		const faceResult = box({}).faceNormals()
		const vertexResult = box({}).vertexNormals()

		expect(isComputed(faceResult)).toBe(true)
		const faces = await faceResult.compute()
		const vertices = await vertexResult.compute()

		const mesh = await box({}).compute()
		expect(faces).toHaveLength(mesh.faces.length)
		expect(vertices).toHaveLength(mesh.vectors.length)
		for (const n of [...faces, ...vertices]) {
			expect([...n].every(Number.isFinite)).toBe(true)
			const length = Math.hypot(n[0], n[1], n[2])
			expect(length === 0 || Math.abs(length - 1) < 1e-9).toBe(true)
		}
		// Same values as the base mesh methods.
		expect(faces.map((n) => [...n])).toEqual(mesh.faceNormals().map((n) => [...n]))
		expect(vertices.map((n) => [...n])).toEqual(mesh.vertexNormals().map((n) => [...n]))
	})

	it('resolves a computed smoothed mesh through the Mesh facade', async () => {
		const smoothed = box({}).smooth({ iterations: 1 })

		expect(isComputed(smoothed)).toBe(true)
		const resolved = await smoothed.compute()
		const mesh = await box({}).compute()
		expect(resolved).toBeInstanceOf(AMesh)
		expect(resolved.faces).toHaveLength(mesh.faces.length)
		expect(resolved.vectors).toHaveLength(mesh.vectors.length)
		// The facade must resolve the smoothed coordinates, not the source:
		// on the unit cube every vertex is interior and moves inward.
		expect(resolved.vectors.map((v) => [...v])).not.toEqual(mesh.vectors.map((v) => [...v]))
		for (const v of resolved.vectors)
			for (const coordinate of v) expect(Math.abs(coordinate)).toBeLessThan(1)
		// Vertex 0 is neighbour to vertices 1, 2, 3 and 4 whose average is
		// (0, 0, −0.5): factor 0.5 moves (−1, −1, −1) halfway toward it.
		expect([...resolved.vectors[0]]).toEqual([-0.5, -0.5, -0.75])
	})

	it('resolves a computed mesh section to a rectangle contour', async () => {
		const sectioned = box({}).section(v3(0, 0, 1))

		expect(isComputed(sectioned)).toBe(true)
		const resolved = (await sectioned.compute()) as unknown as AContour
		expect(resolved).toBeInstanceOf(AContour)
		expect(resolved.length).toBe(1)
		expect(resolved[0].polygon.length).toBe(4)
		let twice = 0
		const polygon = resolved[0].polygon
		for (let i = 0; i < polygon.length; i++) {
			const a = polygon[i]
			const b = polygon[(i + 1) % polygon.length]
			twice += a.x * b.y - b.x * a.y
		}
		expect(twice / 2).toBeCloseTo(4, 9)
		// Same contour as the base mesh method.
		const mesh = await box({}).compute()
		expect(resolved[0].polygon.map((p) => [p.x, p.y])).toEqual(
			mesh.section(v3(0, 0, 1))[0].polygon.map((p) => [p.x, p.y])
		)
	})

	it('accepts computed geometry in contour expressions', async () => {
		const expr = contourExpr`${square({ size: 1 })} | ${circle({ radius: 0.5 })}`

		expect(isComputed(expr)).toBe(true)
		const resolved = await expr.compute()
		expect(resolved).toBeInstanceOf(AContour)
	})

	it('accepts computed geometry in mesh expressions and resolves vectors', async () => {
		const expr = meshExpr`${box({})} - ${box({ center: v3(0.5, 0, 0) })}`

		expect(isComputed(expr)).toBe(true)
		expect(await resolveComputable(expr)).toBeInstanceOf(AMesh)
		const vec = await resolveComputable(vectorExpr`${v3(1, 0, 0)} + ${v3(0, 1, 0)}`)
		expect([...vec]).toEqual([1, 1, 0])
		await expect(meshExpr`${box({})} + ${box({})}`.compute()).rejects.toThrow()
	})
})
