/**
 * Pure backend-preference policy. Dependency-free on purpose: this module is
 * imported by `vite.config.ts` (loaded by Node before Vite aliases exist)
 * and by every runtime entry point, so it must not import `di.ts`/`async.ts`.
 * Registration helpers live in `./algorithmOrder`.
 *
 * `register()` in `./di` is first-wins per capability, so this order *is*
 * the backend preference: WASM `ts-csg` is selected for 3D booleans and
 * `jscad`, last, supplies only capabilities nothing earlier provides. The
 * one runtime fallback (ts-csg WASM init failure → JSCAD dispatch inside the
 * ts-csg service) is implemented in `src/algorithms/ts-csg.ts`, not here.
 * Browser, worker,
 * and CLI must all consume this list — hand-listing it previously put `jscad`
 * first in worker/CLI.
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
export const RUNTIME_ALGORITHMS: readonly RuntimeAlgorithm[] = DOCUMENTED_BACKEND_PREFERENCE

/**
 * Fake services used only by computation unit tests (see `vite.config.ts`
 * test branch). They must never appear in a runtime order.
 */
export const TEST_ALGORITHMS = ['op3.tester', 'op2.tester'] as const
