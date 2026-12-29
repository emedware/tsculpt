import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { brickStandard, plate } from '../../example/lego.sculpt'
import { cleanupBooleanMesh } from '../algorithms/boolean-cleanup'
import { readWasmBytes } from '../algorithms/wasm'
import { union } from '../core/algorithms'
import type { Computation } from '../core/computed/types'
import type { AMesh } from '../core/types'
import { v3 } from '../core/types/builders'
import { Mesh } from '../core/types/mesh'
import { type StlTriangle, serializeBinaryStl } from '../io/binary-stl'
import { checkBinaryStl, checkMeshStl, rawUnionCounts } from './boolean-quality-support'
import {
	type BrickReference,
	standardBrickFixture,
	standardBrickOperands,
	standardBrickParameters,
	standardBrickReference,
} from './standard-brick-fixture'

type MeshNode = Computation<AMesh> & { readonly dependencies: readonly MeshNode[] }

async function expectSameOperands(actual: MeshNode, expected: MeshNode): Promise<void> {
	expect(actual.dependencies).toHaveLength(expected.dependencies.length)
	if (expected.dependencies.length === 0) {
		const [actualMesh, expectedMesh] = await Promise.all([actual.compute(), expected.compute()])
		expect(actualMesh.vectors).toEqual(expectedMesh.vectors)
		expect(actualMesh.faces).toEqual(expectedMesh.faces)
		return
	}
	for (const [index, operand] of expected.dependencies.entries()) {
		await expectSameOperands(actual.dependencies[index], operand)
	}
}

it('matches the example brick operand meshes and ordered computation boundaries', async () => {
	const fixture = standardBrickFixture()
	await expectSameOperands(
		brickStandard() as unknown as MeshNode,
		fixture.brick as unknown as MeshNode
	)
})

it.each([0.5, 1])('preserves the first stud with %s mm overlap', async (overlap) => {
	const { body, studs } = standardBrickOperands(overlap)
	const [bodyMesh, studMesh] = await Promise.all([body.compute(), studs[0].compute()])
	const raw = await rawUnionCounts(bodyMesh, studMesh)
	const cleaned = await union(body, studs[0]).compute()
	const stats = cleaned.analyze()
	const studArea = 24 * 2.4 ** 2 * Math.sin((2 * Math.PI) / 48)
	const expectedVolume = 31.8 * 15.8 * 9.6 + studArea * 1.8
	expect(raw.volume).toBeCloseTo(expectedVolume, 2)
	expect(stats.signedVolume).toBeCloseTo(expectedVolume, 2)
	expect(stats.boundingBox.max[2]).toBeCloseTo(11.4, 5)
	expect(stats.printability).toBe('printable')
	expect(checkMeshStl(cleaned)).toMatchObject({ badEdges: 0, degenerateTriangles: 0 })
})

it.each([0.5, 1])(
	'exports a compact printable Rust-cleaned stud at %s mm overlap',
	async (overlap) => {
		const fixture = readFileSync(`crates/ts-csg/fixtures/standard-stud-${overlap}.bin`)
		const coordinateCount = fixture.readUInt32LE(0)
		const indexCount = fixture.readUInt32LE(4)
		const coordinates = Float32Array.from({ length: coordinateCount }, (_, i) =>
			fixture.readFloatLE(8 + 4 * i)
		)
		const indices = Uint32Array.from({ length: indexCount }, (_, i) =>
			fixture.readUInt32LE(8 + 4 * (coordinateCount + i))
		)
		const wasm = await import('../../public/ts-csg-wasm/ts_csg.js')
		await wasm.default({
			module_or_path: await readWasmBytes('../../public/ts-csg-wasm/ts_csg_bg.wasm'),
		})
		const result = wasm.debug_csg_cleanup(coordinates, indices)
		const vertices = result.vertices
		const faces = result.faces
		result.free()
		const mesh = Mesh.preservingTopology(
			Array.from({ length: faces.length / 3 }, (_, i) => [
				faces[3 * i],
				faces[3 * i + 1],
				faces[3 * i + 2],
			]),
			Array.from({ length: vertices.length / 3 }, (_, i) =>
				v3(vertices[3 * i], vertices[3 * i + 1], vertices[3 * i + 2])
			)
		)
		const stats = mesh.analyze()
		expect(stats.faceCount).toBe(204)
		expect(stats.signedVolume).toBeCloseTo(4855.9038, 3)
		expect(stats.surfaceArea).toBeCloseTo(1945.9236, 3)
		expect(stats.printability).toBe('printable')
		const stl = serializeBinaryStl(mesh.verticed as unknown as readonly StlTriangle[])
		expect(checkBinaryStl(new Uint8Array(stl))).toEqual({
			triangleCount: 204,
			badEdges: 0,
			boundaryEdges: 0,
			nonManifoldEdges: 0,
			sameDirectionEdges: 0,
			degenerateTriangles: 0,
		})
	}
)

it.each([0.5, 1])(
	'Rust and TypeScript cleanup agree on the raw %s mm stud fixture',
	async (overlap) => {
		const fixture = readFileSync(`crates/ts-csg/fixtures/standard-stud-${overlap}.bin`)
		const coordinateCount = fixture.readUInt32LE(0)
		const indexCount = fixture.readUInt32LE(4)
		const coordinates = Float32Array.from({ length: coordinateCount }, (_, i) =>
			fixture.readFloatLE(8 + 4 * i)
		)
		const indices = Uint32Array.from({ length: indexCount }, (_, i) =>
			fixture.readUInt32LE(8 + 4 * (coordinateCount + i))
		)

		// TypeScript reference cleanup on the identical raw input.
		const tsCleaned = cleanupBooleanMesh(coordinates, indices)
		const tsMesh = Mesh.preservingTopology(
			Array.from({ length: tsCleaned.faces.length / 3 }, (_, i) => [
				tsCleaned.faces[3 * i],
				tsCleaned.faces[3 * i + 1],
				tsCleaned.faces[3 * i + 2],
			]),
			Array.from({ length: tsCleaned.vertices.length / 3 }, (_, i) =>
				v3(tsCleaned.vertices[3 * i], tsCleaned.vertices[3 * i + 1], tsCleaned.vertices[3 * i + 2])
			)
		)
		const tsStats = tsMesh.analyze()

		// Rust cleanup through the diagnostic WASM entry.
		const wasm = await import('../../public/ts-csg-wasm/ts_csg.js')
		await wasm.default({
			module_or_path: await readWasmBytes('../../public/ts-csg-wasm/ts_csg_bg.wasm'),
		})
		const result = wasm.debug_csg_cleanup(coordinates, indices)
		const vertices = result.vertices
		const faces = result.faces
		result.free()
		const rustMesh = Mesh.preservingTopology(
			Array.from({ length: faces.length / 3 }, (_, i) => [
				faces[3 * i],
				faces[3 * i + 1],
				faces[3 * i + 2],
			]),
			Array.from({ length: vertices.length / 3 }, (_, i) =>
				v3(vertices[3 * i], vertices[3 * i + 1], vertices[3 * i + 2])
			)
		)
		const rustStats = rustMesh.analyze()

		// Both implementations must return the same printable solid, each
		// independently matching the polygonal reference:
		// volume = 31.8*15.8*9.6 + A(2.4)*1.8, area = box + wall(2.4)*1.8.
		const studArea = 24 * 2.4 ** 2 * Math.sin((2 * Math.PI) / 48)
		const studWall = 96 * 2.4 * Math.sin(Math.PI / 48) * 1.8
		const expectedVolume = 31.8 * 15.8 * 9.6 + studArea * 1.8
		const expectedArea = 2 * (31.8 * 15.8 + 31.8 * 9.6 + 15.8 * 9.6) + studWall
		for (const [label, stats] of [
			['TypeScript', tsStats],
			['Rust', rustStats],
		] as const) {
			expect(Math.abs(stats.signedVolume - expectedVolume), `${label} volume`).toBeLessThanOrEqual(
				expectedVolume * 5e-6
			)
			expect(Math.abs(stats.surfaceArea - expectedArea), `${label} area`).toBeLessThanOrEqual(
				expectedArea * 1e-5
			)
			expect(stats.printability, `${label} printability`).toBe('printable')
			expect(stats.boundaryEdges, `${label} boundary`).toBe(0)
			expect(stats.nonManifoldEdges, `${label} non-manifold`).toBe(0)
			expect(stats.boundingBox.min[0], `${label} min x`).toBeCloseTo(-15.9, 4)
			expect(stats.boundingBox.max[2], `${label} max z`).toBeCloseTo(11.4, 4)
		}
		// Each gets its own valid STL; triangle counts are recorded (the Rust
		// simplifier reaches the ideal 62 body / 96 wall / 46 cap split).
		for (const [label, mesh] of [
			['TypeScript', tsMesh],
			['Rust', rustMesh],
		] as const) {
			const stl = serializeBinaryStl(mesh.verticed as unknown as readonly StlTriangle[])
			expect(checkBinaryStl(new Uint8Array(stl)), `${label} STL`).toMatchObject({
				badEdges: 0,
				boundaryEdges: 0,
				nonManifoldEdges: 0,
				degenerateTriangles: 0,
			})
		}
		console.log(
			`[cleanup parity ${overlap}mm] TypeScript ${tsStats.faceCount} faces / Rust ${rustStats.faceCount} faces`
		)
	}
)

function expectPrintableMesh(label: string, mesh: AMesh) {
	const stats = mesh.analyze()
	expect(stats.printability, label).toBe('printable')
	expect(stats.isWatertight, label).toBe(true)
	expect(stats.isManifold, label).toBe(true)
	expect(stats.isConsistentOrientation, label).toBe(true)
	expect(stats.boundaryEdges, label).toBe(0)
	expect(stats.nonManifoldEdges, label).toBe(0)
	expect(stats.inconsistentOrientationEdges, label).toBe(0)
	expect(stats.degenerateFaces, label).toBe(0)
	expect(stats.invalidIndices, label).toBe(0)
	return stats
}

function expectReferenceGeometry(
	label: string,
	stats: ReturnType<AMesh['analyze']>,
	reference: BrickReference
): void {
	const diagonal = Math.hypot(
		reference.bounds.max[0] - reference.bounds.min[0],
		reference.bounds.max[1] - reference.bounds.min[1],
		reference.bounds.max[2] - reference.bounds.min[2]
	)
	const boundsTolerance = Math.max(diagonal, 1) * 2 ** -23
	expect(
		Math.abs(stats.signedVolume - reference.volume),
		`${label}: signed volume ${stats.signedVolume} vs ${reference.volume}`
	).toBeLessThanOrEqual(reference.volume * 5e-6)
	expect(
		Math.abs(stats.surfaceArea - reference.area),
		`${label}: area ${stats.surfaceArea} vs ${reference.area}`
	).toBeLessThanOrEqual(reference.area * 1e-5)
	for (let axis = 0; axis < 3; axis++) {
		expect(
			Math.abs(stats.boundingBox.min[axis] - reference.bounds.min[axis]),
			`${label}: bounds min[${axis}]`
		).toBeLessThanOrEqual(boundsTolerance)
		expect(
			Math.abs(stats.boundingBox.max[axis] - reference.bounds.max[axis]),
			`${label}: bounds max[${axis}]`
		).toBeLessThanOrEqual(boundsTolerance)
	}
}

/** Cavity walls/ceiling and the three open tube bores of the complete brick. */
function expectCavityAndBores(brick: AMesh): void {
	const vectors = brick.vectors
	const near = (value: number, target: number, tolerance = 1e-2) =>
		Math.abs(value - target) <= tolerance
	const p = standardBrickParameters
	const [width, depth, height] = p.body
	const cavityCeiling = height - p.roof
	expect(
		vectors.some((v) => near(v.z, cavityCeiling)),
		'cavity ceiling plane'
	).toBe(true)
	expect(
		vectors.some((v) => near(Math.abs(v.x), width / 2 - p.wall) && Math.abs(v.y) <= depth / 2),
		'cavity side wall x'
	).toBe(true)
	expect(
		vectors.some((v) => near(Math.abs(v.y), depth / 2 - p.wall) && Math.abs(v.x) <= width / 2),
		'cavity side wall y'
	).toBe(true)
	// Open bores: inner wall vertices at radius 2.13 around each ring axis.
	const boreBottom = cavityCeiling - (p.ringHeight + p.ringOverlap)
	const boreTop = cavityCeiling - p.ringOverlap + 1e-3
	for (const cx of [-8, 0, 8]) {
		const innerWall = vectors.filter(
			(v) =>
				near(Math.hypot(v.x - cx, v.y), p.ringInnerRadius) &&
				v.z >= boreBottom - 1e-2 &&
				v.z <= boreTop
		)
		expect(innerWall.length, `ring ${cx} bore wall`).toBeGreaterThan(0)
	}
}

it('keeps batched and sequential stud unions within 1,700 printable triangles', async () => {
	const reference = standardBrickReference()
	const { body, studs: studComputations } = standardBrickOperands()
	const studs = await Promise.all(studComputations.map((stud) => stud.compute()))

	const batched = await union(body, ...studComputations).compute()
	const batchedStats = expectPrintableMesh('batched studs', batched)
	expectReferenceGeometry('batched studs', batchedStats, reference.studs)
	expect(batchedStats.faceCount).toBeLessThanOrEqual(1700)

	let sequential: AMesh = await body.compute()
	for (const [index, stud] of studs.entries()) {
		sequential = await sequential.union(stud)
		const stepStats = expectPrintableMesh(`sequential stud ${index + 1}`, sequential)
		expect(stepStats.faceCount, `sequential stud ${index + 1} ceiling`).toBeLessThanOrEqual(1700)
	}
	const sequentialStats = expectPrintableMesh('sequential studs', sequential)
	expectReferenceGeometry('sequential studs', sequentialStats, reference.studs)
	expect(sequentialStats.faceCount).toBeLessThanOrEqual(1700)

	// Repeated runs (fresh computations) are deterministic in counts and geometry.
	const repeat = standardBrickOperands()
	const repeatBatched = (await union(repeat.body, ...repeat.studs).compute()).analyze()
	expect(repeatBatched.faceCount).toBe(batchedStats.faceCount)
	expect(repeatBatched.signedVolume).toBe(batchedStats.signedVolume)
	expect(repeatBatched.surfaceArea).toBe(batchedStats.surfaceArea)
	expect(repeatBatched.boundingBox).toEqual(batchedStats.boundingBox)
	let repeatSequential: AMesh = await repeat.body.compute()
	for (const stud of await Promise.all(repeat.studs.map((s) => s.compute()))) {
		repeatSequential = await repeatSequential.union(stud)
	}
	const repeatSequentialStats = repeatSequential.analyze()
	expect(repeatSequentialStats.faceCount).toBe(sequentialStats.faceCount)
	expect(repeatSequentialStats.signedVolume).toBe(sequentialStats.signedVolume)
	expect(repeatSequentialStats.surfaceArea).toBe(sequentialStats.surfaceArea)
	expect(repeatSequentialStats.boundingBox).toEqual(sequentialStats.boundingBox)

	// Exact-coordinate binary STL for both paths.
	for (const [label, mesh, stats] of [
		['batched', batched, batchedStats],
		['sequential', sequential, sequentialStats],
	] as const) {
		const stl = serializeBinaryStl(mesh.verticed as unknown as readonly StlTriangle[])
		expect(checkBinaryStl(new Uint8Array(stl)), `${label} STL`).toEqual({
			triangleCount: stats.faceCount,
			badEdges: 0,
			boundaryEdges: 0,
			nonManifoldEdges: 0,
			sameDirectionEdges: 0,
			degenerateTriangles: 0,
		})
	}
}, 300_000)

it('builds the complete brick within 5,000 printable triangles with the reference geometry', async () => {
	const reference = standardBrickReference()
	const fixture = standardBrickFixture()
	const withStuds = await fixture.withStuds.compute()
	const hollow = await fixture.hollow.compute()
	const rings = await Promise.all(fixture.rings.map((ring) => ring.compute()))
	const brick = await fixture.brick.compute()

	const withStudsStats = expectPrintableMesh('with studs', withStuds)
	expectReferenceGeometry('with studs', withStudsStats, reference.studs)
	expect(withStudsStats.faceCount).toBeLessThanOrEqual(1700)
	const hollowStats = expectPrintableMesh('hollow (cavity)', hollow)
	expectReferenceGeometry('hollow (cavity)', hollowStats, reference.hollow)
	rings.forEach((ring, index) => {
		const stats = expectPrintableMesh(`ring ${index}`, ring)
		expectReferenceGeometry(`ring ${index}`, stats, reference.rings[index])
	})
	const brickStats = expectPrintableMesh('brick', brick)
	expectReferenceGeometry('brick', brickStats, reference.brick)
	expect(brickStats.faceCount).toBeLessThanOrEqual(5000)
	expectCavityAndBores(brick)

	const stl = serializeBinaryStl(brick.verticed as unknown as readonly StlTriangle[])
	expect(checkBinaryStl(new Uint8Array(stl))).toEqual({
		triangleCount: brickStats.faceCount,
		badEdges: 0,
		boundaryEdges: 0,
		nonManifoldEdges: 0,
		sameDirectionEdges: 0,
		degenerateTriangles: 0,
	})

	// The example's own entry points use the same public pipeline.
	const example = await brickStandard().compute()
	const exampleStats = expectPrintableMesh('example brick', example)
	expect(exampleStats.faceCount).toBe(brickStats.faceCount)
	expectReferenceGeometry('example brick', exampleStats, reference.brick)
	expectCavityAndBores(example)
	const repeat = (await brickStandard().compute()).analyze()
	expect(repeat.faceCount).toBe(exampleStats.faceCount)
	expect(repeat.signedVolume).toBe(exampleStats.signedVolume)
	expect(repeat.surfaceArea).toBe(exampleStats.surfaceArea)
	expect(repeat.boundingBox).toEqual(exampleStats.boundingBox)

	// Plate regression: same body dimensions at 3.2 mm height (1/3 brick).
	const plateMesh = await plate().compute()
	const plateStats = expectPrintableMesh('plate', plateMesh)
	expect(plateStats.faceCount).toBeLessThanOrEqual(5000)
	const plateCheck = checkMeshStl(plateMesh)
	expect(plateCheck).toMatchObject({
		triangleCount: plateStats.faceCount,
		badEdges: 0,
		degenerateTriangles: 0,
	})
	const p = standardBrickParameters
	const [width, depth] = p.body
	const plateHeight = 3.2
	const cavityDepth = plateHeight - p.roof
	const tubeLength = Math.min(p.ringHeight, cavityDepth - 0.5)
	const polygonArea = (r: number) => (p.segments / 2) * r * r * Math.sin((2 * Math.PI) / p.segments)
	const annulus = polygonArea(p.ringOuterRadius) - polygonArea(p.ringInnerRadius)
	const expectedPlateVolume =
		width * depth * plateHeight +
		8 * polygonArea(p.studRadius) * p.studHeight -
		(width - 2 * p.wall) * (depth - 2 * p.wall) * cavityDepth +
		3 * annulus * tubeLength
	// Repair stages guard signed volume at 1e-4 relative: the plate's raw
	// union needs seam repair, which may shift the volume a few 1e-5.
	expect(
		Math.abs(plateStats.signedVolume - expectedPlateVolume),
		`plate volume ${plateStats.signedVolume} vs ${expectedPlateVolume}`
	).toBeLessThanOrEqual(expectedPlateVolume * 1e-4)
	expect(plateStats.boundingBox.max[2]).toBeCloseTo(plateHeight + p.studHeight, 5)
}, 300_000)
