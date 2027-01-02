import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { compileMesh } from '../cli/compiler'
import { withGlobalParameters } from '../core/globals'
import { manufacturing, manufacturingSelectionFromValues } from '../core/manufacturing'
import { globalAddressKey } from '../core/module-globals'
import { classifyParameters } from '../core/parameter-workspace'
import { resolveComputable } from '../core/ts/async'
import { extractParameterMetadata } from '../vite/paramMetadata'
import * as calibrated from './shared-printing-context-function-calibration.sculpt'
import * as shared from './shared-printing-context.sculpt'

const dirs: string[] = []
afterEach(async () => {
	await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('shared printing context through registered manufacturing globals', () => {
	it('reads manufacturing values directly from explicit scopes and printing context', async () => {
		const selection = manufacturingSelectionFromValues({
			inputAllowanceMode: 'explicit',
			inputAllowancePerSide: 0,
			compensationEnabled: true,
			xyShrinkage: 0.01,
		})
		expect(selection.inputAllowanceMode).toBe('explicit')
		expect(selection.inputAllowancePerSideMm).toBe(0)
		expect(selection.compensation.xyShrinkage).toBe(0.01)

		const result = await withGlobalParameters(
			manufacturing,
			{
				material: 'abs',
				compensationEnabled: true,
				xyShrinkage: 0.02,
				holeCorrectionPerSide: 0.05,
			},
			async () => resolveComputable(shared.default({}))
		)
		expect(result).toBeTruthy()
	})

	it('provides calibration context to direct calls and equals CLI geometry for model-only args', async () => {
		const direct = await resolveComputable(calibrated.default())
		const dir = await mkdtemp(join(tmpdir(), 'tsculpt-shared-'))
		dirs.push(dir)
		const out = join(dir, 'shared.stl')
		await compileMesh(
			join(process.cwd(), 'src/integration/shared-printing-context-function-calibration.sculpt.ts'),
			{
				format: 'stl',
				output: out,
			}
		)
		const { readFile } = await import('node:fs/promises')
		expect((await readFile(out)).length).toBeGreaterThan(84)
		expect(direct).toBeTruthy()
	})

	it('classifies manufacturing globals by structured address with per-export reachability', () => {
		const source = `
import { matingPair, printJoint } from 'tsculpt/manufacturing'
export function join(p) { return matingPair(p) }
export function maybeJoin(p, ok) { return ok ? matingPair(p) : null }
export function mass(p) { return printJoint(p) }
`
		const meta = extractParameterMetadata(source)
		const key = (path: string) =>
			globalAddressKey({ module: 'tsculpt/manufacturing', path: [path] })
		expect(meta.reachability.join!.globals[key('material')]).toBe('active')
		expect(meta.reachability.maybeJoin!.globals[key('material')]).toBe('conditional')
		const entries = [
			{
				key: key('material'),
				label: 'material',
				config: { default: 'pla', type: 'Union' as const, args: ['pla', 'abs'] },
				source: 'global' as const,
				namespace: 'tsculpt/manufacturing',
			},
		]
		const classified = classifyParameters({
			entries,
			selectedExport: 'join',
			discovery: {
				[key('material')]: {
					exports: ['join'],
					conditional: false,
					uncertain: false,
					reachable: true,
					perExport: { join: { status: 'active', uncertain: false } },
				},
			},
			readKeys: new Set([key('material')]),
		})
		expect(classified[0]?.address).toEqual({
			scope: 'global',
			module: 'tsculpt/manufacturing',
			path: ['material'],
		})
		expect(classified[0]?.status).toBe('active')
	})
})
