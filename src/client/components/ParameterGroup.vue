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
				:parameter-id="p.label"
				:is-generation="p.source === 'builtin' || (p.address?.scope === 'global' && p.address.module === 'tsculpt/generation')"
				:config="p.config"
				:is-global="p.source === 'builtin' || p.source === 'global'"
				:disabled="p.disabled || Boolean(p.config.readOnly || p.config.derived)"
				:status="p.status"
				:locked="isLocked(p)"
				:model-value="valueFor(p)"
				@update:model-value="value => emit('update:parameter', p.key, value)"
				@update:locked="locked => emit('update:locked', fieldIdFor(p), locked)"
			/>
			<ParameterGroup
				v-for="child in node.children"
				:key="child.key"
				:node="child"
				:root-key="rootKey"
				:depth="depth + 1"
				:parameters="parameters"
				:effective-values="effectiveValues"
				:locked-ids="lockedIds"
				@update:parameter="(key, value) => emit('update:parameter', key, value)"
				@update:locked="(id, locked) => emit('update:locked', id, locked)"
			/>
		</div>
	</div>
</template>

<script setup lang="ts">
import {
	type ClassifiedParameter,
	type ParameterGroupNode,
	parameterFieldAddressKey,
} from '@tsculpt'
import { ref, watch } from 'vue'
import Parameter from './Parameter.vue'

const props = defineProps<{
	node: ParameterGroupNode
	rootKey: string
	depth?: number
	parameters: Record<string, any>
	/** Effective (derived-resolved) label values keyed by store key. */
	effectiveValues?: Record<string, any>
	/** Stable field ids locked against preset writes (configuration presets). */
	lockedIds?: string[]
}>()

const emit = defineEmits<{
	'update:parameter': [key: string, value: any]
	'update:locked': [id: string, locked: boolean]
}>()

const depth = props.depth ?? 0
const open = ref(true)
// Groups start expanded at the top level; nested groups stay collapsible by key.
watch(
	() => props.node.key,
	() => {}
)

function displayName(p: ClassifiedParameter): string {
	if (p.source !== 'model') return p.caption ?? p.config.caption ?? p.label
	const fallback =
		p.key
			.replace(/^model:/, '')
			.split('.')
			.pop() ?? p.key
	return p.caption ?? p.config.caption ?? fallback
}
function valueFor(p: ClassifiedParameter): any {
	if (p.config.derived || p.config.readOnly)
		return props.effectiveValues?.[p.key] ?? props.parameters[p.key] ?? p.config.default
	return props.parameters[p.key] ?? p.config.default
}

/** Stable preset field id for a classified control. */
function fieldIdFor(p: ClassifiedParameter): string {
	if (p.address) return parameterFieldAddressKey(p.address)
	return p.key.startsWith('model:') ? p.key : `model:${p.key}`
}

function isLocked(p: ClassifiedParameter): boolean {
	return Boolean(props.lockedIds?.includes(fieldIdFor(p)))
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
