import { invalidatePreviewCache } from '../computed/base'
import { RUNTIME_ALGORITHMS, type RuntimeAlgorithm } from './algorithmPolicy'
import { DIError, type Service, register } from './di'

export {
	DOCUMENTED_BACKEND_PREFERENCE,
	RUNTIME_ALGORITHMS,
	TEST_ALGORITHMS,
	type RuntimeAlgorithm,
} from './algorithmPolicy'

/**
 * Registration is already idempotent in DI. Delegate directly so service
 * failures propagate regardless of their error type or message.
 */
export function registerOnce(...services: Parameters<typeof register>) {
	register(...services)
	// Backend identity is established here (first registration wins in the
	// DI registry): preview snapshots taken before/without this backend
	// must not be restored afterwards.
	invalidatePreviewCache()
}

/**
 * Register the runtime backends in the documented preference order.
 *
 * `modules` is keyed by algorithm name (see `src/algorithms/registry.ts`), and
 * `order` defaults to `RUNTIME_ALGORITHMS`, so the preference order lives in
 * exactly one place. A name in the order with no module is an error rather
 * than a silently skipped capability.
 *
 * This core-level helper intentionally does not import `src/algorithms/*`:
 * those modules are bundled by the Vite/worker/CLI entry points, which pass
 * the name-keyed registry. The registry is statically imported by the worker
 * and the bundled CLI, where a computed dynamic import would fail.
 */
export function registerRuntimeAlgorithms(
	modules: Readonly<Record<RuntimeAlgorithm, Service>>,
	order: readonly RuntimeAlgorithm[] = RUNTIME_ALGORITHMS
): void {
	const missing = order.filter((name) => !(name in modules))
	if (missing.length > 0)
		throw new DIError(`No module for runtime algorithm(s): ${missing.join(', ')}`)
	registerOnce(...order.map((name) => modules[name]))
}
