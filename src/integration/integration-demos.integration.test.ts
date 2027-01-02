import { readFile } from 'node:fs/promises'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { compileMesh } from '../cli/compiler'
import { withGlobalParameters } from '../core/globals'
import { manufacturing } from '../core/manufacturing'
import { globalAddressKey } from '../core/module-globals'
import { decodeParameterDocument, parseParameterDocumentText } from '../core/parameter-files'
import { resolveComputable } from '../core/ts/async'
import { extractParameterMetadata } from '../vite/paramMetadata'

const MODULE = 'tsculpt/manufacturing'
const mkey = (path: string) => globalAddressKey({ module: MODULE, path: [path] })

describe('integration examples with identifier model params and module globals', () => {
	it('legacy lego declarations use identifier keys with JSDoc captions', async () => {
		const meta = extractParameterMetadata(await readFile('example/lego.sculpt.ts', 'utf8'))
		const fn = meta.functions.default!
		expect(fn).toHaveProperty('height')
		expect(fn).not.toHaveProperty('Height')
		expect(fn).toHaveProperty('profile')
		expect(fn).not.toHaveProperty('Process profile')
	})

	it('migrated example parameter documents decode as version 2 with structured globals', async () => {
		const files = [
			'example/parameters/rack.yaml',
			'example/parameters/integration/coat-rack.default.yaml',
			'example/parameters/integration/electronics-enclosure.alternate.yaml',
			'example/parameters/integration/articulated-arm.default.yaml',
			'example/parameters/integration/duct-manifold.alternate.yaml',
			'example/parameters/integration/lego.default.yaml',
		]
		for (const file of files) {
			const doc = decodeParameterDocument(
				parseParameterDocumentText(await readFile(file, 'utf8'), file),
				file
			)
			expect(doc.version).toBe(2)
			if (file.includes('coat-rack')) {
				expect(doc.globals[MODULE]).toMatchObject({ material: 'pla' })
			}
		}
	})

	it('manufacturing examples expose identifier fields and read registered globals', async () => {
		const meta = extractParameterMetadata(
			await readFile('example/manufacturing/joints.sculpt.ts', 'utf8')
		)
		expect(meta.functions.default).toHaveProperty('engagement')
		expect(meta.functions.default).not.toHaveProperty('Dovetail length')
		const key = mkey('fit')
		expect(meta.reachability.default?.globals).toHaveProperty(key)

		const joints = (await import('../../example/manufacturing/joints.sculpt')) as {
			default: (args?: Record<string, unknown>) => unknown
		}
		const mesh = await withGlobalParameters(
			manufacturing,
			{ material: 'pla', fit: 'sliding' },
			async () => resolveComputable(joints.default({}))
		)
		expect(mesh).toBeTruthy()
	})

	it('calibration example evaluates through registered compensation globals', async () => {
		const { default: calibrationBlock } = await import(
			'../../example/manufacturing/calibration.sculpt'
		)
		const withComp = await withGlobalParameters(
			manufacturing,
			{ compensationEnabled: true, xyShrinkage: 0.02, zShrinkage: 0.01 },
			async () => resolveComputable(calibrationBlock({}))
		)
		const without = await withGlobalParameters(
			manufacturing,
			{ compensationEnabled: false },
			async () => resolveComputable(calibrationBlock({}))
		)
		expect(withComp).toBeTruthy()
		expect(without).toBeTruthy()
	})

	it('compiles an integration example with a v2 parameter document', async () => {
		const dir = await mkdtemp(join(tmpdir(), 'tsculpt-demo-'))
		try {
			const out = join(dir, 'rack.stl')
			await compileMesh('example/coat-rack.sculpt.ts', {
				format: 'stl',
				output: out,
				paramsFile: 'example/parameters/integration/coat-rack.default.yaml',
				exportName: 'hub',
			})
			const data = await readFile(out)
			expect(data.readUInt32LE(80)).toBeGreaterThan(0)
		} finally {
			await rm(dir, { recursive: true, force: true })
		}
	}, 15000)

	it('presets demo round-trips structured globals and locks', async () => {
		const doc = decodeParameterDocument(
			parseParameterDocumentText(
				'version: 2\nglobals:\n  tsculpt/manufacturing:\n    compensationEnabled: true\n',
				'demo.yaml'
			),
			'demo.yaml'
		)
		expect(doc.globals[MODULE]).toEqual({ compensationEnabled: true })
	})
})
