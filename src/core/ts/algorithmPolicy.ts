/**
 * Pure backend-preference policy. Dependency-free on purpose: this module is
 * imported by `vite.config.ts` (loaded by Node before Vite aliases exist)
 * and by every runtime entry point, so it must not import `di.ts`/`async.ts`.
 * Registration helpers live in `./algorithmOrder`.
 *
 * `register()` in `./di` is first-wins per capability, so this order *is*
 * the backend preference: WASM `ts-csg` preferred for 3D booleans, `jscad`
 * available only as fallback. Browser, worker, and CLI must all consume
 * this list — hand-listing it previously put `jscad` first in worker/CLI.
 *
 * Module names (without extension) under `src/algorithms/`, in preference order.
 */
export const DOCUMENTED_BACKEND_PREFERENCE = [
	'ecmaPoly',
	'earcut',
	'ts-csg',
	'clipper2',
	'ts-extrude',
	'jscad',
] as const

export type RuntimeAlgorithm = (typeof DOCUMENTED_BACKEND_PREFERENCE)[number]

/** The runtime registration order — identical to the documented preference. */
export const RUNTIME_ALGORITHMS: readonly string[] = DOCUMENTED_BACKEND_PREFERENCE

/**
 * Fake services used only by computation unit tests (see `vite.config.ts`
 * test branch). They must never appear in a runtime order.
 */
export const TEST_ALGORITHMS = ['op3.tester', 'op2.tester'] as const

/**
 * First backend in the given (registration) order providing `capability` —
 * mirrors `register()`'s first-wins semantics. Pass backends sorted by
 * `DOCUMENTED_BACKEND_PREFERENCE` to get the documented preference winner.
 */
export function selectBackendWinner(
	backends: readonly { name: string; provides: readonly string[] }[],
	capability?: string,
): string | undefined {
	const winner = capability ? backends.find((b) => b.provides.includes(capability)) : backends[0]
	return winner?.name
}
