import { expect, it } from 'vitest'
import { readWasmBytes } from '../algorithms/wasm'
import { analyzePack, packMeshForTransfer } from '../client/lib/pack'
import { analyzeGeometry } from '../core/geometry-utils'
import type { AMesh } from '../core/types'
import { v3 } from '../core/types/builders'
import { Mesh } from '../core/types/mesh'
import { standardBrickOperands, standardBrickReference } from './standard-brick-fixture'

// Task 1.4 stage profile for the standard brick reduction (benchmark spec:
// "Profile the reduction"). One fresh WASM instance, the six production
// steps of the example graph through `csg_reduce`, one packed call per step.
// It separates JavaScript packing, the Rust compute call (BSP reduction,
// topology, cleanup, simplification, diagnostics validation), result
// conversion (`take_*` + free), transfer bytes, invocation counts and
// process memory. Timings are wall clock on the reference machine; the
// geometry counts and bytes are deterministic and asserted.

const OPERATION = { union: 0, subtract: 2 } as const
const STEPS = [
	{ label: 'studs union (9)', operands: 9, operation: OPERATION.union, final: 1634 },
	{ label: 'cavity subtract (2)', operands: 2, operation: OPERATION.subtract, final: 1636 },
	{ label: 'ring -8 subtract (2)', operands: 2, operation: OPERATION.subtract, final: 384 },
	{ label: 'ring 0 subtract (2)', operands: 2, operation: OPERATION.subtract, final: 384 },
	{ label: 'ring 8 subtract (2)', operands: 2, operation: OPERATION.subtract, final: 384 },
	{ label: 'brick union (4)', operands: 4, operation: OPERATION.union, final: 2836 },
] as const

interface PackedOperand {
	positions: Float32Array
	indices: Uint32Array
}

interface StepSample {
	label: string
	packMs: number
	computeMs: number
	readMs: number
	inputBytes: number
	outputBytes: number
	invocations: number
	peakTriangles: number
	finalTriangles: number
	stepTriangles: number[]
	repairPasses: number
	simplifiedFaces: number
	weldedVertices: number
	splitFaces: number
	rejectedStages: number
}

interface GraphResult {
	brick: PackedOperand
	steps: StepSample[]
	packedCalls: number
	liveResults: number
}

function packedFromMesh(mesh: AMesh): PackedOperand {
	const positions: number[] = []
	for (const vector of mesh.vectors) positions.push(vector.x, vector.y, vector.z)
	const indices: number[] = []
	for (const face of mesh.faces) indices.push(face[0], face[1], face[2])
	return { positions: Float32Array.from(positions), indices: Uint32Array.from(indices) }
}

function packOperands(operands: readonly PackedOperand[]) {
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
	for (const [index, operand] of operands.entries()) {
		positions.set(operand.positions, vertexBase * 3)
		for (let i = 0; i < operand.indices.length; i++) {
			indices[indexBase + i] = operand.indices[i] + vertexBase
		}
		vertexBase += operand.positions.length / 3
		indexBase += operand.indices.length
		offsets[index + 1] = indexBase / 3
	}
	return { positions, indices, offsets }
}

function median(values: number[]): number {
	const sorted = [...values].sort((a, b) => a - b)
	const middle = Math.floor(sorted.length / 2)
	return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

function toMesh(positions: Float32Array, indices: Uint32Array): Mesh {
	const vertexCount = positions.length / 3
	const vectors = Array.from({ length: vertexCount }, (_, i) =>
		v3(positions[3 * i], positions[3 * i + 1], positions[3 * i + 2])
	)
	const faces: [number, number, number][] = Array.from({ length: indices.length / 3 }, (_, i) => [
		indices[3 * i],
		indices[3 * i + 1],
		indices[3 * i + 2],
	])
	return Mesh.preservingTopology(faces, vectors)
}

it('profiles the standard brick reduction stages, bytes, invocations and memory', async () => {
	const wasm = (await import('../../public/ts-csg-wasm/ts_csg.js')) as any
	await wasm.default({
		module_or_path: await readWasmBytes('../../public/ts-csg-wasm/ts_csg_bg.wasm'),
	})
	const { body, studs, cavity, ringOperands } = standardBrickOperands()
	const [bodyMesh, studMeshes, cavityMesh] = await Promise.all([
		body.compute(),
		Promise.all(studs.map((stud) => stud.compute())),
		cavity.compute(),
	])
	const packedBody = packedFromMesh(bodyMesh)
	const packedStuds = studMeshes.map(packedFromMesh)
	const packedCavity = packedFromMesh(cavityMesh)
	const packedRings = await Promise.all(
		ringOperands.map(async ({ outer, inner }) => ({
			outer: packedFromMesh(await outer.compute()),
			inner: packedFromMesh(await inner.compute()),
		}))
	)

	const runGraph = (): GraphResult => {
		const steps: StepSample[] = []
		const runStep = (index: number, operands: PackedOperand[]): PackedOperand => {
			const step = STEPS[index]
			const packStart = performance.now()
			const packed = packOperands(operands)
			const packMs = performance.now() - packStart
			const callsBefore = JSON.parse(wasm.debug_instrumentation()).packedCalls
			const computeStart = performance.now()
			const result = wasm.csg_reduce(
				packed.positions,
				packed.indices,
				packed.offsets,
				step.operation
			)
			const computeMs = performance.now() - computeStart
			const readStart = performance.now()
			const diagnostics = JSON.parse(result.take_diagnostics())
			const vertices: Float32Array = result.take_vertices()
			const faces: Uint32Array = result.take_faces()
			result.free()
			const readMs = performance.now() - readStart
			const callsAfter = JSON.parse(wasm.debug_instrumentation()).packedCalls
			steps.push({
				label: step.label,
				packMs,
				computeMs,
				readMs,
				inputBytes:
					packed.positions.byteLength + packed.indices.byteLength + packed.offsets.byteLength,
				outputBytes: vertices.byteLength + faces.byteLength,
				invocations: callsAfter - callsBefore,
				peakTriangles: diagnostics.peakTriangles,
				finalTriangles: diagnostics.finalTriangles,
				stepTriangles: diagnostics.stepTriangles,
				repairPasses: diagnostics.repair.passes,
				simplifiedFaces: diagnostics.repair.simplifiedFaces,
				weldedVertices: diagnostics.repair.weldedVertices,
				splitFaces: diagnostics.repair.splitFaces,
				rejectedStages: diagnostics.repair.rejections.length,
			})
			return { positions: vertices, indices: faces }
		}
		const studsOutcome = runStep(0, [packedBody, ...packedStuds])
		const hollowOutcome = runStep(1, [studsOutcome, packedCavity])
		const ringOutcomes: PackedOperand[] = []
		for (const index of [2, 3, 4]) {
			const ring = packedRings[index - 2]
			ringOutcomes.push(runStep(index, [ring.outer, ring.inner]))
		}
		const brick = runStep(5, [hollowOutcome, ...ringOutcomes])
		const instrumentation = JSON.parse(wasm.debug_instrumentation())
		return {
			brick,
			steps,
			packedCalls: instrumentation.packedCalls,
			liveResults: instrumentation.liveResults,
		}
	}

	wasm.debug_reset_instrumentation()
	runGraph() // warm-up: WASM instantiation, inline caches, allocator
	const baselineMemory = process.memoryUsage()
	wasm.debug_reset_instrumentation()
	const samples: GraphResult[] = []
	const memory: Record<string, number>[] = []
	for (let run = 0; run < 3; run++) {
		wasm.debug_reset_instrumentation()
		const before = process.memoryUsage()
		samples.push(runGraph())
		const after = process.memoryUsage()
		memory.push({
			rss: after.rss - before.rss,
			heapUsed: after.heapUsed - before.heapUsed,
			external: after.external - before.external,
			arrayBuffers: after.arrayBuffers - before.arrayBuffers,
		})
	}
	const last = samples[samples.length - 1]
	expect(last.steps.map((step) => step.label)).toEqual(STEPS.map((step) => step.label))
	expect(last.steps.map((step) => step.finalTriangles)).toEqual(STEPS.map((step) => step.final))
	for (const sample of last.steps) {
		expect(sample.invocations, `${sample.label} invocations`).toBe(1)
		expect(sample.peakTriangles, `${sample.label} peak`).toBeGreaterThanOrEqual(
			sample.finalTriangles
		)
	}
	expect(last.packedCalls).toBe(6)
	expect(last.liveResults).toBe(0)

	// External validation of the exported mesh and the preview worker's
	// canonical analysis path (pack, transfer, unpack, analyze).
	const mesh = toMesh(last.brick.positions, last.brick.indices)
	const reference = standardBrickReference().brick
	const analyzeStart = performance.now()
	const stats = analyzeGeometry(mesh)
	const analyzeMs = performance.now() - analyzeStart
	expect(stats.faceCount).toBe(2836)
	expect(stats.printability).toBe('printable')
	expect(Math.abs(stats.signedVolume - reference.volume)).toBeLessThanOrEqual(
		reference.volume * 5e-6
	)
	const packStart = performance.now()
	const { pack } = packMeshForTransfer(mesh, { analyze: false })
	const transferPackMs = performance.now() - packStart
	const previewAnalyzeStart = performance.now()
	const previewStats = analyzePack(pack)
	const previewAnalyzeMs = performance.now() - previewAnalyzeStart
	expect(previewStats.faceCount).toBe(2836)

	const perStep = STEPS.map((step, index) => {
		const runs = samples.map((sample) => sample.steps[index])
		return {
			label: step.label,
			operands: step.operands,
			packMs: median(runs.map((run) => run.packMs)),
			computeMs: median(runs.map((run) => run.computeMs)),
			readMs: median(runs.map((run) => run.readMs)),
			inputBytes: runs[0].inputBytes,
			outputBytes: runs[0].outputBytes,
			invocations: runs[0].invocations,
			peakTriangles: runs[0].peakTriangles,
			finalTriangles: runs[0].finalTriangles,
			stepTriangles: runs[0].stepTriangles,
			repairPasses: runs[0].repairPasses,
			simplifiedFaces: runs[0].simplifiedFaces,
			weldedVertices: runs[0].weldedVertices,
			splitFaces: runs[0].splitFaces,
			rejectedStages: runs[0].rejectedStages,
		}
	})
	const total = perStep.reduce(
		(acc, step) => ({
			packMs: acc.packMs + step.packMs,
			computeMs: acc.computeMs + step.computeMs,
			readMs: acc.readMs + step.readMs,
			inputBytes: acc.inputBytes + step.inputBytes,
			outputBytes: acc.outputBytes + step.outputBytes,
			invocations: acc.invocations + step.invocations,
			peakTriangles: Math.max(acc.peakTriangles, step.peakTriangles),
		}),
		{
			packMs: 0,
			computeMs: 0,
			readMs: 0,
			inputBytes: 0,
			outputBytes: 0,
			invocations: 0,
			peakTriangles: 0,
		}
	)
	console.log(
		`[stage-profile] ${JSON.stringify({
			perStep,
			total,
			analyzeMs,
			transferPackMs,
			previewAnalyzeMs,
			memory,
			baselineMemory,
			samples: 3,
			warmup: 1,
		})}`
	)
	expect(perStep.length).toBe(6)
}, 120_000)
