<script setup lang="ts">
import { sanitizeNumericValue } from '@client/lib/numeric-parameter'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import NumericField from './NumericField.vue'

interface Props {
	modelValue: number
	min: number
	max: number
	step?: number
	offAtEnd?: boolean
	inputLimit?: number
	// Optional mapping functions between slider and actual value
	sliderToValue?: (slider: number) => number
	valueToSlider?: (value: number) => number
	// Input number props
	inputStep?: number
	showButtons?: boolean
	// Integer parameters: slider positions round to whole numbers and
	// field edits must be whole, finite and in range to be emitted.
	integer?: boolean
	disabled?: boolean
}

const props = withDefaults(defineProps<Props>(), {
	step: 0.1,
	inputStep: 0.1,
	showButtons: false,
	sliderToValue: (v: number) => v,
	valueToSlider: (v: number) => v,
})

const emit = defineEmits<{
	'update:modelValue': [value: number]
}>()

// Local state for slider dragging
const sliderValue = ref(props.valueToSlider(props.modelValue))
// True while the slider is being interacted with, so the input shows the live
// value instead of the last committed one.
const isSliding = ref(false)
// True while a pointer is pressed on the control. A drag changes the value
// repeatedly and commits on `slideend`; track clicks and keyboard changes have
// no `slideend`, so they commit on the `change` itself.
let pointerDown = false
const onPointerDown = () => {
	pointerDown = true
}
const onPointerUp = () => {
	pointerDown = false
}
onMounted(() => {
	window.addEventListener('pointerup', onPointerUp)
	window.addEventListener('pointercancel', onPointerUp)
	window.addEventListener('blur', onPointerUp)
})
onBeforeUnmount(() => {
	window.removeEventListener('pointerup', onPointerUp)
	window.removeEventListener('pointercancel', onPointerUp)
	window.removeEventListener('blur', onPointerUp)
})

// Update local slider state when prop changes
watch(
	() => props.modelValue,
	(newVal) => {
		sliderValue.value = props.valueToSlider(newVal)
		isSliding.value = false
	},
	{ immediate: true }
)

const value = computed({
	get: () => (isSliding.value ? props.sliderToValue(sliderValue.value) : props.modelValue),
	set: (val) => emit('update:modelValue', val),
})

function commit() {
	if (props.disabled) return
	const raw = props.sliderToValue(sliderValue.value)
	// Never emit a non-finite or out-of-range position; integer controls
	// round continuous slider positions to whole numbers.
	const clean = sanitizeNumericValue(raw, {
		kind: props.integer ? 'Integer' : 'Decimal',
		min: inputMin.value,
		max: inputMax.value,
	})
	if (clean === null) return
	sliderValue.value = props.valueToSlider(clean)
	value.value = clean
}

// Slider `change` fires for every user-driven change (drag, track click,
// keyboard). Drags wait for `slideend`; the other interactions have no
// `slideend`, so commit them immediately.
function onSlide() {
	isSliding.value = true
	if (!pointerDown) commit()
}

// Drag end: commit and clear the sliding state once the parent round-trips
// the new value.
function onSlideEnd() {
	pointerDown = false
	commit()
}

// Computed min/max for the input in value space
const inputMin = computed(() => (props.offAtEnd ? 0 : props.sliderToValue(props.min)))
const inputMax = computed(() => props.inputLimit ?? props.sliderToValue(props.max))
</script>

<template>
	<div class="input-group" @pointerdown="onPointerDown">
		<Slider
			v-model="sliderValue"
			:disabled="disabled"
			:aria-valuetext="offAtEnd ? String(value || 'Off') : undefined"
			:min="min"
			:max="max"
			:step="step"
			@change="onSlide"
			@slideend="onSlideEnd"
			class="slider"
		/>
		<div class="field">
			<NumericField
				v-model="value"
				:disabled="disabled"
				:kind="integer ? 'Integer' : 'Decimal'"
				:min="inputMin"
				:max="inputMax"
				:step="inputStep"
				:off-at-end="offAtEnd"
				:placeholder="offAtEnd ? 'Off' : undefined"
				:show-buttons="showButtons"
				:input-style="{ width: '8rem' }"
				class="number-input"
			/>
		</div>
	</div>
</template>

<style scoped lang="sass">
.input-group
	display: flex
	gap: 1rem
	align-items: center

	.slider
		flex: 1

	.number-input
		width: 8rem

	.field
		display: flex
		flex-direction: column
</style>
