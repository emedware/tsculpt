import { assert, type Decimal, box, note, v3, withGlobals } from 'tsculpt'

note`# Model notes fixture

This file-wide note appears for every export, before model notes.`

// Tracked module-initialization note after a suspension: file-wide and shown
// without top-level await.
withGlobals(
	async () => {
		await Promise.resolve()
		note`Tracked initialization note appears for every export.`
	},
	{ maxEdgeLength: 0.5 }
)

function instruction(label: string) {
	note`
		## Shared helper

		Repeat helper: ${label}
	`
}

export default function modelNotes({ Width = 10 as Decimal<4, 20> } = {}) {
	instruction('A')
	instruction('A')
	instruction('B')
	note`
		## Default export

		    indented detail for Width ${Width}
	`
	return box({ radius: v3(Width / 2, 5, 3) })
}

export function plain() {
	return box({ radius: v3(5, 5, 3) })
}

export function failing() {
	note`## Expected failure

This export records an error finding and then throws so Status reports the failure.`
	assert(false, 'model-notes fixture expected error')
	throw new Error('model-notes fixture render failure')
}
