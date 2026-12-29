import { Triangle, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { box, cylinder, prism } from './geometries'
import { box as computedBox } from './public'
import { type RadiusStation, filletMesh, selectSolidEdges } from './solid-fillet-chamfer'
import { v3 } from './types/builders'
import { MeshBase } from './types/mesh'

const cube = (radius = 5) => box({ radius })

function inwardTriangles(mesh: MeshBase): { count: number; worst: number } {
	let count = 0
	let worst = 0
	for (const face of mesh.faces) {
		const a = mesh.vectors[face[0]]
		const b = mesh.vectors[face[1]]
		const c = mesh.vectors[face[2]]
		const ux = b[0] - a[0]
		const uy = b[1] - a[1]
		const uz = b[2] - a[2]
		const vx = c[0] - a[0]
		const vy = c[1] - a[1]
		const vz = c[2] - a[2]
		const nx = uy * vz - uz * vy
		const ny = uz * vx - ux * vz
		const nz = ux * vy - uy * vx
		const cx = (a[0] + b[0] + c[0]) / 3
		const cy = (a[1] + b[1] + c[1]) / 3
		const cz = (a[2] + b[2] + c[2]) / 3
		const d = nx * cx + ny * cy + nz * cz
		if (d < -1e-9) {
			count++
			if (d < worst) worst = d
		}
	}
	return { count, worst }
}

function hasVertex(mesh: MeshBase, point: readonly number[], tolerance = 1e-6): boolean {
	return mesh.vectors.some(
		(vertex) =>
			Math.hypot(vertex[0] - point[0], vertex[1] - point[1], vertex[2] - point[2]) <= tolerance
	)
}

function verticalEdgeAt(mesh: MeshBase, x: number, y: number): [number, number] {
	const edge = selectSolidEdges(mesh).find(
		(e) => Math.abs(e.midpoint[0] - x) < 1e-6 && Math.abs(e.midpoint[1] - y) < 1e-6
	)
	if (!edge) throw new Error(`no vertical edge at (${x}, ${y})`)
	return edge.endpoints
}

describe('variable-radius fillets', () => {
	it('interpolates radius 1 to 3 linearly along a straight chain and samples the midpoint at radius 2', () => {
		const mesh = cube()
		const edge = verticalEdgeAt(mesh, 5, 5)
		const stations: RadiusStation[] = [
			{ id: 'root', at: 0, radius: 1 },
			{ id: 'tip', at: 10, radius: 3 },
		]
		const out = filletMesh(mesh, stations, { edges: [edge], segments: 8 })
		const stats = out.analyze()
		expect(stats.printability).toBe('printable')
		expect(stats.boundaryEdges).toBe(0)
		expect(stats.nonManifoldEdges).toBe(0)
		expect(stats.isConsistentOrientation).toBe(true)

		// The two ends meet their specified radii: tangent points on the two
		// incident faces sit at distance r from the sharp edge.
		for (const z of [-5, 5]) {
			const r = z < 0 ? 1 : 3
			expect(hasVertex(out, [5, 5 - r, z], 1e-5)).toBe(true)
			expect(hasVertex(out, [5 - r, 5, z], 1e-5)).toBe(true)
		}

		// At the mid-plane z = 0 the strip row has radius 2. The nearest
		// fillet vertex to the original edge line is the 45° arc midpoint,
		// at distance (sqrt(2) - 1) * r from the sharp edge.
		const mid = out.vectors.filter((v) => Math.abs(v[2]) < 1e-6)
		const nearCorner = mid.filter((v) => Math.hypot(v[0] - 5, v[1] - 5) < 2.5)
		expect(nearCorner.length).toBeGreaterThan(0)
		const nearest = Math.min(...nearCorner.map((v) => Math.hypot(v[0] - 5, v[1] - 5)))
		expect(nearest).toBeCloseTo((Math.SQRT2 - 1) * 2, 5)
	})

	it('supports an interior station by splitting the selected edge adaptively', () => {
		const mesh = cube()
		const edge = verticalEdgeAt(mesh, 5, 5)
		const stations: RadiusStation[] = [
			{ id: 'bottom', at: 0, radius: 1 },
			{ id: 'middle', at: 5, radius: 3 },
			{ id: 'top', at: 10, radius: 1 },
		]
		const out = filletMesh(mesh, stations, { edges: [edge], segments: 8 })
		const stats = out.analyze()
		expect(stats.printability).toBe('printable')
		expect(stats.boundaryEdges).toBe(0)
		expect(stats.nonManifoldEdges).toBe(0)
		const mid = out.vectors.filter((v) => Math.abs(v[2]) < 1e-6)
		const nearCorner = mid.filter((v) => Math.hypot(v[0] - 5, v[1] - 5) < 3.5)
		const nearest = Math.min(...nearCorner.map((v) => Math.hypot(v[0] - 5, v[1] - 5)))
		expect(nearest).toBeCloseTo((Math.SQRT2 - 1) * 3, 5)
	})

	it('keeps the junction unfolded at a steep radius minimum', () => {
		const stations = [
			{ id: 'root', at: 0, radius: 3 },
			{ id: 'neck', at: 2, radius: 1 },
			{ id: 'end', at: 4, radius: 3 },
		]
		const out = filletMesh(cube(), stations, { segments: 4 })
		expect(out.analyze().printability).toBe('printable')
		expect(inwardTriangles(out).count).toBe(0)
	})

	it('measures shortest paths from both ends of a branched prism rim', () => {
		const mesh = prism({ sides: 3, radius: 10, height: 10 })
		const side = 10 * Math.sqrt(3)
		const out = filletMesh(
			mesh,
			[
				{ at: 0, radius: 1 },
				{ at: 10 + side, radius: 1 },
				{ at: 10 + 1.25 * side, radius: 1.25 },
				{ at: 10 + 1.5 * side, radius: 2 },
			],
			{ segments: 4 }
		)
		// The opposite top edge has equidistant ends. Its midpoint is farthest
		// from the root, with the side tangent two units below the top.
		const y = hasVertex(out, [2.5, side / 4, 3]) ? side / 4 : -side / 4
		expect(hasVertex(out, [2.5, y, 3])).toBe(true)
		// The same intermediate station must appear on both routes.
		expect(hasVertex(out, [6.25, y / 2, 3.75])).toBe(true)
		expect(hasVertex(out, [-1.25, 1.5 * y, 3.75])).toBe(true)
		expect(out.analyze().printability).toBe('printable')
		expect(inwardTriangles(out).count).toBe(0)
	})

	it.each([2, 4, 8, 10])('rounds all eight demo corners outward at %i segments', (segments) => {
		const mesh = cube().fillet({
			radiusStations: {
				root: { at: 0, radius: 1.5 },
				junction: { at: 10, radius: 2.25 },
				far: { at: 30, radius: 1.5 },
			},
			segments,
		})
		const points = mesh.vectors.map((p) => new Vector3(p[0], p[1], p[2]))
		const normals = new Map<string, Vector3>()
		const corners = new Set<string>()
		let worst = 0
		for (const face of mesh.faces) {
			const [a, b, c] = face.map((i) => points[i])
			const normal = new Triangle(a, b, c).getNormal(new Vector3())
			for (let i = 0; i < 3; i++) {
				const u = face[i]
				const v = face[(i + 1) % 3]
				const mid = points[u].clone().lerp(points[v], 0.5).toArray()
				if (mid.some((x) => Math.abs(x) < 2)) continue
				const other = normals.get(`${v}:${u}`)
				normals.set(`${u}:${v}`, normal)
				if (!other) continue
				corners.add(mid.map(Math.sign).join(','))
				// A reentrant edge puts the opposite vertex outside its neighbour's plane.
				const opposite = points[face[(i + 2) % 3]]
				if (other.dot(opposite.clone().sub(points[u])) > 1e-8)
					worst = Math.max(worst, other.angleTo(normal))
			}
		}
		expect(corners.size).toBe(8)
		expect((worst * 180) / Math.PI).toBeLessThan(0.01)
	})

	it('closes three-edge junctions when a radius station lies there without holes or inverted triangles', () => {
		const mesh = cube()
		// Root is the lowest-coordinate corner; its three neighbours are the
		// distance-10 three-edge junctions. A station at 10 gives each of
		// their incident edges the same radius.
		const stations: RadiusStation[] = [
			{ id: 'corner', at: 0, radius: 1 },
			{ id: 'junction', at: 10, radius: 2 },
			{ id: 'far', at: 30, radius: 1 },
		]
		const out = filletMesh(mesh, stations)
		const stats = out.analyze()
		expect(stats.printability).toBe('printable')
		expect(stats.boundaryEdges).toBe(0)
		expect(stats.nonManifoldEdges).toBe(0)
		expect(stats.isConsistentOrientation).toBe(true)
		expect(stats.volume).toBeGreaterThan(0)
		const inverted = inwardTriangles(out)
		expect(inverted.count).toBe(0)
		expect(inverted.worst).toBeGreaterThanOrEqual(-1e-9)
		for (const v of out.vectors)
			expect(Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2])).toBe(true)
	})

	it('rejects conflicting stations at the same distance with their station IDs', () => {
		const mesh = cube()
		const edge = verticalEdgeAt(mesh, 5, 5)
		expect(() =>
			filletMesh(
				mesh,
				[
					{ id: 'thin', at: 4, radius: 1 },
					{ id: 'thick', at: 4, radius: 2 },
				],
				{ edges: [edge] }
			)
		).toThrow(/conflicting radius stations.*(thin.*thick|thick.*thin)/)
	})

	it('rejects negative and non-finite station radii and distances', () => {
		const mesh = cube()
		const edge = verticalEdgeAt(mesh, 5, 5)
		expect(() => filletMesh(mesh, [{ id: 'neg', at: 0, radius: -1 }], { edges: [edge] })).toThrow(
			/station neg radius/
		)
		expect(() =>
			filletMesh(mesh, [{ id: 'nan', at: Number.NaN, radius: 1 }], { edges: [edge] })
		).toThrow(/station nan distance/)
	})

	it('accepts stations through the options object, first-arg options, and computed facade', async () => {
		const mesh = cube()
		const edge = verticalEdgeAt(mesh, 5, 5)
		const stations: RadiusStation[] = [
			{ id: 'root', at: 0, radius: 1 },
			{ id: 'tip', at: 10, radius: 3 },
		]
		const viaOption = filletMesh(mesh, 1, {
			edges: [edge],
			radiusStations: stations,
			segments: 8,
		})
		const viaOptionsFirst = filletMesh(mesh, {
			edges: [edge],
			radiusStations: stations,
			segments: 8,
		})
		const viaAlias = filletMesh(mesh, 1, { edges: [edge], stations, segments: 8 })
		expect(viaOptionsFirst.vectors.length).toBe(viaOption.vectors.length)
		expect(viaAlias.vectors.length).toBe(viaOption.vectors.length)

		const computed = computedBox({ radius: v3(5, 5, 5) }).fillet(stations, {
			edges: [edge],
			segments: 8,
		})
		const resolved = await computed.compute()
		expect(resolved.vectors.length).toBe(viaOption.vectors.length)
		expect(resolved.analyze().printability).toBe('printable')
	})

	it('accepts keyed station records under both option aliases and sorts reversed distances', () => {
		const mesh = cube()
		const edge = verticalEdgeAt(mesh, 5, 5)
		const reversed = {
			tip: { at: 10, radius: 3 },
			root: { at: 0, radius: 1 },
		} as const
		const array = filletMesh(
			mesh,
			[
				{ at: 0, radius: 1 },
				{ at: 10, radius: 3 },
			],
			{ edges: [edge], segments: 8 }
		)
		const viaRadiusStations = mesh.fillet(1, {
			edges: [edge],
			radiusStations: reversed,
			segments: 8,
		})
		const viaStations = filletMesh(mesh, 1, {
			edges: [edge],
			stations: reversed,
			segments: 8,
		})
		for (const out of [viaRadiusStations, viaStations]) {
			expect(out.faces).toEqual(array.faces)
			expect(out.vectors.map((v) => [...v])).toEqual(array.vectors.map((v) => [...v]))
			expect(out.analyze().printability).toBe('printable')
		}
		const positional = filletMesh(
			mesh,
			[
				{ id: 'root', at: 0, radius: 1 },
				{ id: 'tip', at: 10, radius: 3 },
			],
			{ edges: [edge], segments: 8 }
		)
		expect(positional.faces).toEqual(array.faces)
	})

	it('reports keyed station IDs on conflicts and rejects inline ids and empty keys', () => {
		const mesh = cube()
		const edge = verticalEdgeAt(mesh, 5, 5)
		expect(() =>
			filletMesh(
				mesh,
				{
					radiusStations: {
						first: { at: 4, radius: 1 },
						second: { at: 4, radius: 2 },
					},
				},
				{ edges: [edge] }
			)
		).toThrow(/conflicting radius stations.*(first.*second|second.*first)/)
		expect(() =>
			filletMesh(mesh, 1, {
				edges: [edge],
				stations: { first: { id: 'first', at: 0, radius: 1 } } as never,
			})
		).toThrow(/fillet radius stations.*"first".*inline "id"/)
		expect(() =>
			filletMesh(mesh, 1, {
				edges: [edge],
				stations: { '': { at: 0, radius: 1 } },
			})
		).toThrow(/fillet radius stations.*non-empty string/)
	})

	it('treats an empty station record like an empty array and falls back to the uniform radius', () => {
		const mesh = cube()
		const edge = verticalEdgeAt(mesh, 5, 5)
		const uniform = filletMesh(mesh, 1, { edges: [edge], segments: 8 })
		const emptyRecord = filletMesh(mesh, 1, {
			edges: [edge],
			radiusStations: {},
			segments: 8,
		})
		const emptyArray = filletMesh(mesh, 1, {
			edges: [edge],
			stations: [],
			segments: 8,
		})
		for (const out of [emptyRecord, emptyArray]) {
			expect(out.faces).toEqual(uniform.faces)
			expect(out.vectors.map((v) => [...v])).toEqual(uniform.vectors.map((v) => [...v]))
		}
	})

	it('resolves keyed station records through the computed Mesh facade for both aliases', async () => {
		const mesh = cube()
		const edge = verticalEdgeAt(mesh, 5, 5)
		const stations = {
			root: { at: 0, radius: 1 },
			tip: { at: 10, radius: 3 },
		} as const
		const reference = filletMesh(mesh, 1, { edges: [edge], radiusStations: stations, segments: 8 })
		const computedRadius = computedBox({ radius: v3(5, 5, 5) }).fillet(1, {
			edges: [edge],
			radiusStations: stations,
			segments: 8,
		})
		const computedAlias = computedBox({ radius: v3(5, 5, 5) }).fillet(1, {
			edges: [edge],
			stations,
			segments: 8,
		})
		for (const computed of [computedRadius, computedAlias]) {
			const resolved = await computed.compute()
			expect(resolved.vectors.length).toBe(reference.vectors.length)
			expect(resolved.faces.length).toBe(reference.faces.length)
			expect(resolved.analyze().printability).toBe('printable')
		}
		const conflicted = computedBox({ radius: v3(5, 5, 5) }).fillet({
			radiusStations: {
				first: { at: 4, radius: 1 },
				second: { at: 4, radius: 2 },
			},
			edges: [edge],
		} as never)
		await expect(conflicted.compute()).rejects.toThrow(
			/conflicting radius stations.*(first.*second|second.*first)/
		)
	})

	it('subdivides the leading edge of a face traversal without dropping triangles', () => {
		const base = cube()
		const baseEdge = verticalEdgeAt(base, 5, 5)
		const rotated = new MeshBase(
			base.faces.map((f) => [f[1], f[2], f[0]] as const),
			base.vectors
		)
		const rotatedEdge = verticalEdgeAt(rotated, 5, 5)
		const stations: RadiusStation[] = [
			{ id: 'bottom', at: 0, radius: 1 },
			{ id: 'middle', at: 5, radius: 2 },
			{ id: 'top', at: 10, radius: 1 },
		]
		const out = filletMesh(rotated, stations, {
			edges: [rotatedEdge],
			segments: 8,
		})
		const reference = filletMesh(base, stations, { edges: [baseEdge], segments: 8 })
		const stats = out.analyze()
		expect(stats.printability).toBe('printable')
		expect(stats.boundaryEdges).toBe(0)
		expect(stats.nonManifoldEdges).toBe(0)
		expect(stats.isConsistentOrientation).toBe(true)
		expect(out.faces.length).toBe(reference.faces.length)
		expect(out.vectors.length).toBe(reference.vectors.length)
		expect(stats.volume).toBeCloseTo(reference.analyze().volume, 8)
	})

	it('closes three-edge junctions without inward-folded triangles under radius gradients', () => {
		const mesh = cube()
		const cases: {
			label: string
			stations: RadiusStation[]
			options: { segments?: number }
		}[] = [
			{
				label: 'default segment profile 0.5 -> 3',
				stations: [
					{ id: 'a', at: 0, radius: 0.5 },
					{ id: 'b', at: 10, radius: 3 },
				],
				options: {},
			},
			{
				label: 'default segment profile 0.8 -> 3.5',
				stations: [
					{ id: 'a', at: 0, radius: 0.8 },
					{ id: 'b', at: 10, radius: 3.5 },
				],
				options: {},
			},
			{
				label: 'symmetric profile at 8 segments',
				stations: [
					{ id: 'root', at: 0, radius: 1 },
					{ id: 'junction', at: 10, radius: 3 },
					{ id: 'far', at: 30, radius: 1 },
				],
				options: { segments: 8 },
			},
			{
				label: 'symmetric profile at 16 segments',
				stations: [
					{ id: 'root', at: 0, radius: 1 },
					{ id: 'junction', at: 10, radius: 3 },
					{ id: 'far', at: 30, radius: 1 },
				],
				options: { segments: 16 },
			},
			{
				label: 'symmetric profile at 20 segments',
				stations: [
					{ id: 'root', at: 0, radius: 1 },
					{ id: 'junction', at: 10, radius: 3 },
					{ id: 'far', at: 30, radius: 1 },
				],
				options: { segments: 20 },
			},
			{
				label: 'symmetric profile at 32 segments',
				stations: [
					{ id: 'root', at: 0, radius: 1 },
					{ id: 'junction', at: 10, radius: 3 },
					{ id: 'far', at: 30, radius: 1 },
				],
				options: { segments: 32 },
			},
			{
				label: 'scaled symmetric profile at 16 segments',
				stations: [
					{ id: 'root', at: 0, radius: 0.5 },
					{ id: 'junction', at: 10, radius: 2.5 },
					{ id: 'far', at: 30, radius: 0.5 },
				],
				options: { segments: 16 },
			},
			{
				label: 'wider gradient profile at 8 segments',
				stations: [
					{ id: 'root', at: 0, radius: 0.5 },
					{ id: 'junction', at: 15, radius: 4 },
					{ id: 'far', at: 30, radius: 0.5 },
				],
				options: { segments: 8 },
			},
		]
		for (const { label, stations, options } of cases) {
			const out = filletMesh(mesh, stations, options)
			const stats = out.analyze()
			expect(stats.printability, label).toBe('printable')
			expect(stats.boundaryEdges, label).toBe(0)
			expect(stats.nonManifoldEdges, label).toBe(0)
			expect(stats.isConsistentOrientation, label).toBe(true)
			expect(stats.volume, label).toBeGreaterThan(0)
			const inverted = inwardTriangles(out)
			expect(inverted.count, label).toBe(0)
			expect(inverted.worst, label).toBeGreaterThanOrEqual(-1e-9)
		}
	}, 30_000)

	it('subdivides interior stations on multi-edge junction selections cleanly', () => {
		const mesh = cube()
		const subdivided = filletMesh(
			mesh,
			[
				{ at: 0, radius: 1 },
				{ at: 5, radius: 1.5 },
				{ at: 10, radius: 2 },
			],
			{ segments: 4 }
		)
		const twoStation = filletMesh(
			mesh,
			[
				{ at: 0, radius: 1 },
				{ at: 10, radius: 2 },
			],
			{ segments: 4 }
		)
		const stats = subdivided.analyze()
		expect(stats.printability).toBe('printable')
		expect(stats.boundaryEdges).toBe(0)
		expect(stats.nonManifoldEdges).toBe(0)
		expect(stats.isConsistentOrientation).toBe(true)
		expect(stats.volume).toBeGreaterThan(0)
		expect(stats.volume).toBeCloseTo(twoStation.analyze().volume, 6)
		expect(inwardTriangles(subdivided).count).toBe(0)

		// A slight midpoint kink near the junction also remains valid.
		for (const mid of [1.49, 1.51]) {
			const out = filletMesh(
				mesh,
				[
					{ at: 0, radius: 1 },
					{ at: 5, radius: mid },
					{ at: 10, radius: 2 },
				],
				{ segments: 4 }
			)
			const s = out.analyze()
			expect(s.printability).toBe('printable')
			expect(s.boundaryEdges).toBe(0)
			expect(s.nonManifoldEdges).toBe(0)
			expect(inwardTriangles(out).count).toBe(0)
		}
	})

	it('keeps constant profiles with interior stations equivalent to the uniform fillet', () => {
		const mesh = prism({ sides: 5, radius: 15, height: 15 })
		const withStation = filletMesh(
			mesh,
			[
				{ at: 0, radius: 1 },
				{ at: 5, radius: 1 },
			],
			{ segments: 4 }
		)
		const uniform = filletMesh(mesh, 1, { segments: 4 })
		const stats = withStation.analyze()
		expect(stats.printability).toBe('printable')
		expect(stats.boundaryEdges).toBe(0)
		expect(stats.nonManifoldEdges).toBe(0)
		expect(stats.isConsistentOrientation).toBe(true)
		expect(stats.volume).toBeCloseTo(uniform.analyze().volume, 6)
		expect(inwardTriangles(withStation).count).toBe(0)
	})

	it('keeps constant interior-station profiles equivalent to uniform fillets near corner trims', () => {
		const cube = box({ radius: 5 })
		const uniformCube = filletMesh(cube, 1, { segments: 4 })
		for (const at of [0.5, 9.5]) {
			const out = filletMesh(
				cube,
				[
					{ at: 0, radius: 1 },
					{ at, radius: 1 },
				],
				{ segments: 4 }
			)
			const stats = out.analyze()
			expect(stats.printability, `cube station ${at}`).toBe('printable')
			expect(stats.boundaryEdges, `cube station ${at}`).toBe(0)
			expect(stats.nonManifoldEdges, `cube station ${at}`).toBe(0)
			expect(stats.isConsistentOrientation, `cube station ${at}`).toBe(true)
			expect(stats.volume, `cube station ${at}`).toBeCloseTo(uniformCube.analyze().volume, 6)
			expect(inwardTriangles(out).count, `cube station ${at}`).toBe(0)
		}

		const cyl = cylinder({ radius: 10, height: 10, segments: 8 })
		const topZ = Math.max(...cyl.vectors.map((v) => v[2]))
		const rim = selectSolidEdges(cyl)
			.filter(
				(e) =>
					Math.abs(cyl.vectors[e.a][2] - topZ) < 1e-6 && Math.abs(cyl.vectors[e.b][2] - topZ) < 1e-6
			)
			.map((e) => e.endpoints)
		const uniformCyl = filletMesh(cyl, 2, { segments: 4, edges: rim })
		const withStation = filletMesh(
			cyl,
			[
				{ at: 0, radius: 2 },
				{ at: 30, radius: 2 },
			],
			{ segments: 4, edges: rim }
		)
		const stats = withStation.analyze()
		expect(stats.printability).toBe('printable')
		expect(stats.boundaryEdges).toBe(0)
		expect(stats.nonManifoldEdges).toBe(0)
		expect(stats.isConsistentOrientation).toBe(true)
		expect(stats.volume).toBeCloseTo(uniformCyl.analyze().volume, 6)
	})

	it('handles varying profiles whose stations fall inside corner trim zones', () => {
		const cube = box({ radius: 5 })
		const cubeOut = filletMesh(
			cube,
			[
				{ at: 0, radius: 1 },
				{ at: 0.2, radius: 1.5 },
				{ at: 9.8, radius: 1.5 },
				{ at: 10, radius: 2 },
			],
			{ segments: 4 }
		)
		const cubeStats = cubeOut.analyze()
		expect(cubeStats.printability).toBe('printable')
		expect(cubeStats.boundaryEdges).toBe(0)
		expect(cubeStats.nonManifoldEdges).toBe(0)
		expect(cubeStats.isConsistentOrientation).toBe(true)
		expect(cubeStats.volume).toBeGreaterThan(0)
		expect(inwardTriangles(cubeOut).count).toBe(0)

		const cyl = cylinder({ radius: 10, height: 10, segments: 8 })
		const topZ = Math.max(...cyl.vectors.map((v) => v[2]))
		const rim = selectSolidEdges(cyl)
			.filter(
				(e) =>
					Math.abs(cyl.vectors[e.a][2] - topZ) < 1e-6 && Math.abs(cyl.vectors[e.b][2] - topZ) < 1e-6
			)
			.map((e) => e.endpoints)
		const cylOut = filletMesh(
			cyl,
			[
				{ at: 0, radius: 1 },
				{ at: 0.5, radius: 1.5 },
				{ at: 30, radius: 2 },
			],
			{ segments: 4, edges: rim }
		)
		const cylStats = cylOut.analyze()
		expect(cylStats.printability).toBe('printable')
		expect(cylStats.boundaryEdges).toBe(0)
		expect(cylStats.nonManifoldEdges).toBe(0)
		expect(cylStats.isConsistentOrientation).toBe(true)
		expect(cylStats.volume).toBeGreaterThan(0)
	})

	it('closes non-cube junctions and mild cylinder gradients without folds or false errors', () => {
		const p3 = prism({ sides: 3, radius: 10, height: 10 })
		const p5 = prism({ sides: 5, radius: 15, height: 15 })
		const cube = box({ radius: 5 })
		const cyl = cylinder({ radius: 10, height: 10, segments: 8 })
		const cases: {
			label: string
			mesh: MeshBase
			stations: RadiusStation[]
			options: { segments?: number }
		}[] = [
			{
				label: 'triangular prism near-start split',
				mesh: p3,
				stations: [
					{ at: 0, radius: 1 },
					{ at: 0.2, radius: 1.5 },
				],
				options: { segments: 4 },
			},
			{
				label: 'triangular prism start-zone split',
				mesh: p3,
				stations: [
					{ at: 0, radius: 1 },
					{ at: 2, radius: 1.5 },
				],
				options: { segments: 4 },
			},
			{
				label: 'pentagonal prism near-start split 0.2',
				mesh: p5,
				stations: [
					{ at: 0, radius: 1 },
					{ at: 0.2, radius: 1.5 },
				],
				options: { segments: 4 },
			},
			{
				label: 'pentagonal prism near-start split 0.5',
				mesh: p5,
				stations: [
					{ at: 0, radius: 1 },
					{ at: 0.5, radius: 1.5 },
				],
				options: { segments: 4 },
			},
			{
				label: 'pentagonal prism junction-distance station',
				mesh: p5,
				stations: [
					{ at: 0, radius: 1 },
					{ at: 17.6336, radius: 2 },
				],
				options: { segments: 4 },
			},
			{
				label: 'cube interior station at 12 segments 4',
				mesh: cube,
				stations: [
					{ at: 0, radius: 1 },
					{ at: 12, radius: 3 },
				],
				options: { segments: 4 },
			},
			{
				label: 'cube interior station at 12 segments 8',
				mesh: cube,
				stations: [
					{ at: 0, radius: 1 },
					{ at: 12, radius: 3 },
				],
				options: { segments: 8 },
			},
			{
				label: 'default cylinder selection junction-distance station',
				mesh: cyl,
				stations: [
					{ at: 0, radius: 1 },
					{ at: 7.6537, radius: 2 },
				],
				options: { segments: 4 },
			},
			{
				label: 'triangular prism junction-distance station',
				mesh: p3,
				stations: [
					{ at: 0, radius: 1 },
					{ at: 17.3205080567, radius: 2 },
				],
				options: { segments: 4 },
			},
			{
				label: 'default cylinder selection mild gradient',
				mesh: cyl,
				stations: [
					{ at: 0, radius: 1.01 },
					{ at: 61, radius: 1.05 },
				],
				options: { segments: 4 },
			},
		]
		for (const { label, mesh, stations, options } of cases) {
			const out = filletMesh(mesh, stations, options)
			const stats = out.analyze()
			expect(stats.printability, label).toBe('printable')
			expect(stats.boundaryEdges, label).toBe(0)
			expect(stats.nonManifoldEdges, label).toBe(0)
			expect(stats.isConsistentOrientation, label).toBe(true)
			expect(stats.volume, label).toBeGreaterThan(0)
			const inverted = inwardTriangles(out)
			expect(inverted.count, label).toBe(0)
			expect(inverted.worst, label).toBeGreaterThanOrEqual(-1e-9)
		}
	})

	it('keeps refined strips continuous where the two rails end at different positions', () => {
		const triangular = prism({ sides: 3, radius: 10, height: 10 })
		for (const [mesh, at, segments] of [
			[cube(), 12, undefined],
			[cube(), 18, 12],
			[triangular, 18, 12],
		] as const) {
			const out = filletMesh(
				mesh,
				[
					{ at: 0, radius: 1 },
					{ at, radius: 3 },
				],
				{ segments }
			)
			expect(out.analyze().printability).toBe('printable')
			expect(inwardTriangles(out).count).toBe(0)
		}
	})

	it('returns valid geometry or contract diagnostics for interior-station prism gradients', () => {
		const mesh = prism({ sides: 5, radius: 15, height: 15 })
		const out = filletMesh(
			mesh,
			[
				{ at: 0, radius: 1.01 },
				{ at: 30, radius: 1.05 },
			],
			{ segments: 4 }
		)
		const stats = out.analyze()
		expect(stats.printability).toBe('printable')
		expect(stats.boundaryEdges).toBe(0)
		expect(stats.nonManifoldEdges).toBe(0)
		expect(stats.isConsistentOrientation).toBe(true)
		expect(stats.volume).toBeGreaterThan(0)
		expect(inwardTriangles(out).count).toBe(0)

		expect(() =>
			filletMesh(
				mesh,
				[
					{ id: 'small', at: 0, radius: 1 },
					{ id: 'huge', at: 30, radius: 100 },
				],
				{ segments: 4 }
			)
		).toThrow(/fillet rejected:|colliding trims|failed validation/)
	})

	it.each([
		[1, 4],
		[1.5, 4],
		[2, 4],
		[2, 16],
	])('joins uniform rim strips at radius %s with %i segments', (radius, segments) => {
		const mesh = cylinder({ radius: 10, height: 4, segments: 16 })
		const rim = selectSolidEdges(mesh).filter((edge) => edge.midpoint[2] > 1.999)
		const out = filletMesh(mesh, radius, { edges: rim.map((edge) => edge.endpoints), segments })
		expect(out.analyze().printability).toBe('printable')
		expect(inwardTriangles(out).count).toBe(0)
		// In the bisector plane the radial setback projects onto either
		// wall normal by cos(pi/16). Every seam follows the same quarter circle.
		const cosine = Math.cos(Math.PI / 16)
		const seam = out.vectors.filter(
			([x, y, z]) => Math.abs(y) < 1e-6 && x > 0 && z >= 2 - radius - 1e-6
		)
		expect(seam).toHaveLength(segments + 1)
		for (const [x, , z] of seam)
			expect(Math.hypot(radius - (10 - x) * cosine, z - (2 - radius))).toBeCloseTo(radius, 6)
	})

	it('supports cyclic interpolation on a closed rim loop', () => {
		const mesh = cylinder({ radius: 10, height: 4, segments: 16 })
		const topZ = Math.max(...mesh.vectors.map((v) => v[2]))
		const rim = selectSolidEdges(mesh).filter(
			(e) =>
				Math.abs(mesh.vectors[e.a][2] - topZ) < 1e-6 && Math.abs(mesh.vectors[e.b][2] - topZ) < 1e-6
		)
		const perimeter = rim.reduce((sum, e) => sum + e.length, 0)
		const out = filletMesh(
			mesh,
			[
				{ id: 'seam', at: 0, radius: 1 },
				{ id: 'far', at: perimeter / 2, radius: 2 },
			],
			{ edges: rim.map((e) => e.endpoints), segments: 4 }
		)
		const stats = out.analyze()
		expect(stats.printability).toBe('printable')
		expect(stats.boundaryEdges).toBe(0)
		expect(stats.nonManifoldEdges).toBe(0)
		expect(stats.isConsistentOrientation).toBe(true)
		// Stations wrapping to the same seam with different radii conflict.
		expect(() =>
			filletMesh(
				mesh,
				[
					{ id: 'zero', at: 0, radius: 1 },
					{ id: 'wrap', at: perimeter, radius: 2 },
				],
				{ edges: rim.map((e) => e.endpoints) }
			)
		).toThrow(/conflicting radius stations.*(zero.*wrap|wrap.*zero)/)
	})

	it('deduplicates equal stations and returns an unchanged copy for an all-zero profile', () => {
		const mesh = cube()
		const edge = verticalEdgeAt(mesh, 5, 5)
		const deduped = filletMesh(
			mesh,
			[
				{ id: 'a', at: 0, radius: 1 },
				{ id: 'b', at: 0, radius: 1 },
				{ id: 'c', at: 10, radius: 3 },
			],
			{ edges: [edge], segments: 4 }
		)
		const single = filletMesh(
			mesh,
			[
				{ id: 'a', at: 0, radius: 1 },
				{ id: 'c', at: 10, radius: 3 },
			],
			{ edges: [edge], segments: 4 }
		)
		expect(deduped.faces.length).toBe(single.faces.length)
		expect(deduped.vectors.length).toBe(single.vectors.length)

		const zero = filletMesh(
			mesh,
			[
				{ id: 'a', at: 0, radius: 0 },
				{ id: 'b', at: 10, radius: 0 },
			],
			{ edges: [edge] }
		)
		expect(zero.faces.length).toBe(mesh.faces.length)
		expect(zero.vectors.length).toBe(mesh.vectors.length)
	})

	it('keeps the 7-sided prism junction gradient unfolded at default and refined segment counts', () => {
		const mesh = prism({ sides: 7, radius: 12, height: 12 })
		for (const segments of [undefined, 4, 8, 10, 11, 12, 14, 16, 20, 24]) {
			const out = filletMesh(
				mesh,
				[
					{ at: 0, radius: 1 },
					{ at: 12, radius: 3 },
				],
				{ segments }
			)
			const stats = out.analyze()
			const label = `7-sided prism at ${segments ?? 'default'} segments`
			expect(stats.printability, label).toBe('printable')
			expect(stats.boundaryEdges, label).toBe(0)
			expect(stats.nonManifoldEdges, label).toBe(0)
			expect(stats.isConsistentOrientation, label).toBe(true)
			expect(stats.volume, label).toBeGreaterThan(0)
			const inverted = inwardTriangles(out)
			expect(inverted.count, label).toBe(0)
			expect(inverted.worst, label).toBeGreaterThanOrEqual(-1e-9)
		}
	}, 30000)

	it('locates an infeasible blend by edge and station IDs before replacing faces', () => {
		const mesh = cube()
		const edge = verticalEdgeAt(mesh, 5, 5)
		expect(() =>
			filletMesh(
				mesh,
				[
					{ id: 'huge-a', at: 0, radius: 20 },
					{ id: 'huge-b', at: 10, radius: 20 },
				],
				{ edges: [edge], segments: 4 }
			)
		).toThrow(/colliding trims.*huge-a.*huge-b/)
		// The input mesh is untouched.
		expect(mesh.vectors.length).toBe(8)
		expect(mesh.faces.length).toBe(12)
	})
})
