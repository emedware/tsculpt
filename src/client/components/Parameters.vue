<template>
	<Accordion :multiple="true" v-model:value="shown" ref="accordionRef">
		<AccordionPanel value="parameters" v-if="allParametersConfig">
			<AccordionHeader>
				Parameters
				<Button
					v-if="parametersTabExpanded"
					icon="pi pi-refresh"
					class="p-button-text p-button-sm right-button"
					@click.stop="resetAllToDefaults"
					:disabled="!hasChanges"
					:tooltip="'Reset all to defaults'"
				/>
			</AccordionHeader>
			<AccordionContent>
				<template v-for="(group, idx) in groupedParams" :key="group.name ?? `_${idx}`">
					<div v-if="group.name" class="param-group-header">{{ group.name }}</div>
					<Parameter
						v-for="({ config, name }) in group.params"
						:key="name"
						:name="name"
						:config="config"
						:model-value="parameters[name] ?? config.default"
						@update:model-value="value => updateParameter(name, value)"
					/>
				</template>
			</AccordionContent>
		</AccordionPanel>
		<AccordionPanel value="parameters" v-else>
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
import { localStored } from '@client/lib/stores'
import { deepEqual } from '@client/lib/utils'
import { repairReportText } from '@tsculpt'
import type {
	AMesh,
	GenerationParameters,
	GeometryStats,
	ParameterConfig,
	ParametersConfig,
	RepairReport,
} from '@tsculpt'
import { globalsConfig } from '@tsculpt/globals'
import { computed, ref } from 'vue'
import { AcceptedWaitable, awaited, hasResult } from './Await.vue'
import Parameter from './Parameter.vue'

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

const accordionRef = ref()

const allParametersConfig = computed(() => {
	return props.parametersConfig === false
		? false
		: ({ ...globalsConfig, ...props.parametersConfig } as ParametersConfig)
})

interface ParamGroup {
	name: string | null
	params: { config: ParameterConfig; name: string }[]
}

/** Group consecutive parameters sharing the same `group` field */
const groupedParams = computed(() => {
	const cfg = allParametersConfig.value
	if (!cfg) return []

	const groups: ParamGroup[] = []
	let current: ParamGroup = { name: null, params: [] }

	for (const [name, config] of Object.entries(cfg)) {
		const g = config.group || null
		if (g !== current.name) {
			if (current.params.length > 0) groups.push(current)
			current = { name: g, params: [] }
		}
		current.params.push({ config, name })
	}
	if (current.params.length > 0) groups.push(current)

	return groups
})

// Check if parameters tab is expanded by looking for the active class
const parametersTabExpanded = computed(() => {
	if (!accordionRef.value) return true
	const panels = accordionRef.value.$el?.querySelectorAll('.p-accordion-panel')
	if (!panels || panels.length === 0) return true
	return panels[0]?.classList.contains('p-accordionpanel-active')
})

const updateParameter = (name: string, value: any) => {
	if (!deepEqual(props.parameters[name], value))
		emit('update:parameters', {
			...props.parameters,
			[name]: value,
		})
}

// Initialize undefined parameters with their defaults
const ensureDefaults = () => {
	const updates: Record<string, any> = {}
	let hasUpdates = false

	if (props.parametersConfig) {
		for (const [name, config] of Object.entries(props.parametersConfig)) {
			if (props.parameters[name] === undefined) {
				updates[name] = Array.isArray(config.default) ? [...config.default] : config.default
				hasUpdates = true
			}
		}
	}

	if (hasUpdates) {
		emit('update:parameters', {
			...props.parameters,
			...updates,
		})
	}
}

// Reset all parameters to their defaults
const resetAllToDefaults = () => {
	if (!props.parametersConfig) return

	const defaults = {} as GenerationParameters
	for (const [name, config] of Object.entries(allParametersConfig.value)) {
		defaults[name] = Array.isArray(config.default) ? [...config.default] : config.default
	}

	emit('update:parameters', defaults)
}

// Check if any parameter differs from its default
const hasChanges = computed(() => {
	if (!props.parametersConfig) return false
	return Object.entries(allParametersConfig.value).some(([name, config]) => {
		const current = props.parameters[name]
		const def = config.default

		if (Array.isArray(current) && Array.isArray(def)) {
			return current.some((v, i) => v !== def[i])
		}
		return current !== undefined && current !== def
	})
})

// Initialize defaults on mount
ensureDefaults()
</script>
<style lang="sass">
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
