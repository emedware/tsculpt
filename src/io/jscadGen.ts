import modeling from '@jscad/modeling'
import { type FileHandler, type MeshData, type Vector3Data } from './index.js'

const { geom3, poly3 } = modeling.geometries

/** Convert serializer chunks to the FileHandler contract (single ArrayBuffer or string). */
export function normalizeChunks(chunks: readonly JSCADSerializeChunk[]): ArrayBuffer | string {
	if (chunks.length === 0) return ''

	if (chunks.every((chunk) => typeof chunk === 'string')) {
		return chunks.join('')
	}

	if (chunks.every((chunk) => typeof chunk !== 'string')) {
		// Normalize each binary chunk individually (ArrayBuffer or any view),
		// so mixed binary representations concatenate correctly.
		const bytes = chunks.map((chunk) =>
			chunk instanceof ArrayBuffer
				? new Uint8Array(chunk)
				: ArrayBuffer.isView(chunk)
					? new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength)
					: null
		)
		if (bytes.every((b) => b !== null)) {
			const total = bytes.reduce((sum, b) => sum + b!.byteLength, 0)
			const out = new Uint8Array(total)
			let offset = 0
			for (const b of bytes as Uint8Array[]) {
				out.set(b, offset)
				offset += b.byteLength
			}
			return out.buffer
		}
	}

	throw new Error('Unsupported serializer chunk types: chunks must be all text or all binary')
}

function arrayToVector3(arr: number[]): Vector3Data {
	// Import-side convention, unchanged by the export-orientation unification:
	// read() swaps Y/Z and reverses winding (see below), so a file written by
	// write() does NOT round-trip through read() to the source coordinates.
	// Export (write) preserves source coordinates; see vector3ToArray.
	return [arr[0], arr[2], arr[1]]
}

function vector3ToArray(v: Vector3Data): number[] {
	// Export preserves source coordinates (x, y, z) unchanged, matching the
	// CLI exporter (src/cli/compiler.ts meshToJSCAD). No Y/Z swap and no
	// winding reversal: both would diverge from the source solid.
	return [v[0], v[1], v[2]]
}

export default (
	extension: string,
	serialize: JSCADSerialize,
	deserialize: (options: { output?: string; filename?: string }, data: Buffer) => JSCADResult,
	options: JSCADSerializeOptions = {}
): FileHandler => ({
	extension,

	read(data: ArrayBuffer | string): MeshData {
		let buffer: Buffer

		if (typeof data === 'string') {
			// Convert string to Buffer
			buffer = Buffer.from(data, 'utf8')
		} else if (data instanceof ArrayBuffer) {
			// Convert ArrayBuffer to Buffer
			buffer = Buffer.from(data)
		} else {
			// Assume it's already a Buffer (from readFileSync)
			buffer = data as Buffer
		}

		// Use JSCAD STL deserializer
		const result = deserialize({ output: 'geometry' }, buffer)
		const geom3 = Array.isArray(result) ? result[0] : result

		// Convert JSCAD geometry to our format. Import convention (unchanged):
		// swap Y/Z and reverse winding (vertices[0], vertices[i+2], vertices[i+1]).
		// This is intentionally NOT the inverse of write(), which preserves
		// source coordinates.
		const faces: [Vector3Data, Vector3Data, Vector3Data][] = []

		if (!geom3 || !geom3.polygons) {
			console.warn('No geometry or polygons found in STL file')
			return { faces: [] }
		}

		for (const polygon of geom3.polygons) {
			const vertices = polygon.vertices

			// Triangulate the polygon (assuming it's already triangles for STL)
			for (let i = 0; i < vertices.length - 2; i++) {
				const face: [Vector3Data, Vector3Data, Vector3Data] = [
					arrayToVector3(vertices[0]),
					arrayToVector3(vertices[i + 2]),
					arrayToVector3(vertices[i + 1]),
				]
				faces.push(face)
			}
		}

		return { faces }
	},

	write(meshData: MeshData): ArrayBuffer | string {
		const { vertices } = meshData
		const v3a = vertices
			? (v: Vector3Data | number) => vector3ToArray(vertices[v as number])
			: (v: Vector3Data | number) => vector3ToArray(v as Vector3Data)

		// Convert our format to JSCAD geometry. poly3.create / geom3.create leave
		// the plane unset so JSCAD derives it from the vertices (instead of a
		// shared placeholder plane).
		const polygons = meshData.faces.map((face) =>
			poly3.create([v3a(face[0]), v3a(face[1]), v3a(face[2])] as Vector3Data[])
		)

		const geometry = geom3.create(polygons)

		// JSCAD serializers take (options, ...objects) and return one chunk per
		// part (e.g. binary STL: header, count, triangles). Normalize to the
		// single ArrayBuffer | string FileHandler contract.
		return normalizeChunks(serialize(options, geometry))
	},
})
