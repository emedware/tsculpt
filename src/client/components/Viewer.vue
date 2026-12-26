<template>
	<div class="export-viewer" ref="container">
		<canvas ref="canvas"></canvas>
	</div>
</template>

<script setup lang="ts">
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
	viewed: AMesh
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
let lastViewedMesh: AMesh | null = null
let animationFrameId: number | null = null
let isOrbiting = false

function renderScene() {
	if (!renderer || !scene || !camera) return
	renderer.render(scene, camera)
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
	if (!scene || !mesh || !edges) return

	const theme = isDark.value ? colors.dark : colors.light
	scene.background = new THREE.Color(theme.background)
	;(mesh.material as THREE.MeshStandardMaterial).color.setHex(theme.mesh)
	;(edges.material as THREE.LineBasicMaterial).color.setHex(theme.edges)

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

defineExpose({ resetCamera, getCameraState })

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
	if (!referenceGrid) return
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
	disposeReferenceGrid()
	if (!scene || !props.showAxes || !mesh || !props.viewed.faces?.length) return

	mesh.geometry.computeBoundingBox()
	const bounds = mesh.geometry.boundingBox!
	const size = bounds.getSize(new THREE.Vector3())
	const span = Math.max(size.x, size.y, size.z)
	if (!Number.isFinite(span) || span <= 0) return

	const targetStep = span / 12
	const magnitude = 10 ** Math.floor(Math.log10(targetStep))
	const step = ([1, 2, 5, 10].find((factor) => factor * magnitude >= targetStep) ?? 10) * magnitude
	const axes = ['x', 'y', 'z'] as const
	const ranges = axes.map((axis) => ({
		min: Math.floor(bounds.min[axis] / step) - 1,
		max: Math.ceil(bounds.max[axis] / step) + 1,
	}))

	referenceGrid = new THREE.Group()
	const gridColor = isDark.value ? 0xbfc6d1 : 0x4b5563
	for (const [normal, u, v] of [
		[2, 0, 1],
		[1, 0, 2],
		[0, 1, 2],
	]) {
		const { min, max } = ranges[normal]
		const plane = min <= 0 && max >= 0 ? 0 : min * step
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

function updateGeometry() {
	if (!scene) return

	const theme = isDark.value ? colors.dark : colors.light
	const isIdentityChange = lastViewedMesh === props.viewed

	if (
		props.viewed.vectors &&
		props.viewed.vectors.length > 0 &&
		props.viewed.faces &&
		props.viewed.faces.length > 0
	) {
		// Build indexed geometry - use unique vertices with index buffer
		const vertexCount = props.viewed.vectors.length
		const positions = new Float32Array(vertexCount * 3)
		for (let i = 0; i < vertexCount; i++) {
			const vertex = props.viewed.vectors[i]
			positions[i * 3] = vertex[0]
			positions[i * 3 + 1] = vertex[1]
			positions[i * 3 + 2] = vertex[2]
		}

		// Build face indices
		const faceIndices: number[] = []
		let maxFaceIndex = 0
		for (const face of props.viewed.faces) {
			if (face[0] > maxFaceIndex) maxFaceIndex = face[0]
			if (face[1] > maxFaceIndex) maxFaceIndex = face[1]
			if (face[2] > maxFaceIndex) maxFaceIndex = face[2]
			faceIndices.push(face[0], face[1], face[2])
		}

		// Diagnostic: check for data integrity issues at the viewer boundary
		let nanCount = 0
		let infCount = 0
		for (let i = 0; i < vertexCount; i++) {
			const vertex = props.viewed.vectors[i]
			for (let j = 0; j < 3; j++) {
				if (Number.isNaN(vertex[j])) nanCount++
				if (!Number.isFinite(vertex[j])) infCount++
			}
		}
		const uint16trunc = maxFaceIndex > 65535
		const oob = maxFaceIndex >= vertexCount
		if (nanCount > 0 || infCount > 0 || uint16trunc || oob) {
			console.warn(
				'[Viewer] MESH INTEGRITY ISSUE:',
				`vertices=${vertexCount} maxIdx=${maxFaceIndex}`,
				nanCount > 0 ? `NaN vertices:${nanCount}` : '',
				infCount > 0 ? `Inf vertices:${infCount}` : '',
				uint16trunc ? `Uint16 TRUNCATION (maxIdx ${maxFaceIndex} > 65535)` : '',
				oob ? `OOB indices (maxIdx ${maxFaceIndex} >= vtxCount ${vertexCount})` : ''
			)
		}

		// Sample first 3 faces with their vertex coordinates
		const sampleFaces = Math.min(3, props.viewed.faces.length)
		const sampleLines: string[] = []
		for (let fi = 0; fi < sampleFaces; fi++) {
			const f = props.viewed.faces[fi]
			const v0 = props.viewed.vectors[f[0]]
			const v1 = props.viewed.vectors[f[1]]
			const v2 = props.viewed.vectors[f[2]]
			sampleLines.push(
				`  face[${fi}]: [${f[0]} ${f[1]} ${f[2]}] => (${v0[0].toFixed(1)},${v0[1].toFixed(1)},${v0[2].toFixed(1)}) (${v1[0].toFixed(1)},${v1[1].toFixed(1)},${v1[2].toFixed(1)}) (${v2[0].toFixed(1)},${v2[1].toFixed(1)},${v2[2].toFixed(1)})`
			)
		}
		console.debug(
			'[Viewer] mesh faces:',
			props.viewed.faces.length,
			'vertices:',
			vertexCount,
			'maxIdx:',
			maxFaceIndex
		)
		if (sampleLines.length) console.debug(`[Viewer] sample faces:\n${sampleLines.join('\n')}`)

		const indices = new Uint32Array(faceIndices)

		if (isIdentityChange && mesh && mesh.geometry.attributes.position.count === vertexCount) {
			// Reuse existing geometry - just update position attribute
			const positionAttribute = mesh.geometry.attributes.position
			for (let i = 0; i < vertexCount; i++) {
				const vertex = props.viewed.vectors[i]
				positionAttribute.setXYZ(i, vertex[0], vertex[1], vertex[2])
			}
			positionAttribute.needsUpdate = true

			// Update index if needed
			mesh.geometry.setIndex(new THREE.BufferAttribute(indices, 1))

			// Manually update bounding sphere
			if (!mesh.geometry.boundingSphere) {
				mesh.geometry.boundingSphere = new THREE.Sphere()
			}
			const center = new THREE.Vector3()
			const count = vertexCount
			for (let i = 0; i < count; i++) {
				center.x += positions[i * 3]
				center.y += positions[i * 3 + 1]
				center.z += positions[i * 3 + 2]
			}
			center.divideScalar(count)
			let maxRadiusSq = 0
			for (let i = 0; i < count; i++) {
				const dx = positions[i * 3] - center.x
				const dy = positions[i * 3 + 1] - center.y
				const dz = positions[i * 3 + 2] - center.z
				const distSq = dx * dx + dy * dy + dz * dz
				if (distSq > maxRadiusSq) maxRadiusSq = distSq
			}
			mesh.geometry.boundingSphere.set(center, Math.sqrt(maxRadiusSq))

			// Recompute vertex normals for flat shading
			mesh.geometry.computeVertexNormals()

			// Update edges geometry
			const edgesGeometry = new THREE.EdgesGeometry(mesh.geometry)
			if (edges) {
				edges.geometry.dispose()
				edges.geometry = edgesGeometry
			}
		} else {
			// Create new geometry
			if (mesh) scene.remove(mesh)
			if (edges) scene.remove(edges)

			const geometry = new THREE.BufferGeometry()
			geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
			geometry.setIndex(new THREE.BufferAttribute(indices, 1))
			geometry.computeVertexNormals()

			// Manually compute bounding sphere
			geometry.boundingSphere = new THREE.Sphere()
			const center = new THREE.Vector3()
			const count = vertexCount
			for (let i = 0; i < count; i++) {
				center.x += positions[i * 3]
				center.y += positions[i * 3 + 1]
				center.z += positions[i * 3 + 2]
			}
			center.divideScalar(count)
			let maxRadiusSq = 0
			for (let i = 0; i < count; i++) {
				const dx = positions[i * 3] - center.x
				const dy = positions[i * 3 + 1] - center.y
				const dz = positions[i * 3 + 2] - center.z
				const distSq = dx * dx + dy * dy + dz * dz
				if (distSq > maxRadiusSq) maxRadiusSq = distSq
			}
			geometry.boundingSphere.set(center, Math.sqrt(maxRadiusSq))

			const material = new THREE.MeshStandardMaterial({
				color: theme.mesh,
				wireframe: props.displayMode === 'wireframe',
			})

			mesh = new THREE.Mesh(geometry, material)
			mesh.frustumCulled = true
			scene.add(mesh)

			// Add edges for solid-edges mode
			const edgesGeometry = new THREE.EdgesGeometry(geometry)
			const edgesMaterial = new THREE.LineBasicMaterial({
				color: theme.edges,
				linewidth: 1,
			})
			edges = new THREE.LineSegments(edgesGeometry, edgesMaterial)
			edges.frustumCulled = true
			edges.visible = props.displayMode === 'solid-edges'
			scene.add(edges)
		}
	}

	// Store reference for identity check
	lastViewedMesh = props.viewed
	updateReferenceGrid()

	// Request a render
	if (!isOrbiting) {
		renderScene()
	}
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
		if (!mesh || !edges) return
		;(mesh.material as THREE.MeshStandardMaterial).wireframe = mode === 'wireframe'
		edges.visible = mode === 'solid-edges'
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
