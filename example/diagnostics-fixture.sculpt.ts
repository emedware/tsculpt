import { type Decimal, assert, box, info, v3, warn } from 'tsculpt'

// Diagnostics fixture: default reports recoverable error/warning/info findings
// while returning valid geometry; `clean` reports nothing; `throws` fails after
// recording a finding so render failures transport diagnostics.
export default function diagnosticsFixture({
	Width = 10 as Decimal<4, 20>,
} = {}) {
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
	info('diagnostics fixture about to fail')
	throw new Error('diagnostics fixture render failure')
}
