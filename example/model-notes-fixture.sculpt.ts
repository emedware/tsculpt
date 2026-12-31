/**
 * # Model notes fixture
 *
 * File-wide documentation for every export.
 */
/**
 * Shared documentation.
 */
import { assert, type Decimal, box, v3 } from 'tsculpt'

/**
 * Helper documentation should not appear for models that call it.
 */
function instruction(label: string) {
	void label
}

/** Shared documentation. */
/**
 * ## Default export
 *
 *     indented detail
 */
export default function modelNotes({ Width = 10 as Decimal<4, 20> } = {}) {
	instruction('A')
	return box({ radius: v3(Width / 2, 5, 3) })
}

/**
 * ## Plain export
 *
 * A second documented entry for switching.
 */
export function plain() {
	return box({ radius: v3(5, 5, 3) })
}

/**
 * ## Expected failure
 *
 * This export records an error finding and then throws so Status reports the failure.
 */
export function failing() {
	assert(false).error`model-notes fixture expected error`
	throw new Error('model-notes fixture render failure')
}
