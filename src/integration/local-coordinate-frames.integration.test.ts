import { describe, expect, it } from 'vitest'
import { box as boxBase } from '../core/geometries'
import { frameBase } from '../core/local-coordinate-frames'
import { box, frame } from '../core/public'
import { v3 } from '../core/types/builders'
import type { AMesh } from '../core/types/mesh'
import { bounds, signedVolume } from './helpers'

// add-local-coordinate-frames (2.2): inclined and reflected placements in a
// coat-rack-style fixture, through the frame API only (no triangle loops).
// A small bracket/hook block is placed on an inclined face and as a
// mirrored pair; each placement must stay a printable closed solid with
// the source volume, and mirroring twice must restore the placement.
describe('local coordinate frames on a coat-rack bracket fixture', () => {
	// Asymmetric bracket block (x: -2..6, y: -1..3, z: 5..7): every axis has
	// a distinct span/offset, so reflecting the wrong axis fails exact checks.
	const bracket = boxBase([v3(-2, -1, 5), v3(6, 3, 7)])
	const bracketVolume = Math.abs(signedVolume(bracket))
	expect(bracketVolume).toBeGreaterThan(0)

	it('places repeated angled brackets with unchanged volume and printable topology', async () => {
		const placements: AMesh[] = []
		for (let i = 0; i < 3; i++) {
			const tilt = i * 0.6
			const placed = frameBase({
				origin: [i * 20, 0, 0],
				z: [Math.sin(tilt), 0, Math.cos(tilt)],
				xHint: [0, 1, 0],
			}).place(bracket)
			placements.push(placed)
			expect(placed.analyze().printability).toBe('printable')
			expect(signedVolume(placed)).toBeCloseTo(bracketVolume, 6)
			expect(placed.faces).toHaveLength(bracket.faces.length)
			expect(placed.vectors).toHaveLength(bracket.vectors.length)
		}
		// The inclined placements really are inclined near the bracket tip.
		const inclined = bounds(placements[2])
		expect(inclined.maxX).toBeGreaterThan(20 * 2 + 6)
	})

	it('mirrored pair keeps positive volume; mirroring twice restores coordinates', () => {
		const base = frameBase({ origin: [30, 0, 0] })
		const placed = base.place(bracket)
		const mirrored = base.mirror('x').place(bracket)
		expect(signedVolume(mirrored)).toBeGreaterThan(0)
		expect(signedVolume(mirrored)).toBeCloseTo(bracketVolume, 6)
		expect(mirrored.analyze().printability).toBe('printable')
		// Same y/z extents, x extent reflected through the frame origin (x=30).
		const mb = bounds(mirrored)
		const pb = bounds(placed)
		expect(mb.minY).toBeCloseTo(pb.minY, 9)
		expect(mb.maxZ).toBeCloseTo(pb.maxZ, 9)
		expect(mb.minX + mb.maxX).toBeCloseTo(120 - (pb.minX + pb.maxX), 9)
		expect(Math.abs(mb.maxX - mb.minX)).toBeCloseTo(Math.abs(pb.maxX - pb.minX), 9)
		// Exact reflected coordinates: x -> 60 - x (about origin x=30),
		// y and z unchanged, vertex by vertex.
		for (let i = 0; i < placed.vectors.length; i++) {
			const pv = placed.vectors[i]
			const mv = mirrored.vectors[i]
			expect(mv[0]).toBeCloseTo(60 - pv[0], 9)
			expect(mv[1]).toBeCloseTo(pv[1], 9)
			expect(mv[2]).toBeCloseTo(pv[2], 9)
		}
		expect(mb.minX).toBeCloseTo(24, 9)
		expect(mb.maxX).toBeCloseTo(32, 9)
		expect(mb.minY).toBeCloseTo(-1, 9)
		expect(mb.maxY).toBeCloseTo(3, 9)

		const restored = base.mirror('x').mirror('x').place(bracket)
		expect(restored.vectors.map((v) => [...v])).toEqual(placed.vectors.map((v) => [...v]))
		expect(restored.faces).toEqual(placed.faces)
	})

	it('resolves the computed facade to the same inclined/reflected geometry', async () => {
		const computed = frame({ origin: v3(30, 0, 0), z: v3(0, 0, 1) })
			.mirror('x')
			.place(box([v3(-2, -1, 5), v3(6, 3, 7)]))
		const resolved = await computed.compute()
		const eager = frameBase({ origin: [30, 0, 0] })
			.mirror('x')
			.place(bracket)
		expect(signedVolume(resolved)).toBeCloseTo(bracketVolume, 6)
		expect(resolved.vectors.map((v) => [...v])).toEqual(eager.vectors.map((v) => [...v]))
	})
})
