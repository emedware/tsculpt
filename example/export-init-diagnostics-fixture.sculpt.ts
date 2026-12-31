import { assert, box } from 'tsculpt'

// Module-initialization diagnostic must remain attached to later export packs.
assert(false).error`module init export error`

export default function clean() {
	return box({ radius: 1 })
}
