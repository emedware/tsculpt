import { describe, expect, it } from 'vitest'
import { box } from '../core/geometries'
import { v3 } from '../core/types/builders'
import { Matrix4 } from '../core/types/bunches'
import { bounds } from './helpers'

// Transforms are pure JS (MatrixedMesh) today; these analytic fixtures pin
// the behavior the real-backend suite must preserve when/if ts-math WASM
// transformVector is wired in. Composed translate→rotateZ(π/2)→scale(2)
// on a unit box has exact extents.

describe('mesh transforms (analytic fixtures)', () => {
	it('translate shifts extents exactly', () => {
		const mesh = box({ radius: 1 }).translate(v3(10, 20, 30))
		const b = bounds(mesh)
		expect(b.minX).toBeCloseTo(9, 3)
		expect(b.maxX).toBeCloseTo(11, 3)
		expect(b.minY).toBeCloseTo(19, 3)
		expect(b.maxY).toBeCloseTo(21, 3)
		expect(b.minZ).toBeCloseTo(29, 3)
		expect(b.maxZ).toBeCloseTo(31, 3)
	})

	it('rotateZ(π/2) swaps X/Y extents of an asymmetric box', () => {
		// radius (1,2,3): x∈[-1,1], y∈[-2,2], z∈[-3,3]. Rz(90°): (x,y)→(-y,x),
		// so x∈[-2,2], y∈[-1,1], z unchanged.
		const mesh = box({ radius: v3(1, 2, 3) }).rotateZ(Math.PI / 2)
		const b = bounds(mesh)
		expect(b.minX).toBeCloseTo(-2, 3)
		expect(b.maxX).toBeCloseTo(2, 3)
		expect(b.minY).toBeCloseTo(-1, 3)
		expect(b.maxY).toBeCloseTo(1, 3)
		expect(b.minZ).toBeCloseTo(-3, 3)
		expect(b.maxZ).toBeCloseTo(3, 3)
	})

	it('scale(2) doubles extents', () => {
		const mesh = box({ radius: 1 }).scale(2)
		const b = bounds(mesh)
		expect(b.minX).toBeCloseTo(-2, 3)
		expect(b.maxX).toBeCloseTo(2, 3)
		expect(b.minY).toBeCloseTo(-2, 3)
		expect(b.maxY).toBeCloseTo(2, 3)
		expect(b.minZ).toBeCloseTo(-2, 3)
		expect(b.maxZ).toBeCloseTo(2, 3)
	})

	it('composing translate then rotateZ keeps counts and is deterministic', () => {
		const source = box({ radius: 1 })
		const a = source.translate(v3(1, 0, 0)).rotateZ(Math.PI / 4)
		const b2 = source.translate(v3(1, 0, 0)).rotateZ(Math.PI / 4)
		expect(a.vectors).toHaveLength(source.vectors.length)
		expect(a.faces).toHaveLength(source.faces.length)
		expect(bounds(a)).toEqual(bounds(b2))
	})

	it('rotate(axis) with an explicit angle rotates about that axis', () => {
		// Rz(π/2) about Z via the generic Rodrigues path.
		const mesh = box({ radius: v3(1, 2, 3) }).rotate(v3(0, 0, 1), Math.PI / 2)
		const b = bounds(mesh)
		expect(b.minX).toBeCloseTo(-2, 3)
		expect(b.maxX).toBeCloseTo(2, 3)
		expect(b.minY).toBeCloseTo(-1, 3)
		expect(b.maxY).toBeCloseTo(1, 3)
	})

	it('transform(Matrix4) applies a hand-built matrix', () => {
		// scale x by 3 only: x∈[-3,3], y/z unchanged.
		const mesh = box({ radius: 1 }).transform(
			new Matrix4(3, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)
		)
		const b = bounds(mesh)
		expect(b.minX).toBeCloseTo(-3, 3)
		expect(b.maxX).toBeCloseTo(3, 3)
		expect(b.minY).toBeCloseTo(-1, 3)
		expect(b.maxY).toBeCloseTo(1, 3)
		expect(b.minZ).toBeCloseTo(-1, 3)
		expect(b.maxZ).toBeCloseTo(1, 3)
	})
})
