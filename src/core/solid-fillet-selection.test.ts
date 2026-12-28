import earcut from 'earcut'
import { describe, expect, expectTypeOf, it } from 'vitest'
import { isComputed } from './computed/base'
import { box, cylinder, prism } from './geometries'
import { box as computedBox } from './public'
import {
	type SolidEdgeInfo,
	chamferMesh,
	filletMesh,
	selectSolidEdges,
} from './solid-fillet-chamfer'
import { v3 } from './types/builders'
import { Vector3 } from './types/bunches'
import { type Mesh, MeshBase } from './types/mesh'

function extrudeProfile(points: [number, number][], height: number) {
	const bottom = points.map(([x, y]) => v3(x, y, 0))
	const top = points.map(([x, y]) => v3(x, y, height))
	const faces: [Vector3, Vector3, Vector3][] = []
	const n = points.length
	const idx = (i: number) => ((i % n) + n) % n
	for (let i = 1; i + 1 < n; i++) {
		faces.push([bottom[0], bottom[idx(i + 1)], bottom[idx(i)]])
		faces.push([top[0], top[idx(i)], top[idx(i + 1)]])
	}
	for (let i = 0; i < n; i++) {
		const j = (i + 1) % n
		faces.push([bottom[i], bottom[j], top[j]])
		faces.push([bottom[i], top[j], top[i]])
	}
	return new MeshBase(faces)
}

const lPrism = () =>
	extrudeProfile(
		[
			[0, 0],
			[2, 0],
			[2, 1],
			[1, 1],
			[1, 2],
			[0, 2],
		],
		3
	)

const pyramid = () => {
	const apex = v3(0, 0, 10)
	const base = [v3(-5, -5, 0), v3(5, -5, 0), v3(5, 5, 0), v3(-5, 5, 0)]
	const faces: [Vector3, Vector3, Vector3][] = []
	for (let i = 0; i < 4; i++) faces.push([base[i], base[(i + 1) % 4], apex])
	faces.push([base[0], base[2], base[1]])
	faces.push([base[0], base[3], base[2]])
	return new MeshBase(faces)
}

const upperRimEdges = (mesh: MeshBase, edges: SolidEdgeInfo[]) => {
	const topZ = Math.max(...mesh.vectors.map((v) => v[2]))
	return edges.filter(
		(e) =>
			Math.abs(mesh.vectors[e.a][2] - topZ) < 1e-6 && Math.abs(mesh.vectors[e.b][2] - topZ) < 1e-6
	)
}

describe('feature edge classification', () => {
	it('selects only rims by default on a 96-sided cylinder (no side seams or diagonals)', () => {
		const cyl = cylinder({ radius: 25, height: 8, segments: 96 })
		const edges = selectSolidEdges(cyl)
		expect(edges).toHaveLength(192)
		expect(upperRimEdges(cyl, edges)).toHaveLength(96)
		for (const e of edges) expect(e.turnDegrees).toBeGreaterThan(80)
	})

	it('honours a custom crease threshold and explicit shallow selection', () => {
		const cyl = cylinder({ radius: 25, height: 8, segments: 96 })
		// Side seams turn by 3.75°: below any threshold above that.
		expect(selectSolidEdges(cyl, { creaseAngleDegrees: 10 })).toHaveLength(192)
		// Explicit min-angle selection can include shallow seams.
		const shallow = selectSolidEdges(cyl, { minAngleDegrees: 3 })
		expect(shallow.length).toBeGreaterThan(192)
	})

	it('position seed expanded to a connected loop stays on the upper rim', () => {
		const cyl = cylinder({ radius: 25, height: 8, segments: 96 })
		const out = cyl.chamfer(3, { at: [25, 0, 4], tolerance: 2, connected: true })
		expect(out.analyze().printability).toBe('printable')
		const topZ = 4
		const topRadii = out.vectors
			.filter((v) => Math.abs(v[2] - topZ) < 1e-6)
			.map((v) => Math.hypot(v[0], v[1]))
		for (const r of topRadii) expect(Math.abs(25 - r - 3)).toBeLessThan(0.05)
	})

	it('selects by position and by predicate', () => {
		const cube = box({ radius: 5 })
		const byPos = selectSolidEdges(cube, { at: [0, -5, 5], tolerance: 0.5 })
		expect(byPos).toHaveLength(1)
		const byPred = selectSolidEdges(cube, {
			predicate: (e) => e.midpoint[2] > 4 && e.midpoint[1] < -4,
		})
		expect(byPred).toHaveLength(1)
		expect(byPred[0].endpoints).toEqual(byPos[0].endpoints)
	})
})

describe('selected rim treatment (task 1.4)', () => {
	const cyl = cylinder({ radius: 25, height: 8, segments: 96 })
	const topZ = Math.max(...cyl.vectors.map((v) => v[2]))
	const bottomZ = Math.min(...cyl.vectors.map((v) => v[2]))
	const upper = upperRimEdges(cyl, selectSolidEdges(cyl))

	it('chamfer size 3 on the upper loop only: lower rim sharp, setback 3, printable', () => {
		const out = cyl.chamfer(3, { connectedTo: [upper[0].endpoints] })
		const stats = out.analyze()
		expect(stats.printability).toBe('printable')
		// Setback 3: vertices in the top plane sit ~3 inside the original rim.
		const topRadii = out.vectors
			.filter((v) => Math.abs(v[2] - topZ) < 1e-6)
			.map((v) => Math.hypot(v[0], v[1]))
		expect(topRadii.length).toBeGreaterThan(0)
		for (const r of topRadii) expect(Math.abs(25 - r - 3)).toBeLessThan(0.05)
		// Lower rim stays sharp: full-radius vertices remain in the bottom plane.
		const bottomRadii = out.vectors
			.filter((v) => Math.abs(v[2] - bottomZ) < 1e-6)
			.map((v) => Math.hypot(v[0], v[1]))
		expect(Math.max(...bottomRadii)).toBeCloseTo(25, 4)
		expect(stats.volume).toBeLessThan(cyl.analyze().volume)
	})

	it('fillet radius 3 on the upper loop only: lower rim sharp, setback 3, printable', () => {
		const out = cyl.fillet(3, { segments: 4, connectedTo: [upper[0].endpoints] })
		const stats = out.analyze()
		expect(stats.printability).toBe('printable')
		expect(stats.boundaryEdges).toBe(0)
		expect(stats.nonManifoldEdges).toBe(0)
		const topRadii = out.vectors
			.filter((v) => Math.abs(v[2] - topZ) < 1e-6)
			.map((v) => Math.hypot(v[0], v[1]))
		expect(topRadii.length).toBeGreaterThan(0)
		for (const r of topRadii) expect(Math.abs(25 - r - 3)).toBeLessThan(0.05)
		const bottomRadii = out.vectors
			.filter((v) => Math.abs(v[2] - bottomZ) < 1e-6)
			.map((v) => Math.hypot(v[0], v[1]))
		expect(Math.max(...bottomRadii)).toBeCloseTo(25, 4)
	})

	it('connected-loop expansion equals the explicit upper edge set', () => {
		const viaChain = cyl.chamfer(3, { connectedTo: [upper[0].endpoints] })
		const viaSet = cyl.chamfer(3, { edges: upper.map((e) => e.endpoints) })
		expect(viaSet.analyze().volume).toBeCloseTo(viaChain.analyze().volume, 6)
		expect(viaSet.faces.length).toBe(viaChain.faces.length)
	})
})

describe('concave and junction treatment (task 1.5)', () => {
	it('concave-only band on the L recess adds material', () => {
		const src = lPrism()
		const concave = selectSolidEdges(src).filter((e) => e.concave)
		expect(concave.length).toBeGreaterThan(0)
		for (const out of [
			src.chamfer(0.2, { edges: concave.map((e) => e.endpoints) }),
			src.fillet(0.2, { segments: 3, edges: concave.map((e) => e.endpoints) }),
		]) {
			expect(out.analyze().printability).toBe('printable')
			expect(out.analyze().volume).toBeGreaterThan(src.analyze().volume)
		}
	})

	it('all-edge treatment of the L prism closes junctions and stays printable', () => {
		const src = lPrism()
		for (const out of [src.chamfer(0.2), src.fillet(0.2, 3)]) {
			const stats = out.analyze()
			expect(stats.printability).toBe('printable')
			expect(stats.boundaryEdges).toBe(0)
			expect(stats.nonManifoldEdges).toBe(0)
		}
	})

	it('four-edge pyramid apex closes and stays printable for both operations', () => {
		const src = pyramid()
		const apexIdx = src.vectors.findIndex((v) => v[2] === 10)
		const apexEdges = selectSolidEdges(src).filter((e) => e.endpoints.includes(apexIdx))
		expect(apexEdges).toHaveLength(4)
		for (const out of [
			src.chamfer(0.5, { edges: apexEdges.map((e) => e.endpoints) }),
			src.fillet(0.5, { segments: 3, edges: apexEdges.map((e) => e.endpoints) }),
			src.chamfer(0.5),
			src.fillet(0.5, 3),
		]) {
			expect(out.analyze().printability).toBe('printable')
			expect(out.analyze().boundaryEdges).toBe(0)
		}
	})
})

describe('invalid selection and atomic failure', () => {
	it('rejects unknown edges and leaves source buffers unchanged', () => {
		const src = box({ radius: 5 })
		const before = JSON.stringify([src.vectors.map((v) => [...v]), src.faces])
		expect(() => src.chamfer(1, { edges: [[0, 99]] })).toThrow(/unknown edge/)
		expect(() =>
			src.fillet(1, {
				edges: [
					[0, 1],
					[0, 99],
				],
			})
		).toThrow(/unknown edge/)
		expect(JSON.stringify([src.vectors.map((v) => [...v]), src.faces])).toBe(before)
	})

	it('rejects a non-feature (diagonal) edge explicitly', () => {
		const src = box({ radius: 5 })
		// Find a same-facet diagonal pair from a face.
		const [a, b] = src.faces[0]
		expect(() => src.chamfer(0.5, { edges: [[a, b]] })).toThrow(/unknown edge/)
	})

	it('rejects invalid selection parameters', () => {
		const src = box({ radius: 5 })
		expect(() => src.chamfer(1, { at: [0, 0, 0], tolerance: -1 })).toThrow(/tolerance/)
		expect(() => src.chamfer(1, { creaseAngleDegrees: 200 })).toThrow(/crease angle/)
		expect(() => src.chamfer(1, { at: [0, 0] } as never)).toThrow(/position/)
	})

	it('rejects open and non-manifold inputs descriptively, source unchanged', () => {
		const src = box({ radius: 5 })
		const before = JSON.stringify([src.vectors.map((v) => [...v]), src.faces])
		const open = MeshBase.preservingTopology(src.faces.slice(0, -1), src.vectors)
		expect(() => open.chamfer(1)).toThrow(/closed manifold solid is required/)
		const nonManifold = MeshBase.preservingTopology([...src.faces, src.faces[0]], src.vectors)
		expect(() => nonManifold.fillet(1)).toThrow(/closed manifold solid is required/)
		expect(JSON.stringify([src.vectors.map((v) => [...v]), src.faces])).toBe(before)
	})

	it('empty explicit selection returns an unchanged copy', () => {
		const src = box({ radius: 5 })
		const out = src.chamfer(1, { edges: [] })
		expect(out).not.toBe(src)
		expect(out.faces).toEqual(src.faces)
		expect(out.analyze().volume).toBeCloseTo(src.analyze().volume, 9)
	})
})

describe('coat-rack pad rims without manual triangle loops', () => {
	// The 96-segment pad selects both full 96-edge rims; chamfer plus a
	// 4-segment fillet take ~4s locally and crossed Vitest's 5s default
	// under CI load, so the explicit timeout below matches the neighbours.
	it('rounds both rims of a Ø50 pad by default selection', () => {
		const pad = cylinder({ radius: 25, height: 5, segments: 96 })
		const sourceVolume = pad.analyze().volume
		for (const out of [pad.chamfer(3), pad.fillet(3, { segments: 4 })]) {
			const stats = out.analyze()
			expect(stats.printability).toBe('printable')
			expect(stats.volume).toBeLessThan(sourceVolume)
			expect(stats.boundingBox.max[2]).toBeCloseTo(2.5, 6)
			expect(stats.boundingBox.min[2]).toBeCloseTo(-2.5, 6)
		}
	}, 30000)
})

describe('direct and computed agreement', () => {
	it('direct helpers, methods and computed facade agree for a selected edge', async () => {
		const src = box({ radius: 5 })
		const edge = selectSolidEdges(src, { at: [0, -5, 5], tolerance: 0.5 })[0]
		const direct = chamferMesh(src, 1, { edges: [edge.endpoints] })
		const viaMethod = src.chamfer(1, { edges: [edge.endpoints] })
		expect(viaMethod.analyze().volume).toBeCloseTo(direct.analyze().volume, 9)
		expect(viaMethod.faces.length).toBe(direct.faces.length)

		const computed = computedBox({ radius: 5 }).chamfer(1, {
			at: [0, -5, 5],
			tolerance: 0.5,
		})
		expect(isComputed(computed)).toBe(true)
		const resolved = await computed.compute()
		expect(resolved.analyze().printability).toBe('printable')
		expect(resolved.analyze().volume).toBeCloseTo(direct.analyze().volume, 6)
		// Second compute (cache/parameter change path) stays equal.
		const again = await computed.compute()
		expect(again.analyze().volume).toBeCloseTo(resolved.analyze().volume, 9)
	})

	it('computed fillet with selection resolves like the concrete mesh', async () => {
		const src = box({ radius: 5 })
		expect(isComputed(src)).toBe(false)
		const direct = filletMesh(src, 1, { segments: 3, at: [0, -5, 5], tolerance: 0.5 })
		const computed = computedBox({ radius: 5 }).fillet(1, {
			segments: 3,
			at: [0, -5, 5],
			tolerance: 0.5,
		})
		const resolved = await computed.compute()
		expect(resolved.analyze().printability).toBe('printable')
		expect(resolved.analyze().volume).toBeCloseTo(direct.analyze().volume, 6)
	})
})

describe('annular pipe with hole loops', () => {
	// Square pipe: outer half-width 25, bore half-width 20, z in [-4, 4].
	// The top/bottom annular facets have hole loops.
	function squarePipe() {
		const o = (sx: number, sy: number, z: number) => v3(sx * 25, sy * 25, z)
		const inn = (sx: number, sy: number, z: number) => v3(sx * 20, sy * 20, z)
		const corners: [number, number][] = [
			[-1, -1],
			[1, -1],
			[1, 1],
			[-1, 1],
		]
		const O0 = corners.map(([x, y]) => o(x, y, -4))
		const O1 = corners.map(([x, y]) => o(x, y, 4))
		const I0 = corners.map(([x, y]) => inn(x, y, -4))
		const I1 = corners.map(([x, y]) => inn(x, y, 4))
		const faces: [Vector3, Vector3, Vector3][] = []
		for (let i = 0; i < 4; i++) {
			const j = (i + 1) % 4
			faces.push([O0[i], O0[j], O1[j]], [O0[i], O1[j], O1[i]])
			faces.push([I0[i], I1[j], I0[j]], [I0[i], I1[i], I1[j]])
			faces.push([O1[i], O1[j], I1[j]], [O1[i], I1[j], I1[i]])
			faces.push([O0[i], I0[j], O0[j]], [O0[i], I0[i], I0[j]])
		}
		return new MeshBase(faces)
	}

	it('classifies bore rims convex and bore corners concave (local sampling)', () => {
		const pipe = squarePipe()
		const edges = selectSolidEdges(pipe)
		const horizontalInner = edges.filter(
			(e) =>
				Math.abs(pipe.vectors[e.a][2] - pipe.vectors[e.b][2]) < 1e-9 &&
				Math.max(Math.abs(pipe.vectors[e.a][0]), Math.abs(pipe.vectors[e.a][1])) === 20
		)
		expect(horizontalInner.length).toBeGreaterThan(0)
		for (const e of horizontalInner) expect(e.concave).toBe(false)
		const boreCorners = edges.filter(
			(e) =>
				Math.abs(pipe.vectors[e.a][2] - pipe.vectors[e.b][2]) > 1 &&
				Math.max(Math.abs(pipe.vectors[e.a][0]), Math.abs(pipe.vectors[e.a][1])) === 20
		)
		expect(boreCorners.length).toBe(4)
		for (const e of boreCorners) expect(e.concave).toBe(true)
	})

	it('offsets the inner rim into the annular facet (bore widens to 21)', () => {
		const pipe = squarePipe()
		const seed = selectSolidEdges(pipe).find(
			(e) =>
				Math.abs(pipe.vectors[e.a][2] - 4) < 1e-9 &&
				Math.max(Math.abs(pipe.vectors[e.a][0]), Math.abs(pipe.vectors[e.a][1])) === 20 &&
				Math.abs(pipe.vectors[e.a][2] - pipe.vectors[e.b][2]) < 1e-9
		)!
		for (const out of [
			pipe.chamfer(1, { connectedTo: [seed.endpoints] }),
			pipe.fillet(1, { segments: 3, connectedTo: [seed.endpoints] }),
		]) {
			expect(out.analyze().printability).toBe('printable')
			const topHalf = out.vectors
				.filter((v) => Math.abs(v[2] - 4) < 1e-6)
				.map((v) => Math.max(Math.abs(v[0]), Math.abs(v[1])))
			// Bore widened by the setback (20 -> 21), outer rim untouched (25).
			expect(Math.min(...topHalf)).toBeCloseTo(21, 6)
			expect(Math.max(...topHalf)).toBeCloseTo(25, 6)
		}
	})

	it('default treatment of the whole pipe is printable', () => {
		const pipe = squarePipe()
		for (const out of [pipe.chamfer(1), pipe.fillet(1, 3)]) {
			expect(out.analyze().printability).toBe('printable')
			expect(out.analyze().volume).toBeLessThan(pipe.analyze().volume)
		}
	})
})

describe('non-convex U prism with collinear top edges', () => {
	function uPrism() {
		const points: [number, number][] = [
			[0, 0],
			[6, 0],
			[6, 4],
			[5, 4],
			[5, 1],
			[1, 1],
			[1, 4],
			[0, 4],
		]
		const bottom = points.map(([x, y]) => v3(x, y, 0))
		const top = points.map(([x, y]) => v3(x, y, 3))
		const faces: [Vector3, Vector3, Vector3][] = []
		const n = points.length
		const flat: number[] = []
		for (const [x, y] of points) flat.push(x, y)
		const tris = earcut(flat)
		for (let t = 0; t < tris.length; t += 3) {
			faces.push([bottom[tris[t]], bottom[tris[t + 2]], bottom[tris[t + 1]]])
			faces.push([top[tris[t]], top[tris[t + 1]], top[tris[t + 2]]])
		}
		for (let i = 0; i < n; i++) {
			const j = (i + 1) % n
			faces.push([bottom[i], bottom[j], top[j]])
			faces.push([bottom[i], top[j], top[i]])
		}
		return new MeshBase(faces)
	}

	it('classifies only the two reflex vertical edges concave', () => {
		const src = uPrism()
		const concave = selectSolidEdges(src).filter((e) => e.concave)
		expect(concave).toHaveLength(2)
	})

	it('single concave vertical edge alone closes watertight and adds material', () => {
		const src = uPrism()
		const vertical = selectSolidEdges(src).filter(
			(e) =>
				e.concave &&
				Math.abs(src.vectors[e.a][0] - src.vectors[e.b][0]) < 1e-9 &&
				Math.abs(src.vectors[e.a][1] - src.vectors[e.b][1]) < 1e-9
		)
		expect(vertical.length).toBeGreaterThan(0)
		for (const out of [
			src.chamfer(0.2, { edges: [vertical[0].endpoints] }),
			src.fillet(0.2, { segments: 3, edges: [vertical[0].endpoints] }),
			src.chamfer(0.2, { edges: vertical.map((e) => e.endpoints) }),
			src.fillet(0.2, { segments: 3, edges: vertical.map((e) => e.endpoints) }),
		]) {
			const stats = out.analyze()
			expect(stats.printability).toBe('printable')
			expect(stats.boundaryEdges).toBe(0)
			expect(stats.nonManifoldEdges).toBe(0)
			expect(stats.volume).toBeGreaterThan(src.analyze().volume)
		}
	})

	it('chamfer and fillet both edges on the collinear top line correctly', () => {
		const src = uPrism()
		for (const out of [src.chamfer(0.3), src.fillet(0.3, 3)]) {
			const stats = out.analyze()
			expect(stats.printability).toBe('printable')
			expect(stats.boundaryEdges).toBe(0)
			expect(stats.nonManifoldEdges).toBe(0)
			expect(stats.volume).toBeLessThan(src.analyze().volume)
		}
	})

	it('single convex cap edge adjacent to a reflex corner closes watertight', () => {
		const src = uPrism()
		const edge = selectSolidEdges(src).find(
			(e) =>
				!e.concave &&
				Math.abs(e.midpoint[2]) < 1e-9 &&
				Math.abs(e.midpoint[0] - 5) < 1e-9 &&
				Math.abs(e.midpoint[1] - 2.5) < 1e-9
		)
		expect(edge).toBeDefined()
		for (const out of [
			src.chamfer(0.2, { edges: [edge!.endpoints] }),
			src.fillet(0.2, { segments: 3, edges: [edge!.endpoints] }),
		]) {
			const stats = out.analyze()
			expect(stats.printability).toBe('printable')
			expect(stats.boundaryEdges).toBe(0)
			expect(stats.nonManifoldEdges).toBe(0)
			expect(stats.volume).toBeLessThan(src.analyze().volume)
		}
	})
})

describe('room clamping in the general path', () => {
	it('explicit prism chamfer clamps continuously (5 and 1e13 agree)', () => {
		const tri = prism({ sides: 3, radius: 2, height: 3 })
		const edge = selectSolidEdges(tri)[0]
		const at5 = tri.chamfer(5, { edges: [edge.endpoints] })
		const atHuge = tri.chamfer(1e13, { edges: [edge.endpoints] })
		expect(at5.analyze().printability).toBe('printable')
		expect(atHuge.analyze().printability).toBe('printable')
		expect(atHuge.analyze().volume).toBeCloseTo(at5.analyze().volume, 3)
		expect(at5.analyze().volume).toBeLessThan(tri.analyze().volume)
		expect(at5.analyze().volume).toBeLessThan(
			tri.chamfer(0.5, { edges: [edge.endpoints] }).analyze().volume
		)
	})

	it('huge explicit fillet on a cube edge clamps instead of throwing', () => {
		const cube = box({ radius: 5 })
		const edge = selectSolidEdges(cube)[0]
		const out = cube.fillet(1e13, { segments: 2, edges: [edge.endpoints] })
		expect(out.analyze().printability).toBe('printable')
		expect(out.analyze().volume).toBeLessThan(cube.analyze().volume)
		expect(out.analyze().volume).toBeGreaterThan(0)
	}, 30000)

	it('huge rim chamfer clamps to the side-height bound (setback < 8)', () => {
		const cyl = cylinder({ radius: 25, height: 8, segments: 24 })
		const top = upperRimEdges(cyl, selectSolidEdges(cyl))[0]
		const out = cyl.chamfer(1e13, { connectedTo: [top.endpoints] })
		expect(out.analyze().printability).toBe('printable')
		const topRadii = out.vectors
			.filter((v) => Math.abs(v[2] - 4) < 1e-6)
			.map((v) => Math.hypot(v[0], v[1]))
		for (const r of topRadii) {
			expect(25 - r).toBeLessThan(8.2) // radial setback at inset corners is s/cos(7.5°)
			expect(25 - r).toBeGreaterThan(7.9)
		}
	}, 60000)

	it('at-bound size succeeds (zero-length collapse allowed)', () => {
		const cyl = cylinder({ radius: 25, height: 8, segments: 24 })
		const top = upperRimEdges(cyl, selectSolidEdges(cyl))[0]
		// Setback 8 consumes the full side height: rails collapse to the
		// bottom rim line on the side facets.
		const out = cyl.chamfer(8, { connectedTo: [top.endpoints] })
		expect(out.analyze().printability).toBe('printable')
	})
})

describe('shallow explicit selection operation', () => {
	it('min-angle selection treats cylinder side seams as printable creases', () => {
		const cyl = cylinder({ radius: 25, height: 8, segments: 96 })
		const out = cyl.chamfer(0.2, { minAngleDegrees: 3 })
		expect(out.analyze().printability).toBe('printable')
		expect(out.analyze().volume).toBeLessThan(cyl.analyze().volume)
	}, 30000)

	it('tolerance alone is validated even without a position', () => {
		const cube = box({ radius: 5 })
		expect(() => cube.chamfer(1, { tolerance: -1 })).toThrow(/tolerance/)
		expect(() => cube.chamfer(1, { tolerance: Number.NaN })).toThrow(/tolerance/)
	})
})

describe('trihedral corner parity', () => {
	it('explicit all-edge fillet matches the default legacy patch', () => {
		const cube = box({ radius: 5 })
		const all = selectSolidEdges(cube).map((e) => e.endpoints)
		const def = cube.fillet(1, 4)
		const explicit = cube.fillet(1, { segments: 4, edges: all })
		expect(explicit.analyze().printability).toBe('printable')
		expect(explicit.analyze().volume).toBeCloseTo(def.analyze().volume, 4)
		// Patch vertices lie on the radius-1 sphere around each corner centre.
		const corner = [4, 4, 4]
		const radii = explicit.vectors
			.map((v) => Math.hypot(v[0] - corner[0], v[1] - corner[1], v[2] - corner[2]))
			.filter((d) => d > 0.5 && d < 1.5)
		expect(radii.length).toBeGreaterThan(0)
		for (const d of radii) expect(d).toBeCloseTo(1, 6)
	})
})

describe('selection option types and computed re-evaluation', () => {
	it('concrete and computed callers share the method types', () => {
		const cube = box({ radius: 5 })
		expectTypeOf(cube.chamfer(1)).toEqualTypeOf<Mesh>()
		expectTypeOf(cube.chamfer(1, { edges: [[0, 1]], connected: true })).toEqualTypeOf<Mesh>()
		expectTypeOf(cube.fillet(1, { segments: 2, at: [0, 0, 0], tolerance: 1 })).toEqualTypeOf<Mesh>()
	})

	it('computed re-evaluation at changed sizes matches eager evaluation and caches', async () => {
		const sizes = [0.5, 1.5, 0.5]
		const volumes: number[] = []
		for (const size of sizes) {
			const computed = computedBox({ radius: 5 }).fillet(size, {
				segments: 3,
				at: [0, -5, 5],
				tolerance: 0.5,
			})
			const resolved = await computed.compute()
			const eager = box({ radius: 5 }).fillet(size, {
				segments: 3,
				at: [0, -5, 5],
				tolerance: 0.5,
			})
			expect(resolved.analyze().volume).toBeCloseTo(eager.analyze().volume, 6)
			volumes.push(resolved.analyze().volume)
			// Cached second compute is identical.
			const cached = await computed.compute()
			expect(cached.faces).toEqual(resolved.faces)
		}
		expect(volumes[0]).toBeCloseTo(volumes[2], 9)
		expect(volumes[1]).toBeLessThan(volumes[0])
	})
})

describe('single selected edge at a reflex corner', () => {
	it('L prism: one concave vertical edge alone closes watertight and adds material', () => {
		const src = lPrism()
		const vertical = selectSolidEdges(src).filter(
			(e) =>
				Math.abs(src.vectors[e.a][0] - 1) < 1e-9 &&
				Math.abs(src.vectors[e.a][1] - 1) < 1e-9 &&
				Math.abs(src.vectors[e.b][0] - 1) < 1e-9 &&
				Math.abs(src.vectors[e.b][1] - 1) < 1e-9
		)
		expect(vertical.length).toBeGreaterThan(0)
		for (const out of [
			src.chamfer(0.2, { edges: vertical.map((e) => e.endpoints) }),
			src.fillet(0.2, { segments: 3, edges: vertical.map((e) => e.endpoints) }),
		]) {
			const stats = out.analyze()
			expect(stats.printability).toBe('printable')
			expect(stats.boundaryEdges).toBe(0)
			expect(stats.nonManifoldEdges).toBe(0)
			expect(stats.volume).toBeGreaterThan(src.analyze().volume)
		}
	})

	it('L prism: true single segment edge (not the whole chain)', () => {
		const src = lPrism()
		const vertical = selectSolidEdges(src).find(
			(e) =>
				Math.abs(src.vectors[e.a][0] - 1) < 1e-9 &&
				Math.abs(src.vectors[e.a][1] - 1) < 1e-9 &&
				Math.abs(src.vectors[e.b][0] - 1) < 1e-9 &&
				Math.abs(src.vectors[e.b][1] - 1) < 1e-9
		)!
		for (const out of [
			src.chamfer(0.2, { edges: [vertical.endpoints] }),
			src.fillet(0.2, { segments: 3, edges: [vertical.endpoints] }),
		]) {
			const stats = out.analyze()
			expect(stats.printability).toBe('printable')
			expect(stats.boundaryEdges).toBe(0)
			expect(stats.volume).toBeGreaterThan(src.analyze().volume)
		}
	})

	it('L prism: convex cap edges adjacent to the reflex corner close watertight', () => {
		const src = lPrism()
		const edges = selectSolidEdges(src)
		const reflex = new Set(edges.filter((e) => e.concave).flatMap((e) => e.endpoints))
		const capEdges = edges.filter(
			(e) =>
				!e.concave &&
				Math.abs(src.vectors[e.a][2] - src.vectors[e.b][2]) < 1e-9 &&
				e.endpoints.some((v) => reflex.has(v))
		)
		expect(capEdges).toHaveLength(4)
		// Selecting the full set or a single edge must close via a junction
		// patch rather than leaving the split cap cut open.
		for (const selection of [capEdges.map((e) => e.endpoints), [capEdges[0].endpoints]]) {
			for (const out of [
				src.chamfer(0.2, { edges: selection }),
				src.fillet(0.2, { segments: 3, edges: selection }),
			]) {
				const stats = out.analyze()
				expect(stats.printability).toBe('printable')
				expect(stats.boundaryEdges).toBe(0)
				expect(stats.nonManifoldEdges).toBe(0)
				expect(stats.volume).toBeLessThan(src.analyze().volume)
			}
		}
	})
})
