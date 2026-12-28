import { describe, expect, it } from 'vitest'
import { linearExtrude, rotateExtrude } from './extrusions'
import { box, cone, cylinder, sphere, torus, tube } from './geometries'
import { analyzeGeometry, faceNormals } from './geometry-utils'
import { circle, square } from './shapes'
import { v2, v3 } from './types'
import { Vector2, Vector3 } from './types/bunches'

describe('Geometry Primitives', () => {
	describe('box', () => {
		it('should create a default box', () => {
			const mesh = box({})
			expect(mesh.vectors.length).toBe(8) // 8 vertices
			expect(mesh.faces.length).toBe(12) // 12 triangular faces (6 quads triangulated)
		})

		it('should create a box with custom radius', () => {
			const mesh = box({ radius: 2 })
			expect(mesh.vectors.length).toBe(8)
			// Check that vertices are at correct positions
			const maxCoord = Math.max(...mesh.vectors.flatMap((v) => [v.x, v.y, v.z]))
			expect(maxCoord).toBe(2)
		})

		it('should create a box with custom center', () => {
			const mesh = box({ center: v3(1, 2, 3) })
			expect(mesh.vectors.length).toBe(8)
			// Check that center is correct
			const center = mesh.vectors.reduce((acc, v) => v3`${acc} + ${v}`, Vector3[0])
			const avgCenter = v3(center.x / 8, center.y / 8, center.z / 8)
			expect(avgCenter.x).toBeCloseTo(1, 3)
			expect(avgCenter.y).toBeCloseTo(2, 3)
			expect(avgCenter.z).toBeCloseTo(3, 3)
		})
	})

	describe('sphere', () => {
		it('should create a default sphere', () => {
			const mesh = sphere({})
			expect(mesh.vectors.length).toBeGreaterThan(10) // Should have reasonable number of vertices
			expect(mesh.faces.length).toBeGreaterThan(10) // Should have reasonable number of faces
		})

		it('should create a sphere with custom radius', () => {
			const mesh = sphere({ radius: 3 })
			expect(mesh.vectors.length).toBeGreaterThan(10)
			// Check that vertices are at correct distance from center
			const maxDistance = Math.max(...mesh.vectors.map((v) => v.size))
			expect(maxDistance).toBeCloseTo(3, 1)
		})
	})

	describe('cylinder', () => {
		it('should create a default cylinder', () => {
			const mesh = cylinder({})
			expect(mesh.vectors.length).toBeGreaterThan(10) // Should have reasonable number of vertices
			expect(mesh.faces.length).toBeGreaterThan(10) // Should have reasonable number of faces
		})

		it('should create a cylinder with custom dimensions', () => {
			const mesh = cylinder({ radius: 2, height: 4 })
			expect(mesh.vectors.length).toBeGreaterThan(10)
			// Check height
			const maxZ = Math.max(...mesh.vectors.map((v) => v.z))
			const minZ = Math.min(...mesh.vectors.map((v) => v.z))
			expect(maxZ - minZ).toBeCloseTo(4, 1)
			// Check radius
			const maxXY = Math.max(...mesh.vectors.map((v) => Math.sqrt(v.x * v.x + v.y * v.y)))
			expect(maxXY).toBeCloseTo(2, 1)
		})

		it('should create a cylinder with custom segments', () => {
			const mesh = cylinder({ segments: 16 })
			expect(mesh.vectors.length).toBe(34) // 16 bottom + 16 top + 2 center vertices
		})
	})

	describe('cone', () => {
		it('should create a default cone', () => {
			const mesh = cone({})
			expect(mesh.vectors.length).toBeGreaterThan(10) // Should have reasonable number of vertices
			expect(mesh.faces.length).toBeGreaterThan(10) // Should have reasonable number of faces
		})

		it('should create a cone with custom dimensions', () => {
			const mesh = cone({ radius: 2, height: 4 })
			expect(mesh.vectors.length).toBeGreaterThan(10)
			// Check height
			const maxZ = Math.max(...mesh.vectors.map((v) => v.z))
			const minZ = Math.min(...mesh.vectors.map((v) => v.z))
			expect(maxZ - minZ).toBeCloseTo(4, 1)
			// Check base radius
			const baseVertices = mesh.vectors.filter((v) => Math.abs(v.z + 2) < 0.1) // Bottom vertices
			const maxBaseRadius = Math.max(...baseVertices.map((v) => Math.sqrt(v.x * v.x + v.y * v.y)))
			expect(maxBaseRadius).toBeCloseTo(2, 1)
		})

		it('should create a cone with custom segments', () => {
			const mesh = cone({ segments: 16 })
			expect(mesh.vectors.length).toBe(18) // 16 base vertices + apex + center
		})
	})

	describe('torus', () => {
		it('should create a default torus', () => {
			const mesh = torus({})
			expect(mesh.vectors.length).toBeGreaterThan(20) // Should have reasonable number of vertices
			expect(mesh.faces.length).toBeGreaterThan(20) // Should have reasonable number of faces
		})

		it('should create a torus with custom dimensions', () => {
			const mesh = torus({ radius: 3, thickness: 1 })
			expect(mesh.vectors.length).toBeGreaterThan(20)
			// Check outer radius
			const maxRadius = Math.max(...mesh.vectors.map((v) => Math.sqrt(v.x * v.x + v.y * v.y)))
			expect(maxRadius).toBeCloseTo(4, 1) // radius + thickness
			// Check inner radius
			const minRadius = Math.min(...mesh.vectors.map((v) => Math.sqrt(v.x * v.x + v.y * v.y)))
			expect(minRadius).toBeCloseTo(2, 1) // radius - thickness
		})

		it('should create a torus with custom segments', () => {
			const mesh = torus({ segments: 16, ringSegments: 8 })
			expect(mesh.vectors.length).toBe(128) // 16 * 8 vertices
		})
	})

	describe('circle', () => {
		it('should create a default circle', () => {
			const contour = circle({})
			expect(contour.length).toBe(1) // One shape
			expect(contour[0].polygon.length).toBeGreaterThan(8) // Should have reasonable number of vertices
		})

		it('should create a circle with custom radius', () => {
			const contour = circle({ radius: 3 })
			expect(contour.length).toBe(1) // One shape
			expect(contour[0].polygon.length).toBeGreaterThan(8)
			// Check radius
			const maxRadius = Math.max(...contour[0].polygon.map((v) => Math.sqrt(v.x * v.x + v.y * v.y)))
			expect(maxRadius).toBeCloseTo(3, 1)
		})

		it('should create a circle with custom segments', () => {
			const contour = circle({ segments: 16 })
			expect(contour.length).toBe(1) // One shape
			expect(contour[0].polygon.length).toBe(16) // 16 perimeter vertices
		})

		it('should be flat (all z coordinates near 0)', () => {
			const contour = circle({})
			// All vertices should be Vector2 (no z component)
			expect(contour[0].polygon.every((v) => v instanceof Vector2)).toBe(true)
		})
	})

	describe('square', () => {
		it('should create a default square', () => {
			const contour = square({})
			expect(contour.length).toBe(1) // One shape
			expect(contour[0].polygon.length).toBe(4) // 4 vertices
		})

		it('should create a square with custom size', () => {
			const contour = square({ size: 4 })
			expect(contour.length).toBe(1) // One shape
			expect(contour[0].polygon.length).toBe(4)
			// Check size
			const maxX = Math.max(...contour[0].polygon.map((v) => Math.abs(v.x)))
			const maxY = Math.max(...contour[0].polygon.map((v) => Math.abs(v.y)))
			expect(maxX).toBe(2) // Half of size
			expect(maxY).toBe(2) // Half of size
		})

		it('should create a rectangle with vector size', () => {
			const contour = square({ size: v2(4, 6) })
			expect(contour.length).toBe(1) // One shape
			expect(contour[0].polygon.length).toBe(4)
			// Check size
			const maxX = Math.max(...contour[0].polygon.map((v) => Math.abs(v.x)))
			const maxY = Math.max(...contour[0].polygon.map((v) => Math.abs(v.y)))
			expect(maxX).toBe(2) // Half of x size
			expect(maxY).toBe(3) // Half of y size
		})

		it('should be flat (all z coordinates near 0)', () => {
			const contour = square({})
			// All vertices should be Vector2 (no z component)
			expect(contour[0].polygon.every((v) => v instanceof Vector2)).toBe(true)
		})
	})

	describe('grain handling', () => {
		it('should respect grain size for cylinder segments', () => {
			const smallGrainMesh = cylinder({ radius: 10 }) // Large radius should result in more segments
			const largeGrainMesh = cylinder({ radius: 1 }) // Small radius should result in fewer segments

			// The larger radius should have more vertices (more segments)
			expect(smallGrainMesh.vectors.length).toBeGreaterThan(largeGrainMesh.vectors.length)
		})

		it('should respect grain size for torus segments', () => {
			const smallGrainMesh = torus({ radius: 10, thickness: 2 }) // Large dimensions should result in more segments
			const largeGrainMesh = torus({ radius: 1, thickness: 0.5 }) // Small dimensions should result in fewer segments

			// The larger dimensions should have more vertices (more segments)
			expect(smallGrainMesh.vectors.length).toBeGreaterThan(largeGrainMesh.vectors.length)
		})
	})

	describe('extrusion', () => {
		describe('linearExtrude', () => {
			it('should extrude a square to create a box', async () => {
				const squareProfile = square({ size: 2 })
				const extruded = await linearExtrude(squareProfile, { height: 3 }).compute()

				// Check that we get a reasonable number of vertices and faces
				expect(extruded.vectors.length).toBeGreaterThan(10)
				expect(extruded.faces.length).toBeGreaterThan(10)

				// Check that the extrusion has some height
				const maxZ = Math.max(...extruded.vectors.map((v) => v.z))
				const minZ = Math.min(...extruded.vectors.map((v) => v.z))
				expect(maxZ - minZ).toBeGreaterThan(0)
			})

			it('should extrude with twist', async () => {
				const circleProfile = circle({ radius: 1 })
				const extruded = await linearExtrude(circleProfile, { height: 2, twist: Math.PI }).compute()

				expect(extruded.vectors.length).toBeGreaterThan(10)
				expect(extruded.faces.length).toBeGreaterThan(10)
			})

			it('should extrude with scaling', async () => {
				const squareProfile = square({ size: 1 })
				const extruded = await linearExtrude(squareProfile, { height: 2, scale: 2 }).compute()

				// Check that we get a reasonable number of vertices and faces
				expect(extruded.vectors.length).toBeGreaterThan(10)
				expect(extruded.faces.length).toBeGreaterThan(10)

				// Check that the extrusion has some height
				const maxZ = Math.max(...extruded.vectors.map((v) => v.z))
				const minZ = Math.min(...extruded.vectors.map((v) => v.z))
				expect(maxZ - minZ).toBeGreaterThan(0)
			})
		})

		describe('rotateExtrude', () => {
			it('should rotate extrude a rectangle to create a cylinder', async () => {
				const rectProfile = square({ size: v2(1, 2), center: v2(0.5, 0) })
				const extruded = await rotateExtrude(rectProfile, {}).compute()

				expect(extruded.vectors.length).toBeGreaterThan(10)
				expect(extruded.faces.length).toBeGreaterThan(10)

				// Check that it has some radius
				const maxRadius = Math.max(...extruded.vectors.map((v) => Math.sqrt(v.x * v.x + v.y * v.y)))
				expect(maxRadius).toBeGreaterThan(0)
			})

			it('should rotate extrude with partial angle', async () => {
				const rectProfile = square({ size: v2(1, 2), center: v2(0.5, 0) })
				const extruded = await rotateExtrude(rectProfile, { angle: Math.PI }).compute()

				expect(extruded.vectors.length).toBeGreaterThan(5)
				expect(extruded.faces.length).toBeGreaterThan(5)

				// Should have some radius
				const maxRadius = Math.max(...extruded.vectors.map((v) => Math.sqrt(v.x * v.x + v.y * v.y)))
				expect(maxRadius).toBeGreaterThan(0)
			})

			it('should create a torus from a circle profile', async () => {
				const circleProfile = circle({ radius: 0.5 })
				const extruded = await rotateExtrude(circleProfile, {}).compute()

				expect(extruded.vectors.length).toBeGreaterThan(20)
				expect(extruded.faces.length).toBeGreaterThan(20)

				// Should be roughly toroidal
				const maxRadius = Math.max(...extruded.vectors.map((v) => Math.sqrt(v.x * v.x + v.y * v.y)))
				expect(maxRadius).toBeGreaterThanOrEqual(0.5) // Circle radius is 0.5, so max radius should be >= 0.5
			})
		})
	})

	describe('tube', () => {
		it('caps both ends outward with consistent winding (printable)', () => {
			const height = 4
			const half = height / 2
			const segments = 48
			const mesh = tube({ inner: 2, outer: 3, height, segments })

			// Outward cap normals: bottom faces -Z, top faces +Z.
			const normals = faceNormals(mesh)
			const faces = mesh.faces
			const vectors = mesh.vectors
			let bottomCaps = 0
			let topCaps = 0
			for (let i = 0; i < faces.length; i++) {
				const zs = faces[i].map((index) => vectors[index].z)
				if (zs.every((z) => Math.abs(z + half) < 1e-9)) {
					bottomCaps++
					expect(normals[i].z).toBeLessThan(-0.999)
				} else if (zs.every((z) => Math.abs(z - half) < 1e-9)) {
					topCaps++
					expect(normals[i].z).toBeGreaterThan(0.999)
				}
			}
			expect(bottomCaps).toBe(segments * 2)
			expect(topCaps).toBe(segments * 2)

			// Every shared edge is traversed in opposite directions.
			const stats = analyzeGeometry(mesh)
			expect(stats.isWatertight).toBe(true)
			expect(stats.inconsistentOrientationEdges).toBe(0)
			expect(stats.signedVolume).toBeGreaterThan(0)
			expect(stats.printability).toBe('printable')
		})
	})
})
