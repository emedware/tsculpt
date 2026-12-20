import { DIError, register } from './di'
import { RUNTIME_ALGORITHMS } from './algorithmPolicy'

export {
	DOCUMENTED_BACKEND_PREFERENCE,
	RUNTIME_ALGORITHMS,
	TEST_ALGORITHMS,
	selectBackendWinner,
	type RuntimeAlgorithm,
} from './algorithmPolicy'

/** True only for the specific "duplicate registration" DIError from `register()`. */
export function isDuplicateRegistrationError(error: unknown): boolean {
	return error instanceof DIError && error.message === 'Registration already in progress'
}

/**
 * Registration is already idempotent in DI. Delegate directly so service
 * failures propagate regardless of their error type or message.
 */
export function registerOnce(...services: Parameters<typeof register>) {
	register(...services)
}

/**
 * Register the runtime algorithms, in the documented preference order, by
 * dynamically importing the given loader. The loader keeps this shared
 * policy free of environment-specific imports (browser/worker vs CLI).
 *
 * This core-level helper intentionally does not import `src/algorithms/*`:
 * those modules are bundled by Vite/worker/CLI entry points, which pass a
 * loader that imports them. Entry points that statically import the
 * algorithm modules should register them directly in `RUNTIME_ALGORITHMS`
 * order via `registerOnce` (see `src/worker/vite.worker.ts`).
 */
export async function registerRuntimeAlgorithms(
	load: (name: string) => Promise<unknown> = () => {
		throw new Error(
			'registerRuntimeAlgorithms requires a loader for the algorithm modules in this environment'
		)
	},
	order: readonly string[] = RUNTIME_ALGORITHMS
): Promise<void> {
	const services = await Promise.all(order.map((name) => load(name)))
	registerOnce(...(services as Parameters<typeof register>))
}
