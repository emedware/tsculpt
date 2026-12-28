import { describe, expect, it } from 'vitest'
import { box } from '../core/geometries'
import type { AMesh } from '../core/types'
import { analyzeBooleanCounts, cleanupBooleanMesh } from './boolean-cleanup'

function toArrays(mesh: AMesh, scale = 1): { vertices: Float32Array; faces: Uint32Array } {
	const vertices = new Float32Array(mesh.vectors.length * 3)
	mesh.vectors.forEach((v, i) => {
		vertices[i * 3] = v[0] * scale
		vertices[i * 3 + 1] = v[1] * scale
		vertices[i * 3 + 2] = v[2] * scale
	})
	return { vertices, faces: new Uint32Array(mesh.faces.flat()) }
}

function volumeOf(vertices: Float32Array, faces: Uint32Array): number {
	let v6 = 0
	for (let i = 0; i < faces.length; i += 3) {
		const [a, b, c] = [faces[i], faces[i + 1], faces[i + 2]].map((k) => [
			vertices[k * 3],
			vertices[k * 3 + 1],
			vertices[k * 3 + 2],
		])
		v6 +=
			a[0] * (b[1] * c[2] - b[2] * c[1]) +
			a[1] * (b[2] * c[0] - b[0] * c[2]) +
			a[2] * (b[0] * c[1] - b[1] * c[0])
	}
	return v6 / 6
}

describe('boolean cleanup pass (fix-boolean-mesh-quality)', () => {
	it('keeps an already-clean closed solid clean and volume-preserving', () => {
		const { vertices, faces } = toArrays(box({ radius: 1 }))
		const result = cleanupBooleanMesh(vertices, faces)
		expect(result.counts.boundaryEdges).toBe(0)
		expect(result.counts.nonManifoldEdges).toBe(0)
		expect(result.counts.inconsistentOrientationEdges).toBe(0)
		expect(result.counts.degenerateFaces).toBe(0)
		expect(volumeOf(result.vertices, result.faces)).toBeCloseTo(8, 9)
	})

	it('welds near-duplicate seam vertices back into a closed manifold', () => {
		const { vertices, faces } = toArrays(box({ radius: 1 }))
		// Duplicate one corner with a tiny offset (as independently computed
		// BSP intersection points produce) and point some faces at the copy.
		const diag = Math.hypot(2, 2, 2)
		const offset = diag * 1e-6
		const copyIndex = vertices.length / 3
		const grown = new Float32Array(vertices.length + 3)
		grown.set(vertices)
		grown.set([vertices[0] + offset, vertices[1] + offset * 0.5, vertices[2]], vertices.length)
		const broken = new Uint32Array(faces)
		let remapped = 0
		for (let i = 0; i < broken.length; i++) {
			if (broken[i] === 0 && remapped < 2) {
				broken[i] = copyIndex
				remapped++
			}
		}
		expect(analyzeBooleanCounts(grown, broken).boundaryEdges).toBeGreaterThan(0)
		const result = cleanupBooleanMesh(grown, broken)
		expect(result.weldedVertices).toBeGreaterThan(0)
		expect(result.counts.boundaryEdges).toBe(0)
		expect(result.counts.nonManifoldEdges).toBe(0)
		expect(volumeOf(result.vertices, result.faces)).toBeCloseTo(8, 5)
	})

	it('eliminates a T-junction by splitting the long edge at the existing vertex', () => {
		const { vertices, faces } = toArrays(box({ radius: 1 }))
		const faceList: [number, number, number][] = []
		for (let i = 0; i < faces.length; i += 3) faceList.push([faces[i], faces[i + 1], faces[i + 2]])
		// Edge (0,1) is shared by two faces; insert its midpoint and split
		// only one of them, leaving a T-junction on the other.
		const midIndex = vertices.length / 3
		const grown = new Float32Array(vertices.length + 3)
		grown.set(vertices)
		for (let axis = 0; axis < 3; axis++) {
			grown[midIndex * 3 + axis] = (vertices[axis] + vertices[3 + axis]) / 2
		}
		let splitDone = false
		const out: [number, number, number][] = []
		for (const face of faceList) {
			// Find the traversal edge {0,1} in this face, if present.
			let tri: [number, number, number] | null = null
			if (!splitDone) {
				for (let e = 0; e < 3; e++) {
					const p = face[e]
					const q = face[(e + 1) % 3]
					const r = face[(e + 2) % 3]
					if ((p === 0 && q === 1) || (p === 1 && q === 0)) tri = [p, q, r]
				}
			}
			if (tri) {
				const [p, q, r] = tri
				out.push([p, midIndex, r], [midIndex, q, r])
				splitDone = true
			} else {
				out.push(face)
			}
		}
		const tjFaces = new Uint32Array(out.flat())
		const before = analyzeBooleanCounts(grown, tjFaces)
		expect(before.boundaryEdges).toBeGreaterThan(0)
		const result = cleanupBooleanMesh(grown, tjFaces)
		expect(result.splitFaces).toBeGreaterThan(0)
		expect(result.counts.boundaryEdges).toBe(0)
		expect(result.counts.nonManifoldEdges).toBe(0)
		expect(volumeOf(result.vertices, result.faces)).toBeCloseTo(8, 9)
	})

	it('merges coplanar fragments on a face without changing volume or closure', () => {
		const { vertices, faces } = toArrays(box({ radius: 1 }))
		const faceList: [number, number, number][] = []
		for (let i = 0; i < faces.length; i += 3) faceList.push([faces[i], faces[i + 1], faces[i + 2]])
		// Replace the two top triangles (z = +1, vertices 4..7) with a fan
		// around the face centre: same surface, four coplanar fragments.
		const centerIndex = vertices.length / 3
		const grown = new Float32Array(vertices.length + 3)
		grown.set(vertices)
		grown.set([0, 0, 1], vertices.length)
		const out: [number, number, number][] = []
		for (const [a, b, c] of faceList) {
			const top = [a, b, c].every((v) => grown[v * 3 + 2] === 1)
			if (!top) out.push([a, b, c])
		}
		// Top corners in boundary order: 4(-1,-1) 5(1,-1) 6(1,1) 7(-1,1) at z=1;
		// fan with the original top winding.
		out.push([4, 5, centerIndex], [5, 6, centerIndex], [6, 7, centerIndex], [7, 4, centerIndex])
		const fragFaces = new Uint32Array(out.flat())
		const result = cleanupBooleanMesh(grown, fragFaces)
		expect(result.counts.boundaryEdges).toBe(0)
		expect(result.counts.nonManifoldEdges).toBe(0)
		expect(volumeOf(result.vertices, result.faces)).toBeCloseTo(8, 9)
		// The fan merged (or was already minimal): face count did not grow.
		expect(result.counts.faceCount).toBeLessThanOrEqual(fragFaces.length / 3)
	})

	it('does not weld distinct vertices of a very small model', () => {
		const scale = 1e-3
		const { vertices, faces } = toArrays(box({ radius: 1 }), scale)
		const result = cleanupBooleanMesh(vertices, faces)
		expect(result.counts.boundaryEdges).toBe(0)
		expect(result.counts.nonManifoldEdges).toBe(0)
		expect(volumeOf(result.vertices, result.faces)).toBeCloseTo(8 * scale ** 3, 12)
		// Bounds preserved at the small scale.
		const xs = [...result.vertices].filter((_, i) => i % 3 === 0)
		expect(Math.min(...xs)).toBeCloseTo(-scale, 9)
		expect(Math.max(...xs)).toBeCloseTo(scale, 9)
	})

	it('collapses a float32-sliver face that would degenerate on STL export', () => {
		const { vertices, faces } = toArrays(box({ radius: 1 }))
		const faceList: [number, number, number][] = []
		for (let i = 0; i < faces.length; i += 3) faceList.push([faces[i], faces[i + 1], faces[i + 2]])
		const at = (x: number, y: number, z: number): number => {
			for (let i = 0; i < vertices.length / 3; i++) {
				if (vertices[i * 3] === x && vertices[i * 3 + 1] === y && vertices[i * 3 + 2] === z)
					return i
			}
			throw new Error('corner not found')
		}
		// Bottom corners in boundary order (z = -1), wound downward.
		const A = at(-1, -1, -1)
		const B = at(1, -1, -1)
		const C = at(1, 1, -1)
		const D = at(-1, 1, -1)
		// Fan centre on the A-C diagonal but offset 1e-7 perpendicular: the
		// fan triangles next to the diagonal are slivers (sinθ ~ 5e-8) that
		// pass the ordinary degenerate test yet collapse at float32.
		const midIndex = vertices.length / 3
		const grown = new Float32Array(vertices.length + 3)
		grown.set(vertices)
		grown.set([0, 1e-7, -1], vertices.length)
		const out: [number, number, number][] = []
		for (const face of faceList) {
			const bottom = face.every((v) => grown[v * 3 + 2] === -1)
			if (!bottom) out.push(face)
		}
		out.push([B, A, midIndex], [C, B, midIndex], [D, C, midIndex], [A, D, midIndex])
		const sliverFaces = new Uint32Array(out.flat())
		const result = cleanupBooleanMesh(grown, sliverFaces)
		expect(result.counts.boundaryEdges).toBe(0)
		expect(result.counts.nonManifoldEdges).toBe(0)
		expect(volumeOf(result.vertices, result.faces)).toBeCloseTo(8, 5)
		// No sliver faces remain (sin²θ > 1e-12 for every face).
		for (let i = 0; i < result.faces.length; i += 3) {
			const [a, b, c] = [result.faces[i], result.faces[i + 1], result.faces[i + 2]].map((k) => [
				result.vertices[k * 3],
				result.vertices[k * 3 + 1],
				result.vertices[k * 3 + 2],
			])
			const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
			const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]
			const cross = [
				u[1] * v[2] - u[2] * v[1],
				u[2] * v[0] - u[0] * v[2],
				u[0] * v[1] - u[1] * v[0],
			]
			const cross2 = cross[0] ** 2 + cross[1] ** 2 + cross[2] ** 2
			const u2 = u[0] ** 2 + u[1] ** 2 + u[2] ** 2
			const v2 = v[0] ** 2 + v[1] ** 2 + v[2] ** 2
			expect(cross2).toBeGreaterThan(u2 * v2 * 1e-12)
		}
	})

	it('does not explode on vertices merely lying near an edge (true-T restriction)', () => {
		const { vertices, faces } = toArrays(box({ radius: 1 }))
		// Add vertices scattered just off the edge between vertices 0 and 1,
		// unconnected by any faces: they lie near the segment but are NOT
		// T-junction vertices (no subedges (0,w)/(w,1) exist). Splitting at
		// them cascades on ordinary solids; cleanup must ignore them.
		const extras: number[] = []
		const diag = Math.hypot(2, 2, 2)
		for (let k = 1; k <= 8; k++) {
			const t = k / 9
			for (let axis = 0; axis < 3; axis++) {
				extras.push(
					vertices[axis] +
						(vertices[3 + axis] - vertices[axis]) * t +
						(axis === 1 ? diag * 1e-7 : 0)
				)
			}
		}
		const grown = new Float32Array(vertices.length + extras.length)
		grown.set(vertices)
		grown.set(extras, vertices.length)
		const before = analyzeBooleanCounts(grown, faces)
		const result = cleanupBooleanMesh(grown, faces)
		// No face explosion and no regression vs the pre-cleanup baseline.
		expect(result.counts.faceCount).toBeLessThanOrEqual(before.faceCount * 2)
		expect(result.counts.boundaryEdges).toBeLessThanOrEqual(before.boundaryEdges)
		expect(result.counts.nonManifoldEdges).toBeLessThanOrEqual(before.nonManifoldEdges)
		expect(volumeOf(result.vertices, result.faces)).toBeCloseTo(8, 6)
	})

	it('preserves area, bounds and volume when merging a coplanar face with a hole', () => {
		// Washer solid: 4x4x1 block with a 2x2 through-hole. Top/bottom
		// annulus faces are fragmented (mid-edge vertices split each quad
		// into four), so coplanar merging retriangulates outer+hole loops.
		const verts: [number, number, number][] = []
		const idx = (p: [number, number, number]) => verts.push(p) - 1
		const O = [
			[-2, -2],
			[2, -2],
			[2, 2],
			[-2, 2],
		] as const
		const I = [
			[-1, -1],
			[1, -1],
			[1, 1],
			[-1, 1],
		] as const
		const botO = O.map(([x, y]) => idx([x, y, 0]))
		const topO = O.map(([x, y]) => idx([x, y, 1]))
		const botI = I.map(([x, y]) => idx([x, y, 0]))
		const topI = I.map(([x, y]) => idx([x, y, 1]))
		const topMo = O.map(([x, y], i) => {
			const [nx, ny] = O[(i + 1) % 4]
			return idx([(x + nx) / 2, (y + ny) / 2, 1])
		})
		const topMi = I.map(([x, y], i) => {
			const [nx, ny] = I[(i + 1) % 4]
			return idx([(x + nx) / 2, (y + ny) / 2, 1])
		})
		const botMo = O.map(([x, y], i) => {
			const [nx, ny] = O[(i + 1) % 4]
			return idx([(x + nx) / 2, (y + ny) / 2, 0])
		})
		const botMi = I.map(([x, y], i) => {
			const [nx, ny] = I[(i + 1) % 4]
			return idx([(x + nx) / 2, (y + ny) / 2, 0])
		})
		const faces: [number, number, number][] = []
		for (let i = 0; i < 4; i++) {
			const n = (i + 1) % 4
			// Top annulus (up), fragmented per side.
			faces.push(
				[topO[i], topMo[i], topMi[i]],
				[topO[i], topMi[i], topI[i]],
				[topMo[i], topO[n], topI[n]],
				[topMo[i], topI[n], topMi[i]]
			)
			// Bottom annulus (down), fragmented per side.
			faces.push(
				[botO[i], botMi[i], botMo[i]],
				[botO[i], botI[i], botMi[i]],
				[botMo[i], botMi[i], botI[n]],
				[botMo[i], botI[n], botO[n]]
			)
			// Outer wall (outward).
			faces.push([botO[i], botO[n], topO[n]], [botO[i], topO[n], topO[i]])
			// Inner wall (normal into the hole).
			faces.push([botI[i], topI[n], botI[n]], [botI[i], topI[i], topI[n]])
		}
		const vertices = new Float32Array(verts.flat())
		const washerFaces = new Uint32Array(faces.flat())
		const areaOf = (vs: Float32Array, fs: Uint32Array): number => {
			let area = 0
			for (let i = 0; i < fs.length; i += 3) {
				const [a, b, c] = [fs[i], fs[i + 1], fs[i + 2]].map((k) => [
					vs[k * 3],
					vs[k * 3 + 1],
					vs[k * 3 + 2],
				])
				const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
				const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]
				area +=
					0.5 *
					Math.hypot(
						u[1] * v[2] - u[2] * v[1],
						u[2] * v[0] - u[0] * v[2],
						u[0] * v[1] - u[1] * v[0]
					)
			}
			return area
		}
		const result = cleanupBooleanMesh(vertices, washerFaces)
		// Annulus area is 16-4=12 per cap; total surface 48, volume 12.
		expect(areaOf(result.vertices, result.faces)).toBeCloseTo(48, 6)
		expect(volumeOf(result.vertices, result.faces)).toBeCloseTo(12, 6)
		expect(result.counts.boundaryEdges).toBe(0)
		expect(result.counts.nonManifoldEdges).toBe(0)
		expect(result.counts.inconsistentOrientationEdges).toBe(0)
		// Bounds preserved exactly.
		const xs = [...result.vertices].filter((_, i) => i % 3 === 0)
		expect(Math.min(...xs)).toBe(-2)
		expect(Math.max(...xs)).toBe(2)
	})

	it('removes an opposite-winding duplicate seam face', () => {
		const { vertices, faces } = toArrays(box({ radius: 1 }))
		// Append a reversed copy of the first face: its edges become
		// count-3 non-manifold seams that welding cannot fix.
		const dup = new Uint32Array(faces.length + 3)
		dup.set(faces)
		dup.set([faces[0], faces[2], faces[1]], faces.length)
		expect(analyzeBooleanCounts(vertices, dup).nonManifoldEdges).toBeGreaterThan(0)
		const result = cleanupBooleanMesh(vertices, dup)
		expect(result.counts.nonManifoldEdges).toBe(0)
		expect(result.counts.boundaryEdges).toBe(0)
		expect(result.counts.faceCount).toBe(12)
		expect(volumeOf(result.vertices, result.faces)).toBeCloseTo(8, 9)
	})

	it('resets the escalation baseline after base-split and duplicate-face improvements', () => {
		// Regression (fix-boolean-mesh-quality recovery): a T-junction vertex
		// just outside the base tolerance plus a duplicate face used to let
		// the base split/duplicate stages improve the mesh while acceptRound
		// kept comparing escalation rounds against the stale pre-split counts,
		// accepting a round that was worse than the current mesh (3 boundary
		// edges instead of 0). Escalation must reset its reference from the
		// current vertices/faces first.
		const vertices = new Float32Array([
			-1, -1, -1, 1, -1, -1, 1, 1, -1, -1, 1, -1, -1, -1, 1, 1, -1, 1, 1, 1, 1, -1, 1, 1,
			1.00002920627594, 0.000009839714039117098, -1.0000312328338623,
		])
		const faces = new Uint32Array([
			0, 2, 1, 0, 3, 2, 5, 6, 4, 6, 7, 4, 1, 8, 6, 8, 2, 6, 1, 6, 5, 4, 7, 3, 4, 3, 0, 3, 7, 6, 3,
			6, 2, 1, 5, 4, 1, 4, 0, 3, 6, 2,
		])
		const result = cleanupBooleanMesh(vertices, faces)
		expect(result.counts.boundaryEdges).toBe(0)
		expect(result.counts.nonManifoldEdges).toBe(0)
		expect(result.counts.inconsistentOrientationEdges).toBe(0)
		expect(result.counts.degenerateFaces).toBe(0)
		expect(volumeOf(result.vertices, result.faces)).toBeCloseTo(8, 4)
	})

	it('returns an open mesh with unresolved counts instead of throwing', () => {
		const vertices = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])
		const faces = new Uint32Array([0, 1, 2])
		const result = cleanupBooleanMesh(vertices, faces)
		expect(result.counts.boundaryEdges).toBe(3)
		expect(result.faces.length).toBe(3)
	})
})

it('preserves the volume of a closed solid thinner than the weld tolerance', () => {
	const vertices = new Float32Array([0, 0, 0, 100, 0, 0, 0, 100, 0, 0, 0, 0.001])
	const faces = new Uint32Array([0, 2, 1, 0, 1, 3, 1, 2, 3, 2, 0, 3])
	const result = cleanupBooleanMesh(vertices, faces)
	expect(volumeOf(result.vertices, result.faces)).toBeCloseTo(volumeOf(vertices, faces), 8)
	expect(result.counts.faceCount).toBe(4)
})

it('preserves majority winding when the first face is flipped', () => {
	const vertices = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1])
	for (const order of [
		[0, 1, 2, 0, 1, 3, 1, 2, 3, 2, 0, 3],
		[0, 1, 3, 0, 1, 2, 1, 2, 3, 2, 0, 3],
	]) {
		for (const sign of [1, -1]) {
			const faces = new Uint32Array(order)
			if (sign === -1) {
				for (let i = 0; i < faces.length; i += 3) {
					;[faces[i + 1], faces[i + 2]] = [faces[i + 2], faces[i + 1]]
				}
			}
			const result = cleanupBooleanMesh(vertices, faces, { mergeCoplanar: false })
			expect(result.counts.inconsistentOrientationEdges).toBe(0)
			expect(volumeOf(result.vertices, result.faces)).toBeCloseTo(sign / 6, 8)
		}
	}
})
