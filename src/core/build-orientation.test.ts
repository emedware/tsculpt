import earcut from 'earcut'
import { describe, expect, it } from 'vitest'
import {
	analyzeBuildOrientation,
	buildOrientationAnalysis,
	compareBuildOrientations,
	generateBuildSupports,
	planBuildSupports,
	selfSupportingHole,
	selfSupportingHoleProfile,
} from './build-orientation'
import { withDiagnostics } from './diagnostics'
import { box } from './geometries'
import { analyzeGeometry } from './geometry-utils'
import { frameBase } from './local-coordinate-frames'
import { v3 } from './types/builders'
import { type AMesh, MeshBase } from './types/mesh'

function mergeMeshes(...meshes: AMesh[]): MeshBase {
	const vectors: ReturnType<typeof v3>[] = []
	const faces: [number, number, number][] = []
	for (const mesh of meshes) {
		const offset = vectors.length
		for (const vector of mesh.vectors) vectors.push(v3(vector[0], vector[1], vector[2]))
		for (const face of mesh.faces)
			faces.push([face[0] + offset, face[1] + offset, face[2] + offset])
	}
	return new MeshBase({ faces, vectors })
}

/**
 * Plate 20×20×10 with a 4×4 rectangular tunnel along X (hole in YZ cross
 * section from z=3..7, y=-2..2). Horizontal in the z-up build direction.
 */
function plateWithHorizontalHole(): MeshBase {
	const x0 = -10
	const x1 = 10
	const outer: [number, number][] = [
		[-10, 0],
		[10, 0],
		[10, 10],
		[-10, 10],
	]
	const hole: [number, number][] = [
		[-2, 3],
		[-2, 7],
		[2, 7],
		[2, 3],
	]
	const vectors: ReturnType<typeof v3>[] = []
	const add = (x: number, y: number, z: number) => {
		vectors.push(v3(x, y, z))
		return vectors.length - 1
	}
	const oL = outer.map(([y, z]) => add(x0, y, z))
	const oR = outer.map(([y, z]) => add(x1, y, z))
	const hL = hole.map(([y, z]) => add(x0, y, z))
	const hR = hole.map(([y, z]) => add(x1, y, z))
	const faces: [number, number, number][] = []
	for (let i = 0; i < 4; i++) {
		const j = (i + 1) % 4
		faces.push([oL[i]!, oL[j]!, oR[j]!], [oL[i]!, oR[j]!, oR[i]!])
		faces.push([hL[i]!, hL[j]!, hR[j]!], [hL[i]!, hR[j]!, hR[i]!])
	}
	const flat: number[] = []
	for (const [y, z] of outer) flat.push(y, z)
	for (const [y, z] of hole) flat.push(y, z)
	const tris = earcut(flat, [4])
	const cap = (left: number[], right: number[], flipRight: boolean) => {
		for (let i = 0; i < tris.length; i += 3) {
			const map = (index: number) => (index < 4 ? outer : hole)[index]!
			void map
			const ia = tris[i]!
			const ib = tris[i + 1]!
			const ic = tris[i + 2]!
			const va = (ia < 4 ? left[ia] : left[4 + (ia - 4)])!
			const vb = (ib < 4 ? left[ib] : left[4 + (ib - 4)])!
			const vc = (ic < 4 ? left[ic] : left[4 + (ic - 4)])!
			faces.push([va, vc, vb])
		}
		for (let i = 0; i < tris.length; i += 3) {
			const ia = tris[i]!
			const ib = tris[i + 1]!
			const ic = tris[i + 2]!
			const va = (ia < 4 ? right[ia] : right[4 + (ia - 4)])!
			const vb = (ib < 4 ? right[ib] : right[4 + (ib - 4)])!
			const vc = (ic < 4 ? right[ic] : right[4 + (ic - 4)])!
			faces.push(flipRight ? [va, vc, vb] : [va, vb, vc])
		}
	}
	cap([...oL, ...hL], [...oR, ...hR], false)
	return new MeshBase({ faces, vectors })
}

/** Bridge: deck spanning two pillars, supported at both ends. */
function bridgeFixture(): MeshBase {
	const deck = box({ radius: v3(10, 2, 1), center: v3(0, 0, 11) })
	const pillarA = box({ radius: v3(2, 2, 5), center: v3(-8, 0, 5) })
	const pillarB = box({ radius: v3(2, 2, 5), center: v3(8, 0, 5) })
	return mergeMeshes(deck, pillarA, pillarB)
}

/** Island: a floating block with no preceding contact plus a separate base block. */
function islandFixture(): MeshBase {
	const floating = box({ radius: v3(2, 2, 1), center: v3(0, 0, 11) })
	const base = box({ radius: v3(2, 2, 1), center: v3(20, 0, 1) })
	return mergeMeshes(floating, base)
}

/** Island touching the left or right bounding-box edge beside a grounded tower in the same layer. */
function edgeIslandFixture(side: 'left' | 'right'): MeshBase {
	const floating = box({ radius: v3(2, 5, 1), center: v3(side === 'left' ? -20 : 20, 0, 11) })
	const tower = box({ radius: v3(2, 5, 6.5), center: v3(side === 'left' ? 20 : -20, 0, 6.5) })
	return mergeMeshes(floating, tower)
}

/** Two stacked shelves overhanging the same XY cells at z = 10..12 and z = 20..22. */
function stackedShelfFixture(): MeshBase {
	const lowerPillar = box({ radius: v3(2, 2, 5), center: v3(0, 0, 5) })
	const lowerShelf = box({ radius: v3(10, 2, 1), center: v3(0, 0, 11) })
	const upperPillar = box({ radius: v3(2, 2, 4), center: v3(0, 0, 16) })
	const upperShelf = box({ radius: v3(10, 2, 1), center: v3(0, 0, 21) })
	return mergeMeshes(lowerPillar, lowerShelf, upperPillar, upperShelf)
}

/** Base and pillar with an overhanging shelf ending at x = 3 beside a vertical side face at x = 3. */
function protectedVerticalFaceFixture(): MeshBase {
	const pillar = box({ radius: v3(1, 5, 2.5), center: v3(-4, 0, 2.5) })
	const sideBlock = box({ radius: v3(1, 5, 2.5), center: v3(4, 0, 2.5) })
	const shelf = box({ radius: v3(4, 5, 1), center: v3(-1, 0, 6) })
	return mergeMeshes(pillar, sideBlock, shelf)
}

describe('build orientation analysis', () => {
	it('compares a plate with horizontal holes in two orientations and leaves the source unchanged', () => {
		const plate = plateWithHorizontalHole()
		const stats = analyzeGeometry(plate)
		expect(stats.isWatertight).toBe(true)
		expect(stats.signedVolume).toBeGreaterThan(0)
		const beforeFaces = JSON.stringify(plate.faces)
		const beforeVectors = JSON.stringify(plate.vectors)
		const report = analyzeBuildOrientation(plate, {
			orientations: [
				{ id: 'flat', buildDirection: [0, 0, 1] },
				{ id: 'edge', buildDirection: [1, 0, 0] },
			],
			maxCells: 600,
			diagnostics: 'silent',
		})
		expect(report.orientations.map((orientation) => orientation.id)).toEqual(['flat', 'edge'])
		const flat = report.orientations.find((orientation) => orientation.id === 'flat')!
		const edge = report.orientations.find((orientation) => orientation.id === 'edge')!
		expect(flat.bedContactAreaMm2).toBeCloseTo(400, 2)
		expect(edge.bedContactAreaMm2).toBeGreaterThan(0)
		expect(edge.bedContactAreaMm2).toBeLessThan(flat.bedContactAreaMm2)
		expect(flat.unsupportedSpans.length).toBeGreaterThan(0)
		expect(flat.bridgeSpans.length).toBeGreaterThan(0)
		expect(flat.overhangAreaMm2).toBeGreaterThan(0)
		expect(edge.unsupportedSpans).toHaveLength(0)
		expect(edge.bridgeSpans).toHaveLength(0)
		expect(edge.unsupportedIslands).toHaveLength(0)
		expect(edge.overhangAreaMm2).toBeLessThan(1e-6)
		expect(flat.support.required).toBe(true)
		expect(flat.support.columnCount).toBeGreaterThan(0)
		expect(edge.support.required).toBe(false)
		expect(JSON.stringify(plate.faces)).toBe(beforeFaces)
		expect(JSON.stringify(plate.vectors)).toBe(beforeVectors)
		expect(report.best).toBeDefined()
		expect(report.ranked.map((orientation) => orientation.rank)).toEqual(
			report.ranked.map((_, index) => index + 1)
		)
		expect(compareBuildOrientations).toBe(analyzeBuildOrientation)
		expect(buildOrientationAnalysis).toBe(analyzeBuildOrientation)
	})

	it('ranks by explicit weights and reports raw metrics separately', () => {
		const plate = plateWithHorizontalHole()
		const contactWeighted = analyzeBuildOrientation(plate, {
			orientations: [
				{ id: 'flat', buildDirection: [0, 0, 1] },
				{ id: 'edge', buildDirection: [1, 0, 0] },
			],
			weights: {
				bedContact: 100,
				overhang: 0,
				bridges: 0,
				unsupported: 0,
				islands: 0,
				matingFaces: 0,
				supports: 0,
			},
			maxCells: 600,
			diagnostics: 'silent',
		})
		expect(contactWeighted.bestOrientationId).toBe('flat')
		const flat = contactWeighted.orientations.find((orientation) => orientation.id === 'flat')!
		expect(flat.bedContactAreaMm2).toBeCloseTo(400, 2)
		expect(flat.overhangAreaMm2).toBeGreaterThan(0)
		const supportWeighted = analyzeBuildOrientation(plate, {
			orientations: [
				{ id: 'flat', buildDirection: [0, 0, 1] },
				{ id: 'edge', buildDirection: [1, 0, 0] },
			],
			weights: {
				bedContact: 0,
				overhang: 0,
				bridges: 0,
				unsupported: 0,
				islands: 0,
				matingFaces: 0,
				supports: 100,
			},
			maxCells: 600,
			diagnostics: 'silent',
		})
		expect(supportWeighted.bestOrientationId).toBe('edge')
	})

	it('distinguishes a bridge span with two supported ends from an unsupported island', () => {
		const orientations = [{ id: 'up', buildDirection: [0, 0, 1] as [number, number, number] }]
		const bridgeReport = analyzeBuildOrientation(bridgeFixture(), {
			orientations,
			maxCells: 600,
			diagnostics: 'silent',
		})
		const bridge = bridgeReport.orientations[0]!
		expect(bridge.bridgeSpans.length).toBeGreaterThan(0)
		expect(bridge.unsupportedIslands).toHaveLength(0)
		expect(bridge.unsupportedSpans.length).toBeGreaterThan(0)
		expect(bridge.bridgeSpans[0]?.kind).toBe('bridge')
		expect(bridge.bridgeSpans[0]?.supportedEnds).toBe(2)
		expect(bridge.bridgeSpans[0]?.spanMm).toBeGreaterThan(0)
		expect(bridge.bridgeAreaMm2).toBeGreaterThan(0)

		const islandReport = analyzeBuildOrientation(islandFixture(), {
			orientations,
			maxCells: 600,
			diagnostics: 'silent',
		})
		const island = islandReport.orientations[0]!
		expect(island.bridgeSpans).toHaveLength(0)
		expect(island.unsupportedIslands.length).toBeGreaterThan(0)
		expect(island.unsupportedIslands[0]?.kind).toBe('island')
		expect(island.unsupportedIslands[0]?.supportedEnds).toBe(0)
		expect(island.unsupportedIslands[0]?.areaMm2).toBeGreaterThan(0)
		expect(island.unsupportedIslandAreaMm2).toBeGreaterThan(0)
	})

	it('keeps edge-touching unsupported regions classified as islands rather than inventing supported ends', () => {
		const orientations = [{ id: 'up', buildDirection: [0, 0, 1] as [number, number, number] }]
		for (const side of ['left', 'right'] as const) {
			const report = analyzeBuildOrientation(edgeIslandFixture(side), {
				orientations,
				maxCells: 600,
				diagnostics: 'silent',
			})
			const orientation = report.orientations[0]!
			expect(orientation.bridgeSpans, `${side} edge`).toHaveLength(0)
			expect(orientation.unsupportedIslands, `${side} edge`).toHaveLength(1)
			expect(orientation.unsupportedSpans, `${side} edge`).toHaveLength(1)
			expect(orientation.unsupportedIslands[0]?.kind, `${side} edge`).toBe('island')
			expect(orientation.unsupportedIslands[0]?.supportedEnds, `${side} edge`).toBe(0)
			expect(orientation.unsupportedAreaMm2, `${side} edge`).toBeGreaterThan(0)
		}
	})

	it('plans support columns at every stacked overhang layer in the same XY cells', () => {
		const orientations = [{ id: 'up', buildDirection: [0, 0, 1] as [number, number, number] }]
		const fixture = stackedShelfFixture()
		const analysis = analyzeBuildOrientation(fixture, {
			orientations,
			maxCells: 600,
			diagnostics: 'silent',
		})
		const orientation = analysis.orientations[0]!
		expect(orientation.unsupportedAreaMm2).toBeGreaterThan(0)
		expect(orientation.support.required).toBe(true)
		const result = generateBuildSupports(fixture, {
			orientations,
			orientation: 'up',
			maxCells: 600,
			diagnostics: 'silent',
		})
		expect(result.ok).toBe(true)
		expect(result.supports.length).toBeGreaterThan(0)
		const maxZ = Math.max(...result.supports.map((body) => body.zMaxMm))
		expect(maxZ).toBeGreaterThan(19.5)
		const totalVolume = result.supports.reduce((sum, body) => sum + body.volumeMm3, 0)
		expect(totalVolume).toBeCloseTo(orientation.support.volumeMm3, 3)
		for (const body of result.supports) {
			const stats = analyzeGeometry(body.mesh)
			expect(stats.isWatertight).toBe(true)
			expect(stats.signedVolume).toBeGreaterThan(0)
		}
	})

	it('uses the inset support bounds when checking a protected vertical fit face', () => {
		const fixture = protectedVerticalFaceFixture()
		const orientations = [{ id: 'up', buildDirection: [0, 0, 1] as [number, number, number] }]
		const matingFaces = [
			{
				id: 'side-face',
				normal: [-1, 0, 0] as [number, number, number],
				point: [3, 0, 2.5] as [number, number, number],
			},
		]
		const clear = generateBuildSupports(fixture, {
			orientations,
			orientation: 'up',
			matingFaces,
			resolutionMm: 2,
			support: { columnInsetMm: 0.5, conflictClearanceMm: 0 },
			diagnostics: 'silent',
		})
		expect(clear.ok).toBe(true)
		expect(clear.status).toBe('ok')
		expect(clear.conflicts).toHaveLength(0)
		expect(clear.supports.length).toBeGreaterThan(0)
		expect(clear.report.matingFaces.find((face) => face.id === 'side-face')?.resolved).toBe(true)
		expect(clear.report.matingFaces.find((face) => face.id === 'side-face')?.affected).toBe(false)
		const maxX = Math.max(...clear.supports.flatMap((body) => body.mesh.vectors.map((v) => v[0])))
		expect(maxX).toBeLessThanOrEqual(2.5 + 1e-6)

		const tight = generateBuildSupports(fixture, {
			orientations,
			orientation: 'up',
			matingFaces,
			resolutionMm: 2,
			support: { columnInsetMm: 0, conflictClearanceMm: 0 },
			diagnostics: 'silent',
		})
		expect(tight.ok).toBe(false)
		expect(tight.status).toBe('conflict')
		expect(tight.conflicts[0]?.fitFaceId).toBe('side-face')
	})

	it('reports part-frame support bounds from every transformed bounding corner under a rotated frame', () => {
		const angle = Math.PI / 4
		const frame = frameBase({
			z: [Math.sin(angle), 0, Math.cos(angle)],
			xHint: [Math.cos(angle), 0, -Math.sin(angle)],
		})
		const orientations = [{ id: 'tilt', frame }]
		const result = generateBuildSupports(bridgeFixture(), {
			orientations,
			orientation: 'tilt',
			maxCells: 600,
			diagnostics: 'silent',
		})
		expect(result.ok).toBe(true)
		expect(result.supports.length).toBeGreaterThan(0)
		const inverse = frame.inverse()
		for (const body of result.supports) {
			const min: [number, number, number] = [
				Number.POSITIVE_INFINITY,
				Number.POSITIVE_INFINITY,
				Number.POSITIVE_INFINITY,
			]
			const max: [number, number, number] = [
				Number.NEGATIVE_INFINITY,
				Number.NEGATIVE_INFINITY,
				Number.NEGATIVE_INFINITY,
			]
			for (const vertex of body.mesh.vectors) {
				const point = inverse.point(vertex)
				for (let axis = 0; axis < 3; axis++) {
					min[axis] = Math.min(min[axis], point[axis]!)
					max[axis] = Math.max(max[axis], point[axis]!)
				}
			}
			for (let axis = 0; axis < 3; axis++) {
				expect(body.boundsPartFrame.min[axis]).toBeCloseTo(min[axis], 5)
				expect(body.boundsPartFrame.max[axis]).toBeCloseTo(max[axis], 5)
				expect(max[axis] - min[axis]).toBeGreaterThan(0)
			}
		}
	})

	it('flags a protected fit surface conflict before adding support geometry', async () => {
		const plate = plateWithHorizontalHole()
		const orientations = [
			{ id: 'flat', buildDirection: [0, 0, 1] as [number, number, number] },
			{ id: 'edge', buildDirection: [1, 0, 0] as [number, number, number] },
		]
		const matingFaces = [
			{
				id: 'bore-top',
				normal: [0, 0, -1] as [number, number, number],
				point: [0, 0, 7] as [number, number, number],
			},
		]
		const analysisOutcome = await withDiagnostics(() =>
			analyzeBuildOrientation(plate, {
				orientations,
				matingFaces,
				maxCells: 600,
				diagnostics: 'warn',
			})
		)
		const report = analysisOutcome.value
		expect(report.status).toBe('conflict')
		expect(report.ok).toBe(false)
		const flat = report.orientations.find((orientation) => orientation.id === 'flat')!
		const edge = report.orientations.find((orientation) => orientation.id === 'edge')!
		expect(flat.conflicts).toHaveLength(1)
		expect(flat.affectedMatingFaces.map((face) => face.id)).toEqual(['bore-top'])
		expect(flat.affectedMatingFaces[0]?.reasons).toContain('support-conflict')
		expect(edge.conflicts).toHaveLength(0)
		expect(edge.affectedMatingFaces).toHaveLength(0)
		expect(
			analysisOutcome.diagnostics.some(
				(entry) => entry.code === 'build-orientation-support-conflict'
			)
		).toBe(true)

		const conflictOutcome = await withDiagnostics(() =>
			generateBuildSupports(plate, {
				orientations,
				orientation: 'flat',
				matingFaces,
				maxCells: 600,
				diagnostics: 'warn',
			})
		)
		const blocked = conflictOutcome.value
		expect(blocked.ok).toBe(false)
		expect(blocked.status).toBe('conflict')
		expect(blocked.conflicts).toHaveLength(1)
		expect(blocked.conflicts[0]?.fitFaceId).toBe('bore-top')
		expect(blocked.supports).toHaveLength(0)
		expect(blocked.bodies).toHaveLength(0)
		expect(blocked.supportMeshes).toHaveLength(0)
		expect(blocked.message).toContain('before adding geometry')
		expect(
			conflictOutcome.diagnostics.some(
				(entry) => entry.code === 'build-orientation-support-conflict'
			)
		).toBe(true)
		expect(() =>
			generateBuildSupports(plate, {
				orientations,
				orientation: 'flat',
				matingFaces,
				throwOnConflict: true,
				maxCells: 600,
				diagnostics: 'silent',
			})
		).toThrow(/protected fit surface/)

		const clear = generateBuildSupports(plate, {
			orientations,
			orientation: 'flat',
			maxCells: 600,
			diagnostics: 'silent',
		})
		expect(clear.ok).toBe(true)
		expect(clear.status).toBe('ok')
		expect(clear.sourceMeshUnchanged).toBe(true)
		expect(clear.supports.length).toBeGreaterThan(0)
		expect(clear.bodies).toBe(clear.supports)
		expect(clear.supportMeshes).toHaveLength(clear.supports.length)
		for (const body of clear.supports) {
			expect(body.detachable).toBe(true)
			expect(body.volumeMm3).toBeGreaterThan(0)
			const stats = analyzeGeometry(body.mesh)
			expect(stats.isWatertight).toBe(true)
			expect(stats.isManifold).toBe(true)
			expect(stats.isConsistentOrientation).toBe(true)
			expect(stats.signedVolume).toBeGreaterThan(0)
		}
		expect(planBuildSupports).toBe(generateBuildSupports)

		const edgeSupports = generateBuildSupports(plate, {
			orientations,
			orientation: 'edge',
			maxCells: 600,
			diagnostics: 'silent',
		})
		expect(edgeSupports.ok).toBe(true)
		expect(edgeSupports.supports).toHaveLength(0)
	})

	it('reports measurements in the part frame under a rotated build frame without leaking state', () => {
		const plate = plateWithHorizontalHole()
		const frame = frameBase({ origin: [5, -3, 2], z: [0, 0, 1], xHint: [1, 1, 0] })
		const rotatedMesh = frame.place(plate)
		const orientations = [{ id: 'flat', buildDirection: [0, 0, 1] as [number, number, number] }]
		const base = analyzeBuildOrientation(plate, {
			orientations,
			maxCells: 600,
			diagnostics: 'silent',
		})
		const rotated = analyzeBuildOrientation(rotatedMesh, {
			orientations,
			partFrame: frame,
			maxCells: 600,
			diagnostics: 'silent',
		})
		const baseOrientation = base.orientations[0]!
		const rotatedOrientation = rotated.orientations[0]!
		expect(rotatedOrientation.bedContactAreaMm2).toBeCloseTo(baseOrientation.bedContactAreaMm2, 1)
		expect(rotatedOrientation.bridgeSpans.length).toBe(baseOrientation.bridgeSpans.length)
		expect(rotatedOrientation.overhangAreaMm2).toBeCloseTo(baseOrientation.overhangAreaMm2, 1)
		for (let i = 0; i < baseOrientation.bridgeSpans.length; i++) {
			const a = baseOrientation.bridgeSpans[i]!
			const b = rotatedOrientation.bridgeSpans[i]!
			for (let axis = 0; axis < 3; axis++) {
				expect(b.location[axis]).toBeCloseTo(a.location[axis]!, 1)
			}
			expect(b.spanMm).toBeCloseTo(a.spanMm, 1)
		}
		expect(rotatedOrientation.support.volumeMm3).toBeCloseTo(baseOrientation.support.volumeMm3, 0)
		// A later evaluation with different weights/frames does not alter earlier reports.
		const snapshot = JSON.stringify(rotatedOrientation.support)
		analyzeBuildOrientation(plate, {
			orientations: [{ id: 'other', buildDirection: [0, 1, 0] }],
			weights: {
				bedContact: 99,
				overhang: 99,
				bridges: 99,
				unsupported: 99,
				islands: 99,
				matingFaces: 99,
				supports: 99,
			},
			maxCells: 300,
			diagnostics: 'silent',
		})
		expect(JSON.stringify(rotatedOrientation.support)).toBe(snapshot)
	})

	it('generates self-supporting hole profiles as separate contours', () => {
		const profile = selfSupportingHoleProfile({ diameter: 10 })
		expect(profile.length).toBe(1)
		const ring = profile[0]!.polygon!.array
		const minY = Math.min(...ring.map((p) => p.y))
		const maxY = Math.max(...ring.map((p) => p.y))
		expect(minY).toBeCloseTo(-5, 1)
		expect(maxY).toBeGreaterThan(5)
		expect(maxY).toBeCloseTo(5 * Math.SQRT2, 1)
		expect(ring.length).toBeGreaterThan(10)
		expect(selfSupportingHole).toBe(selfSupportingHoleProfile)
		expect(selfSupportingHoleProfile(8).length).toBe(1)
		const diamond = selfSupportingHoleProfile({ diameter: 10, kind: 'diamond' })
		expect(diamond[0]!.polygon!.array.length).toBe(4)
		expect(() => selfSupportingHoleProfile({ diameter: 0 })).toThrow(/diameter/)
		expect(() => selfSupportingHoleProfile({ kind: 'bad' as 'diamond' })).toThrow(/kind/)
		expect(() => selfSupportingHoleProfile({ overhangAngleDeg: 0 })).toThrow(/overhangAngleDeg/)
	})

	it('throws descriptive errors for malformed options and unresolved inputs', () => {
		const plate = plateWithHorizontalHole()
		expect(() =>
			analyzeBuildOrientation(plate, { orientations: [], diagnostics: 'silent' })
		).toThrow(/non-empty/)
		expect(() =>
			analyzeBuildOrientation(plate, {
				orientations: [
					{ id: 'dup', buildDirection: [0, 0, 1] },
					{ id: 'dup', buildDirection: [0, 1, 0] },
				],
				diagnostics: 'silent',
			})
		).toThrow(/duplicate/)
		expect(() =>
			analyzeBuildOrientation(plate, {
				matingFaces: [{ id: 'bad' }],
				diagnostics: 'silent',
			})
		).toThrow(/must supply faces or a planar normal and point/)
		expect(() =>
			analyzeBuildOrientation(plate, {
				matingFaces: [{ id: 'bad', faces: [9999] }],
				diagnostics: 'silent',
			})
		).not.toThrow()
		expect(() => analyzeBuildOrientation({ faces: [], vectors: [] } as unknown as AMesh)).toThrow()
		expect(() =>
			generateBuildSupports(plate, {
				orientations: [{ id: 'flat', buildDirection: [0, 0, 1] }],
				orientation: 'missing',
				diagnostics: 'silent',
			})
		).toThrow(/unknown orientation/)
	})
})
