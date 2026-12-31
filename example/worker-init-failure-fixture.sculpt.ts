import { assert, box, withGlobals } from 'tsculpt'

// Tracked module-initialization work that rejects after a suspension. Module
// evaluation itself completes, so a later independent request reuses the
// settled module instead of the failed initialization attempt.
withGlobals(
	async () => {
		await Promise.resolve()
		assert(false).error`worker init failure finding`
		throw new Error('worker init failure')
	},
	{ maxEdgeLength: 0.5 }
)

export default () => box({ radius: 1 })
