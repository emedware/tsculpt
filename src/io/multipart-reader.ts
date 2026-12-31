import type { MultipartPlacementManifest, MultipartTransformReport } from './multipart-export'

type V3 = [number, number, number]
type Triangle = [number, number, number]

export interface MultipartReadObject {
	id: number
	name: string
	/** Stable part id from `partnumber` or the manifest definition. */
	partId?: string
	vertices: V3[]
	triangles: Triangle[]
}

export interface MultipartReadBuildItem {
	objectId: number
	transform: MultipartTransformReport
	/** Raw 12-number row-major 3MF transform attribute. */
	rawTransform: number[]
}

export interface MultipartReadback {
	units: string
	manifest: MultipartPlacementManifest | null
	objects: MultipartReadObject[]
	buildItems: MultipartReadBuildItem[]
	entries: string[]
}

function decodeUtf8(bytes: Uint8Array): string {
	return new TextDecoder().decode(bytes)
}

function readUint16(view: DataView, offset: number): number {
	return view.getUint16(offset, true)
}

function readUint32(view: DataView, offset: number): number {
	return view.getUint32(offset, true)
}

/** Read stored ZIP entries without depending on the writer. */
export function readStoredZip(buffer: ArrayBuffer | Uint8Array): Map<string, Uint8Array> {
	const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer)
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
	let eocd = -1
	for (
		let offset = bytes.byteLength - 22;
		offset >= Math.max(0, bytes.byteLength - 65557);
		offset--
	) {
		if (readUint32(view, offset) === 0x06054b50) {
			eocd = offset
			break
		}
	}
	if (eocd < 0) throw new Error('multipart reader: ZIP end-of-central-directory not found')
	const count = readUint16(view, eocd + 10)
	let offset = readUint32(view, eocd + 16)
	const entries = new Map<string, Uint8Array>()
	for (let index = 0; index < count; index++) {
		if (readUint32(view, offset) !== 0x02014b50)
			throw new Error('multipart reader: invalid ZIP central directory entry')
		const method = readUint16(view, offset + 10)
		if (method !== 0)
			throw new Error(`multipart reader: unsupported ZIP compression method ${method}`)
		const compressedSize = readUint32(view, offset + 20)
		const nameLength = readUint16(view, offset + 28)
		const extraLength = readUint16(view, offset + 30)
		const commentLength = readUint16(view, offset + 32)
		const localOffset = readUint32(view, offset + 42)
		const name = decodeUtf8(bytes.subarray(offset + 46, offset + 46 + nameLength))
		if (readUint32(view, localOffset) !== 0x04034b50)
			throw new Error('multipart reader: invalid ZIP local file header')
		const localNameLength = readUint16(view, localOffset + 26)
		const localExtraLength = readUint16(view, localOffset + 28)
		const dataStart = localOffset + 30 + localNameLength + localExtraLength
		entries.set(name, bytes.subarray(dataStart, dataStart + compressedSize))
		offset += 46 + nameLength + extraLength + commentLength
	}
	return entries
}

function unescapeXml(value: string): string {
	return value
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&quot;/g, '"')
		.replace(/&apos;/g, "'")
		.replace(/&amp;/g, '&')
}

function parseAttrs(text: string): Record<string, string> {
	const attrs: Record<string, string> = {}
	const pattern = /([A-Za-z0-9_:-]+)\s*=\s*"([^"]*)"/g
	let match = pattern.exec(text)
	while (match) {
		attrs[match[1]!] = unescapeXml(match[2]!)
		match = pattern.exec(text)
	}
	return attrs
}

function parseNumber(value: string | undefined, label: string): number {
	const parsed = value === undefined ? Number.NaN : Number(value)
	if (!Number.isFinite(parsed)) throw new Error(`multipart reader: ${label} must be finite`)
	return parsed
}

function parseTransform(
	value: string | undefined,
	label: string
): {
	transform: MultipartTransformReport
	rawTransform: number[]
} {
	if (value === undefined || value.trim() === '') {
		return {
			transform: {
				origin: [0, 0, 0],
				xAxis: [1, 0, 0],
				yAxis: [0, 1, 0],
				zAxis: [0, 0, 1],
				handedness: 1,
			},
			rawTransform: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0],
		}
	}
	const numbers = value.trim().split(/\s+/).map(Number)
	if (numbers.length !== 12 || numbers.some((entry) => !Number.isFinite(entry)))
		throw new Error(`multipart reader: ${label} must contain 12 finite numbers`)
	const xAxis: V3 = [numbers[0]!, numbers[1]!, numbers[2]!]
	const yAxis: V3 = [numbers[3]!, numbers[4]!, numbers[5]!]
	const zAxis: V3 = [numbers[6]!, numbers[7]!, numbers[8]!]
	const origin: V3 = [numbers[9]!, numbers[10]!, numbers[11]!]
	const det =
		xAxis[0] * (yAxis[1] * zAxis[2] - yAxis[2] * zAxis[1]) -
		xAxis[1] * (yAxis[0] * zAxis[2] - yAxis[2] * zAxis[0]) +
		xAxis[2] * (yAxis[0] * zAxis[1] - yAxis[1] * zAxis[0])
	return {
		transform: {
			origin,
			xAxis,
			yAxis,
			zAxis,
			handedness: det < 0 ? -1 : 1,
		},
		rawTransform: numbers,
	}
}

/** Apply a manifest/reader transform to a local point. */
export function transformMultipartPoint(
	transform: MultipartTransformReport,
	point: readonly number[]
): V3 {
	return [
		transform.origin[0] +
			point[0]! * transform.xAxis[0] +
			point[1]! * transform.yAxis[0] +
			point[2]! * transform.zAxis[0],
		transform.origin[1] +
			point[0]! * transform.xAxis[1] +
			point[1]! * transform.yAxis[1] +
			point[2]! * transform.zAxis[1],
		transform.origin[2] +
			point[0]! * transform.xAxis[2] +
			point[1]! * transform.yAxis[2] +
			point[2]! * transform.zAxis[2],
	]
}

/** Parse a 3MF package independently of the writer's serialization path. */
export function readMultipart3mf(buffer: ArrayBuffer | Uint8Array): MultipartReadback {
	const entries = readStoredZip(buffer)
	const modelBytes = entries.get('3D/3dmodel.model')
	if (!modelBytes) throw new Error('multipart reader: 3D/3dmodel.model is missing')
	const xml = decodeUtf8(modelBytes)
	const modelTag = /<model\b([^>]*)>/.exec(xml)
	if (!modelTag) throw new Error('multipart reader: model element is missing')
	const modelAttrs = parseAttrs(modelTag[1]!)
	const units = modelAttrs.unit ?? 'millimeter'

	const objects: MultipartReadObject[] = []
	const objectPattern = /<object\b([^>]*)>([\s\S]*?)<\/object>/g
	let objectMatch = objectPattern.exec(xml)
	while (objectMatch) {
		const attrs = parseAttrs(objectMatch[1]!)
		const id = Number(attrs.id)
		if (!Number.isInteger(id) || id <= 0)
			throw new Error('multipart reader: object id must be a positive integer')
		const body = objectMatch[2]!
		const vertices: V3[] = []
		const vertexPattern = /<vertex\b([^>]*)\/?>/g
		let vertexMatch = vertexPattern.exec(body)
		while (vertexMatch) {
			const v = parseAttrs(vertexMatch[1]!)
			vertices.push([
				parseNumber(v.x, `object ${id} vertex x`),
				parseNumber(v.y, `object ${id} vertex y`),
				parseNumber(v.z, `object ${id} vertex z`),
			])
			vertexMatch = vertexPattern.exec(body)
		}
		const triangles: Triangle[] = []
		const trianglePattern = /<triangle\b([^>]*)\/?>/g
		let triangleMatch = trianglePattern.exec(body)
		while (triangleMatch) {
			const t = parseAttrs(triangleMatch[1]!)
			const triangle: Triangle = [
				parseNumber(t.v1, `object ${id} triangle v1`),
				parseNumber(t.v2, `object ${id} triangle v2`),
				parseNumber(t.v3, `object ${id} triangle v3`),
			]
			for (const index of triangle) {
				if (!Number.isInteger(index) || index < 0 || index >= vertices.length)
					throw new Error(`multipart reader: object ${id} triangle index out of range`)
			}
			triangles.push(triangle)
			triangleMatch = trianglePattern.exec(body)
		}
		objects.push({
			id,
			name: attrs.name ?? '',
			...(attrs.partnumber ? { partId: attrs.partnumber } : {}),
			vertices,
			triangles,
		})
		objectMatch = objectPattern.exec(xml)
	}

	const buildItems: MultipartReadBuildItem[] = []
	const buildPattern = /<build\b[^>]*>([\s\S]*?)<\/build>/
	const buildTag = buildPattern.exec(xml)
	if (buildTag) {
		const itemPattern = /<item\b([^>]*)\/?>/g
		let itemMatch = itemPattern.exec(buildTag[1]!)
		while (itemMatch) {
			const attrs = parseAttrs(itemMatch[1]!)
			const objectId = Number(attrs.objectid)
			if (!Number.isInteger(objectId) || objectId <= 0)
				throw new Error('multipart reader: build item objectid must be a positive integer')
			const parsed = parseTransform(attrs.transform, `build item ${objectId} transform`)
			buildItems.push({ objectId, ...parsed })
			itemMatch = itemPattern.exec(buildTag[1]!)
		}
	}

	const manifestBytes = entries.get('Metadata/placement.json')
	let manifest: MultipartPlacementManifest | null = null
	if (manifestBytes) {
		try {
			manifest = JSON.parse(decodeUtf8(manifestBytes)) as MultipartPlacementManifest
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error)
			throw new Error(`multipart reader: invalid placement manifest: ${message}`)
		}
		for (const object of objects) {
			if (object.partId === undefined) {
				const definition = manifest.definitions.find((entry) => entry.objectId === object.id)
				if (definition) object.partId = definition.id
			}
		}
	}

	return { units, manifest, objects, buildItems, entries: [...entries.keys()] }
}

/** Alias of {@link readMultipart3mf}. */
export const readMultipartPackage = readMultipart3mf
