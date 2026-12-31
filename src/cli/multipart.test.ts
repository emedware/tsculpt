import { existsSync } from 'node:fs'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { readMultipart3mf } from '../io/multipart-reader'
import { compileMesh } from './compiler'

const scratchDirs: string[] = []
async function scratch(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), 'tsculpt-multipart-cli-'))
	scratchDirs.push(dir)
	return dir
}
afterEach(async () => {
	await Promise.all(scratchDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

const singleMesh = `import { box } from 'tsculpt'
export default () => box({ radius: 2 })
`

const multipartScene = `import { box, v3 } from 'tsculpt'
export default async () => {
  const body = await box({ radius: v3(2, 2, 2) }).compute()
  return {
    parts: [{ id: 'body', name: 'Body', mesh: body }],
    placements: [
      { id: 'left', partId: 'body', printTransform: { origin: [-6, 0, 1] } },
      { id: 'right', partId: 'body', printTransform: { origin: [6, 0, 1] } },
    ],
  }
}
`

const invalidMultipartScene = `import { box, v3 } from 'tsculpt'
export default async () => {
  const body = await box({ radius: v3(2, 2, 2) }).compute()
  return {
    parts: [{ id: 'body', name: 'Body', mesh: body }],
    placements: [
      { id: 'same', partId: 'body' },
      { id: 'same', partId: 'body' },
    ],
  }
}
`

describe('CLI multipart workflow', () => {
	it('compiles a single mesh to a named millimeter 3MF project', async () => {
		const dir = await scratch()
		const file = join(dir, 'single.sculpt.ts')
		const output = join(dir, 'single.3mf')
		await writeFile(file, singleMesh)
		await compileMesh(file, { format: '3mf', output })
		const readback = readMultipart3mf(new Uint8Array(await readFile(output)))
		expect(readback.units).toBe('millimeter')
		expect(readback.objects).toHaveLength(1)
		expect(readback.objects[0]!.name).toBe('model')
		expect(readback.objects[0]!.partId).toBe('model')
		expect(readback.buildItems).toHaveLength(1)
	})

	it('compiles a multipart scene to 3MF with two instances and one definition', async () => {
		const dir = await scratch()
		const file = join(dir, 'multipart.sculpt.ts')
		const output = join(dir, 'multipart.3mf')
		await writeFile(file, multipartScene)
		await compileMesh(file, { format: '3mf', output })
		const readback = readMultipart3mf(new Uint8Array(await readFile(output)))
		expect(readback.objects).toHaveLength(1)
		expect(readback.objects[0]!.name).toBe('Body')
		expect(readback.buildItems).toHaveLength(2)
		expect(readback.manifest?.placements.map((p) => p.id)).toEqual(['left', 'right'])
		expect(readback.buildItems[0]!.transform.origin).toEqual([-6, 0, 1])
		expect(readback.buildItems[1]!.transform.origin).toEqual([6, 0, 1])
	})

	it('compiles a multipart scene to separate files with a placement manifest', async () => {
		const dir = await scratch()
		const file = join(dir, 'multipart.sculpt.ts')
		const outputDir = join(dir, 'parts')
		await writeFile(file, multipartScene)
		await compileMesh(file, { format: 'separate', output: outputDir })
		const names = (await readdir(outputDir)).sort()
		expect(names).toEqual(['left.stl', 'placement-manifest.json', 'right.stl'])
		const manifest = JSON.parse(
			await readFile(join(outputDir, 'placement-manifest.json'), 'utf8')
		) as {
			units: string
			definitions: { id: string }[]
			placements: { id: string; fileName: string; printTransform: { origin: number[] } }[]
		}
		expect(manifest.units).toBe('millimeter')
		expect(manifest.definitions.map((d) => d.id)).toEqual(['body'])
		expect(manifest.placements.map((p) => p.fileName)).toEqual(['left.stl', 'right.stl'])
		expect(manifest.placements[0]!.printTransform.origin).toEqual([-6, 0, 1])
	})

	it('rejects an unsafe manifestName before creating the output directory', async () => {
		const dir = await scratch()
		const file = join(dir, 'unsafe-manifest.sculpt.ts')
		const outputDir = join(dir, 'parts')
		await writeFile(
			file,
			`import { box, v3 } from 'tsculpt'\nexport default async () => {\n  const body = await box({ radius: v3(2, 2, 2) }).compute()\n  return {\n    parts: [{ id: 'body', name: 'Body', mesh: body }],\n    placements: [{ id: 'p', partId: 'body' }],\n    manifestName: '../escape.json',\n  }\n}\n`
		)
		await expect(compileMesh(file, { format: 'separate', output: outputDir })).rejects.toThrow(
			/manifestName/
		)
		expect(existsSync(outputDir)).toBe(false)
	})

	it('rejects invalid multipart input before creating output directory or files', async () => {
		const dir = await scratch()
		const file = join(dir, 'invalid.sculpt.ts')
		const output3mf = join(dir, 'invalid.3mf')
		const outputDir = join(dir, 'invalid-parts')
		await writeFile(file, invalidMultipartScene)
		await expect(compileMesh(file, { format: '3mf', output: output3mf })).rejects.toThrow(
			/duplicate placement id/
		)
		expect(existsSync(output3mf)).toBe(false)
		await expect(compileMesh(file, { format: 'separate', output: outputDir })).rejects.toThrow(
			/duplicate placement id/
		)
		expect(existsSync(outputDir)).toBe(false)
	})
})
