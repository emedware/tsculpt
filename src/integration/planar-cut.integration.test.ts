import { describe, expect, it } from 'vitest'
import tsCsg, { generalSubtract3, planarSubtractStats } from '../algorithms/ts-csg'
import { box } from '../core/geometries'
import type { AMesh } from '../core/types'
import { v3 } from '../core/types/builders'
import { Mesh } from '../core/types/mesh'
import {
	coatRackBlindStops,
	coatRackFlatZ,
	generalSubtractStats,
	pointedCoatRackHub,
	referenceCoatRackHub,
} from './coat-rack-reference'
import { bounds, signedVolume } from './helpers'

function expectClosedOriented(mesh: AMesh) {
	const directed = new Map<string, number>()
	for (const f of mesh.faces) {
		for (let i = 0; i < 3; i++) {
			const key = `${f[i]}>${f[(i + 1) % 3]}`
			directed.set(key, (directed.get(key) ?? 0) + 1)
		}
	}
	expect(directed.size).toBeGreaterThan(0)
	for (const [key, count] of directed) {
		const [a, b] = key.split('>').map(Number)
		expect(count, `directed edge ${key}`).toBe(1)
		expect(directed.get(`${b}>${a}`), `opposite of ${key}`).toBe(1)
	}
}

function solePlaneDeviation(mesh: AMesh, flatZ: number): number {
	// Faces whose every vertex lies in the sole plane z = -flatZ.
	let maxDev = 0
	for (const face of mesh.verticed) {
		if (face.every((p) => Math.abs(p.z + flatZ) < 1e-6)) {
			for (const p of face) maxDev = Math.max(maxDev, Math.abs(p.z + flatZ))
		}
	}
	return maxDev
}

// accelerate-planar-boolean-cuts (2.2): the accelerated spanning-box
// subtraction on the pointed hub must match forced general ts-csg in
// volume, sole plane, closed topology and socket (blind-stop) geometry,
// and must take the planar dispatch rather than the general kernel.
describe('accelerated planar box subtraction on the pointed hub', () => {
	it('matches general CSG on the pointed hub', async () => {
		const flatZ = coatRackFlatZ()
		const generalBefore = generalSubtractStats.calls
		const acceleratedBefore = planarSubtractStats.accelerated

		const accelerated: any = await pointedCoatRackHub().subtract(
			box([v3(-100, -100, -100), v3(100, 100, -flatZ)])
		)
		expect(planarSubtractStats.accelerated).toBe(acceleratedBefore + 1)
		expect(generalSubtractStats.calls).toBe(generalBefore)

		const reference: any = await referenceCoatRackHub()
		expect(generalSubtractStats.calls).toBe(generalBefore + 1)

		const accVolume = signedVolume(accelerated)
		const refVolume = signedVolume(reference)
		expect(accVolume).toBeGreaterThan(0)
		expect(Math.abs(accVolume - refVolume) / refVolume).toBeLessThan(1e-6)

		const accBounds = bounds(accelerated)
		const refBounds = bounds(reference)
		expect(accBounds.minZ).toBeCloseTo(-flatZ, 4)
		expect(accBounds.minZ).toBeCloseTo(refBounds.minZ, 4)
		expect(accBounds.maxX).toBeCloseTo(refBounds.maxX, 4)
		expect(accBounds.minX).toBeCloseTo(refBounds.minX, 4)

		expectClosedOriented(accelerated)
		expect(solePlaneDeviation(accelerated, flatZ)).toBeLessThan(1e-6)

		// Socket geometry: every blind stop is present as a vertex.
		for (const stop of coatRackBlindStops()) {
			const found = accelerated.vectors.some(
				(p: any) =>
					Math.abs(p.x - stop.x) < 1e-4 &&
					Math.abs(p.y - stop.y) < 1e-4 &&
					Math.abs(p.z - stop.z) < 1e-4
			)
			expect(found, `blind stop ${JSON.stringify(stop)}`).toBe(true)
		}
	}, 120_000)

	it('retains the low side for a low-face spanning cut through the packed call', async () => {
		const acceleratedBefore = planarSubtractStats.accelerated
		const result: any = await tsCsg.subtract3!(
			box({ radius: 1 }),
			box([v3(-10, -10, 0), v3(10, 10, 10)])
		)
		expect(planarSubtractStats.accelerated).toBe(acceleratedBefore + 1)
		expect(result.analyze().volume).toBeCloseTo(4, 6)
		expect(result.analyze().isWatertight).toBe(true)
		expect(Math.min(...result.vectors.map((p: any) => p.z))).toBeCloseTo(-1, 9)
		expect(Math.max(...result.vectors.map((p: any) => p.z))).toBeCloseTo(0, 9)
		expectClosedOriented(result)
	}, 120_000)

	it('applies ordered spanning cuts in sequence', async () => {
		const acceleratedBefore = planarSubtractStats.accelerated
		let result: any = box({ radius: 2 })
		// First cutter keeps z >= 0, second keeps x >= 0.5: applied in order.
		result = await tsCsg.subtract3!(result, box([v3(-10, -10, -10), v3(10, 10, 0)]))
		result = await tsCsg.subtract3!(result, box([v3(-10, -10, -10), v3(0.5, 10, 10)]))
		expect(planarSubtractStats.accelerated).toBe(acceleratedBefore + 2)
		// (2 - 0.5) * 4 * 2 = 12
		expect(signedVolume(result)).toBeCloseTo(12, 5)
		expect(result.analyze().isWatertight).toBe(true)
		expectClosedOriented(result)
	}, 120_000)
})

/**
 * Flipped-edge impostor: a spanning box whose two triangles across one
 * box edge are re-triangulated along the interior diagonal. It keeps the
 * eight corners, twelve triangles and closed edge counts, but two
 * triangles no longer lie in any box face plane and the enclosed solid
 * is not the box.
 */
function flippedEdgeImpostor(): Mesh {
	const solid = box([v3(-10, -10, -10), v3(10, 10, 0)])
	const vectors = solid.vectors
	const differsInOneAxis = (a: number, b: number) =>
		[0, 1, 2].filter((axis) => vectors[a][axis] !== vectors[b][axis]).length === 1
	let pair: [number, number, number, number, number, number] | null = null
	outer: for (let i = 0; i < solid.faces.length; i++) {
		for (let j = i + 1; j < solid.faces.length; j++) {
			const shared = solid.faces[i].filter((idx) => solid.faces[j].includes(idx))
			if (shared.length === 2 && differsInOneAxis(shared[0], shared[1])) {
				const c = solid.faces[i].find((idx) => !shared.includes(idx))!
				const d = solid.faces[j].find((idx) => !shared.includes(idx))!
				pair = [i, j, shared[0], shared[1], c, d]
				break outer
			}
		}
	}
	if (!pair) throw new Error('no box-edge triangle pair found')
	const [i, j, a, b, c, d] = pair
	const centre = [0, 1, 2].map(
		(axis) => vectors.reduce((sum, p) => sum + p[axis], 0) / vectors.length
	)
	const orientOutward = (tri: [number, number, number]): [number, number, number] => {
		const [pa, pb, pc] = tri.map((idx) => vectors[idx])
		const e1 = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]]
		const e2 = [pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]]
		const nrm = [
			e1[1] * e2[2] - e1[2] * e2[1],
			e1[2] * e2[0] - e1[0] * e2[2],
			e1[0] * e2[1] - e1[1] * e2[0],
		]
		const centroid = [0, 1, 2].map((axis) => (pa[axis] + pb[axis] + pc[axis]) / 3 - centre[axis])
		const dot = nrm[0] * centroid[0] + nrm[1] * centroid[1] + nrm[2] * centroid[2]
		return dot >= 0 ? tri : [tri[0], tri[2], tri[1]]
	}
	const faces: [number, number, number][] = []
	solid.faces.forEach((face, idx) => {
		if (idx !== i && idx !== j) faces.push([...face] as [number, number, number])
	})
	faces.push(orientOutward([c, a, d]), orientOutward([c, d, b]))
	void b
	return Mesh.preservingTopology(faces, [...vectors])
}

describe('planar dispatch fallbacks (real geometry vs general CSG)', () => {
	it('partial coverage falls back and matches general subtraction', async () => {
		const acceleratedBefore = planarSubtractStats.accelerated
		const generalBefore = generalSubtractStats.calls
		const operand = box({ radius: 1 })
		// Top face z=0 crosses, but the x side (0.25) also crosses the
		// operand: material outside the cutter footprint must survive.
		const cutter = box([v3(-10, -10, -10), v3(0.25, 10, 0)])
		const dispatched: any = await tsCsg.subtract3!(operand, cutter)
		expect(planarSubtractStats.accelerated).toBe(acceleratedBefore)
		expect(generalSubtractStats.calls).toBe(generalBefore + 1)
		const general: any = await generalSubtract3(operand, cutter)
		expect(generalSubtractStats.calls).toBe(generalBefore + 2)
		// Analytic: intersection is [-1,0.25]x[-1,1]x[-1,0] (vol 2.5).
		expect(signedVolume(dispatched)).toBeCloseTo(5.5, 4)
		expect(signedVolume(dispatched)).toBeCloseTo(signedVolume(general), 6)
		expectClosedOriented(dispatched)
	}, 120_000)

	it('ambiguous coplanar side contact falls back and matches general subtraction', async () => {
		const acceleratedBefore = planarSubtractStats.accelerated
		const generalBefore = generalSubtractStats.calls
		const operand = box({ radius: 1 })
		// Cutter x-max face coincides with the operand face x=1 (not strict
		// clearance) while its top face z=0 cuts: ambiguous contact.
		const cutter = box([v3(-10, -10, -10), v3(1, 10, 0)])
		const dispatched: any = await tsCsg.subtract3!(operand, cutter)
		expect(planarSubtractStats.accelerated).toBe(acceleratedBefore)
		expect(generalSubtractStats.calls).toBe(generalBefore + 1)
		const general: any = await generalSubtract3(operand, cutter)
		expect(signedVolume(dispatched)).toBeCloseTo(4, 4)
		expect(signedVolume(dispatched)).toBeCloseTo(signedVolume(general), 6)
		expectClosedOriented(dispatched)
	}, 120_000)

	it('flipped-edge impostor box falls back and matches general subtraction', async () => {
		const acceleratedBefore = planarSubtractStats.accelerated
		const generalBefore = generalSubtractStats.calls
		const operand = box({ radius: 1 })
		const impostor = flippedEdgeImpostor()
		// The impostor is not the box: its enclosed volume differs.
		const boxVolume = Math.abs(signedVolume(box([v3(-10, -10, -10), v3(10, 10, 0)])))
		expect(Math.abs(Math.abs(signedVolume(impostor)) - boxVolume)).toBeGreaterThan(1e-3)
		const dispatched: any = await tsCsg.subtract3!(operand, impostor)
		expect(planarSubtractStats.accelerated).toBe(acceleratedBefore)
		expect(generalSubtractStats.calls).toBe(generalBefore + 1)
		const general: any = await generalSubtract3(operand, impostor)
		expect(signedVolume(dispatched)).toBeCloseTo(signedVolume(general), 6)
		expectClosedOriented(dispatched)
	}, 120_000)
})
