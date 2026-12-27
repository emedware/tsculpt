import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { textContourBase } from '../core/text'
import { MeshBase, v3 } from '../core/types'
import { bounds } from './helpers'

const dir = mkdtempSync(join(tmpdir(), 'feature-demos-'))
beforeAll(() => {
	// Test the actual CLI bundle, including its import rewriting and WASM registration.
	execFileSync(process.execPath, ['build-cli.js'])
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

function compile(file: string, name: string, params: Record<string, unknown> = {}) {
	const output = join(dir, `${file}-${name}.stl`)
	rmSync(output, { force: true })
	execFileSync(process.execPath, [
		'bin/tsculpt.cjs',
		'compile',
		`example/features/${file}.sculpt.ts`,
		...(name === 'default' ? [] : ['--export', name]),
		'--params',
		JSON.stringify(params),
		'-o',
		output,
	])
	const bytes = readFileSync(output)
	const count = bytes.readUInt32LE(80)
	expect(count).toBeGreaterThan(0)
	expect(bytes.length).toBe(84 + count * 50)
	const point = (offset: number) =>
		v3(bytes.readFloatLE(offset), bytes.readFloatLE(offset + 4), bytes.readFloatLE(offset + 8))
	return new MeshBase(
		Array.from({ length: count }, (_, i) => {
			const start = 84 + 50 * i + 12
			return [point(start), point(start + 12), point(start + 24)] as const
		})
	)
}

const variants = [
	[
		'fillet-chamfer',
		'default',
		{ 'Edge size': 0, 'Arc segments': 2 },
		{ 'Edge size': 4, 'Arc segments': 10 },
	],
	['fillet-chamfer', 'narrow', { Bevel: 0 }, { Bevel: 5 }],
	['shell', 'default', { Wall: 1 }, { Wall: 4 }],
	['shell', 'complete', { Wall: 1 }, { Wall: 4 }],
	[
		'loft',
		'default',
		{ 'Top width': 4, 'Tilt (degrees)': -10 },
		{ 'Top width': 12, 'Tilt (degrees)': 10 },
	],
	[
		'loft',
		'openEnds',
		{ 'Top width': 4, 'Tilt (degrees)': -10 },
		{ 'Top width': 12, 'Tilt (degrees)': 10 },
	],
	[
		'text',
		'default',
		{ 'Em size': 12, Depth: 1, Alignment: 'left' },
		{ 'Em size': 32, Depth: 6, Alignment: 'right' },
	],
	['text', 'letterB', { Depth: 1 }, { Depth: 6 }],
] as const

it.each(variants)('compiles %s#%s with defaults and range limits', (file, name, min, max) => {
	const [standard, low, high] = [undefined, min, max].map((params) => compile(file, name, params))
	for (const mesh of [standard, low, high]) {
		const stats = mesh.analyze()
		expect(stats.boundaryEdges).toBe(name === 'openEnds' ? 8 : 0)
		expect(stats.nonManifoldEdges).toBe(0)
		if (name !== 'openEnds') expect(stats.printability).toBe('printable')
	}
	if (file === 'fillet-chamfer') {
		if (name === 'narrow') {
			const clamped = compile(file, name, { Bevel: 2 })
			expect(high.faces).toEqual(clamped.faces)
			expect(high.vectors).toEqual(clamped.vectors)
		} else {
			expect(low.faces).toHaveLength(36)
			expect(high.faces.length).toBeGreaterThan(
				compile(file, name, { 'Edge size': 4, 'Arc segments': 2 }).faces.length
			)
		}
	}
	if (file === 'shell') {
		for (const [mesh, wall] of [
			[low, 1],
			[high, 4],
		] as const) {
			const b = bounds(mesh)
			expect(b.maxX - b.minX).toBeCloseTo(30, 2)
			expect(b.maxY - b.minY).toBeCloseTo(20, 2)
			expect(b.maxZ - b.minZ).toBeCloseTo(name === 'complete' ? 16 : 8, 2)
			for (const side of [-1, 1])
				expect(mesh.vectors.some((v) => Math.abs(v.x - side * (15 - wall)) < 0.001)).toBe(true)
		}
	}
	if (file === 'loft') {
		const straight = compile(file, name, { 'Top width': 10, 'Tilt (degrees)': 0 })
		if (name === 'default') expect(straight.analyze().volume).toBeCloseTo(400)
		else {
			// Each of the two end squares has four unpaired edges.
			for (const z of [0, 4]) {
				const ring = straight.vectors.filter((v) => v.z === z)
				expect(ring).toHaveLength(4)
			}
		}
	}
	if (file === 'text') {
		expect(bounds(low).maxZ).toBeCloseTo(1, 2)
		expect(bounds(high).maxZ).toBeCloseTo(6, 2)
		if (name === 'default') {
			for (const mesh of [standard, low, high]) checkCounters(mesh)
			const width = (m: MeshBase) => bounds(m).maxX - bounds(m).minX
			expect(width(high) / width(low)).toBeCloseTo(32 / 12, 2)
			const left = compile(file, name, { Alignment: 'left' })
			const right = compile(file, name, { Alignment: 'right' })
			checkCounters(left)
			checkCounters(right)
			expect(width(left)).toBeCloseTo(width(right), 2)
			expect(bounds(left).minX).toBeGreaterThan(0)
			expect(bounds(right).maxX).toBeLessThan(0)
			expect(bounds(standard).minX).toBeCloseTo((bounds(left).minX + bounds(right).minX) / 2, 2)
		}
	}
})

it('preserves both B counters and the O counter before extrusion', async () => {
	const font = readFileSync('src/core/fixtures/LiberationSansNarrow-subset.ttf')
	expect(readFileSync('example/features/font.mjs', 'utf8')).toContain(font.toString('base64'))
	const letters = await textContourBase('BO', { font: Uint8Array.from(font), size: 20 })
	expect([...letters].map((shape) => shape.holes.length).sort()).toEqual([1, 2])
})

function checkCounters(mesh: MeshBase) {
	// Euler characteristic for two closed components with three handles.
	const stats = mesh.analyze()
	expect(stats.boundaryEdges).toBe(0)
	expect(stats.nonManifoldEdges).toBe(0)
	expect(stats.isConsistentOrientation).toBe(true)
	expect(mesh.vectors.length - mesh.faces.length / 2).toBe(-2)

	// The mesh is two disconnected closed components: B (left) with two
	// counters and O (right) with one.
	const vertices = mesh.vectors
	const parent = vertices.map((_, i) => i)
	const find = (start: number): number => {
		let root = start
		while (parent[root] !== root) root = parent[root]
		let node = start
		while (parent[node] !== root) {
			const next = parent[node]
			parent[node] = root
			node = next
		}
		return root
	}
	const union = (a: number, b: number) => {
		const ra = find(a)
		const rb = find(b)
		if (ra !== rb) parent[rb] = ra
	}
	for (const face of mesh.faces) {
		union(face[0], face[1])
		union(face[1], face[2])
	}
	const componentData = new Map<number, { faces: number; minX: number }>()
	for (const face of mesh.faces) {
		const root = find(face[0])
		const entry = componentData.get(root) ?? { faces: 0, minX: Number.POSITIVE_INFINITY }
		entry.faces++
		for (const index of face) {
			entry.minX = Math.min(entry.minX, vertices[index].x)
		}
		componentData.set(root, entry)
	}
	expect(componentData.size).toBe(2)
	const vertexCountByComponent = new Map<number, number>()
	for (let i = 0; i < vertices.length; i++) {
		const root = find(i)
		vertexCountByComponent.set(root, (vertexCountByComponent.get(root) ?? 0) + 1)
	}
	const components = [...componentData.entries()]
		.map(([root, data]) => ({
			minX: data.minX,
			genus: (2 - (vertexCountByComponent.get(root)! - data.faces / 2)) / 2,
		}))
		.sort((a, b) => a.minX - b.minX)
	expect(components.map((component) => component.genus)).toEqual([2, 1])
}
