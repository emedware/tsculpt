import { type Decimal, type Integer, MeshBase, Vector3, box, v3 } from 'tsculpt'

/**
 * Fixture for e2e/preview-pipeline.spec.ts conditional-rebuild coverage.
 * Mode 0: normal box (Size x 6 x 14). Mode 1: zero-span mesh — faces exist
 * but every vertex coincides, so the bounding span is 0. Mode 2: empty mesh
 * (no vertices/faces). Mode 3: controlled slow render — busy-waits ~1.2 s in
 * the worker before returning the normal box, so e2e can edit during a
 * deterministically in-flight render.
 */
// MeshBase is the base class wrapped by the public Mesh facade;
// preservingTopology (no dedup / degenerate filtering) is only reachable
// on the underlying base class.

export default function scene({
	Size: size = 10 as Decimal<1, 20>,
	Mode: mode = 0 as Integer<0, 3>,
} = {}) {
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
