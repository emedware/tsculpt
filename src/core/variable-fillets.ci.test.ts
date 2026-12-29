import { Box3, Ray, Triangle, Vector3 } from 'three'
import { expect, it } from 'vitest'
import { box, prism } from './geometries'
import { filletMesh } from './solid-fillet-chamfer'
import type { MeshBase } from './types/mesh'

// Topology checks alone miss strips that cross a neighbouring patch. Sweep
// triangle bounds in X, then test both sets of edges for proper crossings.
function checkSurface(mesh: MeshBase): void {
	const points = mesh.vectors.map((p) => new Vector3(p[0], p[1], p[2]))
	const normal = new Vector3()
	const faces = mesh.faces.map(([i, j, k]) => {
		const vertices = [points[i], points[j], points[k]]
		const triangle = new Triangle(...vertices)
		if (triangle.getNormal(normal).dot(vertices[0]) < -1e-8)
			throw new Error(`Inward face ${i}, ${j}, ${k}`)
		return { vertices, triangle, bounds: new Box3().setFromPoints(vertices) }
	})
	faces.sort((a, b) => a.bounds.min.x - b.bounds.min.x)
	const ray = new Ray()
	const hit = new Vector3()
	const bary = new Vector3()
	const crosses = (vertices: Vector3[], target: Triangle) => {
		for (let i = 0; i < 3; i++) {
			const a = vertices[i]
			const b = vertices[(i + 1) % 3]
			if (
				a === target.a ||
				a === target.b ||
				a === target.c ||
				b === target.a ||
				b === target.b ||
				b === target.c
			)
				continue
			ray.origin.copy(a)
			ray.direction.subVectors(b, a)
			if (!ray.intersectTriangle(target.a, target.b, target.c, false, hit)) continue
			const t = hit.distanceTo(a) / ray.direction.length()
			if (t <= 1e-8 || t >= 1 - 1e-8) continue
			if (target.getBarycoord(hit, bary) && Math.min(bary.x, bary.y, bary.z) > 1e-8) return true
		}
		return false
	}
	for (let i = 0; i < faces.length; i++) {
		const a = faces[i]
		for (let j = i + 1; j < faces.length; j++) {
			const b = faces[j]
			if (b.bounds.min.x > a.bounds.max.x) break
			if (!a.bounds.intersectsBox(b.bounds)) continue
			if (crosses(a.vertices, b.triangle) || crosses(b.vertices, a.triangle))
				throw new Error(
					`Crossing triangles at ${a.vertices[0].toArray()} and ${b.vertices[0].toArray()}`
				)
		}
	}
}

const cube = box({ radius: 5 })
const triangular = prism({ sides: 3, radius: 10, height: 10 })
const pentagonal = prism({ sides: 5, radius: 15, height: 15 })
const heptagonal = prism({ sides: 7, radius: 12, height: 12 })
for (const [mesh, at, radius] of [
	[cube, 12, 3],
	[cube, 18, 3],
	[triangular, 18, 3],
	[triangular, 17.3205080567, 2.5],
	[pentagonal, 17.6336, 2],
	[heptagonal, 12, 3],
] as const) {
	const samples =
		mesh === cube && at === 12
			? [undefined, 4, 8, 10, 11, 12, 14, 16, 20, 32]
			: mesh === heptagonal
				? [undefined, 4, 8, 10, 11, 12, 14, 16, 20, 24]
				: [undefined, 4, 8, 12, 16, 32]
	for (const segments of samples) {
		it(`keeps ${mesh === cube ? 'cube' : 'prism'} station ${at} unfolded at ${segments ?? 'default'} segments`, () => {
			const out = filletMesh(
				mesh,
				[
					{ at: 0, radius: 1 },
					{ at, radius },
				],
				{ segments }
			)
			const stats = out.analyze()
			expect(stats.printability).toBe('printable')
			expect(stats.boundaryEdges).toBe(0)
			expect(stats.nonManifoldEdges).toBe(0)
			expect(stats.isConsistentOrientation).toBe(true)
			checkSurface(out)
		}, 30000)
	}
}
