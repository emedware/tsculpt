import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { compileMesh } from '../cli/compiler'
import { decodeStoreParameters } from '../client/lib/parameter-files'
import { printingValuesFromValues, withPrintingContext } from '../core/manufacturing'
import { classifyParameters, libraryReachabilityDiscovery } from '../core/parameter-workspace'
import { splitDispatchParameters } from '../client/lib/preview-controller'
import { libraryDescriptorsFromModule } from '../meta'
import { extractParameterMetadata } from '../vite/paramMetadata'
import * as fixture from './shared-printing-context.sculpt'
import * as bareFixture from './shared-printing-context-bare.sculpt'

const fixtureFile = resolve('src/integration/shared-printing-context.sculpt.ts')
const bareFixtureFile = resolve('src/integration/shared-printing-context-bare.sculpt.ts')
const bareFixtureSource = readFileSync(bareFixtureFile, 'utf8')
const functionFixtureFile = resolve(
	'src/integration/shared-printing-context-function-calibration.sculpt.ts'
)
const fixtureSource = readFileSync(fixtureFile, 'utf8')
const scratchDirs: string[] = []

afterEach(() => {
	for (const dir of scratchDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const sharedValues = (material: string, extra: Record<string, unknown> = {}) => ({
	'lib:tsculpt/manufacturing:Printer': 'bambu-a1',
	'lib:tsculpt/manufacturing:Material': material,
	'lib:tsculpt/manufacturing:Orientation': 'vertical',
	'lib:tsculpt/manufacturing:Feature class': 'bore',
	'lib:tsculpt/manufacturing:Fit': 'sliding',
	...extra,
})

function parity(actual: number, expected: number) {
	expect(actual).toBeCloseTo(expected, 6)
}

function withFixtureContext<T>(
	values: Record<string, unknown>,
	fn: () => T | Promise<T>
): Promise<T> {
	return withPrintingContext(
		{ values, calibrationRecords: fixture.calibrationRecords },
		fn
	)
}

function parseStlVolume(bytes: Buffer): number {
	const count = bytes.readUInt32LE(80)
	let volume = 0
	for (let i = 0; i < count; i++) {
		const base = 84 + i * 50 + 12
		const v: [number, number, number][] = []
		for (let vertex = 0; vertex < 3; vertex++) {
			const start = base + vertex * 12
			v.push([
				bytes.readFloatLE(start),
				bytes.readFloatLE(start + 4),
				bytes.readFloatLE(start + 8),
			])
		}
		const [a, b, c] = v as [
			[number, number, number],
			[number, number, number],
			[number, number, number],
		]
		volume +=
			(a[0] * (b[1] * c[2] - b[2] * c[1]) +
				a[1] * (b[2] * c[0] - b[0] * c[2]) +
				a[2] * (b[0] * c[1] - b[1] * c[0])) /
			6
	}
	return volume
}

describe('shared printing context consumer fixture', () => {
	it('exposes only reachable manufacturing controls for operations without lib label mapping', () => {
		const meta = extractParameterMetadata(fixtureSource)
		const libraryConfig = libraryDescriptorsFromModule(fixture).config
		const entries = Object.entries(libraryConfig).map(([key, config]) => ({
			key,
			label: key.replace(/^lib:[^:]+:/, ''),
			config,
			source: 'library' as const,
			namespace: key.split(':')[1],
		}))
		const discovery: Record<string, ReturnType<typeof libraryReachabilityDiscovery>> = {}
		for (const entry of entries) {
			const pkg = entry.namespace!
			const info = libraryReachabilityDiscovery(
				meta.reachability as never,
				pkg,
				entry.key
			)
			if (info) discovery[entry.key] = info
		}
		const classified = classifyParameters({
			entries,
			selectedExport: 'default',
			discovery: discovery as never,
		})
		const keys = classified.map((entry) => entry.key)
		expect(keys).toContain('lib:tsculpt/manufacturing:Printer')
		expect(keys).toContain('lib:tsculpt/manufacturing:Material')
		expect(keys).not.toContain('lib:tsculpt/manufacturing:Fit')
		expect(keys).toContain('lib:tsculpt/manufacturing:Input allowance mode')
		expect(keys).toContain('lib:tsculpt/manufacturing:Input allowance per side')
		expect(keys).toContain('lib:tsculpt/manufacturing:Orientation')
		expect(keys).toContain('lib:tsculpt/manufacturing:Feature class')
		expect(keys).not.toContain('lib:tsculpt/manufacturing:Compensation enabled')
		expect(keys).not.toContain('lib:tsculpt/manufacturing:Minimum wall')
	})

	it('infers the manufacturing descriptor for a bare model export and mating operation', async () => {
		const meta = extractParameterMetadata(bareFixtureSource)
		const found = libraryDescriptorsFromModule(bareFixture)
		expect(found.descriptors.map((descriptor) => descriptor.package)).toContain(
			'tsculpt/manufacturing'
		)
		const entries = Object.entries(found.config).map(([key, config]) => ({
			key,
			label: key.replace(/^lib:[^:]+:/, ''),
			config,
			source: 'library' as const,
			namespace: key.split(':')[1],
		}))
		const discovery: Record<string, ReturnType<typeof libraryReachabilityDiscovery>> = {}
		for (const entry of entries) {
			const info = libraryReachabilityDiscovery(meta.reachability as never, entry.namespace!, entry.key)
			if (info) discovery[entry.key] = info
		}
		const keys = classifyParameters({
			entries,
			selectedExport: 'default',
			discovery: discovery as never,
		}).map((entry) => entry.key)
		expect(keys).toContain('lib:tsculpt/manufacturing:Material')
		expect(keys).not.toContain('lib:tsculpt/manufacturing:Fit')

		const dir = mkdtempSync(join(tmpdir(), 'tsculpt-printing-bare-'))
		scratchDirs.push(dir)
		const params = join(dir, 'petg.yaml')
		writeFileSync(
			params,
			`version: 1\nmodel:\n  Pin diameter: 10\nlibraries:\n  tsculpt/manufacturing:\n    Printer: bambu-a1\n    Material: petg\n`
		)
		const output = join(dir, 'petg.stl')
		await compileMesh(bareFixtureFile, { format: 'stl', output, paramsFile: params })
		expect(parseStlVolume(readFileSync(output))).toBeGreaterThan(0)
	})

	it('omits shared Fit only when matingPair fixes the relationship fit', () => {
		const reachabilityFor = (source: string) =>
			extractParameterMetadata(`
				import { matingPair } from 'tsculpt/manufacturing'
				${source}
			`).reachability.default!.libraryLabels!
		const inline = (options: string) =>
			reachabilityFor(
				`export default function part() { matingPair(profile, ${options}) }`
			)
		const fixed = inline(`{ fit: 'sliding' }`)
		expect(fixed['lib:tsculpt/manufacturing:Material']).toBe('active')
		expect(fixed['lib:tsculpt/manufacturing:Fit']).toBeUndefined()
		const shared = inline('{}')
		expect(shared['lib:tsculpt/manufacturing:Material']).toBe('active')
		expect(shared['lib:tsculpt/manufacturing:Fit']).toBe('active')
		const undef = inline('{ fit: undefined }')
		expect(undef['lib:tsculpt/manufacturing:Material']).toBe('active')
		expect(undef['lib:tsculpt/manufacturing:Fit']).toBe('conditional')
		const localUndefined = reachabilityFor(`
			const fit = undefined
			export default function part() { matingPair(profile, { fit }) }
		`)
		expect(localUndefined['lib:tsculpt/manufacturing:Material']).toBe('active')
		expect(localUndefined['lib:tsculpt/manufacturing:Fit']).toBe('conditional')
		const localFixed = reachabilityFor(`
			const fit = 'sliding'
			export default function part() { matingPair(profile, { fit }) }
		`)
		expect(localFixed['lib:tsculpt/manufacturing:Material']).toBe('active')
		expect(localFixed['lib:tsculpt/manufacturing:Fit']).toBeUndefined()
		const optionsFixed = reachabilityFor(`
			const options = { fit: 'sliding' } as const
			export default function part() { matingPair(profile, options) }
		`)
		expect(optionsFixed['lib:tsculpt/manufacturing:Material']).toBe('active')
		expect(optionsFixed['lib:tsculpt/manufacturing:Fit']).toBeUndefined()
		const optionsMaybe = reachabilityFor(`
			const options = { fit: undefined } as const
			export default function part() { matingPair(profile, options) }
		`)
		expect(optionsMaybe['lib:tsculpt/manufacturing:Material']).toBe('active')
		expect(optionsMaybe['lib:tsculpt/manufacturing:Fit']).toBe('conditional')
	})

	it('uses PLA and PETG fixture calibrations while preserving nominal stock dimensions', async () => {
		const pla = await withFixtureContext(sharedValues('pla'), () => fixture.evaluateFixturePair())
		const petg = await withFixtureContext(sharedValues('petg'), () => fixture.evaluateFixturePair())
		parity(pla.report.requestedClearancePerSideMm, 0.12)
		parity(petg.report.requestedClearancePerSideMm, 0.27)
		expect(pla.report.allowanceSource).toBe('calibration')
		expect(petg.report.allowanceSource).toBe('calibration')
		parity(pla.report.nominalPinDiameterMm, 10)
		parity(petg.report.nominalPinDiameterMm, 10)
		parity(pla.report.nominalBoreDiameterMm, 10 + 2 * 0.12)
		parity(petg.report.nominalBoreDiameterMm, 10 + 2 * 0.27)
		// Male stock geometry stays nominal while the calibrated bore changes.
		expect(pla.male.bbox().max[0]! - pla.male.bbox().min[0]!).toBeCloseTo(10, 6)
		expect(petg.male.bbox().max[0]! - petg.male.bbox().min[0]!).toBeCloseTo(10, 6)
		expect(pla.socket.bbox().max[2]! - pla.socket.bbox().min[2]!).toBeCloseTo(
			petg.socket.bbox().max[2]! - petg.socket.bbox().min[2]!,
			6
		)
		// Distinct calibrations change the produced mating geometry.
		expect(pla.report.sampledBoreDiameterMm).toBeCloseTo(10.24, 2)
		expect(petg.report.sampledBoreDiameterMm).toBeCloseTo(10.54, 2)
	})

	it('identifies a missing calibration without synthesizing a record', async () => {
		const missing = await withFixtureContext(
			sharedValues('pla', { 'lib:tsculpt/manufacturing:Fit': 'press' }),
			() => fixture.evaluateFixturePair({ fit: 'press' })
		)
		expect(missing.report.allowanceSource).toBe('none')
		parity(missing.report.requestedClearancePerSideMm, 0)
		expect(missing.report.allowanceDiagnostic).toContain('missing calibration')
		parity(missing.report.sampledBoreDiameterMm, 10)
	})

	it('resolves an explicit zero allowance override independently of automatic selection', async () => {
		const zero = await withFixtureContext(
			sharedValues('petg', { 'lib:tsculpt/manufacturing:Input allowance per side': 0.4 }),
			() => fixture.evaluateFixturePair({ clearance: 0 })
		)
		expect(zero.report.allowanceSource).toBe('explicit')
		parity(zero.report.requestedClearancePerSideMm, 0)
		parity(zero.report.sampledBoreDiameterMm, 10)
		const automatic = await withFixtureContext(
			sharedValues('petg', { 'lib:tsculpt/manufacturing:Input allowance per side': 0.4 }),
			() => fixture.evaluateFixturePair()
		)
		expect(automatic.report.allowanceSource).toBe('explicit')
		parity(automatic.report.requestedClearancePerSideMm, 0.4)
	})

	it('distinguishes saved automatic and explicit numeric allowance states', async () => {
		const explicitZero = await withFixtureContext(
			sharedValues('petg', {
				'lib:tsculpt/manufacturing:Input allowance mode': 'explicit',
				'lib:tsculpt/manufacturing:Input allowance per side': 0,
			}),
			() => fixture.evaluateFixturePair()
		)
		expect(explicitZero.report.allowanceSource).toBe('explicit')
		parity(explicitZero.report.requestedClearancePerSideMm, 0)
		parity(explicitZero.report.sampledBoreDiameterMm, 10)

		const legacyZero = await withFixtureContext(
			sharedValues('petg', {
				'lib:tsculpt/manufacturing:Input allowance per side': 0,
			}),
			() => fixture.evaluateFixturePair()
		)
		expect(legacyZero.report.allowanceSource).toBe('calibration')
		parity(legacyZero.report.requestedClearancePerSideMm, 0.27)

		const meta = extractParameterMetadata(fixtureSource)
		const modelConfig = Object.fromEntries(
			Object.entries(meta.functions.default ?? {}).filter(([label]) => !label.startsWith('lib:'))
		)
		const libraryConfig = libraryDescriptorsFromModule(fixture).config
		const decodeAllowance = (allowance: string, mode?: string) =>
			decodeStoreParameters(
				`version: 1\nmodel:\n  Pin diameter: 10\nlibraries:\n  tsculpt/manufacturing:\n${mode ? `    Input allowance mode: ${mode}\n` : ''}    Input allowance per side: ${allowance}\n`,
				'allowance.yaml',
				{},
				{ modelConfig, libraryConfig }
			)
		expect(decodeAllowance('0')['lib:tsculpt/manufacturing:Input allowance mode']).toBe(
			'automatic'
		)
		expect(decodeAllowance('0.4')['lib:tsculpt/manufacturing:Input allowance mode']).toBe(
			'explicit'
		)
		expect(
			decodeAllowance('0', 'explicit')['lib:tsculpt/manufacturing:Input allowance mode']
		).toBe('explicit')
	})

	it('isolates concurrent evaluations with different material selections across async work', async () => {
		const wait = (ms: number) => new Promise((res) => setTimeout(res, ms))
		const evaluate = (material: string, delayMs: number) =>
			withFixtureContext(sharedValues(material), async () => {
				await wait(delayMs)
				const before = fixture.evaluateFixturePair()
				await wait(delayMs)
				const after = fixture.evaluateFixturePair()
				return { before: before.report, after: after.report, mass: fixture.fixtureMassGrams() }
			})
		const [pla, petg] = await Promise.all([evaluate('pla', 20), evaluate('petg', 1)])
		parity(pla.before.requestedClearancePerSideMm, 0.12)
		parity(pla.after.requestedClearancePerSideMm, 0.12)
		parity(petg.before.requestedClearancePerSideMm, 0.27)
		parity(petg.after.requestedClearancePerSideMm, 0.27)
		expect(pla.mass).toBeCloseTo(1.24, 6)
		expect(petg.mass).toBeCloseTo(1.27, 6)
	})

	it('applies opt-in compensation once through the shared selection', async () => {
		const outcome = await withFixtureContext(
			sharedValues('petg', {
				'lib:tsculpt/manufacturing:Compensation enabled': true,
				'lib:tsculpt/manufacturing:XY shrinkage': 0.01,
				'lib:tsculpt/manufacturing:Z shrinkage': 0.02,
				'lib:tsculpt/manufacturing:Hole correction per side': 0.1,
				'lib:tsculpt/manufacturing:First-layer relief': 0,
			}),
			() => fixture.fixtureCompensation()
		)
		expect(outcome.first.report.applied).toBe(true)
		expect(outcome.first.report.alreadyApplied).toBe(false)
		expect(outcome.second.report.alreadyApplied).toBe(true)
		parity(outcome.first.report.compensated.sizeMm[0], outcome.second.report.compensated.sizeMm[0])
		expect(outcome.first.report.compensated.sizeMm[0]).not.toBeCloseTo(
			outcome.first.report.nominal.sizeMm[0],
			6
		)
	})

	it('decodes legacy parameter files and reader-produced library values identically', () => {
		// Legacy parameter file without a libraries bucket still decodes.
		const legacyCoatRack = readFileSync(
			'example/parameters/integration/coat-rack.default.yaml',
			'utf8'
		)
		const coatRackMeta = extractParameterMetadata(
			readFileSync('example/coat-rack.sculpt.ts', 'utf8')
		)
		const coatRackModelConfig = Object.fromEntries(
			Object.entries(coatRackMeta.functions.default ?? {}).filter(
				([label]) => !label.startsWith('lib:')
			)
		)
		const legacyStore = decodeStoreParameters(
			legacyCoatRack,
			'coat-rack.default.yaml',
			{},
			{ modelConfig: coatRackModelConfig, libraryConfig: {} }
		)
		expect(Object.keys(legacyStore).length).toBeGreaterThan(0)

		// Viewer store dispatch -> model/lib values -> printing context keys.
		const meta = extractParameterMetadata(fixtureSource)
		const modelConfig = Object.fromEntries(
			Object.entries(meta.functions.default ?? {}).filter(([label]) => !label.startsWith('lib:'))
		)
		const libraryConfig = libraryDescriptorsFromModule(fixture).config
		const doc = `version: 1
model:
  Pin diameter: 10
libraries:
  tsculpt/manufacturing:
    Printer: bambu-a1
    Material: petg
`
		const store = decodeStoreParameters(doc, 'fixture.yaml', {}, { modelConfig, libraryConfig })
		const dispatched = splitDispatchParameters(store as never)
		const printingValues = printingValuesFromValues(dispatched.model)
		expect(printingValues).toMatchObject({
			'lib:tsculpt/manufacturing:Printer': 'bambu-a1',
			'lib:tsculpt/manufacturing:Material': 'petg',
		})
	})

	it('compiles the consumer fixture through the CLI with PLA, PETG and legacy parameter files', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'tsculpt-printing-context-'))
		scratchDirs.push(dir)
		const paramsFile = (name: string, libraries: string) => {
			const file = join(dir, name)
			writeFileSync(
				file,
				`version: 1\nmodel:\n  Pin diameter: 10\n${libraries}`
			)
			return file
		}
		const writeLibraries = (material: string) =>
			`libraries:\n  tsculpt/manufacturing:\n    Printer: bambu-a1\n    Material: ${material}\n`
		const compile = async (label: string, params?: string) => {
			const output = join(dir, `${label}.stl`)
			await compileMesh(fixtureFile, {
				format: 'stl',
				output,
				...(params ? { paramsFile: params } : {}),
			})
			return parseStlVolume(readFileSync(output))
		}
		const plaVolume = await compile(
			'pla',
			paramsFile('pla.yaml', writeLibraries('pla'))
		)
		const petgVolume = await compile(
			'petg',
			paramsFile('petg.yaml', writeLibraries('petg'))
		)
		const legacyVolume = await compile(
			'legacy',
			paramsFile('legacy.yaml', '')
		)
		expect(plaVolume).toBeGreaterThan(0)
		expect(petgVolume).toBeGreaterThan(0)
		expect(legacyVolume).toBeGreaterThan(0)
		// Distinct calibrations produce distinct geometry; legacy (no library
		// selection, calibration miss) keeps the nominal stock bore.
		expect(petgVolume).toBeGreaterThan(plaVolume)
		expect(legacyVolume).not.toBeCloseTo(plaVolume, 1)
	})

	it('evaluates function calibrationRecords exports inside the CLI printing context', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'tsculpt-printing-context-fn-'))
		scratchDirs.push(dir)
		const paramsFile = (material: string) => {
			const file = join(dir, `${material}.yaml`)
			writeFileSync(
				file,
				`version: 1\nlibraries:\n  tsculpt/manufacturing:\n    Printer: bambu-a1\n    Material: ${material}\n`
			)
			return file
		}
		const compile = async (material: string) => {
			const output = join(dir, `${material}.stl`)
			await compileMesh(functionFixtureFile, {
				format: 'stl',
				output,
				paramsFile: paramsFile(material),
			})
			return parseStlVolume(readFileSync(output))
		}
		const plaVolume = await compile('pla')
		const petgVolume = await compile('petg')
		// If the function export were called outside the context, both
		// materials would fall back to the PLA record or miss calibration.
		expect(petgVolume).toBeGreaterThan(plaVolume)
	})
})
