export interface FileHandler {
	extension: string
	read: (data: ArrayBuffer | string) => MeshData
	write: (meshData: MeshData) => ArrayBuffer | string
}

export type Vector3Data = [number, number, number]
export type FaceData = [Vector3Data, Vector3Data, Vector3Data]

export interface MeshData {
	faces: FaceData[] | Vector3Data[]
	vertices?: Vector3Data[]
}

// Registry of all file handlers
export const fileHandlers: Record<string, FileHandler> = {}

export function getHandler(extension: string): FileHandler | undefined {
	return fileHandlers[extension.toLowerCase()]
}

export function getSupportedExtensions(): string[] {
	return Object.keys(fileHandlers)
}

export function registerHandler(handler: FileHandler) {
	fileHandlers[handler.extension.toLowerCase()] = handler
}

import amfDeserializerModule from '@jscad/amf-deserializer'
const { deserialize: amfDeserialize } = amfDeserializerModule
import amfSerializerModule from '@jscad/amf-serializer'
const { serialize: amfSerialize } = amfSerializerModule
import dxfDeserializerModule from '@jscad/dxf-deserializer'
const { deserialize: dxfDeserialize } = dxfDeserializerModule
import dxfSerializerModule from '@jscad/dxf-serializer'
const { serialize: dxfSerialize } = dxfSerializerModule
import objDeserializerModule from '@jscad/obj-deserializer'
const { deserialize: objDeserialize } = objDeserializerModule
import objSerializerModule from '@jscad/obj-serializer'
const { serialize: objSerialize } = objSerializerModule
import stlDeserializerModule from '@jscad/stl-deserializer'
const { deserialize: stlDeserialize } = stlDeserializerModule
import stlSerializerModule from '@jscad/stl-serializer'
const { serialize: stlSerialize } = stlSerializerModule
import svgDeserializerModule from '@jscad/svg-deserializer'
const { deserialize: svgDeserialize } = svgDeserializerModule
import svgSerializerModule from '@jscad/svg-serializer'
const { serialize: svgSerialize } = svgSerializerModule
import x3dDeserializerModule from '@jscad/x3d-deserializer'
const { deserialize: x3dDeserialize } = x3dDeserializerModule
import x3dSerializerModule from '@jscad/x3d-serializer'
const { serialize: x3dSerialize } = x3dSerializerModule
// Register built-in handlers
import jscadGen from './jscadGen.js'

registerHandler(jscadGen('stl', stlSerialize, stlDeserialize, { binary: true }))
registerHandler(jscadGen('obj', objSerialize, objDeserialize))
registerHandler(jscadGen('amf', amfSerialize, amfDeserialize))
registerHandler(jscadGen('dxf', dxfSerialize, dxfDeserialize))
registerHandler(jscadGen('svg', svgSerialize, svgDeserialize))
registerHandler(jscadGen('x3d', x3dSerialize, x3dDeserialize))

// Binary STL write goes through the exact-coordinate serializer instead of
// the JSCAD one (whose generalize step snaps vertices to an epsilon grid,
// which can collapse thin triangles — see binary-stl.ts). Reading keeps
// using the JSCAD deserializer above.
import { type StlPoint, type StlTriangle, serializeBinaryStl } from './binary-stl.js'
import { exportMultipart } from './multipart-export'
import { readMultipart3mf } from './multipart-reader'

const stlJscadHandler = getHandler('stl')!
registerHandler({
	extension: 'stl',
	read: (data) => stlJscadHandler.read(data),
	write: (meshData) => {
		const { vertices } = meshData
		const point = (v: Vector3Data | number): StlPoint =>
			vertices ? (vertices[v as number] as StlPoint) : (v as StlPoint)
		const triangles: StlTriangle[] = meshData.faces.map(
			(face) =>
				[
					point((face as Vector3Data[])[0] as Vector3Data),
					point((face as Vector3Data[])[1] as Vector3Data),
					point((face as Vector3Data[])[2] as Vector3Data),
				] as StlTriangle
		)
		return serializeBinaryStl(triangles)
	},
})

// Multi-part export/readback
registerHandler({
	extension: '3mf',
	read: (data) => {
		const readback = readMultipart3mf(
			typeof data === 'string' ? new TextEncoder().encode(data) : data
		)
		const object = readback.objects[0]
		if (!object) return { faces: [] }
		return { vertices: object.vertices, faces: object.triangles }
	},
	write: (meshData) =>
		exportMultipart({
			parts: [{ id: 'model', name: 'model', mesh: meshData }],
			placements: [{ id: 'model', partId: 'model' }],
			format: '3mf',
		}).package!,
})

export * from './multipart-export'
export * from './multipart-reader'

// Export generator functions

export * from './generator.js'
