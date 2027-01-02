import { type Decimal, type Integer, MeshBase, Vector3, box, v3 } from 'tsculpt'

/**
 * Fixture for e2e/preview-pipeline.spec.ts conditional-rebuild coverage.
 * Mode 0: normal box (Size x 6 x 14). Mode 1: zero-span mesh — faces exist
 * but every vertex coincides, so the bounding span is 0. Mode 2: empty mesh
 * (no vertices/faces). Mode 3: controlled slow render — busy-waits ~1.2 s in
 * the worker before returning the normal box, so e2e can edit during a
 * deterministically in-flight render. Mode 4: worker crash: posts __worker_error outside expose() and throws async uncaught, so WorkerManager replaces worker (sync throw would only be a normal error response).
 * can assert the viewer shows the error, clears pending, and recovers.
 */
// MeshBase is the base class wrapped by the public Mesh facade;
// preservingTopology (no dedup / degenerate filtering) is only reachable
// on the underlying base class.

export default function scene({
	/** Size */ size = 10 as Decimal<1, 20>,
	/** Mode */ mode = 0 as Integer<0, 4>,
} = {}) {
	if (mode === 4) {
		// Worker-level crash, not a render error: __worker_error makes
		// WorkerManager reject all pending + restart(); the uncaught async
		// throw outside expose()'s try/catch mirrors a real crash (no response
		// for this requestId ever arrives from this worker generation).
		;(globalThis as any).postMessage?.({
			__worker_error: true,
			context: 'preview-fixture Mode 4',
			message: 'preview-fixture worker crash (Mode 4)',
			stack: new Error('preview-fixture worker crash (Mode 4)').stack ?? '',
		})
		setTimeout(() => {
			throw new Error('preview-fixture worker crash (Mode 4) uncaught')
		}, 0)
		// Never return a mesh: pending hangs until WorkerManager replaces us.
		return new Promise<never>(() => {}) as never
	}
	if (mode === 3) {
		const until = Date.now() + 1200
		while (Date.now() < until) {
			// controlled slow render (worker busy-wait)
		}
	}
	if (mode === 2) return MeshBase.preservingTopology([], [])
	if (mode === 1) {
		const zero = () => new Vector3(0, 0, 0)
		return MeshBase.preservingTopology(
			[
				[0, 1, 2],
				[0, 2, 3],
			],
			[zero(), zero(), zero(), zero()]
		)
	}
	return box({
		radius: v3(size / 2, 3, 7),
		center: v3(0, 0, 0),
	})
}
