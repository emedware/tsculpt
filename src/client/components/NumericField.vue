<script setup lang="ts">
import {
	type NumericKind,
	parseNumericField,
	sanitizeNumericValue,
	validateNumericValue,
} from '@client/lib/numeric-parameter'
import { computed, ref, watch } from 'vue'

const props = withDefaults(
	defineProps<{
		modelValue: number
		min?: number
		max?: number
		kind?: NumericKind
		step?: number
		offAtEnd?: boolean
		placeholder?: string
		showButtons?: boolean
		inputStyle?: Record<string, string>
		disabled?: boolean
	}>(),
	{
		kind: 'Decimal',
		step: 0.1,
		offAtEnd: false,
		showButtons: false,
	}
)

const emit = defineEmits<{
	'update:modelValue': [value: number]
}>()

/**
 * Editable text is kept in a local draft, separate from the model value.
 * Typing never emits and never rewrites the DOM from the model, so partial
 * text, out-of-range prefixes and fractional integer digits remain visible
 * until an explicit commit event (Enter, blur, spin or Home/End).
 */
function formatValue(value: number | null | undefined) {
	if (props.offAtEnd && (!value || value === 0)) return ''
	if (value === null || value === undefined || !Number.isFinite(value)) return ''
	return String(value)
}

const draft = ref(formatValue(props.modelValue))
const invalid = ref(false)

const bounds = computed(() => ({
	kind: props.kind,
	min: props.min,
	max: props.max,
}))

const boundsText = computed(() => {
	const min = Number.isFinite(props.min) ? props.min : undefined
	const max = Number.isFinite(props.max) ? props.max : undefined
	if (min !== undefined && max !== undefined) return ` between ${min} and ${max}`
	if (min !== undefined) return ` at least ${min}`
	if (max !== undefined) return ` at most ${max}`
	return ''
})

const invalidMessage = computed(() =>
	props.kind === 'Integer'
		? `Enter a whole number${boundsText.value}.`
		: `Enter a number${boundsText.value}.`
)

function parseDraft() {
	if (props.offAtEnd && draft.value.trim() === '') return { ok: true as const, value: 0 }
	return validateNumericValue(parseNumericField(draft.value), bounds.value)
}

function publish(value: number) {
	invalid.value = false
	draft.value = formatValue(value)
	if (value !== props.modelValue) emit('update:modelValue', value)
}

function commit() {
	const check = parseDraft()
	if (!check.ok) {
		invalid.value = true
		draft.value = formatValue(props.modelValue)
		return
	}
	publish(check.value)
}

function decimalPlaces(value: number) {
	const [mantissa, exponent] = value.toString().toLowerCase().split('e')
	const fractionDigits = mantissa.split('.')[1]?.length ?? 0
	return Math.max(0, fractionDigits - Number(exponent ?? 0))
}

function addWithPrecision(base: number, increment: number) {
	const precision = 10 ** Math.max(decimalPlaces(base), decimalPlaces(increment))
	return Math.round((base + increment) * precision) / precision
}

function spin(direction: number) {
	if (props.disabled) return
	const parsed = parseDraft()
	const base = parsed.ok ? parsed.value : props.modelValue
	const clean = sanitizeNumericValue(addWithPrecision(base, props.step * direction), bounds.value)
	if (clean === null) return
	publish(clean)
}

function setBound(bound: number | undefined) {
	if (bound === undefined || !Number.isFinite(bound)) return
	const clean = sanitizeNumericValue(bound, bounds.value)
	if (clean === null) return
	publish(clean)
}

function onInput(event: Event) {
	draft.value = (event.target as HTMLInputElement).value
}

function onKeydown(event: KeyboardEvent) {
	if (event.key === 'Enter') {
		event.preventDefault()
		commit()
	} else if (event.key === 'ArrowUp') {
		event.preventDefault()
		spin(1)
	} else if (event.key === 'ArrowDown') {
		event.preventDefault()
		spin(-1)
	} else if (event.key === 'Home') {
		event.preventDefault()
		setBound(props.min)
	} else if (event.key === 'End') {
		event.preventDefault()
		setBound(props.max)
	} else if (event.key === 'Escape') {
		invalid.value = false
		draft.value = formatValue(props.modelValue)
	}
}

watch(
	() => [props.modelValue, props.offAtEnd] as const,
	([value]) => {
		draft.value = formatValue(value)
		invalid.value = false
	}
)
</script>

<template>
	<span class="numeric-field">
		<span class="numeric-field-control">
			<input
				type="text"
				role="spinbutton"
				class="numeric-input"
				:value="draft"
				:inputmode="kind === 'Integer' ? 'numeric' : 'decimal'"
				:aria-invalid="invalid || undefined"
				:aria-valuemin="Number.isFinite(min) ? min : undefined"
				:aria-valuemax="Number.isFinite(max) ? max : undefined"
				:aria-valuenow="Number.isFinite(modelValue) ? modelValue : undefined"
				:placeholder="placeholder"
				:disabled="disabled"
				:style="inputStyle"
				@input="onInput"
				@blur="commit"
				@keydown="onKeydown"
			/>
			<span v-if="showButtons" class="numeric-buttons">
				<button
					type="button"
					class="numeric-button"
					tabindex="-1"
					aria-hidden="true"
					@mousedown.prevent
					@click="spin(1)"
				>
					<i class="pi pi-plus" />
				</button>
				<button
					type="button"
					class="numeric-button"
					tabindex="-1"
					aria-hidden="true"
					@mousedown.prevent
					@click="spin(-1)"
				>
					<i class="pi pi-minus" />
				</button>
			</span>
		</span>
		<small v-if="invalid" class="field-error" role="alert">{{ invalidMessage }}</small>
	</span>
</template>

<style scoped lang="sass">
.numeric-field
	display: inline-flex
	flex-direction: column
	min-width: 0

.numeric-field-control
	display: flex
	align-items: stretch
	width: 100%
	min-width: 0

.numeric-input
	flex: 1 1 auto
	min-width: 0
	font: inherit
	color: var(--p-inputtext-color, var(--text-color))
	background: var(--p-inputtext-background, var(--surface-card))
	border: 1px solid var(--p-inputtext-border-color, var(--surface-border))
	border-radius: var(--p-inputtext-border-radius, 4px)
	padding: 0.5rem 0.75rem
	outline-color: var(--p-primary-color)

.numeric-buttons
	display: flex
	flex-direction: column
	margin-left: -1px

.numeric-button
	flex: 1
	display: flex
	align-items: center
	justify-content: center
	width: 1.75rem
	padding: 0
	border: 1px solid var(--p-inputtext-border-color, var(--surface-border))
	background: var(--p-inputtext-background, var(--surface-card))
	color: var(--p-inputtext-color, var(--text-color))
	cursor: pointer
	line-height: 1

.numeric-button:first-child
	border-radius: 0 4px 0 0

.numeric-button:last-child
	border-radius: 0 0 4px 0

.field-error
	color: var(--p-red-500, #e53935)
	font-size: 0.75rem
</style>
