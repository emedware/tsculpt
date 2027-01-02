import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { compileMesh } from '../cli/compiler'
import { globalAddressKey } from '../core/module-globals'
import { classifyParameters, reachabilityDiscovery } from '../core/parameter-workspace'
import { extractParameterMetadata } from '../vite/paramMetadata'

describe('packaged third-party provider fixture', () => {
	it('provides viewer schema/reachability without sculpt re-exports and compiles with resolved globals', async () => {
		const fixture = join(process.cwd(), 'example/packaged/packaged-box.sculpt.ts')
		const meta = extractParameterMetadata(await readFile(fixture, 'utf8'), {
			filePath: fixture,
		})
		expect(meta.discoveryDiagnostics).toEqual([])
		const descriptor = meta.globals['example/packaged-box']
		expect(descriptor.defaults).toEqual({ size: 20 })
		expect(descriptor.fields.size).toMatchObject({
			default: 20,
			type: 'Decimal',
			args: [5, 30],
			unit: 'mm',
			caption: 'Box size',
		})
		const key = globalAddressKey({ module: 'example/packaged-box', path: ['size'] })
		const info = reachabilityDiscovery(meta.reachability, key, 'global')!
		expect(info.reachable).toBe(true)
		const [classified] = classifyParameters({
			entries: [
				{
					key,
					label: 'size',
					config: descriptor.fields.size,
					source: 'global',
					namespace: 'example/packaged-box',
				},
			],
			selectedExport: 'default',
			discovery: { [key]: info },
			readKeys: new Set([key]),
		})
		expect(classified).toMatchObject({
			address: { scope: 'global', module: 'example/packaged-box', path: ['size'] },
			visible: true,
		})

		const dir = await mkdtemp(join(tmpdir(), 'tsculpt-packaged-'))
		try {
			const out = join(dir, 'box.stl')
			await compileMesh(fixture, {
				format: 'stl',
				output: out,
				paramsFile: join(process.cwd(), 'example/parameters/packaged-box.yaml'),
			})
			const data = await readFile(out)
			const triangles = data.readUInt32LE(80)
			let minX = Number.POSITIVE_INFINITY
			let maxX = Number.NEGATIVE_INFINITY
			let minZ = Number.POSITIVE_INFINITY
			let maxZ = Number.NEGATIVE_INFINITY
			for (let t = 0; t < triangles; t++) {
				const base = 84 + t * 50 + 12
				for (let v = 0; v < 3; v++) {
					const x = data.readFloatLE(base + v * 12)
					const z = data.readFloatLE(base + v * 12 + 8)
					minX = Math.min(minX, x)
					maxX = Math.max(maxX, x)
					minZ = Math.min(minZ, z)
					maxZ = Math.max(maxZ, z)
				}
			}
			expect(maxX - minX).toBeCloseTo(26, 2)
			expect(maxZ - minZ).toBeCloseTo(4, 2)
		} finally {
			await rm(dir, { recursive: true, force: true })
		}
	}, 15000)
})
