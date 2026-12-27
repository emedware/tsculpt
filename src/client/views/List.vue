<template>
	<div class="list-container">
		<Await :await="files" #default="{result: files}">
			<div v-if="files.length === 0" class="empty-state">
				<i class="pi pi-folder-open" style="font-size: 3rem; opacity: 0.4" />
				<p>No sculpt files found</p>
				<p class="hint">Place tsculpt source files in this directory or reconfigure.</p>
			</div>
			<Tree v-else :value="files" selectionMode="single" class="file-tree" toggleable scrollHeight="flex">
				<template #default="{ node }">
					<span v-if="node.children" :class="{ 'file-node': true, 'is-file': !node.children }">
						<i class="pi pi-folder" />
						{{ node.label }}
					</span>
					<a v-else :class="{ 'file-node': true, 'is-file': !node.children }" :href="`/module/${node.path}`">
						<i class="pi pi-file" />
						{{ node.label }}
					</a>
				</template>
			</Tree>
		</Await>
	</div>
</template>

<script setup lang="ts">
import Await from '@client/components/Await.vue'
import { type ModulesChangedEvent, modules, onModulesChanged } from '@client/lib/source'
import Tree from 'primevue/tree'
import type { TreeNode } from 'primevue/treenode'
import { onUnmounted, ref } from 'vue'
import { stripSculptSuffix } from '../../sculptFile'

const modulePaths = new Set<string>()

function addNode(nodes: TreeNode[], path: string) {
	const parts = path.split('/')
	const file = parts.pop()
	let currentNodes = nodes

	for (const part of parts) {
		const existing = nodes.find((node) => node.label === part)
		if (existing) {
			currentNodes = existing.children!
		} else {
			const newNode = {
				key: part,
				label: part,
				children: [],
				selectable: false, // Make folders not selectable
			}
			currentNodes.push(newNode)
			currentNodes = newNode.children!
		}
	}

	currentNodes.push({
		key: file!,
		label: file!,
		selectable: true,
		leaf: true,
		path: stripSculptSuffix(path),
	})
}

function fetchFiles() {
	return modules()
		.then((modules: string[]) => {
			modulePaths.clear()
			for (const path of modules) modulePaths.add(path)
			return buildTree()
		})
		.catch((err) => {
			console.warn('Could not list sculpt files:', err)
			return []
		})
}

function buildTree() {
	const nodes: TreeNode[] = []
	for (const path of [...modulePaths].sort()) addNode(nodes, path)
	return nodes
}

function updateFiles(event: ModulesChangedEvent) {
	if (event.type === 'add') modulePaths.add(event.path)
	else modulePaths.delete(event.path)

	files.value = Promise.resolve(buildTree())
}

const files = ref(fetchFiles())

const removeModulesChangedListener = onModulesChanged(updateFiles)
onUnmounted(removeModulesChangedListener)
</script>

<style lang="sass">
.list-container
	height: 100%
	min-height: 0
	width: 100vw
	display: flex
	justify-content: center
	padding: 1rem
	box-sizing: border-box

.file-tree
	width: 100%
	max-width: 600px
	height: 100%
	min-height: 0
	.file-node
		display: flex
		align-items: center
		gap: 0.5rem

		i
			font-size: 1rem

		&.is-file
			.pi-file
				color: var(--primary-color)

.empty-state
	display: flex
	flex-direction: column
	align-items: center
	justify-content: center
	gap: 0.5rem
	color: var(--text-color-secondary)
	padding: 3rem

	p
		margin: 0
		font-size: 1.1rem

	.hint
		font-size: 0.85rem
		opacity: 0.6

		code
			background: var(--surface-ground)
			padding: 0.15rem 0.4rem
			border-radius: 4px
			font-size: 0.85rem
</style>
