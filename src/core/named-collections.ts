export type NamedCollection<T> = Readonly<Record<string, T & { id?: never }>>

export type NamedOrAnonymousCollection<T> = NamedCollection<T> | readonly (T & { id?: string })[]

/**
 * Normalize a keyed record or an existing array into an entry list.
 *
 * Arrays pass through unchanged for existing validators. A record is
 * normalized from its own enumerable string keys without mutating the
 * input: each key supplies the entry id, empty keys and non-object
 * entries are rejected with collection/key context, and entries that
 * declare an inline id are rejected even when it equals the key.
 */
export function normalizeNamedCollection<T extends object>(
	input: NamedOrAnonymousCollection<T> | readonly (T & { id: string })[],
	label: string
): readonly (T & { id?: string })[] {
	if (Array.isArray(input)) return input as readonly (T & { id?: string })[]
	if (input === null || typeof input !== 'object')
		throw new Error(`${label} must be an array or a record keyed by ID`)
	const out: (T & { id?: string })[] = []
	for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
		if (key.length === 0)
			throw new Error(
				`${label}: collection key must be a non-empty string (got ${JSON.stringify(key)})`
			)
		if (value === null || typeof value !== 'object' || Array.isArray(value))
			throw new Error(`${label} key ${JSON.stringify(key)}: entry must be an object`)
		if ('id' in (value as object))
			throw new Error(
				`${label} key ${JSON.stringify(key)}: record entries must not declare an inline "id"; the key supplies the entry ID`
			)
		out.push({ ...(value as T), id: key })
	}
	return out
}
