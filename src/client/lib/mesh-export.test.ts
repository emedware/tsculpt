import { MeshBase, v3 } from '@tsculpt'
import { describe, expect, it } from 'vitest'
import { readMultipart3mf } from '../../io/multipart-reader'
import { meshTo3mf, meshToMeshData } from './mesh-export'

describe('meshToMeshData', () => {
	it('exports indexed faces when vertices are present', () => {
		const mesh = new MeshBase([[0, 1, 2]], [v3(0, 0, 0), v3(1, 0, 0), v3(0, 1, 0)])

		expect(meshToMeshData(mesh)).toEqual({
			vertices: [
				[0, 0, 0],
				[1, 0, 0],
				[0, 1, 0],
			],
			faces: [[0, 1, 2]],
		})
	})
})

describe('meshTo3mf', () => {
	it('exports the displayed mesh as a named millimeter 3MF project', () => {
		const mesh = new MeshBase([[0, 1, 2]], [v3(0, 0, 0), v3(1, 0, 0), v3(0, 1, 0)])
		const packageBytes = meshTo3mf(mesh, 'Demo part')
		const readback = readMultipart3mf(packageBytes)
		expect(readback.units).toBe('millimeter')
		expect(readback.objects).toHaveLength(1)
		expect(readback.objects[0]!.name).toBe('Demo part')
		expect(readback.objects[0]!.partId).toBe('model')
		expect(readback.buildItems).toHaveLength(1)
		expect(readback.manifest?.placements[0]!.name).toBe('Demo part')
	})
})
