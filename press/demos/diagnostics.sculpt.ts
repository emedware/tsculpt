import { assert, type AMesh, type Decimal, box, info, lift, v3, warn } from 'tsculpt'

/**
 * ## Expected behaviour
 *
 * At widths below 8 mm, expect a recommendation warning in **Status**. The default width is 6 mm.
 *
 * At 20 mm, expect the render to fail and **Status** to report the hard maximum.
 */
export default function diagnosticsDemo({ Width = 6 as Decimal<4, 20> } = {}) {
	const seed = box({ radius: v3(Width / 2, 6, 3) })
	const stage = lift(async (mesh: AMesh) => {
		await Promise.resolve()
		assert(Width >= 4).error`Width must be at least 4 mm (got ${Width})`
		if (Width < 8) warn`Width ${Width} mm is below the 8 mm recommendation`
		info`diagnostics demo width ${Width} mm`
		if (Width >= 20) {
			assert(false).error`Hard maximum reached at Width ${Width} mm`
			throw new Error('diagnostics demo: Width reached the hard maximum')
		}
		return mesh
	})(seed)
	return lift((mesh: AMesh) => mesh)(stage)
}
