/// <reference types="node" />
import { execFileSync, spawnSync } from 'node:child_process'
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

function compileResult(file: string, name: string, params: Record<string, unknown> = {}) {
	const output = join(dir, `${file}-${name}.stl`)
	rmSync(output, { force: true })
	const result = spawnSync(
		process.execPath,
		[
			'bin/tsculpt.cjs',
			'compile',
			`example/features/${file}.sculpt.ts`,
			...(name === 'default' ? [] : ['--export', name]),
			'--params',
			JSON.stringify(params),
			'-o',
			output,
		],
		{ encoding: 'utf8' }
	)
	if (result.error || result.status !== 0) {
		throw new Error(`compile ${file}#${name} failed: ${result.error?.message ?? result.stderr}`)
	}
	const bytes = readFileSync(output)
	const count = bytes.readUInt32LE(80)
	expect(count).toBeGreaterThan(0)
	expect(bytes.length).toBe(84 + count * 50)
	const point = (offset: number) =>
		v3(bytes.readFloatLE(offset), bytes.readFloatLE(offset + 4), bytes.readFloatLE(offset + 8))
	return {
		mesh: new MeshBase(
			Array.from({ length: count }, (_, i) => {
				const start = 84 + 50 * i + 12
				return [point(start), point(start + 12), point(start + 24)] as const
			})
		),
		stderr: result.stderr ?? '',
	}
}

function compile(file: string, name: string, params: Record<string, unknown> = {}) {
	return compileResult(file, name, params).mesh
}

const variants = [
	[
		'projection',
		'default',
		{ Height: 2, 'Tilt (degrees)': 0, Thickness: 1 },
		{ Height: 10, 'Tilt (degrees)': 60, Thickness: 5 },
	],
	['projection', 'bracket', { Height: 2 }, { Height: 10 }],
	['repair', 'default', { Rise: 1 }, { Rise: 8 }],
	['repair', 'seam', { Length: 12 }, { Length: 30 }],
	[
		'mesh-resolution',
		'default',
		{ 'Subdivide iterations': 0, 'Target triangles': 4 },
		{ 'Subdivide iterations': 2, 'Target triangles': 192 },
	],
	['mesh-resolution', 'refined', { 'Subdivide iterations': 0 }, { 'Subdivide iterations': 2 }],
	[
		'mesh-resolution',
		'simplified',
		{ 'Subdivide iterations': 0, 'Target triangles': 4 },
		{ 'Subdivide iterations': 2, 'Target triangles': 192 },
	],
	[
		'mesh-resolution',
		'openBox',
		{ 'Subdivide iterations': 0, 'Target triangles': 4 },
		{ 'Subdivide iterations': 2, 'Target triangles': 192 },
	],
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
		const open = name === 'openEnds' || (file === 'mesh-resolution' && name === 'openBox')
		if (name === 'openEnds') expect(stats.boundaryEdges).toBe(8)
		else if (open) expect(stats.boundaryEdges).toBeGreaterThan(0)
		else expect(stats.boundaryEdges).toBe(0)
		expect(stats.nonManifoldEdges).toBe(0)
		if (!open) expect(stats.printability).toBe('printable')
	}
	if (file === 'projection') {
		for (const [mesh, height, tilt, thickness] of [
			[standard, 6, 30, 2],
			[low, 2, 0, 1],
			[high, 10, 60, 5],
		] as const) {
			const angle = name === 'bracket' ? 0 : (tilt * Math.PI) / 180
			const depth = name === 'bracket' ? height : thickness
			const b = bounds(mesh)
			expect(b.maxZ - b.minZ).toBeCloseTo(depth, 2)
			if (name === 'bracket') {
				expect(b.minZ).toBeCloseTo(0, 2)
				expect(b.maxZ).toBeCloseTo(height, 2)
			} else {
				// The plate is centered on Z = 0, half the thickness on each side.
				expect(b.minZ).toBeCloseTo(-thickness / 2, 2)
				expect(b.maxZ).toBeCloseTo(thickness / 2, 2)
			}
			expect(b.maxX - b.minX).toBeCloseTo(30, 2)
			// The projected contour union rounds the inclined boundary by ~0.004 mm.
			expect(b.maxY - b.minY).toBeCloseTo(24 * Math.cos(angle) + height * Math.sin(angle), 1)
			// Projected L area plus the strip swept by the full-width edge.
			const footprint = (30 * 8 + 16 * 8) * Math.cos(angle) + 30 * height * Math.sin(angle)
			// Contour union and float32 STL rounding leave ~0.03% of footprint.
			expect(Math.abs(mesh.analyze().volume / depth - footprint)).toBeLessThan(footprint * 0.002)
		}
	}
	if (file === 'repair') {
		const counts =
			name === 'seam'
				? {
						default: /edges duplicated: 0/,
						optIn: /edges duplicated: 1/,
						optInIssue: '1 shared edge(s) duplicated',
					}
				: {
						default: /non-planar holes filled: 0/,
						optIn: /non-planar holes filled: 1/,
						optInIssue: '1 non-planar holes filled',
					}
		for (const Mode of ['Original', 'Default'] as const) {
			const { mesh: damaged, stderr } = compileResult(file, name, { Mode })
			if (Mode === 'Original') expect(stderr).toBe('')
			else {
				expect(stderr).toContain('Default')
				expect(stderr).toMatch(counts.default)
				expect(stderr).toContain('1 issue(s) skipped')
			}
			const stats = damaged.analyze()
			if (name === 'seam') {
				expect(stats.nonManifoldEdges).toBe(1)
				expect(standard.vectors.length - damaged.vectors.length).toBe(2)
				expect(bounds(standard).minZ - bounds(damaged).minZ).toBeCloseTo(-3, 2)
			} else {
				expect(stats.boundaryEdges).toBe(4)
				expect(standard.faces.length - damaged.faces.length).toBe(2)
			}
		}
		// Defaults select Opt-in, which reports its own repair counts.
		const optIn = compileResult(file, name)
		expect(optIn.stderr).toContain('Opt-in')
		expect(optIn.stderr).toMatch(counts.optIn)
		expect(optIn.stderr).toContain(counts.optInIssue)
		if (name === 'seam') {
			// The lower repaired shell is shifted 3 mm down for inspection.
			for (const mesh of [standard, low, high]) expect(bounds(mesh).minZ).toBeCloseTo(-15, 2)
		}
	}
	if (file === 'mesh-resolution') {
		if (name === 'default') {
			// Three disjoint copies: original, refined and simplified face counts add up.
			expect([low.faces.length, standard.faces.length, high.faces.length]).toEqual([28, 84, 396])
			for (const mesh of [low, standard, high])
				expect(bounds(mesh).maxX - bounds(mesh).minX).toBeGreaterThan(60)
		}
		if (name === 'refined') {
			expect([low.faces.length, standard.faces.length, high.faces.length]).toEqual([12, 48, 192])
			const { stderr } = compileResult(file, name)
			expect(stderr).toContain('subdivide: 12 -> 48 triangles (1 iteration(s))')
		}
		if (name === 'simplified') {
			expect([low.faces.length, standard.faces.length, high.faces.length]).toEqual([4, 24, 192])
			const { stderr } = compileResult(file, name)
			expect(stderr).toContain(
				'decimate: 48 -> 24 triangles (target 24, stopped: target, collapses: 12)'
			)
		}
		if (name === 'openBox') {
			for (const [mesh, achieved, boundary] of [
				[low, 4, 4],
				[standard, 24, 8],
				[high, 160, 16],
			] as const) {
				expect(mesh.faces).toHaveLength(achieved)
				expect(mesh.analyze().boundaryEdges).toBe(boundary)
				expect(mesh.analyze().isConsistentOrientation).toBe(true)
			}
			// A low target stops at topology with the rim loop still retained.
			const { mesh, stderr } = compileResult(file, name, {
				'Subdivide iterations': 1,
				'Target triangles': 4,
			})
			expect(mesh.faces).toHaveLength(8)
			expect(mesh.analyze().boundaryEdges).toBe(8)
			expect(stderr).toContain(
				'decimate: 40 -> 8 triangles (target 4, stopped: topology, collapses: 16)'
			)
			expect(stderr).toContain('open box rim boundary edges retained: 8')
		}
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

it('reports invalid mesh-resolution controls separately', () => {
	const output = join(dir, 'invalid-mesh-resolution.stl')
	const compileWith = (params: Record<string, unknown>) =>
		spawnSync(
			process.execPath,
			[
				'bin/tsculpt.cjs',
				'compile',
				'example/features/mesh-resolution.sculpt.ts',
				'--params',
				JSON.stringify(params),
				'-o',
				output,
			],
			{ encoding: 'utf8' }
		)
	const iterations = compileWith({ 'Subdivide iterations': -1 })
	expect(iterations.status).not.toBe(0)
	expect(iterations.stderr).toContain(
		'subdivide iterations must be a non-negative integer (got -1)'
	)
	const target = compileWith({ 'Target triangles': 0 })
	expect(target.status).not.toBe(0)
	expect(target.stderr).toContain('decimate targetTriangles must be a positive integer (got 0)')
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

it('preserves mirrored bracket volume and winding across the tilt range', () => {
	for (const tilt of [0, 25, 60]) {
		const stats = compile('frames', 'default', { 'Tilt (degrees)': tilt }).analyze()
		expect(stats.printability).toBe('printable')
		expect(Math.abs(stats.volume - 576)).toBeLessThan(0.1)
	}
})

it('preserves the panel area and every boundary segment while tilted', () => {
	for (const [tilt, width] of [
		[0, 2],
		[25, 4],
		[60, 6],
	]) {
		const mesh = compile('perforated-panel', 'default', {
			'Tilt (degrees)': tilt,
			'Opening width': width,
		})
		const stats = mesh.analyze()
		expect(stats.boundaryEdges).toBe(15)
		expect(stats.nonManifoldEdges).toBe(0)
		expect(stats.isConsistentOrientation).toBe(true)
		expect(Math.abs(stats.surfaceArea - (480 - 4 * width))).toBeLessThan(0.1)
	}
})
