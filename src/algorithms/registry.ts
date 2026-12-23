import type { RuntimeAlgorithm } from '../core/ts/algorithmPolicy'
import type { Service } from '../core/ts/di'
import clipper2 from './clipper2'
import earcut from './earcut'
import ecmaPoly from './ecmaPoly'
import jscad from './jscad'
import tsCsg from './ts-csg'
import tsExtrude from './ts-extrude'

/**
 * Every runtime backend, keyed by its module name (without extension) as
 * listed in `RUNTIME_ALGORITHMS`.
 *
 * The worker and the esbuild-bundled CLI cannot use a computed dynamic import
 * (esbuild resolves a literal `import()` to a bundle-module lookup keyed by the
 * resolved path), so they statically import this registry and let
 * `registerRuntimeAlgorithms` iterate `RUNTIME_ALGORITHMS` over it. Typing the
 * map as `Record<RuntimeAlgorithm, Service>` makes a name in the order without
 * a module a compile error.
 */
export const algorithmModules: Readonly<Record<RuntimeAlgorithm, Service>> = {
	ecmaPoly,
	earcut,
	'ts-csg': tsCsg,
	clipper2,
	'ts-extrude': tsExtrude,
	jscad,
}
