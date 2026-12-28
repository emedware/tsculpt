import { expect, it } from 'vitest'
import { readWasmBytes } from '../algorithms/wasm'
import type { AMesh } from '../core/types'
import { v3 } from '../core/types/builders'
import { Mesh } from '../core/types/mesh'
import { type StlTriangle, serializeBinaryStl } from '../io/binary-stl'
import { checkBinaryStl } from './boolean-quality-support'
import { standardBrickOperands, standardBrickParameters } from './standard-brick-fixture'

// Production packed WASM dispatch (openspec optimize-boolean-performance task
// 4.1): `csg_reduce` resolves a whole union, intersection or subtraction in
// one compute call, returns a handle whose buffers are moved out exactly once
// and releases the handle with `free()`. The recorder here instruments the
// adapter protocol: one invocation per operation, one read per final buffer,
// explicit release and no intermediate mesh transfers.

const OPERATION = { union: 0, intersect: 1, subtract: 2 } as const
const GROUPED = 1

interface PackedOperand {
	positions: Float32Array
	indices: Uint32Array
}

interface PackedBuffers {
	positions: Float32Array
	indices: Uint32Array
	offsets: Uint32Array
}

interface PackedDiagnostics {
	operation: string
	strategy: string
	peakTriangles: number
	bspTruncations: number
	stepTriangles: number[]
	finalTriangles: number
	area: number
	signedVolume: number
	bounds: { min: [number, number, number]; max: [number, number, number] } | null
	defects: {
		degenerateFaces: number
		duplicateFaces: number
		boundaryEdges: number
		nonManifoldEdges: number
		orientationEdges: number
	}
	repair: {
		passes: number
		weldedVertices: number
		removedDuplicateFaces: number
		simplifiedFaces: number
		rejections: [string, string][]
	}
}

interface RawReductionResult {
	take_vertices(): Float32Array
	take_faces(): Uint32Array
	take_diagnostics(): string
	free(): void
}

type RawPackedReduce = (
	positions: Float32Array,
	indices: Uint32Array,
	operand_offsets: Uint32Array,
	operation: number
) => RawReductionResult

interface CsgWasm {
	default(init: { module_or_path: ArrayBuffer | Uint8Array }): Promise<unknown>
	csg_reduce: RawPackedReduce
	debug_csg_reduce(
		positions: Float32Array,
		indices: Uint32Array,
		operand_offsets: Uint32Array,
		operation: number,
		strategy: number
	): RawReductionResult & {
		readonly vertices: Float32Array
		readonly faces: Uint32Array
		readonly diagnostics: string
	}
	debug_instrumentation(): string
	debug_reset_instrumentation(): void
}

interface Instrumentation {
	packedCalls: number
	liveResults: number
}

async function loadCsg(): Promise<CsgWasm> {
	const wasm = (await import('../../public/ts-csg-wasm/ts_csg.js')) as unknown as CsgWasm
	await wasm.default({
		module_or_path: await readWasmBytes('../../public/ts-csg-wasm/ts_csg_bg.wasm'),
	})
	return wasm
}

function instrumentation(wasm: CsgWasm): Instrumentation {
	return JSON.parse(wasm.debug_instrumentation()) as Instrumentation
}

function packOperands(operands: readonly PackedOperand[]): PackedBuffers {
	let vertexTotal = 0
	let indexTotal = 0
	for (const operand of operands) {
		vertexTotal += operand.positions.length / 3
		indexTotal += operand.indices.length
	}
	const positions = new Float32Array(vertexTotal * 3)
	const indices = new Uint32Array(indexTotal)
	const offsets = new Uint32Array(operands.length + 1)
	let vertexBase = 0
	let indexBase = 0
	for (const [position, operand] of operands.entries()) {
		positions.set(operand.positions, vertexBase * 3)
		for (let i = 0; i < operand.indices.length; i++) {
			indices[indexBase + i] = operand.indices[i] + vertexBase
		}
		vertexBase += operand.positions.length / 3
		indexBase += operand.indices.length
		offsets[position + 1] = indexBase / 3
	}
	return { positions, indices, offsets }
}

function boxOperand(x: number, y: number, z: number, size: number): PackedOperand {
	const corners = [
		[x, y, z],
		[x + size, y, z],
		[x + size, y + size, z],
		[x, y + size, z],
		[x, y, z + size],
		[x + size, y, z + size],
		[x + size, y + size, z + size],
		[x, y + size, z + size],
	]
	return {
		positions: Float32Array.from(corners.flat()),
		indices: Uint32Array.from([
			0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3,
			0, 4, 3, 4, 7,
		]),
	}
}

function packedFromMesh(mesh: AMesh): PackedOperand {
	const positions: number[] = []
	for (const vector of mesh.vectors) positions.push(vector.x, vector.y, vector.z)
	const indices: number[] = []
	for (const face of mesh.faces) indices.push(face[0], face[1], face[2])
	return { positions: new Float32Array(positions), indices: new Uint32Array(indices) }
}

interface PackedOutcome {
	vertices: Float32Array
	faces: Uint32Array
	diagnostics: PackedDiagnostics
}

function packedFromOutcome(outcome: PackedOutcome): PackedOperand {
	return { positions: outcome.vertices, indices: outcome.faces }
}

interface ReadCounts {
	take_vertices: number
	take_faces: number
	take_diagnostics: number
	free: number
}

interface InvocationRecord {
	label: string
	operation: number
	packed: PackedBuffers
	operands: number
	inputTriangles: number
	inputBytes: number
	outputTriangles: number
	outputBytes: number
	reads: ReadCounts
}

/**
 * Counts the adapter protocol around the raw production entry: invocations,
 * result-buffer reads (through a proxy, so an extra read or a missing `free()`
 * shows up) and bytes crossing the boundary.
 */
class PackedEntryRecorder {
	readonly calls: InvocationRecord[] = []

	constructor(private readonly raw: RawPackedReduce) {}

	run(label: string, operands: readonly PackedOperand[], operation: number): PackedOutcome {
		const packed = packOperands(operands)
		const reads: ReadCounts = { take_vertices: 0, take_faces: 0, take_diagnostics: 0, free: 0 }
		const handle = this.raw(packed.positions, packed.indices, packed.offsets, operation)
		const result = new Proxy(handle, {
			get(target, property, receiver) {
				const value = Reflect.get(target, property, receiver)
				if (typeof property === 'string' && property in reads && typeof value === 'function') {
					const key = property as keyof ReadCounts
					return (...args: unknown[]) => {
						reads[key]++
						return value.apply(target, args)
					}
				}
				return value
			},
		})
		const diagnostics = result.take_diagnostics()
		const vertices = result.take_vertices()
		const faces = result.take_faces()
		result.free()
		this.calls.push({
			label,
			operation,
			packed,
			operands: operands.length,
			inputTriangles: packed.indices.length / 3,
			inputBytes:
				packed.positions.byteLength + packed.indices.byteLength + packed.offsets.byteLength,
			outputTriangles: faces.length / 3,
			outputBytes: vertices.byteLength + faces.byteLength,
			reads,
		})
		return { vertices, faces, diagnostics: JSON.parse(diagnostics) as PackedDiagnostics }
	}
}

function toMesh(outcome: PackedOutcome): Mesh {
	const vertexCount = outcome.vertices.length / 3
	const vectors = Array.from({ length: vertexCount }, (_, i) =>
		v3(outcome.vertices[3 * i], outcome.vertices[3 * i + 1], outcome.vertices[3 * i + 2])
	)
	const faces: [number, number, number][] = Array.from(
		{ length: outcome.faces.length / 3 },
		(_, i) => [outcome.faces[3 * i], outcome.faces[3 * i + 1], outcome.faces[3 * i + 2]]
	)
	return Mesh.preservingTopology(faces, vectors)
}

interface Expectation {
	volume: number
	area: number
	bounds: { min: [number, number, number]; max: [number, number, number] }
}

// Analytic polygonal reference for the standard brick (see
// reduction-benchmark.md): regular 48-gon areas and perimeters, the cavity
// box and the annulus rings embedded into the roof.
function analyticSteps() {
	const p = standardBrickParameters
	const polygonArea = (r: number) => (p.segments / 2) * r * r * Math.sin((2 * Math.PI) / p.segments)
	const polygonPerimeter = (r: number) => p.segments * 2 * r * Math.sin(Math.PI / p.segments)
	const [width, depth, height] = p.body
	const cavityDepth = height - p.roof
	const ringHeight = p.ringHeight + p.ringOverlap
	const ringExposed = ringHeight - p.ringOverlap
	const studsArea = polygonArea(p.studRadius)
	const studsPerimeter = polygonPerimeter(p.studRadius)
	const ringArea = polygonArea(p.ringOuterRadius) - polygonArea(p.ringInnerRadius)
	const ringPerimeter = polygonPerimeter(p.ringOuterRadius) + polygonPerimeter(p.ringInnerRadius)
	const boxBounds = {
		min: [-width / 2, -depth / 2, 0] as [number, number, number],
		max: [width / 2, depth / 2, height + p.studHeight] as [number, number, number],
	}
	const studs: Expectation = {
		volume: width * depth * height + 8 * studsArea * p.studHeight,
		area: 2 * (width * depth + width * height + depth * height) + 8 * studsPerimeter * p.studHeight,
		bounds: boxBounds,
	}
	const hollow: Expectation = {
		volume: studs.volume - (width - 2 * p.wall) * (depth - 2 * p.wall) * cavityDepth,
		area: studs.area + 2 * (width - 2 * p.wall + (depth - 2 * p.wall)) * cavityDepth,
		bounds: boxBounds,
	}
	const ringCenterZ = cavityDepth - ringHeight / 2 + p.ringOverlap
	const rings: Expectation[] = [-8, 0, 8].map((x) => ({
		volume: ringArea * ringHeight,
		area: ringPerimeter * ringHeight + 2 * ringArea,
		bounds: {
			min: [x - p.ringOuterRadius, -p.ringOuterRadius, ringCenterZ - ringHeight / 2],
			max: [x + p.ringOuterRadius, p.ringOuterRadius, ringCenterZ + ringHeight / 2],
		},
	}))
	const brick: Expectation = {
		volume: hollow.volume + 3 * ringArea * ringExposed,
		area: hollow.area + 3 * ringPerimeter * ringExposed,
		bounds: boxBounds,
	}
	return { studs, hollow, rings, brick }
}

function expectGeometry(
	diagnostics: PackedDiagnostics,
	expected: Expectation,
	label: string
): void {
	expect(diagnostics.signedVolume, `${label}: positive volume`).toBeGreaterThan(0)
	expect(
		Math.abs(diagnostics.signedVolume - expected.volume),
		`${label}: signed volume ${diagnostics.signedVolume} vs ${expected.volume}`
	).toBeLessThanOrEqual(expected.volume * 5e-6)
	expect(
		Math.abs(diagnostics.area - expected.area),
		`${label}: area ${diagnostics.area} vs ${expected.area}`
	).toBeLessThanOrEqual(expected.area * 1e-5)
	expect(diagnostics.bounds, `${label}: bounds present`).not.toBeNull()
	const diagonal = Math.hypot(
		expected.bounds.max[0] - expected.bounds.min[0],
		expected.bounds.max[1] - expected.bounds.min[1],
		expected.bounds.max[2] - expected.bounds.min[2]
	)
	const boundsTolerance = Math.max(diagonal, 1) * 2 ** -23
	for (const side of ['min', 'max'] as const) {
		for (let axis = 0; axis < 3; axis++) {
			expect(
				Math.abs(diagnostics.bounds![side][axis] - expected.bounds[side][axis]),
				`${label}: bounds ${side}[${axis}]`
			).toBeLessThanOrEqual(boundsTolerance)
		}
	}
}

async function brickOperands() {
	const { body, studs, cavity, ringOperands } = standardBrickOperands()
	const [bodyMesh, studMeshes, cavityMesh] = await Promise.all([
		body.compute(),
		Promise.all(studs.map((stud) => stud.compute())),
		cavity.compute(),
	])
	const rings = await Promise.all(
		ringOperands.map(async ({ outer, inner }) => ({
			outer: packedFromMesh(await outer.compute()),
			inner: packedFromMesh(await inner.compute()),
		}))
	)
	return {
		body: packedFromMesh(bodyMesh),
		studs: studMeshes.map(packedFromMesh),
		cavity: packedFromMesh(cavityMesh),
		rings,
	}
}

function reduceOnce(
	wasm: CsgWasm,
	operands: readonly PackedOperand[],
	operation: number
): PackedOutcome {
	const { positions, indices, offsets } = packOperands(operands)
	const result = wasm.csg_reduce(positions, indices, offsets, operation)
	try {
		const diagnostics = result.take_diagnostics()
		const vertices = result.take_vertices()
		const faces = result.take_faces()
		return { vertices, faces, diagnostics: JSON.parse(diagnostics) as PackedDiagnostics }
	} finally {
		result.free()
	}
}

const CLEAN_DEFECTS = {
	degenerateFaces: 0,
	duplicateFaces: 0,
	boundaryEdges: 0,
	nonManifoldEdges: 0,
	orientationEdges: 0,
}

it('resolves the brick graph in one packed call per operation with one read per buffer', async () => {
	const wasm = await loadCsg()
	wasm.debug_reset_instrumentation()
	const operands = await brickOperands()
	const entry = new PackedEntryRecorder(wasm.csg_reduce)

	const studs = entry.run('studs union', [operands.body, ...operands.studs], OPERATION.union)
	const hollow = entry.run(
		'cavity subtraction',
		[packedFromOutcome(studs), operands.cavity],
		OPERATION.subtract
	)
	const rings = operands.rings.map((ring, index) =>
		entry.run(`ring ${index} subtraction`, [ring.outer, ring.inner], OPERATION.subtract)
	)
	const brick = entry.run(
		'brick union',
		[packedFromOutcome(hollow), ...rings.map(packedFromOutcome)],
		OPERATION.union
	)
	const outcomes = [studs, hollow, ...rings, brick]
	for (const outcome of outcomes) {
		const vertexCount = outcome.vertices.length / 3
		expect(new Set(outcome.faces).size).toBe(vertexCount)
		expect(outcome.faces.every((index) => index < vertexCount)).toBe(true)
	}
	expect(brick.vertices.length / 3).toBe(1420)

	// One compute call per operation carries every operand: the nine-operand
	// stud union is a single invocation, not eight pairwise ones.
	expect(entry.calls.map((call) => call.operands)).toEqual([9, 2, 2, 2, 2, 4])
	expect(entry.calls.map((call) => call.outputTriangles)).toEqual([1634, 1636, 384, 384, 384, 2836])
	const studPacking = packOperands([operands.body, ...operands.studs])
	expect(entry.calls[0].inputTriangles).toBe(
		operands.body.indices.length / 3 +
			operands.studs.reduce((sum, stud) => sum + stud.indices.length / 3, 0)
	)
	expect(entry.calls[0].inputBytes).toBe(
		studPacking.positions.byteLength +
			studPacking.indices.byteLength +
			studPacking.offsets.byteLength
	)
	for (const call of entry.calls) {
		expect(call.reads, `${call.label} result reads`).toEqual({
			take_vertices: 1,
			take_faces: 1,
			take_diagnostics: 1,
			free: 1,
		})
	}
	expect(instrumentation(wasm)).toEqual({ packedCalls: 6, liveResults: 0 })

	const expected = analyticSteps()
	expectGeometry(studs.diagnostics, expected.studs, 'studs')
	expectGeometry(hollow.diagnostics, expected.hollow, 'cavity')
	for (const [index, ring] of rings.entries()) {
		expectGeometry(ring.diagnostics, expected.rings[index], `ring ${index}`)
	}
	expectGeometry(brick.diagnostics, expected.brick, 'brick')
	for (const outcome of outcomes) {
		expect(outcome.diagnostics.strategy, 'default strategy').toBe('grouped')
		expect(outcome.diagnostics.bspTruncations, 'bsp truncations').toBe(0)
		expect(outcome.diagnostics.defects, 'result defects').toEqual(CLEAN_DEFECTS)
	}

	// The production entry matches the diagnostic grouped entry exactly, step
	// for step (counts, metrics, repair counters, rejections).
	for (const [index, call] of entry.calls.entries()) {
		const { positions, indices, offsets } = call.packed
		const debug = wasm.debug_csg_reduce(positions, indices, offsets, call.operation, GROUPED)
		try {
			expect(JSON.parse(debug.diagnostics), `${call.label} grouped diagnostics`).toEqual(
				outcomes[index].diagnostics
			)
			expect(debug.faces.length / 3, `${call.label} grouped triangles`).toBe(
				outcomes[index].faces.length / 3
			)
		} finally {
			debug.free()
		}
	}

	const stl = serializeBinaryStl(toMesh(brick).verticed as unknown as readonly StlTriangle[])
	expect(checkBinaryStl(new Uint8Array(stl))).toMatchObject({
		triangleCount: 2836,
		badEdges: 0,
		boundaryEdges: 0,
		nonManifoldEdges: 0,
		sameDirectionEdges: 0,
		degenerateTriangles: 0,
	})
})

it('moves each result buffer once, releases the handle and keeps transferred arrays', async () => {
	const wasm = await loadCsg()
	wasm.debug_reset_instrumentation()
	const { positions, indices, offsets } = packOperands([
		boxOperand(0, 0, 0, 1),
		boxOperand(2, 0, 0, 1),
	])
	const result = wasm.csg_reduce(positions, indices, offsets, OPERATION.union)
	expect(instrumentation(wasm)).toEqual({ packedCalls: 1, liveResults: 1 })

	const diagnostics = JSON.parse(result.take_diagnostics()) as PackedDiagnostics
	const vertices = result.take_vertices()
	const faces = result.take_faces()
	expect(result.take_diagnostics()).toBe('')
	expect(result.take_vertices().length).toBe(0)
	expect(result.take_faces().length).toBe(0)
	result.free()
	expect(instrumentation(wasm)).toEqual({ packedCalls: 1, liveResults: 0 })

	// The transferred arrays are JS-owned copies: still intact after free().
	expect(faces.length / 3).toBe(24)
	expect(vertices.length).toBeGreaterThan(0)
	expect(diagnostics.finalTriangles).toBe(24)
	expect(diagnostics.operation).toBe('union')
	expect(diagnostics.defects).toEqual(CLEAN_DEFECTS)
})

it('keeps single-operand identity and empty results at the packed boundary', async () => {
	const wasm = await loadCsg()
	const box = boxOperand(0, 0, 0, 1)
	const single = reduceOnce(wasm, [box], OPERATION.subtract)
	expect(single.faces.length / 3).toBe(12)
	expect(single.diagnostics.stepTriangles).toEqual([])
	expect(single.diagnostics.finalTriangles).toBe(12)
	expect(single.diagnostics.strategy).toBe('grouped')
	expect(single.diagnostics.defects).toEqual(CLEAN_DEFECTS)
	expect([...single.vertices].sort((a, b) => a - b)).toEqual(
		[...box.positions].sort((a, b) => a - b)
	)

	const empty = reduceOnce(wasm, [], OPERATION.union)
	expect(empty.faces.length).toBe(0)
	expect(empty.vertices.length).toBe(0)
	expect(empty.diagnostics.finalTriangles).toBe(0)
	expect(empty.diagnostics.bounds).toBeNull()
	expect(empty.diagnostics.signedVolume).toBe(0)
	expect(empty.diagnostics.area).toBe(0)
})

it('preserves subtraction operand order in the packed entry', async () => {
	const wasm = await loadCsg()
	const a = boxOperand(0, 0, 0, 10)
	const b = boxOperand(2, 2, 2, 2)
	const c = boxOperand(6, 2, 2, 2)

	// A - B - C: two internal holes, 1000 - 8 - 8.
	const ordered = reduceOnce(wasm, [a, b, c], OPERATION.subtract)
	expect(Math.abs(ordered.diagnostics.signedVolume - 984)).toBeLessThan(1e-6)
	// C - B - A: C survives B then lies inside A, so the result is empty.
	const reversed = reduceOnce(wasm, [c, b, a], OPERATION.subtract)
	expect(reversed.faces.length).toBe(0)
	expect(reversed.diagnostics.signedVolume).toBe(0)

	const cut = reduceOnce(wasm, [a, b], OPERATION.subtract)
	expect(Math.abs(cut.diagnostics.signedVolume - 992)).toBeLessThan(1e-6)
	const inverted = reduceOnce(wasm, [b, a], OPERATION.subtract)
	expect(inverted.faces.length).toBe(0)
})

it('rejects malformed packed buffers and unknown operations', async () => {
	const wasm = await loadCsg()
	const box = boxOperand(0, 0, 0, 1)
	const { positions, indices, offsets } = packOperands([box, box])
	expect(() => wasm.csg_reduce(positions, indices, offsets, 9)).toThrow(/Unknown operation code 9/)
	expect(() => wasm.csg_reduce(positions, indices, new Uint32Array([1, 24]), 0)).toThrow(
		/Invalid packed operands/
	)
	expect(() => wasm.csg_reduce(new Float32Array([0]), indices, offsets, 0)).toThrow(
		/Invalid packed operands/
	)
	const outOfRange = new Uint32Array(indices)
	outOfRange[3] = 99
	expect(() => wasm.csg_reduce(positions, outOfRange, offsets, 0)).toThrow(
		/Invalid packed operands/
	)
})
