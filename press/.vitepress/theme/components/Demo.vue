<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import {
	type NumericKind,
	numericStep,
	parseNumericField,
	sanitizeNumericValue,
	validateNumericValue,
} from '../../../../src/client/lib/numeric-parameter'
import manifest from '../../../demos.gen.json'

const props = defineProps<{ name: string }>()
const demo = manifest.demos.find((d) => d.name === props.name)
if (!demo) throw new Error(`Demo "${props.name}" is not in demos.gen.json — run build-demos`)

type ParamMeta = {
	default: number | boolean
	type?: string
	args?: unknown[]
	group?: string
	caption?: string
}
const paramMeta =
	(demo.parameters as unknown as Record<string, Record<string, ParamMeta>>).default ?? {}
const params = reactive<Record<string, number | boolean>>(
	Object.fromEntries(Object.entries(paramMeta).map(([k, v]) => [k, v.default]))
)
// Editable field text is kept apart from submitted values: clearing a
// field or typing a partial number must not trigger a recompute.
const drafts = reactive<Record<string, string>>(
	Object.fromEntries(Object.entries(paramMeta).map(([k, v]) => [k, String(v.default)]))
)
const controls = computed(() =>
	Object.entries(paramMeta).map(([name, meta]) => {
		const boolean = meta.type === 'boolean'
		const kind: NumericKind | undefined =
			meta.type === 'Integer' ? 'Integer' : meta.type === 'Decimal' ? 'Decimal' : undefined
		const bound = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
		return {
			name,
			// Show the JSDoc caption when declared; library-bucket labels
			// dispatch under their full `lib:<pkg>:` key, so fall back to the
			// bare key (the key itself is unchanged).
			label: (meta.caption ?? name).replace(/^lib:[^:]+:/, ''),
			group: meta.group ?? '',
			boolean,
			kind,
			step: kind ? numericStep(kind) : undefined,
			min: kind ? bound(meta.args?.[0]) : undefined,
			max: kind ? bound(meta.args?.[1]) : undefined,
		}
	})
)

function controlOf(name: string) {
	return controls.value.find((c) => c.name === name)
}

/** Slider pointer/keyboard steps emit only admissible values. */
function onSliderInput(name: string, event: Event) {
	const control = controlOf(name)
	if (!control?.kind) return
	const clean = sanitizeNumericValue((event.target as HTMLInputElement).valueAsNumber, {
		kind: control.kind,
		min: control.min,
		max: control.max,
	})
	if (clean === null) return
	params[name] = clean
	drafts[name] = String(clean)
}

/** Field edits submit only when finite, in range and integer-whole. */
function onFieldInput(name: string, event: Event) {
	const control = controlOf(name)
	const text = (event.target as HTMLInputElement).value
	drafts[name] = text
	if (!control?.kind) return
	const check = validateNumericValue(parseNumericField(text), {
		kind: control.kind,
		min: control.min,
		max: control.max,
	})
	if (check.ok) params[name] = check.value
}

/** Committing an invalid edit restores the last valid value in the field. */
function onFieldCommit(name: string) {
	drafts[name] = String(params[name])
}

function onBooleanInput(name: string, event: Event) {
	params[name] = (event.target as HTMLInputElement).checked
}

// --- Viewport activation -------------------------------------------------
// Inactive (default): OrbitControls is disabled and the canvas imposes no
// touch-action, so wheel/touch gestures scroll the page. Active: the
// controls own pointer/wheel gestures (orbit/pan/zoom) until Escape, the
// explicit exit button, or focus leaving the viewport releases them.
const active = ref(false)
const viewport = ref<HTMLElement | null>(null)

const status = ref<'idle' | 'computing' | 'rendered' | 'error'>('idle')
const statusText = ref('idle')
const host = ref<HTMLElement | null>(null)
type DemoDiagnostic = { severity: string; code: string; source: string; message: string }
const diagnostics = ref<DemoDiagnostic[]>([])
const diagnosticCounts = computed(() => {
	const counts = { error: 0, warning: 0, info: 0 }
	for (const entry of diagnostics.value) {
		if (entry.severity === 'error') counts.error++
		else if (entry.severity === 'warning') counts.warning++
		else counts.info++
	}
	return counts
})
const diagnosticSummary = computed(() => {
	const c = diagnosticCounts.value
	const parts = []
	if (c.error) parts.push(`${c.error} error${c.error === 1 ? '' : 's'}`)
	if (c.warning) parts.push(`${c.warning} warning${c.warning === 1 ? '' : 's'}`)
	if (c.info) parts.push(`${c.info} info`)
	return parts.join(', ')
})

// Shared, single-flight loaders: importing boot runs the full runtime
// registration (all WASM backends, un-narrowed) once per session.
let bootPromise: Promise<any> | undefined
let threePromise: Promise<{ THREE: any; OrbitControls: any }> | undefined
function loadBoot() {
	bootPromise ??= import(/* @vite-ignore */ `${manifest.assetDir}/${manifest.boot}`)
	return bootPromise
}
function loadThree() {
	threePromise ??= Promise.all([
		import('three'),
		import('three/addons/controls/OrbitControls.js'),
	]).then(([THREE, controls]) => ({ THREE, OrbitControls: controls.OrbitControls }))
	return threePromise
}

/** Pre-warm after first paint (design: requestIdleCallback, skipped on saveData). */
function prewarm() {
	const conn = (navigator as any).connection
	if (conn?.saveData) return
	const idle = (window as any).requestIdleCallback
	function run() {
		void loadBoot()
		void loadThree()
	}
	if (idle) idle.call(window, run)
	else setTimeout(run, 200)
}

let renderer: any
let scene: any
let camera: any
let controlsObj: any
let currentMesh: any
let started = false
let meshFramed = false
let runSeq = 0

async function run() {
	// Mark started before any await: parameter changes during the first run
	// (or after a failed run) must schedule a re-run, not be dropped.
	started = true
	const seq = ++runSeq
	status.value = 'computing'
	statusText.value = 'computing…'
	// Clear previous findings at run start so a pending reevaluation never
	// shows stale diagnostics from the prior parameters.
	diagnostics.value = []
	let evaluatedDiagnostics: DemoDiagnostic[] | null = null
	const startedAt = performance.now()
	try {
		const boot = await loadBoot()
		const outcome = await boot.withDiagnostics(
			async (scope: {
				withGlobalsRoot<T>(fn: () => Promise<T>, overrides: Record<string, unknown>): Promise<T>
			}) => {
				return scope.withGlobalsRoot(
					async () => {
						const demoModule = await boot.withModuleInitialization(
							() => import(/* @vite-ignore */ `${manifest.assetDir}/${demo!.entry}`)
						)
						const exports = boot.parameterizedExports(demoModule)
						const fn = exports.default
						if (typeof fn !== 'function')
							throw new Error(`Demo "${props.name}" has no default export`)
						return boot.resolveComputable(
							await fn(
								fn.paramBindings?.length
									? boot.reconstructParameterArguments(fn.paramBindings, params)
									: { ...params }
							)
						)
					},
					{ ...boot.defaultGlobals }
				)
			}
		)
		if (seq !== runSeq) return // a newer run superseded this one
		const mesh = outcome.value
		evaluatedDiagnostics = outcome.diagnostics
		diagnostics.value = outcome.diagnostics
		await render(mesh)
		status.value = 'rendered'
		const counts = diagnosticCounts.value
		const diagText =
			outcome.diagnostics.length > 0
				? ` · ${counts.error} error(s), ${counts.warning} warning(s), ${counts.info} info`
				: ''
		statusText.value = `rendered in ${Math.round(performance.now() - startedAt)} ms · ${(mesh.faces?.length ?? 0).toLocaleString()} triangles${diagText}`
	} catch (error) {
		if (seq !== runSeq) return
		status.value = 'error'
		statusText.value = error instanceof Error ? error.message : String(error)
		const attached = (error as { diagnostics?: DemoDiagnostic[] })?.diagnostics
		// Preserve model findings captured before a later render failure;
		// only replace them when the failure itself carries diagnostics.
		diagnostics.value = Array.isArray(attached) ? attached : (evaluatedDiagnostics ?? [])
	}
}

function onCameraChange() {
	if (renderer && scene && camera) renderer.render(scene, camera)
}

function applyActivation() {
	if (!controlsObj) return
	controlsObj.enabled = active.value
	const canvas = renderer?.domElement as HTMLElement | undefined
	// OrbitControls sets touch-action:none on its dom element in its
	// constructor; always overwrite it explicitly so an inactive viewport
	// never traps touch scrolling (and active gestures keep theirs).
	if (canvas) canvas.style.touchAction = active.value ? 'none' : ''
}

function activate() {
	active.value = true
	applyActivation()
	viewport.value?.focus()
}

function deactivate() {
	if (!active.value) return
	active.value = false
	applyActivation()
}

function onViewportKeydown(event: KeyboardEvent) {
	if (event.key === 'Escape') {
		event.preventDefault()
		deactivate()
		viewport.value?.blur()
	}
}

function onViewportFocusout(event: FocusEvent) {
	const related = event.relatedTarget as Node | null
	if (related && viewport.value?.contains(related)) return
	deactivate()
}

/** Dispose a mesh's own and child (edges) geometries and materials. */
function disposeMesh(mesh: any) {
	if (!mesh) return
	mesh.traverse?.((child: any) => {
		child.geometry?.dispose()
		const materials = Array.isArray(child.material)
			? child.material
			: child.material
				? [child.material]
				: []
		for (const material of materials) material.dispose()
	})
	// traverse() includes the mesh itself; guard the no-traverse fallback.
	if (!mesh.traverse) {
		mesh.geometry?.dispose()
		mesh.material?.dispose()
	}
}

async function render(mesh: any) {
	if (!host.value) return
	const { THREE, OrbitControls } = await loadThree()
	if (!renderer) {
		renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
		renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
		host.value.appendChild(renderer.domElement)
		scene = new THREE.Scene()
		camera = new THREE.PerspectiveCamera(45, 1, 0.1, 10000)
		controlsObj = new OrbitControls(camera, renderer.domElement)
		applyActivation()
		controlsObj.addEventListener('change', onCameraChange)
		scene.add(new THREE.AmbientLight(0xffffff, 0.9))
		const light = new THREE.DirectionalLight(0xffffff, 1.6)
		light.position.set(30, 50, 40)
		scene.add(light)
		resize()
	}
	const positions = new Float32Array(mesh.vectors.length * 3)
	mesh.vectors.forEach((v: any, i: number) => {
		const xyz = Array.isArray(v) ? v : [v.x ?? v[0], v.y ?? v[1], v.z ?? v[2]]
		positions.set(xyz, i * 3)
	})
	const indices = new Uint32Array(mesh.faces.flat())
	const geometry = new THREE.BufferGeometry()
	geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
	geometry.setIndex(new THREE.BufferAttribute(indices, 1))
	geometry.computeVertexNormals()
	const next = new THREE.Mesh(
		geometry,
		new THREE.MeshStandardMaterial({ color: 0x7aa7e8, flatShading: true })
	)
	const edges = new THREE.LineSegments(
		new THREE.EdgesGeometry(geometry, 30),
		new THREE.LineBasicMaterial({ color: 0x223a5e, transparent: true, opacity: 0.5 })
	)
	next.add(edges)
	if (currentMesh) {
		// Keep the previous geometry on screen until its replacement is ready.
		scene.remove(currentMesh)
		disposeMesh(currentMesh)
	}
	currentMesh = next
	scene.add(currentMesh)
	geometry.computeBoundingSphere()
	const { center, radius } = geometry.boundingSphere
	if (!meshFramed) {
		meshFramed = true
		camera.position.set(center.x + radius * 1.4, center.y + radius, center.z + radius * 1.4)
		controlsObj.target.set(center.x, center.y, center.z)
	}
	controlsObj.update()
	renderer.render(scene, camera)
}

function resize() {
	if (!host.value || !renderer) return
	const { width, height } = host.value.getBoundingClientRect()
	if (!width || !height) return
	renderer.setSize(width, height)
	camera.aspect = width / height
	camera.updateProjectionMatrix()
}

let observer: IntersectionObserver | undefined
let resizeObserver: ResizeObserver | undefined
let debounce: ReturnType<typeof setTimeout> | undefined

onMounted(() => {
	prewarm()
	if (host.value && 'IntersectionObserver' in window) {
		observer = new IntersectionObserver(
			(entries) => {
				if (entries.some((e) => e.isIntersecting)) {
					observer?.disconnect()
					void run()
				}
			},
			{ rootMargin: '200px' }
		)
		observer.observe(host.value)
		resizeObserver = new ResizeObserver(() => {
			resize()
			if (renderer && scene && camera) renderer.render(scene, camera)
		})
		resizeObserver.observe(host.value)
	} else {
		void run()
	}
})

watch(params, () => {
	if (!started) return
	clearTimeout(debounce)
	debounce = setTimeout(() => void run(), 250)
})

onBeforeUnmount(() => {
	observer?.disconnect()
	resizeObserver?.disconnect()
	clearTimeout(debounce)
	deactivate()
	if (controlsObj) {
		controlsObj.removeEventListener('change', onCameraChange)
		controlsObj.dispose()
		controlsObj = undefined
	}
	if (currentMesh) {
		disposeMesh(currentMesh)
		currentMesh = undefined
	}
	if (renderer) {
		renderer.dispose()
		renderer.domElement?.remove()
		renderer = undefined
	}
})
</script>

<template>
	<div class="tsculpt-demo" :data-demo="name">
		<div class="tsculpt-demo-controls">
			<label v-for="control in controls" :key="control.name" class="tsculpt-demo-control">
				<span v-if="control.group" class="tsculpt-demo-group">{{ control.group }}</span>
				<span>{{ control.label }}</span>
				<input
					v-if="control.boolean"
					:checked="Boolean(params[control.name])"
					type="checkbox"
					@change="onBooleanInput(control.name, $event)"
				/>
				<template v-else>
					<input
						:value="params[control.name]"
						type="range"
						:min="control.min"
						:max="control.max"
						:step="control.step"
						@input="onSliderInput(control.name, $event)"
					/>
					<input
						:value="drafts[control.name]"
						type="number"
						:min="control.min"
						:max="control.max"
						:step="control.step"
						@input="onFieldInput(control.name, $event)"
						@change="onFieldCommit(control.name)"
					/>
				</template>
			</label>
		</div>
		<div
			ref="viewport"
			class="tsculpt-demo-viewport"
			:class="{ 'is-active': active }"
			tabindex="0"
			aria-label="Demo viewport. Activate it to orbit, pan and zoom; press Escape to exit."
			@keydown="onViewportKeydown"
			@focusout="onViewportFocusout"
		>
			<div ref="host" class="tsculpt-demo-canvas" />
			<button
				v-if="!active"
				type="button"
				class="tsculpt-demo-activate"
				@click="activate"
			>
				Interact with demo
			</button>
			<button
				v-else
				type="button"
				class="tsculpt-demo-exit"
				@click="deactivate"
			>
				Exit interaction (Esc)
			</button>
			<span v-if="active" class="tsculpt-demo-hint">Drag to orbit · right-drag to pan · scroll to zoom · Esc to exit</span>
		</div>
		<p class="tsculpt-demo-status" role="status" :data-status="status">{{ statusText }}</p>
		<details v-if="diagnostics.length" class="tsculpt-demo-diagnostics">
			<summary>{{ diagnosticSummary }}</summary>
			<ul>
				<li
					v-for="(entry, index) in diagnostics"
					:key="`${entry.source}-${entry.code}-${index}`"
					:data-severity="entry.severity"
				>
					<strong>{{ entry.severity }}:</strong> {{ entry.message }}
					<span class="tsculpt-demo-diagnostic-source">({{ entry.source }}/{{ entry.code }})</span>
				</li>
			</ul>
		</details>
	</div>
</template>

<style scoped>
.tsculpt-demo {
	border: 1px solid var(--vp-c-divider);
	border-radius: 8px;
	padding: 12px;
	margin: 16px 0;
}
.tsculpt-demo-controls {
	display: flex;
	flex-wrap: wrap;
	gap: 8px 20px;
	margin-bottom: 8px;
}
.tsculpt-demo-control {
	display: flex;
	align-items: center;
	gap: 6px;
	font-size: 13px;
}
.tsculpt-demo-group {
	font-weight: 600;
	opacity: 0.7;
}
.tsculpt-demo-control input[type='number'] {
	width: 4.5em;
}
.tsculpt-demo-canvas {
	height: 320px;
}
.tsculpt-demo-canvas :deep(canvas) {
	display: block;
	touch-action: auto;
}
.tsculpt-demo-viewport {
	position: relative;
	border-radius: 6px;
}
.tsculpt-demo-viewport.is-active {
	outline: 2px solid var(--vp-c-brand-1);
	outline-offset: 2px;
}
.tsculpt-demo-activate,
.tsculpt-demo-exit {
	position: absolute;
	top: 8px;
	right: 8px;
	z-index: 1;
	font-size: 12px;
	line-height: 1.4;
	padding: 4px 10px;
	border-radius: 6px;
	border: 1px solid var(--vp-c-divider);
	background: var(--vp-c-bg);
	color: var(--vp-c-text-1);
	cursor: pointer;
}
.tsculpt-demo-hint {
	position: absolute;
	left: 8px;
	bottom: 8px;
	z-index: 1;
	font-size: 12px;
	padding: 2px 8px;
	border-radius: 6px;
	background: var(--vp-c-bg);
	border: 1px solid var(--vp-c-divider);
	pointer-events: none;
}
.tsculpt-demo-status {
	font-size: 13px;
	margin: 8px 0 0;
}
.tsculpt-demo-status[data-status='error'] {
	color: var(--vp-c-danger-1);
}
.tsculpt-demo-diagnostics {
	margin-top: 8px;
	font-size: 13px;
}
.tsculpt-demo-diagnostics summary {
	cursor: pointer;
}
.tsculpt-demo-diagnostics ul {
	margin: 6px 0 0;
	padding-left: 18px;
}
.tsculpt-demo-diagnostics li[data-severity='error'] {
	color: var(--vp-c-danger-1);
}
.tsculpt-demo-diagnostics li[data-severity='warning'] {
	color: var(--vp-c-warning-1);
}
.tsculpt-demo-diagnostic-source {
	opacity: 0.7;
	font-size: 12px;
}
</style>
