<template>
	<div class="parameter-workspace-toolbar">
		<input
			v-model="search"
			type="search"
			class="parameter-search"
			placeholder="Search parameters…"
			aria-label="Search parameters"
		/>
		<Button
			icon="pi pi-filter"
			size="small"
			text
			aria-label="Relevant only"
			title="Relevant only"
			:aria-pressed="relevantOnly"
			@click="relevantOnly = !relevantOnly"
		/>
		<Button
			icon="pi pi-ellipsis-h"
			size="small"
			text
			aria-label="Parameter actions"
			title="Parameter actions"
			:aria-expanded="actionsOpen"
			@click="actionsOpen = !actionsOpen"
		/>
	</div>
	<div v-show="actionsOpen" class="parameter-actions">
		<Button
			v-for="mode in actionModes"
			:key="mode.value"
			:icon="mode.icon"
			size="small"
			text
			:aria-label="mode.label"
			:title="mode.label"
			:aria-pressed="actionMode === mode.value"
			@click="actionMode = mode.value"
		/>
		<template v-if="actionMode === 'presets'">
			<select
				v-model="selectedPreset"
				class="parameter-preset-picker"
				data-testid="preset-select"
				aria-label="Preset"
				title="Select a preset to apply it"
				:disabled="!presetNames.length"
				@change="applyPreset"
			>
				<option value="" disabled>{{ presetNames.length ? 'Choose preset…' : 'No presets' }}</option>
				<option v-for="name in presetNames" :key="name" :value="name">{{ name }}</option>
			</select>
			<Button
				size="small"
				text
				data-testid="preset-load"
				aria-label="Load presets…"
				title="Load presets…"
				@click="presetFileInput?.click()"
			>
				<template #icon>
					<span class="parameter-preset-icon" aria-hidden="true">
						<i class="pi pi-bookmark" /><i class="pi pi-folder-open" />
					</span>
				</template>
			</Button>
			<Button
				size="small"
				text
				data-testid="preset-save"
				aria-label="Save preset…"
				:title="`Save preset… (${parameterSaveScope} scope)`"
				@click="savePreset"
			>
				<template #icon>
					<span class="parameter-preset-icon" aria-hidden="true">
						<i class="pi pi-bookmark" /><i class="pi pi-save" />
					</span>
				</template>
			</Button>
			<Button
				icon="pi pi-history"
				size="small"
				text
				data-testid="preset-restore-last-used"
				aria-label="Restore last-used"
				title="Restore last-used"
				:aria-pressed="restoreLastUsed"
				@click="restoreLastUsed = !restoreLastUsed"
			/>
		</template>
		<template v-else>
			<select
				v-model="parameterFileScope"
				class="parameter-file-scope"
				:data-testid="`parameter-${actionMode}-scope`"
				:aria-label="actionMode === 'save' ? 'Save parameters scope' : 'Load parameters scope'"
			>
				<option value="full">Full</option>
				<option value="model">Model</option>
				<option value="generation">Generation</option>
				<option value="libraries">Libraries</option>
			</select>
			<Button
				v-if="actionMode === 'save'"
				icon="pi pi-save"
				size="small"
				text
				data-testid="parameter-save"
				aria-label="Save parameter file…"
				title="Save parameter file…"
				@click="() => saveParameters(parameterSaveScope)"
			/>
			<Button
				v-else
				icon="pi pi-folder-open"
				size="small"
				text
				data-testid="parameter-load"
				aria-label="Choose parameter file…"
				title="Choose parameter file…"
				@click="loadParameters"
			/>
		</template>
	</div>
	<input
		ref="parameterFileInput"
		type="file"
		accept=".yaml,.yml,.json"
		class="parameter-file-input"
		aria-label="Parameter file"
		@change="onParameterFile"
	/>
	<input
		ref="presetFileInput"
		type="file"
		accept=".yaml,.yml,.json"
		class="parameter-file-input"
		data-testid="preset-file"
		aria-label="Presets file"
		@change="onPresetFile"
	/>
	<div v-if="lockedFieldIds.length" class="parameter-lock-count" data-testid="preset-locks">
		{{ lockedFieldIds.length }} locked
	</div>
	<div v-if="presetMessage" class="parameter-preset-message" role="status">{{ presetMessage }}</div>
	<div v-if="presetError" class="parameter-validation-errors" role="alert">{{ presetError }}</div>
	<ul v-if="presetSkipped.length" class="parameter-preset-skipped" data-testid="preset-skipped">
		<li v-for="skip in presetSkipped" :key="skip.id">
			Skipped locked {{ skip.id }}: preset tried {{ formatPresetValue(skip.attemptedValue) }}, kept
			{{ formatPresetValue(skip.keptValue) }}
		</li>
	</ul>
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
					:locked-ids="lockedFieldIds"
					@update:parameter="updateParameter"
					@update:locked="onToggleLock"
				/>
			</AccordionContent>
		</AccordionPanel>
		<AccordionPanel value="parameters" v-if="parametersConfig === false">
			<AccordionHeader>Parameters</AccordionHeader>
			<AccordionContent>
				<h2>No Parameters Available</h2>
			</AccordionContent>
		</AccordionPanel>
		<AccordionPanel value="notes" v-if="noteList.length">
			<AccordionHeader>Notes</AccordionHeader>
			<AccordionContent>
				<div class="model-notes" data-testid="model-notes">
					<div
						v-for="(noteText, index) in noteList"
						:key="index"
						class="model-note"
						v-html="renderMarkdown(noteText)"
					/>
				</div>
			</AccordionContent>
		</AccordionPanel>
		<AccordionPanel value="statistics">
			<AccordionHeader>
				<span class="status-header">
					<span>Status</span>
					<span
						v-if="diagnosticSummary"
						class="status-badges"
						:aria-label="`Model diagnostics: ${diagnosticSummary}`"
					>
						<span
							v-if="diagnosticCounts.error"
							class="status-badge status-badge-error"
							data-severity="error"
							:title="`${diagnosticCounts.error} error${diagnosticCounts.error === 1 ? '' : 's'}`"
						>
							🔴 {{ diagnosticCounts.error }}
						</span>
						<span
							v-if="diagnosticCounts.warning"
							class="status-badge status-badge-warning"
							data-severity="warning"
							:title="`${diagnosticCounts.warning} warning${diagnosticCounts.warning === 1 ? '' : 's'}`"
						>
							🟡 {{ diagnosticCounts.warning }}
						</span>
						<span
							v-if="diagnosticCounts.info"
							class="status-badge status-badge-info"
							data-severity="info"
							:title="`${diagnosticCounts.info} info`"
						>
							🔵 {{ diagnosticCounts.info }}
						</span>
					</span>
				</span>
			</AccordionHeader>
			<AccordionContent>
				<div ref="statusContentRef" class="status-content">
					<section
						v-if="diagnosticList.length"
						class="model-diagnostics"
						data-testid="model-diagnostics"
					>
						<h3>Model diagnostics</h3>
						<ul>
							<li
								v-for="(entry, index) in diagnosticList"
								:key="`${entry.source}-${entry.code}-${index}`"
								:data-severity="entry.severity"
								:aria-label="`${entry.severity}: ${entry.message}`"
							>
								<span class="model-diagnostic-icon" aria-hidden="true">{{ severityIcon(entry.severity) }}</span>
								<span class="model-diagnostic-body">
									<span class="model-diagnostic-message">{{ entry.message }}</span>
									<span class="model-diagnostic-meta">{{ entry.source }}/{{ entry.code }}</span>
								</span>
							</li>
						</ul>
					</section>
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
				</div>
			</AccordionContent>
		</AccordionPanel>
	</Accordion>
</template>

<script setup lang="ts">
import {
	PRESET_SCHEMA_VERSION,
	applyPresetNamesToStore,
	browserPresetStorage,
	decodeStorePresets,
	encodeStorePreset,
	loadLastUsedParameters,
	loadPresetLocks,
	removeLastUsedParameters,
	saveLastUsedParameters,
	savePresetLocks,
} from '@client/lib/configuration-presets'
import { renderMarkdown } from '@client/lib/markdown'
import { canonicalStatusCounts } from '@client/lib/pack'
import {
	type ParameterBucket,
	applySnapshotToStore,
	decodeStoreParameters,
	downloadParameterText,
	encodeStoreParameters,
	readParameterFile,
} from '@client/lib/parameter-files'
import { modelParameterPrefix, overridesFromParameters } from '@client/lib/preview-controller'
import { localStored } from '@client/lib/stores'
import { deepEqual } from '@client/lib/utils'
import {
	hasUnresolvedMetadata,
	mergeNotes,
	normalizeParameterFieldId,
	normalizeParameterSnapshot,
} from '@tsculpt'
import { repairReportText } from '@tsculpt'
import type {
	AMesh,
	GenerationParameters,
	GeometryStats,
	ModelDiagnostic,
	ParameterPresetDocument,
	ParametersConfig,
	RepairReport,
	SkippedPresetField,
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
import { defaultGlobals, globalsConfig } from '@tsculpt/globals'
import { computed, nextTick, onMounted, ref, watch } from 'vue'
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
	/** Sculpt file path scoping last-used state and field locks (configuration presets). */
	fileId?: string
	/** Loaded presets document shared with the host (used by export preset selection). */
	presetDocument?: ParameterPresetDocument | null
	selectedExport?: string
	reachability?: Record<string, WorkspaceReachability>
	/** Keys read by the host's last render evaluation (per-evaluation generation/model read set from the worker); merged only with active-context derived reads — never the raw config-dependency closure. */
	readKeys?: readonly string[]
	isRepaired?: boolean
	repairReport?: RepairReport | null
	diagnostics?: ModelDiagnostic[]
	notes?: string[]
}>()

const emit = defineEmits<{
	'update:parameters': [value: GenerationParameters]
	'update:presetDocument': [value: ParameterPresetDocument | null]
	repair: []
	revert: []
}>()
const statistics = computed(() => {
	const viewed = awaited(props.viewed)
	const workerStats = props.stats ?? null
	if (!workerStats && !hasResult(viewed)) return []
	// Worker-provided stats for plain previews; analyze only repaired meshes.
	// Guard above ensures a mesh is present whenever workerStats is absent.
	const stats = workerStats ?? (viewed as AMesh).analyze({ diagnostics: 'silent' })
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
	return viewed.analyze({ diagnostics: 'silent' }).printability !== 'printable'
})

const diagnosticList = computed<ModelDiagnostic[]>(() => props.diagnostics ?? [])
const noteList = computed(() => mergeNotes(props.notes ?? []))
watch(
	noteList,
	(notes) => {
		if (notes.length && !shown.value.includes('notes')) shown.value = [...shown.value, 'notes']
	},
	{ immediate: true }
)
const diagnosticCounts = computed(() => {
	const counts = { error: 0, warning: 0, info: 0 }
	for (const entry of diagnosticList.value) counts[entry.severity]++
	return counts
})
const diagnosticSummary = computed(() => {
	const c = diagnosticCounts.value
	const parts: string[] = []
	if (c.error) parts.push(`${c.error} error${c.error === 1 ? '' : 's'}`)
	if (c.warning) parts.push(`${c.warning} warning${c.warning === 1 ? '' : 's'}`)
	if (c.info) parts.push(`${c.info} info`)
	return parts.join(', ')
})
function severityIcon(severity: ModelDiagnostic['severity']): string {
	if (severity === 'error') return '🔴'
	if (severity === 'warning') return '🟡'
	return '🔵'
}
const statusContentRef = ref<HTMLElement | null>(null)
const previousErrorKeys = ref<Set<string> | null>(null)
function errorKey(entry: ModelDiagnostic): string {
	return `${entry.source}\u0000${entry.code}\u0000${entry.message}`
}
function expandStatus() {
	if (!shown.value.includes('statistics')) shown.value = [...shown.value, 'statistics']
}
function openStatus() {
	expandStatus()
	nextTick(() => statusContentRef.value?.scrollIntoView({ block: 'nearest' }))
}
defineExpose({ openStatus })

watch(
	diagnosticList,
	(entries) => {
		const errorKeys = new Set(entries.filter((entry) => entry.severity === 'error').map(errorKey))
		const previous = previousErrorKeys.value
		const hasNewError = [...errorKeys].some((key) => !previous?.has(key))
		previousErrorKeys.value = errorKeys
		if (hasNewError) expandStatus()
	},
	{ immediate: true }
)

const actionModes = [
	{ value: 'load', label: 'Load parameters', icon: 'pi pi-folder-open' },
	{ value: 'save', label: 'Save parameters', icon: 'pi pi-save' },
	{ value: 'presets', label: 'Presets', icon: 'pi pi-bookmark' },
] as const
const actionsOpen = localStored('parameter-actions-open', false)
const actionMode = ref<(typeof actionModes)[number]['value']>('presets')
const search = ref('')
const relevantOnly = ref(false)
const validationErrors = ref<string[]>([])
const lastValidLabels = ref<Record<string, unknown> | null>(null)
const parameterFileInput = ref<HTMLInputElement | null>(null)
const parameterFileError = ref<string | null>(null)
/** Full save/load by default; the scope selectors switch to a single bucket. */
const parameterSaveScope = ref<ParameterBucket>('full')
const parameterLoadScope = ref<ParameterBucket>('full')
const parameterFileScope = computed({
	get: () => (actionMode.value === 'save' ? parameterSaveScope.value : parameterLoadScope.value),
	set: (scope: ParameterBucket) => {
		const target = actionMode.value === 'save' ? parameterSaveScope : parameterLoadScope
		target.value = scope
	},
})

// --- Configuration presets (add-configuration-presets) ---
const presetFileInput = ref<HTMLInputElement | null>(null)
const presetDocument = computed<ParameterPresetDocument | null>({
	get: () => props.presetDocument ?? null,
	set: (value) => emit('update:presetDocument', value),
})
const selectedPreset = ref('')
const presetNames = computed(() => Object.keys(presetDocument.value?.presets ?? {}))
const presetMessage = ref<string | null>(null)
const presetError = ref<string | null>(null)
const presetSkipped = ref<SkippedPresetField[]>([])
/** Fields locked against preset writes, persisted per file. */
const lockedFieldIds = ref<string[]>([])
/** Opt-in restore of last-used values for this file (browser storage only). */
const restoreLastUsed = localStored('configuration-presets-restore-last-used', false)

watch(
	() => props.fileId,
	(fileId) => {
		const storage = browserPresetStorage()
		lockedFieldIds.value = fileId && storage ? loadPresetLocks(storage, fileId) : []
	},
	{ immediate: true }
)

watch(lockedFieldIds, (locks) => {
	const storage = browserPresetStorage()
	if (storage && props.fileId) savePresetLocks(storage, props.fileId, locks)
})

function onToggleLock(id: string, locked: boolean) {
	const canonical = normalizeParameterFieldId(id)
	const next = new Set(lockedFieldIds.value)
	if (locked) next.add(canonical)
	else next.delete(canonical)
	lockedFieldIds.value = [...next].sort()
}

function formatPresetValue(value: unknown): string {
	if (value === undefined) return '(unset)'
	const text = JSON.stringify(value)
	return text === undefined ? String(value) : text
}

/** Bare-label model config + library parts for preset validation. */
function presetConfigs() {
	const parts = splitParameterConfigs(unionModelConfig.value, props.libraryConfig)
	const modelConfig: ParametersConfig = {}
	for (const [key, cfg] of Object.entries(parts.model)) {
		modelConfig[
			key.startsWith(modelParameterPrefix) ? key.slice(modelParameterPrefix.length) : key
		] = cfg
	}
	return { modelConfig, libraryConfig: parts.library }
}

async function onPresetFile(event: Event) {
	const input = event.target as HTMLInputElement
	const file = input.files?.[0]
	input.value = ''
	if (!file) return
	presetError.value = null
	presetMessage.value = null
	presetSkipped.value = []
	try {
		const text = await readParameterFile(file)
		const decoded = decodeStorePresets(text, file.name)
		presetDocument.value = decoded
		const names = Object.keys(decoded.presets)
		selectedPreset.value = ''
		presetMessage.value = names.length
			? `Loaded ${names.length} preset(s) from ${file.name}: ${names.join(', ')}`
			: `No presets in ${file.name}`
	} catch (error) {
		presetError.value = error instanceof Error ? error.message : String(error)
	}
}

function applyPreset() {
	presetError.value = null
	presetMessage.value = null
	presetSkipped.value = []
	if (!presetDocument.value || !selectedPreset.value) {
		presetError.value = 'Load a presets file and choose a preset first.'
		return
	}
	try {
		// Atomic + semantic (same configs as Load…): preset values are
		// validated/normalized first; locked fields (user locks plus the
		// document's top-level `locks`) keep current values and are listed
		// as visible skips — `applyPresetNamesToStore` merges both lock
		// sources and skips locked fields before validation, like the CLI.
		// The applied message is the snapshot comparison by stable id.
		const { modelConfig, libraryConfig } = presetConfigs()
		const result = applyPresetNamesToStore(
			props.parameters,
			presetDocument.value,
			[selectedPreset.value],
			{
				locks: lockedFieldIds.value,
				modelConfig,
				libraryConfig,
				generationConfig: globalsConfig,
				aliases: props.paramAliases,
			}
		)
		presetSkipped.value = result.skipped
		emit('update:parameters', result.store)
		const changed = result.comparison.changes.map((c) => c.id)
		presetMessage.value = `Preset "${selectedPreset.value}" applied:${
			changed.length ? ` ${changed.join(', ')}` : ' no changes'
		}${
			result.skipped.length ? ` Skipped locked: ${result.skipped.map((s) => s.id).join(', ')}` : ''
		}`
	} catch (error) {
		presetError.value = error instanceof Error ? error.message : String(error)
	}
}

function savePreset() {
	presetError.value = null
	const name = window.prompt('Save current parameters as a preset named:', 'my-preset')?.trim()
	if (!name) return
	try {
		const scope = parameterSaveScope.value
		const formatChoice = window.prompt(`Save preset as YAML or JSON? (${scope} scope)`, 'yaml')
		const format = formatChoice === 'json' ? 'json' : 'yaml'
		const text = encodeStorePreset(props.parameters, name, format, scope)
		const filename = `${name.replace(/[/\\:*?"<>|]/g, '-')}.presets.${format}`
		downloadParameterText(text, filename)
		presetMessage.value = `Saved preset "${name}" (${scope} scope) as ${filename}`
	} catch (error) {
		presetError.value = error instanceof Error ? error.message : String(error)
	}
}

// Optional last-used restore, scoped to this file + schema version. Restoring
// filters out labels/packages the file no longer declares and validates the
// stored snapshot before applying; turning the toggle off forgets the state.
// Deferred to mount: the immediate watch would run before `unionModelConfig`
// (declared below) is initialized.
function restoreLastUsedNow() {
	const storage = browserPresetStorage()
	const fileId = props.fileId
	if (!storage || !fileId) return
	if (!restoreLastUsed.value) {
		removeLastUsedParameters(storage, fileId, PRESET_SCHEMA_VERSION)
		return
	}
	try {
		const { modelConfig, libraryConfig } = presetConfigs()
		if (!Object.keys(modelConfig).length) return
		const libraryPackages = new Set<string>()
		for (const key of Object.keys(libraryConfig)) {
			const pkg = key.split(':')[1]
			if (pkg) libraryPackages.add(pkg)
		}
		const stored = loadLastUsedParameters(storage, fileId, PRESET_SCHEMA_VERSION, {
			modelLabels: Object.keys(modelConfig),
			libraryPackages,
		})
		if (!stored) {
			// No stored state yet (e.g. the user just enabled "Restore
			// last-used" after editing with the toggle off): persist the
			// current overrides immediately so the next visit restores them
			// instead of losing the edits made before opting in.
			saveLastUsedNow()
			return
		}
		const normalized = normalizeParameterSnapshot(stored, modelConfig, {
			path: 'last-used parameters',
			libraryConfig,
			generationConfig: globalsConfig,
		})
		const next = applySnapshotToStore(props.parameters, normalized)
		if (JSON.stringify(next) !== JSON.stringify(props.parameters))
			emit('update:parameters', next as typeof props.parameters)
	} catch {
		// Stale/incompatible last-used state restores nothing.
	}
}

onMounted(restoreLastUsedNow)
watch([restoreLastUsed, () => props.fileId], restoreLastUsedNow)

// Persist current values as last-used while the opt-in is on (viewer only;
// the CLI compile path never reads browser storage). Only overrides are
// stored: full-store defaults include sentinel generation values (Off = 0)
// that restore-validation would reject.
function saveLastUsedNow() {
	const storage = browserPresetStorage()
	if (!restoreLastUsed.value || !storage || !props.fileId) return
	try {
		const overrides = overridesFromParameters(
			props.parameters,
			defaultGlobals,
			props.parametersConfig || undefined
		) as GenerationParameters
		saveLastUsedParameters(storage, props.fileId, PRESET_SCHEMA_VERSION, overrides)
	} catch {
		// Storage full/blocked: last-used is optional history, never fatal.
	}
}

watch(
	() => props.parameters,
	() => saveLastUsedNow(),
	{ deep: true }
)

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

// If the entry config arrives after mount, retry the last-used restore once
// labels exist (restoreLastUsedNow no-ops while the config is still empty).
watch(
	() => Object.keys(unionModelConfig.value).length,
	(count) => {
		if (count > 0) restoreLastUsedNow()
	}
)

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
		// Library controls use per-operation label reachability when available,
		// falling back to package-source reachability for opaque/legacy modules.
		const pkg = e.namespace ?? e.key.split(':')[1]
		const d = pkg
			? libraryReachabilityDiscovery(props.reachability, pkg, e.key)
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
.parameter-workspace-toolbar,
.parameter-actions
	display: flex
	align-items: center
	gap: 0.25rem
	padding: 0.5rem

	.p-button
		flex: none

	.p-button[aria-pressed="true"]
		background: var(--p-highlight-background, var(--surface-200))
		color: var(--p-highlight-color, var(--primary-color))

.parameter-search
	flex: 1
	min-width: 0

.parameter-actions
	flex-wrap: wrap
	padding-top: 0

.parameter-file-scope,
.parameter-preset-picker
	font-size: 0.75rem
	padding: 0.25rem

.parameter-file-scope
	max-width: 7rem

.parameter-preset-picker
	flex: 1 1 7rem
	min-width: min(7rem, 100%)

.parameter-preset-icon
	display: inline-flex
	align-items: center
	gap: 0.125rem

	.pi
		font-size: 0.75rem

.parameter-file-input
	display: none

.parameter-preset-message
	margin: 0 0.5rem 0.5rem
	font-size: 0.8rem
	color: var(--primary-color)

.parameter-preset-skipped
	margin: 0 0.5rem 0.5rem
	padding: 0.5rem 0.5rem 0.5rem 1.5rem
	border: 1px solid var(--orange-500, #f59e0b)
	border-radius: 4px
	color: var(--orange-500, #f59e0b)
	font-size: 0.8rem

.parameter-lock-count
	margin: 0 0.5rem 0.5rem
	font-size: 0.75rem
	font-weight: 600
	color: var(--orange-500, #f59e0b)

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

.status-header
	display: flex
	align-items: center
	gap: 0.5rem
	width: 100%

.status-badges
	display: inline-flex
	align-items: center
	gap: 0.4rem
	margin-left: auto
	font-size: 0.78rem
	font-weight: 600

.status-badge
	display: inline-flex
	align-items: center
	gap: 0.15rem

.status-badge-error
	color: #ef4444

.status-badge-warning
	color: #b45309

.status-badge-info
	color: #3b82f6

.status-content
	min-width: 0

.model-notes
	min-width: 0
	padding: 0 0.75rem

.model-note
	font-size: 0.82rem
	line-height: 1.4
	overflow-wrap: anywhere

	:deep(h1), :deep(h2), :deep(h3), :deep(h4), :deep(h5), :deep(h6)
		margin: 0.4rem 0 0.25rem
		font-size: 0.95rem
		font-weight: 700

	:deep(h1)
		font-size: 1.05rem

	:deep(p)
		margin: 0.35rem 0

	:deep(ul), :deep(ol)
		margin: 0.35rem 0
		padding-left: 1.25rem

	:deep(code)
		font-family: var(--font-family-mono, monospace)
		font-size: 0.78rem

	:deep(pre)
		overflow-x: auto
		padding: 0.4rem
		border-radius: 4px
		background: var(--surface-ground, #f8f9fa)

	:deep(a)
		color: var(--primary-color, #3b82f6)

.model-diagnostics
	margin: 0.5rem 0.5rem 0.75rem

	h3
		margin: 0 0 0.4rem
		font-size: 0.85rem
		font-weight: 700

	ul
		list-style: none
		margin: 0
		padding: 0
		display: flex
		flex-direction: column
		gap: 0.35rem

	li
		display: flex
		gap: 0.4rem
		font-size: 0.8rem
		line-height: 1.35

.model-diagnostic-icon
	flex: none

.model-diagnostic-body
	display: flex
	flex-direction: column
	min-width: 0

.model-diagnostic-message
	overflow-wrap: anywhere

.model-diagnostic-meta
	opacity: 0.7
	font-size: 0.72rem
	color: var(--text-color-secondary)

.model-diagnostics li[data-severity='error'] .model-diagnostic-message
	color: #ef4444

.model-diagnostics li[data-severity='warning'] .model-diagnostic-message
	color: #b45309

.model-diagnostics li[data-severity='info'] .model-diagnostic-message
	color: var(--text-color-secondary)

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
