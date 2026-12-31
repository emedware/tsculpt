import { type FrameOptions, LocalFrameBase } from '../core/local-coordinate-frames'
import type { AMesh } from '../core/types/mesh'
import { type StlTriangle, serializeBinaryStl } from './binary-stl'

type V3 = [number, number, number]
type Triangle = [number, number, number]

/** A multipart transform in the same axis/origin form used by local frames. */
export interface MultipartTransformReport {
	origin: V3
	xAxis: V3
	yAxis: V3
	zAxis: V3
	handedness: 1 | -1
}

/** A transform accepted by the multipart exporter. */
export type MultipartTransformInput = FrameOptions | LocalFrameBase | MultipartTransformReport

export interface MultipartPartInput {
	id?: string
	name?: string
	/** Mesh in the body's own local coordinates. */
	mesh: AMesh | MeshLikeInput
}

export interface MeshLikeInput {
	vectors?: readonly ({ x?: number; y?: number; z?: number } | readonly number[])[]
	vertices?: readonly ({ x?: number; y?: number; z?: number } | readonly number[])[]
	faces?: readonly (readonly (number | readonly number[])[] | readonly [number, number])[]
}

export interface MultipartPlacementInput {
	id?: string
	name?: string
	partId?: string
	/** Alias of `partId` used by instance-oriented callers. */
	bodyId?: string
	/** Alias of `partId` used by definition-oriented callers. */
	definitionId?: string
	/** Assembly placement mapping part-local coordinates to assembly coordinates. Default identity. */
	assemblyTransform?: MultipartTransformInput
	/** Print placement mapping part-local coordinates to print/build coordinates. Default identity. */
	printTransform?: MultipartTransformInput
}

export type MultipartExportFormat = '3mf' | 'separate' | 'both'

export interface MultipartExportOptions {
	parts?: readonly MultipartPartInput[]
	/** Alias of `parts`. */
	bodies?: readonly MultipartPartInput[]
	/** Alias of `parts`. */
	definitions?: readonly MultipartPartInput[]
	placements?: readonly MultipartPlacementInput[]
	/** Alias of `placements`. */
	instances?: readonly MultipartPlacementInput[]
	format?: MultipartExportFormat | 'package' | 'files'
	/** Alias of `format`. */
	mode?: MultipartExportFormat | 'package' | 'files'
	/** Output units. Only millimeter is accepted. Default `millimeter`. */
	units?: string
	/** Separate part file format. Default `stl`. */
	partFormat?: 'stl' | '3mf'
	/** Sidecar manifest file name for separate output. Default `placement-manifest.json`. */
	manifestName?: string
}

export interface MultipartExportFile {
	name: string
	data: ArrayBuffer | string
}

export interface MultipartExportSink {
	writeFile(name: string, data: ArrayBuffer | string): void | Promise<void>
}

export interface MultipartManifestDefinition {
	id: string
	name: string
	objectId: number
	vertexCount: number
	triangleCount: number
}

export interface MultipartManifestPlacement {
	id: string
	name: string
	partId: string
	objectId: number
	assemblyTransform: MultipartTransformReport
	printTransform: MultipartTransformReport
	/** Separate file containing this placement in print coordinates. */
	fileName?: string
}

export interface MultipartPlacementManifest {
	version: 1
	units: 'millimeter'
	definitions: MultipartManifestDefinition[]
	placements: MultipartManifestPlacement[]
}

export interface MultipartExportResult {
	format: MultipartExportFormat
	units: 'millimeter'
	manifest: MultipartPlacementManifest
	manifestJson: string
	manifestFileName: string
	/** 3MF package bytes when format is `3mf` or `both`. */
	package?: ArrayBuffer
	/** Alias of `package`. */
	threeMf?: ArrayBuffer
	/** Independent part files (without the sidecar manifest). */
	partFiles: MultipartExportFile[]
	/** Alias of `partFiles`. */
	separateFiles: MultipartExportFile[]
	/** Sidecar placement manifest file. */
	manifestFile: MultipartExportFile
	/** All files for separate output (part files followed by the manifest). */
	files: MultipartExportFile[]
}

interface NormalizedPart {
	id: string
	name: string
	objectId: number
	vertices: V3[]
	triangles: Triangle[]
}

interface NormalizedPlacement {
	id: string
	name: string
	partId: string
	objectId: number
	assembly: MultipartTransformReport
	print: MultipartTransformReport
}

const IDENTITY: MultipartTransformReport = {
	origin: [0, 0, 0],
	xAxis: [1, 0, 0],
	yAxis: [0, 1, 0],
	zAxis: [0, 0, 1],
	handedness: 1,
}

function fail(message: string): never {
	throw new Error(`multipart export: ${message}`)
}

function parseVector(value: unknown, label: string): V3 {
	const raw = Array.isArray(value)
		? [value[0], value[1], value[2]]
		: [(value as { x?: unknown })?.x, (value as { y?: unknown })?.y, (value as { z?: unknown })?.z]
	if (
		!raw ||
		raw.length !== 3 ||
		(Array.isArray(value) && (value as readonly unknown[]).length !== 3) ||
		!raw.every((c) => typeof c === 'number' && Number.isFinite(c))
	)
		fail(`${label} must have three finite numeric components`)
	return raw as V3
}

function dot(a: readonly number[], b: readonly number[]): number {
	return a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!
}

function cross(a: readonly number[], b: readonly number[]): V3 {
	return [
		a[1]! * b[2]! - a[2]! * b[1]!,
		a[2]! * b[0]! - a[0]! * b[2]!,
		a[0]! * b[1]! - a[1]! * b[0]!,
	]
}

function cleanVector(vector: readonly number[]): V3 {
	return [
		Object.is(vector[0], -0) ? 0 : vector[0]!,
		Object.is(vector[1], -0) ? 0 : vector[1]!,
		Object.is(vector[2], -0) ? 0 : vector[2]!,
	]
}

function fromLocalFrame(frame: LocalFrameBase): MultipartTransformReport {
	return {
		origin: cleanVector([frame.origin[0], frame.origin[1], frame.origin[2]]),
		xAxis: cleanVector([frame.xAxis[0], frame.xAxis[1], frame.xAxis[2]]),
		yAxis: cleanVector([frame.yAxis[0], frame.yAxis[1], frame.yAxis[2]]),
		zAxis: cleanVector([frame.zAxis[0], frame.zAxis[1], frame.zAxis[2]]),
		handedness: frame.handedness,
	}
}

function isReportLike(value: object): boolean {
	return 'xAxis' in value || 'yAxis' in value || 'zAxis' in value
}

/** Validate and normalize a transform, rejecting non-finite values before any output. */
export function resolveMultipartTransform(
	value: MultipartTransformInput | undefined,
	label = 'transform'
): MultipartTransformReport {
	if (value === undefined)
		return {
			...IDENTITY,
			origin: [...IDENTITY.origin],
			xAxis: [...IDENTITY.xAxis],
			yAxis: [...IDENTITY.yAxis],
			zAxis: [...IDENTITY.zAxis],
		} as MultipartTransformReport
	if (value instanceof LocalFrameBase) {
		const report = fromLocalFrame(value)
		if (!allFinite(report)) fail(`${label} must be finite`)
		return report
	}
	if (!value || typeof value !== 'object' || Array.isArray(value))
		fail(`${label} must be a frame ({ origin, z, xHint }) or a transform report`)
	if (isReportLike(value)) {
		const report = value as Partial<MultipartTransformReport>
		const origin = parseVector(report.origin ?? [0, 0, 0], `${label} origin`)
		const xAxis = parseVector(report.xAxis, `${label} xAxis`)
		const yAxis = parseVector(report.yAxis, `${label} yAxis`)
		const zAxis = parseVector(report.zAxis, `${label} zAxis`)
		const lengths = [Math.hypot(...xAxis), Math.hypot(...yAxis), Math.hypot(...zAxis)]
		if (lengths.some((length) => !Number.isFinite(length) || Math.abs(length - 1) > 1e-6))
			fail(`${label} axes must be unit vectors`)
		const orthogonal =
			Math.abs(dot(xAxis, yAxis)) <= 1e-6 &&
			Math.abs(dot(xAxis, zAxis)) <= 1e-6 &&
			Math.abs(dot(yAxis, zAxis)) <= 1e-6
		if (!orthogonal) fail(`${label} axes must be orthogonal`)
		const det = dot(xAxis, cross(yAxis, zAxis))
		if (!Number.isFinite(det) || Math.abs(Math.abs(det) - 1) > 1e-6)
			fail(`${label} axes must form an orthonormal basis`)
		return { origin, xAxis, yAxis, zAxis, handedness: det > 0 ? 1 : -1 }
	}
	try {
		return fromLocalFrame(new LocalFrameBase(value as FrameOptions))
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error)
		fail(`${label}: ${message}`)
	}
}

function allFinite(report: MultipartTransformReport): boolean {
	return [report.origin, report.xAxis, report.yAxis, report.zAxis].every((v) =>
		v.every((c) => typeof c === 'number' && Number.isFinite(c))
	)
}

function applyTransform(transform: MultipartTransformReport, point: readonly number[]): V3 {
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

function normalizeMesh(input: unknown, label: string): { vertices: V3[]; triangles: Triangle[] } {
	if (!input || typeof input !== 'object') fail(`${label} must be a mesh`)
	const mesh = input as MeshLikeInput & {
		vectors?: readonly unknown[]
		vertices?: readonly unknown[]
		faces?: readonly unknown[]
	}
	if (!Array.isArray(mesh.faces)) fail(`${label} must have faces`)
	if (mesh.faces.length === 0) fail(`${label} has no faces`)
	const rawVertices = mesh.vectors ?? mesh.vertices
	if (rawVertices !== undefined && !Array.isArray(rawVertices))
		fail(`${label} vertices/vectors must be an array when supplied`)

	const firstFace = mesh.faces[0]
	const indexed =
		Array.isArray(firstFace) &&
		firstFace.length === 3 &&
		firstFace.every((entry) => typeof entry === 'number')
	const triangles: Triangle[] = []
	if (indexed) {
		if (!Array.isArray(rawVertices)) fail(`${label} must have vertices/vectors for indexed faces`)
		const vertices = rawVertices.map((vertex, index) =>
			parseVector(vertex, `${label} vertex ${index}`)
		)
		if (vertices.length === 0) fail(`${label} has no vertices`)
		for (const [faceIndex, rawFace] of mesh.faces.entries()) {
			const face = rawFace as readonly unknown[]
			if (
				!Array.isArray(face) ||
				face.length !== 3 ||
				!face.every(
					(index) =>
						typeof index === 'number' &&
						Number.isInteger(index) &&
						index >= 0 &&
						index < vertices.length
				)
			)
				fail(`${label} face ${faceIndex} has an invalid vertex index`)
			triangles.push([face[0] as number, face[1] as number, face[2] as number])
		}
		return { vertices, triangles }
	}

	// Explicit triangle coordinates (MeshData with faces as coordinate triples).
	const flattened: V3[] = []
	for (const [faceIndex, rawFace] of mesh.faces.entries()) {
		if (!Array.isArray(rawFace) || rawFace.length !== 3)
			fail(`${label} face ${faceIndex} must have three vertices`)
		const base = flattened.length
		for (let corner = 0; corner < 3; corner++)
			flattened.push(parseVector(rawFace[corner], `${label} face ${faceIndex} vertex ${corner}`))
		triangles.push([base, base + 1, base + 2])
	}
	return { vertices: flattened, triangles }
}

function normalizeFormat(options: MultipartExportOptions): MultipartExportFormat {
	const raw = options.format ?? options.mode ?? '3mf'
	if (raw === '3mf' || raw === 'package') return '3mf'
	if (raw === 'separate' || raw === 'files') return 'separate'
	if (raw === 'both') return 'both'
	fail(`format must be "3mf", "separate" or "both" (got ${String(raw)})`)
}

function normalizeUnits(units: string | undefined): 'millimeter' {
	if (units === undefined || units === 'millimeter' || units === 'mm') return 'millimeter'
	fail(`units must be "millimeter" (got ${JSON.stringify(units)})`)
}

function normalizeInput(options: MultipartExportOptions): {
	parts: NormalizedPart[]
	placements: NormalizedPlacement[]
} {
	if (!options || typeof options !== 'object' || Array.isArray(options))
		fail('options must be an object')
	const rawParts = options.parts ?? options.bodies ?? options.definitions
	const rawPlacements = options.placements ?? options.instances
	if (!Array.isArray(rawParts) || rawParts.length === 0) fail('parts must be a non-empty array')
	if (!Array.isArray(rawPlacements) || rawPlacements.length === 0)
		fail('placements must be a non-empty array')

	const partIds = new Set<string>()
	const parts = rawParts.map((raw, index): NormalizedPart => {
		if (!raw || typeof raw !== 'object') fail(`part ${index} must be an object`)
		const part = raw as MultipartPartInput
		const id = part.id === undefined ? `part-${index + 1}` : part.id
		if (typeof id !== 'string' || id.length === 0)
			fail(`part ${index} id must be a non-empty string`)
		if (partIds.has(id)) fail(`duplicate part id "${id}"`)
		partIds.add(id)
		if (part.name !== undefined && typeof part.name !== 'string')
			fail(`part "${id}" name must be a string`)
		const name = part.name ?? id
		if (name.length === 0) fail(`part "${id}" name must not be empty`)
		const geometry = normalizeMesh(part.mesh, `part "${id}" mesh`)
		return {
			id,
			name,
			objectId: index + 1,
			vertices: geometry.vertices,
			triangles: geometry.triangles,
		}
	})

	const placementIds = new Set<string>()
	const byPartId = new Map(parts.map((part) => [part.id, part]))
	const placements = rawPlacements.map((raw, index): NormalizedPlacement => {
		if (!raw || typeof raw !== 'object') fail(`placement ${index} must be an object`)
		const placement = raw as MultipartPlacementInput
		const id = placement.id === undefined ? `placement-${index + 1}` : placement.id
		if (typeof id !== 'string' || id.length === 0)
			fail(`placement ${index} id must be a non-empty string`)
		if (placementIds.has(id)) fail(`duplicate placement id "${id}"`)
		placementIds.add(id)
		if (placement.name !== undefined && typeof placement.name !== 'string')
			fail(`placement "${id}" name must be a string`)
		const partId = placement.partId ?? placement.bodyId ?? placement.definitionId
		if (typeof partId !== 'string' || partId.length === 0)
			fail(`placement "${id}" must reference a part id`)
		const part = byPartId.get(partId)
		if (!part) fail(`placement "${id}" references unresolved part id "${partId}"`)
		const name = placement.name ?? part.name
		if (name.length === 0) fail(`placement "${id}" name must not be empty`)
		return {
			id,
			name,
			partId,
			objectId: part.objectId,
			assembly: resolveMultipartTransform(
				placement.assemblyTransform,
				`placement "${id}" assemblyTransform`
			),
			print: resolveMultipartTransform(
				placement.printTransform,
				`placement "${id}" printTransform`
			),
		}
	})

	return { parts, placements }
}

function xmlEscape(value: string): string {
	return value
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&apos;')
}

function transformXml(transform: MultipartTransformReport): string {
	return [...transform.xAxis, ...transform.yAxis, ...transform.zAxis, ...transform.origin]
		.map((value) => String(value))
		.join(' ')
}

function modelXml(
	parts: readonly NormalizedPart[],
	items: readonly { objectId: number; transform: MultipartTransformReport }[],
	title?: string
): string {
	const lines: string[] = []
	lines.push('<?xml version="1.0" encoding="UTF-8"?>')
	lines.push(
		'<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">'
	)
	if (title) lines.push(`  <metadata name="Title">${xmlEscape(title)}</metadata>`)
	lines.push('  <resources>')
	for (const part of parts) {
		lines.push(
			`    <object id="${part.objectId}" type="model" name="${xmlEscape(part.name)}" partnumber="${xmlEscape(part.id)}">`
		)
		lines.push('      <mesh>')
		lines.push('        <vertices>')
		for (const vertex of part.vertices)
			lines.push(`          <vertex x="${vertex[0]}" y="${vertex[1]}" z="${vertex[2]}"/>`)
		lines.push('        </vertices>')
		lines.push('        <triangles>')
		for (const triangle of part.triangles)
			lines.push(
				`          <triangle v1="${triangle[0]}" v2="${triangle[1]}" v3="${triangle[2]}"/>`
			)
		lines.push('        </triangles>')
		lines.push('      </mesh>')
		lines.push('    </object>')
	}
	lines.push('  </resources>')
	lines.push('  <build>')
	for (const item of items)
		lines.push(
			`    <item objectid="${item.objectId}" transform="${transformXml(item.transform)}"/>`
		)
	lines.push('  </build>')
	lines.push('</model>')
	return `${lines.join('\n')}\n`
}

const CRC_TABLE = (() => {
	const table = new Uint32Array(256)
	for (let index = 0; index < 256; index++) {
		let crc = index
		for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1
		table[index] = crc >>> 0
	}
	return table
})()

function crc32(data: Uint8Array): number {
	let crc = 0xffffffff
	for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8)
	return (crc ^ 0xffffffff) >>> 0
}

function utf8(value: string): Uint8Array {
	return new TextEncoder().encode(value)
}

function concatBytes(chunks: readonly Uint8Array[]): Uint8Array {
	const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0)
	const out = new Uint8Array(total)
	let offset = 0
	for (const chunk of chunks) {
		out.set(chunk, offset)
		offset += chunk.byteLength
	}
	return out
}

/** Minimal OPC ZIP writer using the stored (uncompressed) method. */
function zipStore(entries: readonly { name: string; data: string | Uint8Array }[]): ArrayBuffer {
	const localChunks: Uint8Array[] = []
	const centralChunks: Uint8Array[] = []
	let offset = 0
	for (const entry of entries) {
		const name = utf8(entry.name)
		const data = typeof entry.data === 'string' ? utf8(entry.data) : entry.data
		const crc = crc32(data)
		const local = new Uint8Array(30 + name.length)
		const lv = new DataView(local.buffer)
		lv.setUint32(0, 0x04034b50, true)
		lv.setUint16(4, 20, true)
		lv.setUint16(6, 0x0800, true)
		lv.setUint16(8, 0, true)
		lv.setUint16(10, 0, true)
		lv.setUint16(12, 0x0021, true)
		lv.setUint32(14, crc, true)
		lv.setUint32(18, data.byteLength, true)
		lv.setUint32(22, data.byteLength, true)
		lv.setUint16(26, name.length, true)
		lv.setUint16(28, 0, true)
		local.set(name, 30)
		localChunks.push(local, data)

		const central = new Uint8Array(46 + name.length)
		const cv = new DataView(central.buffer)
		cv.setUint32(0, 0x02014b50, true)
		cv.setUint16(4, 20, true)
		cv.setUint16(6, 20, true)
		cv.setUint16(8, 0x0800, true)
		cv.setUint16(10, 0, true)
		cv.setUint16(12, 0, true)
		cv.setUint16(14, 0x0021, true)
		cv.setUint32(16, crc, true)
		cv.setUint32(20, data.byteLength, true)
		cv.setUint32(24, data.byteLength, true)
		cv.setUint16(28, name.length, true)
		cv.setUint16(30, 0, true)
		cv.setUint16(32, 0, true)
		cv.setUint16(34, 0, true)
		cv.setUint16(36, 0, true)
		cv.setUint32(38, 0, true)
		cv.setUint32(42, offset, true)
		central.set(name, 46)
		centralChunks.push(central)
		offset += local.byteLength + data.byteLength
	}
	const centralDirectory = concatBytes(centralChunks)
	const eocd = new Uint8Array(22)
	const ev = new DataView(eocd.buffer)
	ev.setUint32(0, 0x06054b50, true)
	ev.setUint16(4, 0, true)
	ev.setUint16(6, 0, true)
	ev.setUint16(8, entries.length, true)
	ev.setUint16(10, entries.length, true)
	ev.setUint32(12, centralDirectory.byteLength, true)
	ev.setUint32(16, offset, true)
	ev.setUint16(20, 0, true)
	const output = concatBytes([...localChunks, centralDirectory, eocd])
	const result = new Uint8Array(output.byteLength)
	result.set(output)
	return result.buffer
}

const CONTENT_TYPES =
	'<?xml version="1.0" encoding="UTF-8"?>\n' +
	'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">\n' +
	'  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>\n' +
	'  <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>\n' +
	'  <Default Extension="json" ContentType="application/json"/>\n' +
	'</Types>\n'

const ROOT_RELS =
	'<?xml version="1.0" encoding="UTF-8"?>\n' +
	'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">\n' +
	'  <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>\n' +
	'</Relationships>\n'

function build3mfPackage(
	parts: readonly NormalizedPart[],
	items: readonly { objectId: number; transform: MultipartTransformReport }[],
	manifestJson: string | null,
	title: string
): ArrayBuffer {
	const entries: { name: string; data: string }[] = [
		{ name: '[Content_Types].xml', data: CONTENT_TYPES },
		{ name: '_rels/.rels', data: ROOT_RELS },
		{ name: '3D/3dmodel.model', data: modelXml(parts, items, title) },
	]
	if (manifestJson !== null) entries.push({ name: 'Metadata/placement.json', data: manifestJson })
	return zipStore(entries)
}

function buildManifest(
	parts: readonly NormalizedPart[],
	placements: readonly NormalizedPlacement[],
	fileNames?: readonly string[]
): MultipartPlacementManifest {
	return {
		version: 1,
		units: 'millimeter',
		definitions: parts.map((part) => ({
			id: part.id,
			name: part.name,
			objectId: part.objectId,
			vertexCount: part.vertices.length,
			triangleCount: part.triangles.length,
		})),
		placements: placements.map((placement, index) => ({
			id: placement.id,
			name: placement.name,
			partId: placement.partId,
			objectId: placement.objectId,
			assemblyTransform: placement.assembly,
			printTransform: placement.print,
			...(fileNames ? { fileName: fileNames[index]! } : {}),
		})),
	}
}

function validateManifestName(value: string | undefined): string {
	const name = value ?? 'placement-manifest.json'
	if (typeof name !== 'string' || name.length === 0) fail('manifestName must be a non-empty string')
	if (name === '.' || name === '..' || /[\\/:\0]/.test(name))
		fail(
			`manifestName must be a plain file name without path separators (got ${JSON.stringify(name)})`
		)
	return name
}

function safeFileName(id: string, extension: string, used: Set<string>, index: number): string {
	const base = id.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^[.]+$/, '') || `part-${index + 1}`
	let candidate = `${base}.${extension}`
	let suffix = 1
	while (used.has(candidate)) {
		candidate = `${base}-${++suffix}.${extension}`
	}
	used.add(candidate)
	return candidate
}

function transformedGeometry(
	part: NormalizedPart,
	transform: MultipartTransformReport
): {
	vertices: V3[]
	triangles: Triangle[]
} {
	const vertices = part.vertices.map((vertex) => applyTransform(transform, vertex))
	const triangles = part.triangles.map((triangle) =>
		transform.handedness < 0
			? ([triangle[0], triangle[2], triangle[1]] as Triangle)
			: ([triangle[0], triangle[1], triangle[2]] as Triangle)
	)
	return { vertices, triangles }
}

function serializeStl(vertices: readonly V3[], triangles: readonly Triangle[]): ArrayBuffer {
	const stlTriangles: StlTriangle[] = triangles.map((triangle) => [
		vertices[triangle[0]]!,
		vertices[triangle[1]]!,
		vertices[triangle[2]]!,
	])
	return serializeBinaryStl(stlTriangles)
}

/**
 * Validate and build a multi-part export fully in memory. Every input is
 * validated before any serialization is returned, so duplicate IDs,
 * unresolved part references, invalid meshes or non-finite transforms reject
 * without producing a package or part files.
 */
export function exportMultipart(options: MultipartExportOptions): MultipartExportResult {
	const format = normalizeFormat(options)
	const units = normalizeUnits(options.units)
	const { parts, placements } = normalizeInput(options)
	const partFormat = options.partFormat ?? 'stl'
	if (partFormat !== 'stl' && partFormat !== '3mf')
		fail(`partFormat must be "stl" or "3mf" (got ${String(partFormat)})`)
	const manifestFileName = validateManifestName(options.manifestName)

	const baseManifest = buildManifest(parts, placements)
	const baseManifestJson = `${JSON.stringify(baseManifest, null, 2)}\n`

	let pkg: ArrayBuffer | undefined
	if (format === '3mf' || format === 'both') {
		pkg = build3mfPackage(
			parts,
			placements.map((placement) => ({
				objectId: placement.objectId,
				transform: placement.print,
			})),
			baseManifestJson,
			placements.length > 0 ? placements[0]!.name : 'Multipart export'
		)
	}

	const partFiles: MultipartExportFile[] = []
	let separateManifestJson = baseManifestJson
	let separateManifestFile: MultipartExportFile | undefined
	if (format === 'separate' || format === 'both') {
		const usedNames = new Set<string>()
		const fileNames: string[] = []
		for (const [index, placement] of placements.entries()) {
			const part = parts.find((item) => item.id === placement.partId)!
			const geometry = transformedGeometry(part, placement.print)
			if (partFormat === 'stl') {
				const fileName = safeFileName(placement.id, 'stl', usedNames, index)
				fileNames.push(fileName)
				partFiles.push({
					name: fileName,
					data: serializeStl(geometry.vertices, geometry.triangles),
				})
			} else {
				const fileName = safeFileName(placement.id, '3mf', usedNames, index)
				fileNames.push(fileName)
				const bakedPart: NormalizedPart = {
					id: part.id,
					name: placement.name,
					objectId: 1,
					vertices: geometry.vertices,
					triangles: geometry.triangles,
				}
				partFiles.push({
					name: fileName,
					data: build3mfPackage(
						[bakedPart],
						[{ objectId: 1, transform: IDENTITY }],
						null,
						placement.name
					),
				})
			}
		}
		if (usedNames.has(manifestFileName))
			fail(`manifestName "${manifestFileName}" collides with a part file name`)
		const separateManifest = buildManifest(parts, placements, fileNames)
		separateManifestJson = `${JSON.stringify(separateManifest, null, 2)}\n`
		separateManifestFile = { name: manifestFileName, data: separateManifestJson }
	}

	const manifestFile: MultipartExportFile = separateManifestFile ?? {
		name: manifestFileName,
		data: baseManifestJson,
	}
	const files = separateManifestFile ? [...partFiles, separateManifestFile] : []
	const manifest = separateManifestFile
		? (JSON.parse(separateManifestJson) as MultipartPlacementManifest)
		: baseManifest

	return {
		format,
		units,
		manifest,
		manifestJson: `${JSON.stringify(manifest, null, 2)}\n`,
		manifestFileName,
		...(pkg ? { package: pkg, threeMf: pkg } : {}),
		partFiles,
		separateFiles: partFiles,
		manifestFile,
		files,
	}
}

/** Alias of {@link exportMultipart}. */
export const multipartExport = exportMultipart

/**
 * Build and then write a multipart export through a sink. Validation and full
 * serialization happen before the first sink call, so a failing export never
 * writes a package or part file.
 */
export async function writeMultipartExport(
	options: MultipartExportOptions,
	sink: MultipartExportSink
): Promise<MultipartExportResult> {
	const result = exportMultipart(options)
	if (result.package) {
		if (result.files.some((file) => file.name === 'multipart.3mf'))
			fail('output file name "multipart.3mf" collides with the 3MF package')
		await sink.writeFile('multipart.3mf', result.package)
	}
	for (const file of result.files) await sink.writeFile(file.name, file.data)
	return result
}
