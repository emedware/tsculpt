import { assert, box, error, generation, lift, v3, warn } from 'tsculpt'

function block() {
	return box({ radius: v3(10, 5, 3) })
}

/** Module-level constant computation whose diagnostic must replay on cache hits. */
export const cached = lift(
	(source: ReturnType<typeof block>) => {
		assert(false).error`cached export error`
		return source
	},
	{ previewEligible: true }
)(block())

/** Warning only: preview and export stay available. */
export function warning() {
	warn`export warning only`
	return block()
}

/** Recoverable preview error: geometry stays visible, export is blocked. */
export function recoverable() {
	warn`export warning`
	error`export recoverable error`
	return block()
}

/** Clean preview; a finer final grain introduces an export error. */
export function finalGrain() {
	assert(generation.grain >= 0.5).error`final grain ${generation.grain} is too fine for export`
	return block()
}

/** Clean preview; a finer final grain throws with an attached diagnostic. */
export function finalThrow() {
	if (generation.grain < 0.5) {
		error`final grain ${generation.grain} export failure`
		throw new Error('final throw export failure')
	}
	return block()
}

/** Clean preview; a preset setting fail true introduces an export error. */
export function preset({
	/** Fail */
	fail = false as boolean,
} = {}) {
	assert(!fail).error`preset requested failure`
	return block()
}

/** Clean default export. */
export default function clean() {
	return block()
}
