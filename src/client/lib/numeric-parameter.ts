// Pure numeric rules for declared sculpt parameters, shared by the main
// dev viewer and the press embedded demos. A value is admissible when it
// is finite, inside its declared inclusive bounds, and (for Integer)
// whole. Partial field text (empty, "-", "1e") parses to NaN/null and is
// rejected, so callers keep the last valid value instead of emitting it.

export type NumericKind = 'Integer' | 'Decimal'

export interface NumericBounds {
	kind: NumericKind
	min?: number
	max?: number
}

export type NumericValidation =
	| { ok: true; value: number }
	| { ok: false; reason: 'empty' | 'nonfinite' | 'out-of-range' | 'not-integer' }

/** UI step for a kind: whole steps for Integer, fractional for Decimal. */
export function numericStep(kind: NumericKind): number {
	return kind === 'Integer' ? 1 : 0.1
}

/** Parse field text without ever producing a submittable partial value. */
export function parseNumericField(text: string): number | null {
	const trimmed = text.trim()
	if (trimmed === '') return null
	const value = Number(trimmed)
	return Number.isFinite(value) ? value : null
}

export function validateNumericValue(raw: unknown, bounds: NumericBounds): NumericValidation {
	if (raw === null || raw === undefined || raw === '') return { ok: false, reason: 'empty' }
	const value = typeof raw === 'number' ? raw : Number(raw)
	if (!Number.isFinite(value)) return { ok: false, reason: 'nonfinite' }
	if (bounds.kind === 'Integer' && !Number.isInteger(value))
		return { ok: false, reason: 'not-integer' }
	if (bounds.min !== undefined && Number.isFinite(bounds.min) && value < bounds.min)
		return { ok: false, reason: 'out-of-range' }
	if (bounds.max !== undefined && Number.isFinite(bounds.max) && value > bounds.max)
		return { ok: false, reason: 'out-of-range' }
	return { ok: true, value }
}

/**
 * Coerce a continuous control position (slider drag / keyboard step) into
 * an admissible emitted value: finite only, rounded for Integer, clamped
 * to finite declared bounds. Returns null for non-finite input.
 */
export function sanitizeNumericValue(raw: unknown, bounds: NumericBounds): number | null {
	if (raw === null || raw === undefined || raw === '') return null
	let value = typeof raw === 'number' ? raw : Number(raw)
	if (!Number.isFinite(value)) return null
	if (bounds.kind === 'Integer') value = Math.round(value)
	if (bounds.min !== undefined && Number.isFinite(bounds.min)) value = Math.max(bounds.min, value)
	if (bounds.max !== undefined && Number.isFinite(bounds.max)) value = Math.min(bounds.max, value)
	if (bounds.kind === 'Integer') value = Math.round(value)
	return value
}

/** Declared-metadata sanity for a demo parameter; returns a problem or null. */
export function numericDeclarationProblem(
	kind: unknown,
	args: unknown,
	defaultValue: unknown
): string | null {
	if (kind !== 'Integer' && kind !== 'Decimal') return null
	if (!Array.isArray(args) || args.length < 2) return `missing [min, max] range for ${kind}`
	const [min, max] = args as [unknown, unknown]
	if (typeof min !== 'number' || !Number.isFinite(min)) return `${kind} min is not a finite number`
	if (typeof max !== 'number' || !Number.isFinite(max)) return `${kind} max is not a finite number`
	if (min > max) return `${kind} min (${min}) is greater than max (${max})`
	const check = validateNumericValue(defaultValue, { kind, min, max })
	if (!check.ok)
		return `${kind} default ${String(defaultValue)} is not admissible (${check.reason})`
	return null
}
