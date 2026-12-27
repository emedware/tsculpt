import { describe, expect, it } from 'vitest'
import { box } from '../../core/geometries'
import { TypedMesh } from '../../core/types/mesh'
import {
	type MeshPack,
	analyzePack,
	canonicalStatusCounts,
	isMeshPack,
	packBounds,
	packMesh,
	packMeshForTransfer,
	previewGridCacheKey,
	previewGridPlanes,
	previewGridRanges,
	previewGridStep,
	unpackMesh,
} from './pack'

/** Expand an indexed mesh into a non-indexed triangle soup (duplicate vertices). */
function soupPack(mesh: ReturnType<typeof box>): MeshPack {
	const vertices: number[] = []
	const indices: number[] = []
	for (const face of mesh.faces) {
		for (const index of face) {
			const v = mesh.vectors[index]
			indices.push(vertices.length / 3)
			vertices.push(v[0], v[1], v[2])
		}
	}
	return { vertices: new Float32Array(vertices), indices: new Uint32Array(indices) }
}

describe('packMeshForTransfer buffer ownership', () => {
	it('copies borrowed buffers so transferring them cannot detach the source mesh', () => {
		const mesh = box({ radius: 1 })
		const before = mesh.analyze()
		const { pack, transfer } = packMeshForTransfer(mesh)

		expect(transfer.length).toBeGreaterThan(0)
		expect(pack.vertices.byteLength).toBeGreaterThan(0)
		expect(packMeshForTransfer(mesh).pack.vertices).not.toBe(pack.vertices)

		// Simulate zero-copy transfer: only the copies detach.
		const vertexLength = pack.vertices.length
		const moved = structuredClone(pack, { transfer })
		expect(moved.vertices.length).toBe(vertexLength)
		expect(moved.vertices.length).toBeGreaterThan(0)

		// Source remains fully usable for consecutive renders / export-after-preview.
		expect(mesh.analyze()).toEqual(before)
		const again = packMeshForTransfer(mesh)
		expect(again.pack.vertices.length).toBe(moved.vertices.length)
		expect(again.pack.indices).toEqual(moved.indices)
	})

	it('TypedMesh: packMesh borrows verticesTyped/facesTyped, transfer copies leave the source intact', () => {
		const src = box({ radius: 1 })
		const typed = new TypedMesh([...src.faces], [...src.vectors])
		// Borrowed fast path (the dangerous one to transfer directly):
		expect(packMesh(typed).vertices).toBe(typed.verticesTyped)
		expect(packMesh(typed).indices).toBe(typed.facesTyped)

		const beforeVertices = typed.verticesTyped.slice()
		const beforeFaces = typed.facesTyped.slice()
		const { pack, transfer } = packMeshForTransfer(typed)
		expect(pack.vertices).not.toBe(typed.verticesTyped)
		expect(pack.indices).not.toBe(typed.facesTyped)

		const moved = structuredClone(pack, { transfer })
		expect(moved.vertices).toEqual(beforeVertices)
		// Source buffers untouched and still usable for a second transfer.
		expect(typed.verticesTyped).toEqual(beforeVertices)
		expect(typed.facesTyped).toEqual(beforeFaces)
		expect(packMeshForTransfer(typed).pack.vertices).toEqual(beforeVertices)
		expect(typed.analyze().vertexCount).toBe(src.vectors.length)
	})

	it('CsgResultMesh-like: rawVertices are borrowed by packMesh, transfer copies leave them intact', () => {
		const src = box({ radius: 1 })
		const soup = soupPack(src)
		// Duck-typed stand-in for CsgResultMesh (rawVertices/rawFaces getters).
		const rawVertices = soup.vertices
		const rawFaces = soup.indices
		const stub = {
			get rawVertices() {
				return rawVertices
			},
			get rawFaces() {
				return rawFaces
			},
		} as never
		expect(packMesh(stub).vertices).toBe(rawVertices) // borrowed

		const { pack, transfer } = packMeshForTransfer(stub)
		expect(pack.vertices).not.toBe(rawVertices)
		const moved = structuredClone(pack, { transfer })
		expect(moved.vertices).toEqual(rawVertices)
		expect(rawVertices.length).toBe(soup.vertices.length)
		expect(rawFaces.length).toBe(soup.indices.length)
	})

	it('repeatedly unpacks a transferred pack without detaching it (export after preview)', () => {
		const { pack, transfer } = packMeshForTransfer(box({ radius: 1 }))
		const moved = structuredClone(pack, { transfer })
		const first = unpackMesh(moved)
		const second = unpackMesh(moved)
		expect(second.faces.length).toBe(first.faces.length)
		expect(second.vectors.length).toBe(first.vectors.length)
		expect(moved.vertices.length).toBe(first.vectors.length * 3)
		expect(isMeshPack(moved)).toBe(true)
		expect(isMeshPack(first)).toBe(false)
	})
})

describe('canonical pack statistics', () => {
	it('duplicate-vertex soup: stats match the unpacked/exported form, not the soup source', () => {
		const indexed = box({ radius: 1 })
		const soup = soupPack(indexed)
		expect(soup.vertices.length / 3).toBe(36)

		// The soup as a topology-preserving mesh: 36v, open (not watertight).
		const soupMesh = new TypedMesh(
			Array.from(
				{ length: 12 },
				(_, i) => [i * 3, i * 3 + 1, i * 3 + 2] as [number, number, number]
			),
			Array.from({ length: 36 }, (_, i) => {
				const v = soup.vertices
				return [v[i * 3], v[i * 3 + 1], v[i * 3 + 2]] as unknown as (typeof indexed.vectors)[number]
			})
		)
		expect(soupMesh.analyze().vertexCount).toBe(36)
		expect(soupMesh.analyze().isWatertight).toBe(false)

		// Canonical stats (what the worker attaches): unpacked MeshBase dedupes
		// to the watertight 8v box that export produces.
		const canonical = analyzePack(soup)
		expect(canonical.vertexCount).toBe(8)
		expect(canonical.isWatertight).toBe(true)
		expect(canonical.printability).toBe('printable')
		expect(canonical).toEqual(unpackMesh(soup).analyze())

		// And through the transfer API used by the worker:
		const { pack } = packMeshForTransfer(soupMesh)
		expect(pack.stats).toEqual(canonical)
	})

	it('analyze:false splits analysis from transfer — geometry ready, no stats, buffers intact', () => {
		const mesh = box({ radius: 1 })
		const { pack, transfer } = packMeshForTransfer(mesh, { analyze: false })
		expect(pack.stats).toBeUndefined()
		const vertexLength = pack.vertices.length
		const moved = structuredClone(pack, { transfer })
		expect(moved.vertices.length).toBeGreaterThan(0)
		// Deferred canonical analysis on a copy gives the same stats.
		expect(
			analyzePack({ vertices: moved.vertices.slice(), indices: moved.indices.slice() })
		).toEqual(analyzePack(packMeshForTransfer(mesh).pack))
		// Viewer buffers were not detached by the analysis copy.
		expect(moved.vertices.length).toBe(vertexLength)
	})
})

describe('canonicalStatusCounts', () => {
	it('prefers canonical stats counts over raw pack lengths (36v soup -> 8v box)', () => {
		const soup = soupPack(box({ radius: 1 }))
		const stats = analyzePack(soup)
		expect(stats.vertexCount).toBe(8)
		expect(canonicalStatusCounts(stats, soup.vertices.length / 3, soup.indices.length / 3)).toEqual(
			{ vertices: 8, faces: stats.faceCount }
		)
	})

	it('falls back to supplied counts only when no stats exist', () => {
		expect(canonicalStatusCounts(null, 36, 12)).toEqual({ vertices: 36, faces: 12 })
		expect(canonicalStatusCounts(undefined)).toEqual({ vertices: 0, faces: 0 })
	})
})

describe('preview bounds / grid helpers', () => {
	it('computes packed bounds', () => {
		expect(packBounds(new Float32Array([0, 0, 0, 2, -1, 3]))).toEqual([0, -1, 0, 2, 0, 3])
	})

	it('grid step is a nice number; effective-grid key is stable under in-range bound wiggles', () => {
		expect(previewGridStep(120)).toBe(10)
		expect(previewGridStep(0)).toBe(0)

		const keyFor = (bounds: [number, number, number, number, number, number]) => {
			const step = previewGridStep(
				Math.max(bounds[3] - bounds[0], bounds[4] - bounds[1], bounds[5] - bounds[2])
			)
			const ranges = previewGridRanges(bounds, step)
			return previewGridCacheKey(ranges, previewGridPlanes(ranges, step), step, 'dark')
		}
		// Raw bounds differ, effective ranges/planes/step identical -> same key (grid reused).
		expect(keyFor([0.1, 0.1, 0.1, 9.9, 9.9, 9.9])).toBe(keyFor([0.4, 0.2, 0.3, 9.5, 9.8, 9.6]))
		// A range-growing change -> different key (grid rebuilt).
		expect(keyFor([0, 0, 0, 10, 10, 10])).not.toBe(keyFor([0, 0, 0, 25, 10, 10]))
		// Theme participates in the key.
		const ranges = previewGridRanges([0, 0, 0, 10, 10, 10], 1)
		const planes = previewGridPlanes(ranges, 1)
		expect(previewGridCacheKey(ranges, planes, 1, 'dark')).not.toBe(
			previewGridCacheKey(ranges, planes, 1, 'light')
		)
	})

	it('planes sit at 0 when the range straddles the axis, else at the near edge', () => {
		const ranges = previewGridRanges([-5, 3, -1, 5, 9, 1], 1)
		expect(previewGridPlanes(ranges, 1)).toEqual([0, 2, 0]) // near edge = min tick * step
	})
})
