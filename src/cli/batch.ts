import { mkdir, readFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'
import {
	type ParameterVariantCombination,
	type ResolvedParameterPreset,
	composeParameterPresets,
	expandParameterPresetAxes,
	expandParameterPresetVariants,
	parameterPresetMap,
	parseParameterPresetDocumentText,
} from '../core/configuration-presets'
import { MANUFACTURING_PACKAGE, implicitManufacturingParameters } from '../core/manufacturing'
import {
	type ParameterSnapshot,
	decodeParameterDocument,
	parseParameterDocumentText,
} from '../core/parameter-files'
import { formatParameterConflicts } from '../core/types/parameters'
import { libraryDescriptorsFromModule } from '../meta'
import { extractParameterMetadata } from '../vite/paramMetadata'
import {
	type CompileOptions,
	type ResolvedCompileParameters,
	compileMesh,
	importSculptModule,
	preflightLibraryConfig,
	resolveCompileParameters,
	writeAtomicFile,
} from './compiler'

/**
 * Batch compilation over configuration presets (add-configuration-presets,
 * task 1.4): finite named axes (or explicit named variants) expand into
 * combinations in declaration order; every combination × selected export is
 * preflighted — presets resolved (cycles/unknown/incompatible fail here),
 * exports checked, output names rendered and checked for duplicates — before
 * any geometry is evaluated or written. Evaluation then runs variant by
 * variant with isolated snapshots: a failed variant is reported by name and
 * does not stop the others. A JSON manifest maps every successful output to
 * its resolved settings and winning sources, in repeatable plan order.
 */

export interface BatchCombinationPlanInput {
	name: string
	axisValues: Record<string, string>
	presetNames: string[]
	exports?: string[]
	resolved: ResolvedParameterPreset
	/** Effective snapshot/sources after all layers (for the manifest). */
	effective?: { snapshot: ParameterSnapshot; sources: Record<string, string> }
}

export interface BatchOutputPlan {
	variant: string
	exportName: string
	/** Pattern-rendered output path, relative to the output directory. */
	output: string
	absoluteOutput: string
	combination: BatchCombinationPlanInput
}

export interface BatchManifestEntry {
	variant: string
	/**
	 * Axis assignment of this combination (empty for explicit variants).
	 * Recorded alongside `variant` so manifest identity stays correct even
	 * when a joined name would be ambiguous.
	 */
	axes: Record<string, string>
	export: string
	output: string
	presets: string[]
	values: Record<string, unknown>
	generation: Record<string, unknown>
	libraries: Record<string, Record<string, unknown>>
	sources: Record<string, string>
}

export interface BatchManifestFailure {
	variant: string
	export: string
	error: string
}

export interface BatchManifest {
	version: 1
	file: string
	format: string
	entries: BatchManifestEntry[]
	failures: BatchManifestFailure[]
}

export interface BatchRunOptions {
	presetsFile: string
	outDir: string
	manifest?: string
	outputPattern?: string
	format?: CompileOptions['format']
	exports?: string[]
	/**
	 * Fallback export applied after CLI `--export` and the document's
	 * `exports` (the project `defaultExport` / first `--export` value when
	 * run through the compile command). Falls back to `'default'` when unset.
	 */
	defaultExport?: string
	variants?: string[]
	presetLocks?: string[]
	params?: Record<string, unknown>
	inlineParams?: Record<string, unknown>
	paramsFile?: string
	libraryConfig?: CompileOptions['libraryConfig']
	verbose?: CompileOptions['verbose']
}

const DEFAULT_OUTPUT_PATTERN = '{variant}-{export}.{ext}'

function renderOutputPattern(
	pattern: string,
	plan: { variant: string; exportName: string; axisValues: Record<string, string> },
	format: string
): string {
	return pattern.replace(/\{([a-zA-Z]+)(?::([^}]+))?\}/g, (_match, key: string, arg?: string) => {
		if (key === 'variant') return plan.variant
		if (key === 'export') return plan.exportName
		if (key === 'ext') return format
		if (key === 'axis') {
			if (!arg || !(arg in plan.axisValues))
				throw new Error(
					`batch output pattern references unknown axis "${arg ?? ''}" for variant "${plan.variant}" (axes: ${Object.keys(plan.axisValues).join(', ') || 'none'})`
				)
			return plan.axisValues[arg]!
		}
		throw new Error(`unknown batch output pattern placeholder {${key}}`)
	})
}

/**
 * Pure output planning: render every combination × export output name and
 * preflight duplicates, escapes outside the output directory, and manifest
 * collisions — naming both offending combinations on a duplicate. Throws
 * before anything is evaluated or written when called by `runBatch`.
 */
export function planBatchOutputs(args: {
	combinations: BatchCombinationPlanInput[]
	exports: readonly string[]
	outDir: string
	pattern?: string
	format: string
	manifestPath?: string
}): { plans: BatchOutputPlan[]; manifestPath: string } {
	const pattern = args.pattern ?? DEFAULT_OUTPUT_PATTERN
	const outDir = resolve(args.outDir)
	const manifestPath = resolve(args.manifestPath ?? `${outDir}/manifest.json`)
	if (isAbsolute(pattern) || /^[a-zA-Z]:/.test(pattern))
		throw new Error(`batch output pattern "${pattern}" must be relative to the output directory`)
	const plans: BatchOutputPlan[] = []
	const byOutput = new Map<string, BatchOutputPlan>()
	const describeCombination = (c: BatchCombinationPlanInput): string => {
		const axes = Object.entries(c.axisValues ?? {})
			.map(([axis, value]) => `${axis}=${value}`)
			.join(', ')
		return axes ? `variant "${c.name}" (${axes})` : `variant "${c.name}"`
	}
	for (const combination of args.combinations) {
		const exportsForCombo = combination.exports?.length ? combination.exports : args.exports
		for (const exportName of exportsForCombo) {
			const output = renderOutputPattern(
				pattern,
				{ variant: combination.name, exportName, axisValues: combination.axisValues },
				args.format
			)
			const absoluteOutput = resolve(outDir, output)
			// The output must be a file strictly inside the output directory:
			// an empty or `"."` pattern (or axis value) resolves to `outDir`
			// itself, which preflight must reject instead of letting evaluation
			// try to write geometry to the directory path.
			if (absoluteOutput === outDir)
				throw new Error(
					`batch variant "${combination.name}" (export "${exportName}"): output path "${output}" resolves to the output directory itself (${outDir}); outputs must be files inside the output directory`
				)
			if (!absoluteOutput.startsWith(outDir + sep))
				throw new Error(
					`batch output "${output}" for variant "${combination.name}" (export "${exportName}") escapes the output directory ${outDir}`
				)
			const plan: BatchOutputPlan = {
				variant: combination.name,
				exportName,
				output,
				absoluteOutput,
				combination,
			}
			const prior = byOutput.get(absoluteOutput)
			if (prior)
				throw new Error(
					`duplicate batch output path "${absoluteOutput}": ${describeCombination(prior.combination)} (export "${prior.exportName}") and ${describeCombination(plan.combination)} (export "${plan.exportName}") both produce it; no files were written`
				)
			if (absoluteOutput === manifestPath)
				throw new Error(
					`batch manifest path "${manifestPath}" collides with the output for variant "${plan.variant}" (export "${plan.exportName}"); no files were written`
				)
			byOutput.set(absoluteOutput, plan)
			plans.push(plan)
		}
	}
	if (!plans.length) throw new Error('batch expansion produced no outputs')
	return { plans, manifestPath }
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error)
}

/**
 * Resolve a relative module specifier to a file on disk, trying the usual
 * TypeScript/JavaScript extensions (and `.js` → `.ts` style swaps).
 * Returns `undefined` when no candidate is readable.
 */
async function resolveRelativeModuleFile(
	fromFile: string,
	specifier: string
): Promise<string | undefined> {
	const base = resolve(dirname(fromFile), specifier)
	const candidates = [base]
	if (/\.(js|mjs|cjs|jsx)$/.test(base)) {
		const stem = base.replace(/\.(js|mjs|cjs|jsx)$/, '')
		candidates.push(`${stem}.ts`, `${stem}.tsx`, `${stem}.mts`, `${stem}.cts`)
	}
	if (!/\.[a-z]+$/i.test(base)) {
		for (const ext of ['.sculpt.ts', '.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'])
			candidates.push(base + ext)
		for (const ext of ['.ts', '.tsx', '.js', '.mjs']) candidates.push(join(base, `index${ext}`))
	}
	for (const candidate of candidates) {
		try {
			await readFile(candidate, 'utf-8')
			return candidate
		} catch {
			// Try the next candidate.
		}
	}
	return undefined
}

/**
 * Statically resolve every runtime export name reachable through
 * `export * from '…'` statements (recursively) for relative specifiers.
 * Returns `null` when any star target is bare, missing, or otherwise not
 * statically resolvable — the caller then falls back to runtime metadata
 * (or fails closed) instead of skipping export validation altogether.
 */
async function resolveStaticStarExports(
	sculptPath: string,
	extracted: ReturnType<typeof extractParameterMetadata>
): Promise<Set<string> | null> {
	const names = new Set<string>()
	const seen = new Set<string>([resolve(sculptPath)])
	const collect = async (
		filePath: string,
		fileExtracted: ReturnType<typeof extractParameterMetadata>,
		includeDefault: boolean
	): Promise<boolean> => {
		for (const name of fileExtracted.exports) {
			if (name === '*') continue
			// `export * from '…'` never re-exports the target's default
			// export; only the root module's own default is available.
			if (!includeDefault && name === 'default') continue
			names.add(name)
		}
		for (const specifier of fileExtracted.starExports ?? []) {
			if (!specifier.startsWith('.')) return false
			const target = await resolveRelativeModuleFile(filePath, specifier)
			if (!target) return false
			if (seen.has(target)) continue
			seen.add(target)
			let targetText: string
			try {
				targetText = await readFile(target, 'utf-8')
			} catch {
				return false
			}
			if (
				!(await collect(target, extractParameterMetadata(targetText, { filePath: target }), false))
			)
				return false
		}
		return true
	}
	return (await collect(sculptPath, extracted, true)) ? names : null
}

/**
 * Run a preset batch: preflight every combination (preset resolution,
 * effective-snapshot validation, export existence, output-name duplicates)
 * before evaluating anything, then compile each output with an isolated
 * snapshot, write the manifest, and finally throw if any named variant
 * failed (successful outputs and the manifest are already on disk).
 */
export async function runBatch(filePath: string, options: BatchRunOptions): Promise<BatchManifest> {
	const format = options.format ?? 'stl'
	if (format === 'separate')
		throw new Error(
			'batch compilation does not support the "separate" multipart format; compile each export separately or use "3mf"'
		)
	const sculptPath = resolve(filePath)
	const fileContent = await readFile(sculptPath, 'utf-8').catch((error: unknown) => {
		throw new Error(`${filePath}: failed to read sculpt file: ${errorMessage(error)}`)
	})
	const extracted = extractParameterMetadata(fileContent, { filePath: sculptPath })
	if (extracted.conflicts.length > 0) throw new Error(formatParameterConflicts(extracted.conflicts))
	if (extracted.discoveryDiagnostics.length > 0)
		throw new Error(`Parameter discovery failed:\n${extracted.discoveryDiagnostics.join('\n')}`)
	const unionConfig: Record<string, import('../core/types/parameters').ParameterConfig> = {}
	for (const fn of Object.values(extracted.functions))
		for (const [label, cfg] of Object.entries(fn)) unionConfig[label] ??= cfg
	// Library descriptors resolved statically from the sculpt source, so
	// every bucket (presets, --params-file, project defaults) is semantically
	// validated during preflight — an out-of-range or unknown library value
	// fails here, before any evaluation or write, instead of mid-batch inside
	// `compileMesh`. When static extraction is incomplete (opaque exports,
	// an unresolvable imported config, star exports) this returns
	// `undefined`; `runBatch` then resolves descriptors fully from the
	// evaluated module metadata before phase 1 (see below) rather than
	// silently skipping library validation.
	const staticPreflightLibConfig = preflightLibraryConfig(
		{ libraryConfig: options.libraryConfig },
		extracted
	)
	const libraryIncomplete =
		options.libraryConfig === undefined && staticPreflightLibConfig === undefined
	const starExported = extracted.exports.includes('*')

	const presetsPath = resolve(options.presetsFile)
	const presetsText = await readFile(presetsPath, 'utf-8').catch((error: unknown) => {
		throw new Error(`${options.presetsFile}: failed to read presets file: ${errorMessage(error)}`)
	})
	const presetDocument = parseParameterPresetDocumentText(presetsText, options.presetsFile)
	if (presetDocument.variants && presetDocument.axes)
		throw new Error(
			`${options.presetsFile}: declares both "variants" and "axes"; remove one so batch expansion is unambiguous`
		)
	const presetMap = parameterPresetMap(presetDocument)
	const locks = [...(presetDocument.locks ?? []), ...(options.presetLocks ?? [])]

	let combinations: ParameterVariantCombination[] = presetDocument.variants
		? expandParameterPresetVariants(presetDocument)
		: expandParameterPresetAxes(presetDocument)
	if (options.variants?.length) {
		const wanted = new Set(options.variants)
		const known = combinations.map((c) => c.name)
		const missing = options.variants.filter((name) => !known.includes(name))
		if (missing.length)
			throw new Error(
				`unknown batch variant(s) ${missing.map((n) => `"${n}"`).join(', ')} (available: ${known.join(', ') || 'none'})`
			)
		combinations = combinations.filter((c) => wanted.has(c.name))
	}

	// Optional `--params-file` document: read once for preflight layering;
	// each `compileMesh` call re-reads it below (same bytes).
	let parameterDocument: ReturnType<typeof decodeParameterDocument> | null = null
	if (options.paramsFile) {
		const docText = await readFile(resolve(options.paramsFile), 'utf-8').catch((error: unknown) => {
			throw new Error(
				`${options.paramsFile}: failed to read parameter file: ${errorMessage(error)}`
			)
		})
		parameterDocument = decodeParameterDocument(
			parseParameterDocumentText(docText, options.paramsFile),
			options.paramsFile
		)
	}

	// Resolve an incomplete static picture fully before phase 1, still
	// before any evaluation or write:
	// - library descriptors: import the sculpt module once and read its
	//   exported descriptors (`libraryDescriptorsFromModule`), so opaque /
	//   imported / re-exported descriptors validate every combination in
	//   phase 1 instead of failing mid-batch after earlier variants wrote;
	// - star exports: resolve relative `export *` targets statically
	//   (recursively); only when that is impossible fall back to the same
	//   one-time runtime import for the actual export names.
	// If the metadata import itself fails, library validation fails closed
	// in phase 1 for any combination carrying library buckets (naming the
	// variant and its library values), and star-export validation fails
	// closed in phase 2 — neither path writes earlier variants first.
	let staticStarExports: Set<string> | undefined
	if (starExported)
		staticStarExports = (await resolveStaticStarExports(sculptPath, extracted)) ?? undefined
	let runtimeModule: Record<string, unknown> | undefined
	let runtimeMetadataError: string | undefined
	if (libraryIncomplete || (starExported && !staticStarExports)) {
		try {
			runtimeModule = await importSculptModule(sculptPath, fileContent)
		} catch (error) {
			runtimeMetadataError = errorMessage(error)
		}
	}
	let preflightLibConfig = staticPreflightLibConfig
	if (libraryIncomplete && runtimeModule) {
		const runtimeDescriptors = libraryDescriptorsFromModule(runtimeModule)
		const implicit = runtimeDescriptors.descriptors.some(
			(descriptor) => descriptor.package === MANUFACTURING_PACKAGE
		)
			? undefined
			: implicitManufacturingParameters(extracted.reachability)
		preflightLibConfig = implicit
			? { ...implicit.config, ...runtimeDescriptors.config }
			: runtimeDescriptors.config
	}

	const baseOptions: CompileOptions = {
		format,
		params: options.params,
		inlineParams: options.inlineParams,
		paramsFile: options.paramsFile,
		libraryConfig: preflightLibConfig,
		verbose: options.verbose,
	}

	// Preflight phase 1: resolve every combination's preset chain and the
	// effective layered snapshot. Cycles, unknown presets and incompatible
	// values fail here — before any evaluation or write.
	const combinationInputs: BatchCombinationPlanInput[] = []
	for (const combination of combinations) {
		let resolvedPreset: ResolvedParameterPreset
		let effective: ResolvedCompileParameters
		try {
			resolvedPreset = composeParameterPresets(combination.presetNames, presetMap, {
				locks,
			})
			effective = resolveCompileParameters(
				{ ...baseOptions, presetSnapshots: [resolvedPreset] },
				unionConfig,
				parameterDocument
			)
			// Fail closed: with an incomplete static descriptor set and a
			// failed metadata import, `resolveCompileParameters` could only
			// portable-check library buckets (config `undefined`). Reject
			// any combination that actually carries library values here —
			// naming the variant and those values — instead of writing
			// earlier variants and failing this one during evaluation.
			if (preflightLibConfig === undefined) {
				const libraryDetails = Object.entries(effective.snapshot.libraries).flatMap(
					([pkg, bucket]) =>
						Object.entries(bucket as Record<string, unknown>).map(
							([label, value]) => `library "${pkg}" parameter "${label}" = ${JSON.stringify(value)}`
						)
				)
				if (libraryDetails.length)
					throw new Error(
						`cannot validate library value(s) (${libraryDetails.join(', ')}) before batch writes: library descriptors are opaque or statically unresolved and runtime metadata import failed (${runtimeMetadataError ?? 'unavailable'})`
					)
			}
		} catch (error) {
			throw new Error(`batch variant "${combination.name}": ${errorMessage(error)}`)
		}
		for (const skipped of resolvedPreset.skipped)
			console.error(
				`Batch variant "${combination.name}": preset "${skipped.preset}" skipped locked field "${skipped.id}" (attempted value ${JSON.stringify(skipped.attemptedValue)} kept from lower layers)`
			)
		const input: BatchCombinationPlanInput = {
			name: combination.name,
			axisValues: combination.axisValues,
			presetNames: combination.presetNames,
			resolved: resolvedPreset,
			effective: { snapshot: effective.snapshot, sources: effective.sources },
		}
		if (combination.exports?.length) input.exports = combination.exports
		combinationInputs.push(input)
	}

	// Preflight phase 2: exports must exist, and output names must be unique
	// and inside the output directory (duplicate error names both combos).
	// Fallback order: CLI `--export`s, then the document's `exports`, then
	// the project `defaultExport` (via `defaultExport`), then `'default'`.
	const defaultExports = options.exports?.length
		? options.exports
		: presetDocument.exports?.length
			? presetDocument.exports
			: options.defaultExport
				? [options.defaultExport]
				: ['default']
	// Available exports come from the module's actual runtime export
	// declarations (`extracted.exports` — type-only exports excluded, so a
	// requested type/interface name fails here instead of after earlier
	// writes) — not only function-valued parameter exports. For star
	// exports the static set is open-ended, so validation uses the
	// statically resolved star targets when possible, otherwise the
	// runtime metadata import's actual export names (requiring a function),
	// and fails closed when neither is available. Validation is
	// unconditional and runs before planning/evaluation.
	const runtimeStarExports =
		starExported && !staticStarExports && runtimeModule
			? new Set(Object.keys(runtimeModule).filter((name) => name !== 'tsculptMetadata'))
			: undefined
	const availableExports: Set<string> | null = !starExported
		? new Set(extracted.exports.filter((name) => name !== '*'))
		: staticStarExports
			? staticStarExports
			: runtimeStarExports
				? runtimeStarExports
				: null
	for (const input of combinationInputs) {
		for (const exportName of input.exports?.length ? input.exports : defaultExports) {
			if (availableExports === null)
				throw new Error(
					`batch variant "${input.name}": export "${exportName}" not found in ${filePath} (star exports could not be resolved statically and runtime metadata import failed: ${runtimeMetadataError ?? 'unavailable'})`
				)
			if (!availableExports.has(exportName))
				throw new Error(
					`batch variant "${input.name}": export "${exportName}" not found in ${filePath} (available: ${[...availableExports].sort().join(', ') || 'none'})`
				)
			if (runtimeStarExports && typeof runtimeModule?.[exportName] !== 'function')
				throw new Error(
					`batch variant "${input.name}": export "${exportName}" not found as a function export in ${filePath} (star-exported value is not callable)`
				)
		}
	}
	const { plans, manifestPath } = planBatchOutputs({
		combinations: combinationInputs,
		exports: defaultExports,
		outDir: options.outDir,
		pattern: options.outputPattern,
		format,
		manifestPath: options.manifest,
	})

	// Evaluation phase: each variant compiles with its own resolved snapshot
	// (`compileMesh` deep-copies layered values per call), so one failure
	// cannot contaminate the others; failures are reported by variant name.
	const entries: BatchManifestEntry[] = []
	const failures: BatchManifestFailure[] = []
	for (const plan of plans) {
		try {
			await mkdir(dirname(plan.absoluteOutput), { recursive: true })
			await compileMesh(filePath, {
				...baseOptions,
				output: plan.absoluteOutput,
				exportName: plan.exportName,
				presetSnapshots: [plan.combination.resolved],
			})
			const effective = plan.combination.effective!
			entries.push({
				variant: plan.variant,
				axes: plan.combination.axisValues,
				export: plan.exportName,
				output: plan.output,
				presets: plan.combination.resolved.chain,
				values: effective.snapshot.model,
				generation: effective.snapshot.generation,
				libraries: effective.snapshot.libraries,
				sources: effective.sources,
			})
		} catch (error) {
			const message = errorMessage(error)
			failures.push({ variant: plan.variant, export: plan.exportName, error: message })
			console.error(
				`Batch variant "${plan.variant}" (export "${plan.exportName}") failed: ${message}`
			)
		}
	}

	const manifest: BatchManifest = {
		version: 1,
		file: filePath,
		format,
		entries,
		failures,
	}
	await mkdir(dirname(manifestPath), { recursive: true })
	await writeAtomicFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)

	if (failures.length)
		throw new Error(
			`batch failed for ${failures.length} of ${plans.length} outputs: ${failures
				.map((f) => `variant "${f.variant}" (export "${f.export}")`)
				.join(', ')}`
		)
	return manifest
}
