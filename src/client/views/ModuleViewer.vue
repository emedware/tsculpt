<script setup lang="ts">
import Await, { thenComputed } from '@client/components/Await.vue'
import EntryViewer from '@client/components/EntryViewer.vue'
import { useMenuItems } from '@client/lib/menu'
import { ParametersConfig } from '@tsculpt'
import { ref, watch } from 'vue'
import { entries, onModuleChanged } from '../lib/source'

const props = defineProps<{
	path: string
}>()
let unregister: () => void = () => {}
const moduleEntries = ref<Promise<Record<string, ParametersConfig>>>(new Promise(() => {}))
watch(
	() => props.path,
	(path) => {
		unregister()
		moduleEntries.value = entries(path)
		unregister = onModuleChanged(path, () => {
			const resolved = entries(path)
			resolved.then(() => {
				moduleEntries.value = resolved
			})
		})
	},
	{ immediate: true }
)

const { hashes, hash } = useMenuItems()

watch(
	moduleEntries,
	async (entries) => {
		try {
			hashes.value = Object.keys(await entries)
		} catch {
			hashes.value = []
		}
	},
	{ immediate: true }
)

const entryParameters = thenComputed(moduleEntries, (entries) => {
	const names = Object.keys(entries)
	const entry = entries[hash.value] ?? null
	return { names, entry }
})
</script>
<template>
	<div class="module-viewer">
		<Await :await="entryParameters" #default="{result: { names, entry }}">
			<EntryViewer v-if="entry" :module="props.path" :entry="hash" :parametersConfig="entry"/>
			<div v-else class="choose-source">
				<i class="pi pi-list" />
				<p v-if="names.length === 0">This module has no exports to display.</p>
				<template v-else>
					<p>
						<span v-if="hash !== 'default'">No entry found for {{ hash }}. </span>
						Choose a source to display:
					</p>
					<ul>
						<li v-for="name in names" :key="name">
							<a :href="`#${name}`">{{ name }}</a>
						</li>
					</ul>
				</template>
			</div>
		</Await>
	</div>
</template>

<style lang="sass" scoped>
.full-size
	height: 100%
	width: 100%
.pi-spin
	font-size: 16rem
.choose-source
	display: flex
	flex-direction: column
	align-items: center
	justify-content: center
	gap: 0.5rem
	height: 100%
	text-align: center
	.pi-list
		font-size: 3rem
		opacity: 0.4
	ul
		list-style: none
		padding: 0
		margin: 0
		li
			margin: 0.25rem 0
</style>
