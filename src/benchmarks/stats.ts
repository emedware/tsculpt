/**
 * Pure statistics for geometry benchmark reports (`npm run benchmark`).
 *
 * Wall-clock timings are machine-dependent and informational; these helpers
 * only summarise a sample set deterministically (sorted order, no mutation
 * of the caller's array).
 */

export interface SampleSummary {
	count: number
	minMs: number
	maxMs: number
	meanMs: number
	medianMs: number
	p95Ms: number
}

function sorted(xs: readonly number[]): number[] {
	return [...xs].sort((a, b) => a - b)
}

/** Middle value; for an even count, the mean of the two middle values. */
export function median(xs: readonly number[]): number {
	if (xs.length === 0) return Number.NaN
	const s = sorted(xs)
	const mid = Math.floor(s.length / 2)
	return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

/**
 * Nearest-rank 95th percentile: the smallest value such that at least 95%
 * of the samples are <= it. Returns NaN for an empty sample set.
 */
export function percentile95(xs: readonly number[]): number {
	if (xs.length === 0) return Number.NaN
	const s = sorted(xs)
	const rank = Math.max(0, Math.ceil(0.95 * s.length) - 1)
	return s[rank]
}

/** Summarise timing samples (ms). Non-finite samples are dropped. */
export function summarize(xs: readonly number[]): SampleSummary {
	const finite = xs.filter((x) => Number.isFinite(x))
	if (finite.length === 0) {
		return {
			count: 0,
			minMs: Number.NaN,
			maxMs: Number.NaN,
			meanMs: Number.NaN,
			medianMs: Number.NaN,
			p95Ms: Number.NaN,
		}
	}
	const s = sorted(finite)
	return {
		count: s.length,
		minMs: s[0],
		maxMs: s[s.length - 1],
		meanMs: s.reduce((a, b) => a + b, 0) / s.length,
		medianMs: median(s),
		p95Ms: percentile95(s),
	}
}

/** Summarise one named stage across samples, keyed by stage name. */
export function summarizeStages(
	samples: readonly Record<string, number>[]
): Record<string, SampleSummary> {
	const names = new Set<string>()
	for (const sample of samples) for (const name of Object.keys(sample)) names.add(name)
	const out: Record<string, SampleSummary> = {}
	for (const name of [...names].sort()) {
		out[name] = summarize(samples.map((s) => s[name]).filter((v) => typeof v === 'number'))
	}
	return out
}
