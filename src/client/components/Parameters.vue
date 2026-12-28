<template>
	<div class="parameter-workspace-toolbar">
		<input
			v-model="search"
			type="search"
			class="parameter-search"
			placeholder="Search parameters…"
			aria-label="Search parameters"
		/>
		<label class="relevant-only">
			<input v-model="relevantOnly" type="checkbox" />
			Relevant only
		</label>
		<div class="parameter-file-actions">
			<select
				v-model="parameterSaveScope"
				class="parameter-file-scope"
				data-testid="parameter-save-scope"
				aria-label="Save parameters scope"
				title="Save the full document or a single bucket (model / generation / libraries)"
			>
				<option value="full">Full</option>
				<option value="model">Model</option>
				<option value="generation">Generation</option>
				<option value="libraries">Libraries</option>
			</select>
			<Button
				icon="pi pi-save"
				label="Save…"
				size="small"
				text
				data-testid="parameter-save"
				aria-label="Save parameters…"
				title="Save parameters as a portable YAML/JSON document (full or the selected bucket)"
				@click="() => saveParameters(parameterSaveScope)"
			/>
			<select
				v-model="parameterLoadScope"
				class="parameter-file-scope"
				data-testid="parameter-load-scope"
				aria-label="Load parameters scope"
				title="Apply a full document or only the selected bucket from it"
			>
				<option value="full">Full</option>
				<option value="model">Model</option>
				<option value="generation">Generation</option>
				<option value="libraries">Libraries</option>
			</select>
			<Button
				icon="pi pi-folder-open"
				label="Load…"
				size="small"
				text
				data-testid="parameter-load"
				aria-label="Load parameters…"
				title="Load a portable YAML/JSON parameter document (prior settings retained on error)"
				@click="loadParameters"
			/>
			<input
				ref="parameterFileInput"
				type="file"
				accept=".yaml,.yml,.json"
				class="parameter-file-input"
				aria-label="Parameter file"
				@change="onParameterFile"
			/>
		</div>
	</div>
	<div v-if="parameterFileError" class="parameter-validation-errors" role="alert">
		{{ parameterFileError }}
	</div>
	<div v-if="validationErrors.length" class="parameter-validation-errors" role="alert">
		<div v-for="(err, i) in validationErrors" :key="i">{{ err }}</div>
		<small>Last valid result retained.</small>
	</div>
	<Accordion :multiple="true" v-model:value="shown">
		<AccordionPanel v-for="section in sections" :key="section.id" :value="section.id">
			<AccordionHeader>
				{{ section.label }}
				<Button
					v-if="shown.includes(section.id)"
					icon="pi pi-refresh"
					class="p-button-text p-button-sm right-button"
					@click.stop="resetSection(section.config)"
					:disabled="!hasChanges(section.config)"
					:aria-label="`Reset ${section.label.toLowerCase()} to defaults`"
					:title="`Reset ${section.label.toLowerCase()} to defaults`"
				/>
			</AccordionHeader>
			<AccordionContent>
				<ParameterGroup
					v-for="root in section.roots"
					:key="`${root.key}`"
					:node="root"
					:root-key="root.key"
					:parameters="parameters"
					:effective-values="effectiveValues"
					@update:parameter="updateParameter"
				/>
			</AccordionContent>
		</AccordionPanel>
		<AccordionPanel value="parameters" v-if="parametersConfig === false">
			<AccordionHeader>Parameters</AccordionHeader>
			<AccordionContent>
				<h2>No Parameters Available</h2>
			</AccordionContent>
		</AccordionPanel>
		<AccordionPanel value="statistics">
			<AccordionHeader>Status</AccordionHeader>
			<AccordionContent>
				<table class="statistics-table">
					<tbody>
						<tr v-for="item in statistics" :key="item.field" :class="item.cssClass">
							<th>{{ item.field }}</th>
							<td>{{ item.value }}</td>
						</tr>
					</tbody>
				</table>
				<div v-if="meshRepairable && !isRepaired" class="repair-section">
					<Button
						label="🔧 Repair"
						class="p-button-sm"
						@click="$emit('repair')"
						title="Attempt to repair this mesh (flip normals, remove degenerate faces, fill holes)"
					/>
				</div>
				<div v-else-if="isRepaired && repairReport" class="repair-section repaired">
					<span class="repair-summary">🔧 {{ repairReportText(repairReport) }}</span>
					<Button
						label="Revert"
						class="p-button-text p-button-sm"
						@click="$emit('revert')"
					/>
				</div>
			</AccordionContent>
		</AccordionPanel>
	</Accordion>
</template>

<script setup lang="ts">
import { canonicalStatusCounts } from '@client/lib/pack'
import {
	type ParameterBucket,
	decodeStoreParameters,
	downloadParameterText,
	encodeStoreParameters,
	readParameterFile,
} from '@client/lib/parameter-files'
import { modelParameterPrefix } from '@client/lib/preview-controller'
import { localStored } from '@client/lib/stores'
import { deepEqual } from '@client/lib/utils'
import { hasUnresolvedMetadata } from '@tsculpt'
import { repairReportText } from '@tsculpt'
import type {
	AMesh,
	GenerationParameters,
	GeometryStats,
	ParametersConfig,
	RepairReport,
} from '@tsculpt'
import {
	type ClassifiedParameter,
	buildParameterGroupTree,
	classifyParameters,
	derivedReadsForExport,
	evaluateDerivedParameters,
	libraryReachabilityDiscovery,
	parameterSnapshotKey,
	reachabilityDiscovery,
	splitParameterConfigs,
	validationErrorsForEvaluation,
} from '@tsculpt'
import { globalsConfig } from '@tsculpt/globals'
import { computed, ref, watch } from 'vue'
import { AcceptedWaitable, awaited, hasResult } from './Await.vue'
import ParameterGroup from './ParameterGroup.vue'

export interface WorkspaceReachability {
	labels: Record<string, 'active' | 'conditional'>
	globals: Record<string, 'active' | 'conditional'>
	imports: string[]
	sources: string[]
	derived?: Record<string, string[]>
	uncertain: boolean
}

const printabilityLabels: Record<string, string> = {
	printable: '\u2705 Printable',
	'not-watertight': '\u26A0\uFE0F Not watertight (has holes)',
	'non-manifold': '\u26A0\uFE0F Non-manifold edges',
	'inconsistent-orientation': '\u26A0\uFE0F Inconsistent orientation (reversed faces)',
	degenerate: '\u274C Degenerate mesh',
}

const printabilityClasses: Record<string, string> = {
	printable: 'status-ok',
	'not-watertight': 'status-warning',
	'non-manifold': 'status-warning',
	'inconsistent-orientation': 'status-warning',
	degenerate: 'status-error',
}

const shown = localStored('parameters-shown', ['parameters'])
const props = defineProps<{
	/** Repaired mesh only; plain previews pass worker stats instead (no main-thread analyze). */
	viewed?: AcceptedWaitable<AMesh>
	stats?: GeometryStats | null
	vertexCount?: number
	faceCount?: number
	parameters: GenerationParameters
	parametersConfig: ParametersConfig | false
	/** Optional namespaced library buckets (`lib:<pkg>:<label>` keys). */
	libraryConfig?: ParametersConfig
	/** Optional alias migrations for renamed model labels (old -> new) applied on load. */
	paramAliases?: Record<string, string>
	selectedExport?: string
	reachability?: Record<string, WorkspaceReachability>
	/** Keys read by the host's last render evaluation (per-evaluation generation/model read set from the worker); merged only with active-context derived reads — never the raw config-dependency closure. */
	readKeys?: readonly string[]
	isRepaired?: boolean
	repairReport?: RepairReport | null
}>()

const emit = defineEmits<{
	'update:parameters': [value: GenerationParameters]
	repair: []
	revert: []
}>()
const statistics = computed(() => {
	const viewed = awaited(props.viewed)
	const workerStats = props.stats ?? null
	if (!workerStats && !hasResult(viewed)) return []
	// Worker-provided stats for plain previews; analyze only repaired meshes.
	// Guard above ensures a mesh is present whenever workerStats is absent.
	const stats = workerStats ?? (viewed as AMesh).analyze()
	// Counts come from the same canonical stats (worker stats describe the
	// deduped/unpacked mesh), falling back to prop/viewed counts only when
	// no stats are available — never raw pack lengths over canonical stats.
	const basic = canonicalStatusCounts(
		stats,
		props.vertexCount ?? (hasResult(viewed) ? viewed.vectors.length : undefined),
		props.faceCount ?? (hasResult(viewed) ? viewed.faces.length : undefined)
	)
	const entries: { field: string; value: string | number; cssClass?: string }[] = Object.entries(
		basic
	).map(([field, value]) => ({ field, value }))
	const fmt = (n: number) => (n < 0.01 && n > -0.01 ? '~0' : n.toFixed(2))
	const [sizeX, sizeY, sizeZ] = stats.boundingBox.size

	entries.push(
		{
			field: 'watertight',
			value: stats.isWatertight ? '\u2713 Yes' : '\u2717 No',
			cssClass: stats.isWatertight ? '' : 'status-warning',
		},
		{
			field: 'manifold',
			value: stats.isManifold ? '\u2713 Yes' : '\u2717 No',
			cssClass: stats.isManifold ? '' : 'status-error',
		},
		{
			field: 'printability',
			value: printabilityLabels[stats.printability] ?? stats.printability,
			cssClass: printabilityClasses[stats.printability] ?? '',
		},
		{ field: 'dimensions', value: `${fmt(sizeX)} \u00d7 ${fmt(sizeY)} \u00d7 ${fmt(sizeZ)}` },
		{ field: 'surface area', value: fmt(stats.surfaceArea) },
		{ field: 'volume', value: fmt(stats.volume) }
	)
	if (stats.boundaryEdges > 0) {
		entries.push({
			field: 'holes (boundary edges)',
			value: stats.boundaryEdges,
			cssClass: 'status-warning',
		})
	}
	if (stats.nonManifoldEdges > 0) {
		entries.push({
			field: 'non-manifold edges',
			value: stats.nonManifoldEdges,
			cssClass: 'status-error',
		})
	}
	if (!stats.isConsistentOrientation) {
		entries.push({
			field: 'inconsistent orientation edges',
			value: stats.inconsistentOrientationEdges,
			cssClass: 'status-warning',
		})
	}
	if (stats.degenerateFaces > 0) {
		entries.push({
			field: 'degenerate faces',
			value: stats.degenerateFaces,
			cssClass: 'status-error',
		})
	}
	if (stats.invalidIndices > 0) {
		entries.push({
			field: 'invalid face indices',
			value: stats.invalidIndices,
			cssClass: 'status-error',
		})
	}
	if (stats.nonFiniteVertices > 0) {
		entries.push({
			field: 'non-finite vertices',
			value: stats.nonFiniteVertices,
			cssClass: 'status-error',
		})
	}

	return entries
})

const meshRepairable = computed(() => {
	if (props.stats) return props.stats.printability !== 'printable'
	const viewed = awaited(props.viewed)
	if (!hasResult(viewed)) return false
	return viewed.analyze().printability !== 'printable'
})

const search = ref('')
const relevantOnly = ref(false)
const validationErrors = ref<string[]>([])
const lastValidLabels = ref<Record<string, unknown> | null>(null)
const parameterFileInput = ref<HTMLInputElement | null>(null)
const parameterFileError = ref<string | null>(null)
/** Full save/load by default; the scope selectors switch to a single bucket. */
const parameterSaveScope = ref<ParameterBucket>('full')
const parameterLoadScope = ref<ParameterBucket>('full')

type ParameterFileScope = 'full' | ParameterBucket

function saveParameters(scope: ParameterFileScope = parameterSaveScope.value) {
	parameterFileError.value = null
	try {
		const format =
			window.prompt('Save parameters as YAML or JSON?', 'yaml') === 'json' ? 'json' : 'yaml'
		const bucket: ParameterBucket = scope === 'full' ? 'full' : scope
		const text = encodeStoreParameters(props.parameters, format, bucket)
		const suffix = bucket === 'full' ? 'parameters' : bucket
		downloadParameterText(text, `${suffix}.${format === 'json' ? 'json' : 'yaml'}`)
	} catch (error) {
		parameterFileError.value = error instanceof Error ? error.message : String(error)
	}
}

function loadParameters() {
	parameterFileError.value = null
	parameterFileInput.value?.click()
}

async function onParameterFile(event: Event) {
	const input = event.target as HTMLInputElement
	const file = input.files?.[0]
	input.value = ''
	if (!file) return
	parameterFileError.value = null
	try {
		const text = await readParameterFile(file)
		// Atomic + semantic: decode and validate against the declared
		// model/library/generation configs first; only a valid document emits
		// new parameters (unknown labels, wrong types, unit/bound violations
		// report the document path and retain prior settings). The load scope
		// selects the full document or a single bucket to apply. The model
		// config is the union across exports (inactive labels from other
		// exports are valid and preserved), not just the selected entry.
		const parts = splitParameterConfigs(unionModelConfig.value, props.libraryConfig)
		const modelConfig: ParametersConfig = {}
		for (const [key, cfg] of Object.entries(parts.model)) {
			modelConfig[
				key.startsWith(modelParameterPrefix) ? key.slice(modelParameterPrefix.length) : key
			] = cfg
		}
		const next = decodeStoreParameters(
			text,
			file.name,
			props.parameters,
			parameterLoadScope.value,
			{
				modelConfig,
				libraryConfig: parts.library,
				generationConfig: globalsConfig,
				aliases: props.paramAliases,
			}
		)
		emit('update:parameters', next as typeof props.parameters)
	} catch (error) {
		parameterFileError.value = error instanceof Error ? error.message : String(error)
	}
}

function discoveryFor(label: string, kind: 'label' | 'global') {
	return reachabilityDiscovery(props.reachability, label, kind)
}

const labelValues = computed(() => {
	const out: Record<string, unknown> = {}
	for (const [key, value] of Object.entries(props.parameters)) {
		if (key.startsWith(modelParameterPrefix)) out[key.slice(modelParameterPrefix.length)] = value
		else out[key] = value
	}
	return out
})

const unionModelConfig = computed<ParametersConfig>(() => {
	const parts = splitParameterConfigs(props.parametersConfig, props.libraryConfig)
	const out: ParametersConfig = {}
	for (const [key, config] of Object.entries(parts.model)) {
		out[key.startsWith(modelParameterPrefix) ? key.slice(modelParameterPrefix.length) : key] =
			config
	}
	for (const [key, config] of Object.entries(parts.library)) out[key] = config
	return out
})

const derivedEvaluation = computed(() =>
	evaluateDerivedParameters(
		unionModelConfig.value,
		labelValues.value,
		lastValidLabels.value ?? undefined
	)
)

watch(
	derivedEvaluation,
	(ev) => {
		// Report failures on initial load too (e.g. a cyclic config), not only after an edit.
		// Guard assignments: this watcher also feeds lastValidLabels, which
		// derivedEvaluation reads — unconditional writes would recurse forever
		// ("Maximum recursive updates exceeded").
		const errs = validationErrorsForEvaluation(ev)
		if (JSON.stringify(errs) !== JSON.stringify(validationErrors.value))
			validationErrors.value = errs
		if (
			ev.ok &&
			parameterSnapshotKey(ev.values) !== parameterSnapshotKey(lastValidLabels.value ?? {})
		)
			lastValidLabels.value = { ...ev.values }
	},
	{ immediate: true }
)

/** Derived/read-only values keyed by full store key, for ParameterGroup display. */
const effectiveValues = computed(() => {
	const ev = derivedEvaluation.value
	const source = ev.ok || !lastValidLabels.value ? ev.values : lastValidLabels.value
	const out: Record<string, any> = {}
	for (const [label, value] of Object.entries(source)) {
		out[modelParameterPrefix + label] = value
		out[label] = value
	}
	return out
})

const sections = computed(() => {
	const parts = splitParameterConfigs(props.parametersConfig, props.libraryConfig)
	if (!props.parametersConfig) return []

	// Controls with unresolved metadata (raw default OR raw bound/choice) are
	// hidden: they stay executable only in their original function.
	const visibleModel = Object.fromEntries(
		Object.entries(parts.model).filter(([, config]) => !hasUnresolvedMetadata(config))
	)
	const visibleLibrary = Object.fromEntries(
		Object.entries(parts.library).filter(([, config]) => !hasUnresolvedMetadata(config))
	)
	const modelEntries = Object.entries(visibleModel).map(([key, config]) => ({
		key,
		label: key.startsWith(modelParameterPrefix) ? key.slice(modelParameterPrefix.length) : key,
		config,
		source: 'model' as const,
	}))
	const libraryEntries = Object.entries(visibleLibrary).map(([key, config]) => ({
		key,
		label: key.replace(/^lib:[^:]+:/, ''),
		config,
		source: 'library' as const,
		namespace: config.namespace ?? key.split(':')[1],
	}))
	const globalEntries = Object.entries(globalsConfig).map(([key, config]) => ({
		key,
		label: key,
		config,
		source: 'builtin' as const,
	}))
	const discovery: Record<string, any> = {}
	for (const e of modelEntries) {
		const d = discoveryFor(e.label, 'label')
		if (d) discovery[e.key] = d
	}
	for (const e of libraryEntries) {
		// Library controls are classified by package source (reachability.sources),
		// not by label: an export that never references the package hides them.
		const pkg = e.namespace ?? e.key.split(':')[1]
		const d = pkg
			? libraryReachabilityDiscovery(props.reachability, pkg)
			: discoveryFor(e.label, 'label')
		if (d) discovery[e.key] = d
	}
	for (const e of globalEntries) {
		const d = discoveryFor(e.key, 'global')
		if (d) discovery[e.key] = d
	}
	// Keep real render reads separate from derived reads. Render reads come
	// from the host's last render of the selected entry (worker generation
	// keys). Derived reads were evaluated over the *union* config (all
	// exports + libraries), so they are scoped to controls the selected
	// export actually reaches before they may refine active/conditional.
	// Neither kind may override an export that does not reach a control.
	const readKeys = new Set<string>(props.readKeys ?? [])
	const derivedReadKeys = new Set<string>()
	for (const label of derivedReadsForExport(
		derivedEvaluation.value.reads,
		props.reachability,
		props.selectedExport
	)) {
		if (label.startsWith('lib:')) {
			// Library reads are namespaced: never add a bare stripped-label
			// fallback that could collide with a model control.
			derivedReadKeys.add(label)
		} else {
			derivedReadKeys.add(modelParameterPrefix + label)
			derivedReadKeys.add(label)
		}
	}
	const classifyOpts = {
		selectedExport: props.selectedExport,
		discovery,
		readKeys,
		derivedReadKeys,
		search: search.value || undefined,
		relevantOnly: relevantOnly.value,
		values: labelValues.value,
	}
	const modelClassified: ClassifiedParameter[] = classifyParameters({
		entries: [...modelEntries, ...libraryEntries],
		...classifyOpts,
	})
	const globalClassified: ClassifiedParameter[] = classifyParameters({
		entries: globalEntries,
		...classifyOpts,
	})
	return [
		{
			id: 'parameters',
			label: 'Model parameters',
			config: {
				...visibleModel,
				...visibleLibrary,
			},
			roots: buildParameterGroupTree(modelClassified),
		},
		{
			id: 'globals',
			label: 'Global parameters',
			config: globalsConfig,
			roots: buildParameterGroupTree(globalClassified),
		},
	].filter((section) => section.roots.length > 0)
})

const updateParameter = (name: string, value: any) => {
	if (deepEqual(props.parameters[name], value)) return
	const candidate = { ...props.parameters, [name]: value }
	// Validate/derive on labels; on failure retain the last valid result and
	// do not emit the broken snapshot.
	const candidateLabels: Record<string, unknown> = {}
	for (const [key, v] of Object.entries(candidate)) {
		candidateLabels[
			key.startsWith(modelParameterPrefix) ? key.slice(modelParameterPrefix.length) : key
		] = v
	}
	const ev = evaluateDerivedParameters(
		unionModelConfig.value,
		candidateLabels,
		lastValidLabels.value ?? undefined
	)
	if (!ev.ok) {
		validationErrors.value = ev.errors.length ? ev.errors : ev.issues.map((i) => i.message)
		return
	}
	validationErrors.value = []
	lastValidLabels.value = { ...ev.values }
	const next = { ...candidate }
	for (const [label, config] of Object.entries(unionModelConfig.value)) {
		if (config.derived && label in ev.values) {
			// Per-label only: editing any parameter must not re-key model
			// derived values as library values (and vice versa).
			const storeKey = label.startsWith('lib:') ? label : modelParameterPrefix + label
			next[storeKey] = ev.values[label]
		}
	}
	emit('update:parameters', next)
}

function resetSection(config: ParametersConfig) {
	const next = { ...props.parameters }
	for (const [name, param] of Object.entries(config)) {
		next[name] = Array.isArray(param.default) ? [...param.default] : param.default
	}
	validationErrors.value = []
	emit('update:parameters', next)
}

function hasChanges(config: ParametersConfig) {
	return Object.entries(config).some(([name, param]) => {
		const current = props.parameters[name]
		return current !== undefined && !deepEqual(current, param.default)
	})
}
</script>
<style lang="sass">
.parameter-workspace-toolbar
	display: flex
	gap: 0.75rem
	align-items: center
	padding: 0.5rem

.parameter-search
	flex: 1
	min-width: 0

.parameter-file-actions
	display: flex
	gap: 0.25rem
	align-items: center

.parameter-file-scope
	font-size: 0.75rem
	padding: 0.25rem
	max-width: 7rem

.parameter-file-input
	display: none

.relevant-only
	font-size: 0.8rem
	white-space: nowrap

.parameter-validation-errors
	margin: 0.5rem
	padding: 0.5rem
	border: 1px solid var(--red-500, #ef4444)
	border-radius: 4px
	color: var(--red-500, #ef4444)
	font-size: 0.8rem

.right-button
	margin-left: auto
	margin-right: .5rem

.statistics-table
	width: 100%
	border-collapse: collapse
	margin: 0.5rem 0

	th
		font-weight: 600
		color: var(--text-color-secondary)
		padding: 0.25rem 0.5rem 0.25rem 0
		width: 40%
		text-align: right

	td
		padding: 0.25rem 0
		color: var(--text-color)
		font-family: var(--font-family-mono)

.status-ok
	color: #22c55e !important
	td, th
		color: #22c55e !important

.status-warning
	color: #eab308 !important
	td, th
		color: #eab308 !important

.status-error
	color: #ef4444 !important
	td, th
		color: #ef4444 !important

.repair-section
	margin-top: 0.75rem
	padding: 0.5rem 0
	display: flex
	align-items: center
	gap: 0.5rem

	&.repaired
		flex-wrap: wrap

.repair-summary
	font-size: 0.8rem
	color: var(--text-color-secondary)
	flex: 1
	min-width: 0

.param-group-header
	font-size: 0.75rem
	font-weight: 700
	text-transform: uppercase
	letter-spacing: 0.05em
	color: var(--primary-color)
	padding: 0.6rem 0 0.2rem 0
	margin-top: 0.3rem
	border-bottom: 1px solid var(--surface-border)

	&:first-child
		margin-top: 0
</style>
