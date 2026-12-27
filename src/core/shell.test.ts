import { describe, expect, it } from 'vitest'
import { isComputed } from './computed/base'
import { cylinder } from './geometries'
import { box } from './geometries'
import { box as computedBox } from './public'
import { shellMesh } from './shell'
import { v3 } from './types/builders'
import { MeshBase, TypedMesh } from './types/mesh'

// 20x10x6 box centred at the origin.
const box20 = () => box({ radius: v3(10, 5, 3) })

/** One level of triangle subdivision (edge midpoints shared), preserving winding. */
function subdividedOnce(src: ReturnType<typeof box20>) {
	const vectors = src.vectors.map((v) => [...v] as [number, number, number])
	const midpoints = new Map<string, number>()
	const mid = (a: number, b: number) => {
		const key = `${Math.min(a, b)}-${Math.max(a, b)}`
		let idx = midpoints.get(key)
		if (idx === undefined) {
			idx = vectors.length
			midpoints.set(key, idx)
			vectors.push(
				src.vectors[a].map((c, axis) => (c + src.vectors[b][axis]) / 2) as [number, number, number]
			)
		}
		return idx
	}
	const faces: [number, number, number][] = []
	for (const [a, b, c] of src.faces) {
		const ab = mid(a, b)
		const bc = mid(b, c)
		const ca = mid(c, a)
		faces.push([a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca])
	}
	return MeshBase.preservingTopology(
		faces,
		vectors.map((v) => v3(v[0], v[1], v[2]))
	)
}

/** L-shaped prism (thin 1-wide arms), as in the fillet tests. */
function lPrism() {
	const points: [number, number][] = [
		[0, 0],
		[2, 0],
		[2, 1],
		[1, 1],
		[1, 2],
		[0, 2],
	]
	const height = 3
	const fanFrom = 3
	const bottom = points.map(([x, y]) => v3(x, y, 0))
	const top = points.map(([x, y]) => v3(x, y, height))
	const faces: [ReturnType<typeof v3>, ReturnType<typeof v3>, ReturnType<typeof v3>][] = []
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

describe('shell hollow', () => {
	it('hollow box: volume 624, printable, outer bounds unchanged, inner bounds 18x8x4', () => {
		const src = box20()
		const out = src.shell(1)
		const stats = out.analyze()
		expect(stats.printability).toBe('printable')
		expect(stats.volume).toBeCloseTo(1200 - 576, 6) // 624
		expect(stats.boundingBox.min).toEqual([-10, -5, -3])
		expect(stats.boundingBox.max).toEqual([10, 5, 3])

		// Inner cavity vertices are the second half.
		const inner = out.vectors.slice(src.vectors.length)
		const min = [0, 1, 2].map((a) => Math.min(...inner.map((v) => v[a])))
		const max = [0, 1, 2].map((a) => Math.max(...inner.map((v) => v[a])))
		expect(max.map((m, a) => m - min[a])).toEqual([18, 8, 4])
		expect(min.map((m, a) => m + max[a]).map((s) => s / 2)).toEqual([0, 0, 0])
	})

	it('wall thickness is 1 perpendicular to every outer face, including corners', () => {
		const src = box20()
		const out = src.shell(1)
		const normals = src.faceNormals()
		src.faces.forEach((face, fi) => {
			const n = normals[fi]
			const p = src.vectors[face[0]]
			const d = n[0] * p[0] + n[1] * p[1] + n[2] * p[2]
			for (const idx of face) {
				const inner = out.vectors[src.vectors.length + idx]
				const dist = d - (n[0] * inner[0] + n[1] * inner[1] + n[2] * inner[2])
				expect(dist).toBeCloseTo(1, 9)
			}
		})
		// A corner inner vertex sits 1 from each incident outer plane.
		const corner = out.vectors
			.slice(src.vectors.length)
			.find((v) => v[0] === 9 && v[1] === 4 && v[2] === 2)
		expect(corner).toBeDefined()
	})

	it('hollow cylinder is printable with positive volume smaller than the source', () => {
		const src = cylinder({ radius: 5, height: 10 })
		const out = src.shell(1)
		const stats = out.analyze()
		expect(stats.printability).toBe('printable')
		expect(stats.isWatertight && stats.isManifold).toBe(true)
		expect(stats.signedVolume).toBeGreaterThan(0)
		expect(stats.volume).toBeLessThan(src.analyze().volume)
	})

	it('does not mutate the source mesh', () => {
		const src = box20()
		const beforeVectors = src.vectors.map((v) => [...v])
		const beforeFaces = src.faces.map((f) => [...f])
		const beforeVolume = src.analyze().volume
		const out = src.shell(1)
		expect(out).not.toBe(src)
		expect(src.vectors.map((v) => [...v])).toEqual(beforeVectors)
		expect(src.faces.map((f) => [...f])).toEqual(beforeFaces)
		expect(src.analyze().volume).toBeCloseTo(beforeVolume, 9)
		// Outer surface is unchanged and comes first.
		expect(out.faces.slice(0, src.faces.length).map((f) => [...f])).toEqual(beforeFaces)
	})

	it('rejects thickness that exceeds the feature size, accepts thickness that fits', () => {
		const cube2 = () => box({ radius: 1 }) // 2x2x2
		expect(() => cube2().shell(2)).toThrow(/exceeds the solid's feature size/)
		const ok = cube2().shell(0.5)
		expect(ok.analyze().printability).toBe('printable')
		expect(ok.analyze().volume).toBeCloseTo(8 - 1, 6)
	})

	it('rejects non-positive / non-finite thickness naming the shell thickness', () => {
		const src = box20()
		for (const t of [0, -1, Number.NaN, Number.POSITIVE_INFINITY])
			expect(() => src.shell(t)).toThrow(/shell thickness/)
	})

	it('rejects open and non-manifold input as not a closed manifold solid', () => {
		const src = box20()
		const open = MeshBase.preservingTopology(src.faces.slice(0, -1), src.vectors)
		expect(() => open.shell(1)).toThrow(/shell requires a closed manifold solid/)
		const nonManifold = MeshBase.preservingTopology([...src.faces, src.faces[0]], src.vectors)
		expect(() => nonManifold.shell(1)).toThrow(/shell requires a closed manifold solid/)
	})

	it('helper is exported from the core barrel and matches the method', async () => {
		const core = await import('./index')
		expect(core.shellMesh).toBe(shellMesh)
		const src = box20()
		expect(shellMesh(src, 1).analyze().volume).toBeCloseTo(src.shell(1).analyze().volume, 9)
	})

	it('subdivided planar box: edge-interior vertices keep exact thickness to both planes', () => {
		const src = subdividedOnce(box20())
		expect(src.analyze().printability).toBe('printable')
		const out = src.shell(1)
		const stats = out.analyze()
		expect(stats.printability).toBe('printable')
		expect(stats.volume).toBeCloseTo(624, 6)

		// Every inner vertex is exactly 1 from every incident outer plane
		// (corners: 3 planes, edge midpoints: 2, face interiors: 1) and
		// every inner face is parallel to its outer face at distance 1.
		const normals = src.faceNormals()
		src.faces.forEach((face, fi) => {
			const n = normals[fi]
			const p = src.vectors[face[0]]
			const d = n[0] * p[0] + n[1] * p[1] + n[2] * p[2]
			for (const idx of face) {
				const inner = out.vectors[src.vectors.length + idx]
				expect(d - (n[0] * inner[0] + n[1] * inner[1] + n[2] * inner[2])).toBeCloseTo(1, 9)
			}
		})

		// Edge-interior regression: midpoint of the top-front edge keeps its
		// along-edge coordinate and moves exactly (0, +1, -1).
		const srcIdx = src.vectors.findIndex((v) => v[0] === 0 && v[1] === -5 && v[2] === 3)
		expect(srcIdx).toBeGreaterThanOrEqual(0)
		const innerMid = out.vectors[src.vectors.length + srcIdx]
		expect([...innerMid]).toEqual([0, -4, 2])
	})

	it('rejects malformed indices with the closed-manifold error, not a TypeError', () => {
		const src = box20()
		// Out-of-range index (999) via TypedMesh's Uint32 faces.
		const outOfRangeFaces: [number, number, number][] = src.faces.map((f, i) =>
			i === 0 ? [f[0], f[1], 999] : [...f]
		)
		const typed = new TypedMesh(outOfRangeFaces, [...src.vectors])
		expect(() => typed.shell(1)).toThrow(/shell requires a closed manifold solid/)
		// Negative index.
		const negativeFaces: [number, number, number][] = src.faces.map((f, i) =>
			i === 0 ? [-1, f[1], f[2]] : [...f]
		)
		const negative = MeshBase.preservingTopology(negativeFaces, src.vectors)
		expect(() => negative.shell(1)).toThrow(/shell requires a closed manifold solid/)
		// Short face (only two indices).
		const shortFaces = [[0, 1] as unknown as [number, number, number], ...src.faces.slice(1)]
		const short = MeshBase.preservingTopology(shortFaces, src.vectors)
		expect(() => short.shell(1)).toThrow(/shell requires a closed manifold solid/)
	})

	it('rejects inconsistently oriented input (one flipped face)', () => {
		const src = box20()
		const faces: [number, number, number][] = src.faces.map((f, i) =>
			i === 0 ? [f[0], f[2], f[1]] : [...f]
		)
		const flipped = MeshBase.preservingTopology(faces, src.vectors)
		expect(flipped.analyze().isConsistentOrientation).toBe(false)
		expect(() => flipped.shell(1)).toThrow(/shell requires a closed manifold solid/)
	})

	it('rejects negative-volume input (all faces reversed)', () => {
		const src = box20()
		const faces: [number, number, number][] = src.faces.map((f) => [f[0], f[2], f[1]])
		const reversed = MeshBase.preservingTopology(faces, src.vectors)
		expect(reversed.analyze().signedVolume).toBeLessThan(0)
		expect(() => reversed.shell(1)).toThrow(/shell requires a closed manifold solid/)
	})

	it('per-face validation rejects thickness exceeding a thin arm', () => {
		// Arms are 1 wide; thickness 0.75 > half the arm width flips the
		// arm-end offset faces even though the cavity volume as a whole
		// would remain positive.
		expect(() => lPrism().shell(0.75)).toThrow(/exceeds the solid's feature size/)
	})

	it('combined check rejects thickness equal to the feature size (reflected cavity)', () => {
		// Every offset face of a 2-cube at thickness 2 keeps its normal
		// (it lands on the opposite wall), so the per-face check passes;
		// the combined-volume check (0 < combined < outer) rejects it.
		expect(() => box({ radius: 1 }).shell(2)).toThrow(/exceeds the solid's feature size/)
	})

	it('shells solids at large absolute coordinates (reference-relative volumes)', () => {
		for (const centre of [
			v3(2e6 + 0.37, 2e6 + 0.73, 2e6 + 0.19),
			v3(3e6 + 0.37, -2e6 + 0.73, 1e6 + 0.19),
			v3(2.5e6 + 0.37, 1.5e6 + 0.73, -3e6 + 0.19),
		]) {
			const src = box({ radius: v3(10, 5, 3), center: centre })
			const out = src.shell(1)
			const stats = out.analyze()
			expect(stats.printability).toBe('printable')
			expect(stats.volume).toBeCloseTo(624, 3)
			expect(stats.volume).toBeLessThan(src.analyze().volume)
			const inner = out.vectors.slice(src.vectors.length)
			const size = [0, 1, 2].map((a) => {
				const vals = inner.map((v) => v[a] - centre[a])
				return Math.max(...vals) - Math.min(...vals)
			})
			expect(size[0]).toBeCloseTo(18, 6)
			expect(size[1]).toBeCloseTo(8, 6)
			expect(size[2]).toBeCloseTo(4, 6)
		}
	})

	it('computed facade resolves box(...).shell(0.1) to a hollow mesh', async () => {
		const hollow = computedBox({}).shell(0.1)
		expect(isComputed(hollow)).toBe(true)
		const resolved = await hollow.compute()
		const stats = resolved.analyze()
		expect(stats.printability).toBe('printable')
		expect(stats.volume).toBeLessThan(8)
		expect(stats.volume).toBeGreaterThan(0)
	})
})
