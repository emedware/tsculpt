import { describe, expect, it } from 'vitest'
import { analyzeGeometry } from './geometry-utils'
import { box as boxBase } from './geometries'
import { localMeshEditBase } from './local-mesh-edits'
import { nameSelectionBase, resolveSelectionBase } from './persistent-selection'
import { planarFaceBase } from './planar-face'
import { box as publicBox, localMeshEdit as publicLocalMeshEdit } from './public'
import { getMeshSelectionMetadata } from './selection-metadata'
import { sewSurfacesBase } from './surface-sewing'
import { v3 } from './types/builders'
import { Vector3 } from './types/bunches'
import { type AMesh, MeshBase } from './types/mesh'

const CELL_WIDTH = 12
const CELL_DEPTH = 12
const THICKNESS = 4
const SEGMENTS = 12
const DEFAULT_RADIUS = 2

function polygonArea(radius: number, segments: number): number {
	return 0.5 * segments * radius * radius * Math.sin((2 * Math.PI) / segments)
}

function circlePoints(
	cx: number,
	cy: number,
	z: number,
	radius: number,
	segments: number
): [number, number, number][] {
	return Array.from({ length: segments }, (_, i) => {
		const angle = (2 * Math.PI * i) / segments
		return [cx + radius * Math.cos(angle), cy + radius * Math.sin(angle), z]
	})
}

function buildWall(
	cx: number,
	cy: number,
	zTop: number,
	zBot: number,
	radius: number,
	segments: number
): MeshBase {
	const vectors: Vector3[] = []
	const faces: [number, number, number][] = []
	const top: number[] = []
	const bottom: number[] = []
	for (let i = 0; i < segments; i++) {
		const angle = (2 * Math.PI * i) / segments
		const x = cx + radius * Math.cos(angle)
		const y = cy + radius * Math.sin(angle)
		top.push(vectors.length)
		vectors.push(new Vector3(x, y, zTop))
		bottom.push(vectors.length)
		vectors.push(new Vector3(x, y, zBot))
	}
	for (let i = 0; i < segments; i++) {
		const j = (i + 1) % segments
		// Inward radial normals (the wall of a through pocket in a solid).
		faces.push([top[i], top[j], bottom[j]])
		faces.push([top[i], bottom[j], bottom[i]])
	}
	return MeshBase.preservingTopology(faces, vectors)
}

async function tilePatch(cx: number, radius: number, segments = SEGMENTS): Promise<MeshBase> {
	const x0 = cx - CELL_WIDTH / 2
	const x1 = cx + CELL_WIDTH / 2
	const y0 = -CELL_DEPTH / 2
	const y1 = CELL_DEPTH / 2
	const zTop = THICKNESS / 2
	const zBot = -THICKNESS / 2
	const top = await planarFaceBase({
		outer: [v3(x0, y0, zTop), v3(x1, y0, zTop), v3(x1, y1, zTop), v3(x0, y1, zTop)],
		holes: [circlePoints(cx, 0, zTop, radius, segments)],
		normal: v3(0, 0, 1),
	})
	const bottom = await planarFaceBase({
		outer: [v3(x0, y0, zBot), v3(x0, y1, zBot), v3(x1, y1, zBot), v3(x1, y0, zBot)],
		holes: [circlePoints(cx, 0, zBot, radius, segments)],
		normal: v3(0, 0, -1),
	})
	const wall = buildWall(cx, 0, zTop, zBot, radius, segments)
	const { mesh, report } = sewSurfacesBase([top, bottom, wall], { tolerance: 1e-6 })
	expect(report.overlaps).toEqual([])
	expect(report.ambiguous).toEqual([])
	return mesh
}

function tileCenter(tileIndex: number, tileCount: number): number {
	return (tileIndex - (tileCount - 1) / 2) * CELL_WIDTH
}

async function buildPlate(radii: readonly number[]): Promise<MeshBase> {
	const tileCount = radii.length
	const totalWidth = tileCount * CELL_WIDTH
	const left = -totalWidth / 2
	const right = totalWidth / 2
	const y0 = -CELL_DEPTH / 2
	const y1 = CELL_DEPTH / 2
	const zTop = THICKNESS / 2
	const zBot = -THICKNESS / 2
	const panels: MeshBase[] = []
	for (let i = 0; i < tileCount; i++) {
		const cx = tileCenter(i, tileCount)
		const x0 = cx - CELL_WIDTH / 2
		const x1 = cx + CELL_WIDTH / 2
		panels.push(await tilePatch(cx, radii[i]))
		// Outer side panels split per tile so their seam edges match the top/bottom tiles.
		panels.push(
			await planarFaceBase({
				outer: [v3(x0, y0, zBot), v3(x1, y0, zBot), v3(x1, y0, zTop), v3(x0, y0, zTop)],
				normal: v3(0, -1, 0),
			})
		)
		panels.push(
			await planarFaceBase({
				outer: [v3(x1, y1, zBot), v3(x0, y1, zBot), v3(x0, y1, zTop), v3(x1, y1, zTop)],
				normal: v3(0, 1, 0),
			})
		)
	}
	panels.push(
		await planarFaceBase({
			outer: [v3(left, y1, zBot), v3(left, y0, zBot), v3(left, y0, zTop), v3(left, y1, zTop)],
			normal: v3(-1, 0, 0),
		})
	)
	panels.push(
		await planarFaceBase({
			outer: [v3(right, y0, zBot), v3(right, y1, zBot), v3(right, y1, zTop), v3(right, y0, zTop)],
			normal: v3(1, 0, 0),
		})
	)
	const { mesh, report } = sewSurfacesBase(panels, { tolerance: 1e-6 })
	expect(report.ok, `plate sew failed: ${JSON.stringify(report.gaps)}`).toBe(true)
	expect(report.unmatchedEdges).toBe(0)
	return mesh
}

function tilePredicate(tileIndex: number, tileCount: number) {
	const cx = tileCenter(tileIndex, tileCount)
	const x0 = cx - CELL_WIDTH / 2
	const x1 = cx + CELL_WIDTH / 2
	const y0 = -CELL_DEPTH / 2
	const y1 = CELL_DEPTH / 2
	const eps = 1e-6
	return (face: { centroid: readonly [number, number, number] }) =>
		face.centroid[0] > x0 + eps &&
		face.centroid[0] < x1 - eps &&
		face.centroid[1] > y0 + eps &&
		face.centroid[1] < y1 - eps
}

function selectTile(mesh: AMesh, tileIndex: number, tileCount: number, name: string) {
	return nameSelectionBase(mesh, name, {
		kind: 'face',
		predicate: tilePredicate(tileIndex, tileCount),
	})
}

function coordinateKey(v: readonly number[]): string {
	return `${v[0].toFixed(6)},${v[1].toFixed(6)},${v[2].toFixed(6)}`
}

function coordinateSet(mesh: AMesh): Set<string> {
	return new Set(mesh.vectors.map((v) => coordinateKey([v[0], v[1], v[2]])))
}

function faceCoordinateKey(mesh: AMesh, faceIndex: number): string {
	return [...mesh.faces[faceIndex]]
		.map((vi) => coordinateKey([mesh.vectors[vi][0], mesh.vectors[vi][1], mesh.vectors[vi][2]]))
		.sort()
		.join('|')
}

function reverseFaces(mesh: AMesh): MeshBase {
	return MeshBase.preservingTopology(
		mesh.faces.map(([a, b, c]) => [a, c, b] as [number, number, number]),
		mesh.vectors.map((v) => new Vector3(v[0], v[1], v[2]))
	)
}

function combineMeshes(...meshes: AMesh[]): MeshBase {
	const vectors: Vector3[] = []
	const faces: [number, number, number][] = []
	for (const mesh of meshes) {
		const offset = vectors.length
		for (const v of mesh.vectors) vectors.push(new Vector3(v[0], v[1], v[2]))
		for (const face of mesh.faces)
			faces.push([face[0] + offset, face[1] + offset, face[2] + offset])
	}
	return MeshBase.preservingTopology(faces, vectors)
}

function reverseFaceRange(mesh: AMesh, start: number, end: number): MeshBase {
	return MeshBase.preservingTopology(
		mesh.faces.map((face, index) =>
			index >= start && index < end
				? ([face[0], face[2], face[1]] as [number, number, number])
				: ([face[0], face[1], face[2]] as [number, number, number])
		),
		mesh.vectors.map((v) => new Vector3(v[0], v[1], v[2]))
	)
}

function expectedVolume(radii: readonly number[]): number {
	const width = radii.length * CELL_WIDTH
	return (
		width * CELL_DEPTH * THICKNESS -
		radii.reduce((sum, radius) => sum + polygonArea(radius, SEGMENTS) * THICKNESS, 0)
	)
}

describe('local mesh edits', () => {
	it('rebuilds one pocket in a plate with remote repeated features and matches full regeneration', async () => {
		const radii = [DEFAULT_RADIUS, DEFAULT_RADIUS, DEFAULT_RADIUS]
		const host = await buildPlate(radii)
		const hostStats = analyzeGeometry(host)
		expect(hostStats.printability).toBe('printable')
		const tileCount = radii.length
		const editedIndex = 0
		const remoteIndex = 2
		const editedSelection = selectTile(host, editedIndex, tileCount, 'edited pocket')
		const remoteSelection = selectTile(host, remoteIndex, tileCount, 'remote pocket')
		const remoteBefore = resolveSelectionBase(host, remoteSelection)
		expect(remoteBefore.status).toBe('resolved')
		const remoteFacesBefore = [...remoteBefore.faces].sort((a, b) => a - b)

		const newRadius = 3.5
		const result = await localMeshEditBase({
			host,
			dependencies: editedSelection,
			edit: async () => await tilePatch(tileCenter(editedIndex, tileCount), newRadius),
		})
		expect(result.report.ok, result.report.message).toBe(true)
		expect(result.report.status).toBe('applied')
		expect(result.report.scope).toBe('local')
		expect(result.report.expansions).toBe(0)
		expect(result.report.fallback).toBeNull()
		expect(result.report.dirtyFaceCount).toBeGreaterThan(0)
		expect(result.report.preservedFaces).toBe(host.faces.length - result.report.dirtyFaceCount)
		expect(result.report.preservedSelections).toBe(2)
		expect(result.mesh).toBeDefined()
		const output = result.mesh as MeshBase

		const stats = analyzeGeometry(output)
		expect(stats.boundaryEdges).toBe(0)
		expect(stats.nonManifoldEdges).toBe(0)
		expect(stats.isConsistentOrientation).toBe(true)
		expect(stats.printability).toBe('printable')

		const regeneratedRadii = [...radii]
		regeneratedRadii[editedIndex] = newRadius
		const full = await buildPlate(regeneratedRadii)
		const fullStats = analyzeGeometry(full)
		expect(stats.volume).toBeCloseTo(fullStats.volume, 6)
		expect(stats.volume).toBeCloseTo(expectedVolume(regeneratedRadii), 5)
		expect(stats.surfaceArea).toBeCloseTo(fullStats.surfaceArea, 5)
		expect(output.faces.length).toBe(full.faces.length)
		expect(output.vectors.length).toBe(full.vectors.length)

		// Remote vertices and faces are untouched: every vertex referenced by
		// preserved faces survives and the remote handle still resolves.
		const outputKeys = coordinateSet(output)
		const dirtyFaces = new Set(result.report.dirtyFaces)
		const preservedVertices = new Set<number>()
		for (let faceIndex = 0; faceIndex < host.faces.length; faceIndex++) {
			if (dirtyFaces.has(faceIndex)) continue
			for (const vertex of host.faces[faceIndex]) preservedVertices.add(vertex)
		}
		for (const vertexIndex of preservedVertices) {
			const vertex = host.vectors[vertexIndex]
			expect(outputKeys.has(coordinateKey([vertex[0], vertex[1], vertex[2]]))).toBe(true)
		}
		const remoteAfter = resolveSelectionBase(output, remoteSelection)
		expect(remoteAfter.status).toBe('resolved')
		expect(remoteAfter.faces.length).toBe(remoteFacesBefore.length)
		const remoteAfterKeys = new Set(
			remoteAfter.faces.map((faceIndex) => faceCoordinateKey(output, faceIndex))
		)
		const remoteBeforeKeys = new Set(
			remoteFacesBefore.map((faceIndex) => faceCoordinateKey(host, faceIndex))
		)
		expect(remoteAfterKeys).toEqual(remoteBeforeKeys)

		// The edited handle is not required to survive because its selected
		// faces were replaced; resolution reports a valid diagnostic either way.
		const editedAfter = resolveSelectionBase(output, editedSelection)
		expect(['resolved', 'lost', 'ambiguous']).toContain(editedAfter.status)
	})

	it('expands the dirty region through adjacency when an edit crosses the original boundary', async () => {
		const radii = [DEFAULT_RADIUS, DEFAULT_RADIUS, DEFAULT_RADIUS]
		const host = await buildPlate(radii)
		const selection = selectTile(host, 0, radii.length, 'edited pocket')
		const seedFaces = resolveSelectionBase(host, selection).faces.length
		let calls = 0
		const result = await localMeshEditBase({
			host,
			dependencies: selection,
			edit: async (context) => {
				calls++
				if (context.expansions === 0) {
					// Shift the replacement patch so it no longer matches the locked
					// outer rectangle: the edit crossed the original dirty boundary.
					return (await tilePatch(tileCenter(0, radii.length), DEFAULT_RADIUS)).translate(
						v3(0.25, 0, 0)
					)
				}
				// Once expanded, returning the locked expanded patch unchanged
				// preserves the new boundary and commits the edit.
				return context.patch
			},
		})
		expect(result.report.ok, result.report.message).toBe(true)
		expect(result.report.status).toBe('applied')
		expect(result.report.scope).toBe('expanded')
		expect(result.report.expanded).toBe(true)
		expect(result.report.expansions).toBeGreaterThanOrEqual(1)
		expect(calls).toBe(result.report.expansions + 1)
		expect(result.report.dirtyFaceCount).toBeGreaterThan(seedFaces)
		expect(analyzeGeometry(result.mesh as MeshBase).printability).toBe('printable')
	})

	it('falls back to an explicit validated rebuild when the boundary cannot be preserved', async () => {
		const radii = [DEFAULT_RADIUS, DEFAULT_RADIUS, DEFAULT_RADIUS]
		const host = await buildPlate(radii)
		const selection = selectTile(host, 0, radii.length, 'edited pocket')
		let rebuildReason = ''
		let rebuildCalls = 0
		const newRadius = 3
		const result = await localMeshEditBase({
			host,
			dependencies: selection,
			edit: async () =>
				(await tilePatch(tileCenter(0, radii.length), newRadius)).translate(v3(0.5, 0, 0)),
			rebuild: async ({ reason }) => {
				rebuildCalls++
				rebuildReason = reason
				return await buildPlate([newRadius, DEFAULT_RADIUS, DEFAULT_RADIUS])
			},
		})
		expect(result.report.ok, result.report.message).toBe(true)
		expect(result.report.status).toBe('rebuilt')
		expect(result.report.scope).toBe('full-mesh')
		expect(result.report.fallback?.scope).toBe('validated-rebuild')
		expect(result.report.fallback?.reason).toMatch(/crossed|boundary|locality/)
		expect(rebuildCalls).toBe(1)
		expect(rebuildReason.length).toBeGreaterThan(0)
		const stats = analyzeGeometry(result.mesh as MeshBase)
		expect(stats.printability).toBe('printable')
		expect(stats.volume).toBeCloseTo(expectedVolume([newRadius, DEFAULT_RADIUS, DEFAULT_RADIUS]), 5)
	})

	it('reports fallback scope when dependencies cannot prove locality', async () => {
		const source = boxBase({ radius: v3(10, 10, 2) })
		const sourceVertex = nameSelectionBase(source, 'corner', {
			kind: 'vertex',
			index: 0,
		})
		const small = boxBase({ radius: v3(1, 1, 1) })
		const lost = resolveSelectionBase(small, sourceVertex)
		expect(lost.status).toBe('lost')

		let reasonSeen = ''
		const result = await publicLocalMeshEdit({
			host: small,
			dependencies: sourceVertex,
			edit: ({ host: current }) => current,
			rebuild: ({ reason }) => {
				reasonSeen = reason
				return boxBase({ radius: v3(1, 1, 1) })
			},
		}).compute()
		expect(result.report.ok, result.report.message).toBe(true)
		expect(result.report.status).toBe('rebuilt')
		expect(result.report.fallback?.scope).toBe('validated-rebuild')
		expect(result.report.fallback?.reason).toMatch(/dependencies could not prove locality/)
		expect(reasonSeen).toMatch(/dependencies could not prove locality/)
	})

	it('rejects reversed winding and negative signed volume with default validation', async () => {
		const host = boxBase({ radius: v3(2, 2, 2) })
		const allFaces = host.faces.map((_, index) => index)
		const reversed = reverseFaces(host)
		expect(analyzeGeometry(reversed).signedVolume).toBeCloseTo(-64, 9)
		expect(analyzeGeometry(reversed).isWatertight).toBe(true)
		expect(analyzeGeometry(reversed).isConsistentOrientation).toBe(true)
		const result = await localMeshEditBase({
			host,
			dependencies: allFaces,
			edit: () => reversed,
		})
		expect(result.report.ok).toBe(false)
		expect(result.report.status).toBe('invalid')
		expect(result.mesh).toBeUndefined()
		expect(result.report.scope).toBe('full-mesh')
		expect(result.report.message).toMatch(/signed volume/)
	})

	it('rejects a reversed disconnected component even when global signed volume stays positive', async () => {
		const big = boxBase({ radius: v3(2, 2, 2) })
		const small = boxBase({ radius: v3(1, 1, 1) }).translate(v3(10, 0, 0))
		const host = combineMeshes(big, small)
		const hostStats = analyzeGeometry(host)
		expect(hostStats.isWatertight).toBe(true)
		expect(hostStats.isConsistentOrientation).toBe(true)
		expect(hostStats.signedVolume).toBeCloseTo(64 + 8, 9)
		const secondComponentStart = big.faces.length
		const secondComponentEnd = host.faces.length
		const reversedComponent = reverseFaceRange(host, secondComponentStart, secondComponentEnd)
		const reversedStats = analyzeGeometry(reversedComponent)
		// Global signed volume stays positive and global orientation stays
		// consistent because the two shells share no edges.
		expect(reversedStats.isWatertight).toBe(true)
		expect(reversedStats.isConsistentOrientation).toBe(true)
		expect(reversedStats.printability).toBe('printable')
		expect(reversedStats.signedVolume).toBeCloseTo(64 - 8, 9)

		const full = await localMeshEditBase({
			host,
			dependencies: host.faces.map((_, index) => index),
			edit: () => reversedComponent,
		})
		expect(full.report.ok).toBe(false)
		expect(full.report.status).toBe('invalid')
		expect(full.mesh).toBeUndefined()
		expect(full.report.message).toMatch(/component/i)

		const partial = await localMeshEditBase({
			host,
			dependencies: Array.from(
				{ length: secondComponentEnd - secondComponentStart },
				(_, index) => secondComponentStart + index
			),
			edit: () => reverseFaces(small),
		})
		expect(partial.report.ok).toBe(false)
		expect(partial.report.status).toBe('invalid')
		expect(partial.mesh).toBeUndefined()
	})

	it('reports full-mesh scope consistently when dependencies already cover the whole host', async () => {
		const host = boxBase({ radius: v3(2, 2, 2) })
		host.select('top', { kind: 'face', predicate: (face) => face.normal[2] > 0.9 })
		let seenScope: string | undefined
		const result = await localMeshEditBase({
			host,
			dependencies: host.faces.map((_, index) => index),
			edit: (context) => {
				seenScope = context.scope
				return context.patch
			},
		})
		expect(seenScope).toBe('full-mesh')
		expect(result.report.ok, result.report.message).toBe(true)
		expect(result.report.status).toBe('applied')
		expect(result.report.scope).toBe('full-mesh')
		expect(result.report.fallback).toBeNull()
		expect(result.report.message).toContain('full-mesh')
		expect(result.report.message).not.toContain('local region')
		expect(result.report.dirtyFaceCount).toBe(host.faces.length)
		const metadata = getMeshSelectionMetadata(result.mesh as MeshBase)
		expect(metadata?.handles[0].lineage.at(-1)?.scope).toBe('full-mesh')
	})

	it('preserves resolved dependency faces when entering the full-mesh fallback edit path', async () => {
		const radii = [DEFAULT_RADIUS, DEFAULT_RADIUS, DEFAULT_RADIUS]
		const host = await buildPlate(radii)
		const selection = selectTile(host, 0, radii.length, 'edited pocket')
		const resolved = resolveSelectionBase(host, selection)
		expect(resolved.status).toBe('resolved')
		let fallbackDependencies: readonly number[] | undefined
		let fallbackScope: string | undefined
		const result = await localMeshEditBase({
			host,
			dependencies: selection,
			maxExpansion: 0,
			edit: async (context) => {
				if (context.scope !== 'full-mesh') {
					return (await tilePatch(tileCenter(0, radii.length), DEFAULT_RADIUS)).translate(
						v3(0.25, 0, 0)
					)
				}
				fallbackDependencies = context.dependencyFaces
				fallbackScope = context.scope
				return context.patch
			},
		})
		expect(result.report.ok, result.report.message).toBe(true)
		expect(fallbackScope).toBe('full-mesh')
		expect(fallbackDependencies).toEqual(resolved.faces)
		expect(fallbackDependencies?.length).toBeGreaterThan(0)
		expect(result.report.scope).toBe('full-mesh')
		expect(result.report.fallback?.scope).toBe('full-mesh')
	})

	it('keeps the same dirty region and preserves remote selections when remote faces double', async () => {
		const editedIndex = 0
		const newRadius = 3
		const run = async (tileCount: number) => {
			const radii = Array.from({ length: tileCount }, () => DEFAULT_RADIUS)
			const host = await buildPlate(radii)
			const edited = selectTile(host, editedIndex, tileCount, 'edited')
			const remote = selectTile(host, tileCount - 1, tileCount, 'remote')
			const remoteBefore = resolveSelectionBase(host, remote)
			expect(remoteBefore.status).toBe('resolved')
			const patchFacesSeen: number[] = []
			const dependencyFacesSeen: number[] = []
			const result = await localMeshEditBase({
				host,
				dependencies: edited,
				edit: async (context) => {
					patchFacesSeen.push(context.patch.faces.length)
					dependencyFacesSeen.push(context.dependencyFaces.length)
					return await tilePatch(tileCenter(editedIndex, tileCount), newRadius)
				},
			})
			expect(result.report.ok, result.report.message).toBe(true)
			const output = result.mesh as MeshBase
			const remoteAfter = resolveSelectionBase(output, remote)
			expect(remoteAfter.status).toBe('resolved')
			expect(remoteAfter.faces.length).toBe(remoteBefore.faces.length)
			const updated = [...radii]
			updated[editedIndex] = newRadius
			expect(analyzeGeometry(output).volume).toBeCloseTo(expectedVolume(updated), 5)
			return {
				dirty: result.report.dirtyFaceCount,
				preservedSelections: result.report.preservedSelections,
				remoteFaces: remoteAfter.faces.length,
				hostFaces: host.faces.length,
				patchFaces: patchFacesSeen,
				dependencyFaces: dependencyFacesSeen,
				expansions: result.report.expansions,
			}
		}
		const small = await run(3)
		const large = await run(5) // remote faces double (2 -> 4)
		expect(large.hostFaces).toBeGreaterThan(small.hostFaces)
		expect(large.dirty).toBe(small.dirty)
		expect(large.preservedSelections).toBe(small.preservedSelections)
		expect(large.remoteFaces).toBe(small.remoteFaces)
		// Measured work in the edit callback and expansion stays identical
		// while unrelated distant faces grow.
		expect(large.patchFaces).toEqual(small.patchFaces)
		expect(large.dependencyFaces).toEqual(small.dependencyFaces)
		expect(large.expansions).toBe(small.expansions)
		expect(large.expansions).toBe(0)
	})

	it('validates options and reports invalid content without partial geometry', async () => {
		const host = await buildPlate([DEFAULT_RADIUS])
		const selection = selectTile(host, 0, 1, 'tile')
		await expect(
			// @ts-expect-error intentionally missing host
			localMeshEditBase({ dependencies: selection, edit: () => host })
		).rejects.toThrow(/host/)
		await expect(
			localMeshEditBase({ host, dependencies: selection, tolerance: 0, edit: () => host })
		).rejects.toThrow(/tolerance/)
		await expect(
			localMeshEditBase({ host, dependencies: selection, maxExpansion: -1, edit: () => host })
		).rejects.toThrow(/maxExpansion/)
		const invalid = await localMeshEditBase({
			host,
			dependencies: selection,
			edit: () =>
				MeshBase.preservingTopology(
					[[0, 1, 2]],
					[new Vector3(0, 0, 0), new Vector3(1, 0, 0), new Vector3(0, 1, 0)]
				),
		})
		expect(invalid.report.ok).toBe(false)
		expect(invalid.report.status).toBe('invalid')
		expect(invalid.mesh).toBeUndefined()
	})

	it('exposes the computed facade and mesh.localEdit method', async () => {
		const radii = [DEFAULT_RADIUS, DEFAULT_RADIUS]
		const host = await buildPlate(radii)
		const selection = selectTile(host, 0, 2, 'tile')
		const result = await publicLocalMeshEdit({
			host,
			dependencies: selection,
			tolerance: 1e-6,
			edit: async () => await tilePatch(tileCenter(0, 2), 3),
		}).compute()
		expect(result.report.ok, result.report.message).toBe(true)
		expect(analyzeGeometry(result.mesh as MeshBase).volume).toBeCloseTo(
			expectedVolume([3, DEFAULT_RADIUS]),
			5
		)
		const methodResult = await publicBox({ radius: v3(1, 1, 1) })
			.localEdit({
				dependencies: [0],
				edit: (context) => context.patch,
			})
			.compute()
		expect(methodResult.report.ok, methodResult.report.message).toBe(true)
	})
})
