import { expect, it } from 'vitest'
import { readWasmBytes } from '../algorithms/wasm'
import type { AMesh } from '../core/types'
import { v3 } from '../core/types/builders'
import { Mesh } from '../core/types/mesh'
import { type StlTriangle, serializeBinaryStl } from '../io/binary-stl'
import { checkBinaryStl } from './boolean-quality-support'
import { standardBrickOperands, standardBrickParameters } from './standard-brick-fixture'

// Strategy benchmark for the reduction experiments in
// `crates/ts-csg/src/reduction.rs` (openspec optimize-boolean-performance
// task 3.2). The same ordered operands run through every strategy through the
// diagnostic `debug_csg_reduce` WASM entry so peak/final triangles, elapsed
// time, validation metrics and exact-coordinate STL checks are comparable.
//
// `REDUCTION_STRATEGIES=sequential,grouped` restricts the run to a subset for
// diagnostic probing; the default runs every strategy.

const OPERATION = { union: 0, intersect: 1, subtract: 2 } as const
const STRATEGIES = [
	{ name: 'sequential', code: 0 },
	{ name: 'grouped', code: 1 },
	{ name: 'balanced', code: 2 },
	{ name: 'interacting', code: 3 },
	{ name: 'intermediate', code: 4 },
] as const

type StrategyName = (typeof STRATEGIES)[number]['name']

interface PackedOperand {
	positions: Float32Array
	indices: Uint32Array
}

interface ReductionDiagnostics {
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
		droppedFaces: number
		weldedVertices: number
		splitFaces: number
		removedDuplicateFaces: number
		removedIncidentFaces: number
		collapsedSlivers: number
		flippedFaces: number
		simplifiedFaces: number
		rejections: [string, string][]
	}
}

interface ReductionOutcome {
	positions: Float32Array
	indices: Uint32Array
	diagnostics: ReductionDiagnostics
	elapsedMs: number
}

type WasmReduce = (
	positions: Float32Array,
	indices: Uint32Array,
	offsets: Uint32Array,
	operation: number,
	strategy: number
) => {
	vertices: Float32Array
	faces: Uint32Array
	diagnostics: string
	free(): void
}

interface PackedOperands {
	positions: Float32Array
	indices: Uint32Array
	offsets: Uint32Array
}

function packedFromMesh(mesh: AMesh): PackedOperand {
	const positions: number[] = []
	for (const vector of mesh.vectors) positions.push(vector.x, vector.y, vector.z)
	const indices: number[] = []
	for (const face of mesh.faces) indices.push(face[0], face[1], face[2])
	return { positions: new Float32Array(positions), indices: new Uint32Array(indices) }
}

function packedFromOutcome(outcome: ReductionOutcome): PackedOperand {
	return { positions: outcome.positions, indices: outcome.indices }
}

function packOperands(operands: readonly PackedOperand[]): PackedOperands {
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

function selectedStrategies(): readonly (typeof STRATEGIES)[number][] {
	const raw = process.env.REDUCTION_STRATEGIES
	if (!raw) return STRATEGIES
	const names = raw.split(',').map((name) => name.trim())
	const selected = STRATEGIES.filter((strategy) => names.includes(strategy.name))
	if (selected.length === 0) throw new Error(`No known strategy in REDUCTION_STRATEGIES=${raw}`)
	return selected
}

async function loadReduce(): Promise<WasmReduce> {
	const wasm = (await import('../../public/ts-csg-wasm/ts_csg.js')) as unknown as {
		default(init: { module_or_path: ArrayBuffer }): Promise<void>
		debug_csg_reduce: WasmReduce
	}
	await wasm.default({
		module_or_path: await readWasmBytes('../../public/ts-csg-wasm/ts_csg_bg.wasm'),
	})
	return wasm.debug_csg_reduce
}

async function reduce(
	wasm: WasmReduce,
	operands: readonly PackedOperand[],
	operation: number,
	strategy: number,
	label: string
): Promise<ReductionOutcome> {
	const { positions, indices, offsets } = packOperands(operands)
	const started = performance.now()
	const result = wasm(positions, indices, offsets, operation, strategy)
	const elapsedMs = performance.now() - started
	try {
		const outcome = {
			positions: Float32Array.from(result.vertices),
			indices: Uint32Array.from(result.faces),
			diagnostics: JSON.parse(result.diagnostics) as ReductionDiagnostics,
			elapsedMs,
		}
		const d = outcome.diagnostics
		console.log(
			`[strategy] ${d.strategy} | ${label} | peak=${d.peakTriangles} final=${d.finalTriangles} ${elapsedMs.toFixed(0)}ms ` +
				`| boundary=${d.defects.boundaryEdges} nonManifold=${d.defects.nonManifoldEdges} orientation=${d.defects.orientationEdges} ` +
				`duplicate=${d.defects.duplicateFaces} degenerate=${d.defects.degenerateFaces} | steps=${JSON.stringify(d.stepTriangles)}`
		)
		return outcome
	} finally {
		result.free()
	}
}

function toMesh(outcome: ReductionOutcome): Mesh {
	const vertexCount = outcome.positions.length / 3
	const vectors = Array.from({ length: vertexCount }, (_, i) =>
		v3(outcome.positions[3 * i], outcome.positions[3 * i + 1], outcome.positions[3 * i + 2])
	)
	const faces: [number, number, number][] = Array.from(
		{ length: outcome.indices.length / 3 },
		(_, i) => [outcome.indices[3 * i], outcome.indices[3 * i + 1], outcome.indices[3 * i + 2]]
	)
	return Mesh.preservingTopology(faces, vectors)
}

function stlCheck(outcome: ReductionOutcome) {
	const mesh = toMesh(outcome)
	const bytes = serializeBinaryStl(mesh.verticed as unknown as readonly StlTriangle[])
	return checkBinaryStl(new Uint8Array(bytes))
}

interface StrategyResult {
	strategy: StrategyName
	studs: ReductionOutcome
	hollow: ReductionOutcome
	rings: ReductionOutcome[]
	brick: ReductionOutcome
	totalMs: number
}

interface BrickOperands {
	body: PackedOperand
	studs: PackedOperand[]
	cavity: PackedOperand
	rings: { outer: PackedOperand; inner: PackedOperand }[]
}

let operandsCache: BrickOperands | null = null

async function brickOperands(): Promise<BrickOperands> {
	if (!operandsCache) {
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
		operandsCache = {
			body: packedFromMesh(bodyMesh),
			studs: studMeshes.map(packedFromMesh),
			cavity: packedFromMesh(cavityMesh),
			rings,
		}
	}
	return operandsCache
}

async function runBrick(
	wasm: WasmReduce,
	operands: BrickOperands,
	strategy: (typeof STRATEGIES)[number]
): Promise<StrategyResult> {
	const studs = await reduce(
		wasm,
		[operands.body, ...operands.studs],
		OPERATION.union,
		strategy.code,
		'studs union (9)'
	)
	const hollow = await reduce(
		wasm,
		[packedFromOutcome(studs), operands.cavity],
		OPERATION.subtract,
		strategy.code,
		'cavity subtract (2)'
	)
	const rings: ReductionOutcome[] = []
	for (const [index, ring] of operands.rings.entries()) {
		rings.push(
			await reduce(
				wasm,
				[ring.outer, ring.inner],
				OPERATION.subtract,
				strategy.code,
				`ring ${index} subtract (2)`
			)
		)
	}
	const brick = await reduce(
		wasm,
		[packedFromOutcome(hollow), ...rings.map(packedFromOutcome)],
		OPERATION.union,
		strategy.code,
		'brick union (4)'
	)
	return {
		strategy: strategy.name,
		studs,
		hollow,
		rings,
		brick,
		totalMs:
			studs.elapsedMs +
			hollow.elapsedMs +
			rings.reduce((sum, ring) => sum + ring.elapsedMs, 0) +
			brick.elapsedMs,
	}
}

interface Expectation {
	volume: number
	area: number
	bounds: { min: [number, number, number]; max: [number, number, number] }
}

// Independent polygonal reference (baseline.md): regular 48-gon areas and
// perimeters, the cavity box and the annulus rings embedded into the roof.
function analyticSteps() {
	const p = standardBrickParameters
	const n = p.segments
	const polygonArea = (r: number) => (n / 2) * r * r * Math.sin((2 * Math.PI) / n)
	const polygonPerimeter = (r: number) => n * 2 * r * Math.sin(Math.PI / n)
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
		// The cavity ceiling replaces its equal opening at the base.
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
		// The exposed ring walls replace the cavity ceiling footprints they cover.
		area: hollow.area + 3 * ringPerimeter * ringExposed,
		bounds: boxBounds,
	}
	return { studs, hollow, rings, brick }
}

/**
 * Tolerances for comparing the exported f32 geometry with the f64 analytic
 * reference: signed volume within 5e-6 relative (f32 intersection vertices of
 * the 200k-triangle sequential results accumulate up to ~1.4e-6; the grouped
 * path stays below 1e-6), area within 1e-5 relative (f32 output quantization
 * of curved facets contributes up to ~2e-6) and referenced bounds within f32
 * coordinate quantization of the analytic values, max(diagonal, 1) * 2^-23.
 *
 * `intermediate` cleans after every fold, so each step also inherits the
 * repair stages' 1e-4 relative volume guard and the sliver-collapse area
 * change; its geometry tolerance is therefore 1e-4 relative for volume and
 * area. The other strategies clean only the final mesh.
 */
function expectMatchesReference(
	candidate: ReductionDiagnostics,
	expected: Expectation,
	label: string,
	intermediate = false
): void {
	const volumeTolerance = intermediate ? 1e-4 : 5e-6
	const areaTolerance = intermediate ? 1e-4 : 1e-5
	expect(candidate.signedVolume, `${label}: positive volume`).toBeGreaterThan(0)
	expect(
		Math.abs(candidate.signedVolume - expected.volume),
		`${label}: signed volume ${candidate.signedVolume} vs ${expected.volume}`
	).toBeLessThanOrEqual(expected.volume * volumeTolerance)
	expect(
		Math.abs(candidate.area - expected.area),
		`${label}: area ${candidate.area} vs ${expected.area}`
	).toBeLessThanOrEqual(expected.area * areaTolerance)
	expect(candidate.bounds, `${label}: bounds present`).not.toBeNull()
	const diagonal = Math.hypot(
		expected.bounds.max[0] - expected.bounds.min[0],
		expected.bounds.max[1] - expected.bounds.min[1],
		expected.bounds.max[2] - expected.bounds.min[2]
	)
	const boundsTolerance = Math.max(diagonal, 1) * 2 ** -23
	for (const side of ['min', 'max'] as const) {
		for (let axis = 0; axis < 3; axis++) {
			expect(
				Math.abs(candidate.bounds![side][axis] - expected.bounds[side][axis]),
				`${label}: bounds ${side}[${axis}]`
			).toBeLessThanOrEqual(boundsTolerance)
		}
	}
}

it(
	'reduces the brick graph to the reference geometry with every strategy',
	async () => {
		const wasm = await loadReduce()
		const operands = await brickOperands()
		const results: StrategyResult[] = []
		for (const strategy of selectedStrategies()) {
			results.push(await runBrick(wasm, operands, strategy))
		}
		const expected = analyticSteps()
		for (const result of results) {
			const error = (candidate: ReductionDiagnostics, reference: Expectation) =>
				`dVol=${((candidate.signedVolume - reference.volume) / reference.volume).toExponential(2)} ` +
				`dArea=${((candidate.area - reference.area) / reference.area).toExponential(2)}`
			const repair = (outcome: ReductionOutcome) =>
				`r${outcome.diagnostics.repair.passes}/w${outcome.diagnostics.repair.weldedVertices}` +
				`/d${outcome.diagnostics.repair.removedDuplicateFaces}` +
				`/i${outcome.diagnostics.repair.removedIncidentFaces}` +
				`/s${outcome.diagnostics.repair.collapsedSlivers}` +
				`/f${outcome.diagnostics.repair.flippedFaces}` +
				`/m${outcome.diagnostics.repair.simplifiedFaces}` +
				`/x${outcome.diagnostics.repair.rejections.length}`
			console.log(`[strategy] ${result.strategy} REPAIR brick ${repair(result.brick)}`)
			console.log(
				`[strategy] ${result.strategy} TOTAL ${result.totalMs.toFixed(0)}ms ` +
					`| studs ${error(result.studs.diagnostics, expected.studs)} ` +
					`| cavity ${error(result.hollow.diagnostics, expected.hollow)} ` +
					`| ring0 ${error(result.rings[0].diagnostics, expected.rings[0])} ` +
					`| brick ${error(result.brick.diagnostics, expected.brick)}`
			)
			console.log(
				`[strategy] ${result.strategy} studs STL ${JSON.stringify(stlCheck(result.studs))}`
			)
			console.log(
				`[strategy] ${result.strategy} brick STL ${JSON.stringify(stlCheck(result.brick))}`
			)
		}

		for (const result of results) {
			const studsStl = stlCheck(result.studs)
			const brickStl = stlCheck(result.brick)
			expect(studsStl.badEdges, `${result.strategy} studs STL watertight`).toBe(0)
			expect(brickStl.badEdges, `${result.strategy} brick STL watertight`).toBe(0)
			for (const [name, diagnostics] of [
				['studs', result.studs.diagnostics],
				['cavity', result.hollow.diagnostics],
				...result.rings.map((ring, index) => [`ring${index}`, ring.diagnostics] as const),
				['brick', result.brick.diagnostics],
			] as const) {
				// The selected default (grouped) strategy never truncates a BSP
				// tree; the deep sequential/interacting trees do hit the depth
				// cap, which is why the flag exists (recorded in the benchmark).
				if (result.strategy === 'grouped') {
					expect(diagnostics.bspTruncations, `${result.strategy} ${name} bsp truncations`).toBe(0)
				}
				if (diagnostics.bspTruncations > 0) {
					console.log(
						`[strategy] ${result.strategy} ${name} bsp truncations=${diagnostics.bspTruncations}`
					)
				}
			}
			for (const defect of [
				result.studs.diagnostics.defects,
				result.hollow.diagnostics.defects,
				...result.rings.map((ring) => ring.diagnostics.defects),
				result.brick.diagnostics.defects,
			]) {
				expect(defect, `${result.strategy} defects`).toEqual({
					degenerateFaces: 0,
					duplicateFaces: 0,
					boundaryEdges: 0,
					nonManifoldEdges: 0,
					orientationEdges: 0,
				})
			}
			if (result.strategy === 'grouped') {
				// Exact counts match the native
				// `grouped_brick_reduction_matches_reference_geometry` test on the
				// same packed fixture: native and WASM agree.
				expect(result.studs.diagnostics.finalTriangles, 'grouped studs count').toBe(1634)
				expect(result.hollow.diagnostics.finalTriangles, 'grouped hollow count').toBe(1636)
				for (const ring of result.rings) {
					expect(ring.diagnostics.finalTriangles, 'grouped ring count').toBe(384)
				}
				expect(result.brick.diagnostics.finalTriangles, 'grouped brick count').toBe(2836)
				expect(
					result.studs.diagnostics.finalTriangles,
					'grouped studs ceiling'
				).toBeLessThanOrEqual(1700)
				expect(
					result.brick.diagnostics.finalTriangles,
					'grouped brick ceiling'
				).toBeLessThanOrEqual(5000)
				expect(
					result.brick.diagnostics.repair.simplifiedFaces,
					'grouped brick simplification'
				).toBeGreaterThan(0)
			}
			const intermediate = result.strategy === 'intermediate'
			expectMatchesReference(
				result.studs.diagnostics,
				expected.studs,
				`${result.strategy} studs`,
				intermediate
			)
			expectMatchesReference(
				result.hollow.diagnostics,
				expected.hollow,
				`${result.strategy} cavity`,
				intermediate
			)
			for (const [index, ring] of result.rings.entries()) {
				expectMatchesReference(
					ring.diagnostics,
					expected.rings[index],
					`${result.strategy} ring ${index}`,
					intermediate
				)
			}
			expectMatchesReference(
				result.brick.diagnostics,
				expected.brick,
				`${result.strategy} brick`,
				intermediate
			)
			expect(stlCheck(result.studs).triangleCount).toBe(result.studs.diagnostics.finalTriangles)
			expect(stlCheck(result.brick).triangleCount).toBe(result.brick.diagnostics.finalTriangles)
		}
	},
	30 * 60 * 1000
)
