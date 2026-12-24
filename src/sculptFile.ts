/**
 * Sculpt source file naming shared by the CLI, Vite plugins, worker and UI.
 *
 * `.sculpt.ts` is the canonical extension. `.tsculpt.ts` is the former
 * extension and stays supported so existing projects keep working.
 */
export const SCULPT_SUFFIXES = ['.sculpt.ts', '.tsculpt.ts'] as const
export const DEFAULT_SCULPT_SUFFIX = SCULPT_SUFFIXES[0]

const SCULPT_SUFFIX_RE = /\.(?:tsculpt|sculpt)\.ts$/

/** True when `name` is a sculpt source file name (either extension). */
export function isSculptFileName(name: string): boolean {
	return SCULPT_SUFFIX_RE.test(name)
}

/** Remove the sculpt extension (`.sculpt.ts` or `.tsculpt.ts`) from a path. */
export function stripSculptSuffix(path: string): string {
	return path.replace(SCULPT_SUFFIX_RE, '')
}
