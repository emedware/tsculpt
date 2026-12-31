import { assert, type Integer, box, info, union, v3, withGlobals } from 'tsculpt'

// Module initialization finding: captured by the evaluation that loads the
// module, once, without requiring a fresh diagnostic root.
assert(false).error`worker gate module init finding`

// Ordinary public override during module initialization after a suspension:
// tracked and awaited before exports are used, without top-level await, and
// inherits the render owner without deadlocking on its parent globals lock.
withGlobals(
	async () => {
		await Promise.resolve()
		assert(false).error`worker gate module init override finding`
	},
	{ maxEdgeLength: 0.5 }
)

const CHANNEL = 'tsculpt-worker-gate'

function announce(message: Record<string, unknown>): void {
	const channel = new BroadcastChannel(CHANNEL)
	channel.postMessage(message)
	channel.close()
}

async function branch(label: string) {
	await Promise.resolve()
	return withGlobals(
		async () => {
			await Promise.resolve()
			announce({ type: 'branch', label })
			assert(false).error`worker gate branch ${label} finding`
			return box({
				radius: v3(1, 1, 1),
				center: v3(label === 'a' ? -2 : 2, 0, 0),
			})
		},
		{ maxEdgeLength: 0.25 }
	)
}

export default async function gated({ Release: _release = 0 as Integer<0, 1> } = {}) {
	const branches = [branch('a'), branch('b')]
	const channel = new BroadcastChannel(CHANNEL)
	announce({ type: 'render-entered' })
	try {
		await new Promise<void>((resolve) => {
			channel.addEventListener('message', (event) => {
				if (event.data?.type === 'release') resolve()
			})
		})
	} finally {
		channel.close()
	}
	const parts = await Promise.all(branches)
	info`worker gate render complete`
	return union(parts[0], parts[1])
}
