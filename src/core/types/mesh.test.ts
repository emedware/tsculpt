import { describe, expect, it } from 'vitest'
import { FakeMesh, getOperationCount, resetOperationCount } from '../../algorithms/op3.tester'
import { box } from '../geometries'
import { v3 } from './builders'
import { Matrix4, Vector3 } from './bunches'
import { AMesh, Mesh } from './mesh'

// Helper function to create a simple test mesh
function createTestMesh(): Mesh {
	const vertices: Vector3[] = [v3(0, 0, 0), v3(1, 0, 0), v3(0, 1, 0), v3(1, 1, 0)]
	const faces: [Vector3, Vector3, Vector3][] = [
		[vertices[0], vertices[1], vertices[2]],
		[vertices[1], vertices[3], vertices[2]],
	]
	return new Mesh(faces)
}

describe('Transformation Methods', () => {
	describe('basic functionality', () => {
		it('should create a transformed mesh from a source mesh', () => {
			const sourceMesh = createTestMesh()
			const transformedMesh = sourceMesh.translate(v3(1, 0, 0))

			expect(transformedMesh).toBeInstanceOf(AMesh)
			expect(transformedMesh.vectors.length).toBe(sourceMesh.vectors.length)
			expect(transformedMesh.faces.length).toBe(sourceMesh.faces.length)
		})

		it('should apply identity transformation by default', () => {
			const sourceMesh = createTestMesh()
			const identityMatrix = new Matrix4(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)
			const transformedMesh = sourceMesh.transform(identityMatrix)

			// With identity matrix, vectors should be identical
			for (let i = 0; i < sourceMesh.vectors.length; i++) {
				expect(transformedMesh.vectors[i]).toEqual(sourceMesh.vectors[i])
			}
		})

		it.each([Number.MIN_VALUE, 1e-200, Number.MAX_VALUE])(
			'preserves a diagonal axis direction at scale %s',
			(scale) => {
				const mesh = createTestMesh()
				const angle = Math.PI / 3
				expect(mesh.rotate(v3(-scale, scale, 0), angle).vectors).toEqual(
					mesh.rotate(v3(-1, 1, 0), angle).vectors
				)
			}
		)

		it('uses the signed component for a large axis-aligned rotation vector', () => {
			const mesh = createTestMesh()
			expect(mesh.rotate(v3(-1e200, 0, 0)).vectors).toEqual(mesh.rotateX(-1e200).vectors)
		})

		it('should apply custom transformation matrix', () => {
			const sourceMesh = createTestMesh()
			const translationMatrix = new Matrix4(
				1,
				0,
				0,
				2, // Translate by 2 in X
				0,
				1,
				0,
				0,
				0,
				0,
				1,
				0,
				0,
				0,
				0,
				1
			)
			const transformedMesh = sourceMesh.transform(translationMatrix)

			// Vectors should be translated by 2 in X direction
			for (let i = 0; i < sourceMesh.vectors.length; i++) {
				const original = sourceMesh.vectors[i]
				const transformed = transformedMesh.vectors[i]
				expect(transformed[0]).toBeCloseTo(original[0] + 2)
				expect(transformed[1]).toBeCloseTo(original[1])
				expect(transformed[2]).toBeCloseTo(original[2])
			}
		})
	})

	describe('transformation methods', () => {
		it('should translate mesh', () => {
			const sourceMesh = createTestMesh()
			const translated = sourceMesh.translate(v3(1, 2, 3))

			expect(translated).toBeInstanceOf(AMesh)

			// Check that vertices are translated
			for (let i = 0; i < sourceMesh.vectors.length; i++) {
				const original = sourceMesh.vectors[i]
				const transformed = translated.vectors[i]
				expect(transformed[0]).toBeCloseTo(original[0] + 1)
				expect(transformed[1]).toBeCloseTo(original[1] + 2)
				expect(transformed[2]).toBeCloseTo(original[2] + 3)
			}
		})

		it('should scale mesh with number', () => {
			const sourceMesh = createTestMesh()
			const scaled = sourceMesh.scale(2)

			expect(scaled).toBeInstanceOf(AMesh)

			// Check that vertices are scaled
			for (let i = 0; i < sourceMesh.vectors.length; i++) {
				const original = sourceMesh.vectors[i]
				const transformed = scaled.vectors[i]
				expect(transformed[0]).toBeCloseTo(original[0] * 2)
				expect(transformed[1]).toBeCloseTo(original[1] * 2)
				expect(transformed[2]).toBeCloseTo(original[2] * 2)
			}
		})

		it('should scale mesh with vector', () => {
			const sourceMesh = createTestMesh()
			const scaled = sourceMesh.scale(v3(2, 3, 4))

			expect(scaled).toBeInstanceOf(AMesh)

			// Check that vertices are scaled by vector components
			for (let i = 0; i < sourceMesh.vectors.length; i++) {
				const original = sourceMesh.vectors[i]
				const transformed = scaled.vectors[i]
				expect(transformed[0]).toBeCloseTo(original[0] * 2)
				expect(transformed[1]).toBeCloseTo(original[1] * 3)
				expect(transformed[2]).toBeCloseTo(original[2] * 4)
			}
		})

		it('should rotate around X axis', () => {
			const sourceMesh = createTestMesh()
			const rotated = sourceMesh.rotateX(Math.PI / 2) // 90 degrees

			expect(rotated).toBeInstanceOf(AMesh)

			// Check that rotation was applied (simplified test)
			expect(rotated.vectors.length).toBe(sourceMesh.vectors.length)
			expect(rotated.faces.length).toBe(sourceMesh.faces.length)
		})

		it('should rotate around Y axis', () => {
			const sourceMesh = createTestMesh()
			const rotated = sourceMesh.rotateY(Math.PI / 2) // 90 degrees

			expect(rotated).toBeInstanceOf(AMesh)
		})

		it('should rotate around Z axis', () => {
			const sourceMesh = createTestMesh()
			const rotated = sourceMesh.rotateZ(Math.PI / 2) // 90 degrees

			expect(rotated).toBeInstanceOf(AMesh)
		})

		it('should rotate around arbitrary axis', () => {
			const sourceMesh = createTestMesh()
			const rotated = sourceMesh.rotate(v3(1, 1, 0), Math.PI / 4)

			expect(rotated).toBeInstanceOf(AMesh)
		})

		it('should use vector length as angle when no angle provided', () => {
			const sourceMesh = createTestMesh()
			// Vector [0, 0, 1.5] has length 1.5, so should rotate by 1.5 radians
			const rotated = sourceMesh.rotate(v3(0, 0, 1.5))

			expect(rotated).toBeInstanceOf(AMesh)
		})

		it('should handle special case rotate(0, 0, z) as rotateZ', () => {
			const sourceMesh = createTestMesh()
			const rotated1 = sourceMesh.rotate(v3(0, 0, Math.PI / 2))
			const rotated2 = sourceMesh.rotateZ(Math.PI / 2)

			expect(rotated1).toBeInstanceOf(AMesh)
			expect(rotated2).toBeInstanceOf(AMesh)
			// Both should produce the same result
			expect(rotated1.vectors).toEqual(rotated2.vectors)
		})

		it('should handle special case rotate(x, 0, 0) as rotateX', () => {
			const sourceMesh = createTestMesh()
			const rotated1 = sourceMesh.rotate(v3(Math.PI / 3, 0, 0))
			const rotated2 = sourceMesh.rotateX(Math.PI / 3)

			expect(rotated1).toBeInstanceOf(AMesh)
			expect(rotated2).toBeInstanceOf(AMesh)
			// Both should produce the same result
			expect(rotated1.vectors).toEqual(rotated2.vectors)
		})

		it('should handle special case rotate(0, y, 0) as rotateY', () => {
			const sourceMesh = createTestMesh()
			const rotated1 = sourceMesh.rotate(v3(0, Math.PI / 4, 0))
			const rotated2 = sourceMesh.rotateY(Math.PI / 4)

			expect(rotated1).toBeInstanceOf(AMesh)
			expect(rotated2).toBeInstanceOf(AMesh)
			// Both should produce the same result
			expect(rotated1.vectors).toEqual(rotated2.vectors)
		})

		it('rotate around (-1, 0, 0) by a equals rotateX(-a)', () => {
			const sourceMesh = createTestMesh()
			const angle = Math.PI / 3
			const rotated = sourceMesh.rotate(v3(-1, 0, 0), angle)
			const expected = sourceMesh.rotateX(-angle)

			expect(rotated.vectors.length).toBe(expected.vectors.length)
			for (let i = 0; i < expected.vectors.length; i++) {
				expect(rotated.vectors[i][0]).toBeCloseTo(expected.vectors[i][0])
				expect(rotated.vectors[i][1]).toBeCloseTo(expected.vectors[i][1])
				expect(rotated.vectors[i][2]).toBeCloseTo(expected.vectors[i][2])
			}
		})

		it('rotate around negative Y and Z axes negates the angle', () => {
			const sourceMesh = createTestMesh()
			const angle = Math.PI / 4

			const rotatedY = sourceMesh.rotate(v3(0, -1, 0), angle)
			const expectedY = sourceMesh.rotateY(-angle)
			const rotatedZ = sourceMesh.rotate(v3(0, 0, -1), angle)
			const expectedZ = sourceMesh.rotateZ(-angle)

			for (let i = 0; i < expectedY.vectors.length; i++) {
				expect(rotatedY.vectors[i][0]).toBeCloseTo(expectedY.vectors[i][0])
				expect(rotatedY.vectors[i][1]).toBeCloseTo(expectedY.vectors[i][1])
				expect(rotatedY.vectors[i][2]).toBeCloseTo(expectedY.vectors[i][2])
				expect(rotatedZ.vectors[i][0]).toBeCloseTo(expectedZ.vectors[i][0])
				expect(rotatedZ.vectors[i][1]).toBeCloseTo(expectedZ.vectors[i][1])
				expect(rotatedZ.vectors[i][2]).toBeCloseTo(expectedZ.vectors[i][2])
			}
		})

		it('rotate with omitted angle applies the axis sign to its magnitude', () => {
			const sourceMesh = createTestMesh()

			// Rotation-vector semantics: the axis magnitude is the angle, so a
			// negative axis component rotates by the negated magnitude.
			const rotatedX = sourceMesh.rotate(v3(-Math.PI / 2, 0, 0))
			const expectedX = sourceMesh.rotateX(-Math.PI / 2)
			const rotatedZ = sourceMesh.rotate(v3(0, 0, -1.5))
			const expectedZ = sourceMesh.rotateZ(-1.5)

			expect(rotatedX.vectors).toEqual(expectedX.vectors)
			expect(rotatedZ.vectors).toEqual(expectedZ.vectors)
		})

		it('rotate around a zero axis is the identity', () => {
			const sourceMesh = createTestMesh()

			const withAngle = sourceMesh.rotate(v3(0, 0, 0), Math.PI / 2)
			const withoutAngle = sourceMesh.rotate(v3(0, 0, 0))

			expect(withAngle.vectors).toEqual(sourceMesh.vectors)
			expect(withoutAngle.vectors).toEqual(sourceMesh.vectors)
		})

		it('rotate around a tiny nonzero axis applies the explicit angle', () => {
			const sourceMesh = createTestMesh()

			// 1e-200 squares to 0 in doubles, so a magnitude-based zero check
			// (axis.size) would misclassify this axis as zero and skip the turn.
			const rotated = sourceMesh.rotate(v3(1e-200, 0, 0), Math.PI / 2)
			const expected = sourceMesh.rotateX(Math.PI / 2)

			expect(rotated.vectors).toEqual(expected.vectors)
		})

		it('should apply custom transformation matrix', () => {
			const sourceMesh = createTestMesh()
			const customMatrix = new Matrix4(2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1)
			const transformed = sourceMesh.transform(customMatrix)

			expect(transformed).toBeInstanceOf(AMesh)
		})
	})

	describe('chaining transformations', () => {
		it('should chain transformations correctly', () => {
			const sourceMesh = createTestMesh()

			// Apply multiple transformations
			const transformed = sourceMesh
				.translate(v3(1, 0, 0))
				.scale(2)
				.rotateZ(Math.PI / 4)

			expect(transformed).toBeInstanceOf(AMesh)

			// The final mesh should have all transformations applied
			expect(transformed.vectors.length).toBe(sourceMesh.vectors.length)
		})

		it('should chain multiple transformations', () => {
			const sourceMesh = createTestMesh()

			// Apply many transformations
			const transformed = sourceMesh
				.translate(v3(1, 2, 3))
				.scale(v3(2, 1, 3))
				.rotateX(Math.PI / 6)
				.rotateY(Math.PI / 4)
				.rotateZ(Math.PI / 3)

			expect(transformed).toBeInstanceOf(AMesh)
			expect(transformed.vectors.length).toBe(sourceMesh.vectors.length)
		})
	})

	describe('lazy evaluation', () => {
		it('should not compute vertices until accessed', () => {
			const sourceMesh = createTestMesh()
			const transformed = sourceMesh.translate(v3(1, 0, 0))

			// At this point, no computation should have happened
			// The actual test is that we can access vectors without error
			expect(() => {
				const vectors = transformed.vectors
				expect(vectors.length).toBe(sourceMesh.vectors.length)
			}).not.toThrow()
		})
	})
})

describe('mesh mirroring', () => {
	it('negates x and preserves volume and surface area with positive signed volume', () => {
		const cube = box({})
		const mirrored = cube.mirror(v3(1, 0, 0))

		expect(mirrored.vectors.map((v) => [...v].map(Math.abs))).toEqual(
			cube.vectors.map((v) => [...v].map(Math.abs))
		)
		const before = cube.analyze()
		const after = mirrored.analyze()
		expect(after.surfaceArea).toBeCloseTo(before.surfaceArea, 9)
		expect(after.volume).toBeCloseTo(before.volume, 9)
		expect(after.signedVolume).toBeGreaterThan(0)
		expect(after.signedVolume).toBeCloseTo(before.signedVolume, 9)
		expect(after.printability).toBe('printable')
		expect(after.isConsistentOrientation).toBe(true)
	})

	it('reverses face winding relative to the reflection', () => {
		const cube = box({})
		const mirrored = cube.mirrorX()
		expect(mirrored.faces).toEqual(cube.faces.map((face) => [face[0], face[2], face[1]]))
	})

	it('mirrorX/Y/Z equal mirror with the unit normal', () => {
		const cube = box({})
		for (const [viaHelper, viaMirror] of [
			[cube.mirrorX(), cube.mirror(v3(1, 0, 0))],
			[cube.mirrorY(), cube.mirror(v3(0, 1, 0))],
			[cube.mirrorZ(), cube.mirror(v3(0, 0, 1))],
		]) {
			expect(viaHelper.vectors).toEqual(viaMirror.vectors)
			expect(viaHelper.faces).toEqual(viaMirror.faces)
		}
	})

	it('reflects around an offset plane and stays printable', () => {
		const cube = box({ center: v3(3, 0, 0) })
		const mirrored = cube.mirror(v3(1, 0, 0), v3(1, 0, 0))
		// x' = 2*1 - x, so center 3 -> -1
		for (const v of mirrored.vectors) expect(v[0]).toBeGreaterThanOrEqual(-2)
		expect(mirrored.bbox().max[0]).toBeCloseTo(0, 9)
		expect(mirrored.bbox().min[0]).toBeCloseTo(-2, 9)
		expect(mirrored.analyze().printability).toBe('printable')
	})

	it('normalizes a non-unit normal', () => {
		const cube = box({})
		expect(cube.mirror(v3(5, 0, 0)).vectors).toEqual(cube.mirrorX().vectors)
	})

	it('mirroring twice is the identity within tolerance', () => {
		const cube = box({ center: v3(1, 2, 3) })
		const twice = cube.mirror(v3(1, 2, 3)).mirror(v3(1, 2, 3))
		expect(twice.vectors.length).toBe(cube.vectors.length)
		cube.vectors.forEach((v, i) => {
			expect(twice.vectors[i][0]).toBeCloseTo(v[0], 9)
			expect(twice.vectors[i][1]).toBeCloseTo(v[1], 9)
			expect(twice.vectors[i][2]).toBeCloseTo(v[2], 9)
		})
		expect(twice.faces).toEqual(cube.faces)
	})

	it('keeps the face after an oblique reflection that requantizes two vertices together', () => {
		// Both vertices are exact epsilon-grid points; reflecting across normal
		// (2, 3, 4) lands them in the same epsilon cell. Building the result
		// through the welding `Mesh` constructor merged them and dropped the
		// triangle as degenerate.
		const eps = 1e-6
		const triangle = new Mesh(
			[[0, 1, 2]],
			[v3(-2 * eps, eps, -2 * eps), v3(-2 * eps, 2 * eps, -2 * eps), v3(1, 0, 0)]
		)
		const mirrored = triangle.mirror(v3(2, 3, 4))

		expect(mirrored.vectors).toHaveLength(3)
		expect(mirrored.faces).toHaveLength(1)
		expect(mirrored.faces[0]).toEqual([0, 2, 1])
	})

	it('rejects zero and non-finite normals', () => {
		const cube = box({})
		expect(() => cube.mirror(v3(0, 0, 0))).toThrowError(/mirror normal/i)
		expect(() => cube.mirror(v3(Number.NaN, 0, 0))).toThrowError(/mirror normal/i)
		expect(() => cube.mirror(v3(1, Number.POSITIVE_INFINITY, 0))).toThrowError(/mirror normal/i)
	})
})

describe('mesh array patterns', () => {
	it('linearArray places 3 copies and unions them (bounds -1..11, 3x volume)', async () => {
		const cube = box({})
		// Unit tests use the fake union3 backend, which records its inputs.
		const result = (await cube.linearArray(3, v3(5, 0, 0))) as unknown as FakeMesh
		expect(result).toBeInstanceOf(FakeMesh)
		expect(result.inputs).toHaveLength(3)
		const boxes = result.inputs.map((m) => m.bbox())
		expect(Math.min(...boxes.map((b) => b.min[0]))).toBeCloseTo(-1, 9)
		expect(Math.max(...boxes.map((b) => b.max[0]))).toBeCloseTo(11, 9)
		const totalVolume = result.inputs.reduce((s, m) => s + m.analyze().volume, 0)
		expect(totalVolume).toBeCloseTo(3 * cube.analyze().volume, 6)
		// The same placement in merge mode yields the merged solid directly.
		const merged = cube.linearArray(3, v3(5, 0, 0), { mode: 'merge' }) as AMesh
		expect(merged.bbox().max[0]).toBeCloseTo(11, 9)
		expect(merged.analyze().volume).toBeCloseTo(3 * cube.analyze().volume, 6)
	})

	it('linearArray with count 1 returns source unchanged (no boolean)', () => {
		const cube = box({})
		resetOperationCount()
		const result = cube.linearArray(1, v3(5, 0, 0))
		expect(result).toBe(cube)
		expect(getOperationCount()).toBe(0)
	})

	it('gridArray 2x2x1 produces 4 copies', async () => {
		const cube = box({})
		const result = (await cube.gridArray(v3(2, 2, 1), v3(5, 5, 0))) as unknown as FakeMesh
		expect(result.inputs).toHaveLength(4)
		const totalVolume = result.inputs.reduce((s, m) => s + m.analyze().volume, 0)
		expect(totalVolume).toBeCloseTo(4 * cube.analyze().volume, 6)
	})

	it('gridArray 1x1x1 returns source unchanged', () => {
		const cube = box({})
		expect(cube.gridArray(v3(1, 1, 1), v3(5, 5, 5))).toBe(cube)
	})

	it('circularArray full turn places 4 copies at 90 degree increments', async () => {
		const b = box({ center: v3(3, 0, 0), radius: v3(0.5, 0.5, 0.5) })
		const result = (await b.circularArray(4)) as unknown as FakeMesh
		expect(result.inputs).toHaveLength(4)
		const totalVolume = result.inputs.reduce((s, m) => s + m.analyze().volume, 0)
		expect(totalVolume).toBeCloseTo(4 * b.analyze().volume, 6)
		// copies centered at (3,0),(0,3),(-3,0),(0,-3): check via merge mode
		const merged = b.circularArray(4, { mode: 'merge' }) as AMesh
		const bb = merged.bbox()
		expect(bb.max[0]).toBeCloseTo(3.5, 6)
		expect(bb.min[0]).toBeCloseTo(-3.5, 6)
		expect(bb.max[1]).toBeCloseTo(3.5, 6)
		expect(bb.min[1]).toBeCloseTo(-3.5, 6)
		expect(merged.analyze().volume).toBeCloseTo(4 * b.analyze().volume, 6)
	})

	it('circularArray partial sweep places copies at 0, 45, 90 degrees', () => {
		const b = box({ center: v3(3, 0, 0), radius: v3(0.5, 0.5, 0.5) })
		const result = b.circularArray(3, { angle: Math.PI / 2, mode: 'merge' }) as AMesh
		expect(result.faces.length).toBe(3 * b.faces.length)
		const centers = [0, 1, 2].map((i) => {
			const vs = result.vectors.slice(i * b.vectors.length, (i + 1) * b.vectors.length)
			return [
				vs.reduce((s, v) => s + v[0], 0) / vs.length,
				vs.reduce((s, v) => s + v[1], 0) / vs.length,
			]
		})
		expect(centers[0][0]).toBeCloseTo(3, 6)
		expect(centers[0][1]).toBeCloseTo(0, 6)
		expect(centers[1][0]).toBeCloseTo(3 * Math.SQRT1_2, 6)
		expect(centers[1][1]).toBeCloseTo(3 * Math.SQRT1_2, 6)
		expect(centers[2][0]).toBeCloseTo(0, 6)
		expect(centers[2][1]).toBeCloseTo(3, 6)
	})

	it('circularArray with count 1 returns source', () => {
		const cube = box({})
		expect(cube.circularArray(1)).toBe(cube)
	})

	it("mode 'merge' concatenates faces without boolean (synchronous Mesh)", () => {
		const cube = box({})
		resetOperationCount()
		const result = cube.linearArray(3, v3(5, 0, 0), { mode: 'merge' })
		expect(getOperationCount()).toBe(0)
		// merge path is synchronous, not a Promise from a boolean backend
		expect(result).not.toBeInstanceOf(Promise)
		const merged = result as AMesh
		expect(merged.faces.length).toBe(3 * cube.faces.length)
		for (const face of merged.faces)
			for (const idx of face) {
				expect(idx).toBeGreaterThanOrEqual(0)
				expect(idx).toBeLessThan(merged.vectors.length)
			}
		expect(merged.analyze().volume).toBeCloseTo(3 * cube.analyze().volume, 6)
	})

	it("mode 'merge' works for gridArray", () => {
		const cube = box({})
		const merged = cube.gridArray([2, 2, 1], [5, 5, 0], { mode: 'merge' }) as AMesh
		expect(merged.faces.length).toBe(4 * cube.faces.length)
	})

	it("mode 'merge' keeps copies' vertex indices separate when copies touch", () => {
		const triangle = new Mesh([[0, 1, 2]], [v3(0, 0, 0), v3(1, 0, 0), v3(0, 1, 0)])
		// The copy at +x shares the vertex (1, 0, 0) with the source.
		const merged = triangle.linearArray(2, v3(1, 0, 0), { mode: 'merge' }) as AMesh

		expect(merged.faces).toEqual([
			[0, 1, 2],
			[3, 4, 5],
		])
		expect(merged.vectors).toHaveLength(6)
	})

	it('rejects invalid counts and non-finite steps', () => {
		const cube = box({})
		expect(() => cube.linearArray(0, v3(5, 0, 0))).toThrowError(/count/)
		expect(() => cube.linearArray(-1, v3(5, 0, 0))).toThrowError(/count/)
		expect(() => cube.linearArray(2.5, v3(5, 0, 0))).toThrowError(/count/)
		expect(() => cube.linearArray(2, v3(Number.NaN, 0, 0))).toThrowError(/step/)
		expect(() => cube.gridArray(v3(0, 2, 1), v3(5, 5, 0))).toThrowError(/counts/)
		expect(() => cube.gridArray(v3(2, 2, 1), v3(5, Number.POSITIVE_INFINITY, 0))).toThrowError(
			/spacing/
		)
		expect(() => cube.circularArray(0)).toThrowError(/count/)
		expect(() => cube.circularArray(3, { angle: Number.NaN })).toThrowError(/angle/)
		expect(() => cube.circularArray(3, { center: v3(Number.NaN, 0, 0) })).toThrowError(/center/)
		expect(() => cube.circularArray(3, { axis: v3(0, 0, Number.NaN) })).toThrowError(/axis/)
	})
})

describe('mesh analysis and repair', () => {
	const tetraVectors = [v3(0, 0, 0), v3(1, 0, 0), v3(0, 1, 0), v3(0, 0, 1)] as const
	const tetraFaces: [number, number, number][] = [
		[0, 2, 1],
		[0, 1, 3],
		[0, 3, 2],
		[1, 2, 3],
	]

	function tetra(faces = tetraFaces): Mesh {
		return new Mesh(faces, tetraVectors)
	}

	it('classifies a closed manifold mesh as printable', () => {
		const stats = tetra().analyze()

		expect(stats.printability).toBe('printable')
		expect(stats.isWatertight).toBe(true)
		expect(stats.isManifold).toBe(true)
		expect(stats.signedVolume).toBeGreaterThan(0)
		expect(stats.volume).toBeGreaterThan(0)
	})

	it('classifies an inside-out closed mesh as degenerate with negative signed volume', () => {
		const inverted = tetra(
			tetraFaces.map((face) => [face[0], face[2], face[1]] as [number, number, number])
		)
		const stats = inverted.analyze()

		expect(stats.printability).toBe('degenerate')
		expect(stats.isWatertight).toBe(true)
		expect(stats.isManifold).toBe(true)
		expect(stats.signedVolume).toBeLessThan(0)
	})

	it('repairs inside-out normals into a printable mesh', () => {
		const inverted = tetra(
			tetraFaces.map((face) => [face[0], face[2], face[1]] as [number, number, number])
		)
		const { repaired, report } = inverted.repair()
		const stats = repaired.analyze()

		expect(report.normalsFlipped).toBe(true)
		expect(stats.printability).toBe('printable')
		expect(stats.signedVolume).toBeGreaterThan(0)
	})

	it('removes degenerate zero-area faces', () => {
		const mesh = new Mesh([...tetraFaces, [0, 1, 4]], [...tetraVectors, v3(2, 0, 0)])
		const { repaired, report } = mesh.repair()

		expect(report.degenerateRemoved).toBe(1)
		expect(repaired.faces.length).toBe(tetraFaces.length)
	})

	it('fills one simple boundary hole with consistently oriented triangles', () => {
		const mesh = tetra(tetraFaces.slice(0, 3))
		const { repaired, report } = mesh.repair()
		const stats = repaired.analyze()

		expect(report.holesFilled).toBe(1)
		expect(stats.isWatertight).toBe(true)
		expect(stats.isManifold).toBe(true)
		expect(stats.printability).toBe('printable')
		expect(stats.signedVolume).toBeGreaterThan(0)
	})

	it('reports non-manifold edges without claiming to repair them', () => {
		const mesh = tetra([...tetraFaces, tetraFaces[3]])
		const before = mesh.analyze()
		const { repaired, report } = mesh.repair()
		const after = repaired.analyze()

		expect(before.printability).toBe('non-manifold')
		expect(after.printability).toBe('non-manifold')
		expect(after.nonManifoldEdges).toBeGreaterThan(0)
		expect(report.holesFilled).toBe(0)
	})
})
