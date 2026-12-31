import earcut from 'earcut'
import { describe, expect, it } from 'vitest'
import { withDiagnostics } from './diagnostics'
import { box } from './geometries'
import { analyzeGeometry } from './geometry-utils'
import { frameBase } from './local-coordinate-frames'
import {
	buildVolumeSplit,
	createCalibrationRecord,
	splitBuildVolume,
	splitToBuildVolume,
} from './manufacturing'
import { v3 } from './types/builders'
import { Mesh } from './types/mesh'

function beam(length = 300, width = 20, height = 20) {
	return box({ radius: v3(length / 2, width / 2, height / 2) })
}

function expectPrintable(mesh: ReturnType<typeof beam>) {
	const stats = analyzeGeometry(mesh, { diagnostics: 'silent' })
	expect(stats.isWatertight).toBe(true)
	expect(stats.isManifold).toBe(true)
	expect(stats.isConsistentOrientation).toBe(true)
	expect(stats.signedVolume).toBeGreaterThan(0)
}

function lShapedPrism(depth = 10) {
	const polygon: Array<[number, number]> = [
		[0, 0],
		[300, 0],
		[300, 20],
		[20, 20],
		[20, 300],
		[0, 300],
	]
	const tris = earcut(polygon.flat())
	const n = polygon.length
	const z0 = -depth / 2
	const z1 = depth / 2
	const vectors = [
		...polygon.map(([x, y]) => v3(x, y, z0)),
		...polygon.map(([x, y]) => v3(x, y, z1)),
	]
	const faces: Array<[number, number, number]> = []
	for (let i = 0; i + 2 < tris.length; i += 3) {
		faces.push([n + tris[i]!, n + tris[i + 1]!, n + tris[i + 2]!])
		faces.push([tris[i]!, tris[i + 2]!, tris[i + 1]!])
	}
	for (let i = 0; i < n; i++) {
		const j = (i + 1) % n
		faces.push([i, j, n + j] as [number, number, number])
		faces.push([i, n + j, n + i] as [number, number, number])
	}
	return Mesh.preservingTopology(faces, vectors)
}

function rotatedSlab(depth = 6) {
	const theta = Math.PI / 4
	const c = Math.cos(theta)
	const s = Math.sin(theta)
	const base = box({ radius: v3(212, 10, depth / 2) })
	const vectors = base.vectors.map((v) => {
		const x = v[0]!
		const y = v[1]!
		const z = v[2]!
		return v3(x * c + z * s, y, -x * s + z * c)
	})
	return Mesh.preservingTopology(
		base.faces.map((face) => [...face] as [number, number, number]),
		vectors
	)
}

function combinedBounds(meshes: ReturnType<typeof beam>[]) {
	const points = meshes.flatMap((mesh) => mesh.vectors)
	const min = [
		Math.min(...points.map((p) => p[0])),
		Math.min(...points.map((p) => p[1])),
		Math.min(...points.map((p) => p[2])),
	]
	const max = [
		Math.max(...points.map((p) => p[0])),
		Math.max(...points.map((p) => p[1])),
		Math.max(...points.map((p) => p[2])),
	]
	return { min, max }
}

describe('build volume splitting', () => {
	it('splits a 300 mm beam for a 200 mm bed into keyed pieces that fit and reconstruct the assembly', () => {
		const part = beam()
		const before = analyzeGeometry(part, { diagnostics: 'silent' })
		const result = splitToBuildVolume(part, {
			buildVolumeMm: [200, 200, 200],
			clearance: 0.2,
			diagnostics: 'silent',
		})
		expect(result.ok).toBe(true)
		expect(result.status).toBe('split')
		expect(result.pieces.length).toBeGreaterThanOrEqual(2)
		expect(result.keys.length).toBe(result.report.cutPlanes.length)
		expect(result.report.pieceCount).toBe(result.pieces.length)
		expect(result.report.measurements.originalExtentBuildFrame[0]).toBeCloseTo(300, 6)
		expect(result.report.measurements.assemblyClearancePerSideMm).toBeCloseTo(0.2, 9)
		expect(result.report.measurements.socketDiameterMm).toBeCloseTo(4.4, 9)
		expect(result.report.measurements.keyLengthMm).toBeCloseTo(4, 9)
		expect(result.report.measurements.reservedMm).toBeGreaterThan(4)
		expect(result.report.allowance.source).toBe('explicit')

		for (const piece of result.pieces) {
			expectPrintable(piece.mesh)
			expectPrintable(piece.printMesh)
			expect(piece.fitsBuildVolume).toBe(true)
			for (let axis = 0; axis < 3; axis++) {
				expect(piece.printBounds.min[axis]).toBeGreaterThanOrEqual(2 - 1e-6)
				expect(piece.printBounds.max[axis]).toBeLessThanOrEqual(198 + 1e-6)
			}
			// Print transform and its inverse round-trip an assembly vertex.
			const source = piece.mesh.vectors[0]!
			const print = piece.printTransform
			const printed =
				print.origin.map(
					(o, i) =>
						o + print.xAxis[i] * source[0] + print.yAxis[i] * source[1] + print.zAxis[i] * source[2]
				) ?? []
			const inverse = piece.inversePrintTransform
			const recovered = inverse.origin.map(
				(o, i) =>
					o +
					inverse.xAxis[i] * printed[0] +
					inverse.yAxis[i] * printed[1] +
					inverse.zAxis[i] * printed[2]
			)
			expect(recovered[0]).toBeCloseTo(source[0], 6)
			expect(recovered[1]).toBeCloseTo(source[1], 6)
			expect(recovered[2]).toBeCloseTo(source[2], 6)
			expect(piece.inverseAssemblyTransform).toEqual(piece.inversePrintTransform)
		}

		for (const key of result.keys) {
			expect(key.pinDiameterMm).toBeCloseTo(4, 9)
			expect(key.socketDiameterMm).toBeCloseTo(key.pinDiameterMm + 2 * 0.2, 9)
			expect(key.socketDepthMm).toBeGreaterThan(key.pinLengthMm)
			expect(key.glueReliefWidthMm).toBeCloseTo(0.4, 9)
			expect(key.glueReliefDepthMm).toBeCloseTo(0.8, 9)
			const male = result.pieces.find((piece) => piece.id === key.malePieceId)
			const female = result.pieces.find((piece) => piece.id === key.femalePieceId)
			expect(male).toBeDefined()
			expect(female).toBeDefined()
		}

		const bounds = combinedBounds(result.pieces.map((piece) => piece.mesh))
		expect(bounds.min[0]).toBeCloseTo(-150, 6)
		expect(bounds.max[0]).toBeCloseTo(150, 6)
		expect(bounds.min[1]).toBeCloseTo(-10, 6)
		expect(bounds.max[2]).toBeCloseTo(10, 6)
		const assembledVolume = result.pieces.reduce(
			(sum, piece) => sum + analyzeGeometry(piece.mesh, { diagnostics: 'silent' }).volume,
			0
		)
		// Only the clearance/glue void separates the reassembled volume from the source.
		expect(Math.abs(assembledVolume - before.volume)).toBeLessThan(100)
		// The source mesh is never mutated.
		expect(analyzeGeometry(part, { diagnostics: 'silent' }).faceCount).toBe(before.faceCount)
		expect(analyzeGeometry(part, { diagnostics: 'silent' }).volume).toBeCloseTo(before.volume, 6)
		expect(splitBuildVolume).toBe(splitToBuildVolume)
		expect(buildVolumeSplit).toBe(splitToBuildVolume)
	})

	it('reports part-frame measurements identically under a rotated build frame while print transforms differ', () => {
		const part = beam()
		const options = {
			buildVolumeMm: [200, 200, 200] as [number, number, number],
			diagnostics: 'silent' as const,
		}
		const upright = splitToBuildVolume(part, options)
		const rotatedFrame = frameBase({ z: [0, 1, 0], xHint: [1, 0, 0] })
		const rotated = splitToBuildVolume(part, { ...options, buildFrame: rotatedFrame })
		expect(rotated.ok).toBe(true)
		expect(rotated.report.buildFrame.zAxis).toEqual([0, 1, 0])
		expect(rotated.report.measurements.originalBoundsPartFrame).toEqual(
			upright.report.measurements.originalBoundsPartFrame
		)
		expect(rotated.report.measurements.originalExtentBuildFrame[0]).toBeCloseTo(300, 6)
		expect(rotated.pieces.length).toBe(upright.pieces.length)
		for (let i = 0; i < upright.pieces.length; i++) {
			expect(rotated.pieces[i]!.boundsPartFrame).toEqual(upright.pieces[i]!.boundsPartFrame)
			for (let axis = 0; axis < 3; axis++) {
				expect(rotated.pieces[i]!.boundsPartFrame.min[axis]).toBeCloseTo(
					upright.pieces[i]!.boundsPartFrame.min[axis],
					6
				)
			}
		}
		expect(rotated.pieces[0]!.printTransform.zAxis).not.toEqual(
			upright.pieces[0]!.printTransform.zAxis
		)
	})

	it('scopes calibration per evaluation and applies assembly clearance to sockets', () => {
		const record = createCalibrationRecord({
			printerId: 'bambu-a1',
			materialId: 'pla',
			process: 'fdm',
			orientation: 'vertical',
			featureClass: 'bore',
			fit: 'sliding',
			nominalGapMm: 0.3,
			correctionPerSideMm: 0.15,
		})
		const base = {
			buildVolumeMm: [200, 200, 200] as [number, number, number],
			printerId: 'bambu-a1',
			materialId: 'pla',
			process: 'fdm',
			orientation: 'vertical' as const,
			featureClass: 'bore' as const,
			fit: 'sliding' as const,
			diagnostics: 'silent' as const,
		}
		const calibrated = splitToBuildVolume(beam(), { ...base, calibrationRecords: [record] })
		expect(calibrated.report.allowance.source).toBe('calibration')
		expect(calibrated.report.allowance.perSideMm).toBeCloseTo(0.15, 9)
		expect(calibrated.report.measurements.socketDiameterMm).toBeCloseTo(4.3, 9)
		expect(calibrated.keys[0]!.clearancePerSideMm).toBeCloseTo(0.15, 9)

		const plain = splitToBuildVolume(beam(), base)
		expect(plain.report.allowance.source).toBe('none')
		expect(plain.report.allowance.perSideMm).toBe(0)
		expect(plain.report.measurements.socketDiameterMm).toBeCloseTo(4, 9)
	})

	it('reports blocking constraints and emits no partial pieces when protected regions block every cut', async () => {
		const part = beam()
		const protectedRegions = [
			{
				id: 'mating-surface',
				min: [-150, -10, -10] as [number, number, number],
				max: [150, 10, 10] as [number, number, number],
			},
		]
		const outcome = await withDiagnostics(() =>
			splitToBuildVolume(part, {
				buildVolumeMm: [200, 200, 200],
				protectedRegions,
				diagnostics: 'auto',
			})
		)
		const result = outcome.value
		expect(result.ok).toBe(false)
		expect(result.status).toBe('conflict')
		expect(result.pieces).toEqual([])
		expect(result.printMeshes).toEqual([])
		expect(result.meshes).toEqual([])
		expect(result.keys).toEqual([])
		expect(result.report.cutPlanes).toEqual([])
		const constraint = result.report.constraints.find((item) => item.kind === 'protected-region')
		expect(constraint).toBeDefined()
		expect(constraint?.regionId).toBe('mating-surface')
		expect(constraint?.axis).toBe('x')
		expect(result.report.obstructions).toEqual(result.report.constraints)
		expect(outcome.diagnostics.some((entry) => entry.code === 'build-split-conflict')).toBe(true)

		const silent = await withDiagnostics(() =>
			splitToBuildVolume(part, {
				buildVolumeMm: [200, 200, 200],
				protectedRegions,
				diagnostics: 'silent',
			})
		)
		expect(silent.value.ok).toBe(false)
		expect(silent.diagnostics.some((entry) => entry.code === 'build-split-conflict')).toBe(false)
	})

	it('revises the split when registration keys push a candidate piece outside the envelope, and rejects when maxPieces is exhausted', () => {
		const part = beam()
		const revised = splitToBuildVolume(part, {
			buildVolumeMm: [156, 40, 40],
			diagnostics: 'silent',
		})
		expect(revised.ok).toBe(true)
		expect(revised.status).toBe('split')
		expect(revised.report.revised).toBe(true)
		expect(revised.report.revisions).toBeGreaterThanOrEqual(1)
		expect(revised.report.revisionReasons.join(' ')).toContain('registration keys')
		expect(revised.pieces.length).toBe(3)
		for (const piece of revised.pieces) {
			expect(piece.fitsBuildVolume).toBe(true)
			for (let axis = 0; axis < 3; axis++)
				expect(piece.printBounds.max[axis]).toBeLessThanOrEqual(156 - 2 + 1e-6)
		}

		const rejected = splitToBuildVolume(part, {
			buildVolumeMm: [156, 40, 40],
			maxPieces: 2,
			diagnostics: 'silent',
		})
		expect(rejected.ok).toBe(false)
		expect(rejected.status).toBe('conflict')
		expect(rejected.pieces).toEqual([])
		expect(rejected.printMeshes).toEqual([])
		expect(rejected.keys).toEqual([])
		expect(rejected.report.constraints.some((item) => item.kind === 'max-pieces')).toBe(true)
	})

	it('skips empty Cartesian grid cells and splits a non-convex L-shaped solid across two axes', () => {
		const part = lShapedPrism()
		const before = analyzeGeometry(part, { diagnostics: 'silent' })
		expect(before.isWatertight).toBe(true)
		expect(before.isManifold).toBe(true)
		expect(before.isConsistentOrientation).toBe(true)
		expect(before.volume).toBeCloseTo(116000, 3)
		const result = splitToBuildVolume(part, {
			buildVolumeMm: [200, 200, 200],
			clearance: 0.2,
			diagnostics: 'silent',
		})
		expect(result.ok).toBe(true)
		expect(result.status).toBe('split')
		// A 2×2 grid would have four cells, but the L corner leaves one empty.
		expect(result.pieces).toHaveLength(3)
		expect(result.pieces.every((piece) => piece.mesh.faces.length > 0)).toBe(true)
		expect(result.report.cutPlanes).toHaveLength(2)
		expect(result.keys.length).toBeGreaterThanOrEqual(2)
		for (const piece of result.pieces) {
			const stats = analyzeGeometry(piece.mesh, { diagnostics: 'silent' })
			expect(stats.isWatertight).toBe(true)
			expect(stats.isManifold).toBe(true)
			expect(stats.isConsistentOrientation).toBe(true)
			expect(stats.signedVolume).toBeGreaterThan(0)
			expect(piece.fitsBuildVolume).toBe(true)
		}
		const bounds = combinedBounds(result.pieces.map((piece) => piece.mesh))
		expect(bounds.min[0]).toBeCloseTo(0, 6)
		expect(bounds.max[0]).toBeCloseTo(300, 6)
		expect(bounds.min[1]).toBeCloseTo(0, 6)
		expect(bounds.max[1]).toBeCloseTo(300, 6)
		expect(bounds.min[2]).toBeCloseTo(-5, 6)
		expect(bounds.max[2]).toBeCloseTo(5, 6)
	})

	it('rejects intersecting perpendicular keys before exporting any of the four cells', () => {
		const result = splitToBuildVolume(box({ radius: v3(10, 10, 5) }), {
			buildVolumeMm: [20, 20, 20],
			bedMarginMm: 2,
			clearance: 0.2,
			diagnostics: 'silent',
		})
		// The +x and +y sockets both contain (4, 4, 0) in the upper corner.
		expect(result.status).toBe('conflict')
		expect(result.ok).toBe(false)
		expect(result.report.constraints[0]).toMatchObject({
			kind: 'key-containment',
			pieceId: 'piece-4',
		})
		expect(result.report.constraints[0]?.message).toMatch(/cut-y-1.*cut-x-1/)
		expect(result.pieces).toEqual([])
		expect(result.meshes).toEqual([])
		expect(result.printMeshes).toEqual([])
		expect(result.keys).toEqual([])
		expect(result.report.keyPairs).toEqual([])
		expect(result.report.cutPlanes).toEqual([])
	})

	it('allows perpendicular sockets with room for both sweeps in a shared cell', () => {
		const result = splitToBuildVolume(box({ radius: v3(20, 20, 10) }), {
			buildVolumeMm: [32, 32, 32],
			bedMarginMm: 2,
			clearance: 0.2,
			diagnostics: 'silent',
		})
		expect(result.status).toBe('split')
		expect(result.pieces).toHaveLength(4)
		const sockets = result.keys.filter((key) => key.femalePieceId === 'piece-4')
		expect(sockets.map((key) => key.axis)).toEqual(['x', 'y'])
		const [x, y] = sockets
		expect(x!.locationBuildFrame[0] + x!.socketDepthMm).toBeLessThan(
			y!.locationBuildFrame[0] - y!.socketDiameterMm / 2 - y!.glueReliefWidthMm
		)
	})

	it('rejects cleanly when key/socket/glue geometry does not fit inside a thin cross-section', () => {
		const plate = box({ radius: v3(150, 150, 2) })
		const result = splitToBuildVolume(plate, {
			buildVolumeMm: [200, 200, 200],
			clearance: 0.2,
			diagnostics: 'silent',
		})
		expect(result.ok).toBe(false)
		expect(result.status).toBe('conflict')
		expect(result.pieces).toEqual([])
		expect(result.printMeshes).toEqual([])
		expect(result.keys).toEqual([])
		const constraint = result.report.constraints.find((item) => item.kind === 'key-containment')
		expect(constraint).toBeDefined()
		expect(constraint?.message).toMatch(/clearance/)
		expect(result.report.obstructions).toEqual(result.report.constraints)
	})

	it('centers keys inside a 6 mm cross-section so key geometry stays within the piece bounds', () => {
		const part = box({ radius: v3(150, 3, 3) })
		const result = splitToBuildVolume(part, {
			buildVolumeMm: [200, 200, 200],
			clearance: 0.2,
			diagnostics: 'silent',
		})
		expect(result.ok).toBe(true)
		expect(result.status).toBe('split')
		expect(result.pieces).toHaveLength(2)
		expect(result.keys).toHaveLength(1)
		for (const piece of result.pieces) {
			expect(piece.fitsBuildVolume).toBe(true)
			expect(piece.boundsBuildFrame.min[1]).toBeGreaterThanOrEqual(-3 - 1e-6)
			expect(piece.boundsBuildFrame.max[1]).toBeLessThanOrEqual(3 + 1e-6)
			expect(piece.boundsBuildFrame.min[2]).toBeGreaterThanOrEqual(-3 - 1e-6)
			expect(piece.boundsBuildFrame.max[2]).toBeLessThanOrEqual(3 + 1e-6)
			const stats = analyzeGeometry(piece.mesh, { diagnostics: 'silent' })
			expect(stats.isWatertight).toBe(true)
			expect(stats.signedVolume).toBeGreaterThan(0)
		}
	})

	it('rejects a rotated 6 mm slab when the key socket would cut through a broad face over its swept depth', () => {
		const slab = rotatedSlab(6)
		const before = analyzeGeometry(slab, { diagnostics: 'silent' })
		expect(before.isWatertight).toBe(true)
		expect(before.isManifold).toBe(true)
		expect(before.isConsistentOrientation).toBe(true)
		const result = splitToBuildVolume(slab, {
			buildVolumeMm: [200, 200, 400],
			clearance: 0.2,
			diagnostics: 'silent',
		})
		expect(result.ok).toBe(false)
		expect(result.status).toBe('conflict')
		expect(result.pieces).toEqual([])
		expect(result.printMeshes).toEqual([])
		expect(result.keys).toEqual([])
		const constraint = result.report.constraints.find((item) => item.kind === 'key-containment')
		expect(constraint).toBeDefined()
		expect(constraint?.message).toMatch(/swept extent/)
	})

	it('returns a clean cut-validation conflict instead of throwing for rotated-frame multi-cut cells', () => {
		const result = splitToBuildVolume(box({ radius: v3(25, 15, 10) }), {
			buildFrame: frameBase({ z: [2, 1, 1], xHint: [1, -2, 0] }),
			buildVolumeMm: [32, 32, 32],
			bedMarginMm: 2,
			clearance: 0.2,
			maxPieces: 64,
			diagnostics: 'silent',
		})
		expect(result.ok).toBe(false)
		expect(result.status).toBe('conflict')
		expect(result.pieces).toEqual([])
		expect(result.printMeshes).toEqual([])
		expect(result.keys).toEqual([])
		expect(result.report.constraints.some((item) => item.kind === 'cut-validation')).toBe(true)
	})

	it('reports every overlapping protected region that blocks cuts', () => {
		const result = splitToBuildVolume(beam(), {
			buildVolumeMm: [200, 200, 200],
			protectedRegions: [
				{ id: 'region-a', min: [-150, -10, -10], max: [150, 10, 10] },
				{ id: 'region-b', min: [-100, -5, -5], max: [100, 5, 5] },
			],
			diagnostics: 'silent',
		})
		expect(result.ok).toBe(false)
		expect(result.pieces).toEqual([])
		expect(result.printMeshes).toEqual([])
		const regionIds = result.report.constraints
			.filter((item) => item.kind === 'protected-region')
			.map((item) => item.regionId)
		expect(regionIds).toEqual(expect.arrayContaining(['region-a', 'region-b']))
	})

	it('returns a single oriented export when the part already fits, and rejects invalid options', () => {
		const fits = splitToBuildVolume(beam(100, 20, 20), {
			buildVolumeMm: [200, 200, 200],
			diagnostics: 'silent',
		})
		expect(fits.ok).toBe(true)
		expect(fits.status).toBe('fits')
		expect(fits.pieces).toHaveLength(1)
		expect(fits.keys).toEqual([])
		expect(fits.report.cutPlanes).toEqual([])
		expectPrintable(fits.pieces[0]!.printMesh)

		expect(() => splitToBuildVolume(beam(), { buildVolumeMm: [0, 200, 200] })).toThrow(/positive/)
		expect(() =>
			splitToBuildVolume(beam(), { buildVolumeMm: [200, 200, 200], bedMarginMm: 100 })
		).toThrow(/bed margin/)
		expect(() =>
			splitToBuildVolume(beam(), { buildVolumeMm: [200, 200, 200], keyDiameterMm: 0 })
		).toThrow(/keyDiameterMm/)
		expect(() =>
			splitToBuildVolume(beam(), { buildVolumeMm: [200, 200, 200], fit: 'bogus' as never })
		).toThrow()
	})
})
