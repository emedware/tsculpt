/**
 * Binary STL serialization at exact vertex coordinates.
 *
 * The JSCAD STL serializer runs `generalize({snap: true})`, which rounds
 * every vertex to an epsilon grid derived from the model extent. That
 * quantization can collapse legitimately thin triangles into degenerate
 * ones and can make shared-edge endpoints differ after rounding. Boolean
 * output guarantees (fix-boolean-mesh-quality) are stated at exact float32
 * coordinates, so binary STL export writes the source coordinates verbatim
 * as float32 — shared vertices therefore keep identical bit patterns.
 */

export type StlPoint = readonly [number, number, number]
export type StlTriangle = readonly [StlPoint, StlPoint, StlPoint]

export function serializeBinaryStl(triangles: readonly StlTriangle[]): ArrayBuffer {
	const buffer = new ArrayBuffer(84 + triangles.length * 50)
	const view = new DataView(buffer)
	view.setUint32(80, triangles.length, true)
	let offset = 84
	for (const [a, b, c] of triangles) {
		const ux = b[0] - a[0]
		const uy = b[1] - a[1]
		const uz = b[2] - a[2]
		const vx = c[0] - a[0]
		const vy = c[1] - a[1]
		const vz = c[2] - a[2]
		const nx = uy * vz - uz * vy
		const ny = uz * vx - ux * vz
		const nz = ux * vy - uy * vx
		const len = Math.hypot(nx, ny, nz)
		const inv = len > 0 ? 1 / len : 0
		view.setFloat32(offset, nx * inv, true)
		view.setFloat32(offset + 4, ny * inv, true)
		view.setFloat32(offset + 8, nz * inv, true)
		offset += 12
		for (const p of [a, b, c]) {
			view.setFloat32(offset, p[0], true)
			view.setFloat32(offset + 4, p[1], true)
			view.setFloat32(offset + 8, p[2], true)
			offset += 12
		}
		view.setUint16(offset, 0, true)
		offset += 2
	}
	return buffer
}
