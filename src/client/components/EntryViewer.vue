<script setup lang="ts">
import { asError } from '@client/components/Await.vue'
import ErrorView from '@client/components/ErrorView.vue'
import Spinner from '@client/components/Spinner.vue'
import Viewer from '@client/components/Viewer.vue'
import { useMenuItems } from '@client/lib/menu'
import { meshToMeshData } from '@client/lib/mesh-export'
import { type MeshPack, unpackMesh } from '@client/lib/pack'
import {
	DelayedIndicator,
	PreviewSession,
	mergePreviewParameters,
	modelParameterPrefix,
	printabilityWarning,
	wirePreviewDispatch,
} from '@client/lib/preview-controller'
import { localStored } from '@client/lib/stores'
import { repairReportText } from '@tsculpt'
import type {
	AMesh,
	GenerationParameters,
	GeometryStats,
	ParametersConfig,
	RepairReport,
} from '@tsculpt'
import { defaultGlobals } from '@tsculpt/globals'
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { getHandler } from '../../io/index'
import { analyzePackRemote, render } from '../lib/source'

const props = defineProps<{
	module: string
	entry: string
	parametersConfig: ParametersConfig
}>()

const viewerRef = ref<InstanceType<typeof Viewer>>()
const { extraMenuItems } = useMenuItems()

type DisplayMode = 'solid' | 'wireframe' | 'solid-edges'
const displaySettings = localStored('viewer-display', {
	mode: 'solid' as DisplayMode,
	showAxes: false,
	showParameters: true,
})

// Keep model labels distinct from generation keys in the shared form.
const modelConfig = computed<ParametersConfig>(() =>
	Object.fromEntries(
		Object.entries(props.parametersConfig).map(([label, config]) => [
			modelParameterPrefix + label,
			config,
		])
	)
)
// Resolve complete defaults before dispatching the first preview.
const parameters = ref<GenerationParameters>(
	mergePreviewParameters(defaultGlobals, modelConfig.value)
)
const userOverrides = ref<Partial<GenerationParameters>>({})
//watch(() => [props.module, props.entry], ()=> setTimeout(goHome), { immediate: true })
// TODO: remember cameras per model/entry
function goHome() {
	viewerRef.value?.resetCamera()
}

function display(mode: DisplayMode) {
	displaySettings.value.mode = mode
}

function toggleAxes() {
	displaySettings.value.showAxes = !displaySettings.value.showAxes
}

function toggleParameters() {
	displaySettings.value.showParameters = !displaySettings.value.showParameters
}

// --- Repair functionality ---
// Meshes are immutable class instances: shallowRef keeps their class type
// intact (ref would wrap them in Vue's UnwrapRef mapped type).
const repairedMesh = shallowRef<AMesh | null>(null)
const repairReport = ref<RepairReport | null>(null)
const repairFailed = ref(false)
const showRepairToast = ref(false)
let repairToastTimeout: ReturnType<typeof setTimeout> | null = null

/**
 * Keep the last successfully rendered mesh so the Viewer stays mounted while a
 * new one renders. Remounting the Viewer would reset the camera to its home
 * position on every parameter change.
 */
const displayedMesh = shallowRef<AMesh | MeshPack | null>(null)
const displayedPack = shallowRef<MeshPack | null>(null)
/** Canonical stats for displayedPack; cleared as soon as a new edit is submitted. */
const displayedStats = ref<GeometryStats | null>(null)
const renderError = ref<Error | null>(null)
const showCog = ref(false)
let resetCameraOnNextMesh = false

/** Trace marks (press/docs/benchmarks.md): queue \u2192 worker \u2192 cog \u2192 geometry \u2192 first frame. */
function markPreview(name: string, detail?: Record<string, unknown>) {
	try {
		performance.mark(name, detail ? { detail } : undefined)
	} catch {
		// performance.mark is best-effort diagnostics only
	}
}

// One 100 ms timer per continuous wait: a replaced job keeps the original
// deadline, and a render that settles (geometry) before 100 ms never shows it
// even if statistics are still pending. Navigation ends the wait (busy goes
// false for the new generation) and the next job begins a fresh one.
const cog = new DelayedIndicator(100, undefined, (visible) => {
	showCog.value = visible
	if (visible) markPreview('tsculpt:preview-cog', { entry: props.entry })
})

// Export state is declared before the session below: the immediate parameters
// watcher submits the first preview during setup, before later declarations run.
const showExportDialog = ref(false)
const exportWarning = ref('')
const currentMesh = shallowRef<AMesh | null>(null)
const currentStats = ref<GeometryStats | null>(null)

interface RenderSnapshot {
	module: string
	entry: string
	parameters: GenerationParameters
}

// Render + deferred-statistics session: geometry first, analysis afterwards
// on a separate worker (see source.ts), one latest pending analysis. The
// session drops late stats/results; this component only mirrors refs.
const session = new PreviewSession<RenderSnapshot, MeshPack, GeometryStats, AMesh>(
	(snapshot) => {
		const generation = { ...snapshot.parameters }
		const model = Object.fromEntries(
			Object.keys(generation)
				.filter((key) => key.startsWith(modelParameterPrefix))
				.map((key) => {
					const value = generation[key]
					delete generation[key]
					return [key.slice(modelParameterPrefix.length), value]
				})
		)
		return render(snapshot.module, snapshot.entry, generation, model)
	},
	(pack) => analyzePackRemote(pack),
	{
		onBusyChange: (busy) => (busy ? cog.begin() : cog.end()),
		onGeometry: async (pack, meta) => {
			markPreview('tsculpt:preview-geometry', { revision: meta.revision, entry: props.entry })
			displayedMesh.value = session.displayedSource ?? pack
			displayedPack.value = repairedMesh.value ? null : pack
			displayedStats.value = pack.stats ?? null
			if (showExportDialog.value && !repairedMesh.value) {
				currentMesh.value = unpackMesh(pack)
				currentStats.value = displayedStats.value
				exportWarning.value = displayedStats.value ? printabilityWarning(displayedStats.value) : ''
			}
			requestAnimationFrame(() =>
				requestAnimationFrame(() =>
					markPreview('tsculpt:preview-frame', { revision: meta.revision, entry: props.entry })
				)
			)
			if (resetCameraOnNextMesh) {
				resetCameraOnNextMesh = false
				await nextTick()
				viewerRef.value?.resetCamera()
			}
		},
		onStats: (stats) => {
			displayedStats.value = stats
			if (showExportDialog.value && currentMesh.value) {
				currentStats.value = stats
				exportWarning.value = printabilityWarning(stats)
			}
		},
		onAnalysisError: (error) => {
			console.warn('[EntryViewer] preview analysis failed; stats omitted', error)
		},
		onError: (error) => {
			renderError.value = asError(error)
		},
	}
)

/** Materialized mesh on demand (repair/export); never for plain preview. */
async function latestViewedMesh(): Promise<AMesh> {
	return (await session.latestMesh((pack) => unpackMesh(pack))) as AMesh
}

function submitPreview() {
	revertRepair()
	// The displayed pack is stale from this moment: clear it (and its stats) so
	// export/statistics can never consume it as current geometry. The prior
	// mesh itself stays visible (displayedMesh) until the new one arrives.
	displayedPack.value = null
	displayedStats.value = null
	currentMesh.value = null
	currentStats.value = null
	exportWarning.value = ''
	renderError.value = null
	const snapshotParameters: GenerationParameters = { ...parameters.value }
	for (const [name, value] of Object.entries(snapshotParameters)) {
		if (Array.isArray(value)) snapshotParameters[name] = [...value]
	}
	markPreview('tsculpt:preview-queued', { entry: props.entry, module: props.module })
	session.submit({ module: props.module, entry: props.entry, parameters: snapshotParameters })
}

wirePreviewDispatch({
	parameters,
	globals: defaultGlobals,
	config: () => modelConfig.value,
	entrySource: () => [props.module, props.entry, props.parametersConfig] as const,
	userOverrides,
	submit: submitPreview,
	invalidate: () => {
		session.invalidate('entry changed')
		displayedStats.value = null
	},
	onEntryChanged: () => {
		resetCameraOnNextMesh = true
	},
})

function hideRepairToastLater() {
	if (repairToastTimeout) clearTimeout(repairToastTimeout)
	repairToastTimeout = setTimeout(() => {
		showRepairToast.value = false
		repairToastTimeout = null
	}, 6000)
}

async function handleRepair() {
	try {
		const mesh = await latestViewedMesh()
		const result = mesh.repair()
		session.setRepaired(result.repaired)
		repairedMesh.value = result.repaired
		displayedMesh.value = result.repaired
		repairReport.value = result.report
		repairFailed.value = false
	} catch (error) {
		console.error('Mesh repair failed', error)
		repairReport.value = {
			normalsFlipped: false,
			reoriented: 0,
			degenerateRemoved: 0,
			holesFilled: 0,
			issues: [`repair failed: ${error instanceof Error ? error.message : String(error)}`],
			totalActions: 0,
		}
		session.revertRepair()
		repairedMesh.value = null
		repairFailed.value = true
	}
	showRepairToast.value = true
	hideRepairToastLater()
}
function revertRepair() {
	if (repairToastTimeout) {
		clearTimeout(repairToastTimeout)
		repairToastTimeout = null
	}
	session.revertRepair()
	if (displayedPack.value) displayedMesh.value = displayedPack.value
	repairedMesh.value = null
	repairReport.value = null
	repairFailed.value = false
	showRepairToast.value = false
}

// --- Export functionality ---

const exportFormats = ['stl', 'obj', 'amf', 'x3d'] as const
type ExportFormat = (typeof exportFormats)[number]

const exportFormat = ref<ExportFormat>('stl')

function triggerDownload(data: ArrayBuffer | string, extension: string) {
	const blob = new Blob([data], { type: 'application/octet-stream' })
	const url = URL.createObjectURL(blob)
	const a = document.createElement('a')
	a.href = url
	a.download = `${props.entry || 'model'}.${extension}`
	document.body.appendChild(a)
	a.click()
	document.body.removeChild(a)
	URL.revokeObjectURL(url)
}

async function resolveExport(): Promise<{ mesh: AMesh; stats: GeometryStats }> {
	// Follows the latest revision, awaits matching analysis, throws after
	// teardown instead of looping (see PreviewSession.resolveExport).
	const { mesh, stats } = await session.resolveExport(
		(pack) => unpackMesh(pack),
		(m) => m.analyze()
	)
	return { mesh, stats }
}

async function doExport() {
	const { mesh } = await resolveExport().catch(() => ({ mesh: currentMesh.value, stats: null }))
	if (!mesh) return

	const handler = getHandler(exportFormat.value)
	if (!handler) {
		console.error(`No handler found for format: ${exportFormat.value}`)
		return
	}

	const meshData = meshToMeshData(mesh)
	const data = handler.write(meshData as any)
	triggerDownload(data, exportFormat.value)
	showExportDialog.value = false
}

async function openExportDialog(format: ExportFormat) {
	// Resolve on demand, always awaiting the latest source (repaired mesh, or
	// the newest worker pack — waiting out any in-flight render). unpackMesh
	// only reads the pack — its transferred buffers are not detached, so
	// preview/export can repeat with the same pack.
	const { mesh, stats } = await resolveExport()
	currentMesh.value = mesh
	exportFormat.value = format
	currentStats.value = stats
	exportWarning.value = printabilityWarning(stats)
	showExportDialog.value = true
}

// --- End export functionality ---

onBeforeUnmount(() => {
	if (repairToastTimeout) clearTimeout(repairToastTimeout)
	session.dispose()
	cog.dispose()
})

if (extraMenuItems) {
	watch(
		displaySettings,
		async (displaySettings) => {
			extraMenuItems.value = [
				{
					label: 'Display',
					items: [
						{
							label: 'Parameters',
							icon: displaySettings.showParameters ? 'pi pi-fw pi-check' : undefined,
							command: toggleParameters,
						},
						{
							label: 'Go home',
							icon: 'pi pi-fw pi-refresh',
							command: goHome,
						},
						{
							label: 'Show Reference Grid',
							icon: displaySettings.showAxes ? 'pi pi-fw pi-check' : undefined,
							command: toggleAxes,
						},
						{ separator: true },
						{
							label: 'Solid',
							icon: displaySettings.mode === 'solid' ? 'pi pi-fw pi-check' : undefined,
							command: () => display('solid'),
						},
						{
							label: 'Wireframe',
							icon: displaySettings.mode === 'wireframe' ? 'pi pi-fw pi-check' : undefined,
							command: () => display('wireframe'),
						},
						{
							label: 'Solid + Edges',
							icon: displaySettings.mode === 'solid-edges' ? 'pi pi-fw pi-check' : undefined,
							command: () => display('solid-edges'),
						},
					],
				},
				{
					label: 'Export',
					items: exportFormats.map((fmt) => ({
						label: `Export ${fmt.toUpperCase()}`,
						icon: 'pi pi-fw pi-download',
						command: () => openExportDialog(fmt),
					})),
				},
			]
		},
		{ immediate: true, deep: true }
	)
}
</script>

<template>
	<Splitter class="full-size" stateStorage="none">
		<SplitterPanel :size="100">
			<div class="viewer-panel">
				<Viewer
					v-if="displayedMesh"
					v-show="!renderError"
					:viewed="displayedMesh"
					:display-mode="displaySettings.mode"
					:show-axes="displaySettings.showAxes"
					ref="viewerRef"
				/>
				<ErrorView v-if="renderError" :error="renderError" />
				<Spinner
					v-if="showCog && !renderError"
					class="viewer-loading"
					icon="cog"
					:size="displayedMesh ? 3 : 10"
				/>
			</div>
		</SplitterPanel>
		<SplitterPanel v-if="displaySettings.showParameters" :size="20" :style="{ minWidth: '300px' }">
			<div class="parameters-panel">
				<Parameters
					:viewed="repairedMesh ?? undefined"
					:stats="repairedMesh ? null : (displayedStats ?? displayedPack?.stats ?? null)"
					:vertex-count="
						displayedPack
							? (displayedStats?.vertexCount ?? displayedPack.stats?.vertexCount ?? displayedPack.vertices.length / 3)
							: undefined
					"
					:face-count="
						displayedPack
							? (displayedStats?.faceCount ?? displayedPack.stats?.faceCount ?? displayedPack.indices.length / 3)
							: undefined
					"
					v-model:parameters="parameters"
					:parameters-config="modelConfig"
					:is-repaired="repairedMesh !== null"
					:repair-report="repairReport"
					@repair="handleRepair"
					@revert="revertRepair"
				/>
			</div>
		</SplitterPanel>
	</Splitter>

	<!-- Repair toast -->
	<div v-if="showRepairToast && repairReport" class="repair-toast">
		<div class="repair-toast-header">
			<span class="repair-toast-title" :class="{ error: repairFailed }">{{ repairFailed ? 'Repair failed' : 'Repair complete' }}</span>
			<span class="repair-toast-changes">{{ repairReportText(repairReport) }}</span>
		</div>
		<button class="repair-toast-revert" @click="revertRepair">Revert</button>
	</div>

	<!-- Export dialog -->
	<Dialog v-model:visible="showExportDialog" header="Export Mesh" :modal="true" :style="{ width: '450px' }">
		<div v-if="currentStats" class="export-stats">
			<div class="export-preview">
				<div class="stat-row">
					<span class="stat-label">Format:</span>
					<span class="stat-value">{{ exportFormat.toUpperCase() }}</span>
				</div>
				<div class="stat-row">
					<span class="stat-label">Vertices:</span>
					<span class="stat-value">{{ currentStats.vertexCount }}</span>
				</div>
				<div class="stat-row">
					<span class="stat-label">Faces:</span>
					<span class="stat-value">{{ currentStats.faceCount }}</span>
				</div>
				<div class="stat-row">
					<span class="stat-label">Volume:</span>
					<span class="stat-value">{{ currentStats.volume < 0.01 && currentStats.volume > -0.01 ? '~0' : currentStats.volume.toFixed(3) }}</span>
				</div>
				<div class="stat-row">
					<span class="stat-label">Printability:</span>
					<span class="stat-value" :class="'health-' + (currentStats.printability === 'printable' ? 'ok' : currentStats.printability === 'degenerate' ? 'err' : 'warn')">
						{{ currentStats.printability }}
					</span>
				</div>
			</div>
			<div v-if="exportWarning" class="export-warning">
				{{ exportWarning }}
			</div>
		</div>
		<template #footer>
			<Button label="Cancel" icon="pi pi-times" class="p-button-text" @click="showExportDialog = false" />
			<Button label="Export" icon="pi pi-download" @click="doExport" autofocus />
		</template>
	</Dialog>
</template>


<style lang="sass" scoped>
.full-size
	height: 100%
	width: 100%
.pi-spin
	font-size: 16rem

.viewer-panel
	position: relative
	width: 100%
	height: 100%
	overflow: hidden

.viewer-loading
	position: absolute
	inset: 0
	pointer-events: none

.parameters-panel
	height: 100%
	overflow-y: auto
	overflow-x: hidden

.export-stats
	margin-bottom: 1rem

.export-preview
	background: var(--surface-ground, #f8f9fa)
	border-radius: 6px
	padding: 0.75rem 1rem

.stat-row
	display: flex
	justify-content: space-between
	padding: 0.2rem 0

	&:not(:last-child)
		border-bottom: 1px solid var(--surface-border, #dee2e6)

.stat-label
	font-weight: 600
	color: var(--text-color-secondary)

.stat-value
	font-family: var(--font-family-mono, monospace)

.export-warning
	margin-top: 0.75rem
	padding: 0.6rem 0.75rem
	border-radius: 6px
	background: rgba(234, 179, 8, 0.15)
	border: 1px solid rgba(234, 179, 8, 0.4)
	color: #b45309
	font-size: 0.85rem
	line-height: 1.4

.health-ok
	color: #22c55e
	font-weight: 700

.health-warn
	color: #eab308
	font-weight: 700

.health-err
	color: #ef4444
	font-weight: 700

.repair-toast
	position: fixed
	bottom: 1rem
	left: 50%
	transform: translateX(-50%)
	display: flex
	align-items: center
	gap: 1rem
	padding: 0.6rem 1.2rem
	border-radius: 8px
	background: var(--surface-card, #fff)
	box-shadow: 0 4px 16px rgba(0,0,0,0.2)
	z-index: 100
	font-size: 0.85rem
	border: 1px solid var(--surface-border, #dee2e6)

.repair-toast-header
	display: flex
	flex-direction: column
	gap: 0.15rem

.repair-toast-title
	font-weight: 700
	color: #22c55e

	&.error
		color: #ef4444

.repair-toast-changes
	color: var(--text-color-secondary)

.repair-toast-revert
	padding: 0.25rem 0.65rem
	border-radius: 4px
	border: 1px solid var(--surface-border, #dee2e6)
	background: var(--surface-ground, #f8f9fa)
	color: var(--text-color)
	cursor: pointer
	font-size: 0.8rem
	font-weight: 600

	&:hover
		background: var(--surface-hover, #e9ecef)
</style>
