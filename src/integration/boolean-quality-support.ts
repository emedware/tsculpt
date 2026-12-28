import { box, cylinder } from '../core/geometries'
import type { AMesh } from '../core/types'
import { v3 } from '../core/types/builders'
import { Mesh } from '../core/types/mesh'

/**
 * Exact-coordinate binary STL checker (fix-boolean-mesh-quality).
 *
 * Serializes a mesh to binary STL the way export does (float32 vertex
 * coordinates, no shared indices), then parses the bytes back and keys every
 * edge by the exact float32 bit patterns of its endpoints. An edge is "bad"
 * when it is not shared by exactly two triangles traversed in opposite
 * directions. Degenerate triangles (zero area at exact float32 coordinates)
 * are counted separately.
 */
export interface StlEdgeCheck {
	triangleCount: number
	badEdges: number
	boundaryEdges: number
	nonManifoldEdges: number
	sameDirectionEdges: number
	degenerateTriangles: number
}

export function meshToBinaryStl(mesh: AMesh): Uint8Array {
	const faces = mesh.faces
	const vectors = mesh.vectors
	const buffer = new ArrayBuffer(84 + faces.length * 50)
	const view = new DataView(buffer)
	view.setUint32(80, faces.length, true)
	let offset = 84
	for (const face of faces) {
		const pts = face.map((i) => vectors[i])
		// Normal (ignored by the checker, but write a plausible one).
		const ux = pts[1][0] - pts[0][0]
		const uy = pts[1][1] - pts[0][1]
		const uz = pts[1][2] - pts[0][2]
		const vx = pts[2][0] - pts[0][0]
		const vy = pts[2][1] - pts[0][1]
		const vz = pts[2][2] - pts[0][2]
		let nx = uy * vz - uz * vy
		let ny = uz * vx - ux * vz
		let nz = ux * vy - uy * vx
		const len = Math.hypot(nx, ny, nz) || 1
		nx /= len
		ny /= len
		nz /= len
		const coords = [nx, ny, nz, ...pts.flatMap((p) => [p[0], p[1], p[2]])]
		for (const c of coords) {
			view.setFloat32(offset, c, true)
			offset += 4
		}
		view.setUint16(offset, 0, true)
		offset += 2
	}
	return new Uint8Array(buffer)
}

export function checkBinaryStl(bytes: Uint8Array): StlEdgeCheck {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
	const triangleCount = view.getUint32(80, true)
	const undirected = new Map<string, number>()
	const directed = new Map<string, number>()
	let degenerateTriangles = 0
	// Reused scratch buffers so endpoint keys are the exact float32 bits.
	const bits = new Uint32Array(1)
	const floats = new Float32Array(bits.buffer)
	const keyOf = (offset: number): string => {
		let key = ''
		for (let i = 0; i < 3; i++) {
			floats[0] = view.getFloat32(offset + i * 4, true)
			key += `${bits[0]},`
		}
		return key
	}
	for (let t = 0; t < triangleCount; t++) {
		const base = 84 + t * 50 + 12 // skip normal
		const keys = [keyOf(base), keyOf(base + 12), keyOf(base + 24)]
		const pts: number[][] = []
		for (let i = 0; i < 3; i++) {
			pts.push([
				view.getFloat32(base + i * 12, true),
				view.getFloat32(base + i * 12 + 4, true),
				view.getFloat32(base + i * 12 + 8, true),
			])
		}
		const ux = pts[1][0] - pts[0][0]
		const uy = pts[1][1] - pts[0][1]
		const uz = pts[1][2] - pts[0][2]
		const vx = pts[2][0] - pts[0][0]
		const vy = pts[2][1] - pts[0][1]
		const vz = pts[2][2] - pts[0][2]
		const cx = uy * vz - uz * vy
		const cy = uz * vx - ux * vz
		const cz = ux * vy - uy * vx
		if (cx === 0 && cy === 0 && cz === 0) degenerateTriangles++
		for (let e = 0; e < 3; e++) {
			const a = keys[e]
			const b = keys[(e + 1) % 3]
			const ukey = a < b ? `${a}|${b}` : `${b}|${a}`
			undirected.set(ukey, (undirected.get(ukey) ?? 0) + 1)
			const dkey = `${a}>${b}`
			directed.set(dkey, (directed.get(dkey) ?? 0) + 1)
		}
	}
	let boundaryEdges = 0
	let nonManifoldEdges = 0
	let badEdges = 0
	for (const count of undirected.values()) {
		if (count === 1) boundaryEdges++
		else if (count > 2) nonManifoldEdges++
		if (count !== 2) badEdges++
	}
	let sameDirectionEdges = 0
	for (const [key, count] of directed) {
		if (count < 2) continue
		const sep = key.indexOf('|')
		void sep
		const arrow = key.indexOf('>')
		const a = key.slice(0, arrow)
		const b = key.slice(arrow + 1)
		const opposite = directed.get(`${b}>${a}`) ?? 0
		const total = count + opposite
		if (total === 2 && opposite < count) sameDirectionEdges++
	}
	// Same-direction pairs are also bad edges even though the undirected
	// count is exactly two.
	badEdges += sameDirectionEdges
	return {
		triangleCount,
		badEdges,
		boundaryEdges,
		nonManifoldEdges,
		sameDirectionEdges,
		degenerateTriangles,
	}
}

export function checkMeshStl(mesh: AMesh): StlEdgeCheck {
	return checkBinaryStl(meshToBinaryStl(mesh))
}

/**
 * Deterministic 4x2 brick fixture (fix-boolean-mesh-quality): a box body,
 * eight stud cylinders, a cavity subtraction and three underside ring unions.
 * Steps are returned separately so tests can instrument which boolean
 * introduces seam defects.
 */
export interface BrickSteps {
	bodyPlusStuds: AMesh
	afterCavity: AMesh
	brick: AMesh
	plate: AMesh
}

const STUD_X = [-12, -4, 4, 12]
const STUD_Y = [-4, 4]

export function studAt(x: number, y: number, segments: number): AMesh {
	// Embedded 1 unit into the 9.6-tall body, protruding 1.8 above it.
	return cylinder({ radius: 2.4, height: 2.8, segments, center: v3(x, y, 10) })
}

export async function buildBodyPlusStuds(segments = 48): Promise<AMesh> {
	let body: AMesh = box([v3(-15.9, -7.9, 0), v3(15.9, 7.9, 9.6)])
	for (const x of STUD_X) for (const y of STUD_Y) body = await body.union(studAt(x, y, segments))
	return body
}

/**
 * Hollow cylinder (tube) primitive: outer/inner walls plus annulus caps,
 * built directly like `cylinder()` (no boolean needed to make the ring).
 * The ring top is embedded into the cavity ceiling/top wall (like the studs
 * embed into the body), so the union fuses volumetrically instead of
 * relying on exact coplanar contact at the ceiling plane.
 */
export function annulusTube(
	cx: number,
	cy: number,
	rOuter: number,
	rInner: number,
	zBottom: number,
	zTop: number,
	segments: number
): Mesh {
	const verts: ReturnType<typeof v3>[] = []
	const pt = (r: number, a: number, z: number) => v3(cx + r * Math.cos(a), cy + r * Math.sin(a), z)
	for (let i = 0; i < segments; i++) verts.push(pt(rOuter, (2 * Math.PI * i) / segments, zBottom))
	for (let i = 0; i < segments; i++) verts.push(pt(rOuter, (2 * Math.PI * i) / segments, zTop))
	for (let i = 0; i < segments; i++) verts.push(pt(rInner, (2 * Math.PI * i) / segments, zBottom))
	for (let i = 0; i < segments; i++) verts.push(pt(rInner, (2 * Math.PI * i) / segments, zTop))
	const OB = 0
	const OT = segments
	const IB = 2 * segments
	const IT = 3 * segments
	const faces: [number, number, number][] = []
	for (let i = 0; i < segments; i++) {
		const n = (i + 1) % segments
		faces.push([OB + i, OB + n, OT + n], [OB + i, OT + n, OT + i]) // outer wall
		faces.push([IB + i, IT + n, IB + n], [IB + i, IT + i, IT + n]) // inner wall
		faces.push([OT + i, OT + n, IT + n], [OT + i, IT + n, IT + i]) // top annulus
		faces.push([OB + i, IB + n, OB + n], [OB + i, IB + i, IB + n]) // bottom annulus
	}
	return new Mesh(faces, verts)
}

/** Edge counts of a mesh in index space (same definitions as analyze()). */
export function rawMeshCounts(mesh: {
	faces: readonly (readonly number[])[]
	vectors: readonly (readonly number[])[]
}): {
	faceCount: number
	boundaryEdges: number
	nonManifoldEdges: number
	degenerateFaces: number
	volume: number
} {
	const undirected = new Map<string, number>()
	let degenerateFaces = 0
	let volume6 = 0
	for (const face of mesh.faces) {
		const [a, b, c] = face
		const pts = [a, b, c].map((i) => mesh.vectors[i])
		volume6 +=
			pts[0][0] * (pts[1][1] * pts[2][2] - pts[1][2] * pts[2][1]) +
			pts[0][1] * (pts[1][2] * pts[2][0] - pts[1][0] * pts[2][2]) +
			pts[0][2] * (pts[1][0] * pts[2][1] - pts[1][1] * pts[2][0])
		const u = [pts[1][0] - pts[0][0], pts[1][1] - pts[0][1], pts[1][2] - pts[0][2]]
		const v = [pts[2][0] - pts[0][0], pts[2][1] - pts[0][1], pts[2][2] - pts[0][2]]
		const cross = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
		if (cross[0] === 0 && cross[1] === 0 && cross[2] === 0) {
			degenerateFaces++
			continue
		}
		for (const [x, y] of [
			[a, b],
			[b, c],
			[c, a],
		]) {
			const k = x < y ? `${x}-${y}` : `${y}-${x}`
			undirected.set(k, (undirected.get(k) ?? 0) + 1)
		}
	}
	let boundaryEdges = 0
	let nonManifoldEdges = 0
	for (const count of undirected.values()) {
		if (count === 1) boundaryEdges++
		else if (count > 2) nonManifoldEdges++
	}
	return {
		faceCount: mesh.faces.length - degenerateFaces,
		boundaryEdges,
		nonManifoldEdges,
		degenerateFaces,
		volume: volume6 / 6,
	}
}

/**
 * Raw WASM union counts (no cleanup), for regression tests that assert the
 * cleanup pass never returns a result worse than the raw kernel output.
 */
export async function rawUnionCounts(
	a: AMesh,
	b: AMesh
): Promise<ReturnType<typeof rawMeshCounts>> {
	const { readWasmBytes } = await import('../algorithms/wasm')
	const wasmModule = (await import('../../public/ts-csg-wasm/ts_csg.js')) as any
	await wasmModule.default({
		module_or_path: await readWasmBytes('../../public/ts-csg-wasm/ts_csg_bg.wasm'),
	})
	const toArrays = (m: AMesh) => {
		const map = new Map<string, number>()
		const verts: number[] = []
		const faces: number[] = []
		for (const face of m.verticed) {
			const idx: number[] = []
			for (const v of face) {
				const k = `${v.x},${v.y},${v.z}`
				let i = map.get(k)
				if (i === undefined) {
					i = verts.length / 3
					map.set(k, i)
					verts.push(v.x, v.y, v.z)
				}
				idx.push(i)
			}
			faces.push(...idx)
		}
		return { vertices: new Float32Array(verts), faces: new Uint32Array(faces) }
	}
	const A = toArrays(a)
	const B = toArrays(b)
	const result = wasmModule.csg_union(A.vertices, A.faces, B.vertices, B.faces)
	try {
		const rawVertices: Float32Array = result.vertices
		const rawFaces: Uint32Array = result.faces
		const vectors: number[][] = []
		for (let i = 0; i < rawVertices.length; i += 3)
			vectors.push([rawVertices[i], rawVertices[i + 1], rawVertices[i + 2]])
		const faces: number[][] = []
		for (let i = 0; i < rawFaces.length; i += 3)
			faces.push([rawFaces[i], rawFaces[i + 1], rawFaces[i + 2]])
		return rawMeshCounts({ faces, vectors })
	} finally {
		result.free()
	}
}

export async function buildCavityBrick(segments = 48): Promise<BrickSteps> {
	const bodyPlusStuds = await buildBodyPlusStuds(segments)
	const plate = bodyPlusStuds
	// Underside cavity: 1.2 walls, 1.2 top.
	const cavity = box([v3(-14.7, -6.7, -1), v3(14.7, 6.7, 8.4)])
	const afterCavity: AMesh = await bodyPlusStuds.subtract(cavity)
	let result: AMesh = afterCavity
	for (const x of [-8, 0, 8]) {
		const ring = annulusTube(x, 0, 3.3, 2.4, 0, 9, segments)
		result = await result.union(ring)
	}
	return { bodyPlusStuds, afterCavity, brick: result, plate }
}
