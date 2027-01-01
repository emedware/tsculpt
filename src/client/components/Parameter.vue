<script setup lang="ts">
import { resolveNumericBound, validateNumericValue } from '@client/lib/numeric-parameter'
import type { ParameterConfig } from '@tsculpt'
import { defaultGlobals } from '@tsculpt/globals'
import { computed } from 'vue'
import NumericField from './NumericField.vue'
import SlidParameter from './SlidParameter.vue'

const props = defineProps<{
	name: string
	isGlobal?: boolean
	config: ParameterConfig
	modelValue: any
	/** Unrelated to the selected export: shown disabled, value preserved. */
	disabled?: boolean
	status?: 'active' | 'conditional' | 'disabled' | 'hidden'
	/** Locked against preset writes (configuration presets). */
	locked?: boolean
}>()

const effectiveReadOnly = computed(() => Boolean(props.config.readOnly || props.config.derived))

const emit = defineEmits<{
	'update:modelValue': [value: any]
	'update:locked': [locked: boolean]
}>()
const value = computed({
	get: () => props.modelValue,
	set: (val) => emit('update:modelValue', val),
})

// Unresolved ({raw} sentinel), missing, null (JSON Infinity) and non-finite
// bounds collapse to unbounded — never leak an object into slider min/max.
const min = computed(() => {
	if (props.config.type === 'Exponential')
		return -Math.log(resolveNumericBound(props.config.args[0], 10) || 10)
	if (props.config.type === 'Decimal' || props.config.type === 'Integer') {
		return resolveNumericBound(props.config.args[0], Number.NEGATIVE_INFINITY)
	}
	return Number.NEGATIVE_INFINITY
})

const max = computed(() => {
	if (props.config.type === 'Exponential')
		return Math.log(resolveNumericBound(props.config.args[0], 10) || 10)
	if (props.config.type === 'Decimal' || props.config.type === 'Integer') {
		return resolveNumericBound(props.config.args[1], Number.POSITIVE_INFINITY)
	}
	return Number.POSITIVE_INFINITY
})

// For exponential type, map between slider space and value space
function sliderToValue(sliderVal: number) {
	if (props.config.type !== 'Exponential') return sliderVal
	return Math.exp(sliderVal)
}

function valueToSlider(val: number) {
	if (props.config.type !== 'Exponential') return val
	return Math.log(val)
}

// Order each scale from the strongest constraint to the weakest, then Off.
const limits: Record<string, { label: string; hint: string; steps: number[] }> = {
	tolerance: {
		label: 'Surface tolerance',
		hint: 'Maximum curve deviation in model units. Smaller values give finer detail.',
		steps: [0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1],
	},
	angleTolerance: {
		label: 'Angle tolerance',
		hint: 'Maximum turn per segment in radians. Smaller angles give smoother curves.',
		steps: [0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 3.14],
	},
	maxEdgeLength: {
		label: 'Maximum edge length',
		hint: 'Limits long sampled edges in model units. Smaller values give finer detail; wins over minimum edge length when they conflict.',
		steps: [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100],
	},
	minEdgeLength: {
		label: 'Minimum edge length',
		hint: 'Limits short sampled edges in model units. Larger values can override tolerances.',
		steps: [100, 50, 20, 10, 5, 2, 1, 0.5, 0.2, 0.1, 0.05, 0.02, 0.01, 0.005, 0.002, 0.001],
	},
}
const limit = computed(() => (props.isGlobal ? limits[props.name] : undefined))

function limitPosition(value: number) {
	const steps = limit.value!.steps
	if (value <= 0) return steps.length
	return steps.reduce(
		(best, step, index) =>
			Math.abs(Math.log(step / value)) < Math.abs(Math.log(steps[best] / value)) ? index : best,
		0
	)
}

// For Vector types
const vectorComponents = computed(() => {
	if (props.config.type === 'Vector2') return ['x', 'y']
	if (props.config.type === 'Vector3') return ['x', 'y', 'z']
	return []
})

const updateVectorComponent = (index: number, val: number) => {
	if (!validateNumericValue(val, { kind: 'Decimal' }).ok) return
	const newValue = [...value.value]
	newValue[index] = val
	value.value = newValue
}

// Clone the default value to avoid mutations
const defaultValue = computed(() => {
	// For global parameters, use defaultGlobals
	if (props.isGlobal && props.name in defaultGlobals) {
		return defaultGlobals[props.name as keyof typeof defaultGlobals]
	}
	// For other parameters, use config default
	if (Array.isArray(props.config.default)) {
		return [...props.config.default]
	}
	return props.config.default
})

const isDefault = computed(() => {
	if (props.isGlobal && props.name in defaultGlobals) {
		return props.modelValue === defaultGlobals[props.name as keyof typeof defaultGlobals]
	}
	if (Array.isArray(props.modelValue)) {
		return props.modelValue.every((v, i) => v === defaultValue.value[i])
	}
	return props.modelValue === defaultValue.value
})

const resetToDefault = () => {
	emit(
		'update:modelValue',
		Array.isArray(defaultValue.value) ? [...defaultValue.value] : defaultValue.value
	)
}
</script>

<template>
	<div class="parameter" :class="{ 'parameter-disabled': disabled, 'parameter-conditional': status === 'conditional' }">
		<div class="parameter-header">
			<label>{{ limit?.label ?? name }}</label>
			<span v-if="config.unit">{{ config.unit }}</span>
			<span v-if="status === 'conditional'" class="parameter-status" title="Used only on some branches/exports">conditional</span>
			<span v-else-if="status === 'disabled'" class="parameter-status" title="Not used by the selected export">unrelated</span>
			<Button
				v-if="!effectiveReadOnly"
				icon="pi pi-refresh"
				class="p-button-text p-button-sm"
				@click="resetToDefault"
				:disabled="isDefault || disabled"
				:tooltip="'Reset to default'"
			/>
			<Button
				v-if="!effectiveReadOnly"
				class="p-button-text p-button-sm parameter-lock-button"
				data-testid="parameter-lock"
				:label="locked ? 'Locked' : 'Lock'"
				:aria-label="locked ? `Unlock ${name} against preset changes` : `Lock ${name} against preset changes`"
				:title="locked ? 'Locked: presets cannot change this field' : 'Lock this field against preset changes'"
				@click="emit('update:locked', !locked)"
			/>
		</div>
		<small v-if="config.help" class="parameter-help">{{ config.help }}</small>

		<!-- Read-only outputs (derived dimensions, mass/cost measurements) -->
		<div v-if="effectiveReadOnly" class="parameter-readonly" role="status">
			{{ Array.isArray(modelValue) ? modelValue.join(', ') : modelValue }}
			<small v-if="config.derived">derived: {{ config.derived.expression }}</small>
		</div>
		<!-- Decimal type with debounced slider -->
		<template v-else-if="limit">
			<SlidParameter
				v-model="value"
				:disabled="disabled"
				:min="0"
				:max="limit.steps.length"
				:step="1"
				:input-step="0.001"
				:slider-to-value="position => limit?.steps[position] ?? 0"
				:value-to-slider="limitPosition"
				:off-at-end="true"
				:input-limit="max"
			/>
			<small>{{ limit.hint }}</small>
		</template>
		<div v-else-if="config.type === 'Decimal'">
			<SlidParameter
				v-model="value"
				:disabled="disabled"
				:min="min"
				:max="max"
				:step="0.1"
			/>
		</div>

		<!-- Exponential type with logarithmic slider -->
		<div v-else-if="config.type === 'Exponential'">
			<SlidParameter
				v-model="value"
				:disabled="disabled"
				:min="min"
				:max="max"
				:step="0.1"
				:sliderToValue="sliderToValue"
				:valueToSlider="valueToSlider"
			/>
		</div>

		<!-- Integer type -->
		<div v-else-if="config.type === 'Integer'">
			<NumericField
				v-model="value"
				:disabled="disabled"
				kind="Integer"
				:min="min"
				:max="max"
				:step="1"
				:show-buttons="true"
				class="number-input"
			/>
		</div>

		<!-- Vector types -->
		<div class="vector-group" v-else-if="config.type === 'Vector2' || config.type === 'Vector3'">
			<div v-for="(component, i) in vectorComponents" :key="component" class="vector-component">
				<label>{{ component }}</label>
				<NumericField
					:modelValue="value[i] ?? defaultValue[i]"
					:disabled="disabled"
					@update:modelValue="val => updateVectorComponent(i, val)"
					:step="0.1"
					class="vector-input" />
			</div>
		</div>

		<!-- Boolean type -->
		<div class="boolean-group" v-else-if="config.type === 'boolean'">
			<InputSwitch v-model="value" :disabled="disabled" />
		</div>

		<!-- Union type (select) -->
		<div class="union-group" v-else-if="config.type === 'Union'">
			<Select
				v-model="value"
				:disabled="disabled"
				:options="config.args"
				class="w-full" />
		</div>
	</div>
</template>

<style scoped lang="sass">
.parameter
	display: flex
	flex-direction: column
	gap: 0.5rem
	padding: 0.5rem

	.parameter-header
		display: flex
		justify-content: space-between
		align-items: center

		label
			color: var(--text-color-secondary)
			font-size: 0.875rem

.parameter-disabled
	opacity: 0.55

.parameter-status
	font-size: 0.65rem
	text-transform: uppercase
	color: var(--text-color-secondary)

.parameter-readonly
	display: flex
	gap: 0.5rem
	align-items: baseline
	font-family: var(--font-family-mono)
	padding: 0.25rem 0

.vector-group
	display: flex
	flex-direction: column
	gap: 0.5rem

	.vector-component
		display: flex
		align-items: center
		gap: 0.5rem

		label
			width: 1.5rem
			text-align: center

		.vector-input
			flex: 1

.boolean-group, .union-group
	padding: 0.25rem 0

.number-input
	width: 100%
</style>
