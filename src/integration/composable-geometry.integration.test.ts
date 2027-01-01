import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it, vi } from 'vitest'
import { brickStandard, plate as examplePlate } from '../../example/lego.sculpt'
import { compileMesh } from '../cli/compiler'
import { unpackMesh } from '../client/lib/pack'
import { box as boxBase } from '../core/geometries'
import { defaultGlobals } from '../core/globals'
import { MeshBase } from '../core/types'
import { v3 } from '../core/types/builders'
import type { AMesh } from '../core/types/mesh'
import {
	COMPOSED_BRICK_HEIGHT,
	COMPOSED_PLATE_HEIGHT,
	brick,
	composeBrick,
	default as composedBrickDefault,
	composedBrickOperands,
	plate,
	stacked,
} from './composable-brick.sculpt'
import { bounds } from './helpers'
import { standardBrickFixture, standardBrickReference } from './standard-brick-fixture'

vi.mock('virtual:sculpt-modules', () => ({
	modules: {
		'/composable-brick.sculpt.ts': async () => await import('./composable-brick.sculpt'),
	},
}))

function parseBinaryStl(bytes: Buffer): AMesh {
	const count = bytes.readUInt32LE(80)
	const vectors = []
	const faces: [number, number, number][] = []
	for (let i = 0; i < count; i++) {
		const base = 84 + i * 50 + 12
		const offset = vectors.length
		for (let vertex = 0; vertex < 3; vertex++) {
			const start = base + vertex * 12
			vectors.push(
				v3(bytes.readFloatLE(start), bytes.readFloatLE(start + 4), bytes.readFloatLE(start + 8))
			)
		}
		faces.push([offset, offset + 1, offset + 2])
	}
	return new MeshBase(faces, vectors)
}

function expectClosedPrintable(label: string, mesh: AMesh) {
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

function expectCloseStats(
	label: string,
	actual: ReturnType<AMesh['analyze']>,
	expected: ReturnType<AMesh['analyze']>
) {
	expect(
		Math.abs(actual.signedVolume - expected.signedVolume),
		`${label} volume`
	).toBeLessThanOrEqual(Math.abs(expected.signedVolume) * 5e-6)
	expect(Math.abs(actual.surfaceArea - expected.surfaceArea), `${label} area`).toBeLessThanOrEqual(
		Math.abs(expected.surfaceArea) * 1e-5
	)
	for (let axis = 0; axis < 3; axis++) {
		expect(actual.boundingBox.min[axis], `${label} min[${axis}]`).toBeCloseTo(
			expected.boundingBox.min[axis],
			4
		)
		expect(actual.boundingBox.max[axis], `${label} max[${axis}]`).toBeCloseTo(
			expected.boundingBox.max[axis],
			4
		)
	}
}

function pointInMesh(mesh: AMesh, point: [number, number, number]): boolean {
	const [px, py, pz] = point
	const dx = 0.371
	const dy = 0.529
	const dz = 0.763
	let hits = 0
	for (const face of mesh.faces) {
		const a = mesh.vectors[face[0]]!
		const b = mesh.vectors[face[1]]!
		const c = mesh.vectors[face[2]]!
		const e1x = b.x - a.x
		const e1y = b.y - a.y
		const e1z = b.z - a.z
		const e2x = c.x - a.x
		const e2y = c.y - a.y
		const e2z = c.z - a.z
		const hx = dy * e2z - dz * e2y
		const hy = dz * e2x - dx * e2z
		const hz = dx * e2y - dy * e2x
		const det = e1x * hx + e1y * hy + e1z * hz
		if (Math.abs(det) < 1e-12) continue
		const inv = 1 / det
		const sx = px - a.x
		const sy = py - a.y
		const sz = pz - a.z
		const u = (sx * hx + sy * hy + sz * hz) * inv
		if (u < 0 || u > 1) continue
		const qx = sy * e1z - sz * e1y
		const qy = sz * e1x - sx * e1z
		const qz = sx * e1y - sy * e1x
		const v = (dx * qx + dy * qy + dz * qz) * inv
		if (v < 0 || u + v > 1) continue
		const t = (e2x * qx + e2y * qy + e2z * qz) * inv
		if (t > 1e-9) hits++
	}
	return hits % 2 === 1
}

it('composes a deferred brick and plate that match the reference fixtures', async () => {
	const brickStats = expectClosedPrintable('composed brick', await brick().compute())
	const reference = standardBrickReference().brick
	expect(
		Math.abs(brickStats.signedVolume - reference.volume),
		`brick volume ${brickStats.signedVolume} vs ${reference.volume}`
	).toBeLessThanOrEqual(reference.volume * 5e-6)
	expect(
		Math.abs(brickStats.surfaceArea - reference.area),
		`brick area ${brickStats.surfaceArea} vs ${reference.area}`
	).toBeLessThanOrEqual(reference.area * 1e-5)
	expect(brickStats.boundingBox.min[0]).toBeCloseTo(reference.bounds.min[0], 4)
	expect(brickStats.boundingBox.max[2]).toBeCloseTo(reference.bounds.max[2], 4)
	const fixtureBrick = await standardBrickFixture().brick.compute()
	expectCloseStats('brick vs fixture', brickStats, fixtureBrick.analyze())
		const exampleBrick = await brickStandard().compute()
	expectCloseStats('brick vs example', brickStats, exampleBrick.analyze())

	const plateStats = expectClosedPrintable('composed plate', await plate().compute())
	const examplePlateStats = expectClosedPrintable('example plate', await examplePlate().compute())
	expect(plateStats.boundingBox.max[2]).toBeCloseTo(COMPOSED_PLATE_HEIGHT + 1.8, 4)
	expect(plateStats.boundingBox.min[2]).toBeCloseTo(0, 4)
	expectCloseStats('plate vs example', plateStats, examplePlateStats)

	const viaDefault = await composedBrickDefault({ Height: COMPOSED_PLATE_HEIGHT }).compute()
	expectCloseStats('default export parameter', viaDefault.analyze(), plateStats)
})

it('evaluates mixed concrete and deferred operands into the same brick', async () => {
	const operands = composedBrickOperands(COMPOSED_BRICK_HEIGHT)
	const height = COMPOSED_BRICK_HEIGHT
	const cavityDepth = height - 1
	const openingRadius = v3((31.8 - 2 * 1.2) / 2, (15.8 - 2 * 1.2) / 2, (cavityDepth + 1.2) / 2)
	const openingCenter = v3(0, 0, (cavityDepth - 1.2) / 2)
	const mixed = composeBrick({
		...operands,
		body: boxBase({
			radius: v3(31.8 / 2, 15.8 / 2, height / 2),
			center: v3(0, 0, height / 2),
		}),
		opening: boxBase({ radius: openingRadius, center: openingCenter }),
	})
	const mixedStats = expectClosedPrintable('mixed brick', await mixed.compute())
	const deferredStats = expectClosedPrintable('deferred brick', await brick().compute())
	expectCloseStats('mixed vs deferred', mixedStats, deferredStats)
})

it('matches viewer and CLI evaluation of the fixture at both heights', async () => {
	const dir = mkdtempSync(join(tmpdir(), 'composable-parity-'))
	const posted: Array<{ message: any; transfer?: Transferable[] }> = []
	const previousSelf = (globalThis as { self?: unknown }).self
	const fakeSelf: any = {
		addEventListener() {},
		postMessage(message: unknown, transfer?: Transferable[]) {
			posted.push({ message, transfer })
		},
	}
	;(globalThis as { self?: unknown }).self = fakeSelf
	try {
		await import('../worker/vite.worker')
		const fixturePath = fileURLToPath(new URL('./composable-brick.sculpt.ts', import.meta.url))
		const renderViewer = async (height: number): Promise<AMesh> => {
			const requestId = `viewer-${height}`
			await fakeSelf.onmessage({
				data: {
					requestId,
					type: 'render',
					args: [
						'/composable-brick',
						'default',
						{ ...defaultGlobals, Height: height },
						{ Height: height },
					],
				},
			})
			const response = posted.find((entry) => entry.message?.requestId === requestId)
			if (!response) throw new Error(`viewer did not answer ${requestId}`)
			if (response.message.error) throw new Error(response.message.error)
			return unpackMesh(response.message.result)
		}
		const compileCli = async (height: number): Promise<AMesh> => {
			const output = join(dir, `fixture-${height}.stl`)
			await compileMesh(fixturePath, {
				format: 'stl',
				output,
				params: { Height: height },
			})
			return parseBinaryStl(readFileSync(output))
		}

		for (const height of [COMPOSED_PLATE_HEIGHT, COMPOSED_BRICK_HEIGHT]) {
			const viewerStats = expectClosedPrintable(`viewer ${height}mm`, await renderViewer(height))
			const cliStats = expectClosedPrintable(`CLI ${height}mm`, await compileCli(height))
			expectCloseStats(`viewer vs CLI ${height}mm`, viewerStats, cliStats)
			expect(viewerStats.boundingBox.min[2]).toBeCloseTo(0, 4)
			expect(viewerStats.boundingBox.max[0]).toBeCloseTo(15.9, 4)
			expect(viewerStats.boundingBox.max[1]).toBeCloseTo(7.9, 4)
			expect(viewerStats.boundingBox.max[2]).toBeCloseTo(height + 1.8, 4)
		}
	} finally {
		;(globalThis as { self?: unknown }).self = previousSelf
		rmSync(dir, { recursive: true, force: true })
	}
})

it('seats the deferred plate on the deferred brick without solid overlap', async () => {
	const preview = stacked()
	const [lower, upper, overlap] = await Promise.all([
		preview.lower.compute(),
		preview.upper.compute(),
		preview.overlap.compute(),
	])
	expectClosedPrintable('seated brick', lower)
	const upperStats = expectClosedPrintable('seated plate', upper)
	expect(upperStats.boundingBox.min[2]).toBeCloseTo(COMPOSED_BRICK_HEIGHT, 4)
	expect(upperStats.boundingBox.max[2]).toBeCloseTo(
		COMPOSED_BRICK_HEIGHT + COMPOSED_PLATE_HEIGHT + 1.8,
		4
	)
	expect(bounds(lower).maxZ).toBeCloseTo(COMPOSED_BRICK_HEIGHT + 1.8, 4)
	expect(Math.abs(overlap.analyze().signedVolume)).toBeLessThan(1e-3)

	for (const x of [-12, -4, 4, 12])
		for (const y of [-4, 4]) {
			expect(pointInMesh(lower, [x, y, 10.5])).toBe(true)
			expect(pointInMesh(upper, [x, y, 10.5])).toBe(false)
		}
	for (const x of [-8, 0, 8]) {
		expect(pointInMesh(lower, [x, 0, 10.5])).toBe(false)
		expect(pointInMesh(upper, [x, 0, 10.5])).toBe(false)
	}
})
