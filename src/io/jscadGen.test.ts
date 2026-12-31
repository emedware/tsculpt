import { describe, expect, it, vi } from 'vitest'
import { type MeshData, type Vector3Data, getHandler, getSupportedExtensions } from './index'
import jscadGen, { normalizeChunks } from './jscadGen'

type Tri = [Vector3Data, Vector3Data, Vector3Data]
const CORNERS: Vector3Data[] = [
	[0, 0, 0],
	[1, 0, 0],
	[1, 1, 0],
	[0, 1, 0],
	[0, 0, 1],
	[1, 0, 1],
	[1, 1, 1],
	[0, 1, 1],
]
const FACES: [number, number, number][] = [
	[0, 2, 1],
	[0, 3, 2],
	[4, 5, 6],
	[4, 6, 7],
	[0, 1, 5],
	[0, 5, 4],
	[2, 3, 7],
	[2, 7, 6],
	[0, 4, 7],
	[0, 7, 3],
	[1, 2, 6],
	[1, 6, 5],
]
function box(scale: Vector3Data, translate: Vector3Data) {
	return {
		vertices: CORNERS.map(
			([x, y, z]) =>
				[
					translate[0] + x * scale[0],
					translate[1] + y * scale[1],
					translate[2] + z * scale[2],
				] as Vector3Data
		),
		faces: FACES,
	}
}
function explicit(mesh: ReturnType<typeof box>): MeshData {
	return { faces: mesh.faces.map((f) => f.map((i) => mesh.vertices[i]) as Tri) }
}
function signedVolume(tris: Tri[]): number {
	let v = 0
	for (const [a, b, c] of tris)
		v +=
			(a[0] * (b[1] * c[2] - b[2] * c[1]) -
				a[1] * (b[0] * c[2] - b[2] * c[0]) +
				a[2] * (b[0] * c[1] - b[1] * c[0])) /
			6
	return v
}
function decodeBinaryStl(data: ArrayBuffer | string): Tri[] {
	expect(data).toBeInstanceOf(ArrayBuffer)
	const buf = data as ArrayBuffer
	const view = new DataView(buf)
	const count = view.getUint32(80, true)
	expect(buf.byteLength).toBe(84 + count * 50)
	const tris: Tri[] = []
	for (let i = 0; i < count; i++) {
		const off = 84 + i * 50
		tris.push(
			[0, 1, 2].map((v) => {
				const o = off + 12 + v * 12
				return [
					view.getFloat32(o, true),
					view.getFloat32(o + 4, true),
					view.getFloat32(o + 8, true),
				] as Vector3Data
			}) as Tri
		)
	}
	return tris
}
function decodeObj(text: string): Tri[] {
	const verts: Vector3Data[] = []
	const tris: Tri[] = []
	for (const line of text.split('\n')) {
		const p = line.trim().split(/\s+/)
		if (p[0] === 'v') verts.push([+p[1], +p[2], +p[3]])
		else if (p[0] === 'f') {
			const idx = p.slice(1).map((tok) => {
				const i = Number.parseInt(tok.split('/')[0], 10)
				expect(i).toBeGreaterThanOrEqual(1)
				expect(i).toBeLessThanOrEqual(verts.length)
				return i - 1
			})
			for (let i = 1; i < idx.length - 1; i++)
				tris.push([verts[idx[0]], verts[idx[i]], verts[idx[i + 1]]])
		}
	}
	return tris
}
const sortedTris = (tris: Tri[]) =>
	tris
		.map((t) => t.map((v) => v.map((n) => Math.round(n * 1000) / 1000).join(',')).join('|'))
		.sort()
function extents(tris: Tri[]) {
	const mins = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY]
	const maxs = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY]
	for (const t of tris)
		for (const v of t)
			for (let i = 0; i < 3; i++) {
				mins[i] = Math.min(mins[i], v[i])
				maxs[i] = Math.max(maxs[i], v[i])
			}
	return { mins, sizes: maxs.map((m, i) => m - mins[i]) }
}

describe('normalizeChunks', () => {
	it('joins text chunks without separators', () => {
		expect(normalizeChunks(['a', 'b', '', 'c'])).toBe('abc')
	})
	it('concatenates ArrayBuffer chunks exactly', () => {
		const out = normalizeChunks([new Uint8Array([1, 2]).buffer, new Uint8Array([3]).buffer])
		expect([...new Uint8Array(out as ArrayBuffer)]).toEqual([1, 2, 3])
	})
	it('respects ArrayBufferView byteOffset/byteLength', () => {
		const backing = new Uint8Array([9, 9, 1, 2, 3, 9])
		const out = normalizeChunks([
			new Uint8Array(backing.buffer, 2, 3),
			new DataView(backing.buffer, 0, 2),
		])
		expect([...new Uint8Array(out as ArrayBuffer)]).toEqual([1, 2, 3, 9, 9])
	})
	it('concatenates mixed binary representations (ArrayBuffer + views)', () => {
		const backing = new Uint8Array([9, 4, 5, 9])
		const out = normalizeChunks([
			new Uint8Array([1, 2]).buffer,
			new Uint8Array(backing.buffer, 1, 2),
			new DataView(new Uint8Array([6]).buffer),
			new Uint8Array([7, 8]),
		])
		expect([...new Uint8Array(out as ArrayBuffer)]).toEqual([1, 2, 4, 5, 6, 7, 8])
	})
	it('rejects mixed chunk types', () => {
		expect(() => normalizeChunks(['a', new ArrayBuffer(1)] as never)).toThrow(/chunk/i)
	})
	it('returns empty string for no chunks', () => {
		expect(normalizeChunks([])).toBe('')
	})
})

describe('export orientation (browser vs CLI source coordinates)', () => {
	it('STL: browser handler preserves translated asymmetric coordinates and outward volume', () => {
		const tris = decodeBinaryStl(getHandler('stl')!.write(box([2, 3, 4], [10, 20, 30])))
		const { mins, sizes } = extents(tris)
		mins.forEach((m, i) => expect(m).toBeCloseTo([10, 20, 30][i]!, 3))
		sizes.forEach((s, i) => expect(s).toBeCloseTo([2, 3, 4][i]!, 3))
		expect(signedVolume(tris)).toBeCloseTo(24, 3)
	})
	it('OBJ: browser handler preserves translated asymmetric coordinates and outward volume', () => {
		const tris = decodeObj(getHandler('obj')!.write(box([2, 3, 4], [10, 20, 30])) as string)
		const { mins, sizes } = extents(tris)
		mins.forEach((m, i) => expect(m).toBeCloseTo([10, 20, 30][i]!, 3))
		sizes.forEach((s, i) => expect(s).toBeCloseTo([2, 3, 4][i]!, 3))
		expect(signedVolume(tris)).toBeCloseTo(24, 3)
	})
})

describe('jscadGen adapter', () => {
	it('passes options then geometry and uses real constructors', () => {
		const serialize = vi.fn(() => ['ok'])
		const handler = jscadGen('stl', serialize as never, (() => []) as never, { binary: true })
		expect(
			handler.write({
				faces: [
					[
						[0, 0, 0],
						[1, 0, 0],
						[0, 1, 0],
					],
				],
			})
		).toBe('ok')
		const [options, geom] = serialize.mock.calls[0] as unknown as [
			unknown,
			{ polygons: { vertices: number[][]; plane?: number[] }[]; transforms: number[] },
		]
		expect(options).toEqual({ binary: true })
		expect(geom.polygons[0].vertices).toEqual([
			[0, 0, 0],
			[1, 0, 0],
			[0, 1, 0],
		])
		expect(geom.polygons[0].plane).toBeUndefined()
		expect(geom.transforms).toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
	})
})

describe('STL export', () => {
	const stl = () => getHandler('stl')!
	it('cube: 80-byte header, count 12, 50-byte records', () => {
		const tris = decodeBinaryStl(stl().write(box([1, 1, 1], [0, 0, 0])))
		expect(tris).toHaveLength(12)
		expect(signedVolume(tris)).toBeCloseTo(1, 5)
	})
	it('asymmetric translated solid preserves source coordinates and positive volume', () => {
		const tris = decodeBinaryStl(stl().write(box([2, 3, 4], [10, 20, 30])))
		const { mins, sizes } = extents(tris)
		mins.forEach((m, i) => expect(m).toBeCloseTo([10, 20, 30][i], 3))
		sizes.forEach((s, i) => expect(s).toBeCloseTo([2, 3, 4][i], 3))
		expect(signedVolume(tris)).toBeCloseTo(24, 3)
	})
	it('indexed and explicit inputs export equivalent geometry', () => {
		const m = box([2, 3, 4], [10, 20, 30])
		expect(sortedTris(decodeBinaryStl(stl().write(m)))).toEqual(
			sortedTris(decodeBinaryStl(stl().write(explicit(m))))
		)
	})
})

describe('OBJ export', () => {
	const obj = () => getHandler('obj')!
	it('cube: valid OBJ text reconstructing the cube', () => {
		const data = obj().write(box([1, 1, 1], [0, 0, 0]))
		expect(typeof data).toBe('string')
		const tris = decodeObj(data as string)
		expect(tris).toHaveLength(12)
		expect(signedVolume(tris)).toBeCloseTo(1, 5)
	})
	it('asymmetric translated solid, both representations, valid references', () => {
		const m = box([2, 3, 4], [10, 20, 30])
		for (const input of [m, explicit(m)]) {
			const tris = decodeObj(obj().write(input) as string)
			const { mins, sizes } = extents(tris)
			mins.forEach((m, i) => expect(m).toBeCloseTo([10, 20, 30][i], 3))
			sizes.forEach((s, i) => expect(s).toBeCloseTo([2, 3, 4][i], 3))
			expect(signedVolume(tris)).toBeCloseTo(24, 3)
		}
		expect(sortedTris(decodeObj(obj().write(m) as string))).toEqual(
			sortedTris(decodeObj(obj().write(explicit(m)) as string))
		)
	})
})

describe('other registered 3D serializers', () => {
	it.each(['amf', 'x3d'])('exports a cube via %s without throwing', (ext) => {
		const h = getHandler(ext)!
		expect(h).toBeTruthy()
		const out = h.write(box([1, 1, 1], [0, 0, 0]))
		expect(typeof out === 'string' ? out.length : out.byteLength).toBeGreaterThan(0)
	})

	it('AMF export writes every triangle with unit-cube coordinates', () => {
		const out = getHandler('amf')!.write(box([1, 1, 1], [0, 0, 0])) as string
		expect(out).toContain('<amf')
		expect(out.match(/<vertex>/g) ?? []).toHaveLength(36) // 12 triangles × 3 corners
		expect(out.match(/<triangle>/g) ?? []).toHaveLength(12)
		const coords = [...out.matchAll(/<(x|y|z)>([^<]+)<\/\1>/g)].map((m) => Number(m[2]))
		expect(coords).toHaveLength(36 * 3)
		expect(new Set(coords)).toEqual(new Set([0, 1]))
	})

	it('X3D export writes an indexed triangle set covering the unit cube', () => {
		const out = getHandler('x3d')!.write(box([1, 1, 1], [0, 0, 0])) as string
		expect(out).toContain('<X3D')
		expect(out).toContain('<IndexedTriangleSet')
		const index =
			out
				.match(/index="([^"]*)"/)?.[1]
				.split(' ')
				.map(Number) ?? []
		expect(index).toHaveLength(36) // 12 triangles × 3 indices
		const points =
			out
				.match(/point="([^"]*)"/)?.[1]
				.split(' ')
				.map(Number) ?? []
		expect(points).toHaveLength(24) // 8 vertices × xyz
		expect(new Set(points)).toEqual(new Set([0, 1]))
		expect(new Set(index)).toEqual(new Set([0, 1, 2, 3, 4, 5, 6, 7]))
	})

	it('registers exactly the six JSCAD format handlers plus 3mf', () => {
		expect(getSupportedExtensions().sort()).toEqual([
			'3mf',
			'amf',
			'dxf',
			'obj',
			'stl',
			'svg',
			'x3d',
		])
	})

	it('exports and reads a cube via the 3mf handler', () => {
		const handler = getHandler('3mf')!
		const data = handler.write(box([2, 3, 4], [10, 20, 30]))
		expect(data).toBeInstanceOf(ArrayBuffer)
		const readback = handler.read(data)
		expect(readback.faces).toHaveLength(12)
		expect(readback.vertices).toHaveLength(8)
		const xs = (readback.vertices ?? []).map((vertex) => (vertex as number[])[0])
		expect(Math.min(...xs)).toBeCloseTo(10, 5)
		expect(Math.max(...xs)).toBeCloseTo(12, 5)
	})

	it('writes coordinate-only MeshData faces via the 3mf handler', () => {
		const handler = getHandler('3mf')!
		const data = handler.write({
			faces: [
				[
					[0, 0, 0],
					[1, 0, 0],
					[0, 1, 0],
				],
			],
		})
		expect(data).toBeInstanceOf(ArrayBuffer)
		const readback = handler.read(data)
		expect(readback.vertices).toEqual([
			[0, 0, 0],
			[1, 0, 0],
			[0, 1, 0],
		])
		expect(readback.faces).toEqual([[0, 1, 2]])
	})
})
