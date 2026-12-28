<template>
	<div class="param-group" :style="{ marginLeft: `${depth * 0.5}rem` }">
		<button
			v-if="node.key !== rootKey"
			type="button"
			class="param-group-toggle"
			:aria-expanded="open"
			@click="open = !open"
		>
			{{ open ? '▾' : '▸' }} {{ node.name }}
		</button>
		<div v-if="open">
			<Parameter
				v-for="p in node.params.filter((p) => p.visible)"
				:key="`${p.source}:${p.namespace ?? ''}:${p.key}`"
				:name="displayName(p)"
				:config="p.config"
				:is-global="p.source === 'builtin'"
				:disabled="p.disabled || Boolean(p.config.readOnly || p.config.derived)"
				:status="p.status"
				:model-value="valueFor(p)"
				@update:model-value="value => emit('update:parameter', p.key, value)"
			/>
			<ParameterGroup
				v-for="child in node.children"
				:key="child.key"
				:node="child"
				:root-key="rootKey"
				:depth="depth + 1"
				:parameters="parameters"
				:effective-values="effectiveValues"
				@update:parameter="(key, value) => emit('update:parameter', key, value)"
			/>
		</div>
	</div>
</template>

<script setup lang="ts">
import type { ClassifiedParameter, ParameterGroupNode } from '@tsculpt'
import { ref, watch } from 'vue'
import Parameter from './Parameter.vue'

const props = defineProps<{
	node: ParameterGroupNode
	rootKey: string
	depth?: number
	parameters: Record<string, any>
	/** Effective (derived-resolved) label values keyed by store key. */
	effectiveValues?: Record<string, any>
}>()

const emit = defineEmits<{
	'update:parameter': [key: string, value: any]
}>()

const depth = props.depth ?? 0
const open = ref(true)
// Groups start expanded at the top level; nested groups stay collapsible by key.
watch(
	() => props.node.key,
	() => {}
)

function displayName(p: ClassifiedParameter): string {
	return p.source === 'model' ? p.key.replace(/^model:/, '') : p.label
}
function valueFor(p: ClassifiedParameter): any {
	if (p.config.derived || p.config.readOnly)
		return props.effectiveValues?.[p.key] ?? props.parameters[p.key] ?? p.config.default
	return props.parameters[p.key] ?? p.config.default
}
</script>

<style lang="sass" scoped>
.param-group-toggle
	background: none
	border: none
	cursor: pointer
	font-size: 0.75rem
	font-weight: 700
	text-transform: uppercase
	letter-spacing: 0.05em
	color: var(--primary-color)
	padding: 0.6rem 0 0.2rem 0
	width: 100%
	text-align: left
</style>
