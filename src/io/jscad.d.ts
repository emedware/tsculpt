type JSCADGeometry = {
	polygons: Array<{
		vertices: number[][]
		plane?: number[]
	}>
	transforms: number[]
	color?: any
}
type JSCADResult = JSCADGeometry | JSCADGeometry[]
declare module '@jscad/stl-deserializer' {
	export function deserialize(
		options: { output?: string; filename?: string },
		data: Buffer
	): JSCADResult
}

type JSCADSerializeOptions = { binary?: boolean; [key: string]: unknown }
type JSCADSerializeChunk = string | ArrayBuffer | ArrayBufferView
type JSCADSerialize = (
	options: JSCADSerializeOptions,
	...objects: JSCADGeometry[]
) => JSCADSerializeChunk[]

declare module '@jscad/stl-serializer' {
	export function serialize(
		options: JSCADSerializeOptions,
		...objects: JSCADGeometry[]
	): JSCADSerializeChunk[]
}

declare module '@jscad/obj-deserializer' {
	export function deserialize(
		options: { output?: string; filename?: string },
		data: Buffer
	): JSCADResult
}

declare module '@jscad/obj-serializer' {
	export function serialize(
		options: JSCADSerializeOptions,
		...objects: JSCADGeometry[]
	): JSCADSerializeChunk[]
}

declare module '@jscad/amf-deserializer' {
	export function deserialize(
		options: { output?: string; filename?: string },
		data: Buffer
	): JSCADResult
}

declare module '@jscad/dxf-deserializer' {
	export function deserialize(
		options: { output?: string; filename?: string },
		data: Buffer
	): JSCADResult
}

declare module '@jscad/svg-deserializer' {
	export function deserialize(
		options: { output?: string; filename?: string },
		data: Buffer
	): JSCADResult
}

declare module '@jscad/x3d-deserializer' {
	export function deserialize(
		options: { output?: string; filename?: string },
		data: Buffer
	): JSCADResult
}

declare module '@jscad/amf-serializer' {
	export function serialize(
		options: JSCADSerializeOptions,
		...objects: JSCADGeometry[]
	): JSCADSerializeChunk[]
}

declare module '@jscad/dxf-serializer' {
	export function serialize(
		options: JSCADSerializeOptions,
		...objects: JSCADGeometry[]
	): JSCADSerializeChunk[]
}

declare module '@jscad/svg-serializer' {
	export function serialize(
		options: JSCADSerializeOptions,
		...objects: JSCADGeometry[]
	): JSCADSerializeChunk[]
}

declare module '@jscad/x3d-serializer' {
	export function serialize(
		options: JSCADSerializeOptions,
		...objects: JSCADGeometry[]
	): JSCADSerializeChunk[]
}
