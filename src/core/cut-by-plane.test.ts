import earcut from 'earcut'
import { describe, expect, it } from 'vitest'
import { box } from './geometries'
import { box as computedBox } from './public'
import { v3 } from './types'
import { Mesh } from './types/mesh'

function edgeIncidences(mesh: Mesh): Map<string, string[]> {
	const map = new Map<string, string[]>()
	for (const face of mesh.faces) {
		for (let i = 0; i < 3; i++) {
			const a = face[i]
			const b = face[(i + 1) % 3]
			const key = a < b ? `${a}:${b}` : `${b}:${a}`
			const list = map.get(key) ?? []
			list.push(`${a}->${b}`)
			map.set(key, list)
		}
	}
	return map
}

function expectClosedOriented(mesh: Mesh) {
	const stats = mesh.analyze()
	expect(stats.isWatertight).toBe(true)
	expect(stats.isConsistentOrientation).toBe(true)
	expect(stats.volume).toBeGreaterThan(0)
	for (const dirs of edgeIncidences(mesh).values()) {
		expect(dirs).toHaveLength(2)
		expect(dirs[0]).toBe(`${dirs[1].split('->')[1]}->${dirs[1].split('->')[0]}`)
	}
	return stats
}

function volumeOf(mesh: Mesh): number {
	return mesh.analyze().signedVolume
}

describe('cutByPlane', () => {
	it('bisects a cube and caps toward the negative normal', () => {
		const cut = box({ radius: 1 }).cutByPlane(v3(0, 0, 1))
		const stats = expectClosedOriented(cut)
		expect(stats.volume).toBeCloseTo(4, 6) // half of 2x2x2
		for (const p of cut.vectors) expect(p.z).toBeGreaterThanOrEqual(-1e-9)
		// Cap faces lie in z=0 facing -z.
		for (const face of cut.verticed) {
			if (face.every((p) => Math.abs(p.z) < 1e-9)) {
				const [a, b, c] = face
				const nz = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
				expect(nz).toBeLessThan(0)
			}
		}
	})

	it('handles an oblique cut closed and oriented', () => {
		const cut = box({ radius: v3(2, 1, 1) }).cutByPlane(v3(1, 2, 3), v3(0.25, 0, 0))
		const stats = expectClosedOriented(cut)
		expect(stats.volume).toBeGreaterThan(0)
		expect(stats.volume).toBeLessThan(16)
		const n = v3(1, 2, 3).normalized as (typeof cut.vectors)[number]
		for (const p of cut.vectors) {
			const d = (p.x - 0.25) * n.x + p.y * n.y + p.z * n.z
			expect(d).toBeGreaterThanOrEqual(-1e-7)
		}
	})

	it('bisects a hollow box with a downward annular cap (hole)', () => {
		const outer = box({ radius: 1 })
		const innerVectors = outer.vectors.map((p) => v3(p.x * 0.5, p.y * 0.5, p.z * 0.5))
		const innerFaces = outer.faces.map((f) => [f[0], f[2], f[1]] as [number, number, number])
		const vectors = [...outer.vectors, ...innerVectors]
		const offset = outer.vectors.length
		const faces: [number, number, number][] = [
			...outer.faces.map((f) => [...f] as [number, number, number]),
			...innerFaces.map(
				(f) => [f[0] + offset, f[1] + offset, f[2] + offset] as [number, number, number]
			),
		]
		const hollow = new Mesh(faces, vectors)
		const cut = hollow.cutByPlane(v3(0, 0, 1))
		const stats = expectClosedOriented(cut)
		// Half of (8 - 1) = 3.5
		expect(stats.volume).toBeCloseTo(3.5, 6)
		// Annulus cap in z=0: outer 2x2 minus inner 1x1 = 3
		let capArea = 0
		for (const face of cut.verticed) {
			if (!face.every((p) => Math.abs(p.z) < 1e-9)) continue
			const [a, b, c] = face
			capArea += Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) / 2
		}
		expect(capArea).toBeCloseTo(3, 6)
	})

	it('caps disconnected loops separately', () => {
		const a = box({ radius: 1, center: v3(-2, 0, 0) })
		const b = box({ radius: 1, center: v3(2, 0, 0) })
		const vectors = [...a.vectors, ...b.vectors]
		const off = a.vectors.length
		const faces: [number, number, number][] = [
			...a.faces.map((f) => [...f] as [number, number, number]),
			...b.faces.map((f) => [f[0] + off, f[1] + off, f[2] + off] as [number, number, number]),
		]
		const pair = Mesh.preservingTopology(faces, vectors)
		const cut = pair.cutByPlane(v3(0, 0, 1))
		const stats = expectClosedOriented(cut)
		expect(stats.volume).toBeCloseTo(8, 6) // two half-cubes of volume 4
	})

	it('plane miss: positive side unchanged, negative side empty', () => {
		const solid = box({ radius: 1 })
		const kept = solid.cutByPlane(v3(0, 0, 1), v3(0, 0, -5))
		expect(volumeOf(kept)).toBeCloseTo(8, 6)
		expect(kept.faces.length).toBe(solid.faces.length)
		const empty = solid.cutByPlane(v3(0, 0, -1), v3(0, 0, -5))
		expect(empty.faces.length).toBe(0)
		expect(empty.vectors.length).toBe(0)
	})

	// T-prism: profile in (x, z) extruded along y ∈ [0, 1]. Flange
	// x ∈ [0,3], z ∈ [-1,0] (volume 3) plus stem x ∈ [0,1], z ∈ [0,2]
	// (volume 2); the exposed flange-top step faces lie in z = 0.
	function tPrism(): Mesh {
		const profile: [number, number][] = [
			[0, -1],
			[3, -1],
			[3, 0],
			[1, 0],
			[1, 2],
			[0, 2],
		]
		const P = (i: number, y: number) => v3(profile[i][0], y, profile[i][1])
		const faces: [any, any, any][] = []
		for (let i = 0; i < profile.length; i++) {
			const j = (i + 1) % profile.length
			faces.push([P(i, 0), P(j, 1), P(j, 0)], [P(i, 0), P(i, 1), P(j, 1)])
		}
		const tris = earcut(profile.flat())
		for (let t = 0; t < tris.length; t += 3) {
			faces.push([P(tris[t], 0), P(tris[t + 1], 0), P(tris[t + 2], 0)])
			faces.push([P(tris[t], 1), P(tris[t + 2], 1), P(tris[t + 1], 1)])
		}
		return new Mesh(faces)
	}

	it('partial-coplanar cut keeps only the flange side, closed (no double membrane)', () => {
		const solid = tPrism()
		expect(volumeOf(solid)).toBeCloseTo(5, 9)
		expectClosedOriented(solid)
		// Plane z = 0 coincides with the flange-top step faces while also
		// cutting the stem: retaining z ≤ 0 must return just the flange.
		const flange = solid.cutByPlane(v3(0, 0, -1), v3(0, 0, 0))
		expect(volumeOf(flange)).toBeCloseTo(3, 9)
		expectClosedOriented(flange)
		// The mirrored cut retains only the stem.
		const stem = solid.cutByPlane(v3(0, 0, 1), v3(0, 0, 0))
		expect(volumeOf(stem)).toBeCloseTo(2, 9)
		expectClosedOriented(stem)
	})

	it('far finite origin retains mesh-scale separation and closes', () => {
		const cut = box({ radius: 1 }).cutByPlane(v3(0, 0, 1), v3(1e20, 0, 0))
		expect(volumeOf(cut)).toBeCloseTo(4, 6)
		expectClosedOriented(cut)
		const cut2 = box({ radius: 1 }).cutByPlane(v3(0, 0, 1), v3(1e20, 1e20, 0))
		expect(volumeOf(cut2)).toBeCloseTo(4, 6)
		expectClosedOriented(cut2)
	})

	it('coplanar face plane returns unchanged solid', () => {
		const solid = box({ radius: 1 })
		const kept = solid.cutByPlane(v3(0, 0, 1), v3(0, 0, -1))
		expect(volumeOf(kept)).toBeCloseTo(8, 6)
		expect(kept.faces.length).toBe(solid.faces.length)
	})

	it('rejects zero/non-finite normals and non-finite origins', () => {
		const solid = box()
		expect(() => solid.cutByPlane(v3(0, 0, 0))).toThrow(/cutByPlane normal/)
		expect(() => solid.cutByPlane(v3(Number.NaN, 0, 1))).toThrow(/cutByPlane normal/)
		expect(() => solid.cutByPlane(v3(0, 0, 1), v3(Number.POSITIVE_INFINITY, 0, 0))).toThrow(
			/cutByPlane origin/
		)
	})

	it('computed facade cutByPlane matches base mesh geometry', async () => {
		const base = box({ radius: 1 }).cutByPlane(v3(0, 0, 1), v3(0, 0, 0.25))
		const computedCut: any = (computedBox as any)({ radius: 1 }).cutByPlane(
			v3(0, 0, 1),
			v3(0, 0, 0.25)
		)
		const computed = await computedCut.compute()
		expect(volumeOf(computed)).toBeCloseTo(volumeOf(base), 9)
		expect(volumeOf(computed)).toBeCloseTo(2 * 2 * 0.75, 6)
		expect(computed.faces.length).toBe(base.faces.length)
		expectClosedOriented(computed)
	})
})
