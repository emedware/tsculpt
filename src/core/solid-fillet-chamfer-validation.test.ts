import { describe, expect, it, vi } from 'vitest'
import { box } from './geometries'

// Force the post-build validation in Builder.finish to fail: delegate to
// the real analyzeGeometry for the source cube (8 vertices, used by the
// qualification check) and report a degenerate result for the built
// chamfer/fillet output (more vertices), exercising the throw path.
vi.mock('./geometry-utils', async (importOriginal) => {
	const actual = (await importOriginal()) as Record<string, unknown> & {
		analyzeGeometry: (mesh: { vectors: readonly unknown[] }) => Record<string, unknown>
	}
	return {
		...actual,
		analyzeGeometry: (mesh: { vectors: readonly unknown[] }) => {
			const stats = actual.analyzeGeometry(mesh)
			return mesh.vectors.length > 8
				? { ...stats, printability: 'degenerate', issues: ['mocked validation failure'] }
				: stats
		},
	}
})

describe('post-build validation', () => {
	it('throws instead of returning geometry when the built result fails validation', () => {
		const src = box({ radius: 5 })
		expect(() => src.chamfer(1)).toThrow(/chamfer result failed validation/)
		expect(() => src.fillet(1, 4)).toThrow(/fillet result failed validation/)
	})
})
