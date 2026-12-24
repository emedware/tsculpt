import { describe, expect, it } from 'vitest'
import { meshToMeshData } from '../client/lib/mesh-export'
import { box } from '../core/geometries'
import { v3 } from '../core/types/builders'
import { type MeshData, type Vector3Data, getHandler } from '../io/index'

// File round trips with analytic fixtures. Export preserves source
// coordinates (src/io/jscadGen.ts write), matching the CLI exporter, but
// import still swaps Y/Z and reverses winding (read; unchanged), so a
// tsculpt write→read round trip does NOT preserve coordinates: an
// asymmetric translated box (2×3×4 at (10,20,30)) comes back with Y/Z
// swapped extents. The write-side source coordinates are pinned by the
// fast jscadGen.test.ts; the tests below pin the combined behavior.

const handler = (ext: string) => {
	const h = getHandler(ext)
	if (!h) throw new Error(`no handler for ${ext}`)
	return h
}

function trisOf(data: MeshData): [Vector3Data, Vector3Data, Vector3Data][] {
	if ('vertices' in data && data.vertices) {
		return (data.faces as [number, number, number][]).map(
			(f) => f.map((i) => data.vertices![i]!) as [Vector3Data, Vector3Data, Vector3Data]
		)
	}
	return data.faces as [Vector3Data, Vector3Data, Vector3Data][]
}

function volumeOf(tris: [Vector3Data, Vector3Data, Vector3Data][]): number {
	let v = 0
	for (const [a, b, c] of tris) {
		v +=
			(a[0] * (b[1] * c[2] - b[2] * c[1]) -
				a[1] * (b[0] * c[2] - b[2] * c[0]) +
				a[2] * (b[0] * c[1] - b[1] * c[0])) /
			6
	}
	return v
}

function extentsOf(tris: [Vector3Data, Vector3Data, Vector3Data][]) {
	const mins = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY]
	const maxs = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY]
	for (const tri of tris)
		for (const v of tri)
			for (let i = 0; i < 3; i++) {
				mins[i] = Math.min(mins[i]!, v[i]!)
				maxs[i] = Math.max(maxs[i]!, v[i]!)
			}
	return { mins, sizes: maxs.map((m, i) => m - mins[i]!) }
}

describe('file round trips (real box through real handlers)', () => {
	it('binary STL write→read preserves volume; import Y/Z swap yields swapped extents', () => {
		const mesh = box({ radius: v3(1, 1.5, 2), center: v3(10, 20, 30) })
		const data = handler('stl').write(meshToMeshData(mesh) as never)
		const back = handler('stl').read(data as ArrayBuffer)
		const tris = trisOf(back)
		expect(tris).toHaveLength(12)
		// Analytic: 2×3×4 box → volume 24. Export preserves source sizes
		// (2,3,4); read swaps Y/Z, so the round-tripped sizes are (2,4,3)
		// and mins (9,28,18.5) instead of the original (9,18.5,28).
		// Pinned exactly by the fast jscadGen.test.ts (see there).
		expect(Math.abs(volumeOf(tris))).toBeCloseTo(24, 2)
		const { mins, sizes } = extentsOf(tris)
		sizes.forEach((s, i) => expect(s).toBeCloseTo([2, 4, 3][i]!, 2))
		mins.forEach((m, i) => expect(m).toBeCloseTo([9, 28, 18.5][i]!, 2))
	})

	it('OBJ text write→read preserves volume', () => {
		const mesh = box({ radius: v3(1, 1.5, 2), center: v3(10, 20, 30) })
		const text = handler('obj').write(meshToMeshData(mesh) as never)
		expect(typeof text).toBe('string')
		const tris = trisOf(handler('obj').read(text as string))
		expect(tris).toHaveLength(12)
		expect(Math.abs(volumeOf(tris))).toBeCloseTo(24, 2)
	})

	it('indexed and explicit mesh data export identical STL geometry', () => {
		const mesh = box({ radius: 1 })
		const indexed = handler('stl').write(meshToMeshData(mesh) as never)
		const explicit: MeshData = {
			faces: mesh.faces.map(
				(f) =>
					f.map((i) => {
						const v = mesh.vectors[i]!
						return [v.x, v.y, v.z] as Vector3Data
					}) as [Vector3Data, Vector3Data, Vector3Data]
			),
		}
		const explicitBytes = handler('stl').write(explicit)
		const canon = (d: unknown) =>
			trisOf(handler('stl').read(d as ArrayBuffer))
				.map((t) => t.map((v) => v.map((n) => Math.round(n * 1000)).join(',')).join('|'))
				.sort()
		expect(canon(explicitBytes)).toEqual(canon(indexed))
	})
})
