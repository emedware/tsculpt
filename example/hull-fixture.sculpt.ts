import { cylinder, hull, v3 } from 'tsculpt'

// Fixture for the fix-convex-hull browser check (task 3.2): the hull of two
// translated/rotated cylinders must enclose both source meshes. The dev
// server registers the real ts-csg WASM backend for this module, so a
// correct render proves the regenerated public/ts-csg-wasm package is the
// one the browser loads.
export default function scene() {
	const a = cylinder({ radius: 2, height: 6, segments: 24 }).translate(v3(-4, 0, 0))
	const b = cylinder({ radius: 1.5, height: 5, segments: 24 })
		.rotateZ(Math.PI / 3)
		.translate(v3(4, 1, 0.5))

	return hull(a, b)
}
