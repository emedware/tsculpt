/**
 * # Diagnostics fixture
 *
 * Default records sample findings; **clean** reports none; **throws** fails on purpose.
 */
import { assert, type Decimal, box, info, v3 } from 'tsculpt'

/**
 * ## Expected behaviour
 *
 * Below 15 mm, expect a recommendation warning in **Status**. Below 12 mm, also expect a minimum-width error while the block still renders. The default width of 10 mm demonstrates both findings.
 */
export default function diagnosticsFixture({ Width = 10 as Decimal<4, 20> } = {}) {
	const block = box({ radius: v3(Width / 2, 5, 3) })
	assert(Width >= 12).error`Width ${Width} mm is below the 12 mm minimum`
	assert(Width >= 15).warn`Width ${Width} mm is below the 15 mm recommended value`
	info`diagnostics fixture width ${Width} mm`
	return block
}

/**
 * ## Clean export
 *
 * Reports no findings.
 */
export function clean({ Width = 10 as Decimal<4, 20> } = {}) {
	return box({ radius: v3(Width / 2, 5, 3) })
}

/**
 * ## Expected failure
 *
 * This export records an info finding before throwing.
 */
export function throws() {
	info`diagnostics fixture about to fail`
	throw new Error('diagnostics fixture render failure')
}
