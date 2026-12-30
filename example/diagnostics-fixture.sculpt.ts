import { assert, type Decimal, box, info, note, v3, warn } from 'tsculpt'

note`# Diagnostics fixture

Default records sample findings; **clean** reports none; **throws** fails on purpose.`

// Diagnostics fixture: default reports recoverable error/warning/info findings
// while returning valid geometry; `clean` reports nothing; `throws` fails after
// recording a finding so render failures transport diagnostics.
export default function diagnosticsFixture({ Width = 10 as Decimal<4, 20> } = {}) {
	note`
		## Expected behaviour

		Below 15 mm, expect a recommendation warning in **Status**. Below 12 mm, also expect a minimum-width error while the block still renders. The default width of 10 mm demonstrates both findings.
	`
	const block = box({ radius: v3(Width / 2, 5, 3) })
	assert(Width >= 12, `Width ${Width} mm is below the 12 mm minimum`)
	warn(Width >= 15, `Width ${Width} mm is below the 15 mm recommended value`)
	info(`diagnostics fixture width ${Width} mm`)
	return block
}

export function clean({ Width = 10 as Decimal<4, 20> } = {}) {
	return box({ radius: v3(Width / 2, 5, 3) })
}

export function throws() {
	note`## Expected failure\n\nThis export records an info finding before throwing.`
	info('diagnostics fixture about to fail')
	throw new Error('diagnostics fixture render failure')
}
