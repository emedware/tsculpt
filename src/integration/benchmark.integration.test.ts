import { writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import hangerHub from '../../example/coat-rack.sculpt'
import tsCsg from '../algorithms/ts-csg'
import { summarize, summarizeStages } from '../benchmarks/stats'
import { box, cylinder } from '../core/geometries'
import { analyzeGeometry } from '../core/geometry-utils'
import type { AMesh } from '../core/types'
import { v3 } from '../core/types/builders'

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
	expectedVolume?: number
	volumeError?: number
	boundaryEdges: number
	nonManifoldEdges: number
	printability: string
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

async function runHubSequence(): Promise<Sample> {
	const stages: StageMap = {}
	let geometry: GeometryMetrics | undefined
	for (const params of HUB_PARAMETER_SEQUENCE) {
		const t0 = performance.now()
		const produced = hangerHub(params as Parameters<typeof hangerHub>[0])
		const mesh = (await (produced as unknown as { compute(): Promise<AMesh> }).compute()) as AMesh
		stages.evaluateMs = (stages.evaluateMs ?? 0) + (performance.now() - t0)
		await timed(stages, 'packMs', () => packStage(mesh))
		// Statistics stage is timed inside metrics(); the analyze call here is
		// what the report's geometry snapshot is built from.
		geometry = await timed(stages, 'analyzeMs', () => metrics(mesh))
		// Correctness gate per parameter state, not just the last one: a
		// faster invalid result must not read as an improvement.
		const where = `hub at ${JSON.stringify(params)}`
		expect(geometry.backend, `${where} backend`).toBe('ts-csg-wasm')
		expect(geometry.boundaryEdges, `${where} boundary (open) edges`).toBe(0)
		expect(geometry.nonManifoldEdges, `${where} non-manifold edges`).toBe(0)
		expect(geometry.volume, `${where} volume`).toBeGreaterThan(0)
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
	expect(geometry.volumeError).toBeLessThan(1)
	return {
		stagesMs: stages,
		totalMs: Object.values(stages).reduce((a, b) => a + b, 0),
		geometry,
	}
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

const ALL_FIXTURES: {
	id: string
	description: string
	parameters: Record<string, unknown>
	run: () => Promise<Sample>
}[] = [
	{
		id: 'coat-rack-hub-parameter-sequence',
		description:
			'example/coat-rack.sculpt.ts default export (hangerHub) at the fixed parameter sequence; ' +
			'evaluate = construct + compute (incl. the box subtraction), pack = materialise vertex/face arrays, ' +
			'analyze = geometry statistics. One sample runs the whole sequence.',
		parameters: { sequence: HUB_PARAMETER_SEQUENCE },
		run: runHubSequence,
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
		run: runFourCylinderCut,
	},
]

describe('geometry benchmarks', () => {
	it('reports cold/warm stage timings and correctness metrics for the fixed fixtures', async () => {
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
		// The report must not be produced by a JSCAD/fallback backend: every
		// fixture/group geometry must come from the real ts-csg WASM backend.
		for (const fixture of fixtures) {
			for (const group of fixture.groups) {
				expect(group.geometry.backend, `${fixture.id} ${group.kind} backend`).toBe('ts-csg-wasm')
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
	})
})
