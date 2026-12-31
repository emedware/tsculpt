/// <reference types="node" />
import { execFile, execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { availableParallelism, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { textContourBase } from '../core/text'
import { MeshBase, type Vector3, v3 } from '../core/types'
import { bounds } from './helpers'

const dir = mkdtempSync(join(tmpdir(), 'feature-demos-'))
beforeAll(() => {
	// Test the actual CLI bundle, including its import rewriting and WASM registration.
	execFileSync(process.execPath, ['build-cli.js'])
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

// Every compile spawns a fresh Node process. Running the demo variants
// concurrently (bounded so the WASM/Node children do not exhaust memory)
// turns the former ~90 sequential spawns into a short parallel sweep.
const MAX_CONCURRENT_COMPILES = Math.max(2, Math.min(8, availableParallelism()))
let runningCompiles = 0
const compileWaiters: (() => void)[] = []
async function withCompileSlot<T>(task: () => Promise<T>): Promise<T> {
	while (runningCompiles >= MAX_CONCURRENT_COMPILES) {
		await new Promise<void>((resolve) => compileWaiters.push(resolve))
	}
	runningCompiles++
	try {
		return await task()
	} finally {
		runningCompiles--
		compileWaiters.shift()?.()
	}
}
let compileSequence = 0

function runCli(args: string[], label: string): Promise<{ stdout: string; stderr: string }> {
	return new Promise((resolve, reject) => {
		execFile(process.execPath, args, { encoding: 'utf8' }, (error, stdout, stderr) => {
			if (error) reject(new Error(`${label} failed: ${error.message}\n${stderr}`))
			else resolve({ stdout, stderr })
		})
	})
}

async function compileResult(file: string, name: string, params: Record<string, unknown> = {}) {
	const output = join(dir, `${file}-${name}-${compileSequence++}.stl`)
	const result = await withCompileSlot(() =>
		runCli(
			[
				'bin/tsculpt.cjs',
				'compile',
				`example/features/${file}.sculpt.ts`,
				...(name === 'default' ? [] : ['--export', name]),
				'--params',
				JSON.stringify(params),
				'--verbose',
				'info',
				'-o',
				output,
			],
			`compile ${file}#${name}`
		)
	)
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

async function compile(file: string, name: string, params: Record<string, unknown> = {}) {
	return (await compileResult(file, name, params)).mesh
}

function findVertex(mesh: MeshBase, point: Vector3, tolerance = 0.01): number {
	return mesh.vectors.findIndex(
		(v) => Math.hypot(v.x - point.x, v.y - point.y, v.z - point.z) <= tolerance
	)
}

function hasEdge(mesh: MeshBase, a: number, b: number): boolean {
	return mesh.faces.some((face) => face.includes(a) && face.includes(b))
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
	[
		'fillet-chamfer',
		'selected',
		{ 'Rim radius': 0, 'Rim arc segments': 1 },
		{ 'Rim radius': 3, 'Rim arc segments': 8 },
	],
	[
		'fillet-chamfer',
		'recessed',
		{ 'Edge radius': 0, 'Recess arc segments': 1 },
		{ 'Edge radius': 0.5, 'Recess arc segments': 3 },
	],
	[
		'variable-fillet',
		'default',
		{ 'Base radius': 0.2, 'Tip radius': 0.2, 'Arc segments': 2 },
		{ 'Base radius': 2, 'Tip radius': 4, 'Arc segments': 10 },
	],
	[
		'variable-fillet',
		'junction',
		{ 'Corner radius': 0.2, 'Arc segments': 2 },
		{ 'Corner radius': 3, 'Arc segments': 8 },
	],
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
		'loft',
		'squareToCircle',
		{ 'Circle diameter': 4, 'Circle tilt (degrees)': -15, 'Seam twist (degrees)': 0 },
		{ 'Circle diameter': 12, 'Circle tilt (degrees)': 15, 'Seam twist (degrees)': 45 },
	],
	[
		'loft',
		'reducer',
		{ 'Neck width': 12, 'Bore diameter': 2 },
		{ 'Neck width': 18, 'Bore diameter': 4 },
	],
	[
		'text',
		'default',
		{ 'Em size': 12, Depth: 1, Alignment: 'left' },
		{ 'Em size': 32, Depth: 6, Alignment: 'right' },
	],
	['text', 'letterB', { Depth: 1 }, { Depth: 6 }],
	[
		'holes',
		'default',
		{ 'Bore diameter': 4, 'Blind depth': 2 },
		{ 'Bore diameter': 12, 'Blind depth': 5 },
	],
	[
		'stitching',
		'default',
		{ 'Box size': 10, 'Lid segments': 1 },
		{ 'Box size': 30, 'Lid segments': 6 },
	],
	[
		'stitching',
		'lid',
		{ 'Box size': 10, 'Lid segments': 1 },
		{ 'Box size': 30, 'Lid segments': 6 },
	],
	[
		'selection',
		'default',
		{ 'Rim segments': 8, 'Flange thickness': 0.5 },
		{ 'Rim segments': 32, 'Flange thickness': 2 },
	],
	['selection', 'trimmed', { 'Trim depth': 1 }, { 'Trim depth': 6 }],
	['sweep', 'default', { Taper: 0.5, 'Twist (degrees)': -45 }, { Taper: 1, 'Twist (degrees)': 45 }],
	['sweep', 'loop', { Radius: 7 }, { Radius: 10 }],
	['patches', 'default', { Lift: 2, Sag: 0 }, { Lift: 8, Sag: 2 }],
	['patches', 'ruled', { Lift: 2, Sag: 0 }, { Lift: 8, Sag: 2 }],
	['nurbs', 'default', { 'Middle weight': 0.5, Height: 4 }, { 'Middle weight': 1, Height: 16 }],
	['nurbs', 'arc', { 'Middle weight': 0.5, Height: 4 }, { 'Middle weight': 1, Height: 16 }],
	['draft', 'default', { 'Draft (degrees)': 0 }, { 'Draft (degrees)': 15 }],
	['draft', 'reversed', { 'Draft (degrees)': 0 }, { 'Draft (degrees)': 15 }],
	[
		'extrude-to-face',
		'default',
		{ 'Reference height': 6, 'Tilt (degrees)': 0, Setback: -4 },
		{ 'Reference height': 20, 'Tilt (degrees)': 20, Setback: 4 },
	],
	[
		'extrude-to-face',
		'horizontal',
		{ 'Reference height': 6, Setback: -4 },
		{ 'Reference height': 20, Setback: 4 },
	],
	[
		'branching-loft',
		'default',
		{ 'Outlet offset': 4.5, 'Bore size': 1 },
		{ 'Outlet offset': 6.5, 'Bore size': 3 },
	],
	['branching-loft', 'sealedPassage', { 'Cavity diameter': 2 }, { 'Cavity diameter': 6 }],
	[
		'patterns',
		'default',
		{ 'Hole diameter': 2, 'Skipped site': 1 },
		{ 'Hole diameter': 6, 'Skipped site': 6 },
	],
	[
		'patterns',
		'acrossFaces',
		{ 'Face bore diameter': 4, 'Skipped site': 1 },
		{ 'Face bore diameter': 12, 'Skipped site': 6 },
	],
	[
		'local-edits',
		'default',
		{ 'Pocket diameter': 3, 'Remote pockets': 1 },
		{ 'Pocket diameter': 11, 'Remote pockets': 5 },
	],
	[
		'local-edits',
		'fullRebuild',
		{ 'Pocket diameter': 3, 'Remote pockets': 1 },
		{ 'Pocket diameter': 11, 'Remote pockets': 5 },
	],
	[
		'deformation',
		'default',
		{ 'Bend radius': 20, 'Twist (degrees)': 0 },
		{ 'Bend radius': 200, 'Twist (degrees)': 120 },
	],
	['deformation', 'bend', { 'Bend radius': 20 }, { 'Bend radius': 200 }],
	['deformation', 'twist', { 'Twist (degrees)': 0 }, { 'Twist (degrees)': 180 }],
	['deformation', 'custom', {}, {}],
	[
		'constraints',
		'default',
		{ 'Shaft diameter': 4, 'Radial gap': 0.5, 'Sleeve wall': 1 },
		{ 'Shaft diameter': 16, 'Radial gap': 4, 'Sleeve wall': 6 },
	],
	['constraints', 'free', {}, {}],
	['constraints', 'conflict', {}, {}],
] as const

it.concurrent.each(variants)(
	'compiles %s#%s with defaults and range limits',
	async (file, name, min, max) => {
		const standardResult = await compileResult(file, name)
		const standard = standardResult.mesh
		const [low, high] = await Promise.all([compile(file, name, min), compile(file, name, max)])
		for (const mesh of [standard, low, high]) {
			const stats = mesh.analyze()
			const open =
				name === 'openEnds' ||
				(file === 'mesh-resolution' && name === 'openBox') ||
				(file === 'stitching' && name === 'lid') ||
				file === 'patches' ||
				file === 'nurbs'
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
			for (const [Mode, { mesh: damaged, stderr }] of await Promise.all(
				(['Original', 'Default'] as const).map(
					async (Mode) => [Mode, await compileResult(file, name, { Mode })] as const
				)
			)) {
				if (Mode === 'Original') expect(stderr).toMatch(/^Successfully compiled to .+\n$/)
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
			expect(standardResult.stderr).toContain('Opt-in')
			expect(standardResult.stderr).toMatch(counts.optIn)
			expect(standardResult.stderr).toContain(counts.optInIssue)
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
				expect(standardResult.stderr).toContain('subdivide: 12 -> 48 triangles (1 iteration(s))')
			}
			if (name === 'simplified') {
				expect([low.faces.length, standard.faces.length, high.faces.length]).toEqual([4, 24, 192])
				expect(standardResult.stderr).toContain(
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
				const { mesh, stderr } = await compileResult(file, name, {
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
				const clamped = await compile(file, name, { Bevel: 2 })
				expect(high.faces).toEqual(clamped.faces)
				expect(high.vectors).toEqual(clamped.vectors)
			} else if (name === 'selected') {
				// Only the upper rim (z = 4 plane) is rounded with setback
				// `Rim radius`; the lower rim (z = -4) stays at full radius 25.
				for (const [mesh, radius] of [
					[low, 0],
					[high, 3],
				] as const) {
					expect(mesh.analyze().printability).toBe('printable')
					expect(mesh.analyze().boundaryEdges).toBe(0)
					const topRadii = mesh.vectors
						.filter((v) => Math.abs(v.z - 4) < 0.01)
						.map((v) => Math.hypot(v.x, v.y))
						.filter((r) => r > 1)
					for (const r of topRadii) expect(Math.abs(25 - r - radius)).toBeLessThan(0.05)
					const bottomRadii = mesh.vectors
						.filter((v) => Math.abs(v.z + 4) < 0.01)
						.map((v) => Math.hypot(v.x, v.y))
					expect(Math.max(...bottomRadii)).toBeCloseTo(25, 1)
				}
				expect(high.faces.length).toBeGreaterThan(low.faces.length)
			} else if (name === 'recessed') {
				// Concave notch fillet adds material: high volume exceeds the
				// straight L-bracket volume, both printable and watertight.
				expect(low.analyze().printability).toBe('printable')
				expect(high.analyze().printability).toBe('printable')
				expect(high.analyze().boundaryEdges).toBe(0)
				expect(high.analyze().volume).toBeGreaterThan(low.analyze().volume)
				expect(high.faces.length).toBeGreaterThan(low.faces.length)
			} else {
				expect(low.faces).toHaveLength(36)
				expect(high.faces.length).toBeGreaterThan(
					(await compile(file, name, { 'Edge size': 4, 'Arc segments': 2 })).faces.length
				)
			}
		}
		if (file === 'variable-fillet') {
			if (name === 'default') {
				const b = bounds(high)
				expect(b.minX).toBeCloseTo(-4, 2)
				expect(b.maxX).toBeCloseTo(4, 2)
				expect(b.minY).toBeCloseTo(-8, 2)
				expect(b.maxY).toBeCloseTo(8, 2)
				expect(b.minZ).toBeCloseTo(0, 2)
				expect(b.maxZ).toBeCloseTo(20, 2)
				expect(high.analyze().volume).toBeLessThan(8 * 16 * 20)
				expect(high.analyze().volume).toBeLessThan(low.analyze().volume)
			} else {
				const b = bounds(high)
				expect(b.minX).toBeCloseTo(-5, 2)
				expect(b.maxX).toBeCloseTo(5, 2)
				expect(b.minZ).toBeCloseTo(-5, 2)
				expect(b.maxZ).toBeCloseTo(5, 2)
				expect(high.analyze().volume).toBeLessThan(1000)
				expect(high.analyze().volume).toBeGreaterThan(0)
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
			if (name === 'default' || name === 'openEnds') {
				const straight = await compile(file, name, { 'Top width': 10, 'Tilt (degrees)': 0 })
				if (name === 'default') expect(straight.analyze().volume).toBeCloseTo(400)
				else {
					// Each of the two end squares has four unpaired edges.
					for (const z of [0, 4]) {
						const ring = straight.vectors.filter((v) => v.z === z)
						expect(ring).toHaveLength(4)
					}
				}
			}
			if (name === 'squareToCircle') {
				const twisted = await compile(file, name, { 'Seam twist (degrees)': 45 })
				expect(Math.abs(twisted.analyze().volume - standard.analyze().volume)).toBeGreaterThan(10)
				for (const [mesh, diameter, tilt, twist] of [
					[standard, 8, 12, 0],
					[low, 4, -15, 0],
					[high, 12, 15, 45],
				] as const) {
					const radius = diameter / 2
					const angle = (tilt * Math.PI) / 180
					const b = bounds(mesh)
					expect(b.maxX - b.minX).toBeCloseTo(Math.max(10, diameter), 2)
					expect(b.maxY - b.minY).toBeCloseTo(Math.max(10, diameter * Math.cos(angle)), 2)
					expect(b.minZ).toBeCloseTo(0, 2)
					expect(b.maxZ).toBeCloseTo(6 + radius * Math.abs(Math.sin(angle)), 2)
					// All 32 circle vertices stay in the mesh and each square corner
					// is joined by an edge to its anchored circle vertex.
					const corners: [number, number][] = [
						[-5, -5],
						[5, -5],
						[5, 5],
						[-5, 5],
					]
					const offset = Math.round((twist / 360) * 32)
					for (const [corner, [x, y]] of corners.entries()) {
						const anchor = (20 + offset + corner * 8) % 32
						const local = (2 * Math.PI * anchor) / 32
						const lx = radius * Math.cos(local)
						const ly = radius * Math.sin(local)
						const cornerIndex = findVertex(mesh, v3(x, y, 0))
						const anchorIndex = findVertex(
							mesh,
							v3(lx, ly * Math.cos(angle), 6 + ly * Math.sin(angle))
						)
						expect(cornerIndex).toBeGreaterThanOrEqual(0)
						expect(anchorIndex).toBeGreaterThanOrEqual(0)
						expect(hasEdge(mesh, cornerIndex, anchorIndex)).toBe(true)
						// The arc midpoint on either side is shared with the neighboring corner.
						for (const delta of [-4, 4]) {
							const midpoint = (2 * Math.PI * (anchor + delta)) / 32
							const mx = radius * Math.cos(midpoint)
							const my = radius * Math.sin(midpoint)
							const midpointIndex = findVertex(
								mesh,
								v3(mx, my * Math.cos(angle), 6 + my * Math.sin(angle))
							)
							expect(midpointIndex).toBeGreaterThanOrEqual(0)
							expect(hasEdge(mesh, cornerIndex, midpointIndex)).toBe(true)
						}
					}
					for (let i = 0; i < 32; i++) {
						const a = (2 * Math.PI * i) / 32
						const lx = radius * Math.cos(a)
						const ly = radius * Math.sin(a)
						expect(
							findVertex(mesh, v3(lx, ly * Math.cos(angle), 6 + ly * Math.sin(angle)))
						).toBeGreaterThanOrEqual(0)
					}
				}
			}
			if (name === 'reducer') {
				for (const [mesh, neck, diameter] of [
					[standard, 14, 4],
					[low, 12, 2],
					[high, 18, 4],
				] as const) {
					const b = bounds(mesh)
					expect(b.maxX - b.minX).toBeCloseTo(20, 2)
					expect(b.maxY - b.minY).toBeCloseTo(20, 2)
					expect(b.minZ).toBeCloseTo(0, 2)
					expect(b.maxZ).toBeCloseTo(6, 2)
					// Two square frustums (side widths 20, mid, neck) minus both
					// 16-gon bores through the full 6 mm height.
					const mid = (20 + neck) / 2
					const outer = 400 + 20 * mid + mid * mid + (mid * mid + mid * neck + neck * neck)
					const large = diameter / 2
					const small = large * 0.6
					const bore = 8 * Math.sin(Math.PI / 8) * (large * large + small * small)
					expect(mesh.analyze().volume).toBeCloseTo(outer - bore * 6, 0)
					// One closed solid with two through bores has genus 2.
					expect(mesh.vectors.length - mesh.faces.length / 2).toBe(-2)
					// Each bore keeps its id across the swapped middle section, so
					// each bottom bore vertex joins its own middle vertex.
					const midOffset = mid / 4
					for (const [x0, x1] of [
						[-5 + large, -midOffset + large],
						[5 + small, midOffset + small],
					] as const) {
						const from = findVertex(mesh, v3(x0, 0, 0))
						const to = findVertex(mesh, v3(x1, 0, 3))
						expect(from).toBeGreaterThanOrEqual(0)
						expect(to).toBeGreaterThanOrEqual(0)
						expect(hasEdge(mesh, from, to)).toBe(true)
					}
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
				const [left, right] = await Promise.all([
					compile(file, name, { Alignment: 'left' }),
					compile(file, name, { Alignment: 'right' }),
				])
				checkCounters(left)
				checkCounters(right)
				expect(width(left)).toBeCloseTo(width(right), 2)
				expect(bounds(left).minX).toBeGreaterThan(0)
				expect(bounds(right).maxX).toBeLessThan(0)
				expect(bounds(standard).minX).toBeCloseTo((bounds(left).minX + bounds(right).minX) / 2, 2)
			}
		}
		if (file === 'stitching') {
			if (name === 'default') {
				for (const [mesh, size, segments] of [
					[standard, 20, 3],
					[low, 10, 1],
					[high, 30, 6],
				] as const) {
					const stats = mesh.analyze()
					expect(stats.boundaryEdges).toBe(0)
					expect(stats.nonManifoldEdges).toBe(0)
					expect(stats.printability).toBe('printable')
					expect(stats.volume).toBeCloseTo(size ** 3, 2)
					expect(mesh.faces).toHaveLength(2 * segments + 10)
					const b = bounds(mesh)
					expect(b.maxX - b.minX).toBeCloseTo(size, 2)
					expect(b.maxY - b.minY).toBeCloseTo(size, 2)
					expect(b.maxZ - b.minZ).toBeCloseTo(size, 2)
				}
				expect(standardResult.stderr).toContain(
					'sew: 12 seams, 0 unmatched edges (6 panels, lid segments 3)'
				)
			}
			if (name === 'lid') {
				for (const [mesh, size, segments] of [
					[standard, 20, 3],
					[low, 10, 1],
					[high, 30, 6],
				] as const) {
					expect(mesh.faces).toHaveLength(segments + 1)
					expect(mesh.analyze().boundaryEdges).toBe(segments + 3)
					const b = bounds(mesh)
					expect(b.maxX - b.minX).toBeCloseTo(size, 2)
					expect(b.maxY - b.minY).toBeCloseTo(size, 2)
					expect(b.maxZ - b.minZ).toBeCloseTo(0, 2)
				}
			}
		}
		if (file === 'selection') {
			if (name === 'default') {
				for (const [mesh, thickness] of [
					[standard, 1],
					[low, 0.5],
					[high, 2],
				] as const) {
					const stats = mesh.analyze()
					expect(stats.boundaryEdges).toBe(0)
					expect(stats.nonManifoldEdges).toBe(0)
					expect(stats.printability).toBe('printable')
					const b = bounds(mesh)
					expect(b.maxX - b.minX).toBeCloseTo(24, 1)
					expect(b.maxY - b.minY).toBeCloseTo(24, 1)
					expect(b.minZ).toBeCloseTo(-4, 2)
					expect(b.maxZ).toBeCloseTo(4 + thickness - 0.25, 2)
				}
				expect(standardResult.stderr).toContain(
					'selection: resolved, 16 rim edges (source 8, current 16)'
				)
			}
			if (name === 'trimmed') {
				for (const [mesh, trim] of [
					[standard, 4],
					[low, 1],
					[high, 6],
				] as const) {
					const stats = mesh.analyze()
					expect(stats.boundaryEdges).toBe(0)
					expect(stats.nonManifoldEdges).toBe(0)
					expect(stats.printability).toBe('printable')
					const b = bounds(mesh)
					expect(b.minZ).toBeCloseTo(-4, 2)
					expect(b.maxZ).toBeCloseTo(4 - trim, 2)
				}
				expect(standardResult.stderr).toContain('selection: lost (lost reference)')
			}
		}
		if (file === 'patches') {
			if (name === 'default') {
				for (const [mesh, lift, sag] of [
					[standard, 4, 1],
					[low, 2, 0],
					[high, 8, 2],
				] as const) {
					const stats = mesh.analyze()
					expect(stats.boundaryEdges).toBe(16)
					expect(stats.nonManifoldEdges).toBe(0)
					expect(stats.isConsistentOrientation).toBe(true)
					expect(mesh.vectors).toHaveLength(25)
					expect(mesh.faces).toHaveLength(32)
					const b = bounds(mesh)
					expect(b.minX).toBeCloseTo(0, 2)
					expect(b.maxX).toBeCloseTo(20, 2)
					expect(b.minY).toBeCloseTo(0, 2)
					expect(b.maxY).toBeCloseTo(16, 2)
					expect(b.minZ).toBeCloseTo(0, 2)
					expect(b.maxZ).toBeCloseTo(lift, 2)
					void sag
				}
				expect(standardResult.stderr).toContain(
					'patches: smooth 4-boundary, tangent error 0.000 deg'
				)
				expect(standardResult.stderr).toContain('0 corner gaps')
			}
			if (name === 'ruled') {
				for (const [mesh, lift, sag] of [
					[standard, 4, 1],
					[low, 2, 0],
					[high, 8, 2],
				] as const) {
					const stats = mesh.analyze()
					expect(stats.boundaryEdges).toBe(10)
					expect(stats.nonManifoldEdges).toBe(0)
					expect(stats.isConsistentOrientation).toBe(true)
					expect(mesh.vectors).toHaveLength(10)
					expect(mesh.faces).toHaveLength(8)
					const b = bounds(mesh)
					expect(b.minX).toBeCloseTo(0, 2)
					expect(b.maxX).toBeCloseTo(20, 2)
					expect(b.minY).toBeCloseTo(0, 2)
					expect(b.maxY).toBeCloseTo(16, 2)
					expect(b.minZ).toBeCloseTo(0, 2)
					expect(b.maxZ).toBeCloseTo(lift + sag, 2)
				}
				expect(standardResult.stderr).toContain('patches: ruled 5/3 samples')
				expect(standardResult.stderr).toContain('0 corner gaps')
			}
		}
		if (file === 'nurbs') {
			const isArc = name === 'arc'
			const expectedBoundary = isArc ? 2 * (12 + 1) : 2 * (12 + 8)
			const expectedVertices = isArc ? 13 * 2 : 13 * 9
			const expectedFaces = isArc ? 12 * 2 : 12 * 8 * 2
			for (const [mesh, height] of [
				[standard, 10],
				[low, 4],
				[high, 16],
			] as const) {
				const stats = mesh.analyze()
				expect(stats.boundaryEdges).toBe(expectedBoundary)
				expect(stats.nonManifoldEdges).toBe(0)
				expect(stats.isConsistentOrientation).toBe(true)
				expect(mesh.vectors).toHaveLength(expectedVertices)
				expect(mesh.faces).toHaveLength(expectedFaces)
				const b = bounds(mesh)
				expect(b.minX).toBeCloseTo(0, 2)
				expect(b.maxX).toBeCloseTo(1, 2)
				expect(b.minY).toBeCloseTo(0, 2)
				expect(b.maxY).toBeCloseTo(1, 2)
				expect(b.minZ).toBeCloseTo(0, 2)
				expect(b.maxZ).toBeCloseTo(isArc ? height / 2 : height, 2)
			}
			if (name === 'default') {
				for (const vertex of standard.vectors)
					expect(Math.hypot(vertex.x, vertex.y)).toBeCloseTo(1, 3)
				expect(standardResult.stderr).toContain('nurbs: rational arc radius 1.000000..1.000000')
				expect(standardResult.stderr).toContain('surface radius 1.000000..1.000000')
				// 12 u intervals -> 13 shared boundary samples on the interior v knot.
				expect(standardResult.stderr).toContain('13 boundary samples')
			}
			if (isArc) {
				for (const vertex of standard.vectors)
					expect(Math.hypot(vertex.x, vertex.y)).toBeCloseTo(1, 3)
			}
		}
		if (file === 'draft') {
			const width = 30
			const depth = 20
			const height = 16
			const sign = name === 'reversed' ? 1 : -1
			for (const [mesh, degrees] of [
				[standard, 5],
				[low, 0],
				[high, 15],
			] as const) {
				const movement = height * Math.tan((degrees * Math.PI) / 180)
				const extra = sign > 0 ? 2 * movement : 0
				const b = bounds(mesh)
				expect(b.maxX - b.minX).toBeCloseTo(width + extra, 2)
				expect(b.maxY - b.minY).toBeCloseTo(depth + extra, 2)
				expect(b.minZ).toBeCloseTo(0, 2)
				expect(b.maxZ).toBeCloseTo(height, 2)
				const expectedVolume =
					height *
					(width * depth + sign * movement * (width + depth) + (4 / 3) * movement * movement)
				expect(mesh.analyze().volume).toBeCloseTo(expectedVolume, 0)
			}
			// Reversed pull widens the far section while keeping the fixed
			// neutral bottom and bounding dimensions unchanged.
			const other = await compile(file, name === 'default' ? 'reversed' : 'default', {
				'Draft (degrees)': 5,
			})
			const defaultMesh = name === 'default' ? standard : other
			const reversedMesh = name === 'reversed' ? standard : other
			expect(reversedMesh.analyze().volume).toBeGreaterThan(defaultMesh.analyze().volume)
			expect(standardResult.stderr).toContain('draft: 4 walls')
			expect(standardResult.stderr).toContain('5 deg')
		}
		if (file === 'patterns') {
			if (name === 'default') {
				for (const [mesh, diameter, skipped] of [
					[standard, 4, 3],
					[low, 2, 1],
					[high, 6, 6],
				] as const) {
					const stats = mesh.analyze()
					expect(stats.printability).toBe('printable')
					expect(stats.boundaryEdges).toBe(0)
					expect(stats.nonManifoldEdges).toBe(0)
					const b = bounds(mesh)
					expect(b.minX).toBeCloseTo(-50, 2)
					expect(b.maxX).toBeCloseTo(50, 2)
					expect(b.minY).toBeCloseTo(-30, 2)
					expect(b.maxY).toBeCloseTo(30, 2)
					expect(b.minZ).toBeCloseTo(-2, 2)
					expect(b.maxZ).toBeCloseTo(2, 2)
					const removed = 100 * 60 * 4 - stats.volume
					const circleVolume = 5 * Math.PI * (diameter / 2) ** 2 * 4
					expect(removed).toBeGreaterThan(circleVolume * 0.9)
					expect(removed).toBeLessThan(circleVolume * 1.05)
					if (mesh === standard)
						expect(standardResult.stderr).toContain(
							`pattern: 5 curve holes, site-${skipped} skipped, local normals aligned`
						)
				}
			}
			if (name === 'acrossFaces') {
				for (const [mesh, diameter, skipped] of [
					[standard, 8, 3],
					[low, 4, 1],
					[high, 12, 6],
				] as const) {
					const stats = mesh.analyze()
					expect(stats.printability).toBe('printable')
					expect(stats.boundaryEdges).toBe(0)
					expect(stats.nonManifoldEdges).toBe(0)
					const b = bounds(mesh)
					expect(b.minX).toBeCloseTo(-40, 2)
					expect(b.maxX).toBeCloseTo(40, 2)
					expect(b.minY).toBeCloseTo(-30, 2)
					expect(b.maxY).toBeCloseTo(30, 2)
					expect(b.minZ).toBeCloseTo(-3, 2)
					expect(b.maxZ).toBeCloseTo(3, 2)
					expect(stats.volume).toBeLessThan(80 * 60 * 6)
					expect(stats.volume).toBeGreaterThan(
						80 * 60 * 6 - 5 * Math.PI * (diameter / 2 + 1) ** 2 * 6
					)
					if (mesh === standard)
						expect(standardResult.stderr).toContain(
							`pattern: 5 face holes across 6 sites, site-${skipped} skipped`
						)
				}
			}
		}
		if (file === 'local-edits') {
			for (const [mesh, diameter, remote] of [
				[standard, 8, 2],
				[low, 3, 1],
				[high, 11, 5],
			] as const) {
				const stats = mesh.analyze()
				expect(stats.printability).toBe('printable')
				expect(stats.boundaryEdges).toBe(0)
				expect(stats.nonManifoldEdges).toBe(0)
				const tileCount = remote + 1
				const b = bounds(mesh)
				expect(b.minX).toBeCloseTo((-tileCount * 14) / 2, 2)
				expect(b.maxX).toBeCloseTo((tileCount * 14) / 2, 2)
				expect(b.minY).toBeCloseTo(-7, 2)
				expect(b.maxY).toBeCloseTo(7, 2)
				expect(b.minZ).toBeCloseTo(-2.5, 2)
				expect(b.maxZ).toBeCloseTo(2.5, 2)
				const area = (d: number) => 0.5 * 12 * (d / 2) ** 2 * Math.sin((2 * Math.PI) / 12)
				const expected = tileCount * 14 * 14 * 5 - (area(diameter) + remote * area(5)) * 5
				expect(stats.volume).toBeCloseTo(expected, 3)
			}
			if (name === 'default') {
				expect(standardResult.stderr).toContain('local-edits: rebuilt')
				expect(standardResult.stderr).toContain('scope local')
				expect(standardResult.stderr).toContain('remote pocket resolved')
				const other = await compile(file, 'fullRebuild', {
					'Pocket diameter': 8,
					'Remote pockets': 2,
				})
				expect(standard.analyze().volume).toBeCloseTo(other.analyze().volume, 4)
				expect(standard.vectors.length).toBe(other.vectors.length)
				expect(standard.faces.length).toBe(other.faces.length)
			}
		}
		if (file === 'deformation') {
			const baseCorners = [
				[-12, -6, 0],
				[12, -6, 0],
				[12, 6, 0],
				[-12, 6, 0],
			] as const
			for (const mesh of [standard, low, high]) {
				const stats = mesh.analyze()
				expect(stats.isConsistentOrientation).toBe(true)
				expect(stats.boundaryEdges).toBe(0)
				expect(stats.nonManifoldEdges).toBe(0)
				expect(stats.printability).toBe('printable')
				expect(stats.volume).toBeGreaterThan(0)
				const b = bounds(mesh)
				expect(b.minZ).toBeCloseTo(0, 2)
				expect(b.maxZ).toBeGreaterThanOrEqual(8 - 0.01)
				expect(b.minX).toBeLessThanOrEqual(-12 + 0.01)
				expect(b.maxX).toBeGreaterThanOrEqual(12 - 0.01)
				expect(b.minY).toBeLessThanOrEqual(-6 + 0.01)
				expect(b.maxY).toBeGreaterThanOrEqual(6 - 0.01)
				for (const [x, y, z] of baseCorners)
					expect(findVertex(mesh, v3(x, y, z), 0.02)).toBeGreaterThanOrEqual(0)
			}
			expect(standardResult.stderr).toContain('deformation:')
			expect(standardResult.stderr).toContain('seams closed')
			expect(standardResult.stderr).toContain('printability printable')
			if (name === 'default') {
				expect(standardResult.stderr).toContain('refined edges')
			}
			if (name === 'custom') {
				for (const mesh of [standard, low, high]) {
					const stats = mesh.analyze()
					expect(stats.volume).toBeCloseTo(2016, 2)
					expect(mesh.vectors).toHaveLength(8)
					expect(mesh.faces).toHaveLength(12)
					const b = bounds(mesh)
					expect(b.minX).toBeCloseTo(-12, 2)
					expect(b.maxX).toBeCloseTo(12, 2)
					expect(b.minY).toBeCloseTo(-6, 2)
					expect(b.maxY).toBeCloseTo(6, 2)
					expect(b.minZ).toBeCloseTo(0, 2)
					expect(b.maxZ).toBeCloseTo(8, 2)
				}
			}
			if (name === 'twist') {
				expect(low.vectors).toHaveLength(8)
				expect(low.faces).toHaveLength(12)
				expect(high.vectors.length).toBeGreaterThan(low.vectors.length)
			}
		}
		if (file === 'constraints') {
			if (name === 'default') {
				for (const [mesh, shaftDiameter, radialGap, sleeveWall] of [
					[standard, 10, 2, 3],
					[low, 4, 0.5, 1],
					[high, 16, 4, 6],
				] as const) {
					const outerRadius = shaftDiameter / 2 + radialGap + sleeveWall
					const stats = mesh.analyze()
					expect(stats.isConsistentOrientation).toBe(true)
					expect(stats.boundaryEdges).toBe(0)
					expect(stats.nonManifoldEdges).toBe(0)
					expect(stats.printability).toBe('printable')
					expect(mesh.vectors).toHaveLength(194)
					expect(mesh.faces).toHaveLength(384)
					const b = bounds(mesh)
					expect(b.minX).toBeCloseTo(-outerRadius, 2)
					expect(b.maxX).toBeCloseTo(outerRadius, 2)
					expect(b.minY).toBeCloseTo(-outerRadius, 2)
					expect(b.maxY).toBeCloseTo(outerRadius, 2)
					expect(b.minZ).toBeCloseTo(-10, 2)
					expect(b.maxZ).toBeCloseTo(10, 2)
					expect(
						mesh.vectors.some((v) => Math.abs(Math.hypot(v.x, v.y) - outerRadius) < 0.01)
					).toBe(true)
					expect(
						mesh.vectors.some((v) => Math.abs(Math.hypot(v.x, v.y) - shaftDiameter / 2) < 0.01)
					).toBe(true)
				}
				expect(standardResult.stderr).toContain('constraints: solved, 0 degrees of freedom')
				expect(standardResult.stderr).toContain('center error 0.000000')
				expect(standardResult.stderr).toContain('gap error 0.000000')
				expect(standardResult.stderr).toContain('diameter error 0.000000')
			}
			if (name === 'free') {
				const b = bounds(standard)
				expect(b.maxX - b.minX).toBeCloseTo(20, 2)
				expect(standard.faces).toHaveLength(384)
				expect(standardResult.stderr).toContain(
					'constraints: underconstrained, 1 degree of freedom'
				)
				expect(standardResult.stderr).toContain('gap error 0.000000')
			}
			if (name === 'conflict') {
				const b = bounds(standard)
				expect(b.maxX - b.minX).toBeCloseTo(20, 2)
				expect(standard.faces).toHaveLength(384)
				expect(standardResult.stderr).toContain(
					'constraints: conflict (shaft diameter, shaft radius); kept last valid solution'
				)
				expect(standardResult.stderr).toContain('diameter error 0.000000')
			}
		}
		if (file === 'branching-loft') {
			if (name === 'default') {
				for (const [mesh, offset] of [
					[standard, 5],
					[low, 4.5],
					[high, 6.5],
				] as const) {
					const stats = mesh.analyze()
					expect(stats.printability).toBe('printable')
					expect(stats.vertexCount).toBe(50)
					expect(stats.faceCount).toBe(104)
					const b = bounds(mesh)
					expect(b.minX).toBeCloseTo(-(offset + 4), 6)
					expect(b.maxX).toBeCloseTo(offset + 4, 6)
					expect(b.minY).toBeCloseTo(-8, 6)
					expect(b.maxY).toBeCloseTo(8, 6)
					expect(b.minZ).toBeCloseTo(0, 6)
					expect(b.maxZ).toBeCloseTo(4, 6)
				}
				// Isolate the bore control: same outlet offset, different bore
				// diameters must change the solid volume.
				const narrowBore = await compile(file, 'default', {
					'Outlet offset': 5,
					'Bore size': 1,
				})
				const wideBore = await compile(file, 'default', {
					'Outlet offset': 5,
					'Bore size': 3,
				})
				expect(narrowBore.analyze().volume).toBeGreaterThan(wideBore.analyze().volume)
				expect(narrowBore.analyze().volume).not.toBeCloseTo(wideBore.analyze().volume, 2)
			}
			if (name === 'sealedPassage') {
				for (const [mesh, diameter] of [
					[standard, 4],
					[low, 2],
					[high, 6],
				] as const) {
					const stats = mesh.analyze()
					expect(stats.printability).toBe('printable')
					expect(stats.vertexCount).toBe(44)
					expect(stats.faceCount).toBe(76)
					expect(stats.volume).toBeCloseTo(20 * 20 * 24 - 2 * diameter * diameter * 4, 4)
					const b = bounds(mesh)
					expect(b.minZ).toBeCloseTo(0, 6)
					expect(b.maxZ).toBeCloseTo(24, 6)
				}
			}
		}
		if (file === 'sweep') {
			if (name === 'default') {
				for (const mesh of [standard, low, high]) {
					const stats = mesh.analyze()
					expect(stats.boundaryEdges).toBe(0)
					expect(stats.nonManifoldEdges).toBe(0)
					expect(stats.printability).toBe('printable')
					expect(mesh.vectors).toHaveLength(68)
					expect(mesh.faces).toHaveLength(132)
				}
				expect(standardResult.stderr).toContain('sweep: open, 68 vertices, 132 faces')
			}
			if (name === 'loop') {
				for (const [mesh, radius] of [
					[standard, 8],
					[low, 7],
					[high, 10],
				] as const) {
					const stats = mesh.analyze()
					expect(stats.boundaryEdges).toBe(0)
					expect(stats.nonManifoldEdges).toBe(0)
					expect(stats.isWatertight).toBe(true)
					expect(stats.printability).toBe('printable')
					// 24 stations x 4 profile vertices: the seam ring is shared.
					expect(mesh.vectors).toHaveLength(96)
					expect(mesh.faces).toHaveLength(192)
					const b = bounds(mesh)
					expect(Math.max(b.maxX, b.maxY)).toBeGreaterThan(radius)
				}
				expect(standardResult.stderr).toContain('sweep: closed loop, 96 vertices, shared seam')
			}
		}
	},
	60_000
)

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

it('preserves mirrored bracket volume and winding across the tilt range', async () => {
	const results = await Promise.all(
		[0, 25, 60].map(async (tilt) =>
			(await compile('frames', 'default', { 'Tilt (degrees)': tilt })).analyze()
		)
	)
	for (const stats of results) {
		expect(stats.printability).toBe('printable')
		expect(Math.abs(stats.volume - 576)).toBeLessThan(0.1)
	}
})

it('preserves the panel area and every boundary segment while tilted', async () => {
	const results = await Promise.all(
		(
			[
				[0, 2],
				[25, 4],
				[60, 6],
			] as const
		).map(async ([tilt, width]) => ({
			width,
			stats: (
				await compile('perforated-panel', 'default', {
					'Tilt (degrees)': tilt,
					'Opening width': width,
				})
			).analyze(),
		}))
	)
	for (const { width, stats } of results) {
		expect(stats.boundaryEdges).toBe(15)
		expect(stats.nonManifoldEdges).toBe(0)
		expect(stats.isConsistentOrientation).toBe(true)
		expect(Math.abs(stats.surfaceArea - (480 - 4 * width))).toBeLessThan(0.1)
	}
})
