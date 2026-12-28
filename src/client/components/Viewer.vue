<template>
	<div class="export-viewer" ref="container">
		<canvas ref="canvas"></canvas>
	</div>
</template>

<script setup lang="ts">
import { prepareCreasedGeometry } from '@client/lib/creased-geometry'
import {
	type MeshPack,
	isMeshPack,
	packBounds,
	packMesh,
	previewGridCacheKey,
	previewGridPlanes,
	previewGridRanges,
	previewGridStep,
} from '@client/lib/pack'
import type { AMesh } from '@tsculpt/types'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { isDark } from '../lib/stores'

const colors = {
	dark: {
		background: 0x242424,
		mesh: 0x00a0ff,
		edges: 0x000000,
		ambient: 0x7090ff,
		camera: 0x7090ff,
		top: 0x6080ff,
		side: 0x6080ff,
	},
	light: {
		background: 0xf0f0f0,
		mesh: 0x0060ff,
		edges: 0x404040,
		ambient: 0xb0c0ff,
		camera: 0x90a0ff,
		top: 0x90a0ff,
		side: 0x90a0ff,
	},
}

const props = defineProps<{
	/** A MeshPack is consumed directly (no unpack/copy); an AMesh is packed on demand (repair). */
	viewed: AMesh | MeshPack
	displayMode: 'solid' | 'wireframe' | 'solid-edges'
	showAxes: boolean
}>()

const container = ref<HTMLDivElement>()
const canvas = ref<HTMLCanvasElement>()
let scene: THREE.Scene
let camera: THREE.PerspectiveCamera
let renderer: THREE.WebGLRenderer
let controls: OrbitControls
let mesh: THREE.Mesh | null = null
let edges: THREE.LineSegments | null = null
let referenceGrid: THREE.Group | null = null
let isInitialized = false
let hasSeenRealMesh = false
let lastViewedMesh: AMesh | MeshPack | null = null
let edgesGeometryFor: THREE.BufferGeometry | null = null
let lastGridKey: string | null = null
// Test/e2e instrumentation (also exposed via defineExpose): build/dispose/render counts.
const viewerDebug = {
	gridBuilds: 0,
	gridDisposals: 0,
	edgesBuilds: 0,
	renderCount: 0,
	geometryPreparations: 0,
}
function syncViewerDebug() {
	if (!canvas.value) return
	const d = canvas.value.dataset
	d.gridBuilds = String(viewerDebug.gridBuilds)
	d.gridDisposals = String(viewerDebug.gridDisposals)
	d.edgesBuilds = String(viewerDebug.edgesBuilds)
	d.renderCount = String(viewerDebug.renderCount)
	d.geometryPreparations = String(viewerDebug.geometryPreparations)
	d.hasMesh = String(mesh !== null)
	d.hasGrid = String(referenceGrid !== null)
	d.hasEdges = String(edges !== null)
	d.edgesVisible = String(edges?.visible ?? false)
}
let animationFrameId: number | null = null
let isOrbiting = false

function renderScene() {
	if (!renderer || !scene || !camera) return
	renderer.render(scene, camera)
	viewerDebug.renderCount++
	syncViewerDebug()
}

// Watch for theme changes
watch(isDark, updateColors, { immediate: false })

watch(
	() => props.showAxes,
	() => {
		updateReferenceGrid()
		renderScene()
	}
)

function updateColors() {
	if (!scene || !mesh) return

	const theme = isDark.value ? colors.dark : colors.light
	scene.background = new THREE.Color(theme.background)
	;(mesh.material as THREE.MeshStandardMaterial).color.setHex(theme.mesh)
	if (edges) (edges.material as THREE.LineBasicMaterial).color.setHex(theme.edges)

	// Update lights
	scene.traverse((object) => {
		if (object instanceof THREE.Light) {
			if (object instanceof THREE.AmbientLight) {
				object.color.setHex(theme.ambient)
			} else if (object.parent === camera) {
				object.color.setHex(theme.camera)
			} else if (object.position.y > 0) {
				object.color.setHex(theme.top)
			} else {
				object.color.setHex(theme.side)
			}
		}
	})

	updateReferenceGrid()
	renderScene()
}

// Expose resetCamera and getCameraState for external use
function resetCamera() {
	if (!camera || !controls || !mesh) return

	const geometry = mesh.geometry
	// Manually compute bounding sphere for better performance
	if (!geometry.boundingSphere) {
		geometry.boundingSphere = new THREE.Sphere()
	}
	const position = geometry.attributes.position
	const center = new THREE.Vector3()
	const count = position.count
	for (let i = 0; i < count; i++) {
		center.x += position.getX(i)
		center.y += position.getY(i)
		center.z += position.getZ(i)
	}
	center.divideScalar(count)
	let maxRadiusSq = 0
	for (let i = 0; i < count; i++) {
		const dx = position.getX(i) - center.x
		const dy = position.getY(i) - center.y
		const dz = position.getZ(i) - center.z
		const distSq = dx * dx + dy * dy + dz * dz
		if (distSq > maxRadiusSq) maxRadiusSq = distSq
	}
	geometry.boundingSphere.set(center, Math.sqrt(maxRadiusSq))

	if (geometry.boundingSphere) {
		const { center: sphereCenter, radius } = geometry.boundingSphere
		const fov = (camera.fov * Math.PI) / 180
		const distance = (radius * 2.5) / Math.tan(fov / 2)

		camera.position.set(sphereCenter.x, sphereCenter.y, sphereCenter.z + distance)
		controls.target.copy(sphereCenter)
		controls.update()
		renderScene()
	}
}

function getCameraState() {
	return {
		position: camera.position.clone(),
		target: controls.target.clone(),
	}
}

defineExpose({
	resetCamera,
	getCameraState,
	debugState: () => ({
		...viewerDebug,
		hasMesh: mesh !== null,
		hasGrid: referenceGrid !== null,
		hasEdges: edges !== null,
		edgesVisible: edges?.visible ?? false,
		gridKey: lastGridKey,
	}),
})

function init() {
	if (!container.value || !canvas.value) return
	if (isInitialized) {
		// Just reattach to new canvas
		renderer.setSize(container.value.clientWidth, container.value.clientHeight)
		renderer.setPixelRatio(window.devicePixelRatio)
		renderer.domElement = canvas.value
		return
	}

	isInitialized = true

	// Scene setup
	scene = new THREE.Scene()
	const theme = isDark.value ? colors.dark : colors.light
	scene.background = new THREE.Color(theme.background)

	// Camera setup
	const width = container.value.clientWidth
	const height = container.value.clientHeight
	camera = new THREE.PerspectiveCamera(50, width / height, 0.1, 10000)
	camera.position.set(0, 0, 5)

	// Renderer setup
	renderer = new THREE.WebGLRenderer({
		canvas: canvas.value,
		antialias: true,
	})
	renderer.setSize(width, height)
	renderer.setAnimationLoop(null) // Disable automatic render loop

	// Controls setup
	controls = new OrbitControls(camera, canvas.value)
	controls.enableDamping = false
	controls.zoomToCursor = true
	controls.target.set(0, 0, 0)

	// Set up demand-driven rendering via OrbitControls events
	controls.addEventListener('start', () => {
		isOrbiting = true
		animate()
	})
	controls.addEventListener('end', () => {
		isOrbiting = false
		if (animationFrameId !== null) {
			cancelAnimationFrame(animationFrameId)
			animationFrameId = null
		}
	})
	controls.addEventListener('change', () => {
		renderScene()
	})

	// Lighting setup
	setupLights()

	// Initial mesh
	updateGeometry()

	// If this is the first real mesh, frame it and remember not to reframe on
	// subsequent mesh updates.
	if (mesh && !hasSeenRealMesh) {
		hasSeenRealMesh = true
		resetCamera()
	}

	// Initial render
	renderScene()
}

function setupLights() {
	const theme = isDark.value ? colors.dark : colors.light

	const ambientLight = new THREE.AmbientLight(theme.ambient, 0.8)
	scene.add(ambientLight)

	const cameraLight = new THREE.DirectionalLight(theme.camera, 0.1)
	camera.add(cameraLight)
	cameraLight.position.set(0, 0, 1)
	scene.add(camera)

	const topLight = new THREE.DirectionalLight(theme.top, 0.7)
	topLight.position.set(0, 1, 0)
	scene.add(topLight)

	const sideLight = new THREE.DirectionalLight(theme.side, 0.5)
	sideLight.position.set(1, 0, 0)
	scene.add(sideLight)
}

function createGridLabel(text: string, size: number) {
	const label = document.createElement('canvas')
	label.width = 256
	label.height = 64
	const context = label.getContext('2d')!
	context.font = '36px sans-serif'
	context.textAlign = 'center'
	context.textBaseline = 'middle'
	context.fillStyle = isDark.value ? '#dedede' : '#383838'
	context.fillText(text, label.width / 2, label.height / 2)

	const map = new THREE.CanvasTexture(label)
	map.colorSpace = THREE.SRGBColorSpace
	const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map, depthWrite: false }))
	sprite.scale.set(size * 4, size, 1)
	return sprite
}

function disposeReferenceGrid() {
	lastGridKey = null
	if (!referenceGrid) return
	viewerDebug.gridDisposals++
	for (const object of referenceGrid.children) {
		if (object instanceof THREE.LineSegments) {
			object.geometry.dispose()
			object.material.dispose()
		} else if (object instanceof THREE.Sprite) {
			object.material.map?.dispose()
			object.material.dispose()
		}
	}
	referenceGrid.removeFromParent()
	referenceGrid = null
}

function updateReferenceGrid() {
	if (!scene || !props.showAxes || !mesh) {
		disposeReferenceGrid()
		return
	}
	mesh.geometry.computeBoundingBox()
	const bounds = mesh.geometry.boundingBox!
	const size = bounds.getSize(new THREE.Vector3())
	const span = Math.max(size.x, size.y, size.z)
	if (!Number.isFinite(span) || span <= 0) {
		// Degenerate extent: no valid grid — drop any stale one (and its key).
		disposeReferenceGrid()
		return
	}
	const step = previewGridStep(span)
	const flatBounds: [number, number, number, number, number, number] = [
		bounds.min.x,
		bounds.min.y,
		bounds.min.z,
		bounds.max.x,
		bounds.max.y,
		bounds.max.z,
	]
	const ranges = previewGridRanges(flatBounds, step)
	const planes = previewGridPlanes(ranges, step)
	const key = previewGridCacheKey(ranges, planes, step, isDark.value ? 'dark' : 'light')
	// Reuse grid (and its labels/textures) when the effective grid is unchanged.
	if (referenceGrid && key === lastGridKey) return
	disposeReferenceGrid()
	lastGridKey = key
	const axes = ['x', 'y', 'z'] as const

	viewerDebug.gridBuilds++
	referenceGrid = new THREE.Group()
	const gridColor = isDark.value ? 0xbfc6d1 : 0x4b5563
	for (const [normal, u, v] of [
		[2, 0, 1],
		[1, 0, 2],
		[0, 1, 2],
	]) {
		const plane = planes[normal]
		const lines: number[] = []
		const majorLines: number[] = []

		for (const [axis, across] of [
			[u, v],
			[v, u],
		]) {
			const range = ranges[axis]
			const acrossRange = ranges[across]
			for (let tick = range.min; tick <= range.max; tick++) {
				const position = tick * step
				const start = new THREE.Vector3()
					.setComponent(normal, plane)
					.setComponent(axis, position)
					.setComponent(across, acrossRange.min * step)
				const end = start.clone().setComponent(across, acrossRange.max * step)
				const major = tick % 5 === 0 || tick === range.min || tick === range.max
				;(major ? majorLines : lines).push(...start.toArray(), ...end.toArray())

				if (major) {
					const label = createGridLabel(
						`${axes[axis].toUpperCase()} ${Number(position.toPrecision(10))}`,
						step * 0.4
					)
					label.position.copy(start).setComponent(across, (acrossRange.min - 0.45) * step)
					referenceGrid.add(label)
				}
			}
		}

		for (const [vertices, opacity] of [
			[lines, 0.24],
			[majorLines, 0.48],
		] as const) {
			const geometry = new THREE.BufferGeometry()
			geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3))
			const material = new THREE.LineBasicMaterial({
				color: gridColor,
				opacity,
				transparent: true,
				depthWrite: false,
			})
			referenceGrid.add(new THREE.LineSegments(geometry, material))
		}
	}
	scene.add(referenceGrid)
}

function disposeEdges() {
	if (edges) {
		scene?.remove(edges)
		edges.geometry.dispose()
		;(edges.material as THREE.Material).dispose()
		edges = null
	}
	edgesGeometryFor = null
}

function disposeMesh() {
	if (mesh) {
		scene?.remove(mesh)
		mesh.geometry.dispose()
		;(mesh.material as THREE.Material).dispose()
		mesh = null
	}
	disposeEdges()
}

/** Build edge overlay lazily — only for solid-edges, only per current geometry. */
function ensureEdges() {
	if (!scene || !mesh || props.displayMode !== 'solid-edges') return
	if (edges && edgesGeometryFor === mesh.geometry) {
		edges.visible = true
		return
	}
	disposeEdges()
	const theme = isDark.value ? colors.dark : colors.light
	viewerDebug.edgesBuilds++
	edges = new THREE.LineSegments(
		new THREE.EdgesGeometry(mesh.geometry),
		new THREE.LineBasicMaterial({ color: theme.edges, linewidth: 1 })
	)
	edges.frustumCulled = true
	edges.visible = true
	edgesGeometryFor = mesh.geometry
	scene.add(edges)
}

function updateGeometry() {
	if (!scene) return
	const theme = isDark.value ? colors.dark : colors.light
	if (lastViewedMesh === props.viewed && mesh) {
		// Same source object: geometry unchanged; only conditional overlays.
		ensureEdges()
		updateReferenceGrid()
		renderScene()
		return
	}
	const pack: MeshPack = isMeshPack(props.viewed) ? props.viewed : packMesh(props.viewed)
	const positions = pack.vertices
	const indices = pack.indices
	const vertexCount = Math.floor(positions.length / 3)
	if (vertexCount === 0 || indices.length === 0) {
		disposeMesh()
		lastViewedMesh = props.viewed
		updateReferenceGrid() // mesh is null here, so this also clears the grid state
		if (!isOrbiting) renderScene()
		return
	}
	let maxIdx = 0
	let oob = false
	for (let i = 0; i < indices.length; i++) {
		if (indices[i] > maxIdx) maxIdx = indices[i]
		if (indices[i] >= vertexCount) oob = true
	}
	if (oob) console.warn('[Viewer] OOB indices', { vertexCount, maxIdx, faces: indices.length / 3 })

	disposeMesh()
	// Crease-aware shading: split render vertices at sharp edges (>=30°) and
	// use angle-weighted normals, once per changed source. Source buffers are
	// reused untouched when no splits are needed, so statistics/export paths
	// (which read the original pack) are unaffected. Prepared geometry is
	// reused across display-mode switches (updateGeometry early-returns for
	// the same source) and disposed with the mesh on replacement/unmount.
	viewerDebug.geometryPreparations++
	const prepared = prepareCreasedGeometry(positions, indices)
	const geometry = new THREE.BufferGeometry()
	geometry.setAttribute('position', new THREE.BufferAttribute(prepared.positions, 3))
	geometry.setAttribute('normal', new THREE.BufferAttribute(prepared.normals, 3))
	geometry.setIndex(new THREE.BufferAttribute(prepared.indices, 1))
	const b = packBounds(positions)
	geometry.boundingBox = new THREE.Box3(
		new THREE.Vector3(b[0], b[1], b[2]),
		new THREE.Vector3(b[3], b[4], b[5])
	)
	geometry.boundingSphere = new THREE.Sphere(
		geometry.boundingBox.getCenter(new THREE.Vector3()),
		geometry.boundingBox.getSize(new THREE.Vector3()).length() / 2
	)

	mesh = new THREE.Mesh(
		geometry,
		new THREE.MeshStandardMaterial({
			color: theme.mesh,
			wireframe: props.displayMode === 'wireframe',
		})
	)
	mesh.frustumCulled = true
	scene.add(mesh)
	lastViewedMesh = props.viewed
	ensureEdges()
	updateReferenceGrid()
	if (!isOrbiting) renderScene()
}
function animate() {
	if (!isOrbiting) return
	animationFrameId = requestAnimationFrame(animate)
	controls.update()
	renderer.render(scene, camera)
}

function handleResize() {
	if (!container.value || !camera || !renderer) return

	// Get the actual container dimensions
	const rect = container.value.getBoundingClientRect()
	const width = rect.width
	const height = rect.height

	// Update camera
	camera.aspect = width / height
	camera.updateProjectionMatrix()

	// Update renderer with new size
	renderer.setSize(width, height, true) // true for updateStyle
	renderScene()
}

// Add ResizeObserver for more reliable size updates
onMounted(() => {
	init()
	window.addEventListener('resize', handleResize)

	// Create ResizeObserver
	if (container.value) {
		const observer = new ResizeObserver(() => {
			handleResize()
		})
		observer.observe(container.value)
	}
})

onBeforeUnmount(() => {
	window.removeEventListener('resize', handleResize)
	disposeReferenceGrid()
	disposeMesh()
	controls?.dispose()
	renderer?.dispose()
	if (animationFrameId !== null) cancelAnimationFrame(animationFrameId)
})

// Watch for geometry changes - use identity check inside updateGeometry
watch(
	() => props.viewed,
	() => {
		updateGeometry()
		if (!hasSeenRealMesh) {
			hasSeenRealMesh = true
			resetCamera()
		}
	}
)

// Watch for display mode changes
watch(
	() => props.displayMode,
	(mode) => {
		if (!mesh) return
		;(mesh.material as THREE.MeshStandardMaterial).wireframe = mode === 'wireframe'
		if (mode === 'solid-edges') ensureEdges()
		else if (edges) edges.visible = false
		renderScene()
	},
	{ immediate: true }
)
</script>

<style lang="sass">
.export-viewer
	width: 100%
	height: 100%
	position: relative

	canvas
		width: 100% !important
		height: 100% !important
		display: block

	.controls
		position: absolute
		top: 1rem
		right: 1rem
		display: flex
		gap: 0.5rem

		button
			background: var(--surface-card)
			border: 1px solid var(--surface-border)
			color: var(--text-color)
			padding: 0.5rem 1rem
			border-radius: 4px
			cursor: pointer
			font-size: 0.9rem

			&:hover
				background: var(--surface-hover)


</style>
