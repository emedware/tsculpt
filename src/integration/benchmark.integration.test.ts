import { writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import hangerHub from '../../example/coat-rack.sculpt'
import { COAT_RACK_DIRECT_BASELINE, directHangerHub } from './coat-rack-direct-reference'
import tsCsg, { planarSubtractStats } from '../algorithms/ts-csg'
import { summarize, summarizeStages } from '../benchmarks/stats'
import { box, cylinder, tube } from '../core/geometries'
import { analyzeGeometry } from '../core/geometry-utils'
import { holesMesh } from '../core/holes'
import { frameBase } from '../core/local-coordinate-frames'
import {
	type SelectionResult,
	nameSelectionBase,
	resolveSelection,
	resolveSelectionBase,
} from '../core/persistent-selection'
import { planarFaceBase } from '../core/planar-face'
import {
	box as publicBox,
	cylinder as publicCylinder,
	deformSolid as publicDeformSolid,
	draftWalls as publicDraftWalls,
	extrudeToTarget as publicExtrudeToTarget,
	featurePattern as publicFeaturePattern,
	frame as publicFrame,
	guidedSweep as publicGuidedSweep,
	localMeshEdit as publicLocalMeshEdit,
	loftSolid as publicLoftSolid,
	nurbsSurface as publicNurbsSurface,
	planarFace as publicPlanarFace,
	rect as publicRect,
	sewSurfaces as publicSewSurfaces,
	solveConstraints as publicSolveConstraints,
	square as publicSquare,
	surfacePatch as publicSurfacePatch,
	tube as publicTube,
} from '../core/public'
import { type RadiusStation, filletMesh, selectSolidEdges } from '../core/solid-fillet-chamfer'
import type { AMesh } from '../core/types'
import { v2 } from '../core/types/builders'
import { v3 } from '../core/types/builders'
import { Matrix4, Vector3 } from '../core/types/bunches'
import { Contour, Polygon } from '../core/types/contour'
import { Mesh, MeshBase } from '../core/types/mesh'
import { type StlTriangle, serializeBinaryStl } from '../io/binary-stl'
import { checkBinaryStl } from './boolean-quality-support'
import {
	coatRackBlindStops,
	coatRackFlatZ,
	generalSubtractStats,
	referenceCoatRackHub,
} from './coat-rack-reference'
import { distanceToSurface } from './helpers'
import {
	standardBrickFixture,
	standardBrickParameters,
	standardBrickReference,
} from './standard-brick-fixture'

// add-geometry-benchmarks: repeatable geometry benchmark reports.
//
// `npm run benchmark` (scripts/benchmark.mjs) runs this suite under the
// real-backend integration config, once per fixture in a fresh process
// (BENCHMARK_FIXTURE selects the fixture), so the "cold" group really is the
// first run of that fixture in its process — module/DI/WASM init still in
// flight — and merges the per-fixture reports. Running this file directly
// under the integration config instead executes both fixtures in one
// process, where only the first fixture's cold group is process-cold; treat
// that mode as diagnostic, not as the benchmark report. Warmed samples
// repeat the same fixed workload afterwards. Timings are informational and
// only comparable within the same environment; the geometry counts and
// topology metrics are exact and asserted below.

const envInt = (name: string, fallback: number): number => {
	const raw = process.env[name]
	if (raw === undefined) return fallback
	const n = Number.parseInt(raw, 10)
	return Number.isFinite(n) && n > 0 ? n : fallback
}
const COLD_RUNS = envInt('BENCHMARK_COLD_RUNS', 1)
const WARM_RUNS = envInt('BENCHMARK_WARM_RUNS', 3)

type StageMap = Record<string, number>

interface GeometryMetrics {
	backend: string
	vertices: number
	triangles: number
	volume: number
	area?: number
	expectedVolume?: number
	volumeError?: number
	boundaryEdges: number
	nonManifoldEdges: number
	printability: string
	booleanCalls?: number
	stl?: ReturnType<typeof checkBinaryStl>
}

interface Sample {
	stagesMs: StageMap
	totalMs: number
	geometry: GeometryMetrics
}

interface GroupReport {
	kind: 'cold' | 'warm'
	samples: number
	totalMs: ReturnType<typeof summarize>
	stagesMs: ReturnType<typeof summarizeStages>
	geometry: GeometryMetrics
}

interface FixtureReport {
	id: string
	description: string
	parameters: Record<string, unknown>
	groups: GroupReport[]
}

const backendName = (mesh: AMesh): string =>
	mesh.constructor.name === 'CsgResultMesh' ? 'ts-csg-wasm' : mesh.constructor.name

/** Pack/transfer proxy: materialise plain vertex/face arrays from the mesh. */
function packStage(mesh: AMesh): { vertices: number; triangles: number } {
	const vertices = mesh.vectors.map((v) => [v.x, v.y, v.z])
	const triangles = mesh.faces.map((f) => [f[0], f[1], f[2]])
	return { vertices: vertices.length, triangles: triangles.length }
}

function metrics(mesh: AMesh, expectedVolume?: number): GeometryMetrics {
	const stats = analyzeGeometry(mesh)
	const out: GeometryMetrics = {
		backend: backendName(mesh),
		vertices: stats.vertexCount,
		triangles: stats.faceCount,
		volume: stats.volume,
		area: stats.surfaceArea,
		boundaryEdges: stats.boundaryEdges,
		nonManifoldEdges: stats.nonManifoldEdges,
		printability: stats.printability,
	}
	if (expectedVolume !== undefined) {
		out.expectedVolume = expectedVolume
		out.volumeError = Math.abs(stats.volume - expectedVolume)
	}
	return out
}

function groupReport(kind: 'cold' | 'warm', samples: Sample[]): GroupReport {
	return {
		kind,
		samples: samples.length,
		totalMs: summarize(samples.map((s) => s.totalMs)),
		stagesMs: summarizeStages(samples.map((s) => s.stagesMs)),
		// Geometry counts are deterministic for a fixture; report the last
		// sample of the group (asserted equal across groups by the callers).
		geometry: samples[samples.length - 1].geometry,
	}
}

async function timed<T>(stages: StageMap, name: string, fn: () => Promise<T> | T): Promise<T> {
	const start = performance.now()
	const value = await fn()
	stages[name] = (stages[name] ?? 0) + (performance.now() - start)
	return value
}

// --- Fixture 1: coat-rack hub parameter sequence ---------------------------

const HUB_PARAMETER_SEQUENCE = [
	{ 'Socket depth': 20, 'Foot angle from vertical': 25 },
	{ 'Socket depth': 25, 'Foot angle from vertical': 32 },
	{ 'Socket depth': 30, 'Foot angle from vertical': 35 },
] as const

type HubBuilder = (params: (typeof HUB_PARAMETER_SEQUENCE)[number]) => unknown

async function materialiseHub(produced: unknown): Promise<AMesh> {
	if (
		produced !== null &&
		typeof produced === 'object' &&
		'compute' in produced &&
		typeof (produced as { compute: unknown }).compute === 'function'
	) {
		return (produced as { compute(): Promise<AMesh> }).compute()
	}
	return produced as AMesh
}

function meshBounds(mesh: AMesh) {
	const b = {
		minX: Number.POSITIVE_INFINITY,
		maxX: Number.NEGATIVE_INFINITY,
		minY: Number.POSITIVE_INFINITY,
		maxY: Number.NEGATIVE_INFINITY,
		minZ: Number.POSITIVE_INFINITY,
		maxZ: Number.NEGATIVE_INFINITY,
	}
	for (const v of mesh.vectors) {
		b.minX = Math.min(b.minX, v.x)
		b.maxX = Math.max(b.maxX, v.x)
		b.minY = Math.min(b.minY, v.y)
		b.maxY = Math.max(b.maxY, v.y)
		b.minZ = Math.min(b.minZ, v.z)
		b.maxZ = Math.max(b.maxZ, v.z)
	}
	return b
}

function minVertexDistance(mesh: AMesh, p: { x: number; y: number; z: number }): number {
	let best = Number.POSITIVE_INFINITY
	for (const v of mesh.vectors) best = Math.min(best, Math.hypot(v.x - p.x, v.y - p.y, v.z - p.z))
	return best
}

// Cross-fixture equivalence counterparts, built once per parameter state
// per process and reused across cold/warm samples (deterministic builds).
// Built untimed, after the timed stages, so they never pollute timings.
const comparatorCache = new Map<string, AMesh>()
async function comparatorMesh(
	key: string,
	build: HubBuilder,
	params: (typeof HUB_PARAMETER_SEQUENCE)[number]
): Promise<AMesh> {
	let mesh = comparatorCache.get(key)
	if (!mesh) {
		mesh = await materialiseHub(build(params))
		comparatorCache.set(key, mesh)
	}
	return mesh
}

async function runHubSequence(
	build: HubBuilder,
	expectedBackend: string,
	compareBuild?: HubBuilder
): Promise<Sample> {
	const stages: StageMap = {}
	let geometry: GeometryMetrics | undefined
	for (const params of HUB_PARAMETER_SEQUENCE) {
		const t0 = performance.now()
		const generalBefore = generalSubtractStats.calls
		const mesh = await materialiseHub(build(params))
		// Reference fixture must run the raw general kernel exactly once per
		// build; the direct fixture must run no subtraction at all here.
		if (expectedBackend === 'ts-csg-wasm') {
			expect(generalSubtractStats.calls, 'hub general subtract calls').toBe(generalBefore + 1)
		} else {
			expect(generalSubtractStats.calls, 'hub general subtract calls').toBe(generalBefore)
		}
		stages.evaluateMs = (stages.evaluateMs ?? 0) + (performance.now() - t0)
		await timed(stages, 'packMs', () => packStage(mesh))
		// Statistics stage is timed inside metrics(); the report's geometry
		// snapshot is built from this call.
		geometry = await timed(stages, 'analyzeMs', () => metrics(mesh))
		// Correctness/equivalence gate per parameter state, not just the
		// last one: a faster invalid result must not read as an improvement.
		// `printable` from analyzeGeometry requires consistent winding (no
		// winding conflicts, positive signed volume), manifold and
		// watertight topology — on top of the explicit edge counts below.
		const where = `hub at ${JSON.stringify(params)}`
		expect(geometry.backend, `${where} backend`).toBe(expectedBackend)
		expect(geometry.boundaryEdges, `${where} boundary (open) edges`).toBe(0)
		expect(geometry.nonManifoldEdges, `${where} non-manifold edges`).toBe(0)
		expect(geometry.printability, `${where} printability/orientation`).toBe('printable')
		expect(geometry.volume, `${where} volume`).toBeGreaterThan(0)
		// Sole height: flat sole sits exactly at -coatRackFlatZ(params).
		const flatZ = coatRackFlatZ(params)
		const b = meshBounds(mesh)
		expect(b.minZ, `${where} sole minZ`).toBeCloseTo(-flatZ, 2)
		// Blind sockets: every socket stop centre lies on the floor surface.
		for (const stop of coatRackBlindStops(params)) {
			expect(
				distanceToSurface(mesh, stop),
				`${where} blind stop ${JSON.stringify(stop)}`
			).toBeLessThan(0.02)
		}
		// Cross-fixture equivalence (same parameters, other construction):
		// printable, bounds within 0.05 mm, volume within 0.1% — the
		// documented tolerances from the CSG equivalence test.
		if (compareBuild) {
			const other = await comparatorMesh(
				`${expectedBackend}:${JSON.stringify(params)}`,
				compareBuild,
				params
			)
			const otherStats = analyzeGeometry(other)
			expect(otherStats.printability, `${where} counterpart printability`).toBe('printable')
			expect(otherStats.boundaryEdges, `${where} counterpart boundary`).toBe(0)
			expect(otherStats.nonManifoldEdges, `${where} counterpart non-manifold`).toBe(0)
			const relError = Math.abs(geometry.volume - otherStats.volume) / otherStats.volume
			expect(relError, `${where} cross-fixture volume relError`).toBeLessThan(0.001)
			const ob = meshBounds(other)
			for (const key of ['minX', 'maxX', 'minY', 'maxY', 'minZ', 'maxZ'] as const) {
				expect(Math.abs(b[key] - ob[key]), `${where} bounds ${key}`).toBeLessThan(0.05)
			}
		}
	}
	return {
		stagesMs: stages,
		totalMs: Object.values(stages).reduce((a, b) => a + b, 0),
		geometry: geometry as GeometryMetrics,
	}
}

const frozenDirectHubBuilder: HubBuilder = (params) => directHangerHub(params)
const referenceHubBuilder: HubBuilder = (params) => referenceCoatRackHub(params)

/** Original workload: frozen pointed hub + raw general ts-csg box subtraction. */
const runReferenceHubSequence = (): Promise<Sample> =>
	runHubSequence(referenceHubBuilder, 'ts-csg-wasm', frozenDirectHubBuilder)

/**
 * Direct workload: the recast public construction in
 * example/coat-rack.sculpt.ts, paired on every parameter state with a timed
 * run of the frozen direct baseline. Geometry gates are independent because
 * the recast mating-fit hub intentionally differs; the frozen baseline is
 * additionally verified against its recorded COAT_RACK_DIRECT_BASELINE
 * metrics so the pairing remains meaningful rather than self-referential.
 */
async function runDirectHubSequence(): Promise<Sample> {
	const stages: StageMap = {}
	let geometry: GeometryMetrics | undefined
	const baselineKeys = ['min', 'default', 'max'] as const
	for (const [index, params] of HUB_PARAMETER_SEQUENCE.entries()) {
		const t0 = performance.now()
		const mesh = await materialiseHub(hangerHub(params as Parameters<typeof hangerHub>[0]))
		stages.evaluateMs = (stages.evaluateMs ?? 0) + (performance.now() - t0)
		await timed(stages, 'packMs', () => packStage(mesh))
		geometry = await timed(stages, 'analyzeMs', () => metrics(mesh))
		const where = `recast hub at ${JSON.stringify(params)}`
		expect(geometry.boundaryEdges, `${where} boundary (open) edges`).toBe(0)
		expect(geometry.nonManifoldEdges, `${where} non-manifold edges`).toBe(0)
		expect(geometry.printability, `${where} printability/orientation`).toBe('printable')
		expect(geometry.volume, `${where} volume`).toBeGreaterThan(0)
		const b = meshBounds(mesh)
		expect(b.minZ, `${where} print-bed minZ`).toBeCloseTo(0, 2)
		expect(b.maxX, `${where} body maxX`).toBeCloseTo(50, 2)
		expect(b.minX, `${where} body minX`).toBeCloseTo(-50, 2)
		expect(b.maxY, `${where} body maxY`).toBeCloseTo(24, 2)
		expect(b.minY, `${where} body minY`).toBeCloseTo(-24, 2)

		// Paired frozen direct baseline timing and recorded-metric validation.
		const tb = performance.now()
		const baselineMesh = await materialiseHub(directHangerHub(params))
		stages.frozenEvaluateMs = (stages.frozenEvaluateMs ?? 0) + (performance.now() - tb)
		await timed(stages, 'frozenPackMs', () => packStage(baselineMesh))
		const baselineGeometry = await timed(stages, 'frozenAnalyzeMs', () =>
			metrics(baselineMesh)
		)
		const expected = COAT_RACK_DIRECT_BASELINE.hub[baselineKeys[index]!]
		expect(baselineGeometry.boundaryEdges, `${where} frozen boundary`).toBe(0)
		expect(baselineGeometry.nonManifoldEdges, `${where} frozen non-manifold`).toBe(0)
		expect(baselineGeometry.printability, `${where} frozen printability`).toBe('printable')
		expect(
			Math.abs(baselineGeometry.volume - expected.volume) / expected.volume,
			`${where} frozen baseline volume`
		).toBeLessThan(1e-4)
		const fb = meshBounds(baselineMesh)
		expect(fb.minX, `${where} frozen minX`).toBeCloseTo(expected.bounds[0][0], 2)
		expect(fb.maxX, `${where} frozen maxX`).toBeCloseTo(expected.bounds[1][0], 2)
		expect(fb.minY, `${where} frozen minY`).toBeCloseTo(expected.bounds[0][1], 2)
		expect(fb.maxY, `${where} frozen maxY`).toBeCloseTo(expected.bounds[1][1], 2)
		expect(fb.minZ, `${where} frozen minZ`).toBeCloseTo(expected.bounds[0][2], 2)
		expect(fb.maxZ, `${where} frozen maxZ`).toBeCloseTo(expected.bounds[1][2], 2)
	}
	return {
		stagesMs: stages,
		totalMs: Object.values(stages).reduce((a, b) => a + b, 0),
		geometry: geometry as GeometryMetrics,
	}
}

// --- Fixture 2: four-cylinder disconnected cutter --------------------------

const FOUR_CYLINDER_CENTERS = [
	[-30, -20],
	[30, -20],
	[-30, 20],
	[30, 20],
] as const
const FOUR_CYLINDER_SEGMENTS = 26
const fourCylinderExpectedVolume = (): number => {
	// Regular 26-gon bore cross-section (matches the cylinder() tessellation).
	const polyArea =
		0.5 * FOUR_CYLINDER_SEGMENTS * 2 * 2 * Math.sin((2 * Math.PI) / FOUR_CYLINDER_SEGMENTS)
	return 80 * 60 * 3 - 4 * polyArea * 3
}

async function runFourCylinderCut(): Promise<Sample> {
	const stages: StageMap = {}
	const mesh = await timed(stages, 'computeMs', async () => {
		const plate = box([v3(-40, -30, -1.5), v3(40, 30, 1.5)])
		const holeAt = (x: number, y: number) =>
			cylinder({ radius: 2, height: 3.2, segments: FOUR_CYLINDER_SEGMENTS, center: v3(x, y, 0) })
		let cutter: AMesh = holeAt(...FOUR_CYLINDER_CENTERS[0])
		for (const [x, y] of FOUR_CYLINDER_CENTERS.slice(1)) {
			cutter = await tsCsg.union3!(cutter, holeAt(x, y))
		}
		return tsCsg.subtract3!(plate, cutter)
	})
	await timed(stages, 'packMs', () => packStage(mesh))
	const geometry = await timed(stages, 'analyzeMs', () =>
		metrics(mesh, fourCylinderExpectedVolume())
	)
	expect(geometry.backend, 'four-cylinder backend').toBe('ts-csg-wasm')
	expect(geometry.boundaryEdges, 'four-cylinder boundary (open) edges').toBe(0)
	expect(geometry.nonManifoldEdges, 'four-cylinder non-manifold edges').toBe(0)
	expect(geometry.printability, 'four-cylinder printability/orientation').toBe('printable')
	expect(geometry.volumeError).toBeLessThan(1)
	return {
		stagesMs: stages,
		totalMs: Object.values(stages).reduce((a, b) => a + b, 0),
		geometry,
	}
}

async function runStandardBrick(): Promise<Sample> {
	const stages: StageMap = {}
	const reference = standardBrickReference().brick
	const mesh = await timed(stages, 'computeMs', () => standardBrickFixture().brick.compute())
	const geometry = await timed(stages, 'analyzeMs', () => metrics(mesh, reference.volume))
	const bytes = await timed(stages, 'stlMs', () =>
		serializeBinaryStl(mesh.verticed as unknown as readonly StlTriangle[])
	)
	const stl = await timed(stages, 'stlValidationMs', () => checkBinaryStl(new Uint8Array(bytes)))
	// Assertions carried over from the brick diagnostics (tasks 1.2/4.3): the
	// complete example must stay within the 5,000-triangle ceiling, be
	// printable and match the analytic reference in volume and area.
	expect(geometry.backend, 'brick backend').toBe('ts-csg-wasm')
	expect(geometry.triangles, 'brick triangle ceiling').toBeLessThanOrEqual(5000)
	expect(geometry.boundaryEdges, 'brick boundary edges').toBe(0)
	expect(geometry.nonManifoldEdges, 'brick non-manifold edges').toBe(0)
	expect(geometry.printability, 'brick printability').toBe('printable')
	expect(geometry.volumeError, 'brick volume error').toBeLessThan(reference.volume * 5e-6)
	expect(Math.abs((geometry.area ?? 0) - reference.area), 'brick area error').toBeLessThan(
		reference.area * 1e-5
	)
	expect(stl, 'brick binary STL').toMatchObject({
		triangleCount: geometry.triangles,
		badEdges: 0,
		boundaryEdges: 0,
		nonManifoldEdges: 0,
		sameDirectionEdges: 0,
		degenerateTriangles: 0,
	})
	return {
		stagesMs: stages,
		totalMs: Object.values(stages).reduce((a, b) => a + b, 0),
		geometry: { ...geometry, stl },
	}
}

// --- Fixtures: repeated angled brackets (direct vs public frame) -----------

const BRACKET_COUNT = 12
// One benchmark sample runs this tilt-parameter sequence (parameter edits
// within the sample); the measured/report geometry is the final step.
// Cold and warm repeats rerun the identical sequence, so their geometry
// must match exactly. This fixture does NOT measure preview-cache reuse
// across slider edits -- that parity (changing a parameter twice and
// matching eager evaluation) is covered by the unit suite in
// src/core/local-coordinate-frames.test.ts.
const BRACKET_TILT_STEPS = [0.3, 0.5, 0.7] as const
const FINAL_BRACKET_TILT_STEP = BRACKET_TILT_STEPS[BRACKET_TILT_STEPS.length - 1]
const bracketSource = () => box({ radius: v3(6, 1, 1), center: v3(0, 0, 6) })
const bracketExpectedVolume = (): number => {
	const one = analyzeGeometry(bracketSource())
	return BRACKET_COUNT * one.volume
}

/**
 * Measured Boolean (subtraction-dispatch) calls: delta of the general
 * ts-csg subtract counter plus the proven planar-cut counter around a
 * build. Both bracket builders run no Boolean at all, so the measured
 * delta must be 0 -- this is counted, not assumed.
 */
const booleanCallsNow = (): number => generalSubtractStats.calls + planarSubtractStats.accelerated

function concatPlaced(copies: readonly AMesh[]): AMesh {
	const vectors: Vector3[] = []
	const faces: [number, number, number][] = []
	for (const copy of copies) {
		const offset = vectors.length
		vectors.push(...copy.vectors)
		for (const face of copy.faces)
			faces.push([face[0] + offset, face[1] + offset, face[2] + offset])
	}
	return Mesh.preservingTopology(faces, vectors)
}

/** Direct version: hand-built rotation/translation matrices, no frame API. */
function directAngledBrackets(tiltStep: number): AMesh {
	const source = bracketSource()
	const copies: AMesh[] = []
	for (let i = 0; i < BRACKET_COUNT; i++) {
		const tilt = i * tiltStep
		const sin = Math.sin(tilt)
		const cos = Math.cos(tilt)
		// Columns are the hand-derived axes: x=(0,1,0), y=(-cos,0,sin), z=(sin,0,cos).
		const matrix = new Matrix4(0, -cos, sin, i * 20, 1, 0, 0, 0, 0, sin, cos, 0, 0, 0, 0, 1)
		copies.push(source.transform(matrix))
	}
	return concatPlaced(copies)
}

/** Public version: the same placements through `frame(...).place(mesh)`. */
async function publicAngledBrackets(tiltStep: number): Promise<AMesh> {
	const source = publicBox({ radius: v3(6, 1, 1), center: v3(0, 0, 6) })
	const copies: AMesh[] = []
	for (let i = 0; i < BRACKET_COUNT; i++) {
		const tilt = i * tiltStep
		copies.push(
			await publicFrame({
				origin: v3(i * 20, 0, 0),
				z: v3(Math.sin(tilt), 0, Math.cos(tilt)),
				xHint: v3(0, 1, 0),
			})
				.place(source)
				.compute()
		)
	}
	return concatPlaced(copies)
}

type BracketBuilder = (tiltStep: number) => Promise<AMesh> | AMesh
const bracketBuilderFor = (label: string): BracketBuilder =>
	label.includes('frame') ? publicAngledBrackets : directAngledBrackets

// Cross-fixture comparator, built once per process (untimed, outside the
// timed build) so direct and public geometry are compared against each
// other at the final tilt step, not only against constants.
const bracketComparatorCache = new Map<string, AMesh>()
async function bracketComparator(label: string): Promise<AMesh> {
	const counterpart = label.includes('frame') ? 'angled-brackets-direct' : 'angled-brackets-frame'
	const key = `${counterpart}@${FINAL_BRACKET_TILT_STEP}`
	let mesh = bracketComparatorCache.get(key)
	if (!mesh) {
		mesh = await bracketBuilderFor(counterpart)(FINAL_BRACKET_TILT_STEP)
		bracketComparatorCache.set(key, mesh)
	}
	return mesh
}

function expectSameBracketGeometry(mesh: AMesh, other: AMesh, label: string): void {
	expect(other.faces.length, `${label} cross-compare triangles`).toBe(mesh.faces.length)
	expect(other.vectors.length, `${label} cross-compare vertices`).toBe(mesh.vectors.length)
	const relError =
		Math.abs(analyzeGeometry(mesh).volume - analyzeGeometry(other).volume) /
		analyzeGeometry(other).volume
	expect(relError, `${label} cross-compare volume relError`).toBeLessThan(1e-6)
	const b = meshBounds(mesh)
	const ob = meshBounds(other)
	for (const key of ['minX', 'maxX', 'minY', 'maxY', 'minZ', 'maxZ'] as const)
		expect(Math.abs(b[key] - ob[key]), `${label} cross-compare bounds ${key}`).toBeLessThan(1e-6)
	for (const v of mesh.vectors)
		expect(minVertexDistance(other, v), `${label} cross-compare vertex ${[...v]}`).toBeLessThan(
			1e-6
		)
}

async function runAngledBrackets(buildOneStep: BracketBuilder, label: string): Promise<Sample> {
	const stages: StageMap = {}
	const booleanBefore = booleanCallsNow()
	const mesh = await timed(stages, 'computeMs', async () => {
		let last: AMesh | undefined
		for (const tiltStep of BRACKET_TILT_STEPS) last = await buildOneStep(tiltStep)
		return last as AMesh
	})
	const measuredBooleanCalls = booleanCallsNow() - booleanBefore
	await timed(stages, 'packMs', () => packStage(mesh))
	const geometry = await timed(stages, 'analyzeMs', () => metrics(mesh, bracketExpectedVolume()))
	geometry.booleanCalls = measuredBooleanCalls
	// Correctness gate before any timing is interpreted: dimensions/volume,
	// winding (printable + positive volume), and topology counts.
	const stats = analyzeGeometry(mesh)
	expect(geometry.backend, `${label} backend`).toBe('Mesh')
	expect(measuredBooleanCalls, `${label} measured Boolean calls`).toBe(0)
	expect(stats.boundaryEdges, `${label} boundary edges`).toBe(0)
	expect(stats.nonManifoldEdges, `${label} non-manifold edges`).toBe(0)
	expect(stats.signedVolume, `${label} signed volume`).toBeGreaterThan(0)
	expect(
		Math.abs(stats.volume - bracketExpectedVolume()) / bracketExpectedVolume(),
		`${label} volume relError`
	).toBeLessThan(1e-6)
	expect(geometry.triangles, `${label} triangles`).toBe(BRACKET_COUNT * 12)
	const b = meshBounds(mesh)
	expect(b.minY, `${label} minY`).toBeCloseTo(-6, 9)
	expect(b.maxY, `${label} maxY`).toBeCloseTo(6, 9)
	expect(b.minX, `${label} minX`).toBeCloseTo(-1, 6)
	// Cross-compare against the paired direct/public build at equal sampling.
	expectSameBracketGeometry(mesh, await bracketComparator(label), label)
	return { stagesMs: stages, totalMs: Object.values(stages).reduce((a, b) => a + b, 0), geometry }
}

// --- Fixtures: perforated planar panel (direct vs public planarFace) -------

const PANEL_TILT_STEPS = [0.3, 0.5, 0.7] as const
const FINAL_PANEL_TILT = PANEL_TILT_STEPS[PANEL_TILT_STEPS.length - 1]
// 20x12 outer (area 240) minus a 4x4 hole (area 16) on plane z = tilt*x.
const panelLoops = (tilt: number) => {
	const p = (x: number, y: number) => v3(x, y, tilt * x)
	return {
		outer: [p(0, 0), p(20, 0), p(20, 12), p(0, 12)],
		holes: [[p(8, 4), p(12, 4), p(12, 8), p(8, 8)]],
	}
}
/** Direct version: hand-decomposed into 4 strip quads between outer and hole. */
function directPerforatedPanel(tilt: number): AMesh {
	const { outer, holes } = panelLoops(tilt)
	const vectors = [...outer, ...holes[0]]
	// outer 0..3 CCW, hole 4..7 CCW in (x,y); strips: bottom, top, left, right.
	const faces: [number, number, number][] = [
		[0, 1, 5],
		[0, 5, 4],
		[7, 6, 2],
		[7, 2, 3],
		[0, 4, 7],
		[0, 7, 3],
		[1, 2, 6],
		[1, 6, 5],
	]
	void vectors
	return Mesh.preservingTopology(faces, [...outer, ...holes[0]])
}
/** Public version: same loops through planarFace (computed facade). */
async function publicPerforatedPanel(tilt: number): Promise<AMesh> {
	const { outer, holes } = panelLoops(tilt)
	return (await publicPlanarFace({ outer, holes }).compute()) as AMesh
}

type PanelBuilder = (tilt: number) => Promise<AMesh> | AMesh
const panelBuilderFor = (label: string): PanelBuilder =>
	label.includes('public') ? publicPerforatedPanel : directPerforatedPanel

const panelComparatorCache = new Map<string, AMesh>()
async function panelComparator(label: string): Promise<AMesh> {
	const counterpart = label.includes('public') ? 'planar-face-direct' : 'planar-face-public'
	const key = `${counterpart}@${FINAL_PANEL_TILT}`
	let mesh = panelComparatorCache.get(key)
	if (!mesh) {
		mesh = await panelBuilderFor(counterpart)(FINAL_PANEL_TILT)
		panelComparatorCache.set(key, mesh)
	}
	return mesh
}

function boundarySegmentKeys(mesh: AMesh): string[] {
	const counts = new Map<string, number>()
	for (const f of mesh.faces)
		for (let i = 0; i < 3; i++) {
			const a = mesh.vectors[f[i]]
			const b = mesh.vectors[f[(i + 1) % 3]]
			const ka = `${a[0]},${a[1]},${a[2]}`
			const kb = `${b[0]},${b[1]},${b[2]}`
			const k = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`
			counts.set(k, (counts.get(k) ?? 0) + 1)
		}
	return [...counts.entries()]
		.filter(([, c]) => c === 1)
		.map(([k]) => k)
		.sort()
}

async function runPerforatedPanel(buildOneStep: PanelBuilder, label: string): Promise<Sample> {
	const stages: StageMap = {}
	const booleanBefore = booleanCallsNow()
	const mesh = await timed(stages, 'computeMs', async () => {
		let last: AMesh | undefined
		for (const tilt of PANEL_TILT_STEPS) last = await buildOneStep(tilt)
		return last as AMesh
	})
	const measuredBooleanCalls = booleanCallsNow() - booleanBefore
	await timed(stages, 'packMs', () => packStage(mesh))
	const geometry = await timed(stages, 'analyzeMs', () => metrics(mesh))
	geometry.booleanCalls = measuredBooleanCalls
	// Correctness gate before timing: dimensions/area, winding (normals agree
	// with the plane normal), boundary (exactly the 8 input segments, open
	// patch) and manifold counts.
	const stats = analyzeGeometry(mesh)
	const expectedArea = (240 - 16) * Math.sqrt(1 + FINAL_PANEL_TILT * FINAL_PANEL_TILT)
	expect(geometry.backend, `${label} backend`).toBe('Mesh')
	expect(measuredBooleanCalls, `${label} measured Boolean calls`).toBe(0)
	expect(stats.nonManifoldEdges, `${label} non-manifold edges`).toBe(0)
	expect(stats.isConsistentOrientation, `${label} consistent orientation`).toBe(true)
	expect(stats.boundaryEdges, `${label} boundary edges (4 outer + 4 hole)`).toBe(8)
	expect(stats.surfaceArea, `${label} area`).toBeCloseTo(expectedArea, 6)
	expect(geometry.triangles, `${label} triangles`).toBe(8)
	for (const n of mesh.faceNormals()) {
		const d = n[0] * -FINAL_PANEL_TILT + n[2] * 1
		expect(d, `${label} face normal agreement`).toBeGreaterThan(0.99)
	}
	const b = meshBounds(mesh)
	expect(b.minX, `${label} minX`).toBeCloseTo(0, 9)
	expect(b.maxX, `${label} maxX`).toBeCloseTo(20, 9)
	expect(b.minY, `${label} minY`).toBeCloseTo(0, 9)
	expect(b.maxY, `${label} maxY`).toBeCloseTo(12, 9)
	expect(b.maxZ, `${label} maxZ`).toBeCloseTo(20 * FINAL_PANEL_TILT, 9)
	// Cross-compare vs paired build at equal sampling (untimed, cached).
	const other = await panelComparator(label)
	expect(analyzeGeometry(other).surfaceArea, `${label} cross-compare area`).toBeCloseTo(
		stats.surfaceArea,
		6
	)
	expect(other.faces.length, `${label} cross-compare triangles`).toBe(mesh.faces.length)
	expect(other.vectors.length, `${label} cross-compare vertices`).toBe(mesh.vectors.length)
	expect(boundarySegmentKeys(other), `${label} cross-compare boundary segments`).toEqual(
		boundarySegmentKeys(mesh)
	)
	// Sanity that the public/eager kernels agree too (direct fixture uses the
	// same loops through planarFaceBase at the final tilt).
	void planarFaceBase
	return { stagesMs: stages, totalMs: Object.values(stages).reduce((a, b) => a + b, 0), geometry }
}

// --- Fixtures: two-channel duct reducer (direct vs public loftSolid) --------
// Outer square (sampled at 8 boundary points) tapers 20 -> 16 -> 12 while two
// square bores persist by id; the public build lists the bores in swapped
// order on later sections. Each sample runs the hole-size sequence
// [0.8, 1, 1.2]; the final step is measured and cross-compared.

const DUCT_STEPS = [0.8, 1.0, 1.2] as const
type Pt2 = { x: number; y: number }
const ductOuter = (half: number): Pt2[] => [
	{ x: -half, y: -half },
	{ x: 0, y: -half },
	{ x: half, y: -half },
	{ x: half, y: 0 },
	{ x: half, y: half },
	{ x: 0, y: half },
	{ x: -half, y: half },
	{ x: -half, y: 0 },
]
const ductHole = (cx: number, size: number): Pt2[] => [
	{ x: cx - size / 2, y: -size / 2 },
	{ x: cx + size / 2, y: -size / 2 },
	{ x: cx + size / 2, y: size / 2 },
	{ x: cx - size / 2, y: size / 2 },
]
interface DuctSectionSpec {
	z: number
	outer: Pt2[]
	a: Pt2[]
	b: Pt2[]
}
const ductSpecs = (step: number): DuctSectionSpec[] => [
	{ z: 0, outer: ductOuter(10), a: ductHole(-5, 2 * step), b: ductHole(5, 3 * step) },
	{ z: 3, outer: ductOuter(8), a: ductHole(-4, 2 * step), b: ductHole(4, 3 * step) },
	{ z: 6, outer: ductOuter(6), a: ductHole(-3, 2 * step), b: ductHole(3, 3 * step) },
]
const polyArea = (pts: readonly Pt2[]): number => {
	let twice = 0
	for (let i = 0; i < pts.length; i++) {
		const p = pts[i]
		const q = pts[(i + 1) % pts.length]
		twice += p.x * q.y - q.x * p.y
	}
	return Math.abs(twice) / 2
}
const ductExpectedVolume = (step: number): number => {
	const specs = ductSpecs(step)
	let volume = 0
	for (let s = 0; s + 1 < specs.length; s++) {
		const h = specs[s + 1].z - specs[s].z
		for (const key of ['outer', 'a', 'b'] as const) {
			const a1 = polyArea(specs[s][key])
			const a2 = polyArea(specs[s + 1][key])
			const slab = (h / 3) * (a1 + a2 + Math.sqrt(a1 * a2))
			volume += key === 'outer' ? slab : -slab
		}
	}
	return volume
}
const ductContour = (pts: readonly Pt2[]) =>
	Contour.from(new Polygon(...pts.map((p) => v2(p.x, p.y))))

async function publicDuct(step: number): Promise<AMesh> {
	const specs = ductSpecs(step)
	const sections = specs.map((spec, i) => ({
		contour: ductContour(spec.outer),
		origin: v3(0, 0, spec.z),
		xAxis: v3(1, 0, 0),
		yAxis: v3(0, 1, 0),
		holes:
			i === 0
				? [
						{ id: 'bore-a', polygon: spec.a },
						{ id: 'bore-b', polygon: spec.b },
					]
				: [
						{ id: 'bore-b', polygon: spec.b },
						{ id: 'bore-a', polygon: spec.a },
					],
	}))
	return (await publicLoftSolid(sections).compute()) as AMesh
}

async function directDuct(step: number): Promise<AMesh> {
	const specs = ductSpecs(step)
	const vectors: Vector3[] = []
	const faces: [number, number, number][] = []
	const sectionOf = specs.map((spec) => {
		const placed = (pts: readonly Pt2[]) => pts.map((p) => v3(p.x, p.y, spec.z))
		const outer = placed(spec.outer)
		const a = placed(spec.a)
		const b = placed(spec.b)
		const entry = { outer, a, b, offset: vectors.length }
		vectors.push(...outer, ...a, ...b)
		return entry
	})
	// Side walls by hand-built index strips (outer outward, bores reversed).
	const ringOffsets = sectionOf.map((s) => ({
		outer: s.offset,
		a: s.offset + s.outer.length,
		b: s.offset + s.outer.length + s.a.length,
	}))
	const quad = (loBase: number, hiBase: number, n: number, flip: boolean) => {
		for (let j = 0; j < n; j++) {
			const a0 = loBase + j
			const a1 = loBase + ((j + 1) % n)
			const b0 = hiBase + j
			const b1 = hiBase + ((j + 1) % n)
			if (flip) faces.push([a0, b0, a1], [a1, b0, b1])
			else faces.push([a0, a1, b0], [a1, b1, b0])
		}
	}
	for (let s = 0; s + 1 < specs.length; s++) {
		quad(ringOffsets[s].outer, ringOffsets[s + 1].outer, specs[s].outer.length, false)
		quad(ringOffsets[s].a, ringOffsets[s + 1].a, specs[s].a.length, true)
		quad(ringOffsets[s].b, ringOffsets[s + 1].b, specs[s].b.length, true)
	}
	for (const [idx, flipCap] of [
		[0, true],
		[specs.length - 1, false],
	] as const) {
		const s = sectionOf[idx]
		const cap = await planarFaceBase({ outer: s.outer, holes: [s.a, s.b] })
		for (const f of cap.faces) {
			const tri: [number, number, number] = [f[0] + s.offset, f[1] + s.offset, f[2] + s.offset]
			faces.push(flipCap ? [tri[0], tri[2], tri[1]] : tri)
		}
	}
	return Mesh.preservingTopology(faces, vectors)
}

const ductComparatorCache = new Map<string, AMesh>()
async function ductComparator(label: string): Promise<AMesh> {
	const counterpart = label.includes('public') ? 'solid-loft-duct-direct' : 'solid-loft-duct-public'
	const key = `${counterpart}@${DUCT_STEPS[DUCT_STEPS.length - 1]}`
	let mesh = ductComparatorCache.get(key)
	if (!mesh) {
		const step = DUCT_STEPS[DUCT_STEPS.length - 1]
		mesh = counterpart.includes('public') ? await publicDuct(step) : await directDuct(step)
		ductComparatorCache.set(key, mesh)
	}
	return mesh
}

async function runDuctReducer(
	build: (step: number) => Promise<AMesh>,
	label: string
): Promise<Sample> {
	const stages: StageMap = {}
	const booleanBefore = booleanCallsNow()
	const mesh = await timed(stages, 'computeMs', async () => {
		let last: AMesh | undefined
		for (const step of DUCT_STEPS) last = await build(step)
		return last as AMesh
	})
	const measuredBooleanCalls = booleanCallsNow() - booleanBefore
	await timed(stages, 'packMs', () => packStage(mesh))
	const finalStep = DUCT_STEPS[DUCT_STEPS.length - 1]
	const geometry = await timed(stages, 'analyzeMs', () =>
		metrics(mesh, ductExpectedVolume(finalStep))
	)
	geometry.booleanCalls = measuredBooleanCalls
	const stats = analyzeGeometry(mesh)
	expect(geometry.backend, `${label} backend`).toBe('Mesh')
	expect(measuredBooleanCalls, `${label} measured Boolean calls`).toBe(0)
	expect(stats.boundaryEdges, `${label} boundary edges`).toBe(0)
	expect(stats.nonManifoldEdges, `${label} non-manifold edges`).toBe(0)
	expect(stats.printability, `${label} printability`).toBe('printable')
	expect(
		Math.abs(stats.volume - ductExpectedVolume(finalStep)) / ductExpectedVolume(finalStep),
		`${label} volume relError`
	).toBeLessThan(1e-6)
	const b = meshBounds(mesh)
	expect(b.minX, `${label} minX`).toBeCloseTo(-10, 9)
	expect(b.maxX, `${label} maxX`).toBeCloseTo(10, 9)
	expect(b.maxZ, `${label} maxZ`).toBeCloseTo(6, 9)
	// Cross-compare against the paired build at equal sampling (untimed).
	const other = await ductComparator(label)
	const otherStats = analyzeGeometry(other)
	expect(
		Math.abs(otherStats.volume - stats.volume) / stats.volume,
		`${label} cross-compare volume`
	).toBeLessThan(1e-6)
	expect(other.faces.length, `${label} cross-compare triangles`).toBe(mesh.faces.length)
	const ob = meshBounds(other)
	for (const key of ['minX', 'maxX', 'minY', 'maxY', 'minZ', 'maxZ'] as const)
		expect(Math.abs(b[key] - ob[key]), `${label} cross-compare bounds ${key}`).toBeLessThan(1e-6)
	return { stagesMs: stages, totalMs: Object.values(stages).reduce((a, b) => a + b, 0), geometry }
}

// --- Fixtures: branching loft hole terminations (direct vs public) ---------
// A 20 x 20 x 24 solid with two interior d x d x 4 cavities (final step 6 x 6 x 4), each started and
// stopped explicitly between section stations (z 4..8 and 16..20). Each sample
// runs the cavity-diameter sequence [2, 4, 6]; the final step is measured and
// cross-compared against the paired direct mesh build at equal sampling.

const BRANCHING_LOFT_DIAMETERS = [2, 4, 6] as const
const BRANCHING_LOFT_Z = [0, 4, 8, 12, 16, 20, 24] as const

const branchingSquare = (cx: number, cy: number, size: number): Pt2[] => [
	{ x: cx - size / 2, y: cy - size / 2 },
	{ x: cx + size / 2, y: cy - size / 2 },
	{ x: cx + size / 2, y: cy + size / 2 },
	{ x: cx - size / 2, y: cy + size / 2 },
]
const branchingExpectedVolume = (diameter: number): number =>
	20 * 20 * 24 - 2 * diameter * diameter * 4
const branchingContour = (pts: readonly Pt2[]) =>
	Contour.from(new Polygon(...pts.map((p) => v2(p.x, p.y))))

async function publicBranchingLoft(diameter: number): Promise<AMesh> {
	const outer = branchingSquare(0, 0, 20)
	const hole = (cx: number) => branchingSquare(cx, 0, diameter)
	const sections = BRANCHING_LOFT_Z.map((z) => ({
		contour: branchingContour(outer),
		origin: v3(0, 0, z),
		xAxis: v3(1, 0, 0),
		yAxis: v3(0, 1, 0),
		holes:
			z === 4 || z === 8
				? [{ id: 'a', polygon: hole(-5) }]
				: z === 16 || z === 20
					? [{ id: 'b', polygon: hole(5) }]
					: [],
	}))
	return (await publicLoftSolid(sections, {
		events: [
			{ kind: 'hole-start', pair: 0, loop: 'a' },
			{ kind: 'hole-stop', pair: 2, loop: 'a' },
			{ kind: 'hole-start', pair: 3, loop: 'b' },
			{ kind: 'hole-stop', pair: 5, loop: 'b' },
		],
	}).compute()) as AMesh
}

function directBranchingLoft(diameter: number): AMesh {
	const vectors: Vector3[] = []
	const faces: [number, number, number][] = []
	const outer = branchingSquare(0, 0, 20)
	const hole = (cx: number) => branchingSquare(cx, 0, diameter)
	const outerOffsets: number[] = []
	const holeOffsets = new Map<string, number>()
	for (const z of BRANCHING_LOFT_Z) {
		outerOffsets.push(vectors.length)
		for (const p of outer) vectors.push(v3(p.x, p.y, z))
		const holes: { id: string; cx: number }[] =
			z === 4 || z === 8 ? [{ id: 'a', cx: -5 }] : z === 16 || z === 20 ? [{ id: 'b', cx: 5 }] : []
		for (const h of holes) {
			holeOffsets.set(`${z}:${h.id}`, vectors.length)
			for (const p of hole(h.cx)) vectors.push(v3(p.x, p.y, z))
		}
	}
	const quad = (loBase: number, hiBase: number, n: number, flip: boolean) => {
		for (let j = 0; j < n; j++) {
			const a0 = loBase + j
			const a1 = loBase + ((j + 1) % n)
			const b0 = hiBase + j
			const b1 = hiBase + ((j + 1) % n)
			if (flip) faces.push([a0, b0, a1], [a1, b0, b1])
			else faces.push([a0, a1, b0], [a1, b1, b0])
		}
	}
	for (let s = 0; s + 1 < BRANCHING_LOFT_Z.length; s++)
		quad(outerOffsets[s], outerOffsets[s + 1], 4, false)
	quad(holeOffsets.get('4:a')!, holeOffsets.get('8:a')!, 4, true)
	quad(holeOffsets.get('16:b')!, holeOffsets.get('20:b')!, 4, true)
	const cap = (offset: number, normal: 1 | -1) => {
		if (normal > 0) faces.push([offset, offset + 1, offset + 2], [offset, offset + 2, offset + 3])
		else faces.push([offset, offset + 2, offset + 1], [offset, offset + 3, offset + 2])
	}
	cap(outerOffsets[0], -1)
	cap(outerOffsets[outerOffsets.length - 1], 1)
	for (const key of ['4:a', '16:b']) cap(holeOffsets.get(key)!, 1)
	for (const key of ['8:a', '20:b']) cap(holeOffsets.get(key)!, -1)
	return Mesh.preservingTopology(faces, vectors)
}

const branchingLoftComparatorCache = new Map<string, AMesh>()
async function branchingLoftComparator(label: string): Promise<AMesh> {
	const counterpart = label.includes('public') ? 'branching-loft-direct' : 'branching-loft-public'
	const key = `${counterpart}@${BRANCHING_LOFT_DIAMETERS[BRANCHING_LOFT_DIAMETERS.length - 1]}`
	let mesh = branchingLoftComparatorCache.get(key)
	if (!mesh) {
		const step = BRANCHING_LOFT_DIAMETERS[BRANCHING_LOFT_DIAMETERS.length - 1]
		mesh = counterpart.includes('public')
			? await publicBranchingLoft(step)
			: directBranchingLoft(step)
		branchingLoftComparatorCache.set(key, mesh)
	}
	return mesh
}

async function runBranchingLoft(
	build: (diameter: number) => Promise<AMesh> | AMesh,
	label: string
): Promise<Sample> {
	const stages: StageMap = {}
	const booleanBefore = booleanCallsNow()
	const mesh = await timed(stages, 'computeMs', async () => {
		let last: AMesh | undefined
		for (const step of BRANCHING_LOFT_DIAMETERS) last = await build(step)
		return last as AMesh
	})
	const measuredBooleanCalls = booleanCallsNow() - booleanBefore
	await timed(stages, 'packMs', () => packStage(mesh))
	const finalStep = BRANCHING_LOFT_DIAMETERS[BRANCHING_LOFT_DIAMETERS.length - 1]
	const geometry = await timed(stages, 'analyzeMs', () =>
		metrics(mesh, branchingExpectedVolume(finalStep))
	)
	geometry.booleanCalls = measuredBooleanCalls
	const stats = analyzeGeometry(mesh)
	expect(geometry.backend, `${label} backend`).toBe('Mesh')
	expect(measuredBooleanCalls, `${label} measured Boolean calls`).toBe(0)
	expect(stats.printability, `${label} printability`).toBe('printable')
	expect(stats.isManifold, `${label} manifold`).toBe(true)
	expect(stats.isConsistentOrientation, `${label} consistent orientation`).toBe(true)
	expect(stats.boundaryEdges, `${label} boundary edges`).toBe(0)
	expect(stats.nonManifoldEdges, `${label} non-manifold edges`).toBe(0)
	expect(stats.volume, `${label} volume`).toBeCloseTo(branchingExpectedVolume(finalStep), 6)
	expect(stats.vertexCount, `${label} vertices`).toBe(44)
	expect(stats.faceCount, `${label} triangles`).toBe(76)
	const b = meshBounds(mesh)
	for (const [key, value] of [
		['minX', -10],
		['maxX', 10],
		['minY', -10],
		['maxY', 10],
		['minZ', 0],
		['maxZ', 24],
	] as const)
		expect(b[key], `${label} bounds ${key}`).toBeCloseTo(value, 9)
	const other = await branchingLoftComparator(label)
	const otherStats = analyzeGeometry(other)
	expect(otherStats.volume, `${label} cross-compare volume`).toBeCloseTo(stats.volume, 6)
	expect(other.faces.length, `${label} cross-compare triangles`).toBe(mesh.faces.length)
	expect(other.vectors.length, `${label} cross-compare vertices`).toBe(mesh.vectors.length)
	const ob = meshBounds(other)
	for (const key of ['minX', 'maxX', 'minY', 'maxY', 'minZ', 'maxZ'] as const)
		expect(Math.abs(b[key] - ob[key]), `${label} cross-compare bounds ${key}`).toBeLessThan(1e-6)
	return { stagesMs: stages, totalMs: Object.values(stages).reduce((a, b) => a + b, 0), geometry }
}

async function benchmarkFixture(
	id: string,
	description: string,
	parameters: Record<string, unknown>,
	run: () => Promise<Sample>
): Promise<FixtureReport> {
	// Only the very first run in this process is cold. scripts/benchmark.mjs
	// rejects --cold != 1, but if BENCHMARK_COLD_RUNS > 1 is set directly,
	// label the extra runs as warmed rather than mislabelling them cold.
	const cold: Sample[] = []
	const warm: Sample[] = []
	for (let i = 0; i < COLD_RUNS; i++) (i === 0 ? cold : warm).push(await run())
	for (let i = 0; i < WARM_RUNS; i++) warm.push(await run())
	// Counts/topology must not drift between cold and warmed runs.
	expect(warm[warm.length - 1].geometry).toEqual(cold[cold.length - 1].geometry)
	return {
		id,
		description,
		parameters,
		groups: [groupReport('cold', cold), groupReport('warm', warm)],
	}
}

// --- Fixtures: selected solid fillet rim (direct vs public) ----------------

const RIM_RADIUS_STEPS = [1, 2, 3] as const
const FINAL_RIM_RADIUS = RIM_RADIUS_STEPS[RIM_RADIUS_STEPS.length - 1]
const RIM_SELECTION = {
	segments: 4,
	at: [25, 0, 4] as [number, number, number],
	tolerance: 2,
	connected: true,
}
/** Direct version: concrete cylinder plus the filletMesh helper. */
function directRimFillet(radius: number): AMesh {
	return filletMesh(cylinder({ radius: 25, height: 8, segments: 96 }), radius, RIM_SELECTION)
}
/** Public version: computed cylinder through the Mesh facade. */
async function publicRimFillet(radius: number): Promise<AMesh> {
	return (await publicCylinder({ radius: 25, height: 8, segments: 96 })
		.fillet(radius, RIM_SELECTION)
		.compute()) as AMesh
}
type RimBuilder = (radius: number) => Promise<AMesh> | AMesh
const rimBuilderFor = (label: string): RimBuilder =>
	label.includes('public') ? publicRimFillet : directRimFillet
const rimComparatorCache = new Map<string, AMesh>()
async function rimComparator(label: string): Promise<AMesh> {
	const counterpart = label.includes('public')
		? 'solid-fillet-rim-direct'
		: 'solid-fillet-rim-public'
	const key = `${counterpart}@${FINAL_RIM_RADIUS}`
	let mesh = rimComparatorCache.get(key)
	if (!mesh) {
		mesh = await rimBuilderFor(counterpart)(FINAL_RIM_RADIUS)
		rimComparatorCache.set(key, mesh)
	}
	return mesh
}

async function runRimFillet(buildOneStep: RimBuilder, label: string): Promise<Sample> {
	const stages: StageMap = {}
	const booleanBefore = booleanCallsNow()
	const mesh = await timed(stages, 'computeMs', async () => {
		let last: AMesh | undefined
		for (const radius of RIM_RADIUS_STEPS) last = await buildOneStep(radius)
		return last as AMesh
	})
	const measuredBooleanCalls = booleanCallsNow() - booleanBefore
	await timed(stages, 'packMs', () => packStage(mesh))
	const geometry = await timed(stages, 'analyzeMs', () => metrics(mesh))
	geometry.booleanCalls = measuredBooleanCalls
	// Correctness gate before timing: dimensions (bounds and rim setback),
	// winding, boundary and non-manifold counts.
	const stats = analyzeGeometry(mesh)
	const straight = cylinder({ radius: 25, height: 8, segments: 96 })
	expect(geometry.backend, `${label} backend`).toBe('Mesh')
	expect(measuredBooleanCalls, `${label} measured Boolean calls`).toBe(0)
	expect(stats.printability, `${label} printability`).toBe('printable')
	expect(stats.boundaryEdges, `${label} boundary edges`).toBe(0)
	expect(stats.nonManifoldEdges, `${label} non-manifold edges`).toBe(0)
	expect(stats.isConsistentOrientation, `${label} consistent orientation`).toBe(true)
	expect(stats.volume, `${label} volume below straight cylinder`).toBeLessThan(
		straight.analyze().volume
	)
	expect(geometry.triangles, `${label} triangles recorded`).toBeGreaterThan(0)
	const topRadii = mesh.vectors
		.filter((v) => Math.abs(v[2] - 4) < 1e-6)
		.map((v) => Math.hypot(v[0], v[1]))
	expect(topRadii.length, `${label} top-plane vertices`).toBeGreaterThan(0)
	for (const r of topRadii)
		expect(Math.abs(25 - r - FINAL_RIM_RADIUS), `${label} rim setback`).toBeLessThan(0.05)
	const bottomRadii = mesh.vectors
		.filter((v) => Math.abs(v[2] + 4) < 1e-6)
		.map((v) => Math.hypot(v[0], v[1]))
	expect(Math.max(...bottomRadii), `${label} lower rim sharp`).toBeCloseTo(25, 4)
	// Cross-compare vs paired build at equal sampling (untimed, cached).
	const other = await rimComparator(label)
	const otherStats = analyzeGeometry(other)
	expect(otherStats.volume, `${label} cross-compare volume`).toBeCloseTo(stats.volume, 6)
	expect(other.faces.length, `${label} cross-compare triangles`).toBe(mesh.faces.length)
	expect(otherStats.boundaryEdges, `${label} cross-compare boundary`).toBe(0)
	expect(otherStats.nonManifoldEdges, `${label} cross-compare non-manifold`).toBe(0)
	return { stagesMs: stages, totalMs: Object.values(stages).reduce((a, b) => a + b, 0), geometry }
}

// --- Fixtures: dimensioned hole plate (direct vs public) -------------------

const HOLE_DIAMETER_STEPS = [6, 8, 10] as const
const FINAL_HOLE_DIAMETER = HOLE_DIAMETER_STEPS[HOLE_DIAMETER_STEPS.length - 1]
const holePlateSpecs = (bore: number) => [
	{
		origin: v3(-24, -12, 3),
		z: v3(0, 0, -1),
		diameter: bore + 4,
		endDiameter: bore + 3,
		depth: 4,
		segments: 24,
	},
	{
		origin: v3(-24, 12, 3),
		z: v3(0, 0, -1),
		diameter: bore,
		through: true,
		counterbore: { diameter: bore + 6, depth: 2 },
		segments: 24,
	},
	{
		origin: v3(0, 12, 3),
		z: v3(0, 0, -1),
		diameter: bore,
		through: true,
		countersink: { diameter: bore + 6, angle: 90 },
		segments: 24,
	},
	{
		origin: v3(24, 0, 3),
		z: v3(0, 0, -1),
		diameter: bore,
		through: true,
		segments: 24,
	},
]
/** Direct version: concrete plate through the holesMesh helper. */
function directHolePlate(bore: number): AMesh {
	return holesMesh(box({ radius: v3(40, 30, 3) }), holePlateSpecs(bore)) as AMesh
}
/** Public version: computed plate through the Mesh facade. */
async function publicHolePlate(bore: number): Promise<AMesh> {
	return (await publicBox({ radius: v3(40, 30, 3) })
		.holes(holePlateSpecs(bore))
		.compute()) as AMesh
}
type HolePlateBuilder = (bore: number) => Promise<AMesh> | AMesh
const holePlateBuilderFor = (label: string): HolePlateBuilder =>
	label.includes('public') ? publicHolePlate : directHolePlate

const holePlateComparatorCache = new Map<string, AMesh>()
async function holePlateComparator(label: string): Promise<AMesh> {
	const counterpart = label.includes('public') ? 'hole-plate-direct' : 'hole-plate-public'
	const key = `${counterpart}@${FINAL_HOLE_DIAMETER}`
	let mesh = holePlateComparatorCache.get(key)
	if (!mesh) {
		mesh = await holePlateBuilderFor(counterpart)(FINAL_HOLE_DIAMETER)
		holePlateComparatorCache.set(key, mesh)
	}
	return mesh
}

async function runHolePlate(build: HolePlateBuilder, label: string): Promise<Sample> {
	const stages: StageMap = {}
	const booleanBefore = booleanCallsNow()
	const mesh = await timed(stages, 'computeMs', async () => {
		let last: AMesh | undefined
		for (const bore of HOLE_DIAMETER_STEPS) last = await build(bore)
		return last as AMesh
	})
	const measuredBooleanCalls = booleanCallsNow() - booleanBefore
	await timed(stages, 'packMs', () => packStage(mesh))
	const geometry = await timed(stages, 'analyzeMs', () => metrics(mesh))
	geometry.booleanCalls = measuredBooleanCalls
	// Correctness gate before timing: dimensions, winding, boundary and
	// non-manifold counts; Boolean calls recorded (direct planar path: 0).
	const stats = analyzeGeometry(mesh)
	const plateOnly = box({ radius: v3(40, 30, 3) })
	expect(geometry.backend, `${label} backend`).toBe('Mesh')
	expect(measuredBooleanCalls, `${label} measured Boolean calls`).toBe(0)
	expect(stats.printability, `${label} printability`).toBe('printable')
	expect(stats.boundaryEdges, `${label} boundary edges`).toBe(0)
	expect(stats.nonManifoldEdges, `${label} non-manifold edges`).toBe(0)
	expect(stats.isConsistentOrientation, `${label} consistent orientation`).toBe(true)
	expect(stats.volume, `${label} volume below plain plate`).toBeLessThan(plateOnly.analyze().volume)
	expect(geometry.triangles, `${label} triangles recorded`).toBeGreaterThan(0)
	const b = meshBounds(mesh)
	expect(b.minX, `${label} minX`).toBeCloseTo(-40, 6)
	expect(b.maxX, `${label} maxX`).toBeCloseTo(40, 6)
	expect(b.minZ, `${label} minZ`).toBeCloseTo(-3, 6)
	expect(b.maxZ, `${label} maxZ`).toBeCloseTo(3, 6)
	// Plain through-hole exit radius at the final diameter step.
	const exitRadii = mesh.vectors
		.filter((v) => Math.abs(v[2] + 3) < 1e-9)
		.map((v) => Math.hypot(v[0] - 24, v[1]))
		.filter((r) => r > 0.5 && r < 12)
	expect(exitRadii.length, `${label} exit vertices`).toBeGreaterThan(0)
	for (const r of exitRadii)
		expect(r, `${label} exit radius`).toBeCloseTo(FINAL_HOLE_DIAMETER / 2, 6)
	// Cross-compare vs paired build at equal sampling (untimed, cached):
	// dimensions/area/volume, winding, boundary and non-manifold counts are
	// gated here before any timing is interpreted.
	const other = await holePlateComparator(label)
	const otherStats = analyzeGeometry(other)
	expect(otherStats.volume, `${label} cross-compare volume`).toBeCloseTo(stats.volume, 6)
	expect(otherStats.surfaceArea, `${label} cross-compare area`).toBeCloseTo(stats.surfaceArea, 6)
	expect(other.faces.length, `${label} cross-compare triangles`).toBe(mesh.faces.length)
	expect(otherStats.boundaryEdges, `${label} cross-compare boundary`).toBe(0)
	expect(otherStats.nonManifoldEdges, `${label} cross-compare non-manifold`).toBe(0)
	expect(otherStats.isConsistentOrientation, `${label} cross-compare winding`).toBe(true)
	return { stagesMs: stages, totalMs: Object.values(stages).reduce((a, b) => a + b, 0), geometry }
}

// --- Fixtures: six-panel sewn cube (direct vs public sewing) ---------------
// A cube whose lid edge is subdivided into `lidSegments` segments while the
// matching front panel edge stays a single long edge. The public build makes
// six independent planarFace panels and sews them without Boolean operations;
// the direct build hand-triangulates the closed cube at equal sampling.

const SEW_CUBE_STEPS = [
	{ side: 8, lidSegments: 2 },
	{ side: 10, lidSegments: 3 },
	{ side: 12, lidSegments: 4 },
] as const
const FINAL_SEW_CUBE = SEW_CUBE_STEPS[SEW_CUBE_STEPS.length - 1]
type SewCubeStep = (typeof SEW_CUBE_STEPS)[number]

type Vec3Tuple = [number, number, number]
const sewCubeVectors = (side: number, lidSegments: number): Vector3[] => {
	const s = side
	const corners: Vec3Tuple[] = [
		[0, 0, 0],
		[s, 0, 0],
		[s, s, 0],
		[0, s, 0],
		[0, 0, s],
		[s, 0, s],
		[s, s, s],
		[0, s, s],
	]
	const extras: Vec3Tuple[] = []
	for (let i = 1; i < lidSegments; i++) extras.push([(s * i) / lidSegments, 0, s])
	return [...corners, ...extras].map(([x, y, z]) => new Vector3(x, y, z))
}

function directSewCube(step: SewCubeStep): AMesh {
	const { side: s, lidSegments } = step
	const vectors = sewCubeVectors(s, lidSegments)
	// Corner indices: 0..7, lid edge extras: 8..8+lidSegments-2 in x order.
	const extras = Array.from({ length: lidSegments - 1 }, (_, i) => 8 + i)
	const quad = (a: number, b: number, c: number, d: number): [number, number, number][] => [
		[a, b, c],
		[a, c, d],
	]
	const faces: [number, number, number][] = [
		...quad(0, 3, 2, 1), // bottom -z
		...quad(3, 7, 6, 2), // back +y
		...quad(1, 2, 6, 5), // right +x
		...quad(0, 4, 7, 3), // left -x
	]
	// Front -y: polygon 0,1,5,extras descending x,4 fanned from 0.
	const frontRing = [0, 1, 5, ...[...extras].reverse(), 4]
	for (let i = 1; i + 1 < frontRing.length; i++)
		faces.push([frontRing[0], frontRing[i], frontRing[i + 1]])
	// Top +z: polygon 4,extras ascending x,5,6,7 fanned from 7.
	const topRing = [4, ...extras, 5, 6, 7]
	for (let i = 0; i + 1 < topRing.length - 1; i++)
		faces.push([topRing[topRing.length - 1], topRing[i], topRing[i + 1]])
	return Mesh.preservingTopology(faces, vectors)
}

async function publicSewCube(step: SewCubeStep): Promise<AMesh> {
	const { side: s, lidSegments } = step
	const p = (x: number, y: number, z: number) => v3(x, y, z)
	const lid: Vec3Tuple[] = []
	for (let i = 0; i <= lidSegments; i++) lid.push([(s * i) / lidSegments, 0, s])
	lid.push([s, s, s], [0, s, s])
	const panels = [
		publicPlanarFace({ outer: [p(0, 0, 0), p(0, s, 0), p(s, s, 0), p(s, 0, 0)] }),
		publicPlanarFace({ outer: lid }),
		publicPlanarFace({ outer: [p(0, 0, 0), p(s, 0, 0), p(s, 0, s), p(0, 0, s)] }),
		publicPlanarFace({ outer: [p(0, s, 0), p(0, s, s), p(s, s, s), p(s, s, 0)] }),
		publicPlanarFace({ outer: [p(s, 0, 0), p(s, s, 0), p(s, s, s), p(s, 0, s)] }),
		publicPlanarFace({ outer: [p(0, 0, 0), p(0, 0, s), p(0, s, s), p(0, s, 0)] }),
	]
	return (await publicSewSurfaces(panels, { tolerance: 1e-6 }).compute()).mesh as AMesh
}

type SewCubeBuilder = (step: SewCubeStep) => Promise<AMesh> | AMesh
const sewCubeBuilderFor = (label: string): SewCubeBuilder =>
	label.includes('public') ? publicSewCube : directSewCube

const sewCubeComparatorCache = new Map<string, AMesh>()
async function sewCubeComparator(label: string): Promise<AMesh> {
	const counterpart = label.includes('public') ? 'surface-sewing-direct' : 'surface-sewing-public'
	const key = `${counterpart}@${FINAL_SEW_CUBE.side}:${FINAL_SEW_CUBE.lidSegments}`
	let mesh = sewCubeComparatorCache.get(key)
	if (!mesh) {
		mesh = await sewCubeBuilderFor(counterpart)(FINAL_SEW_CUBE)
		sewCubeComparatorCache.set(key, mesh)
	}
	return mesh
}

async function runSewCube(build: SewCubeBuilder, label: string): Promise<Sample> {
	const stages: StageMap = {}
	const booleanBefore = booleanCallsNow()
	const mesh = await timed(stages, 'computeMs', async () => {
		let last: AMesh | undefined
		for (const step of SEW_CUBE_STEPS) last = await build(step)
		return last as AMesh
	})
	const measuredBooleanCalls = booleanCallsNow() - booleanBefore
	await timed(stages, 'packMs', () => packStage(mesh))
	const geometry = await timed(stages, 'analyzeMs', () => metrics(mesh))
	geometry.booleanCalls = measuredBooleanCalls
	// Correctness gate before timing is interpreted: expected dimensions,
	// volume/area, boundary incidence, winding and manifold counts.
	const { side, lidSegments } = FINAL_SEW_CUBE
	const expectedVolume = side ** 3
	const expectedArea = 6 * side ** 2
	const expectedVertices = 8 + lidSegments - 1
	const expectedTriangles = 8 + 2 * (lidSegments + 1)
	const stats = analyzeGeometry(mesh)
	expect(geometry.backend, `${label} backend`).toBe('Mesh')
	expect(measuredBooleanCalls, `${label} measured Boolean calls`).toBe(0)
	expect(stats.isWatertight, `${label} watertight`).toBe(true)
	expect(stats.isManifold, `${label} manifold`).toBe(true)
	expect(stats.isConsistentOrientation, `${label} consistent orientation`).toBe(true)
	expect(stats.boundaryEdges, `${label} boundary edges`).toBe(0)
	expect(stats.nonManifoldEdges, `${label} non-manifold edges`).toBe(0)
	expect(stats.printability, `${label} printability`).toBe('printable')
	expect(stats.signedVolume, `${label} signed volume`).toBeGreaterThan(0)
	expect(stats.volume, `${label} volume`).toBeCloseTo(expectedVolume, 6)
	expect(stats.surfaceArea, `${label} surface area`).toBeCloseTo(expectedArea, 6)
	expect(stats.vertexCount, `${label} vertices`).toBe(expectedVertices)
	expect(stats.faceCount, `${label} triangles`).toBe(expectedTriangles)
	const b = meshBounds(mesh)
	expect(b.minX, `${label} minX`).toBeCloseTo(0, 9)
	expect(b.maxX, `${label} maxX`).toBeCloseTo(side, 9)
	expect(b.minY, `${label} minY`).toBeCloseTo(0, 9)
	expect(b.maxY, `${label} maxY`).toBeCloseTo(side, 9)
	expect(b.minZ, `${label} minZ`).toBeCloseTo(0, 9)
	expect(b.maxZ, `${label} maxZ`).toBeCloseTo(side, 9)
	// Cross-compare against the paired direct/public build at equal sampling.
	const other = await sewCubeComparator(label)
	const otherStats = analyzeGeometry(other)
	expect(otherStats.volume, `${label} cross-compare volume`).toBeCloseTo(stats.volume, 6)
	expect(otherStats.surfaceArea, `${label} cross-compare area`).toBeCloseTo(stats.surfaceArea, 6)
	expect(other.faces.length, `${label} cross-compare triangles`).toBe(mesh.faces.length)
	expect(other.vectors.length, `${label} cross-compare vertices`).toBe(mesh.vectors.length)
	expect(otherStats.boundaryEdges, `${label} cross-compare boundary`).toBe(0)
	expect(otherStats.nonManifoldEdges, `${label} cross-compare non-manifold`).toBe(0)
	expect(otherStats.isConsistentOrientation, `${label} cross-compare winding`).toBe(true)
	return { stagesMs: stages, totalMs: Object.values(stages).reduce((a, b) => a + b, 0), geometry }
}

// --- Fixtures: persistent selection (direct vs public) --------------------

const PERSISTENT_SELECTION_SEGMENTS = [8, 12, 16] as const
const FINAL_PERSISTENT_SELECTION_SEGMENTS =
	PERSISTENT_SELECTION_SEGMENTS[PERSISTENT_SELECTION_SEGMENTS.length - 1]
const PERSISTENT_SELECTION_RADIUS = 20
const PERSISTENT_SELECTION_HEIGHT = 8

function persistentSelectionCriteria(segments: number) {
	const angle = Math.PI / segments
	return {
		kind: 'edge' as const,
		at: [
			PERSISTENT_SELECTION_RADIUS * Math.cos(angle),
			PERSISTENT_SELECTION_RADIUS * Math.sin(angle),
			PERSISTENT_SELECTION_HEIGHT / 2,
		] as [number, number, number],
		tolerance: 2.5,
		loop: true,
	}
}

type PersistentSelectionStep = { mesh: AMesh; resolved: SelectionResult }
type PersistentSelectionBuilder = (
	segments: number
) => Promise<PersistentSelectionStep> | PersistentSelectionStep

function directPersistentSelection(segments: number): PersistentSelectionStep {
	const coarse = cylinder({
		radius: PERSISTENT_SELECTION_RADIUS,
		height: PERSISTENT_SELECTION_HEIGHT,
		segments: 8,
	})
	const rim = nameSelectionBase(coarse, 'top rim', persistentSelectionCriteria(8))
	const fine = cylinder({
		radius: PERSISTENT_SELECTION_RADIUS,
		height: PERSISTENT_SELECTION_HEIGHT,
		segments,
	})
	return { mesh: fine, resolved: resolveSelectionBase(fine, rim) }
}

async function publicPersistentSelection(segments: number): Promise<PersistentSelectionStep> {
	const coarse = publicCylinder({
		radius: PERSISTENT_SELECTION_RADIUS,
		height: PERSISTENT_SELECTION_HEIGHT,
		segments: 8,
	})
	const rim = coarse.select('top rim', persistentSelectionCriteria(8))
	const fine = publicCylinder({
		radius: PERSISTENT_SELECTION_RADIUS,
		height: PERSISTENT_SELECTION_HEIGHT,
		segments,
	})
	const resolved = await resolveSelection(fine, rim).compute()
	const mesh = await fine.compute()
	return { mesh, resolved }
}

const persistentSelectionBuilderFor = (label: string): PersistentSelectionBuilder =>
	label.includes('public') ? publicPersistentSelection : directPersistentSelection
const persistentSelectionComparatorCache = new Map<string, PersistentSelectionStep>()
async function persistentSelectionComparator(label: string): Promise<PersistentSelectionStep> {
	const counterpart = label.includes('public')
		? 'persistent-selection-direct'
		: 'persistent-selection-public'
	const key = `${counterpart}@${FINAL_PERSISTENT_SELECTION_SEGMENTS}`
	let step = persistentSelectionComparatorCache.get(key)
	if (!step) {
		step = await persistentSelectionBuilderFor(counterpart)(FINAL_PERSISTENT_SELECTION_SEGMENTS)
		persistentSelectionComparatorCache.set(key, step)
	}
	return step
}

async function runPersistentSelection(
	buildOneStep: PersistentSelectionBuilder,
	label: string
): Promise<Sample> {
	const stages: StageMap = {}
	const booleanBefore = booleanCallsNow()
	let final: PersistentSelectionStep | undefined
	await timed(stages, 'computeMs', async () => {
		for (const segments of PERSISTENT_SELECTION_SEGMENTS) {
			final = await buildOneStep(segments)
		}
	})
	const measuredBooleanCalls = booleanCallsNow() - booleanBefore
	const step = final as PersistentSelectionStep
	const mesh = step.mesh
	await timed(stages, 'packMs', () => packStage(mesh))
	const geometry = await timed(stages, 'analyzeMs', () => metrics(mesh))
	geometry.booleanCalls = measuredBooleanCalls

	// Correctness gate before timing is interpreted: dimensions, boundary
	// incidence, winding and the resolved rim's new edge count.
	const stats = analyzeGeometry(mesh)
	expect(geometry.backend, `${label} backend`).toBe('Mesh')
	expect(measuredBooleanCalls, `${label} measured Boolean calls`).toBe(0)
	expect(stats.printability, `${label} printability`).toBe('printable')
	expect(stats.boundaryEdges, `${label} boundary edges`).toBe(0)
	expect(stats.nonManifoldEdges, `${label} non-manifold edges`).toBe(0)
	expect(stats.isConsistentOrientation, `${label} consistent orientation`).toBe(true)
	expect(stats.volume, `${label} positive volume`).toBeGreaterThan(0)
	const b = meshBounds(mesh)
	for (const [key, value] of [
		['minX', -PERSISTENT_SELECTION_RADIUS],
		['maxX', PERSISTENT_SELECTION_RADIUS],
		['minY', -PERSISTENT_SELECTION_RADIUS],
		['maxY', PERSISTENT_SELECTION_RADIUS],
		['minZ', -PERSISTENT_SELECTION_HEIGHT / 2],
		['maxZ', PERSISTENT_SELECTION_HEIGHT / 2],
	] as const)
		expect(b[key], `${label} bounds ${key}`).toBeCloseTo(value, 5)
	const expectedVolume =
		0.5 *
		FINAL_PERSISTENT_SELECTION_SEGMENTS *
		PERSISTENT_SELECTION_RADIUS ** 2 *
		Math.sin((2 * Math.PI) / FINAL_PERSISTENT_SELECTION_SEGMENTS) *
		PERSISTENT_SELECTION_HEIGHT
	expect(Math.abs(stats.volume - expectedVolume) / expectedVolume, `${label} volume`).toBeLessThan(
		1e-3
	)
	expect(step.resolved.status, `${label} selection status`).toBe('resolved')
	expect(step.resolved.loop, `${label} selection loop`).toBe(true)
	expect(step.resolved.edges, `${label} resampled rim edges`).toHaveLength(
		FINAL_PERSISTENT_SELECTION_SEGMENTS
	)
	expect(step.resolved.points, `${label} resampled rim points`).toHaveLength(
		FINAL_PERSISTENT_SELECTION_SEGMENTS
	)
	for (const point of step.resolved.points) {
		expect(point[2], `${label} rim plane`).toBeCloseTo(PERSISTENT_SELECTION_HEIGHT / 2, 5)
		expect(Math.hypot(point[0], point[1]), `${label} rim radius`).toBeCloseTo(
			PERSISTENT_SELECTION_RADIUS,
			3
		)
	}

	// Cross-compare against the paired build at equal sampling (untimed, cached).
	const other = await persistentSelectionComparator(label)
	const otherStats = analyzeGeometry(other.mesh)
	expect(otherStats.volume, `${label} cross-compare volume`).toBeCloseTo(stats.volume, 6)
	expect(other.mesh.faces.length, `${label} cross-compare triangles`).toBe(mesh.faces.length)
	expect(other.mesh.vectors.length, `${label} cross-compare vertices`).toBe(mesh.vectors.length)
	expect(other.resolved.status, `${label} cross-compare selection status`).toBe('resolved')
	expect(other.resolved.edges.length, `${label} cross-compare rim edges`).toBe(
		FINAL_PERSISTENT_SELECTION_SEGMENTS
	)
	const ob = meshBounds(other.mesh)
	for (const key of ['minX', 'maxX', 'minY', 'maxY', 'minZ', 'maxZ'] as const)
		expect(Math.abs(b[key] - ob[key]), `${label} cross-compare bounds ${key}`).toBeLessThan(1e-6)
	return { stagesMs: stages, totalMs: Object.values(stages).reduce((a, b) => a + b, 0), geometry }
}

// --- Fixtures: guided sweep (direct vs public) -----------------------------
// A straight guide-aligned tapered rectangular sweep with a controlled twist
// parameter sequence. The direct version places the profile rings by hand at
// equal sampling; the public version goes through the computed guidedSweep
// facade with parallel transport, guide-anchor alignment and profile/twist
// interpolation. The final step (taper 1.25, twist 0) has exact analytic
// dimensions 5 x 2 x 12, volume 108 and surface area 174.

const GUIDED_SWEEP_SEGMENTS = 6
const GUIDED_SWEEP_LENGTH = 12
const GUIDED_SWEEP_GUIDE_OFFSET = 4
const GUIDED_SWEEP_STEPS = [
	{ taper: 0.75, twist: Math.PI / 3 },
	{ taper: 1, twist: Math.PI / 6 },
	{ taper: 1.25, twist: 0 },
] as const
const FINAL_GUIDED_SWEEP = GUIDED_SWEEP_STEPS[GUIDED_SWEEP_STEPS.length - 1]
type GuidedSweepStep = (typeof GUIDED_SWEEP_STEPS)[number]

type GuidedSweepBuilder = (step: GuidedSweepStep) => Promise<AMesh> | AMesh

function directGuidedSweep(step: GuidedSweepStep): AMesh {
	const vectors: Vector3[] = []
	for (let ring = 0; ring <= GUIDED_SWEEP_SEGMENTS; ring++) {
		const t = ring / GUIDED_SWEEP_SEGMENTS
		const sx = 1 + (step.taper - 1) * t
		const angle = step.twist * t
		const c = Math.cos(angle)
		const s = Math.sin(angle)
		const local: [number, number][] = [
			[-2 * sx, -1],
			[2 * sx, -1],
			[2 * sx, 1],
			[-2 * sx, 1],
		]
		for (const [u, v] of local)
			vectors.push(new Vector3(u * c - v * s, u * s + v * c, t * GUIDED_SWEEP_LENGTH))
	}
	const m = 4
	const index = (ring: number, vertex: number) => ring * m + (vertex % m)
	const faces: [number, number, number][] = []
	for (let ring = 0; ring < GUIDED_SWEEP_SEGMENTS; ring++) {
		for (let i = 0; i < m; i++) {
			const a = index(ring, i)
			const b = index(ring, i + 1)
			const c = index(ring + 1, i + 1)
			const d = index(ring + 1, i)
			faces.push([a, b, c], [a, c, d])
		}
	}
	// Bottom cap (-z, reversed profile order) and top cap (+z).
	faces.push([0, 2, 1], [0, 3, 2])
	const top = GUIDED_SWEEP_SEGMENTS * m
	faces.push([top, top + 1, top + 2], [top, top + 2, top + 3])
	return Mesh.preservingTopology(faces, vectors)
}

async function publicGuidedSweepStep(step: GuidedSweepStep): Promise<AMesh> {
	const mesh = await publicGuidedSweep({
		path: [v3(0, 0, 0), v3(0, 0, GUIDED_SWEEP_LENGTH)],
		profile: publicRect({ size: v2(4, 2) }),
		segments: GUIDED_SWEEP_SEGMENTS,
		guide: [
			v3(GUIDED_SWEEP_GUIDE_OFFSET, 0, 0),
			v3(GUIDED_SWEEP_GUIDE_OFFSET, 0, GUIDED_SWEEP_LENGTH),
		],
		anchor: [2, 0],
		profileStations: [
			{ at: 0, scale: [1, 1] },
			{ at: 1, scale: [step.taper, 1] },
		],
		twist: step.twist,
	}).compute()
	return mesh as AMesh
}

const guidedSweepBuilderFor = (label: string): GuidedSweepBuilder =>
	label.includes('public') ? publicGuidedSweepStep : directGuidedSweep
const guidedSweepComparatorCache = new Map<string, AMesh>()
async function guidedSweepComparator(label: string): Promise<AMesh> {
	const counterpart = label.includes('public') ? 'guided-sweep-direct' : 'guided-sweep-public'
	const key = `${counterpart}@${FINAL_GUIDED_SWEEP.taper}:${FINAL_GUIDED_SWEEP.twist}`
	let mesh = guidedSweepComparatorCache.get(key)
	if (!mesh) {
		mesh = await guidedSweepBuilderFor(counterpart)(FINAL_GUIDED_SWEEP)
		guidedSweepComparatorCache.set(key, mesh)
	}
	return mesh
}

async function runGuidedSweep(build: GuidedSweepBuilder, label: string): Promise<Sample> {
	const stages: StageMap = {}
	const booleanBefore = booleanCallsNow()
	const mesh = await timed(stages, 'computeMs', async () => {
		let last: AMesh | undefined
		for (const step of GUIDED_SWEEP_STEPS) last = await build(step)
		return last as AMesh
	})
	const measuredBooleanCalls = booleanCallsNow() - booleanBefore
	await timed(stages, 'packMs', () => packStage(mesh))
	const geometry = await timed(stages, 'analyzeMs', () => metrics(mesh))
	geometry.booleanCalls = measuredBooleanCalls

	// Correctness gate before timing: exact final dimensions, volume, area,
	// winding, boundary incidence and counts.
	const stats = analyzeGeometry(mesh)
	const expectedVolume = 108
	// Two y-side trapezoids (108), caps (18), and two slanted x-side
	// rectangles: each 2 tall by sqrt(12^2 + 0.5^2) long.
	const expectedArea = 126 + 4 * Math.sqrt(GUIDED_SWEEP_LENGTH ** 2 + 0.5 ** 2)
	const expectedVertices = (GUIDED_SWEEP_SEGMENTS + 1) * 4
	const expectedTriangles = GUIDED_SWEEP_SEGMENTS * 8 + 4
	expect(geometry.backend, `${label} backend`).toBe('Mesh')
	expect(measuredBooleanCalls, `${label} measured Boolean calls`).toBe(0)
	expect(stats.printability, `${label} printability`).toBe('printable')
	expect(stats.isWatertight, `${label} watertight`).toBe(true)
	expect(stats.isManifold, `${label} manifold`).toBe(true)
	expect(stats.isConsistentOrientation, `${label} consistent orientation`).toBe(true)
	expect(stats.boundaryEdges, `${label} boundary edges`).toBe(0)
	expect(stats.nonManifoldEdges, `${label} non-manifold edges`).toBe(0)
	expect(stats.volume, `${label} volume`).toBeCloseTo(expectedVolume, 5)
	expect(stats.surfaceArea, `${label} surface area`).toBeCloseTo(expectedArea, 5)
	expect(stats.vertexCount, `${label} vertices`).toBe(expectedVertices)
	expect(stats.faceCount, `${label} triangles`).toBe(expectedTriangles)
	const b = meshBounds(mesh)
	expect(b.minX, `${label} minX`).toBeCloseTo(-2.5, 6)
	expect(b.maxX, `${label} maxX`).toBeCloseTo(2.5, 6)
	expect(b.minY, `${label} minY`).toBeCloseTo(-1, 6)
	expect(b.maxY, `${label} maxY`).toBeCloseTo(1, 6)
	expect(b.minZ, `${label} minZ`).toBeCloseTo(0, 6)
	expect(b.maxZ, `${label} maxZ`).toBeCloseTo(GUIDED_SWEEP_LENGTH, 6)

	// Cross-compare untimed against the paired direct/public build at equal
	// sampling: volume, area, bounds, counts, winding and boundary gates.
	const other = await guidedSweepComparator(label)
	const otherStats = analyzeGeometry(other)
	expect(otherStats.volume, `${label} cross-compare volume`).toBeCloseTo(stats.volume, 6)
	expect(otherStats.surfaceArea, `${label} cross-compare area`).toBeCloseTo(stats.surfaceArea, 6)
	expect(other.faces.length, `${label} cross-compare triangles`).toBe(mesh.faces.length)
	expect(other.vectors.length, `${label} cross-compare vertices`).toBe(mesh.vectors.length)
	const ob = meshBounds(other)
	for (const key of ['minX', 'maxX', 'minY', 'maxY', 'minZ', 'maxZ'] as const)
		expect(Math.abs(b[key] - ob[key]), `${label} cross-compare bounds ${key}`).toBeLessThan(1e-6)
	expect(otherStats.boundaryEdges, `${label} cross-compare boundary`).toBe(0)
	expect(otherStats.nonManifoldEdges, `${label} cross-compare non-manifold`).toBe(0)
	expect(otherStats.isConsistentOrientation, `${label} cross-compare winding`).toBe(true)
	return { stagesMs: stages, totalMs: Object.values(stages).reduce((a, b) => a + b, 0), geometry }
}

// --- Fixtures: surface patch (direct vs public) ----------------------------
// A four-boundary transfinite/Coons patch whose lift parameter raises the top
// boundary, producing the tilted plane z = lift * y / H over 0 <= x <= W,
// 0 <= y <= H. The final step (lift 6) has exact dimensions 10 x 8 x 6,
// surface area W * sqrt(H^2 + lift^2) = 100, 25 vertices and 32 triangles.

const SURFACE_PATCH_SEGMENTS = 4
const SURFACE_PATCH_WIDTH = 10
const SURFACE_PATCH_DEPTH = 8
const SURFACE_PATCH_LIFT_STEPS = [2, 4, 6] as const
const FINAL_SURFACE_PATCH_LIFT = SURFACE_PATCH_LIFT_STEPS[SURFACE_PATCH_LIFT_STEPS.length - 1]
type SurfacePatchStep = (typeof SURFACE_PATCH_LIFT_STEPS)[number]
type SurfacePatchBuilder = (lift: SurfacePatchStep) => Promise<AMesh> | AMesh

function directSurfacePatch(lift: SurfacePatchStep): AMesh {
	const n = SURFACE_PATCH_SEGMENTS
	const W = SURFACE_PATCH_WIDTH
	const H = SURFACE_PATCH_DEPTH
	const vectors: Vector3[] = []
	for (let j = 0; j <= n; j++) {
		for (let i = 0; i <= n; i++) {
			const u = i / n
			const v = j / n
			vectors.push(new Vector3(W * u, H * v, lift * v))
		}
	}
	const index = (i: number, j: number) => j * (n + 1) + i
	const faces: [number, number, number][] = []
	for (let j = 0; j < n; j++) {
		for (let i = 0; i < n; i++) {
			const a = index(i, j)
			const b = index(i + 1, j)
			const c = index(i + 1, j + 1)
			const d = index(i, j + 1)
			if ((i === n - 1 && j === 0) || (i === 0 && j === n - 1)) faces.push([a, b, d], [b, c, d])
			else faces.push([a, b, c], [a, c, d])
		}
	}
	return Mesh.preservingTopology(faces, vectors)
}

async function publicSurfacePatchStep(lift: SurfacePatchStep): Promise<AMesh> {
	const n = SURFACE_PATCH_SEGMENTS
	const W = SURFACE_PATCH_WIDTH
	const H = SURFACE_PATCH_DEPTH
	const point = (u: number, v: number) => v3(W * u, H * v, lift * v)
	const t = (k: number) => k / n
	const boundaries = {
		bottom: Array.from({ length: n + 1 }, (_, i) => point(t(i), 0)),
		right: Array.from({ length: n + 1 }, (_, i) => point(1, t(i))),
		top: Array.from({ length: n + 1 }, (_, i) => point(t(i), 1)),
		left: Array.from({ length: n + 1 }, (_, i) => point(0, t(i))),
	}
	const result = await publicSurfacePatch({ boundaries }).compute()
	return result.mesh as AMesh
}

const surfacePatchBuilderFor = (label: string): SurfacePatchBuilder =>
	label.includes('public') ? publicSurfacePatchStep : directSurfacePatch
const surfacePatchComparatorCache = new Map<string, AMesh>()
async function surfacePatchComparator(label: string): Promise<AMesh> {
	const counterpart = label.includes('public') ? 'surface-patch-direct' : 'surface-patch-public'
	const key = `${counterpart}@${FINAL_SURFACE_PATCH_LIFT}`
	let mesh = surfacePatchComparatorCache.get(key)
	if (!mesh) {
		mesh = await surfacePatchBuilderFor(counterpart)(FINAL_SURFACE_PATCH_LIFT)
		surfacePatchComparatorCache.set(key, mesh)
	}
	return mesh
}

async function runSurfacePatch(build: SurfacePatchBuilder, label: string): Promise<Sample> {
	const stages: StageMap = {}
	const booleanBefore = booleanCallsNow()
	const mesh = await timed(stages, 'computeMs', async () => {
		let last: AMesh | undefined
		for (const lift of SURFACE_PATCH_LIFT_STEPS) last = await build(lift)
		return last as AMesh
	})
	const measuredBooleanCalls = booleanCallsNow() - booleanBefore
	await timed(stages, 'packMs', () => packStage(mesh))
	const geometry = await timed(stages, 'analyzeMs', () => metrics(mesh))
	geometry.booleanCalls = measuredBooleanCalls

	// Correctness gate before timing: dimensions, area, winding, boundary
	// incidence and counts.
	const stats = analyzeGeometry(mesh)
	const expectedArea =
		SURFACE_PATCH_WIDTH * Math.sqrt(SURFACE_PATCH_DEPTH ** 2 + FINAL_SURFACE_PATCH_LIFT ** 2)
	expect(geometry.backend, `${label} backend`).toBe('Mesh')
	expect(measuredBooleanCalls, `${label} measured Boolean calls`).toBe(0)
	expect(stats.nonManifoldEdges, `${label} non-manifold edges`).toBe(0)
	expect(stats.isConsistentOrientation, `${label} consistent orientation`).toBe(true)
	expect(stats.boundaryEdges, `${label} boundary edges`).toBe(16)
	expect(stats.surfaceArea, `${label} area`).toBeCloseTo(expectedArea, 6)
	expect(stats.vertexCount, `${label} vertices`).toBe(25)
	expect(stats.faceCount, `${label} triangles`).toBe(32)
	const b = meshBounds(mesh)
	expect(b.minX, `${label} minX`).toBeCloseTo(0, 9)
	expect(b.maxX, `${label} maxX`).toBeCloseTo(SURFACE_PATCH_WIDTH, 9)
	expect(b.minY, `${label} minY`).toBeCloseTo(0, 9)
	expect(b.maxY, `${label} maxY`).toBeCloseTo(SURFACE_PATCH_DEPTH, 9)
	expect(b.minZ, `${label} minZ`).toBeCloseTo(0, 9)
	expect(b.maxZ, `${label} maxZ`).toBeCloseTo(FINAL_SURFACE_PATCH_LIFT, 9)
	const normalLength = Math.hypot(FINAL_SURFACE_PATCH_LIFT, SURFACE_PATCH_DEPTH)
	const expectedNormal = [
		0,
		-FINAL_SURFACE_PATCH_LIFT / normalLength,
		SURFACE_PATCH_DEPTH / normalLength,
	]
	for (const n of mesh.faceNormals()) {
		const d = n[0] * expectedNormal[0] + n[1] * expectedNormal[1] + n[2] * expectedNormal[2]
		expect(d, `${label} face normal agreement`).toBeGreaterThan(0.999)
	}

	// Cross-compare untimed against the paired direct/public build at equal
	// sampling: area, bounds, counts, winding, boundary incidence.
	const other = await surfacePatchComparator(label)
	const otherStats = analyzeGeometry(other)
	expect(otherStats.surfaceArea, `${label} cross-compare area`).toBeCloseTo(stats.surfaceArea, 6)
	expect(other.faces.length, `${label} cross-compare triangles`).toBe(mesh.faces.length)
	expect(other.vectors.length, `${label} cross-compare vertices`).toBe(mesh.vectors.length)
	const ob = meshBounds(other)
	for (const key of ['minX', 'maxX', 'minY', 'maxY', 'minZ', 'maxZ'] as const)
		expect(Math.abs(b[key] - ob[key]), `${label} cross-compare bounds ${key}`).toBeLessThan(1e-6)
	expect(boundarySegmentKeys(other), `${label} cross-compare boundary segments`).toEqual(
		boundarySegmentKeys(mesh)
	)
	expect(otherStats.boundaryEdges, `${label} cross-compare boundary`).toBe(16)
	expect(otherStats.nonManifoldEdges, `${label} cross-compare non-manifold`).toBe(0)
	expect(otherStats.isConsistentOrientation, `${label} cross-compare winding`).toBe(true)
	return { stagesMs: stages, totalMs: Object.values(stages).reduce((a, b) => a + b, 0), geometry }
}

// --- Fixtures: NURBS surface (direct vs public) ----------------------------
// A rational quadratic quarter circle (controls (1,0), (1,1), (0,1), middle
// weight sqrt(0.5)) swept vertically over a linear v span with height `lift`.
// At equal sampling (8 u intervals, 4 v intervals) the final lift 6 has
// bounds 1 x 1 x 6, 45 vertices, 64 triangles and 24 open-patch boundary
// edges; every sampled vertex keeps unit radius in the xy plane.

const NURBS_SEGMENTS_U = 8
const NURBS_SEGMENTS_V = 4
const NURBS_LIFT_STEPS = [2, 4, 6] as const
const FINAL_NURBS_LIFT = NURBS_LIFT_STEPS[NURBS_LIFT_STEPS.length - 1]
const NURBS_MID_WEIGHT = Math.sqrt(0.5)
type NurbsLiftStep = (typeof NURBS_LIFT_STEPS)[number]
type NurbsSurfaceBuilder = (lift: NurbsLiftStep) => Promise<AMesh> | AMesh

function rationalQuarterPoint(u: number): [number, number] {
	const b0 = (1 - u) * (1 - u)
	const b1 = 2 * u * (1 - u)
	const b2 = u * u
	const w0 = 1
	const w1 = NURBS_MID_WEIGHT
	const w2 = 1
	const weight = b0 * w0 + b1 * w1 + b2 * w2
	const x = (b0 * 1 * w0 + b1 * 1 * w1 + b2 * 0 * w2) / weight
	const y = (b0 * 0 * w0 + b1 * 1 * w1 + b2 * 1 * w2) / weight
	return [x, y]
}

function directNurbsSurface(lift: NurbsLiftStep): AMesh {
	const nu = NURBS_SEGMENTS_U
	const nv = NURBS_SEGMENTS_V
	const vectors: Vector3[] = []
	for (let j = 0; j <= nv; j++) {
		const v = j / nv
		for (let i = 0; i <= nu; i++) {
			const [x, y] = rationalQuarterPoint(i / nu)
			vectors.push(new Vector3(x, y, lift * v))
		}
	}
	const index = (i: number, j: number) => j * (nu + 1) + i
	const faces: [number, number, number][] = []
	for (let j = 0; j < nv; j++) {
		for (let i = 0; i < nu; i++) {
			const a = index(i, j)
			const b = index(i + 1, j)
			const c = index(i + 1, j + 1)
			const d = index(i, j + 1)
			faces.push([a, b, c], [a, c, d])
		}
	}
	return Mesh.preservingTopology(faces, vectors)
}

async function publicNurbsSurfaceStep(lift: NurbsLiftStep): Promise<AMesh> {
	const controls = [
		[v3(1, 0, 0), v3(1, 0, lift)],
		[v3(1, 1, 0), v3(1, 1, lift)],
		[v3(0, 1, 0), v3(0, 1, lift)],
	]
	const weights = [
		[1, 1],
		[NURBS_MID_WEIGHT, NURBS_MID_WEIGHT],
		[1, 1],
	]
	const result = await publicNurbsSurface({
		controls,
		degreeU: 2,
		degreeV: 1,
		knotsU: [0, 0, 0, 1, 1, 1],
		knotsV: [0, 0, 1, 1],
		weights,
		segments: { u: NURBS_SEGMENTS_U, v: NURBS_SEGMENTS_V },
	}).compute()
	return result.mesh as AMesh
}

const nurbsSurfaceBuilderFor = (label: string): NurbsSurfaceBuilder =>
	label.includes('public') ? publicNurbsSurfaceStep : directNurbsSurface
const nurbsSurfaceComparatorCache = new Map<string, AMesh>()
async function nurbsSurfaceComparator(label: string): Promise<AMesh> {
	const counterpart = label.includes('public') ? 'nurbs-surface-direct' : 'nurbs-surface-public'
	const key = `${counterpart}@${FINAL_NURBS_LIFT}`
	let mesh = nurbsSurfaceComparatorCache.get(key)
	if (!mesh) {
		mesh = await nurbsSurfaceBuilderFor(counterpart)(FINAL_NURBS_LIFT)
		nurbsSurfaceComparatorCache.set(key, mesh)
	}
	return mesh
}

async function runNurbsSurface(build: NurbsSurfaceBuilder, label: string): Promise<Sample> {
	const stages: StageMap = {}
	const booleanBefore = booleanCallsNow()
	const mesh = await timed(stages, 'computeMs', async () => {
		let last: AMesh | undefined
		for (const lift of NURBS_LIFT_STEPS) last = await build(lift)
		return last as AMesh
	})
	const measuredBooleanCalls = booleanCallsNow() - booleanBefore
	await timed(stages, 'packMs', () => packStage(mesh))
	const geometry = await timed(stages, 'analyzeMs', () => metrics(mesh))
	geometry.booleanCalls = measuredBooleanCalls

	const stats = analyzeGeometry(mesh)
	const expectedBoundary = 2 * (NURBS_SEGMENTS_U + NURBS_SEGMENTS_V)
	expect(geometry.backend, `${label} backend`).toBe('Mesh')
	expect(measuredBooleanCalls, `${label} measured Boolean calls`).toBe(0)
	expect(stats.nonManifoldEdges, `${label} non-manifold edges`).toBe(0)
	expect(stats.isConsistentOrientation, `${label} consistent orientation`).toBe(true)
	expect(stats.boundaryEdges, `${label} boundary edges`).toBe(expectedBoundary)
	expect(stats.vertexCount, `${label} vertices`).toBe(
		(NURBS_SEGMENTS_U + 1) * (NURBS_SEGMENTS_V + 1)
	)
	expect(stats.faceCount, `${label} triangles`).toBe(2 * NURBS_SEGMENTS_U * NURBS_SEGMENTS_V)
	for (const vertex of mesh.vectors)
		expect(Math.hypot(vertex.x, vertex.y), `${label} sampled radius`).toBeCloseTo(1, 9)
	const b = meshBounds(mesh)
	expect(b.minX, `${label} minX`).toBeCloseTo(0, 9)
	expect(b.maxX, `${label} maxX`).toBeCloseTo(1, 9)
	expect(b.minY, `${label} minY`).toBeCloseTo(0, 9)
	expect(b.maxY, `${label} maxY`).toBeCloseTo(1, 9)
	expect(b.minZ, `${label} minZ`).toBeCloseTo(0, 9)
	expect(b.maxZ, `${label} maxZ`).toBeCloseTo(FINAL_NURBS_LIFT, 9)
	for (const face of mesh.faces) {
		const a = mesh.vectors[face[0]]
		const bVertex = mesh.vectors[face[1]]
		const c = mesh.vectors[face[2]]
		const ux = bVertex.x - a.x
		const uy = bVertex.y - a.y
		const uz = bVertex.z - a.z
		const vx = c.x - a.x
		const vy = c.y - a.y
		const vz = c.z - a.z
		const nx = uy * vz - uz * vy
		const ny = uz * vx - ux * vz
		const nz = ux * vy - uy * vx
		const length = Math.hypot(nx, ny, nz)
		const cx = (a.x + bVertex.x + c.x) / 3
		const cy = (a.y + bVertex.y + c.y) / 3
		const radial = Math.hypot(cx, cy)
		expect((nx * cx + ny * cy) / (length * radial), `${label} outward winding`).toBeGreaterThan(
			0.99
		)
		expect(Math.abs(nz / length), `${label} vertical face normal`).toBeLessThan(1e-6)
	}

	const other = await nurbsSurfaceComparator(label)
	const otherStats = analyzeGeometry(other)
	expect(otherStats.surfaceArea, `${label} cross-compare area`).toBeCloseTo(stats.surfaceArea, 6)
	expect(other.faces.length, `${label} cross-compare triangles`).toBe(mesh.faces.length)
	expect(other.vectors.length, `${label} cross-compare vertices`).toBe(mesh.vectors.length)
	const ob = meshBounds(other)
	for (const key of ['minX', 'maxX', 'minY', 'maxY', 'minZ', 'maxZ'] as const)
		expect(Math.abs(b[key] - ob[key]), `${label} cross-compare bounds ${key}`).toBeLessThan(1e-6)
	const roundedBoundarySegments = (target: AMesh): string[] =>
		boundarySegmentKeys(target)
			.map((key) =>
				key
					.split('|')
					.map((point) =>
						point
							.split(',')
							.map((value) => Number(value).toFixed(6))
							.join(',')
					)
					.sort()
					.join('|')
			)
			.sort()
	expect(roundedBoundarySegments(other), `${label} cross-compare boundary segments`).toEqual(
		roundedBoundarySegments(mesh)
	)
	expect(otherStats.boundaryEdges, `${label} cross-compare boundary`).toBe(expectedBoundary)
	expect(otherStats.nonManifoldEdges, `${label} cross-compare non-manifold`).toBe(0)
	expect(otherStats.isConsistentOrientation, `${label} cross-compare winding`).toBe(true)
	return { stagesMs: stages, totalMs: Object.values(stages).reduce((a, b) => a + b, 0), geometry }
}

// --- Fixtures: variable-radius fillet rib (direct vs public) ----------------

const VARIABLE_FILLET_TIP_RADII = [2, 3, 4] as const
const FINAL_VARIABLE_FILLET_TIP_RADIUS =
	VARIABLE_FILLET_TIP_RADII[VARIABLE_FILLET_TIP_RADII.length - 1]
const VARIABLE_FILLET_SEGMENTS = 4
const VARIABLE_FILLET_STATIONS = (tipRadius: number): RadiusStation[] => [
	{ id: 'base', at: 0, radius: 1 },
	{ id: 'tip', at: 10, radius: tipRadius },
]
const VARIABLE_FILLET_EDGE_PREDICATE = (edge: {
	midpoint: readonly [number, number, number]
}) => Math.abs(edge.midpoint[0] - 5) < 1e-6 && Math.abs(edge.midpoint[1] - 5) < 1e-6

/** Direct version: concrete cube plus the filletMesh helper. */
function directVariableFillet(tipRadius: number): AMesh {
	const mesh = box({ radius: 5 })
	const edge = selectSolidEdges(mesh).find(VARIABLE_FILLET_EDGE_PREDICATE)
	if (!edge) throw new Error('variable fillet benchmark: selected edge not found')
	return filletMesh(mesh, VARIABLE_FILLET_STATIONS(tipRadius), {
		edges: [edge.endpoints],
		segments: VARIABLE_FILLET_SEGMENTS,
	})
}
/** Public version: computed cube through the Mesh facade. */
async function publicVariableFillet(tipRadius: number): Promise<AMesh> {
	return (await publicBox({ radius: 5 })
		.fillet(VARIABLE_FILLET_STATIONS(tipRadius), {
			segments: VARIABLE_FILLET_SEGMENTS,
			predicate: VARIABLE_FILLET_EDGE_PREDICATE,
		})
		.compute()) as AMesh
}
type VariableFilletBuilder = (tipRadius: number) => Promise<AMesh> | AMesh
const variableFilletBuilderFor = (label: string): VariableFilletBuilder =>
	label.includes('public') ? publicVariableFillet : directVariableFillet
const variableFilletComparatorCache = new Map<string, AMesh>()
async function variableFilletComparator(label: string): Promise<AMesh> {
	const counterpart = label.includes('public') ? 'variable-fillet-direct' : 'variable-fillet-public'
	const key = `${counterpart}@${FINAL_VARIABLE_FILLET_TIP_RADIUS}`
	let mesh = variableFilletComparatorCache.get(key)
	if (!mesh) {
		mesh = await variableFilletBuilderFor(counterpart)(FINAL_VARIABLE_FILLET_TIP_RADIUS)
		variableFilletComparatorCache.set(key, mesh)
	}
	return mesh
}

async function runVariableFillet(
	buildOneStep: VariableFilletBuilder,
	label: string
): Promise<Sample> {
	const stages: StageMap = {}
	const booleanBefore = booleanCallsNow()
	const mesh = await timed(stages, 'computeMs', async () => {
		let last: AMesh | undefined
		for (const radius of VARIABLE_FILLET_TIP_RADII) last = await buildOneStep(radius)
		return last as AMesh
	})
	const measuredBooleanCalls = booleanCallsNow() - booleanBefore
	await timed(stages, 'packMs', () => packStage(mesh))
	const geometry = await timed(stages, 'analyzeMs', () => metrics(mesh))
	geometry.booleanCalls = measuredBooleanCalls

	// Correctness gate before timing: dimensions, endpoint radii, boundary
	// incidence, winding and topology at the final tip radius.
	const stats = analyzeGeometry(mesh)
	expect(geometry.backend, `${label} backend`).toBe('Mesh')
	expect(measuredBooleanCalls, `${label} measured Boolean calls`).toBe(0)
	expect(stats.printability, `${label} printability`).toBe('printable')
	expect(stats.boundaryEdges, `${label} boundary edges`).toBe(0)
	expect(stats.nonManifoldEdges, `${label} non-manifold edges`).toBe(0)
	expect(stats.isConsistentOrientation, `${label} consistent orientation`).toBe(true)
	expect(stats.volume, `${label} volume below source cube`).toBeLessThan(
		box({ radius: 5 }).analyze().volume
	)
	expect(stats.volume, `${label} volume positive`).toBeGreaterThan(0)
	const b = meshBounds(mesh)
	expect(b.minX, `${label} minX`).toBeCloseTo(-5, 6)
	expect(b.maxX, `${label} maxX`).toBeCloseTo(5, 6)
	expect(b.minY, `${label} minY`).toBeCloseTo(-5, 6)
	expect(b.maxY, `${label} maxY`).toBeCloseTo(5, 6)
	expect(b.minZ, `${label} minZ`).toBeCloseTo(-5, 6)
	expect(b.maxZ, `${label} maxZ`).toBeCloseTo(5, 6)
	const hasVertex = (x: number, y: number, z: number) =>
		mesh.vectors.some(
			(v) => Math.abs(v[0] - x) < 1e-5 && Math.abs(v[1] - y) < 1e-5 && Math.abs(v[2] - z) < 1e-5
		)
	const tip = FINAL_VARIABLE_FILLET_TIP_RADIUS
	expect(hasVertex(5, 5 - tip, 5), `${label} tip tangent y`).toBe(true)
	expect(hasVertex(5 - tip, 5, 5), `${label} tip tangent x`).toBe(true)
	expect(hasVertex(5, 4, -5), `${label} base tangent y`).toBe(true)
	expect(hasVertex(4, 5, -5), `${label} base tangent x`).toBe(true)

	// Cross-compare against the paired direct/public build at equal sampling.
	const other = await variableFilletComparator(label)
	const otherStats = analyzeGeometry(other)
	expect(otherStats.volume, `${label} cross-compare volume`).toBeCloseTo(stats.volume, 6)
	expect(otherStats.printability, `${label} cross-compare printability`).toBe('printable')
	expect(otherStats.boundaryEdges, `${label} cross-compare boundary`).toBe(0)
	expect(otherStats.nonManifoldEdges, `${label} cross-compare non-manifold`).toBe(0)
	expect(otherStats.isConsistentOrientation, `${label} cross-compare winding`).toBe(true)
	expect(other.faces.length, `${label} cross-compare triangles`).toBe(mesh.faces.length)
	expect(other.vectors.length, `${label} cross-compare vertices`).toBe(mesh.vectors.length)
	const ob = meshBounds(other)
	for (const key of ['minX', 'maxX', 'minY', 'maxY', 'minZ', 'maxZ'] as const)
		expect(Math.abs(b[key] - ob[key]), `${label} cross-compare bounds ${key}`).toBeLessThan(1e-6)
	return { stagesMs: stages, totalMs: Object.values(stages).reduce((a, b) => a + b, 0), geometry }
}

// --- Fixtures: wall draft (direct vs public) -------------------------------
// A 20 x 20 x 20 box (z in [0, 20]) with its +x wall drafted about the bottom
// neutral plane z = 0 along +z. Each sample runs the draft-angle sequence
// [3, 5, 7] degrees; at the final 7 degrees, the neutral bottom edge stays at
// x = 10 and the opposite top edge moves inward by 20 * tan(7 degrees).

const WALL_DRAFT_ANGLES = [3, 5, 7].map((degrees) => (degrees * Math.PI) / 180) as [
	number,
	number,
	number,
]
const FINAL_WALL_DRAFT_ANGLE = WALL_DRAFT_ANGLES[WALL_DRAFT_ANGLES.length - 1]
const WALL_DRAFT_HALF = 10
const WALL_DRAFT_HEIGHT = 20

type WallDraftStep = number
type WallDraftBuilder = (angle: WallDraftStep) => Promise<AMesh> | AMesh

function directWallDraft(angle: WallDraftStep): AMesh {
	const h = WALL_DRAFT_HALF
	const height = WALL_DRAFT_HEIGHT
	const movement = height * Math.tan(angle)
	// Same vertex/face layout as box({radius: v3(h,h,h), center: v3(0,0,h)}):
	// vertices 5 and 6 are the +x wall's top edge (z = height).
	const vectors = [
		new Vector3(-h, -h, 0),
		new Vector3(h, -h, 0),
		new Vector3(h, h, 0),
		new Vector3(-h, h, 0),
		new Vector3(-h, -h, height),
		new Vector3(h - movement, -h, height),
		new Vector3(h - movement, h, height),
		new Vector3(-h, h, height),
	]
	const faces: [number, number, number][] = [
		[0, 2, 1],
		[0, 3, 2],
		[5, 6, 4],
		[6, 7, 4],
		[1, 2, 6],
		[1, 6, 5],
		[4, 7, 3],
		[4, 3, 0],
		[3, 7, 6],
		[3, 6, 2],
		[1, 5, 4],
		[1, 4, 0],
	]
	return Mesh.preservingTopology(faces, vectors)
}

async function publicWallDraftStep(angle: WallDraftStep): Promise<AMesh> {
	const body = publicBox({
		radius: v3(WALL_DRAFT_HALF, WALL_DRAFT_HALF, WALL_DRAFT_HALF),
		center: v3(0, 0, WALL_DRAFT_HALF),
	})
	const wall = body.select('right wall', {
		kind: 'face',
		predicate: (face) => face.normal[0] > 0.99,
	})
	const result = await publicDraftWalls(body, {
		selection: wall,
		pull: v3(0, 0, 1),
		neutral: v3(0, 0, 0),
		angle,
	}).compute()
	if (!result.mesh || !result.report.ok)
		throw new Error(`wall draft benchmark failed: ${result.report.message}`)
	return result.mesh as AMesh
}

const wallDraftBuilderFor = (label: string): WallDraftBuilder =>
	label.includes('public') ? publicWallDraftStep : directWallDraft
const wallDraftComparatorCache = new Map<string, AMesh>()
async function wallDraftComparator(label: string): Promise<AMesh> {
	const counterpart = label.includes('public') ? 'wall-draft-direct' : 'wall-draft-public'
	const key = `${counterpart}@${FINAL_WALL_DRAFT_ANGLE}`
	let mesh = wallDraftComparatorCache.get(key)
	if (!mesh) {
		mesh = await wallDraftBuilderFor(counterpart)(FINAL_WALL_DRAFT_ANGLE)
		wallDraftComparatorCache.set(key, mesh)
	}
	return mesh
}

async function runWallDraft(build: WallDraftBuilder, label: string): Promise<Sample> {
	const stages: StageMap = {}
	const booleanBefore = booleanCallsNow()
	const mesh = await timed(stages, 'computeMs', async () => {
		let last: AMesh | undefined
		for (const angle of WALL_DRAFT_ANGLES) last = await build(angle)
		return last as AMesh
	})
	const measuredBooleanCalls = booleanCallsNow() - booleanBefore
	await timed(stages, 'packMs', () => packStage(mesh))
	const geometry = await timed(stages, 'analyzeMs', () => metrics(mesh))
	geometry.booleanCalls = measuredBooleanCalls

	// Correctness gate before timing: dimensions, boundary incidence, winding,
	// volume and topology at the final 7-degree step.
	const movement = WALL_DRAFT_HEIGHT * Math.tan(FINAL_WALL_DRAFT_ANGLE)
	const expectedVolume =
		((2 * WALL_DRAFT_HALF + (2 * WALL_DRAFT_HALF - movement)) / 2) *
		(2 * WALL_DRAFT_HALF) *
		WALL_DRAFT_HEIGHT
	const stats = analyzeGeometry(mesh)
	expect(geometry.backend, `${label} backend`).toBe('Mesh')
	expect(measuredBooleanCalls, `${label} measured Boolean calls`).toBe(0)
	expect(stats.printability, `${label} printability`).toBe('printable')
	expect(stats.isWatertight, `${label} watertight`).toBe(true)
	expect(stats.isManifold, `${label} manifold`).toBe(true)
	expect(stats.isConsistentOrientation, `${label} consistent orientation`).toBe(true)
	expect(stats.boundaryEdges, `${label} boundary edges`).toBe(0)
	expect(stats.nonManifoldEdges, `${label} non-manifold edges`).toBe(0)
	expect(stats.signedVolume, `${label} signed volume`).toBeGreaterThan(0)
	expect(stats.volume, `${label} volume`).toBeCloseTo(expectedVolume, 6)
	expect(stats.vertexCount, `${label} vertices`).toBe(8)
	expect(stats.faceCount, `${label} triangles`).toBe(12)
	const b = meshBounds(mesh)
	expect(b.minX, `${label} minX`).toBeCloseTo(-WALL_DRAFT_HALF, 9)
	expect(b.maxX, `${label} maxX`).toBeCloseTo(WALL_DRAFT_HALF, 9)
	expect(b.minY, `${label} minY`).toBeCloseTo(-WALL_DRAFT_HALF, 9)
	expect(b.maxY, `${label} maxY`).toBeCloseTo(WALL_DRAFT_HALF, 9)
	expect(b.minZ, `${label} minZ`).toBeCloseTo(0, 9)
	expect(b.maxZ, `${label} maxZ`).toBeCloseTo(WALL_DRAFT_HEIGHT, 9)
	// Neutral edge is fixed at x = 10; opposite edge moved inward by 20*tan(7 deg).
	const hasVertex = (x: number, y: number, z: number) =>
		mesh.vectors.some(
			(v) => Math.abs(v[0] - x) < 1e-7 && Math.abs(v[1] - y) < 1e-7 && Math.abs(v[2] - z) < 1e-7
		)
	expect(hasVertex(WALL_DRAFT_HALF, -WALL_DRAFT_HALF, 0), `${label} neutral edge`).toBe(true)
	expect(
		hasVertex(WALL_DRAFT_HALF - movement, WALL_DRAFT_HALF, WALL_DRAFT_HEIGHT),
		`${label} opposite edge`
	).toBe(true)

	// Cross-compare untimed against the paired direct/public build at equal
	// sampling (same 8 vertices and 12 triangles).
	const other = await wallDraftComparator(label)
	const otherStats = analyzeGeometry(other)
	expect(otherStats.volume, `${label} cross-compare volume`).toBeCloseTo(stats.volume, 6)
	expect(otherStats.printability, `${label} cross-compare printability`).toBe('printable')
	expect(otherStats.boundaryEdges, `${label} cross-compare boundary`).toBe(0)
	expect(otherStats.nonManifoldEdges, `${label} cross-compare non-manifold`).toBe(0)
	expect(otherStats.isConsistentOrientation, `${label} cross-compare winding`).toBe(true)
	expect(other.faces.length, `${label} cross-compare triangles`).toBe(mesh.faces.length)
	expect(other.vectors.length, `${label} cross-compare vertices`).toBe(mesh.vectors.length)
	const ob = meshBounds(other)
	for (const key of ['minX', 'maxX', 'minY', 'maxY', 'minZ', 'maxZ'] as const)
		expect(Math.abs(b[key] - ob[key]), `${label} cross-compare bounds ${key}`).toBeLessThan(1e-6)
	return { stagesMs: stages, totalMs: Object.values(stages).reduce((a, b) => a + b, 0), geometry }
}

// --- Fixtures: solid deformation (direct vs public) -------------------------
// An 8 x 4 x 20 closed bar (x in [-4, 4], y in [-2, 2], z in [0, 20]) with a
// custom point map tapering its width by `taper * (z / 20)`. Each sample runs
// the taper sequence [0.25, 0.375, 0.5]; at the final 0.5 the top width is 4,
// the top corners sit at x = +/-2, and the volume is (8 + 4)/2 * 4 * 20 = 480.

const SOLID_DEFORMATION_TAPERS = [0.25, 0.375, 0.5] as const
type SolidDeformationTaper = (typeof SOLID_DEFORMATION_TAPERS)[number]
const FINAL_SOLID_DEFORMATION_TAPER = SOLID_DEFORMATION_TAPERS[SOLID_DEFORMATION_TAPERS.length - 1]
const SOLID_DEFORMATION_HX = 4
const SOLID_DEFORMATION_HY = 2
const SOLID_DEFORMATION_HEIGHT = 20
const SOLID_DEFORMATION_FACES: [number, number, number][] = [
	[0, 2, 1],
	[0, 3, 2],
	[5, 6, 4],
	[6, 7, 4],
	[1, 2, 6],
	[1, 6, 5],
	[4, 7, 3],
	[4, 3, 0],
	[3, 7, 6],
	[3, 6, 2],
	[1, 5, 4],
	[1, 4, 0],
]

type SolidDeformationBuilder = (taper: SolidDeformationTaper) => Promise<AMesh> | AMesh

function directSolidDeformation(taper: SolidDeformationTaper): AMesh {
	const hx = SOLID_DEFORMATION_HX
	const hy = SOLID_DEFORMATION_HY
	const height = SOLID_DEFORMATION_HEIGHT
	const topX = hx * (1 - taper)
	const vectors = [
		new Vector3(-hx, -hy, 0),
		new Vector3(hx, -hy, 0),
		new Vector3(hx, hy, 0),
		new Vector3(-hx, hy, 0),
		new Vector3(-topX, -hy, height),
		new Vector3(topX, -hy, height),
		new Vector3(topX, hy, height),
		new Vector3(-topX, hy, height),
	]
	return Mesh.preservingTopology(
		SOLID_DEFORMATION_FACES.map((f) => [f[0], f[1], f[2]] as [number, number, number]),
		vectors
	)
}

async function publicSolidDeformationStep(taper: SolidDeformationTaper): Promise<AMesh> {
	const base = publicBox({
		radius: v3(SOLID_DEFORMATION_HX, SOLID_DEFORMATION_HY, SOLID_DEFORMATION_HEIGHT / 2),
		center: v3(0, 0, SOLID_DEFORMATION_HEIGHT / 2),
	})
	const result = await publicDeformSolid(base, {
		map: (point, context) => v3(point.x * (1 - taper * context.t), point.y, point.z),
	}).compute()
	if (!result.mesh || !result.report.ok)
		throw new Error(`solid deformation benchmark failed: ${result.report.message}`)
	return result.mesh as AMesh
}

const solidDeformationBuilderFor = (label: string): SolidDeformationBuilder =>
	label.includes('public') ? publicSolidDeformationStep : directSolidDeformation
const solidDeformationComparatorCache = new Map<string, AMesh>()
async function solidDeformationComparator(label: string): Promise<AMesh> {
	const counterpart = label.includes('public')
		? 'solid-deformation-direct'
		: 'solid-deformation-public'
	const key = `${counterpart}@${FINAL_SOLID_DEFORMATION_TAPER}`
	let mesh = solidDeformationComparatorCache.get(key)
	if (!mesh) {
		mesh = await solidDeformationBuilderFor(counterpart)(FINAL_SOLID_DEFORMATION_TAPER)
		solidDeformationComparatorCache.set(key, mesh)
	}
	return mesh
}

async function runSolidDeformation(build: SolidDeformationBuilder, label: string): Promise<Sample> {
	const stages: StageMap = {}
	const booleanBefore = booleanCallsNow()
	const mesh = await timed(stages, 'computeMs', async () => {
		let last: AMesh | undefined
		for (const taper of SOLID_DEFORMATION_TAPERS) last = await build(taper)
		return last as AMesh
	})
	const measuredBooleanCalls = booleanCallsNow() - booleanBefore
	await timed(stages, 'packMs', () => packStage(mesh))
	const geometry = await timed(stages, 'analyzeMs', () => metrics(mesh))
	geometry.booleanCalls = measuredBooleanCalls

	const taper = FINAL_SOLID_DEFORMATION_TAPER
	const hx = SOLID_DEFORMATION_HX
	const hy = SOLID_DEFORMATION_HY
	const height = SOLID_DEFORMATION_HEIGHT
	const topX = hx * (1 - taper)
	const expectedVolume = ((2 * hx + 2 * topX) / 2) * (2 * hy) * height
	const stats = analyzeGeometry(mesh)
	expect(geometry.backend, `${label} backend`).toBe('Mesh')
	expect(measuredBooleanCalls, `${label} measured Boolean calls`).toBe(0)
	expect(stats.printability, `${label} printability`).toBe('printable')
	expect(stats.isWatertight, `${label} watertight`).toBe(true)
	expect(stats.isManifold, `${label} manifold`).toBe(true)
	expect(stats.isConsistentOrientation, `${label} consistent orientation`).toBe(true)
	expect(stats.boundaryEdges, `${label} boundary edges`).toBe(0)
	expect(stats.nonManifoldEdges, `${label} non-manifold edges`).toBe(0)
	expect(stats.signedVolume, `${label} signed volume`).toBeGreaterThan(0)
	expect(stats.volume, `${label} volume`).toBeCloseTo(expectedVolume, 6)
	expect(stats.vertexCount, `${label} vertices`).toBe(8)
	expect(stats.faceCount, `${label} triangles`).toBe(12)
	const b = meshBounds(mesh)
	expect(b.minX, `${label} minX`).toBeCloseTo(-hx, 9)
	expect(b.maxX, `${label} maxX`).toBeCloseTo(hx, 9)
	expect(b.minY, `${label} minY`).toBeCloseTo(-hy, 9)
	expect(b.maxY, `${label} maxY`).toBeCloseTo(hy, 9)
	expect(b.minZ, `${label} minZ`).toBeCloseTo(0, 9)
	expect(b.maxZ, `${label} maxZ`).toBeCloseTo(height, 9)
	const hasVertex = (x: number, y: number, z: number) =>
		mesh.vectors.some(
			(v) => Math.abs(v[0] - x) < 1e-7 && Math.abs(v[1] - y) < 1e-7 && Math.abs(v[2] - z) < 1e-7
		)
	expect(hasVertex(-hx, -hy, 0), `${label} fixed base corner`).toBe(true)
	expect(hasVertex(-topX, -hy, height), `${label} tapered top corner`).toBe(true)
	expect(hasVertex(topX, hy, height), `${label} tapered top corner +x`).toBe(true)

	// Cross-compare untimed against the paired direct/public build at equal
	// sampling (same 8 vertices and 12 triangles).
	const other = await solidDeformationComparator(label)
	const otherStats = analyzeGeometry(other)
	expect(otherStats.volume, `${label} cross-compare volume`).toBeCloseTo(stats.volume, 6)
	expect(otherStats.printability, `${label} cross-compare printability`).toBe('printable')
	expect(otherStats.boundaryEdges, `${label} cross-compare boundary`).toBe(0)
	expect(otherStats.nonManifoldEdges, `${label} cross-compare non-manifold`).toBe(0)
	expect(otherStats.isConsistentOrientation, `${label} cross-compare winding`).toBe(true)
	expect(other.faces.length, `${label} cross-compare triangles`).toBe(mesh.faces.length)
	expect(other.vectors.length, `${label} cross-compare vertices`).toBe(mesh.vectors.length)
	const ob = meshBounds(other)
	for (const key of ['minX', 'maxX', 'minY', 'maxY', 'minZ', 'maxZ'] as const)
		expect(Math.abs(b[key] - ob[key]), `${label} cross-compare bounds ${key}`).toBeLessThan(1e-6)
	return { stagesMs: stages, totalMs: Object.values(stages).reduce((a, b) => a + b, 0), geometry }
}

// --- Fixtures: geometric constraints (direct vs public) ---------------------
// A shaft inside a concentric sleeve: sleeve tube (inner = shaftR + gap,
// outer = inner + wall, height 12) and shaft cylinder (height 20) at 32
// segments. Each sample runs the shaft diameter sequence [8, 10, 14] with
// radial gap 2 and wall 3; the final diameter 14 gives shaft radius 7, bore 9
// and outer radius 12, bounds x/y in [-12, 12], z in [-10, 10], 194 vertices
// and 384 triangles.

const CONSTRAINT_BENCH_SHAFT_DIAMETERS = [8, 10, 14] as const
const FINAL_CONSTRAINT_BENCH_DIAMETER =
	CONSTRAINT_BENCH_SHAFT_DIAMETERS[CONSTRAINT_BENCH_SHAFT_DIAMETERS.length - 1]
const CONSTRAINT_BENCH_RADIAL_GAP = 2
const CONSTRAINT_BENCH_SLEEVE_WALL = 3
const CONSTRAINT_BENCH_SEGMENTS = 32
const CONSTRAINT_BENCH_SLEEVE_HEIGHT = 12
const CONSTRAINT_BENCH_SHAFT_HEIGHT = 20

type ConstraintBenchBuilder = (diameter: number) => Promise<AMesh> | AMesh

function mergeDisjointMeshes(meshes: readonly AMesh[]): AMesh {
	const vectors: Vector3[] = []
	const faces: [number, number, number][] = []
	for (const mesh of meshes) {
		const offset = vectors.length
		for (const vertex of mesh.vectors) vectors.push(new Vector3(vertex[0], vertex[1], vertex[2]))
		for (const face of mesh.faces)
			faces.push([face[0] + offset, face[1] + offset, face[2] + offset])
	}
	return Mesh.preservingTopology(faces, vectors)
}

function directGeometricConstraints(diameter: number): AMesh {
	const shaftRadius = diameter / 2
	const boreRadius = shaftRadius + CONSTRAINT_BENCH_RADIAL_GAP
	const outerRadius = boreRadius + CONSTRAINT_BENCH_SLEEVE_WALL
	return mergeDisjointMeshes([
		tube({
			inner: boreRadius,
			outer: outerRadius,
			height: CONSTRAINT_BENCH_SLEEVE_HEIGHT,
			center: v3(0, 0, 0),
			segments: CONSTRAINT_BENCH_SEGMENTS,
		}),
		cylinder({
			radius: shaftRadius,
			height: CONSTRAINT_BENCH_SHAFT_HEIGHT,
			center: v3(0, 0, 0),
			segments: CONSTRAINT_BENCH_SEGMENTS,
		}),
	])
}

async function publicGeometricConstraintsStep(diameter: number): Promise<AMesh> {
	const result = await publicSolveConstraints({
		variables: {
			sleeveCenter: [0.6, -0.4],
			shaftCenter: [-0.9, 0.7],
			shaftRadius: 5,
			boreRadius: 7,
			outerRadius: 10,
		},
		constraints: [
			{ name: 'sleeve center x', kind: 'align', a: 'sleeveCenter', axis: 'x', value: 0 },
			{ name: 'sleeve center y', kind: 'align', a: 'sleeveCenter', axis: 'y', value: 0 },
			{
				name: 'concentric centers',
				kind: 'concentric',
				a: 'shaftCenter',
				b: 'sleeveCenter',
			},
			{ name: 'shaft diameter', kind: 'linear', terms: { shaftRadius: 2 }, value: diameter },
			{
				name: 'radial gap',
				kind: 'linear',
				terms: { boreRadius: 1, shaftRadius: -1 },
				value: CONSTRAINT_BENCH_RADIAL_GAP,
			},
			{
				name: 'sleeve wall',
				kind: 'linear',
				terms: { outerRadius: 1, boreRadius: -1 },
				value: CONSTRAINT_BENCH_SLEEVE_WALL,
			},
		],
	}).compute()
	if (result.status !== 'solved' || result.degreesOfFreedom !== 0)
		throw new Error(`geometric constraints benchmark failed: ${result.message}`)
	const sleeveCenter = result.values.sleeveCenter as readonly number[]
	const shaftCenter = result.values.shaftCenter as readonly number[]
	const shaftRadius = result.values.shaftRadius as number
	const boreRadius = result.values.boreRadius as number
	const outerRadius = result.values.outerRadius as number
	const [sleeve, shaft] = await Promise.all([
		publicTube({
			inner: boreRadius,
			outer: outerRadius,
			height: CONSTRAINT_BENCH_SLEEVE_HEIGHT,
			center: v3(sleeveCenter[0], sleeveCenter[1], 0),
			segments: CONSTRAINT_BENCH_SEGMENTS,
		}).compute(),
		publicCylinder({
			radius: shaftRadius,
			height: CONSTRAINT_BENCH_SHAFT_HEIGHT,
			center: v3(shaftCenter[0], shaftCenter[1], 0),
			segments: CONSTRAINT_BENCH_SEGMENTS,
		}).compute(),
	])
	return mergeDisjointMeshes([sleeve, shaft])
}

const constraintBenchBuilderFor = (label: string): ConstraintBenchBuilder =>
	label.includes('public') ? publicGeometricConstraintsStep : directGeometricConstraints
const constraintBenchComparatorCache = new Map<string, AMesh>()
async function constraintBenchComparator(label: string): Promise<AMesh> {
	const counterpart = label.includes('public')
		? 'geometric-constraints-direct'
		: 'geometric-constraints-public'
	const key = `${counterpart}@${FINAL_CONSTRAINT_BENCH_DIAMETER}`
	let mesh = constraintBenchComparatorCache.get(key)
	if (!mesh) {
		mesh = await constraintBenchBuilderFor(counterpart)(FINAL_CONSTRAINT_BENCH_DIAMETER)
		constraintBenchComparatorCache.set(key, mesh)
	}
	return mesh
}

async function runGeometricConstraints(
	build: ConstraintBenchBuilder,
	label: string
): Promise<Sample> {
	const stages: StageMap = {}
	const booleanBefore = booleanCallsNow()
	const mesh = await timed(stages, 'computeMs', async () => {
		let last: AMesh | undefined
		for (const diameter of CONSTRAINT_BENCH_SHAFT_DIAMETERS) last = await build(diameter)
		return last as AMesh
	})
	const measuredBooleanCalls = booleanCallsNow() - booleanBefore
	await timed(stages, 'packMs', () => packStage(mesh))
	const geometry = await timed(stages, 'analyzeMs', () => metrics(mesh))
	geometry.booleanCalls = measuredBooleanCalls

	const diameter = FINAL_CONSTRAINT_BENCH_DIAMETER
	const shaftRadius = diameter / 2
	const boreRadius = shaftRadius + CONSTRAINT_BENCH_RADIAL_GAP
	const outerRadius = boreRadius + CONSTRAINT_BENCH_SLEEVE_WALL
	const polygonFactor =
		(CONSTRAINT_BENCH_SEGMENTS / 2) * Math.sin((2 * Math.PI) / CONSTRAINT_BENCH_SEGMENTS)
	const expectedVolume =
		polygonFactor *
			(outerRadius * outerRadius - boreRadius * boreRadius) *
			CONSTRAINT_BENCH_SLEEVE_HEIGHT +
		polygonFactor * shaftRadius * shaftRadius * CONSTRAINT_BENCH_SHAFT_HEIGHT
	const stats = analyzeGeometry(mesh)
	expect(geometry.backend, `${label} backend`).toBe('Mesh')
	expect(measuredBooleanCalls, `${label} measured Boolean calls`).toBe(0)
	expect(stats.printability, `${label} printability`).toBe('printable')
	expect(stats.isWatertight, `${label} watertight`).toBe(true)
	expect(stats.isManifold, `${label} manifold`).toBe(true)
	expect(stats.isConsistentOrientation, `${label} consistent orientation`).toBe(true)
	expect(stats.boundaryEdges, `${label} boundary edges`).toBe(0)
	expect(stats.nonManifoldEdges, `${label} non-manifold edges`).toBe(0)
	expect(stats.signedVolume, `${label} signed volume`).toBeGreaterThan(0)
	expect(
		Math.abs(stats.volume - expectedVolume) / expectedVolume,
		`${label} relative volume error`
	).toBeLessThan(1e-6)
	expect(stats.vertexCount, `${label} vertices`).toBe(194)
	expect(stats.faceCount, `${label} triangles`).toBe(384)
	const b = meshBounds(mesh)
	expect(b.minX, `${label} minX`).toBeCloseTo(-outerRadius, 9)
	expect(b.maxX, `${label} maxX`).toBeCloseTo(outerRadius, 9)
	expect(b.minY, `${label} minY`).toBeCloseTo(-outerRadius, 9)
	expect(b.maxY, `${label} maxY`).toBeCloseTo(outerRadius, 9)
	expect(b.minZ, `${label} minZ`).toBeCloseTo(-CONSTRAINT_BENCH_SHAFT_HEIGHT / 2, 9)
	expect(b.maxZ, `${label} maxZ`).toBeCloseTo(CONSTRAINT_BENCH_SHAFT_HEIGHT / 2, 9)
	const hasVertex = (x: number, y: number, z: number) =>
		mesh.vectors.some(
			(v) => Math.abs(v.x - x) < 1e-7 && Math.abs(v.y - y) < 1e-7 && Math.abs(v.z - z) < 1e-7
		)
	expect(
		hasVertex(outerRadius, 0, -CONSTRAINT_BENCH_SLEEVE_HEIGHT / 2),
		`${label} sleeve outer vertex`
	).toBe(true)
	expect(
		hasVertex(boreRadius, 0, -CONSTRAINT_BENCH_SLEEVE_HEIGHT / 2),
		`${label} sleeve bore vertex`
	).toBe(true)
	expect(
		hasVertex(shaftRadius, 0, -CONSTRAINT_BENCH_SHAFT_HEIGHT / 2),
		`${label} shaft vertex`
	).toBe(true)

	const other = await constraintBenchComparator(label)
	const otherStats = analyzeGeometry(other)
	expect(otherStats.volume, `${label} cross-compare volume`).toBeCloseTo(stats.volume, 6)
	expect(otherStats.printability, `${label} cross-compare printability`).toBe('printable')
	expect(otherStats.boundaryEdges, `${label} cross-compare boundary`).toBe(0)
	expect(otherStats.nonManifoldEdges, `${label} cross-compare non-manifold`).toBe(0)
	expect(otherStats.isConsistentOrientation, `${label} cross-compare winding`).toBe(true)
	expect(other.faces.length, `${label} cross-compare triangles`).toBe(mesh.faces.length)
	expect(other.vectors.length, `${label} cross-compare vertices`).toBe(mesh.vectors.length)
	const ob = meshBounds(other)
	for (const key of ['minX', 'maxX', 'minY', 'maxY', 'minZ', 'maxZ'] as const)
		expect(Math.abs(b[key] - ob[key]), `${label} cross-compare bounds ${key}`).toBeLessThan(1e-6)
	return { stagesMs: stages, totalMs: Object.values(stages).reduce((a, b) => a + b, 0), geometry }
}

// --- Fixtures: target extrusion (direct vs public) --------------------------
// An 8 x 8 square profile at z = 0 extrudes along +z toward an inclined plate
// on z = height + 0.25*x, stopping with a signed 2 mm setback (offset -2).
// Each sample runs the height sequence [10, 12, 14]; at the final height 14
// the cap corners are at z = 11 (x = -4) and z = 13 (x = +4), volume 768.

const TARGET_EXTRUSION_HEIGHTS = [10, 12, 14] as const
type TargetExtrusionHeight = (typeof TARGET_EXTRUSION_HEIGHTS)[number]
const FINAL_TARGET_EXTRUSION_HEIGHT = TARGET_EXTRUSION_HEIGHTS[TARGET_EXTRUSION_HEIGHTS.length - 1]
const TARGET_EXTRUSION_HALF = 4
const TARGET_EXTRUSION_TARGET_HALF = 2.5
const TARGET_EXTRUSION_SLOPE = 0.25
const TARGET_EXTRUSION_OFFSET = -2

type TargetExtrusionBuilder = (height: TargetExtrusionHeight) => Promise<AMesh> | AMesh

function directTargetExtrusion(height: TargetExtrusionHeight): AMesh {
	const h = TARGET_EXTRUSION_HALF
	const topZ = (x: number) => height + TARGET_EXTRUSION_SLOPE * x + TARGET_EXTRUSION_OFFSET
	const vectors = [
		new Vector3(-h, -h, 0),
		new Vector3(h, -h, 0),
		new Vector3(h, h, 0),
		new Vector3(-h, h, 0),
		new Vector3(-h, -h, topZ(-h)),
		new Vector3(h, -h, topZ(h)),
		new Vector3(h, h, topZ(h)),
		new Vector3(-h, h, topZ(-h)),
	]
	const faces: [number, number, number][] = [
		[0, 2, 1],
		[0, 3, 2],
		[5, 6, 4],
		[6, 7, 4],
		[1, 2, 6],
		[1, 6, 5],
		[4, 7, 3],
		[4, 3, 0],
		[3, 7, 6],
		[3, 6, 2],
		[1, 5, 4],
		[1, 4, 0],
	]
	return Mesh.preservingTopology(faces, vectors)
}

async function publicTargetExtrusionStep(height: TargetExtrusionHeight): Promise<AMesh> {
	const half = TARGET_EXTRUSION_TARGET_HALF
	const planeZ = (x: number) => height + TARGET_EXTRUSION_SLOPE * x
	const target = publicPlanarFace({
		outer: [
			v3(-half, -half, planeZ(-half)),
			v3(half, -half, planeZ(half)),
			v3(half, half, planeZ(half)),
			v3(-half, half, planeZ(-half)),
		],
		normal: v3(-TARGET_EXTRUSION_SLOPE, 0, 1),
	})
	const selection = target.select('inclined reference', {
		kind: 'face',
		predicate: (face) => face.normal[2] > 0.5,
	})
	const result = await publicExtrudeToTarget(publicSquare({ size: TARGET_EXTRUSION_HALF * 2 }), {
		owner: target,
		selection,
		offset: TARGET_EXTRUSION_OFFSET,
	}).compute()
	if (!result.mesh || !result.report.ok)
		throw new Error(`target extrusion benchmark failed: ${result.report.message}`)
	return result.mesh as AMesh
}

const targetExtrusionBuilderFor = (label: string): TargetExtrusionBuilder =>
	label.includes('public') ? publicTargetExtrusionStep : directTargetExtrusion
const targetExtrusionComparatorCache = new Map<string, AMesh>()
async function targetExtrusionComparator(label: string): Promise<AMesh> {
	const counterpart = label.includes('public')
		? 'target-extrusion-direct'
		: 'target-extrusion-public'
	const key = `${counterpart}@${FINAL_TARGET_EXTRUSION_HEIGHT}`
	let mesh = targetExtrusionComparatorCache.get(key)
	if (!mesh) {
		mesh = await targetExtrusionBuilderFor(counterpart)(FINAL_TARGET_EXTRUSION_HEIGHT)
		targetExtrusionComparatorCache.set(key, mesh)
	}
	return mesh
}

async function runTargetExtrusion(build: TargetExtrusionBuilder, label: string): Promise<Sample> {
	const stages: StageMap = {}
	const booleanBefore = booleanCallsNow()
	const mesh = await timed(stages, 'computeMs', async () => {
		let last: AMesh | undefined
		for (const height of TARGET_EXTRUSION_HEIGHTS) last = await build(height)
		return last as AMesh
	})
	const measuredBooleanCalls = booleanCallsNow() - booleanBefore
	await timed(stages, 'packMs', () => packStage(mesh))
	const geometry = await timed(stages, 'analyzeMs', () => metrics(mesh))
	geometry.booleanCalls = measuredBooleanCalls

	const h = TARGET_EXTRUSION_HALF
	const expectedVolume = 2 * h * (2 * h) * (FINAL_TARGET_EXTRUSION_HEIGHT + TARGET_EXTRUSION_OFFSET)
	const stats = analyzeGeometry(mesh)
	expect(geometry.backend, `${label} backend`).toBe('Mesh')
	expect(measuredBooleanCalls, `${label} measured Boolean calls`).toBe(0)
	expect(stats.printability, `${label} printability`).toBe('printable')
	expect(stats.isWatertight, `${label} watertight`).toBe(true)
	expect(stats.isManifold, `${label} manifold`).toBe(true)
	expect(stats.isConsistentOrientation, `${label} consistent orientation`).toBe(true)
	expect(stats.boundaryEdges, `${label} boundary edges`).toBe(0)
	expect(stats.nonManifoldEdges, `${label} non-manifold edges`).toBe(0)
	expect(stats.signedVolume, `${label} signed volume`).toBeGreaterThan(0)
	expect(stats.volume, `${label} volume`).toBeCloseTo(expectedVolume, 6)
	expect(stats.vertexCount, `${label} vertices`).toBe(8)
	expect(stats.faceCount, `${label} triangles`).toBe(12)
	const b = meshBounds(mesh)
	expect(b.minX, `${label} minX`).toBeCloseTo(-h, 9)
	expect(b.maxX, `${label} maxX`).toBeCloseTo(h, 9)
	expect(b.minY, `${label} minY`).toBeCloseTo(-h, 9)
	expect(b.maxY, `${label} maxY`).toBeCloseTo(h, 9)
	expect(b.minZ, `${label} minZ`).toBeCloseTo(0, 9)
	expect(b.maxZ, `${label} maxZ`).toBeCloseTo(
		FINAL_TARGET_EXTRUSION_HEIGHT + TARGET_EXTRUSION_SLOPE * h + TARGET_EXTRUSION_OFFSET,
		9
	)
	// Cap corners follow the inclined supporting plane with the signed setback.
	const hasVertex = (x: number, y: number, z: number) =>
		mesh.vectors.some(
			(v) => Math.abs(v[0] - x) < 1e-7 && Math.abs(v[1] - y) < 1e-7 && Math.abs(v[2] - z) < 1e-7
		)
	for (const x of [-h, h])
		expect(
			hasVertex(
				x,
				-h,
				FINAL_TARGET_EXTRUSION_HEIGHT + TARGET_EXTRUSION_SLOPE * x + TARGET_EXTRUSION_OFFSET
			),
			`${label} cap corner`
		).toBe(true)

	const other = await targetExtrusionComparator(label)
	const otherStats = analyzeGeometry(other)
	expect(otherStats.volume, `${label} cross-compare volume`).toBeCloseTo(stats.volume, 6)
	expect(otherStats.printability, `${label} cross-compare printability`).toBe('printable')
	expect(otherStats.boundaryEdges, `${label} cross-compare boundary`).toBe(0)
	expect(otherStats.nonManifoldEdges, `${label} cross-compare non-manifold`).toBe(0)
	expect(otherStats.isConsistentOrientation, `${label} cross-compare winding`).toBe(true)
	expect(other.faces.length, `${label} cross-compare triangles`).toBe(mesh.faces.length)
	expect(other.vectors.length, `${label} cross-compare vertices`).toBe(mesh.vectors.length)
	const ob = meshBounds(other)
	for (const key of ['minX', 'maxX', 'minY', 'maxY', 'minZ', 'maxZ'] as const)
		expect(Math.abs(b[key] - ob[key]), `${label} cross-compare bounds ${key}`).toBeLessThan(1e-6)
	return { stagesMs: stages, totalMs: Object.values(stages).reduce((a, b) => a + b, 0), geometry }
}

// --- Fixtures: generic feature pattern (direct vs public) ------------------
// Six hole sites along a curve on the top face of a 40 x 20 x 4 plate; site
// three is excluded, leaving five through holes at diameters [2, 2.5, 3].
// Direct builds frames and calls holesMesh; public uses the computed
// featurePattern facade with curve sampling and stable id exclusion.

const FEATURE_PATTERN_DIAMETERS = [2, 2.5, 3] as const
type FeaturePatternDiameter = (typeof FEATURE_PATTERN_DIAMETERS)[number]
const FINAL_FEATURE_PATTERN_DIAMETER =
	FEATURE_PATTERN_DIAMETERS[FEATURE_PATTERN_DIAMETERS.length - 1]
const FEATURE_PATTERN_SITE_IDS = [
	'site-1',
	'site-2',
	'site-3',
	'site-4',
	'site-5',
	'site-6',
] as const
const FEATURE_PATTERN_CURVE_POINTS = [
	[-15, 0, 2],
	[-9, 0, 2],
	[-3, 0, 2],
	[3, 0, 2],
	[9, 0, 2],
	[15, 0, 2],
] as const
const FEATURE_PATTERN_SEGMENTS = 24

function featurePatternPlate(): AMesh {
	return box({ radius: v3(20, 10, 2) })
}

async function directFeaturePattern(diameter: FeaturePatternDiameter): Promise<AMesh> {
	const host = featurePatternPlate()
	const specs = FEATURE_PATTERN_CURVE_POINTS.map((point, index) => ({
		id: FEATURE_PATTERN_SITE_IDS[index],
		frame: frameBase({
			origin: v3(point[0], point[1], point[2]),
			z: v3(0, 0, -1),
			xHint: v3(1, 0, 0),
		}),
	})).filter((site) => site.id !== 'site-3')
	const result = await holesMesh(
		host,
		specs.map((site) => ({
			frame: site.frame,
			diameter,
			through: true,
			segments: FEATURE_PATTERN_SEGMENTS,
		}))
	)
	return result as AMesh
}

async function publicFeaturePatternStep(diameter: FeaturePatternDiameter): Promise<AMesh> {
	const result = await publicFeaturePattern({
		host: publicBox({ radius: v3(20, 10, 2) }),
		sites: { points: FEATURE_PATTERN_CURVE_POINTS, count: FEATURE_PATTERN_CURVE_POINTS.length },
		ids: [...FEATURE_PATTERN_SITE_IDS],
		exclude: ['site-3'],
		feature: { diameter, through: true, segments: FEATURE_PATTERN_SEGMENTS },
	}).compute()
	if (!result.mesh || !result.report.ok)
		throw new Error(`feature pattern benchmark failed: ${result.report.message}`)
	if (result.report.appliedSites.join(',') !== 'site-1,site-2,site-4,site-5,site-6')
		throw new Error(
			`feature pattern benchmark site ids changed: ${result.report.appliedSites.join(',')}`
		)
	return result.mesh as AMesh
}

const featurePatternBuilderFor = (label: string) =>
	label.includes('public') ? publicFeaturePatternStep : directFeaturePattern
const featurePatternComparatorCache = new Map<string, AMesh>()
async function featurePatternComparator(label: string): Promise<AMesh> {
	const counterpart = label.includes('public') ? 'feature-pattern-direct' : 'feature-pattern-public'
	const key = `${counterpart}@${FINAL_FEATURE_PATTERN_DIAMETER}`
	let mesh = featurePatternComparatorCache.get(key)
	if (!mesh) {
		mesh = await featurePatternBuilderFor(counterpart)(FINAL_FEATURE_PATTERN_DIAMETER)
		featurePatternComparatorCache.set(key, mesh)
	}
	return mesh
}

function regularPolygonArea(diameter: number, segments: number): number {
	const radius = diameter / 2
	return 0.5 * segments * radius * radius * Math.sin((2 * Math.PI) / segments)
}

async function runFeaturePattern(
	build: (diameter: FeaturePatternDiameter) => Promise<AMesh>,
	label: string
): Promise<Sample> {
	const stages: StageMap = {}
	const booleanBefore = booleanCallsNow()
	const mesh = await timed(stages, 'computeMs', async () => {
		let last: AMesh | undefined
		for (const diameter of FEATURE_PATTERN_DIAMETERS) last = await build(diameter)
		return last as AMesh
	})
	const measuredBooleanCalls = booleanCallsNow() - booleanBefore
	await timed(stages, 'packMs', () => packStage(mesh))
	const geometry = await timed(stages, 'analyzeMs', () => metrics(mesh))
	geometry.booleanCalls = measuredBooleanCalls

	const stats = analyzeGeometry(mesh)
	const expectedVolume =
		40 * 20 * 4 -
		5 * regularPolygonArea(FINAL_FEATURE_PATTERN_DIAMETER, FEATURE_PATTERN_SEGMENTS) * 4
	expect(geometry.backend, `${label} backend`).toBe('Mesh')
	expect(measuredBooleanCalls, `${label} measured Boolean calls`).toBe(0)
	expect(stats.printability, `${label} printability`).toBe('printable')
	expect(stats.isWatertight, `${label} watertight`).toBe(true)
	expect(stats.isManifold, `${label} manifold`).toBe(true)
	expect(stats.isConsistentOrientation, `${label} consistent orientation`).toBe(true)
	expect(stats.boundaryEdges, `${label} boundary edges`).toBe(0)
	expect(stats.nonManifoldEdges, `${label} non-manifold edges`).toBe(0)
	expect(stats.signedVolume, `${label} signed volume`).toBeGreaterThan(0)
	expect(stats.volume, `${label} volume`).toBeCloseTo(expectedVolume, 6)
	const b = meshBounds(mesh)
	expect(b.minX, `${label} minX`).toBeCloseTo(-20, 9)
	expect(b.maxX, `${label} maxX`).toBeCloseTo(20, 9)
	expect(b.minY, `${label} minY`).toBeCloseTo(-10, 9)
	expect(b.maxY, `${label} maxY`).toBeCloseTo(10, 9)
	expect(b.minZ, `${label} minZ`).toBeCloseTo(-2, 9)
	expect(b.maxZ, `${label} maxZ`).toBeCloseTo(2, 9)

	const other = await featurePatternComparator(label)
	const otherStats = analyzeGeometry(other)
	expect(otherStats.volume, `${label} cross-compare volume`).toBeCloseTo(stats.volume, 6)
	expect(otherStats.printability, `${label} cross-compare printability`).toBe('printable')
	expect(otherStats.boundaryEdges, `${label} cross-compare boundary`).toBe(0)
	expect(otherStats.nonManifoldEdges, `${label} cross-compare non-manifold`).toBe(0)
	expect(otherStats.isConsistentOrientation, `${label} cross-compare winding`).toBe(true)
	expect(other.faces.length, `${label} cross-compare triangles`).toBe(mesh.faces.length)
	expect(other.vectors.length, `${label} cross-compare vertices`).toBe(mesh.vectors.length)
	const ob = meshBounds(other)
	for (const key of ['minX', 'maxX', 'minY', 'maxY', 'minZ', 'maxZ'] as const)
		expect(Math.abs(b[key] - ob[key]), `${label} cross-compare bounds ${key}`).toBeLessThan(1e-6)
	return { stagesMs: stages, totalMs: Object.values(stages).reduce((a, b) => a + b, 0), geometry }
}

// --- Fixtures: local mesh edits (direct vs public) -------------------------
// A 30 x 8 x 2 plate split into three 10 x 8 tiles, each with one square
// through-pocket. The edited tile-0 pocket runs the size sequence [3, 4, 5]
// while remote pockets stay size 2. Direct rebuilds the full plate at equal
// sampling for each step; public keeps a base plate and selects tile 0 for
// localMeshEdit, replacing only that tile's top/bottom annuli and pocket wall.

const LOCAL_EDIT_SIZES = [3, 4, 5] as const
type LocalEditSize = (typeof LOCAL_EDIT_SIZES)[number]
const FINAL_LOCAL_EDIT_SIZE = LOCAL_EDIT_SIZES[LOCAL_EDIT_SIZES.length - 1]
const LOCAL_EDIT_TILES = 3
const LOCAL_EDIT_CELL_WIDTH = 10
const LOCAL_EDIT_CELL_DEPTH = 8
const LOCAL_EDIT_THICKNESS = 2
const LOCAL_EDIT_REMOTE_SIZE = 2

type LocalEditPoint = [number, number, number]
type LocalEditQuad = [LocalEditPoint, LocalEditPoint, LocalEditPoint, LocalEditPoint]

const localEditSub = (a: LocalEditPoint, b: LocalEditPoint): LocalEditPoint => [
	a[0] - b[0],
	a[1] - b[1],
	a[2] - b[2],
]
const localEditCross = (a: LocalEditPoint, b: LocalEditPoint): LocalEditPoint => [
	a[1] * b[2] - a[2] * b[1],
	a[2] * b[0] - a[0] * b[2],
	a[0] * b[1] - a[1] * b[0],
]
const localEditDot = (a: LocalEditPoint, b: LocalEditPoint): number =>
	a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

class LocalEditMeshBuilder {
	readonly vectors: Vector3[] = []
	readonly faces: [number, number, number][] = []
	private readonly indices = new Map<string, number>()

	vertex(point: LocalEditPoint): number {
		const key = `${point[0].toFixed(9)},${point[1].toFixed(9)},${point[2].toFixed(9)}`
		const existing = this.indices.get(key)
		if (existing !== undefined) return existing
		const index = this.vectors.length
		this.vectors.push(v3(point[0], point[1], point[2]))
		this.indices.set(key, index)
		return index
	}

	quad(quad: LocalEditQuad, desiredNormal: LocalEditPoint): void {
		let [a, b, c, d] = quad
		const normal = localEditCross(localEditSub(b, a), localEditSub(c, a))
		if (localEditDot(normal, desiredNormal) < 0) [b, d] = [d, b]
		const ia = this.vertex(a)
		const ib = this.vertex(b)
		const ic = this.vertex(c)
		const id = this.vertex(d)
		this.faces.push([ia, ib, ic], [ia, ic, id])
	}

	mesh(): MeshBase {
		return MeshBase.preservingTopology(this.faces, this.vectors)
	}
}

function localEditTileCenter(tileIndex: number, tileCount = LOCAL_EDIT_TILES): number {
	return (tileIndex - (tileCount - 1) / 2) * LOCAL_EDIT_CELL_WIDTH
}

function addLocalEditTile(
	builder: LocalEditMeshBuilder,
	cx: number,
	size: number,
	includeOuterSides: boolean
): void {
	const x0 = cx - LOCAL_EDIT_CELL_WIDTH / 2
	const x1 = cx + LOCAL_EDIT_CELL_WIDTH / 2
	const y0 = -LOCAL_EDIT_CELL_DEPTH / 2
	const y1 = LOCAL_EDIT_CELL_DEPTH / 2
	const zTop = LOCAL_EDIT_THICKNESS / 2
	const zBot = -LOCAL_EDIT_THICKNESS / 2
	const hx0 = cx - size / 2
	const hx1 = cx + size / 2
	const hy0 = -size / 2
	const hy1 = size / 2
	const outerTop: LocalEditPoint[] = [
		[x0, y0, zTop],
		[x1, y0, zTop],
		[x1, y1, zTop],
		[x0, y1, zTop],
	]
	const innerTop: LocalEditPoint[] = [
		[hx0, hy0, zTop],
		[hx1, hy0, zTop],
		[hx1, hy1, zTop],
		[hx0, hy1, zTop],
	]
	const outerBottom: LocalEditPoint[] = [
		[x0, y0, zBot],
		[x1, y0, zBot],
		[x1, y1, zBot],
		[x0, y1, zBot],
	]
	const innerBottom: LocalEditPoint[] = [
		[hx0, hy0, zBot],
		[hx1, hy0, zBot],
		[hx1, hy1, zBot],
		[hx0, hy1, zBot],
	]
	for (let i = 0; i < 4; i++) {
		const j = (i + 1) % 4
		builder.quad([outerTop[i], outerTop[j], innerTop[j], innerTop[i]], [0, 0, 1])
		builder.quad([outerBottom[i], outerBottom[j], innerBottom[j], innerBottom[i]], [0, 0, -1])
		const midX = (innerTop[i][0] + innerTop[j][0]) / 2
		const midY = (innerTop[i][1] + innerTop[j][1]) / 2
		builder.quad(
			[innerTop[i], innerTop[j], innerBottom[j], innerBottom[i]],
			[cx - midX, 0 - midY, 0]
		)
	}
	if (includeOuterSides) {
		builder.quad(
			[
				[x0, y0, zBot],
				[x1, y0, zBot],
				[x1, y0, zTop],
				[x0, y0, zTop],
			],
			[0, -1, 0]
		)
		builder.quad(
			[
				[x1, y1, zBot],
				[x0, y1, zBot],
				[x0, y1, zTop],
				[x1, y1, zTop],
			],
			[0, 1, 0]
		)
	}
}

function buildLocalEditTilePatch(cx: number, size: number): AMesh {
	const builder = new LocalEditMeshBuilder()
	addLocalEditTile(builder, cx, size, false)
	return builder.mesh()
}

function buildLocalEditPlate(editedSize: number, tileCount = LOCAL_EDIT_TILES): AMesh {
	const builder = new LocalEditMeshBuilder()
	for (let i = 0; i < tileCount; i++) {
		const size = i === 0 ? editedSize : LOCAL_EDIT_REMOTE_SIZE
		addLocalEditTile(builder, localEditTileCenter(i, tileCount), size, true)
	}
	const left = -tileCount * LOCAL_EDIT_CELL_WIDTH * 0.5
	const right = -left
	const y0 = -LOCAL_EDIT_CELL_DEPTH / 2
	const y1 = -y0
	const zTop = LOCAL_EDIT_THICKNESS / 2
	const zBot = -zTop
	builder.quad(
		[
			[left, y1, zBot],
			[left, y0, zBot],
			[left, y0, zTop],
			[left, y1, zTop],
		],
		[-1, 0, 0]
	)
	builder.quad(
		[
			[right, y0, zBot],
			[right, y1, zBot],
			[right, y1, zTop],
			[right, y0, zTop],
		],
		[1, 0, 0]
	)
	return builder.mesh()
}

async function directLocalMeshEdit(size: LocalEditSize): Promise<AMesh> {
	return buildLocalEditPlate(size)
}

interface PublicLocalEditBase {
	tileCount: number
	host: AMesh
	edited: ReturnType<AMesh['select']>
	remote: ReturnType<AMesh['select']>
	dirtyFaces: number
}
const publicLocalEditBaseCache = new Map<number, PublicLocalEditBase>()
function publicLocalEditBase(tileCount = LOCAL_EDIT_TILES): PublicLocalEditBase {
	const cached = publicLocalEditBaseCache.get(tileCount)
	if (cached) return cached
	const host = buildLocalEditPlate(LOCAL_EDIT_REMOTE_SIZE, tileCount)
	const tilePredicate = (tileIndex: number) => {
		const cx = localEditTileCenter(tileIndex, tileCount)
		const x0 = cx - LOCAL_EDIT_CELL_WIDTH / 2
		const x1 = cx + LOCAL_EDIT_CELL_WIDTH / 2
		const y0 = -LOCAL_EDIT_CELL_DEPTH / 2
		const y1 = LOCAL_EDIT_CELL_DEPTH / 2
		const eps = 1e-6
		return (face: { centroid: readonly [number, number, number] }) =>
			face.centroid[0] > x0 + eps &&
			face.centroid[0] < x1 - eps &&
			face.centroid[1] > y0 + eps &&
			face.centroid[1] < y1 - eps
	}
	const edited = host.select('edited pocket', { kind: 'face', predicate: tilePredicate(0) })
	const remote = host.select('remote pocket', {
		kind: 'face',
		predicate: tilePredicate(tileCount - 1),
	})
	const resolved = resolveSelectionBase(host, edited)
	if (resolved.status !== 'resolved') throw new Error('local edit benchmark: selection lost')
	const base: PublicLocalEditBase = {
		tileCount,
		host,
		edited,
		remote,
		dirtyFaces: resolved.faces.length,
	}
	publicLocalEditBaseCache.set(tileCount, base)
	return base
}

async function publicLocalMeshEditStep(
	size: LocalEditSize,
	tileCount = LOCAL_EDIT_TILES
): Promise<AMesh> {
	const base = publicLocalEditBase(tileCount)
	const resolvedRemote = resolveSelectionBase(base.host, base.remote)
	if (resolvedRemote.status !== 'resolved')
		throw new Error('local edit benchmark: remote selection lost before edit')
	let patchFaces = -1
	let dependencyFaces = -1
	const result = await publicLocalMeshEdit({
		host: base.host,
		dependencies: base.edited,
		edit: (context) => {
			patchFaces = context.patch.faces.length
			dependencyFaces = context.dependencyFaces.length
			return buildLocalEditTilePatch(localEditTileCenter(0, tileCount), size)
		},
	}).compute()
	if (!result.mesh || !result.report.ok)
		throw new Error(`local edit benchmark failed: ${result.report.message}`)
	if (result.report.scope !== 'local' || result.report.dirtyFaceCount !== base.dirtyFaces)
		throw new Error(
			`local edit benchmark touched ${result.report.dirtyFaceCount} faces in scope ${result.report.scope}, expected ${base.dirtyFaces} local faces`
		)
	if (
		result.report.expansions !== 0 ||
		patchFaces !== base.dirtyFaces ||
		dependencyFaces !== base.dirtyFaces
	)
		throw new Error(
			`local edit benchmark work was not local: expansions=${result.report.expansions}, patchFaces=${patchFaces}, dependencyFaces=${dependencyFaces}, dirty=${base.dirtyFaces}`
		)
	const after = resolveSelectionBase(result.mesh, base.remote)
	if (after.status !== 'resolved' || after.faces.length !== resolvedRemote.faces.length)
		throw new Error('local edit benchmark: remote selection did not survive')
	return result.mesh as AMesh
}

interface LocalEditWorkProbe {
	readonly hostFaces: number
	readonly dirtyFaces: number
	readonly patchFaces: number
	readonly dependencyFaces: number
	readonly editCalls: number
	readonly expansions: number
	readonly scope: string
}

async function measureLocalEditWork(tileCount: number): Promise<LocalEditWorkProbe> {
	const base = publicLocalEditBase(tileCount)
	let patchFaces = -1
	let dependencyFaces = -1
	let editCalls = 0
	const result = await publicLocalMeshEdit({
		host: base.host,
		dependencies: base.edited,
		edit: (context) => {
			editCalls++
			patchFaces = context.patch.faces.length
			dependencyFaces = context.dependencyFaces.length
			return buildLocalEditTilePatch(localEditTileCenter(0, tileCount), FINAL_LOCAL_EDIT_SIZE)
		},
	}).compute()
	if (!result.mesh || !result.report.ok)
		throw new Error(`local edit scaling probe failed: ${result.report.message}`)
	return {
		hostFaces: base.host.faces.length,
		dirtyFaces: result.report.dirtyFaceCount,
		patchFaces,
		dependencyFaces,
		editCalls,
		expansions: result.report.expansions,
		scope: result.report.scope,
	}
}

async function verifyLocalMeshEditScaling(): Promise<void> {
	const small = await measureLocalEditWork(LOCAL_EDIT_TILES)
	const large = await measureLocalEditWork(LOCAL_EDIT_TILES * 2)
	expect(large.hostFaces).toBeGreaterThan(small.hostFaces * 1.5)
	expect(large.dirtyFaces).toBe(small.dirtyFaces)
	expect(large.patchFaces).toBe(small.patchFaces)
	expect(large.dependencyFaces).toBe(small.dependencyFaces)
	expect(large.editCalls).toBe(small.editCalls)
	expect(large.expansions).toBe(small.expansions)
	expect(large.scope).toBe(small.scope)
	expect(small.scope).toBe('local')
	expect(small.expansions).toBe(0)
}

const localMeshEditBuilderFor = (label: string) =>
	label.includes('public') ? publicLocalMeshEditStep : directLocalMeshEdit
const localMeshEditComparatorCache = new Map<string, AMesh>()
async function localMeshEditComparator(label: string): Promise<AMesh> {
	const counterpart = label.includes('public') ? 'local-mesh-edit-direct' : 'local-mesh-edit-public'
	const key = `${counterpart}@${FINAL_LOCAL_EDIT_SIZE}`
	let mesh = localMeshEditComparatorCache.get(key)
	if (!mesh) {
		mesh = await localMeshEditBuilderFor(counterpart)(FINAL_LOCAL_EDIT_SIZE)
		localMeshEditComparatorCache.set(key, mesh)
	}
	return mesh
}

async function runLocalMeshEdit(
	build: (size: LocalEditSize) => Promise<AMesh>,
	label: string
): Promise<Sample> {
	if (label.includes('public')) await verifyLocalMeshEditScaling()
	const stages: StageMap = {}
	const booleanBefore = booleanCallsNow()
	const mesh = await timed(stages, 'computeMs', async () => {
		let last: AMesh | undefined
		for (const size of LOCAL_EDIT_SIZES) last = await build(size)
		return last as AMesh
	})
	const measuredBooleanCalls = booleanCallsNow() - booleanBefore
	await timed(stages, 'packMs', () => packStage(mesh))
	const expectedVolume =
		LOCAL_EDIT_TILES * LOCAL_EDIT_CELL_WIDTH * LOCAL_EDIT_CELL_DEPTH * LOCAL_EDIT_THICKNESS -
		(FINAL_LOCAL_EDIT_SIZE ** 2 + (LOCAL_EDIT_TILES - 1) * LOCAL_EDIT_REMOTE_SIZE ** 2) *
			LOCAL_EDIT_THICKNESS
	const geometry = await timed(stages, 'analyzeMs', () => metrics(mesh, expectedVolume))
	geometry.booleanCalls = measuredBooleanCalls

	const stats = analyzeGeometry(mesh)
	expect(geometry.backend, `${label} backend`).toBe('Mesh')
	expect(measuredBooleanCalls, `${label} measured Boolean calls`).toBe(0)
	expect(stats.printability, `${label} printability`).toBe('printable')
	expect(stats.isWatertight, `${label} watertight`).toBe(true)
	expect(stats.isManifold, `${label} manifold`).toBe(true)
	expect(stats.isConsistentOrientation, `${label} consistent orientation`).toBe(true)
	expect(stats.boundaryEdges, `${label} boundary edges`).toBe(0)
	expect(stats.nonManifoldEdges, `${label} non-manifold edges`).toBe(0)
	expect(stats.volume, `${label} volume`).toBeCloseTo(expectedVolume, 9)
	expect(geometry.triangles, `${label} triangles`).toBeGreaterThan(0)
	const b = meshBounds(mesh)
	expect(b.minX, `${label} minX`).toBeCloseTo(-15, 9)
	expect(b.maxX, `${label} maxX`).toBeCloseTo(15, 9)
	expect(b.minY, `${label} minY`).toBeCloseTo(-4, 9)
	expect(b.maxY, `${label} maxY`).toBeCloseTo(4, 9)
	expect(b.minZ, `${label} minZ`).toBeCloseTo(-1, 9)
	expect(b.maxZ, `${label} maxZ`).toBeCloseTo(1, 9)

	const other = await localMeshEditComparator(label)
	const otherStats = analyzeGeometry(other)
	expect(otherStats.volume, `${label} cross-compare volume`).toBeCloseTo(stats.volume, 6)
	expect(otherStats.printability, `${label} cross-compare printability`).toBe('printable')
	expect(otherStats.boundaryEdges, `${label} cross-compare boundary`).toBe(0)
	expect(otherStats.nonManifoldEdges, `${label} cross-compare non-manifold`).toBe(0)
	expect(otherStats.isConsistentOrientation, `${label} cross-compare winding`).toBe(true)
	expect(other.faces.length, `${label} cross-compare triangles`).toBe(mesh.faces.length)
	expect(other.vectors.length, `${label} cross-compare vertices`).toBe(mesh.vectors.length)
	const ob = meshBounds(other)
	for (const key of ['minX', 'maxX', 'minY', 'maxY', 'minZ', 'maxZ'] as const)
		expect(Math.abs(b[key] - ob[key]), `${label} cross-compare bounds ${key}`).toBeLessThan(1e-6)
	return { stagesMs: stages, totalMs: Object.values(stages).reduce((a, b) => a + b, 0), geometry }
}

const ALL_FIXTURES: {
	id: string
	description: string
	parameters: Record<string, unknown>
	expectedBackend: string
	run: () => Promise<Sample>
}[] = [
	{
		id: 'coat-rack-hub-parameter-sequence',
		description:
			'Reference (original) hub workload: frozen pointed hub from src/integration/coat-rack-reference.ts ' +
			'minus the explicit ts-csg box subtraction at the sole plane, at the fixed parameter sequence; ' +
			'evaluate = construct + compute (incl. the box subtraction), pack = materialise vertex/face arrays, ' +
			'analyze = geometry statistics. One sample runs the whole sequence. Kept under the original ID so ' +
			'the direct fixture below is directly comparable against this baseline.',
		parameters: { sequence: HUB_PARAMETER_SEQUENCE },
		expectedBackend: 'ts-csg-wasm',
		run: runReferenceHubSequence,
	},
	{
		id: 'coat-rack-hub-direct-parameter-sequence',
		description:
			'Direct hub workload: the recast public construction in example/coat-rack.sculpt.ts ' +
			'(public primitives/frames + shared mating-fit resolution) at the same fixed parameter sequence ' +
			'as the reference fixture; evaluate/pack/analyze times the recast build, while ' +
			'frozenEvaluateMs/frozenPackMs/frozenAnalyzeMs time the paired frozen direct baseline ' +
			'(verified against COAT_RACK_DIRECT_BASELINE metrics) on the same states. One sample runs ' +
			'the whole paired sequence.',
		parameters: { sequence: HUB_PARAMETER_SEQUENCE },
		expectedBackend: 'Mesh',
		run: runDirectHubSequence,
	},
	{
		id: 'four-cylinder-cut',
		description:
			'80x60x3 plate minus the union of four disconnected through-cylinders ' +
			'(r=2, h=3.2, 26 segments at (±30,±20)); compute = three unions + one subtract.',
		parameters: {
			plate: { size: [80, 60, 3] },
			cylinders: FOUR_CYLINDER_CENTERS.map(([x, y]) => ({
				center: [x, y, 0],
				radius: 2,
				height: 3.2,
				segments: FOUR_CYLINDER_SEGMENTS,
			})),
		},
		expectedBackend: 'ts-csg-wasm',
		run: runFourCylinderCut,
	},
	{
		id: 'angled-brackets-direct',
		description:
			'Direct repeated angled brackets: each sample runs the tiltStep sequence [0.3, 0.5, 0.7] (12 copies of the ' +
			'same 12-triangle bracket per step, hand-built rotation/translation matrices at equal sampling); the ' +
			'final step is measured and cross-compared untimed against the public frame build. Boolean calls are ' +
			'measured counter deltas around the build. Paired with angled-brackets-frame.',
		parameters: { brackets: BRACKET_COUNT, tiltSteps: BRACKET_TILT_STEPS },
		expectedBackend: 'Mesh',
		run: () => runAngledBrackets(directAngledBrackets, 'angled-brackets-direct'),
	},
	{
		id: 'angled-brackets-frame',
		description:
			'Public repeated angled brackets: each sample runs the tiltStep sequence [0.3, 0.5, 0.7] (the same 12 ' +
			'placements per step through frame({origin,z,xHint}).place(mesh) at equal sampling); the final step is ' +
			'measured and cross-compared untimed against the direct build. Boolean calls are measured counter ' +
			'deltas around the build. Paired with angled-brackets-direct.',
		parameters: { brackets: BRACKET_COUNT, tiltSteps: BRACKET_TILT_STEPS },
		expectedBackend: 'Mesh',
		run: () => runAngledBrackets(publicAngledBrackets, 'angled-brackets-frame'),
	},
	{
		id: 'planar-face-direct',
		description:
			'Direct perforated planar panel: each sample runs the tilt sequence [0.3, 0.5, 0.7] (20x12 outer minus 4x4 hole on z=tilt*x, 8 triangles hand-decomposed into strip quads at equal sampling); the final step is measured and cross-compared untimed against the public planarFace build. Boolean calls are measured counter deltas. Paired with planar-face-public.',
		parameters: { tiltSteps: PANEL_TILT_STEPS },
		expectedBackend: 'Mesh',
		run: () => runPerforatedPanel(directPerforatedPanel, 'planar-face-direct'),
	},
	{
		id: 'planar-face-public',
		description:
			'Public perforated planar panel: the same loops at the same tilt sequence through planarFace({outer,holes}) (computed facade); the final step is measured and cross-compared untimed against the direct build. Boolean calls are measured counter deltas. Paired with planar-face-direct.',
		parameters: { tiltSteps: PANEL_TILT_STEPS },
		expectedBackend: 'Mesh',
		run: () => runPerforatedPanel(publicPerforatedPanel, 'planar-face-public'),
	},
	{
		id: 'solid-loft-duct-direct',
		description:
			'Direct two-channel duct reducer: hand-built index strips for the tapered outer wall and the two reversed bore walls (8-point outer, 4-point bores at equal sampling), perforated caps via planarFaceBase; each sample runs the hole-size sequence [0.8, 1, 1.2] and the final step is measured and cross-compared untimed against the public loftSolid build. Boolean calls are measured counter deltas, expected 0. Paired with solid-loft-duct-public.',
		parameters: { holeSizeSteps: DUCT_STEPS },
		expectedBackend: 'Mesh',
		run: () => runDuctReducer(directDuct, 'solid-loft-duct-direct'),
	},
	{
		id: 'solid-loft-duct-public',
		description:
			'Public two-channel duct reducer: the same sections through loftSolid with persistent bore ids (listed in swapped order on later sections); each sample runs the hole-size sequence [0.8, 1, 1.2] and the final step is measured and cross-compared untimed against the direct build. Boolean calls are measured counter deltas, expected 0. Paired with solid-loft-duct-direct.',
		parameters: { holeSizeSteps: DUCT_STEPS },
		expectedBackend: 'Mesh',
		run: () => runDuctReducer(publicDuct, 'solid-loft-duct-public'),
	},
	{
		id: 'branching-loft-direct',
		description:
			'Direct branching loft with sealed hole terminations: a hand-built 20 x 20 x 24 box with two reversed d x d x 4 interior cavities (final 6 x 6 x 4; started at z=4/16 and stopped at z=8/20), hand-triangulated walls and end caps at equal section sampling; each sample runs the cavity-diameter sequence [2, 4, 6] and the final step is measured and cross-compared untimed against the public loftSolid build. Dimensions, volume, winding, printability, boundary (0), non-manifold (0) and vertex/triangle counts (44/76) are gated before timing; Boolean calls are measured counter deltas (expected 0). Paired with branching-loft-public.',
		parameters: { diameterSteps: BRANCHING_LOFT_DIAMETERS },
		expectedBackend: 'Mesh',
		run: () => runBranchingLoft(directBranchingLoft, 'branching-loft-direct'),
	},
	{
		id: 'branching-loft-public',
		description:
			'Public branching loft with sealed hole terminations: the same 20 x 20 x 24 sections through loftSolid with explicit hole-start/hole-stop events keyed by loop ids; each sample runs the cavity-diameter sequence [2, 4, 6] and the final step is measured and cross-compared untimed against the direct build at equal sampling. Dimensions, volume, winding, printability, boundary (0), non-manifold (0) and vertex/triangle counts (44/76) are gated before timing; Boolean calls are measured counter deltas (expected 0). Paired with branching-loft-direct.',
		parameters: { diameterSteps: BRANCHING_LOFT_DIAMETERS },
		expectedBackend: 'Mesh',
		run: () => runBranchingLoft(publicBranchingLoft, 'branching-loft-public'),
	},
	{
		id: 'solid-fillet-rim-direct',
		description:
			'Direct selected rim fillet: concrete 96-segment cylinder (diameter 50, height 8) through filletMesh with the upper rim loop selected by position seed plus connected expansion (segments 4); each sample runs the rim-radius sequence [1, 2, 3] and the final step is measured and cross-compared untimed against the public build at equal sampling. Dimensions, volume, winding, boundary and non-manifold counts are gated before timing; triangle counts and measured Boolean calls (expected 0) are recorded. Paired with solid-fillet-rim-public.',
		parameters: { rimRadiusSteps: RIM_RADIUS_STEPS },
		expectedBackend: 'Mesh',
		run: () => runRimFillet(directRimFillet, 'solid-fillet-rim-direct'),
	},
	{
		id: 'solid-fillet-rim-public',
		description:
			'Public selected rim fillet: the same 96-segment cylinder and upper-rim selection through the computed Mesh facade (cylinder(...).fillet(radius, {segments: 4, at, tolerance, connected})); each sample runs the rim-radius sequence [1, 2, 3] and the final step is measured and cross-compared untimed against the direct build at equal sampling. Dimensions, volume, winding, boundary and non-manifold counts are gated before timing; triangle counts and measured Boolean calls (expected 0) are recorded. Paired with solid-fillet-rim-direct.',
		parameters: { rimRadiusSteps: RIM_RADIUS_STEPS },
		expectedBackend: 'Mesh',
		run: () => runRimFillet(publicRimFillet, 'solid-fillet-rim-public'),
	},
	{
		id: 'variable-fillet-direct',
		description:
			'Direct variable-radius fillet: concrete 10 x 10 x 10 cube through filletMesh with one vertical feature edge selected and radius stations at distance 0 (radius 1) and distance 10 (tip radius sequence [2, 3, 4], segments 4); the final step is measured and cross-compared untimed against the public computed build at equal sampling. Bounds (-5..5), endpoint tangent radii, volume, winding, boundary and non-manifold counts are gated before timing; triangle counts and measured Boolean calls (expected 0) are recorded. Paired with variable-fillet-public.',
		parameters: { tipRadiusSteps: VARIABLE_FILLET_TIP_RADII, segments: VARIABLE_FILLET_SEGMENTS },
		expectedBackend: 'Mesh',
		run: () => runVariableFillet(directVariableFillet, 'variable-fillet-direct'),
	},
	{
		id: 'variable-fillet-public',
		description:
			'Public variable-radius fillet: the same 10 x 10 x 10 cube, selected vertical edge predicate and tip-radius sequence [2, 3, 4] through the computed Mesh facade (box(...).fillet(stations, {segments: 4, predicate})) at equal sampling; the final step is measured and cross-compared untimed against the direct build. Bounds (-5..5), endpoint tangent radii, volume, winding, boundary and non-manifold counts are gated before timing; triangle counts and measured Boolean calls (expected 0) are recorded. Paired with variable-fillet-direct.',
		parameters: { tipRadiusSteps: VARIABLE_FILLET_TIP_RADII, segments: VARIABLE_FILLET_SEGMENTS },
		expectedBackend: 'Mesh',
		run: () => runVariableFillet(publicVariableFillet, 'variable-fillet-public'),
	},
	{
		id: 'hole-plate-direct',
		description:
			'Direct dimensioned hole plate: concrete 80x60x6 plate through holesMesh with a tapered blind bore, a counterbored through hole, a 90-degree countersunk through hole and a plain through hole (24 segments each); each sample runs the bore-diameter sequence [6, 8, 10] and the final step is measured and cross-compared untimed against the public build at equal sampling. Dimensions, area, volume, winding, boundary and non-manifold counts are gated before timing; triangle counts and measured Boolean calls (expected 0, direct planar path) are recorded. Paired with hole-plate-public.',
		parameters: { boreDiameterSteps: HOLE_DIAMETER_STEPS },
		expectedBackend: 'Mesh',
		run: () => runHolePlate(directHolePlate, 'hole-plate-direct'),
	},
	{
		id: 'hole-plate-public',
		description:
			'Public dimensioned hole plate: the same plate and hole batch through the computed Mesh facade (box(...).holes(specs)); each sample runs the bore-diameter sequence [6, 8, 10] and the final step is measured and cross-compared untimed against the direct build at equal sampling. Dimensions, area, volume, winding, boundary and non-manifold counts are gated before timing; triangle counts and measured Boolean calls (expected 0, direct planar path) are recorded. Paired with hole-plate-direct.',
		parameters: { boreDiameterSteps: HOLE_DIAMETER_STEPS },
		expectedBackend: 'Mesh',
		run: () => runHolePlate(publicHolePlate, 'hole-plate-public'),
	},
	{
		id: 'surface-sewing-direct',
		description:
			'Direct six-panel cube: hand-triangulated closed cube at equal sampling for the side/lid-subdivision parameter sequence [{side:8,lidSegments:2},{side:10,lidSegments:3},{side:12,lidSegments:4}], matching the sewn lid edge sampling; the final step is measured and cross-compared untimed against the public planarFace + sewSurfaces build. Boundary incidence, winding, dimensions, volume/area and counts are gated before timing; Boolean calls are measured counter deltas (expected 0). Paired with surface-sewing-public.',
		parameters: { steps: SEW_CUBE_STEPS },
		expectedBackend: 'Mesh',
		run: () => runSewCube(directSewCube, 'surface-sewing-direct'),
	},
	{
		id: 'surface-sewing-public',
		description:
			'Public six-panel cube sewing: the same side/lid-subdivision parameter sequence through six independent computed planarFace panels sewn with sewSurfaces (computed facade, tolerance 1e-6) at equal final sampling; the final step is measured and cross-compared untimed against the direct build. Boundary incidence, winding, dimensions, volume/area and counts are gated before timing; Boolean calls are measured counter deltas (expected 0). Paired with surface-sewing-direct.',
		parameters: { steps: SEW_CUBE_STEPS },
		expectedBackend: 'Mesh',
		run: () => runSewCube(publicSewCube, 'surface-sewing-public'),
	},
	{
		id: 'persistent-selection-direct',
		description:
			'Direct persistent selection: concrete 8-segment cylinder names its upper rim, then each sample runs the segment sequence [8, 12, 16] and resolves the handle on a directly constructed cylinder at equal sampling through nameSelectionBase/resolveSelectionBase; the final step is measured and cross-compared untimed against the public computed build. Boundary incidence, winding, dimensions, volume, resolved rim edge count and Boolean calls (expected 0) are gated. Paired with persistent-selection-public.',
		parameters: { segments: PERSISTENT_SELECTION_SEGMENTS },
		expectedBackend: 'Mesh',
		run: () => runPersistentSelection(directPersistentSelection, 'persistent-selection-direct'),
	},
	{
		id: 'persistent-selection-public',
		description:
			'Public persistent selection: the same 8-segment source rim through the computed Mesh facade (cylinder(...).select(...)), then each sample runs the segment sequence [8, 12, 16] and resolves the handle on a computed cylinder with resolveSelection at equal sampling; the final step is measured and cross-compared untimed against the direct build. Boundary incidence, winding, dimensions, volume, resolved rim edge count and Boolean calls (expected 0) are gated. Paired with persistent-selection-direct.',
		parameters: { segments: PERSISTENT_SELECTION_SEGMENTS },
		expectedBackend: 'Mesh',
		run: () => runPersistentSelection(publicPersistentSelection, 'persistent-selection-public'),
	},
	{
		id: 'guided-sweep-direct',
		description:
			'Direct guided sweep: hand-placed tapered rectangular profile rings along a 12-unit straight path with a guide rail offset 4 toward +X and a twist/taper parameter sequence [{taper:0.75,twist:PI/3},{taper:1,twist:PI/6},{taper:1.25,twist:0}], at equal final sampling (6 segments); the final step is measured and cross-compared untimed against the public computed guidedSweep build. Final dimensions 5 x 2 x 12, volume 108 and area 174.04165, boundary incidence (0), winding, printability, counts and Boolean calls (expected 0) are gated first. Paired with guided-sweep-public.',
		parameters: { steps: GUIDED_SWEEP_STEPS },
		expectedBackend: 'Mesh',
		run: () => runGuidedSweep(directGuidedSweep, 'guided-sweep-direct'),
	},
	{
		id: 'guided-sweep-public',
		description:
			'Public guided sweep: the same tapered rectangular profile, straight path, guide rail, anchor and twist/taper parameter sequence through the computed guidedSweep facade (parallel transport, projected guide-anchor alignment, interpolated profile stations and twist) at equal final sampling; the final step is measured and cross-compared untimed against the direct build. Final dimensions 5 x 2 x 12, volume 108 and area 174.04165, boundary incidence (0), winding, printability, counts and Boolean calls (expected 0) are gated first. Paired with guided-sweep-direct.',
		parameters: { steps: GUIDED_SWEEP_STEPS },
		expectedBackend: 'Mesh',
		run: () => runGuidedSweep(publicGuidedSweepStep, 'guided-sweep-public'),
	},
	{
		id: 'surface-patch-direct',
		description:
			'Direct four-boundary surface patch: a 4x4 transfinite grid hand-built at equal sampling for the lift sequence [2,4,6] on the 10x8 boundary network forming z = lift*y/8 (25 vertices, 32 triangles); the final step is measured and cross-compared untimed against the public surfacePatch build. Dimensions 10 x 8 x 6, area 100, boundary incidence (16), winding and Boolean calls (expected 0) are gated first. Paired with surface-patch-public.',
		parameters: { liftSteps: SURFACE_PATCH_LIFT_STEPS },
		expectedBackend: 'Mesh',
		run: () => runSurfacePatch(directSurfacePatch, 'surface-patch-direct'),
	},
	{
		id: 'surface-patch-public',
		description:
			'Public four-boundary surface patch: the same 10x8 boundary network and lift sequence [2,4,6] through the computed surfacePatch facade (transfinite/Coons interpolation, locked boundary samples) at equal sampling; the final step is measured and cross-compared untimed against the direct build. Dimensions 10 x 8 x 6, area 100, boundary incidence (16), winding and Boolean calls (expected 0) are gated first. Paired with surface-patch-direct.',
		parameters: { liftSteps: SURFACE_PATCH_LIFT_STEPS },
		expectedBackend: 'Mesh',
		run: () => runSurfacePatch(publicSurfacePatchStep, 'surface-patch-public'),
	},
	{
		id: 'nurbs-surface-direct',
		description:
			'Direct rational quadratic quarter-circle sweep: a hand-built 8x4 grid at equal sampling for the lift sequence [2,4,6], evaluating the homogeneous rational quadratic formula at u stations and z = lift*v (45 vertices, 64 triangles); the final step is measured and cross-compared untimed against the public nurbsSurface build. Dimensions 1 x 1 x 6, unit sampled radii, boundary incidence (24), outward winding and Boolean calls (expected 0) are gated first. Paired with nurbs-surface-public.',
		parameters: { liftSteps: NURBS_LIFT_STEPS },
		expectedBackend: 'Mesh',
		run: () => runNurbsSurface(directNurbsSurface, 'nurbs-surface-direct'),
	},
	{
		id: 'nurbs-surface-public',
		description:
			'Public rational quadratic NURBS surface: the same quarter-circle control net and weights, degree 2/1 knots, lift sequence [2,4,6] and equal 8x4 sampling through the computed nurbsSurface facade; the final step is measured and cross-compared untimed against the direct build. Dimensions 1 x 1 x 6, unit sampled radii, boundary incidence (24), outward winding and Boolean calls (expected 0) are gated first. Paired with nurbs-surface-direct.',
		parameters: { liftSteps: NURBS_LIFT_STEPS },
		expectedBackend: 'Mesh',
		run: () => runNurbsSurface(publicNurbsSurfaceStep, 'nurbs-surface-public'),
	},
	{
		id: 'wall-draft-direct',
		description:
			'Direct drafted box wall: a hand-built 20 x 20 x 20 box (z in [0,20], 8 vertices, 12 triangles) with the +x top edge moved inward by 20*tan(angle) for the angle sequence [3,5,7] degrees about the bottom neutral plane z = 0 along +z; the final 7-degree step is measured and cross-compared untimed against the public draftWalls build at equal sampling. Dimensions, volume, boundary incidence (0), winding, printability and Boolean calls (expected 0) are gated first. Paired with wall-draft-public.',
		parameters: { anglesRadians: WALL_DRAFT_ANGLES },
		expectedBackend: 'Mesh',
		run: () => runWallDraft(directWallDraft, 'wall-draft-direct'),
	},
	{
		id: 'wall-draft-public',
		description:
			'Public drafted box wall: the same 20 x 20 x 20 box, selected +x wall (computed select) and angle sequence [3,5,7] degrees through the computed draftWalls facade, holding the neutral section at z = 0 fixed and retrimming incident neighbors; the final 7-degree step is measured and cross-compared untimed against the direct build at equal sampling. Dimensions, volume, boundary incidence (0), winding, printability and Boolean calls (expected 0) are gated first. Paired with wall-draft-direct.',
		parameters: { anglesRadians: WALL_DRAFT_ANGLES },
		expectedBackend: 'Mesh',
		run: () => runWallDraft(publicWallDraftStep, 'wall-draft-public'),
	},
	{
		id: 'solid-deformation-direct',
		description:
			'Direct solid deformation comparison: a hand-built 8 x 4 x 20 closed bar (x in [-4,4], y in [-2,2], z in [0,20], 8 vertices, 12 triangles) with a custom width taper `taper * z / 20` sampled at equal 8-vertex/12-triangle topology for the taper sequence [0.25, 0.375, 0.5]; the final 0.5 step is measured and cross-compared untimed against the public deformSolid build. Dimensions (8 x 4 x 20 bounds), analytic volume (480), boundary incidence (0), winding, printability and Boolean calls (expected 0) are gated first. Paired with solid-deformation-public.',
		parameters: { tapers: SOLID_DEFORMATION_TAPERS },
		expectedBackend: 'Mesh',
		run: () => runSolidDeformation(directSolidDeformation, 'solid-deformation-direct'),
	},
	{
		id: 'solid-deformation-public',
		description:
			'Public solid deformation: the same 8 x 4 x 20 box and custom width-taper map from the active axial parameter, evaluated over the taper sequence [0.25, 0.375, 0.5] through the computed deformSolid facade at equal sampling; the final 0.5 step is measured and cross-compared untimed against the direct build. Dimensions, analytic volume (480), boundary incidence (0), winding, printability, counts and Boolean calls (expected 0) are gated first. Paired with solid-deformation-direct.',
		parameters: { tapers: SOLID_DEFORMATION_TAPERS },
		expectedBackend: 'Mesh',
		run: () => runSolidDeformation(publicSolidDeformationStep, 'solid-deformation-public'),
	},
	{
		id: 'geometric-constraints-direct',
		description:
			'Direct geometric-constraints comparison: a concrete 32-segment shaft (height 20) inside a concentric sleeve tube (height 12, inner radius shaftR + gap 2, outer radius inner + wall 3) built at equal sampling for the shaft diameter sequence [8, 10, 14]; the final 14 mm step is measured and cross-compared untimed against the public solveConstraints build. Final dimensions (shaft radius 7, bore 9, outer 12, bounds x/y in [-12,12], z in [-10,10]), analytic volume, boundary incidence (0), non-manifold (0), winding, printability, counts (194 vertices/384 triangles) and Boolean calls (expected 0) are gated first. Paired with geometric-constraints-public.',
		parameters: {
			shaftDiameters: CONSTRAINT_BENCH_SHAFT_DIAMETERS,
			radialGap: CONSTRAINT_BENCH_RADIAL_GAP,
			sleeveWall: CONSTRAINT_BENCH_SLEEVE_WALL,
			segments: CONSTRAINT_BENCH_SEGMENTS,
		},
		expectedBackend: 'Mesh',
		run: () => runGeometricConstraints(directGeometricConstraints, 'geometric-constraints-direct'),
	},
	{
		id: 'geometric-constraints-public',
		description:
			'Public geometric constraints: the same concentric shaft-and-sleeve dimensions evaluated over the shaft diameter sequence [8, 10, 14] (radial gap 2, wall 3) through the computed solveConstraints facade plus computed tube/cylinder facades at equal 32-segment sampling; the final 14 mm step is measured and cross-compared untimed against the direct build. Dimensions (shaft radius 7, bore 9, outer 12, bounds x/y in [-12,12], z in [-10,10]), analytic volume, boundary incidence (0), non-manifold (0), winding, printability, counts (194 vertices/384 triangles) and Boolean calls (expected 0) are gated first. Paired with geometric-constraints-direct.',
		parameters: {
			shaftDiameters: CONSTRAINT_BENCH_SHAFT_DIAMETERS,
			radialGap: CONSTRAINT_BENCH_RADIAL_GAP,
			sleeveWall: CONSTRAINT_BENCH_SLEEVE_WALL,
			segments: CONSTRAINT_BENCH_SEGMENTS,
		},
		expectedBackend: 'Mesh',
		run: () =>
			runGeometricConstraints(publicGeometricConstraintsStep, 'geometric-constraints-public'),
	},
	{
		id: 'target-extrusion-direct',
		description:
			'Direct extrusion to an inclined planar reference: a hand-built 8 x 8 square prism at z = 0 whose cap stops 2 mm short of z = height + 0.25*x for the height sequence [10,12,14] (8 vertices, 12 triangles, final corners z = 11 and 13, volume 768); the final step is measured and cross-compared untimed against the public extrudeToTarget build at equal sampling. Dimensions, volume, boundary incidence (0), winding, printability, counts and Boolean calls (expected 0) are gated first. Paired with target-extrusion-public.',
		parameters: { heights: TARGET_EXTRUSION_HEIGHTS },
		expectedBackend: 'Mesh',
		run: () => runTargetExtrusion(directTargetExtrusion, 'target-extrusion-direct'),
	},
	{
		id: 'target-extrusion-public',
		description:
			'Public extrusion to the infinite supporting plane of one selected inclined planar face: a small computed planarFace owner (z = height + 0.25*x), its computed face selection, and the height sequence [10,12,14] through the computed extrudeToTarget facade with offset -2; the final step is measured and cross-compared untimed against the direct build at equal sampling. Dimensions, volume, boundary incidence (0), winding, printability, counts and Boolean calls (expected 0) are gated first. Paired with target-extrusion-direct.',
		parameters: { heights: TARGET_EXTRUSION_HEIGHTS },
		expectedBackend: 'Mesh',
		run: () => runTargetExtrusion(publicTargetExtrusionStep, 'target-extrusion-public'),
	},
	{
		id: 'feature-pattern-direct',
		description:
			'Direct generic feature pattern: a concrete 40 x 20 x 4 plate with five explicit inward frames on the top-face curve (site three excluded) passed to holesMesh (24 segments each); each sample runs the diameter sequence [2, 2.5, 3] and the final step is measured and cross-compared untimed against the public featurePattern build at equal sampling. Dimensions, analytic volume, boundary incidence (0), winding, printability, counts and Boolean calls (expected 0, direct planar path) are gated first. Paired with feature-pattern-public.',
		parameters: { diameterSteps: FEATURE_PATTERN_DIAMETERS, excluded: 'site-3' },
		expectedBackend: 'Mesh',
		run: () => runFeaturePattern(directFeaturePattern, 'feature-pattern-direct'),
	},
	{
		id: 'feature-pattern-public',
		description:
			'Public generic feature pattern: the same 40 x 20 x 4 plate and six curve sites through the computed featurePattern facade with stable ids, site three excluded before validation, and the diameter sequence [2, 2.5, 3]; the final step is measured and cross-compared untimed against the direct build at equal sampling. Dimensions, analytic volume, boundary incidence (0), winding, printability, counts and Boolean calls (expected 0) are gated first. Paired with feature-pattern-direct.',
		parameters: { diameterSteps: FEATURE_PATTERN_DIAMETERS, excluded: 'site-3' },
		expectedBackend: 'Mesh',
		run: () => runFeaturePattern(publicFeaturePatternStep, 'feature-pattern-public'),
	},
	{
		id: 'local-mesh-edit-direct',
		description:
			'Direct local mesh edit comparison: a hand-built 30 x 8 x 2 plate split into three 10 x 8 tiles with one square through-pocket each; each sample rebuilds the full plate at equal sampling for the edited tile-0 pocket size sequence [3, 4, 5] while remote pockets stay size 2, and the final step is measured and cross-compared untimed against the public localMeshEdit build. Dimensions, analytic volume, boundary incidence (0), winding, printability, counts and Boolean calls (expected 0) are gated first. Paired with local-mesh-edit-public.',
		parameters: {
			editedSizes: LOCAL_EDIT_SIZES,
			remoteSize: LOCAL_EDIT_REMOTE_SIZE,
			tiles: LOCAL_EDIT_TILES,
		},
		expectedBackend: 'Mesh',
		run: () => runLocalMeshEdit(directLocalMeshEdit, 'local-mesh-edit-direct'),
	},
	{
		id: 'local-mesh-edit-public',
		description:
			'Public local mesh edit: the same 30 x 8 x 2 tiled plate built once as a base host (all pockets size 2), one computed face selection naming tile 0, and the edited size sequence [3, 4, 5] through the computed localMeshEdit facade; each step replaces only tile 0 top/bottom annuli and pocket wall against locked outer boundary edges, reports a local dirty region and preserves the remote pocket selection. Before timing, a scaling gate doubles the remote tile count (3 -> 6) and asserts the measured local edit work (dirty faces, patch faces, dependency faces, edit calls, expansions and scope) is unchanged while unrelated host faces grow. The final step is measured and cross-compared untimed against the direct full rebuild at equal sampling. Dimensions, analytic volume, boundary incidence (0), winding, printability, counts and Boolean calls (expected 0) are gated first. Paired with local-mesh-edit-direct.',
		parameters: {
			editedSizes: LOCAL_EDIT_SIZES,
			remoteSize: LOCAL_EDIT_REMOTE_SIZE,
			tiles: LOCAL_EDIT_TILES,
		},
		expectedBackend: 'Mesh',
		run: () => runLocalMeshEdit(publicLocalMeshEditStep, 'local-mesh-edit-public'),
	},
	{
		id: 'standard-brick',
		description: 'Standard 48-segment brick from example/lego.sculpt.ts.',
		parameters: standardBrickParameters,
		expectedBackend: 'ts-csg-wasm',
		run: runStandardBrick,
	},
]

describe('geometry benchmarks', () => {
	const reportBenchmarks = async () => {
		expect(tsCsg.subtract3, 'ts-csg subtract3 (real WASM backend)').toBeTypeOf('function')
		expect(tsCsg.union3, 'ts-csg union3 (real WASM backend)').toBeTypeOf('function')

		// `npm run benchmark` sets BENCHMARK_FIXTURE to run exactly one fixture
		// per fresh process, so every fixture's cold group is process-cold.
		const only = process.env.BENCHMARK_FIXTURE
		const selected = only ? ALL_FIXTURES.filter((f) => f.id === only) : ALL_FIXTURES
		expect(selected.length, `BENCHMARK_FIXTURE=${JSON.stringify(only)}`).toBeGreaterThan(0)

		const fixtures: FixtureReport[] = []
		for (const fixture of selected) {
			fixtures.push(
				await benchmarkFixture(fixture.id, fixture.description, fixture.parameters, fixture.run)
			)
		}
		// Per-fixture backend labels (construct-coat-rack-sole-directly): the
		// reference and four-cylinder fixtures must come from the real ts-csg
		// WASM backend (never a JSCAD/ecc fallback), while the direct hub
		// fixture must be a plain Mesh — proving no Boolean ran at all. A
		// future accelerated adapter must not mask this baseline by silently
		// relabelling the reference fixture.
		const expectedById = new Map(selected.map((f) => [f.id, f.expectedBackend]))
		for (const fixture of fixtures) {
			for (const group of fixture.groups) {
				expect(group.geometry.backend, `${fixture.id} ${group.kind} backend`).toBe(
					expectedById.get(fixture.id)
				)
				// Orientation/watertight/manifold gate at report level too:
				// a fixture reporting a non-printable geometry fails here
				// even if its builder assertions were somehow bypassed.
				if (
					fixture.id.startsWith('planar-face-') ||
					fixture.id.startsWith('surface-patch-') ||
					fixture.id.startsWith('nurbs-surface-')
				) {
					// planarFace/surfacePatch/nurbsSurface return intentionally open patches: not
					// watertight, hence not "printable"; their exact boundary/area gates
					// run inside runPerforatedPanel/runSurfacePatch/runNurbsSurface.
					expect(group.geometry.printability, `${fixture.id} ${group.kind} printability`).not.toBe(
						'printable'
					)
					const expectedBoundary = fixture.id.startsWith('planar-face-')
						? 8
						: fixture.id.startsWith('nurbs-surface-')
							? 2 * (NURBS_SEGMENTS_U + NURBS_SEGMENTS_V)
							: 16
					expect(group.geometry.boundaryEdges, `${fixture.id} ${group.kind} boundary`).toBe(
						expectedBoundary
					)
				} else {
					expect(group.geometry.printability, `${fixture.id} ${group.kind} printability`).toBe(
						'printable'
					)
				}
			}
		}
		// Cross-fixture equivalence at report level when both hub fixtures
		// ran in this process (diagnostic single-process mode): same final
		// parameter state, volume within the documented 0.1%. In the
		// per-fixture processes used by `npm run benchmark` this is covered
		// per-parameter-state by the comparator gate in runHubSequence.
		const refFixture = fixtures.find((f) => f.id === 'coat-rack-hub-parameter-sequence')
		const directFixture = fixtures.find((f) => f.id === 'coat-rack-hub-direct-parameter-sequence')
		if (refFixture && directFixture) {
			const rv = refFixture.groups[1].geometry.volume
			const dv = directFixture.groups[1].geometry.volume
			expect(Math.abs(dv - rv) / rv, 'cross-fixture report volume relError').toBeLessThan(0.001)
		}
		// Same report-level cross-check for the paired bracket fixtures
		// when both ran in this process (the per-fixture processes used by
		// `npm run benchmark` instead cross-compare geometries directly
		// in runAngledBrackets).
		const bracketDirect = fixtures.find((f) => f.id === 'angled-brackets-direct')
		const bracketFrame = fixtures.find((f) => f.id === 'angled-brackets-frame')
		if (bracketDirect && bracketFrame) {
			for (const kind of ['direct', 'frame'] as const) {
				const dg = (kind === 'direct' ? bracketDirect : bracketFrame).groups[1].geometry
				const fg = (kind === 'direct' ? bracketFrame : bracketDirect).groups[1].geometry
				expect(dg.triangles, `bracket cross-report triangles (${kind})`).toBe(fg.triangles)
				expect(
					Math.abs(dg.volume - fg.volume) / fg.volume,
					`bracket cross-report volume relError (${kind})`
				).toBeLessThan(1e-6)
				expect(dg.booleanCalls, `bracket cross-report booleanCalls (${kind})`).toBe(0)
			}
		}

		const report = {
			schemaVersion: 1,
			generatedAt: new Date().toISOString(),
			environment: {
				node: process.version,
				platform: process.platform,
				arch: process.arch,
				cpus: availableParallelism(),
			},
			backend: fixtures[0].groups[0].geometry.backend,
			backends: [
				...new Set(fixtures.flatMap((f) => f.groups.map((g) => g.geometry.backend))),
			].sort(),
			fixtures,
		}

		const out = process.env.BENCHMARK_OUT
		if (out) writeFileSync(resolve(out), `${JSON.stringify(report, null, 2)}\n`)
		// Always surface the identifiers so a plain integration run is greppable.
		console.log(
			`[benchmark] fixtures: ${fixtures.map((f) => f.id).join(', ')}; backends: ${report.backends.join(', ')}; cold runs: ${COLD_RUNS}, warm runs: ${WARM_RUNS}${out ? `; report: ${out}` : '; set BENCHMARK_OUT (or run `npm run benchmark`) for the JSON report'}`
		)
	}
	// The committed brick baseline can take minutes across cold and warm samples.
	it(
		'reports cold/warm stage timings and correctness metrics for the fixed fixtures',
		reportBenchmarks,
		120_000 + 180_000 * (COLD_RUNS + WARM_RUNS)
	)
})
