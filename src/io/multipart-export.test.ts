import { describe, expect, it } from 'vitest'
import { box } from '../core/geometries'
import { type LocalFrameBase, frameBase } from '../core/local-coordinate-frames'
import { resolveComputable } from '../core/ts/async'
import { v3 } from '../core/types/builders'
import type { AMesh } from '../core/types/mesh'
import { exportMultipart, writeMultipartExport } from './multipart-export'
import { readMultipart3mf, transformMultipartPoint } from './multipart-reader'

type V3 = [number, number, number]

async function boxMesh(center: V3 = [0, 0, 0], radius: V3 = [2, 3, 4]): Promise<AMesh> {
	return (await resolveComputable(
		box({
			center: v3(center[0], center[1], center[2]),
			radius: v3(radius[0], radius[1], radius[2]),
		})
	)) as AMesh
}

function frameParts(frame: LocalFrameBase): {
	xAxis: V3
	yAxis: V3
	zAxis: V3
	origin: V3
} {
	return {
		xAxis: [frame.xAxis[0], frame.xAxis[1], frame.xAxis[2]],
		yAxis: [frame.yAxis[0], frame.yAxis[1], frame.yAxis[2]],
		zAxis: [frame.zAxis[0], frame.zAxis[1], frame.zAxis[2]],
		origin: [frame.origin[0], frame.origin[1], frame.origin[2]],
	}
}

/** Independent stored-ZIP reader: parses central directory instead of trusting the writer. */
function independentUnzip(buffer: ArrayBuffer): Map<string, Uint8Array> {
	const bytes = new Uint8Array(buffer)
	const view = new DataView(buffer)
	let eocd = bytes.length - 22
	while (eocd >= 0 && view.getUint32(eocd, true) !== 0x06054b50) eocd--
	expect(eocd).toBeGreaterThanOrEqual(0)
	const count = view.getUint16(eocd + 10, true)
	let offset = view.getUint32(eocd + 16, true)
	const entries = new Map<string, Uint8Array>()
	const decoder = new TextDecoder()
	for (let index = 0; index < count; index++) {
		expect(view.getUint32(offset, true)).toBe(0x02014b50)
		expect(view.getUint16(offset + 10, true)).toBe(0)
		const size = view.getUint32(offset + 20, true)
		const nameLength = view.getUint16(offset + 28, true)
		const extraLength = view.getUint16(offset + 30, true)
		const commentLength = view.getUint16(offset + 32, true)
		const localOffset = view.getUint32(offset + 42, true)
		const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength))
		expect(view.getUint32(localOffset, true)).toBe(0x04034b50)
		const localName = view.getUint16(localOffset + 26, true)
		const localExtra = view.getUint16(localOffset + 28, true)
		const dataStart = localOffset + 30 + localName + localExtra
		entries.set(name, bytes.subarray(dataStart, dataStart + size))
		offset += 46 + nameLength + extraLength + commentLength
	}
	return entries
}

function parseTransform(value: string): {
	xAxis: V3
	yAxis: V3
	zAxis: V3
	origin: V3
} {
	const n = value.split(/\s+/).map(Number)
	expect(n).toHaveLength(12)
	return {
		xAxis: [n[0]!, n[1]!, n[2]!],
		yAxis: [n[3]!, n[4]!, n[5]!],
		zAxis: [n[6]!, n[7]!, n[8]!],
		origin: [n[9]!, n[10]!, n[11]!],
	}
}

function apply(
	transform: { xAxis: V3; yAxis: V3; zAxis: V3; origin: V3 },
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

function decodeStl(buffer: ArrayBuffer): V3[][] {
	const view = new DataView(buffer)
	const count = view.getUint32(80, true)
	const triangles: V3[][] = []
	for (let index = 0; index < count; index++) {
		const base = 84 + index * 50 + 12
		const vertices: V3[] = []
		for (let corner = 0; corner < 3; corner++) {
			const offset = base + corner * 12
			vertices.push([
				view.getFloat32(offset, true),
				view.getFloat32(offset + 4, true),
				view.getFloat32(offset + 8, true),
			])
		}
		triangles.push(vertices)
	}
	return triangles
}

function samePoint(a: readonly number[], b: readonly number[]): void {
	expect(a[0]).toBeCloseTo(b[0]!, 5)
	expect(a[1]).toBeCloseTo(b[1]!, 5)
	expect(a[2]).toBeCloseTo(b[2]!, 5)
}

function sourceVertices(mesh: AMesh): V3[] {
	return mesh.vectors.map((v) => [v[0], v[1], v[2]] as V3)
}

function translate(origin: V3, z?: V3, xHint?: V3) {
	return frameBase({ origin, ...(z ? { z } : {}), ...(xHint ? { xHint } : {}) })
}

describe('multi-part export', () => {
	it('exports two instances of one named body and a second part to 3MF with manifest', async () => {
		const body = await boxMesh()
		const second = await boxMesh([10, 0, 0], [1, 1, 5])
		const bodyVertices = sourceVertices(body)
		const secondVertices = sourceVertices(second)
		const assemblyLeft = translate([-10, 0, 0])
		const printLeft = translate([-10, 0, 2], [0, 1, 0], [1, 0, 0])
		const assemblyRight = translate([10, 0, 0])
		const printRight = translate([10, 0, 2])
		const assemblySecond = translate([0, 20, 0])
		const printSecond = translate([0, 20, 4], [0, 0, -1], [0, 1, 0])

		const result = exportMultipart({
			parts: [
				{ id: 'bracket', name: 'Bracket body', mesh: body },
				{ id: 'spacer', name: 'Spacer body', mesh: second },
			],
			placements: [
				{
					id: 'bracket-left',
					name: 'Bracket left',
					partId: 'bracket',
					assemblyTransform: assemblyLeft,
					printTransform: printLeft,
				},
				{
					id: 'bracket-right',
					name: 'Bracket right',
					partId: 'bracket',
					assemblyTransform: assemblyRight,
					printTransform: printRight,
				},
				{
					id: 'spacer',
					partId: 'spacer',
					assemblyTransform: assemblySecond,
					printTransform: printSecond,
				},
			],
			format: '3mf',
		})

		expect(result.format).toBe('3mf')
		expect(result.units).toBe('millimeter')
		expect(result.manifest.definitions).toHaveLength(2)
		expect(result.manifest.placements).toHaveLength(3)
		expect(result.manifest.definitions.map((d) => d.name)).toEqual(['Bracket body', 'Spacer body'])
		expect(result.manifest.definitions.map((d) => d.objectId)).toEqual([1, 2])
		expect(result.manifest.placements.map((p) => p.partId)).toEqual([
			'bracket',
			'bracket',
			'spacer',
		])
		expect(result.manifest.placements.map((p) => p.objectId)).toEqual([1, 1, 2])
		expect(result.manifest.placements[2]!.name).toBe('Spacer body')
		expect(result.package).toBeDefined()
		const entries = independentUnzip(result.package!)
		expect([...entries.keys()].sort()).toEqual([
			'3D/3dmodel.model',
			'Metadata/placement.json',
			'[Content_Types].xml',
			'_rels/.rels',
		])
		const xml = new TextDecoder().decode(entries.get('3D/3dmodel.model')!)
		expect(xml).toContain('unit="millimeter"')
		expect(xml.match(/<object\b/g)).toHaveLength(2)
		expect(xml.match(/<item\b/g)).toHaveLength(3)

		// Independent manifest readback preserves names, units, instances and both transforms.
		const manifest = JSON.parse(new TextDecoder().decode(entries.get('Metadata/placement.json')!))
		expect(manifest).toEqual(result.manifest)
		expect(manifest.units).toBe('millimeter')
		expect(manifest.placements).toHaveLength(3)
		expect(manifest.placements[0].assemblyTransform.origin).toEqual([-10, 0, 0])
		expect(manifest.placements[0].printTransform.zAxis).toEqual([0, 1, 0])

		// Independent 3MF readback: definitions, build items and transforms.
		const objectBlocks = [...xml.matchAll(/<object\b([^>]*)>([\s\S]*?)<\/object>/g)]
		expect(objectBlocks).toHaveLength(2)
		const definitionVertices: V3[][] = []
		const definitionNames: string[] = []
		for (const block of objectBlocks) {
			const attrs = block[1]!
			definitionNames.push(/name="([^"]*)"/.exec(attrs)![1]!)
			const vertices: V3[] = []
			for (const match of block[2]!.matchAll(/<vertex\b([^>]*)\/>/g)) {
				const a = match[1]!
				const x = Number(/x="([^"]*)"/.exec(a)![1])
				const y = Number(/y="([^"]*)"/.exec(a)![1])
				const z = Number(/z="([^"]*)"/.exec(a)![1])
				vertices.push([x, y, z])
			}
			definitionVertices.push(vertices)
		}
		expect(definitionNames).toEqual(['Bracket body', 'Spacer body'])
		// Definitions are stored in part-local coordinates.
		samePoint(definitionVertices[0]![0]!, bodyVertices[0]!)
		samePoint(definitionVertices[1]![0]!, secondVertices[0]!)

		const itemBlocks = [...xml.matchAll(/<item\b([^>]*)\/>/g)]
		const buildItems = itemBlocks.map((match) => {
			const attrs = match[1]!
			const objectId = Number(/objectid="([^"]*)"/.exec(attrs)![1])
			const transform = parseTransform(/transform="([^"]*)"/.exec(attrs)![1]!)
			return { objectId, transform }
		})
		expect(buildItems.map((item) => item.objectId)).toEqual([1, 1, 2])
		// Build items carry print transforms; compare each transformed part with its source.
		const printFrames = [printLeft, printRight, printSecond]
		const sources = [bodyVertices, bodyVertices, secondVertices]
		for (let index = 0; index < buildItems.length; index++) {
			const source = sources[index]!
			const transformed = source.map((point) => apply(buildItems[index]!.transform, point))
			const expected = source.map((point) => {
				const frame = printFrames[index]!
				return apply(frameParts(frame), point)
			})
			for (let vertex = 0; vertex < source.length; vertex++)
				samePoint(transformed[vertex]!, expected[vertex]!)
		}

		// Assembly reconstruction using the manifest transforms.
		const assemblyFrames = [assemblyLeft, assemblyRight, assemblySecond]
		for (let index = 0; index < manifest.placements.length; index++) {
			const placement = manifest.placements[index]!
			const source = sources[index]!
			const frame = assemblyFrames[index]!
			for (const point of source) {
				const transformed = transformMultipartPoint(placement.assemblyTransform, point)
				samePoint(transformed, apply(frameParts(frame), point))
			}
		}

		// Public independent reader agrees with the test reader.
		const readback = readMultipart3mf(result.package!)
		expect(readback.units).toBe('millimeter')
		expect(readback.objects).toHaveLength(2)
		expect(readback.buildItems).toHaveLength(3)
		expect(readback.manifest).toEqual(result.manifest)
		expect(readback.objects.map((object) => object.partId)).toEqual(['bracket', 'spacer'])
	})

	it('writes separate part files in print coordinates with the same placement manifest', async () => {
		const body = await boxMesh()
		const second = await boxMesh([6, 0, 0], [1, 1, 1])
		const bodyVertices = sourceVertices(body)
		const secondVertices = sourceVertices(second)
		const printLeft = translate([-8, 0, 1], [0, 0, 1])
		const printRight = translate([8, 0, 1], [0, 0, 1])
		const printSecond = translate([0, 9, 2], [0, 1, 0], [1, 0, 0])
		const options = {
			parts: [
				{ id: 'bracket', name: 'Bracket body', mesh: body },
				{ id: 'spacer', name: 'Spacer body', mesh: second },
			],
			placements: [
				{ id: 'bracket-left', partId: 'bracket', printTransform: printLeft },
				{ id: 'bracket-right', partId: 'bracket', printTransform: printRight },
				{ id: 'spacer', partId: 'spacer', printTransform: printSecond },
			],
		} as const
		const threeMf = exportMultipart({ ...options, format: '3mf' })
		const separate = exportMultipart({ ...options, format: 'separate' })

		expect(separate.package).toBeUndefined()
		expect(separate.partFiles).toHaveLength(3)
		expect(separate.files).toHaveLength(4)
		expect(separate.files.at(-1)).toBe(separate.manifestFile)
		expect(separate.manifestFile.name).toBe('placement-manifest.json')
		const manifest = JSON.parse(separate.manifestFile.data as string)
		expect(manifest.units).toBe('millimeter')
		expect(manifest.definitions).toHaveLength(2)
		expect(manifest.placements).toHaveLength(3)
		expect(manifest.placements.map((p: { fileName: string }) => p.fileName)).toEqual([
			'bracket-left.stl',
			'bracket-right.stl',
			'spacer.stl',
		])
		expect(manifest.placements.map((p: { partId: string }) => p.partId)).toEqual([
			'bracket',
			'bracket',
			'spacer',
		])
		const frames = [printLeft, printRight, printSecond]
		const sources = [bodyVertices, bodyVertices, secondVertices]
		for (const [index, file] of separate.partFiles.entries()) {
			const triangles = decodeStl(file.data as ArrayBuffer)
			expect(triangles.length).toBeGreaterThan(0)
			const flat = triangles.flat()
			const frame = frames[index]!
			const expected = sources[index]!.map((point) => apply(frameParts(frame), point))
			const canon = (points: readonly V3[]) =>
				[...new Set(points.map((point) => point.map((value) => value.toFixed(4)).join(',')))].sort()
			expect(canon(flat)).toEqual(canon(expected))
		}
		// The companion manifest carries both coordinate sets, identical to the 3MF manifest core.
		expect(separate.manifest.definitions).toEqual(threeMf.manifest.definitions)
		for (let index = 0; index < separate.manifest.placements.length; index++) {
			const a = separate.manifest.placements[index]!
			const b = threeMf.manifest.placements[index]!
			expect(a.id).toBe(b.id)
			expect(a.name).toBe(b.name)
			expect(a.partId).toBe(b.partId)
			expect(a.assemblyTransform).toEqual(b.assemblyTransform)
			expect(a.printTransform).toEqual(b.printTransform)
		}
	})

	it('accepts coordinate-only MeshData faces without a vertices array', async () => {
		const result = exportMultipart({
			parts: [
				{
					id: 'triangle',
					name: 'Triangle',
					mesh: {
						faces: [
							[
								[0, 0, 0],
								[1, 0, 0],
								[0, 1, 0],
							],
						],
					},
				},
			],
			placements: [{ id: 'triangle', partId: 'triangle' }],
			format: '3mf',
		})
		expect(result.manifest.definitions[0]).toMatchObject({
			vertexCount: 3,
			triangleCount: 1,
		})
		const readback = readMultipart3mf(result.package!)
		expect(readback.objects).toHaveLength(1)
		expect(readback.objects[0]!.vertices).toEqual([
			[0, 0, 0],
			[1, 0, 0],
			[0, 1, 0],
		])
		expect(readback.objects[0]!.triangles).toEqual([[0, 1, 2]])
	})

	it('rejects manifest names that escape the output directory or collide with part files', async () => {
		const body = await boxMesh()
		const base = {
			parts: [{ id: 'body', name: 'Body', mesh: body }],
			placements: [{ id: 'p', partId: 'body' }],
			format: 'separate' as const,
		}
		for (const manifestName of ['../escape.json', 'nested/manifest.json', '/abs.json', '..']) {
			expect(() => exportMultipart({ ...base, manifestName })).toThrow(/manifestName/)
		}
		expect(() => exportMultipart({ ...base, manifestName: 'p.stl' })).toThrow(/collides/)
		const writes: string[] = []
		await expect(
			writeMultipartExport(
				{ ...base, manifestName: '../escape.json' },
				{
					writeFile: async (name: string) => {
						writes.push(name)
					},
				}
			)
		).rejects.toThrow(/manifestName/)
		expect(writes).toEqual([])
		await expect(
			writeMultipartExport(
				{ ...base, manifestName: 'p.stl' },
				{
					writeFile: async (name: string) => {
						writes.push(name)
					},
				}
			)
		).rejects.toThrow(/collides/)
		expect(writes).toEqual([])
	})

	it('rejects manifestName colliding with the multipart.3mf package before writing both outputs', async () => {
		const body = await boxMesh()
		const writes: string[] = []
		await expect(
			writeMultipartExport(
				{
					parts: [{ id: 'body', name: 'Body', mesh: body }],
					placements: [{ id: 'p', partId: 'body' }],
					format: 'both',
					manifestName: 'multipart.3mf',
				},
				{
					writeFile: async (name: string) => {
						writes.push(name)
					},
				}
			)
		).rejects.toThrow(/collides/)
		expect(writes).toEqual([])
	})

	it('writes both formats through a sink and preserves single-mesh writers', async () => {
		const body = await boxMesh()
		const result = exportMultipart({
			parts: [{ id: 'mesh', name: 'Mesh', mesh: body }],
			placements: [{ id: 'mesh', partId: 'mesh' }],
			format: 'both',
			partFormat: '3mf',
		})
		expect(result.package).toBeDefined()
		expect(result.partFiles).toHaveLength(1)
		expect(result.partFiles[0]!.name).toBe('mesh.3mf')
		const written: string[] = []
		const sink = {
			writeFile: async (name: string) => {
				written.push(name)
			},
		}
		await writeMultipartExport(
			{
				parts: [{ id: 'mesh', name: 'Mesh', mesh: body }],
				placements: [{ id: 'mesh', partId: 'mesh' }],
				format: 'both',
				partFormat: '3mf',
			},
			sink
		)
		expect(written).toEqual(['multipart.3mf', 'mesh.3mf', 'placement-manifest.json'])
	})
})

describe('invalid or unresolved multipart inputs', () => {
	it('rejects duplicate part ids before writing', async () => {
		const body = await boxMesh()
		expect(() =>
			exportMultipart({
				parts: [
					{ id: 'body', name: 'Body', mesh: body },
					{ id: 'body', name: 'Other', mesh: body },
				],
				placements: [{ id: 'one', partId: 'body' }],
			})
		).toThrow(/duplicate part id/)
	})

	it('rejects duplicate placement ids before writing', async () => {
		const body = await boxMesh()
		expect(() =>
			exportMultipart({
				parts: [{ id: 'body', name: 'Body', mesh: body }],
				placements: [
					{ id: 'instance', partId: 'body' },
					{ id: 'instance', partId: 'body' },
				],
			})
		).toThrow(/duplicate placement id/)
	})

	it('rejects unresolved part references before writing', async () => {
		const body = await boxMesh()
		expect(() =>
			exportMultipart({
				parts: [{ id: 'body', name: 'Body', mesh: body }],
				placements: [{ id: 'one', partId: 'missing' }],
			})
		).toThrow(/unresolved part id/)
	})

	it('rejects nonfinite transforms before any package or part file is written', async () => {
		const body = await boxMesh()
		const badTransforms = [
			{ origin: [Number.NaN, 0, 0] },
			{ z: [0, 0, Number.POSITIVE_INFINITY] },
			{
				origin: [0, 0, 0],
				xAxis: [1, 0, 0],
				yAxis: [0, 1, 0],
				zAxis: [0, 0, Number.NaN],
				handedness: 1,
			},
		] as const
		for (const transform of badTransforms) {
			const writes: string[] = []
			await expect(
				writeMultipartExport(
					{
						parts: [{ id: 'body', name: 'Body', mesh: body }],
						placements: [
							{
								id: 'instance',
								partId: 'body',
								printTransform: transform as never,
							},
						],
						format: 'both',
					},
					{
						writeFile: async (name: string) => {
							writes.push(name)
						},
					}
				)
			).rejects.toThrow(/finite/)
			expect(writes).toEqual([])
		}
	})
})
