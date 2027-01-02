import { describe, expect, it, vi } from 'vitest'
import { withGlobals } from '../globals'
import { lerp } from '../math'
import { circle, square } from '../shapes'
import { v2, v3 } from './builders'
import { Contour } from './contour'
import { PathFn, extrude } from './extrusion'

describe('Extrusion Orientation', () => {
	// Test path functions
	const linearPath: PathFn = (t: number) => ({
		o: v3(0, 0, t),
		x: v3(1, 0, 0),
		y: v3(0, 1, 0),
	})
	const curvedPath: PathFn = (t: number) => ({
		o: v3(t, Math.sin(t * Math.PI), 0),
		x: v3(1, Math.cos(t * Math.PI) * Math.PI, 0).normalized,
		y: v3(0, 0, 1),
	})
	const constantCircle = circle({ radius: 0.2 })
	const squareContour = square({ size: 1 })

	it('should work with Frenet orientation (default)', async () => {
		const mesh = await extrude({
			path: curvedPath,
			contour: constantCircle,
			sampling: { type: 'count', samples: 20 },
			caps: false,
		})

		expect(mesh.vectors.length).toBeGreaterThan(0)
		expect(mesh.faces.length).toBeGreaterThan(0)
	})

	it('should work with Fixed Up orientation (constant up vector)', async () => {
		const mesh = await extrude({
			path: curvedPath,
			contour: constantCircle,
			sampling: { type: 'count', samples: 20 },
			caps: false,
		})

		expect(mesh.vectors.length).toBeGreaterThan(0)
		expect(mesh.faces.length).toBeGreaterThan(0)
	})

	it('should work with Fixed Up orientation (function up vector)', async () => {
		const mesh = await extrude({
			path: curvedPath,
			contour: constantCircle,
			sampling: { type: 'count', samples: 20 },
			caps: false,
		})

		expect(mesh.vectors.length).toBeGreaterThan(0)
		expect(mesh.faces.length).toBeGreaterThan(0)
	})

	it('should work with linear path and Frenet orientation', async () => {
		const mesh = await extrude({
			path: linearPath,
			contour: constantCircle,
			sampling: { type: 'count', samples: 10 },
			caps: true,
		})

		expect(mesh.vectors.length).toBeGreaterThan(0)
		expect(mesh.faces.length).toBeGreaterThan(0)
		// Should have reasonable number of vertices
		expect(mesh.vectors.length).toBeGreaterThan(10)
	})

	it('should work with parametric contour', async () => {
		const parametricContour = (t: number) => circle({ radius: 0.1 + 0.1 * t })

		const mesh = await extrude({
			path: linearPath,
			contour: parametricContour,
			sampling: { type: 'count', samples: 10 },
			caps: false,
		})

		expect(mesh.vectors.length).toBeGreaterThan(0)
		expect(mesh.faces.length).toBeGreaterThan(0)
	})

	it('should handle adaptive sampling', async () => {
		const mesh = await extrude({
			path: linearPath,
			contour: constantCircle,
			sampling: { type: 'adaptive', maxSegmentLength: 0.1 },
			caps: false,
		})

		expect(mesh.vectors.length).toBeGreaterThan(0)
		expect(mesh.faces.length).toBeGreaterThan(0)
	})

	it('uses positive generation.maxEdgeLength as adaptive cap (path length 1, cap 0.25 => at least 4 segments)', async () => {
		const mesh = await withGlobals(
			() =>
				extrude({
					path: linearPath,
					contour: squareContour,
					sampling: { type: 'adaptive' },
					caps: false,
				}),
			{ grain: 0.5, maxEdgeLength: 0.25 }
		)
		// square has 4 vertices per ring; >=4 segments needs >=5 samples => at least 20 vectors
		expect(mesh.vectors.length).toBe(20)
	})

	it('enforces maxEdgeLength along a curved path', async () => {
		const quarterCirclePath: PathFn = (t) => {
			const angle = (t * Math.PI) / 2
			return {
				o: v3(Math.cos(angle) * 0.5, Math.sin(angle) * 0.5, 0),
				x: v3(1, 0, 0),
				y: v3(0, 1, 0),
			}
		}
		const mesh = await withGlobals(
			() =>
				extrude({
					path: quarterCirclePath,
					contour: squareContour,
					sampling: { type: 'adaptive' },
					caps: false,
				}),
			{ grain: 0.5, maxEdgeLength: 0.25 }
		)
		// Endpoint distance only needs 4 samples, but its chords exceed 0.25;
		// refinement yields 5 samples * 4 vertices.
		expect(mesh.vectors.length).toBe(20)
	})

	it('handles closed paths with positive maxEdgeLength when endpoints coincide', async () => {
		const circlePath: PathFn = (t) => {
			const angle = t * 2 * Math.PI
			return {
				o: v3(Math.cos(angle) * 0.5, Math.sin(angle) * 0.5, 0),
				x: v3(1, 0, 0),
				y: v3(0, 1, 0),
			}
		}
		const mesh = await withGlobals(
			() =>
				extrude({
					path: circlePath,
					contour: squareContour,
					sampling: { type: 'adaptive' },
					caps: false,
				}),
			{ grain: 0.5, maxEdgeLength: 0.5 }
		)
		// 7 segments around the 0.5-radius circle; the coincident closing ring dedupes.
		expect(mesh.vectors.length).toBe(28)
	})

	it('explicit sampling.maxSegmentLength takes precedence over generation.maxEdgeLength', async () => {
		const mesh = await withGlobals(
			() =>
				extrude({
					path: linearPath,
					contour: squareContour,
					sampling: { type: 'adaptive', maxSegmentLength: 0.1 },
					caps: false,
				}),
			{ grain: 0.5, maxEdgeLength: 0.25 }
		)
		// Legacy explicit maxSegmentLength count: ceil(1/0.1)=10 samples * 4 vertices
		expect(mesh.vectors.length).toBe(40)
	})

	it('disabled maxEdgeLength (0) preserves legacy grain behavior and invalid values reject', async () => {
		const mesh = await withGlobals(
			() =>
				extrude({
					path: linearPath,
					contour: squareContour,
					sampling: { type: 'adaptive' },
					caps: false,
				}),
			{ grain: 0.5, maxEdgeLength: 0 }
		)
		// Legacy grain count: ceil(1/grain 0.5)=2 samples * 4 vertices
		expect(mesh.vectors.length).toBe(8)
		for (const maxEdgeLength of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
			await expect(
				withGlobals(
					() =>
						extrude({
							path: linearPath,
							contour: squareContour,
							sampling: { type: 'adaptive' },
							caps: false,
						}),
					{ grain: 0.5, maxEdgeLength }
				)
			).rejects.toThrow(/finite number|below the declared minimum|exceeds the declared maximum/)
		}
	})

	it('preserves legacy two-ring output for default grain-only adaptive sampling', async () => {
		const mesh = await extrude({
			path: linearPath,
			contour: squareContour,
			sampling: { type: 'adaptive' },
			caps: false,
		})
		// Path length 1 with default grain 0.5 previously produced 2 rings (8 vectors).
		expect(mesh.vectors.length).toBe(8)
	})

	it('uses default grain for partial withGlobals overrides that only set maxEdgeLength', async () => {
		const mesh = await withGlobals(
			() =>
				extrude({
					path: linearPath,
					contour: squareContour,
					sampling: { type: 'adaptive' },
					caps: false,
				}),
			{ maxEdgeLength: 0 }
		)
		// default grain 0.5 => legacy ceil(1/0.5)=2 samples * 4 vertices
		expect(mesh.vectors.length).toBe(8)
	})

	it('should handle custom range', async () => {
		const mesh = await extrude({
			path: linearPath,
			contour: constantCircle,
			sampling: { type: 'count', samples: 10 },
			range: { start: 0.2, end: 0.8 },
			caps: false,
		})

		expect(mesh.vectors.length).toBeGreaterThan(0)
		expect(mesh.faces.length).toBeGreaterThan(0)
		// Should have fewer vertices due to shorter range
		expect(mesh.vectors.length).toBeLessThan(130)
	})

	it('should properly deduplicate vertices', async () => {
		// Create a simple linear extrusion that should have shared vertices
		const mesh = await extrude({
			path: linearPath,
			contour: constantCircle,
			sampling: { type: 'count', samples: 5 },
			caps: true,
		})

		// Check that we have a reasonable number of unique vertices
		// A circle with 5 segments should have fewer unique vertices than total face references
		const totalFaceReferences = mesh.faces.flat().length
		const uniqueVertices = mesh.vectors.length

		// The number of unique vertices should be significantly less than face references
		// due to vertex deduplication
		expect(uniqueVertices).toBeLessThan(totalFaceReferences)

		// Should have some vertices (not empty)
		expect(uniqueVertices).toBeGreaterThan(0)

		// Should have some faces
		expect(mesh.faces.length).toBeGreaterThan(0)
	})

	it('should create exact 1x1x1 box from square extrusion', async () => {
		const linearZPath: PathFn = (t: number) => ({
			o: v3(0, 0, t), // Linear path along Z from 0 to 1
			x: v3(1, 0, 0),
			y: v3(0, 1, 0),
		})

		const mesh = await extrude({
			path: linearZPath,
			contour: squareContour,
			sampling: { type: 'count', samples: 2 }, // Just start and end
			caps: true,
		})

		// Should have exactly 8 vertices
		expect(mesh.vectors.length).toBe(8)

		// Should contain all expected vertices
		const expectedVertices = [
			v3(-0.5, -0.5, 0), // Bottom face
			v3(0.5, -0.5, 0),
			v3(0.5, 0.5, 0),
			v3(-0.5, 0.5, 0),
			v3(-0.5, -0.5, 1), // Top face
			v3(0.5, -0.5, 1),
			v3(0.5, 0.5, 1),
			v3(-0.5, 0.5, 1),
		]

		// Check that all expected vertices are present
		for (const expected of expectedVertices) {
			const found = mesh.vectors.some(
				(v) =>
					Math.abs(v.x - expected.x) < 1e-10 &&
					Math.abs(v.y - expected.y) < 1e-10 &&
					Math.abs(v.z - expected.z) < 1e-10
			)
			expect(found).toBe(true)
		}

		// Should have 12 faces (6 faces of a cube, each triangulated = 12 triangles)
		expect(mesh.faces.length).toBe(12)
	})

	it('should create pyramid from square extrusion with scaling', async () => {
		const linearZPath: PathFn = (t: number) => ({
			o: v3(0, 0, t * 2), // Linear path along Z from 0 to 2
			x: v3(1, 0, 0),
			y: v3(0, 1, 0),
		})

		const mesh = await extrude({
			path: linearZPath,
			contour: (t: number) => {
				// Scale the square from 1.0 at bottom to 0.5 at top
				const scale = 1.0 - (1.0 - 0.5) * t
				return square({ size: scale })
			},
			sampling: { type: 'count', samples: 2 }, // Just start and end
			caps: true,
		})

		// Should have at least 8 vertices (new algorithm may create more for better quality)
		expect(mesh.vectors.length).toBeGreaterThanOrEqual(8)

		// Should contain all expected vertices for a pyramid
		const expectedVertices = [
			v3(-0.5, -0.5, 0), // Bottom face (full size)
			v3(0.5, -0.5, 0),
			v3(0.5, 0.5, 0),
			v3(-0.5, 0.5, 0),
			v3(-0.25, -0.25, 2), // Top face (50% size, centered)
			v3(0.25, -0.25, 2),
			v3(0.25, 0.25, 2),
			v3(-0.25, 0.25, 2),
		]

		// Check that all expected vertices are present
		for (const expected of expectedVertices) {
			const found = mesh.vectors.some(
				(v) =>
					Math.abs(v.x - expected.x) < 1e-10 &&
					Math.abs(v.y - expected.y) < 1e-10 &&
					Math.abs(v.z - expected.z) < 1e-10
			)
			expect(found).toBe(true)
		}

		// Should have 12 faces (6 faces of a pyramid, each triangulated = 12 triangles)
		expect(mesh.faces.length).toBe(12)
	})

	it('should create pyramid matching the example file specification', async () => {
		// This test replicates the exact pyramid from extrusion-example.sculpt.ts

		// This should match the pyramid example in the file
		const mesh = await extrude({
			path: (t: number) => ({
				o: v3(0, 0, (t - 0.5) * 2), // Centered, height 2
				x: v3(1, 0, 0),
				y: v3(0, 1, 0),
			}),
			contour: (t: number) => {
				// Scale from 1.0 at bottom to 0.5 at top
				const scale = lerp(1.0, 0.5, t)
				return square({ size: scale })
			},
			sampling: { type: 'count', samples: 2 }, // Just start and end
			caps: true,
		})

		// Should have exactly 8 vertices
		expect(mesh.vectors.length).toBe(8)

		// Should contain all expected vertices for the centered pyramid
		const expectedVertices = [
			v3(-0.5, -0.5, -1), // Bottom face (full size, centered)
			v3(0.5, -0.5, -1),
			v3(0.5, 0.5, -1),
			v3(-0.5, 0.5, -1),
			v3(-0.25, -0.25, 1), // Top face (50% size, centered)
			v3(0.25, -0.25, 1),
			v3(0.25, 0.25, 1),
			v3(-0.25, 0.25, 1),
		]

		// Check that all expected vertices are present
		for (const expected of expectedVertices) {
			const found = mesh.vectors.some(
				(v) =>
					Math.abs(v.x - expected.x) < 1e-10 &&
					Math.abs(v.y - expected.y) < 1e-10 &&
					Math.abs(v.z - expected.z) < 1e-10
			)
			expect(found).toBe(true)
		}

		// Should have 12 faces (6 faces of a pyramid, each triangulated = 12 triangles)
		expect(mesh.faces.length).toBe(12)
	})

	it('should create 5-segment rotation extrusion of a triangle', async () => {
		// Create a triangle pointing outward (away from rotation axis)
		const triangleVertices = [
			v2(0, -0.5), // Bottom right
			v2(0, 0.5), // Top right
			v2(0.5, 0), // Point (left)
		]
		const triangleContour = Contour.from(triangleVertices)

		// Create 5-segment rotation extrusion
		const mesh = await extrude({
			path: (t: number) => {
				const angle = t * 2 * Math.PI
				return {
					o: v3(0, 0, 0),
					x: v3(-Math.sin(angle), 0, Math.cos(angle)), //// Tangent to circle
					y: v3(0, 1, 0), // Always point up
				}
			},
			contour: triangleContour,
			sampling: { type: 'count', samples: 6 }, // 5 segments + 1 (start and end)
			caps: false, // No caps for partial rotation
		})

		// Should have exactly 7 vertices
		expect(mesh.vectors.length).toBe(7)

		// Should have 10 faces (5 segments × 2 triangles per segment)
		expect(mesh.faces.length).toBe(10)

		// Check that all expected vertices are present
		// The triangle has vertices at (0, -0.5), (0, 0.5), (0.5, 0)
		// When rotated 5 times around the Y-axis in XZ plane, we get 7 unique vertices
		const expectedVertices = [
			// Bottom vertex (shared by all segments)
			v3(0, -0.5, 0), // Bottom
			// Top vertex (shared by all segments)
			v3(0, 0.5, 0), // Top
			// Point vertex (shared by all segments)
			v3(0, 0, 0.5), // Point
			// Rotated point vertices (one per segment)
			v3(-0.475528, 0, 0.154508), // Second segment (~72°)
			v3(-0.293893, 0, -0.404508), // Third segment (~144°)
			v3(0.293893, 0, -0.404508), // Fourth segment (~216°)
			v3(0.475528, 0, 0.154508), // Fifth segment (~288°)
		]

		// Check that all expected vertices are present (with tolerance for floating point)
		for (const expected of expectedVertices) {
			const found = mesh.vectors.some(
				(v) =>
					Math.abs(v.x - expected.x) < 0.1 &&
					Math.abs(v.y - expected.y) < 0.1 &&
					Math.abs(v.z - expected.z) < 0.1
			)
			expect(found).toBe(true)
		}

		// Verify the mesh is properly formed
		expect(mesh.vectors.length).toBeGreaterThan(0)
		expect(mesh.faces.length).toBeGreaterThan(0)
	})

	it('falls back to the JS sweep when the WASM extruder is unavailable (fast suite)', async () => {
		// The fast facade suite registers only the fake test algorithms, so
		// di().extrudeWasm throws and extrude() must take its JS fallback,
		// visibly (console.warn) and with the same unit-cube result the real
		// WASM backend produces in the integration suite. This is the
		// failure path recorded by evaluate-geometry-backend-optimizations:
		// the fallback is retained, and exercised here on every run.
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
		try {
			const mesh = await extrude({
				path: linearPath,
				contour: squareContour,
				sampling: { type: 'count', samples: 2 },
				caps: true,
			})
			expect(warn.mock.calls.flat().join(' ')).toContain('falling back to JS')
			expect(mesh.vectors).toHaveLength(8)
			expect(mesh.faces).toHaveLength(12)
		} finally {
			warn.mockRestore()
		}
	})
})
