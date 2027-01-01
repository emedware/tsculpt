<script setup lang="ts">
import { asError } from '@client/components/Await.vue'
import ErrorView from '@client/components/ErrorView.vue'
import Spinner from '@client/components/Spinner.vue'
import Viewer from '@client/components/Viewer.vue'
import {
	browserPresetStorage,
	loadPresetLocks,
	resolveNamedPresetForExport,
} from '@client/lib/configuration-presets'
import { useMenuItems } from '@client/lib/menu'
import { meshTo3mf, meshToMeshData } from '@client/lib/mesh-export'
import { type MeshPack, unpackMesh } from '@client/lib/pack'
import {
	DelayedIndicator,
	type EntryRenderReads,
	PreviewSession,
	entryDispatchConfig,
	mergePreviewParameters,
	modelParameterPrefix,
	printabilityWarning,
	readsForEntry,
	splitDispatchParameters,
	wirePreviewDispatch,
} from '@client/lib/preview-controller'
import { localStored } from '@client/lib/stores'
import { mergeNotes, repairReportText, splitParameterConfigs } from '@tsculpt'
import type {
	AMesh,
	GenerationParameters,
	GeometryStats,
	ModelDiagnostic,
	ParameterPresetDocument,
	ParametersConfig,
	QualityProfiles,
	RepairReport,
	SkippedPresetField,
} from '@tsculpt'
import { defaultGlobals, globalsConfig } from '@tsculpt/globals'
import Splitter from 'primevue/splitter'
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { getHandler } from '../../io/index'
import { analyzePackRemote, cancelAnalyze, cancelRender, render } from '../lib/source'

const props = defineProps<{
	module: string
	entry: string
	parametersConfig: ParametersConfig
	/** Union across exports (discovery); falls back to the selected entry's config. */
	allParametersConfig?: ParametersConfig
	/** Namespaced library controls (`lib:<pkg>:<label>`) discovered by the worker. */
	libraryConfig?: ParametersConfig
	/** Independent preview/final quality profiles; preview is applied to dispatched previews. */
	qualityProfiles?: QualityProfiles
	/** File-wide JSDoc descriptions. */
	notes?: string[]
	/** Per-export JSDoc descriptions keyed by export name. */
	exportNotes?: Record<string, string[]>
	reachability?: Record<
		string,
		{
			labels: Record<string, 'active' | 'conditional'>
			globals: Record<string, 'active' | 'conditional'>
			imports: string[]
			sources: string[]
			derived?: Record<string, string[]>
			uncertain: boolean
		}
	>
}>()

const viewerRef = ref<InstanceType<typeof Viewer>>()
const { extraMenuItems } = useMenuItems()

type DisplayMode = 'solid' | 'wireframe' | 'solid-edges'
const displaySettings = localStored('viewer-display', {
	mode: 'solid' as DisplayMode,
	showAxes: false,
	showParameters: true,
})

const splitterRef = ref<InstanceType<typeof Splitter>>()
watch(
	() => displaySettings.value.showParameters,
	// The splitter needs the new sidebar element before it can restore both sizes.
	() => splitterRef.value?.resetState(),
	{ flush: 'post' }
)

// Keep model labels distinct from generation keys in the shared form.
// The union config preserves values across export switches (discovery shows
// other exports' controls disabled rather than dropping them). An empty
// union ({}) must not discard the selected entry's own config. Library keys
// merged into either config prop stay namespaced and are also kept for
// dispatch even when `libraryConfig` is absent (a separate `libraryConfig`
// wins on duplicate library keys); keeping them in one config prevents
// defaults from being omitted while `Parameters` still splits model/library
// controls source-aware.
const dispatchConfig = computed<ParametersConfig>(() =>
	entryDispatchConfig(props.parametersConfig, props.allParametersConfig, props.libraryConfig)
)
// Resolve complete defaults before dispatching the first preview.
const parameters = ref<GenerationParameters>(
	mergePreviewParameters(defaultGlobals, dispatchConfig.value)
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
/** Generation keys actually read by the last completed render, keyed by the entry that produced them. */
const renderReads = ref<EntryRenderReads | null>(null)
/** Only expose reads while the selected entry still matches the render that produced them. */
const renderReadKeys = computed(() => readsForEntry(renderReads.value, props.module, props.entry))
function clearRenderReads() {
	renderReads.value = null
}
const renderError = ref<Error | null>(null)
const diagnostics = ref<ModelDiagnostic[]>([])

const displayedNotes = computed(() =>
	mergeNotes(props.notes ?? [], props.exportNotes?.[props.entry] ?? [])
)

const diagnosticCounts = computed(() => {
	const counts = { error: 0, warning: 0, info: 0 }
	for (const entry of diagnostics.value) counts[entry.severity]++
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
function errorDiagnostics(error: unknown): ModelDiagnostic[] {
	const attached = (error as { diagnostics?: unknown } | null)?.diagnostics
	return Array.isArray(attached) ? (attached as ModelDiagnostic[]) : []
}
const parametersRef = ref<{ openStatus: () => void } | null>(null)
async function showDiagnosticsInSidebar() {
	displaySettings.value.showParameters = true
	await nextTick()
	parametersRef.value?.openStatus()
}
const showCog = ref(false)
const pendingElapsedSeconds = ref(0)
const renderCancelled = ref(false)
const isPending = ref(false)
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
// deadline. The session's unified busy covers render *and* analysis, so an
// analysis-only stall also shows elapsed/Cancel. Navigation ends the wait
// (busy goes false for the new generation) and the next job begins fresh.
const cog = new DelayedIndicator(
	100,
	undefined,
	(visible) => {
		showCog.value = visible
		if (!visible) pendingElapsedSeconds.value = 0
		if (visible) markPreview('tsculpt:preview-cog', { entry: props.entry })
	},
	(seconds) => {
		pendingElapsedSeconds.value = seconds
	}
)

// Export state is declared before the session below: the immediate parameters
// watcher submits the first preview during setup, before later declarations run.
const showExportDialog = ref(false)
const exportWarning = ref('')
const exportError = ref<string | null>(null)
const currentMesh = shallowRef<AMesh | null>(null)
const currentStats = ref<GeometryStats | null>(null)
/** Presets loaded from the Parameters toolbar, shared with export options. */
const presetDocument = ref<ParameterPresetDocument | null>(null)
const exportPreset = ref('')
const exportPresetError = ref<string | null>(null)
const exportPresetSkipped = ref<SkippedPresetField[]>([])
const exportPresetNames = computed(() => Object.keys(presetDocument.value?.presets ?? {}))

interface RenderSnapshot {
	module: string
	entry: string
	parameters: GenerationParameters
}

/** Host/locally-stored quality profiles; the preview profile is applied per dispatch below. */
const storedQualityProfiles = localStored<QualityProfiles>('parameter-quality-profiles', {})

/** Persist a grain override for a profile kind (preview shown in previews, final applied on export). */
function setQualityGrain(kind: 'preview' | 'final', raw: string) {
	const grain = Number(raw)
	if (!Number.isFinite(grain) || grain <= 0) return
	storedQualityProfiles.value = {
		...storedQualityProfiles.value,
		[kind]: { ...(storedQualityProfiles.value[kind] ?? {}), grain },
	}
}

/** Effective profiles: host prop wins per kind/key, locally stored edits fill the rest. */
function effectiveQualityProfiles(): QualityProfiles {
	const stored = storedQualityProfiles.value ?? {}
	const host = props.qualityProfiles ?? {}
	return {
		preview: { ...(stored.preview ?? {}), ...(host.preview ?? {}) },
		final: { ...(stored.final ?? {}), ...(host.final ?? {}) },
	}
}

// Render + deferred-statistics session: geometry first, analysis afterwards
// on a separate worker (see source.ts), one latest pending analysis. The
// session drops late stats/results; this component only mirrors refs.
const session = new PreviewSession<RenderSnapshot, MeshPack, GeometryStats, AMesh>(
	(snapshot) => {
		const { generation, model } = splitDispatchParameters(
			{ ...snapshot.parameters },
			effectiveQualityProfiles(),
			'preview'
		)
		return render(snapshot.module, snapshot.entry, generation, model)
	},
	(pack) => analyzePackRemote(pack),
	{
		onBusyChange: (busy) => {
			isPending.value = busy
			if (busy) cog.begin()
			else cog.end()
		},
		onCancelled: () => {
			renderCancelled.value = true
		},
		onGeometry: async (pack, meta) => {
			markPreview('tsculpt:preview-geometry', { revision: meta.revision, entry: props.entry })
			displayedMesh.value = session.displayedSource ?? pack
			displayedPack.value = repairedMesh.value ? null : pack
			displayedStats.value = pack.stats ?? null
			diagnostics.value = pack.diagnostics ?? []

			// Key reads by the snapshot that produced them, not the current props:
			// a late geometry reply from an older entry can never leak into the
			// newly selected entry's discovery classification.
			const snapshot = meta.input as RenderSnapshot | undefined
			renderReads.value = {
				module: snapshot?.module ?? props.module,
				entry: snapshot?.entry ?? props.entry,
				reads: pack.reads ?? [],
			}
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
		onStats: (stats, pack) => {
			displayedStats.value = stats
			if (pack?.diagnostics) diagnostics.value = pack.diagnostics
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
			diagnostics.value = errorDiagnostics(error)
		},
	}
)

/** Cancel the in-flight preview by restarting the render (and analysis) workers. */
function cancelPreview() {
	// Preserve the currently displayed mesh/stats: session.cancelPending
	// restores its last completed pack/stats; the viewer mirrors that here
	// because submitPreview cleared displayedPack for export safety.
	const previousMesh = displayedMesh.value
	const previousPack = session.displayedPack
	const previousStats = session.displayedStats
	const previousDiagnostics = diagnostics.value

	session.cancelPending(() => {
		cancelRender()
		cancelAnalyze()
	})
	renderCancelled.value = true
	// Restore mirrors if the session had a completed pack to restore.
	if (session.displayedPack) {
		displayedPack.value = session.displayedPack
		displayedMesh.value = session.displayedSource ?? session.displayedPack
		displayedStats.value = session.displayedStats
		diagnostics.value = session.displayedPack.diagnostics ?? []
	} else if (previousPack) {
		displayedPack.value = previousPack
		displayedMesh.value = previousMesh
		displayedStats.value = previousStats
		diagnostics.value = previousDiagnostics
	} else if (previousMesh && !previousPack) {
		// Previous mesh still visible (e.g. first render cancelled after a
		// prior mesh was shown); keep it mounted.
		displayedMesh.value = previousMesh
		diagnostics.value = previousDiagnostics
	}
	renderError.value = null
	cog.end()
	isPending.value = false
}

/** Materialized mesh on demand (repair/export); never for plain preview. */
async function latestViewedMesh(): Promise<AMesh> {
	return (await session.latestMesh((pack) => unpackMesh(pack))) as AMesh
}

function submitPreview() {
	revertRepair()
	renderCancelled.value = false
	// The displayed pack is stale from this moment: clear it (and its stats) so
	// export/statistics can never consume it as current geometry. The prior
	// mesh itself stays visible (displayedMesh) until the new one arrives.
	displayedPack.value = null
	displayedStats.value = null
	currentMesh.value = null
	currentStats.value = null
	exportWarning.value = ''
	renderError.value = null
	diagnostics.value = []

	// Reads describe the previous evaluation; clear before dispatching so the
	// panel never classifies the pending render with stale read keys.
	clearRenderReads()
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
	config: () => dispatchConfig.value,
	entrySource: () => [props.module, props.entry, props.parametersConfig] as const,
	userOverrides,
	submit: submitPreview,
	invalidate: () => {
		session.invalidate('entry changed')
		displayedStats.value = null
		clearRenderReads()
	},
	onEntryChanged: () => {
		resetCameraOnNextMesh = true
		clearRenderReads()
	},
})

// Clear synchronously on selection change too, before the dispatch watcher
// runs, so no intermediate render can observe the previous entry's reads.
watch(
	() => [props.module, props.entry] as const,
	() => clearRenderReads(),
	{ flush: 'sync' }
)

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

const exportFormats = ['stl', 'obj', 'amf', 'x3d', '3mf'] as const
type ExportFormat = (typeof exportFormats)[number]

const exportFormat = ref<ExportFormat>('stl')

watch(exportPresetNames, (names) => {
	if (exportPreset.value && !names.includes(exportPreset.value)) exportPreset.value = ''
})

let exportPreviewRevision = 0
watch(showExportDialog, (visible) => {
	if (!visible) exportPreviewRevision++
})

/** Bare model + library configs for validating preset values before export. */
function exportPresetConfigs(): {
	modelConfig: ParametersConfig
	libraryConfig: ParametersConfig
} {
	const parts = splitParameterConfigs(dispatchConfig.value, props.libraryConfig)
	const modelConfig: ParametersConfig = {}
	for (const [key, cfg] of Object.entries(parts.model)) {
		modelConfig[
			key.startsWith(modelParameterPrefix) ? key.slice(modelParameterPrefix.length) : key
		] = cfg
	}
	return { modelConfig, libraryConfig: parts.library }
}

/** Resolve the store to export, applying the selected named preset when one is chosen. */
function resolveExportParameters(): GenerationParameters {
	if (!exportPreset.value) return { ...parameters.value }
	const storage = browserPresetStorage()
	const { modelConfig, libraryConfig } = exportPresetConfigs()
	const result = resolveNamedPresetForExport(
		parameters.value,
		presetDocument.value,
		exportPreset.value,
		{
			locks: storage ? loadPresetLocks(storage, props.module) : [],
			modelConfig,
			libraryConfig,
			generationConfig: globalsConfig,
		}
	)
	exportPresetSkipped.value = result.skipped
	return result.store
}

async function renderFinalExport(store: GenerationParameters): Promise<MeshPack> {
	const { generation, model } = splitDispatchParameters(
		{ ...store },
		effectiveQualityProfiles(),
		'final'
	)
	return render(props.module, props.entry, generation, model)
}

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

async function resolveExport(): Promise<{
	mesh: AMesh
	stats: GeometryStats
	pack: MeshPack | null
}> {
	// Follows the latest revision, awaits matching analysis, throws after
	// teardown instead of looping (see PreviewSession.resolveExport).
	const { mesh, stats, pack } = await session.resolveExport(
		(pack) => unpackMesh(pack),
		(m) => m.analyze({ diagnostics: 'silent' })
	)
	return { mesh, stats, pack }
}

function diagnosticErrorMessage(errors: readonly ModelDiagnostic[]): string {
	return `Export blocked by model diagnostics: ${errors.map((entry) => entry.message).join('; ')}`
}

function exportBlockingErrors(
	diagnostics: readonly ModelDiagnostic[] | undefined
): ModelDiagnostic[] {
	return (diagnostics ?? []).filter((entry) => entry.severity === 'error')
}

async function doExport() {
	exportPresetError.value = null
	exportPresetSkipped.value = []
	let exportStore: GenerationParameters
	try {
		exportStore = resolveExportParameters()
	} catch (error) {
		exportPresetError.value = error instanceof Error ? error.message : String(error)
		return
	}
	exportPreviewRevision++
	exportError.value = null
	let mesh: AMesh | null = null
	if (repairedMesh.value && !exportPreset.value) {
		const repairErrors = exportBlockingErrors(diagnostics.value)
		if (repairErrors.length > 0) {
			exportError.value = diagnosticErrorMessage(repairErrors)
			return
		}
		mesh = repairedMesh.value
	} else {
		// Final/export path: re-render with the *final* quality profile instead
		// of reusing the preview pack (which was rendered with 'preview').
		try {
			const pack = await renderFinalExport(exportStore)
			diagnostics.value = pack.diagnostics ?? []
			const finalErrors = exportBlockingErrors(pack.diagnostics)
			if (finalErrors.length > 0) {
				exportError.value = diagnosticErrorMessage(finalErrors)
				return
			}
			mesh = unpackMesh(pack)
		} catch (error) {
			const attached = errorDiagnostics(error)
			const attachedErrors = exportBlockingErrors(attached)
			if (attachedErrors.length > 0) {
				diagnostics.value = attached
				exportError.value = diagnosticErrorMessage(attachedErrors)
				return
			}
			if (exportPreset.value) {
				exportPresetError.value = `Could not render preset "${exportPreset.value}".`
				return
			}
			try {
				const resolved = await resolveExport()
				const resolvedErrors = exportBlockingErrors(resolved.pack?.diagnostics)
				diagnostics.value = resolved.pack?.diagnostics ?? diagnostics.value
				if (resolvedErrors.length > 0) {
					exportError.value = diagnosticErrorMessage(resolvedErrors)
					return
				}
				mesh = resolved.mesh
			} catch {
				const fallbackErrors = exportBlockingErrors(diagnostics.value)
				if (fallbackErrors.length > 0) {
					exportError.value = diagnosticErrorMessage(fallbackErrors)
					return
				}
				mesh = currentMesh.value
			}
		}
	}
	if (!mesh) return

	if (exportFormat.value === '3mf') {
		const data = meshTo3mf(mesh, props.entry || 'model')
		triggerDownload(data, '3mf')
		showExportDialog.value = false
		return
	}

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

async function onExportPresetChange() {
	exportPresetError.value = null
	exportPresetSkipped.value = []
	exportError.value = null
	const revision = ++exportPreviewRevision
	try {
		let exportStore: GenerationParameters
		try {
			exportStore = resolveExportParameters()
		} catch (error) {
			exportPresetError.value = error instanceof Error ? error.message : String(error)
			return
		}
		if (!exportPreset.value) {
			const { mesh, stats, pack } = await resolveExport()
			if (revision !== exportPreviewRevision || !showExportDialog.value) return
			const resolvedErrors = exportBlockingErrors(pack?.diagnostics)
			diagnostics.value = pack?.diagnostics ?? diagnostics.value
			exportError.value = resolvedErrors.length > 0 ? diagnosticErrorMessage(resolvedErrors) : null
			currentMesh.value = mesh
			currentStats.value = stats
			exportWarning.value = printabilityWarning(stats)
			return
		}
		const pack = await renderFinalExport(exportStore)
		if (revision !== exportPreviewRevision || !showExportDialog.value) return
		currentMesh.value = unpackMesh(pack)
		currentStats.value = null
		exportWarning.value = ''
		const presetErrors = exportBlockingErrors(pack.diagnostics)
		diagnostics.value = pack.diagnostics ?? []
		exportError.value = presetErrors.length > 0 ? diagnosticErrorMessage(presetErrors) : null
		const stats = await analyzePackRemote(pack).catch(() => null)
		if (revision !== exportPreviewRevision || !showExportDialog.value) return
		currentStats.value = stats
		exportWarning.value = stats ? printabilityWarning(stats) : ''
	} catch (error) {
		if (revision !== exportPreviewRevision) return
		const attached = errorDiagnostics(error)
		const attachedErrors = exportBlockingErrors(attached)
		if (attachedErrors.length > 0) {
			diagnostics.value = attached
			exportError.value = diagnosticErrorMessage(attachedErrors)
			return
		}
		exportPresetError.value = error instanceof Error ? error.message : String(error)
	}
}

async function openExportDialog(format: ExportFormat) {
	// Resolve on demand, always awaiting the latest source (repaired mesh, or
	// the newest worker pack — waiting out any in-flight render). unpackMesh
	// only reads the pack — its transferred buffers are not detached, so
	// preview/export can repeat with the same pack.
	const { mesh, stats, pack } = await resolveExport()
	const resolvedErrors = exportBlockingErrors(pack?.diagnostics)
	diagnostics.value = pack?.diagnostics ?? diagnostics.value
	exportError.value = resolvedErrors.length > 0 ? diagnosticErrorMessage(resolvedErrors) : null
	currentMesh.value = mesh
	exportFormat.value = format
	currentStats.value = stats
	exportWarning.value = printabilityWarning(stats)
	exportPresetError.value = null
	exportPresetSkipped.value = []
	const openErrors = exportBlockingErrors(pack?.diagnostics)
	if (pack?.diagnostics) diagnostics.value = pack.diagnostics
	exportError.value = openErrors.length > 0 ? diagnosticErrorMessage(openErrors) : null
	showExportDialog.value = true
	if (exportPreset.value) void onExportPresetChange()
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
	<Splitter
		ref="splitterRef"
		class="full-size"
		:class="{ 'viewer-splitter-hidden': !displaySettings.showParameters }"
		stateStorage="local"
		:stateKey="displaySettings.showParameters ? 'viewer-parameter-splitter' : undefined"
	>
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
				<div v-if="showCog && !renderError" class="viewer-pending">
					<div class="viewer-spinner-box" :class="{ 'viewer-spinner-box-large': !displayedMesh }">
						<Spinner class="viewer-loading" icon="cog" :size="displayedMesh ? 3 : 10" />
					</div>
					<span class="pending-elapsed" aria-live="polite">
						{{ pendingElapsedSeconds.toFixed(1) }}s
					</span>
					<button type="button" class="cancel-render" aria-label="Cancel render" @click="cancelPreview">
						Cancel render
					</button>
				</div>
				<div v-else-if="isPending && !renderError" class="viewer-pending">
					<button type="button" class="cancel-render" aria-label="Cancel render" @click="cancelPreview">
						Cancel render
					</button>
				</div>
				<div v-if="renderCancelled && !renderError" class="render-cancelled" role="status">
					Render cancelled
				</div>
				<button
					v-if="!displaySettings.showParameters && (diagnosticCounts.error || diagnosticCounts.warning)"
					type="button"
					class="viewer-diagnostics-indicator"
					:aria-label="`Show model diagnostics: ${diagnosticSummary}`"
					:title="`Show model diagnostics: ${diagnosticSummary}`"
					@click="showDiagnosticsInSidebar"
				>
					<span v-if="diagnosticCounts.error" class="viewer-diagnostics-indicator-error">
						🔴 {{ diagnosticCounts.error }}
					</span>
					<span v-if="diagnosticCounts.warning" class="viewer-diagnostics-indicator-warning">
						🟡 {{ diagnosticCounts.warning }}
					</span>
				</button>
			</div>
		</SplitterPanel>
		<SplitterPanel :size="displaySettings.showParameters ? 20 : 0" :style="{ minWidth: '300px' }">
			<div class="parameters-panel">
				<Parameters
					ref="parametersRef"
					:diagnostics="diagnostics"
					:notes="displayedNotes"
					v-model:presetDocument="presetDocument"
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
					:file-id="props.module"
					:parameters-config="dispatchConfig"
					:library-config="libraryConfig"
					:selected-export="entry"
					:reachability="reachability"
					:read-keys="renderReadKeys"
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
			<div v-if="exportError" class="parameter-validation-errors" role="alert" data-testid="export-error">
				{{ exportError }}
			</div>
			<div hidden>
			</div>
		</div>
		<div class="export-preset">
			<label>
				Preset
				<select
					v-model="exportPreset"
					data-testid="export-preset-select"
					aria-label="Export preset"
					:disabled="!exportPresetNames.length"
					@change="onExportPresetChange"
				>
					<option value="">Current parameters</option>
					<option v-for="name in exportPresetNames" :key="name" :value="name">{{ name }}</option>
				</select>
			</label>
			<small v-if="exportPreset">
				Export applies preset "{{ exportPreset }}" over the current settings.
				<template v-if="repairedMesh">Repair is bypassed for preset exports.</template>
			</small>
			<small v-else-if="!exportPresetNames.length">
				Load a presets file in Parameters to choose a named preset.
			</small>
			<div v-if="exportPresetError" class="parameter-validation-errors" role="alert">
				{{ exportPresetError }}
			</div>
			<ul v-if="exportPresetSkipped.length" class="export-preset-skipped">
				<li v-for="skip in exportPresetSkipped" :key="skip.id">
					Skipped locked {{ skip.id }}
				</li>
			</ul>
		</div>
		<div class="quality-profiles">
			<label>
				Preview grain
				<input
					type="number"
					step="any"
					min="0"
					:value="(props.qualityProfiles?.preview?.grain as number | undefined) ?? (storedQualityProfiles.preview?.grain as number | undefined) ?? ''"
					@change="(e) => setQualityGrain('preview', (e.target as HTMLInputElement).value)"
				/>
			</label>
			<label>
				Final grain
				<input
					type="number"
					step="any"
					min="0"
					:value="(props.qualityProfiles?.final?.grain as number | undefined) ?? (storedQualityProfiles.final?.grain as number | undefined) ?? ''"
					@change="(e) => setQualityGrain('final', (e.target as HTMLInputElement).value)"
				/>
			</label>
			<small>Final grain is applied by a final render on export; preview grain applies to interactive previews.</small>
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

.viewer-splitter-hidden
	:deep(.p-splitter-gutter)
		display: none
	:deep(.p-splitterpanel:last-child)
		display: none
	:deep(.p-splitterpanel:first-child)
		flex-basis: 100% !important

.viewer-spinner-box
	position: relative
	width: 3rem
	height: 3rem
	flex: none
	overflow: hidden

	&.viewer-spinner-box-large
		width: 10rem
		height: 10rem

.viewer-loading
	position: absolute
	inset: 0
	width: 100%
	height: 100%
	pointer-events: none

.viewer-pending
	position: absolute
	inset: 0
	display: flex
	flex-direction: column
	align-items: center
	justify-content: center
	gap: 0.5rem
	pointer-events: none
	z-index: 5

.viewer-pending .cancel-render
	pointer-events: auto

.pending-elapsed
	font-family: var(--font-family-mono, monospace)
	font-size: 0.9rem
	color: var(--text-color-secondary)

.cancel-render
	padding: 0.35rem 0.8rem
	border-radius: 4px
	border: 1px solid var(--surface-border, #dee2e6)
	background: var(--surface-ground, #f8f9fa)
	color: var(--text-color)
	cursor: pointer
	font-size: 0.85rem
	font-weight: 600

.render-cancelled
	position: absolute
	bottom: 1rem
	left: 50%
	transform: translateX(-50%)
	padding: 0.4rem 0.9rem
	border-radius: 4px
	background: rgba(234, 179, 8, 0.15)
	border: 1px solid rgba(234, 179, 8, 0.4)
	color: #b45309
	font-size: 0.85rem
	font-weight: 600
	z-index: 10

.viewer-diagnostics-indicator
	position: absolute
	top: 0.75rem
	left: 0.75rem
	display: inline-flex
	align-items: center
	gap: 0.4rem
	padding: 0.3rem 0.55rem
	border-radius: 999px
	border: 1px solid var(--surface-border, #dee2e6)
	background: var(--surface-ground, #f8f9fa)
	color: var(--text-color)
	font-size: 0.78rem
	font-weight: 600
	cursor: pointer
	z-index: 0

.viewer-diagnostics-indicator:hover
	border-color: var(--primary-color, #3b82f6)

.viewer-diagnostics-indicator-error
	color: #ef4444

.viewer-diagnostics-indicator-warning
	color: #b45309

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
