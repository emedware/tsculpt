import { describe, expect, expectTypeOf, it } from 'vitest'
import { isComputed } from './computed/base'
import { lift } from './computed/factories'
import type { Computed } from './computed/types'
import { analyzeGeometry } from './geometry-utils'
import { withGlobals } from './globals'
import { type GuidedSweepOptions, guidedSweepBase } from './guided-sweep'
import { guidedSweep } from './public'
import { annulus, rect, square } from './shapes'
import { v2, v3 } from './types/builders'
import type { Vector3 } from './types/bunches'
import type { MeshBase } from './types/mesh'

function sPath(count = 20, amplitude = 1, length = 12): Vector3[] {
	return Array.from({ length: count + 1 }, (_, index) => {
		const t = index / count
		return v3(amplitude * Math.sin(2 * Math.PI * t), 0, length * t)
	})
}

function circlePath(count = 24, radius = 8): Vector3[] {
	return Array.from({ length: count }, (_, index) => {
		const angle = (2 * Math.PI * index) / count
		return v3(radius * Math.cos(angle), radius * Math.sin(angle), 0)
	})
}

function ringVertices(mesh: MeshBase, ring: number, vertexCount: number): Vector3[] {
	return mesh.vectors.slice(ring * vertexCount, (ring + 1) * vertexCount)
}

function normalize(point: readonly number[]): [number, number, number] {
	const length = Math.hypot(point[0], point[1], point[2])
	return [point[0] / length, point[1] / length, point[2] / length]
}

function subtract(a: readonly number[], b: readonly number[]): [number, number, number] {
	return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

function dot(a: readonly number[], b: readonly number[]): number {
	return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

function cross(a: readonly number[], b: readonly number[]): [number, number, number] {
	return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

function ringFrame(ring: readonly Vector3[]): {
	origin: [number, number, number]
	xAxis: [number, number, number]
	yAxis: [number, number, number]
	tangent: [number, number, number]
} {
	// Profile vertices in order: (-1,-1), (3,-1), (3,1), (-1,1) scaled.
	const xAxis = normalize(subtract(ring[1], ring[0]))
	const yAxis = normalize(subtract(ring[3], ring[0]))
	const tangent = normalize(cross(xAxis, yAxis))
	return {
		origin: [ring[0][0], ring[0][1], ring[0][2]],
		xAxis,
		yAxis,
		tangent,
	}
}

function squareRingFrame(ring: readonly Vector3[]): {
	center: [number, number, number]
	xAxis: [number, number, number]
	tangent: [number, number, number]
} {
	const center: [number, number, number] = [0, 0, 0]
	for (const point of ring) {
		center[0] += point[0] / ring.length
		center[1] += point[1] / ring.length
		center[2] += point[2] / ring.length
	}
	const xAxis = normalize(subtract(ring[1], ring[0]))
	const yAxis = normalize(subtract(ring[3], ring[0]))
	return { center, xAxis, tangent: normalize(cross(xAxis, yAxis)) }
}

function wrappedAngle(angle: number): number {
	let wrapped = angle
	while (wrapped > Math.PI) wrapped -= 2 * Math.PI
	while (wrapped <= -Math.PI) wrapped += 2 * Math.PI
	return wrapped
}

describe('guided sweep', () => {
	it('type-level: guidedSweep() is a computed MeshBase and guidedSweepBase resolves a MeshBase', async () => {
		const profile = rect({ size: v2(4, 2) })
		const computed = guidedSweep({ path: sPath(), profile, segments: 4 })
		expectTypeOf(computed).toEqualTypeOf<Computed<MeshBase>>()
		expect(isComputed(computed)).toBe(true)
		const mesh = await guidedSweepBase({
			path: sPath(),
			profile,
			segments: 4,
		})
		expect(mesh.faces.length).toBeGreaterThan(0)
	})

	it('sweeps a tapered rectangular profile through an inflection while the guide side follows the rail', async () => {
		const path = sPath(24, 1, 12)
		const guide = path.map((point) => v3(point[0] + 3, point[1], point[2]))
		const profile = rect({ size: v2(4, 2), center: v2(1, 0) })
		const segments = 8
		const mesh = await guidedSweepBase({
			path,
			profile,
			guide,
			segments,
			anchor: [3, 0],
			profileStations: [
				{ at: 0, scale: [1, 1] },
				{ at: 1, scale: [0.5, 0.8] },
			],
		})
		const stats = analyzeGeometry(mesh)
		expect(stats.printability).toBe('printable')
		expect(stats.boundaryEdges).toBe(0)
		expect(stats.nonManifoldEdges).toBe(0)
		expect(stats.isConsistentOrientation).toBe(true)
		expect(stats.volume).toBeGreaterThan(0)
		expect(mesh.vectors.length).toBe((segments + 1) * 4)
		expect(mesh.faces.length).toBe(segments * 8 + 4)
		const verticesPerRing = 4
		for (let ring = 0; ring <= segments; ring++) {
			const t = ring / segments
			const sx = 1 - 0.5 * t
			const sy = 1 - 0.2 * t
			const verts = ringVertices(mesh, ring, verticesPerRing)
			const frame = ringFrame(verts)
			const guideDirection = normalize(
				subtract(
					[1, 0, 0],
					[
						frame.tangent[0] * frame.tangent[0],
						frame.tangent[0] * frame.tangent[1],
						frame.tangent[0] * frame.tangent[2],
					]
				)
			)
			expect(dot(frame.xAxis, guideDirection)).toBeGreaterThan(0.999999)
			expect(Math.hypot(...subtract(verts[1], verts[0]))).toBeCloseTo(4 * sx, 5)
			expect(Math.hypot(...subtract(verts[3], verts[0]))).toBeCloseTo(2 * sy, 5)
			// The path advances in +Z through the S-curve inflection; the frame never flips.
			expect(frame.tangent[2]).toBeGreaterThan(0)
		}
	})

	it('closes a circular sweep with a shared seam and no duplicated station', async () => {
		const segments = 12
		const mesh = await guidedSweepBase({
			path: circlePath(),
			profile: rect({ size: v2(2, 2) }),
			closed: true,
			segments,
		})
		const stats = analyzeGeometry(mesh)
		expect(stats.printability).toBe('printable')
		expect(stats.isWatertight).toBe(true)
		expect(stats.boundaryEdges).toBe(0)
		expect(stats.nonManifoldEdges).toBe(0)
		// N stations x 4 profile vertices: the seam ring is shared, not duplicated.
		expect(mesh.vectors.length).toBe(segments * 4)
		expect(mesh.faces.length).toBe(segments * 8)
		const profileArea = 4
		const ringPerimeter = 2 * segments * 8 * Math.sin(Math.PI / segments)
		// Each station frame is normal to the vertex tangent; the chord prism
		// projects the section area by cos(half the polygon turn angle).
		const expected = profileArea * ringPerimeter * Math.cos(Math.PI / segments)
		expect(stats.volume).toBeCloseTo(expected, 3)
	})

	it('matches the initial frame on a closed full-turn twist without a duplicated seam', async () => {
		const segments = 12
		const mesh = await guidedSweepBase({
			path: circlePath(),
			profile: rect({ size: v2(2, 2) }),
			closed: true,
			segments,
			twist: 2 * Math.PI,
		})
		const stats = analyzeGeometry(mesh)
		expect(stats.printability).toBe('printable')
		expect(stats.isWatertight).toBe(true)
		expect(mesh.vectors.length).toBe(segments * 4)
		expect(mesh.faces.length).toBe(segments * 8)
		for (let ring = 0; ring < segments; ring++) {
			const verts = ringVertices(mesh, ring, 4)
			const frame = squareRingFrame(verts)
			const radial = normalize([frame.center[0], frame.center[1], frame.center[2]])
			const angle = Math.atan2(
				dot(cross(radial, frame.xAxis), frame.tangent),
				dot(radial, frame.xAxis)
			)
			const expected = wrappedAngle((2 * Math.PI * ring) / segments)
			expect(wrappedAngle(angle - expected)).toBeCloseTo(0, 6)
		}
		// The implied closing frame at t=1 is a full turn from station 0: it
		// matches the shared seam ring instead of creating a 13th station.
		const last = squareRingFrame(ringVertices(mesh, segments - 1, 4))
		const radialLast = normalize([last.center[0], last.center[1], last.center[2]])
		const angleLast = Math.atan2(
			dot(cross(radialLast, last.xAxis), last.tangent),
			dot(radialLast, last.xAxis)
		)
		expect(wrappedAngle(angleLast + (2 * Math.PI) / segments)).toBeCloseTo(0, 6)
	})

	it('identifies a singular guide crossing station and accepts a replacement direction', async () => {
		const path = [v3(0, 0, 0), v3(0, 0, 2.5), v3(0, 0, 5), v3(0, 0, 7.5), v3(0, 0, 10)]
		const guide = [v3(2, 0, 0), v3(2, 0, 2.5), v3(0, 0, 5), v3(2, 0, 7.5), v3(2, 0, 10)]
		const options: GuidedSweepOptions = {
			path,
			profile: rect({ size: v2(2, 2) }),
			segments: 4,
			guide,
			anchor: [1, 0],
		}
		await expect(guidedSweepBase(options)).rejects.toThrow(/singular station 2/)
		await expect(guidedSweepBase(options)).rejects.toThrow(/replacement direction/)
		const mesh = await guidedSweepBase({
			...options,
			replacementDirection: v3(1, 0, 0),
		})
		const stats = analyzeGeometry(mesh)
		expect(stats.printability).toBe('printable')
		expect(stats.boundaryEdges).toBe(0)
	})

	it('validates stations, profiles, twist and self-intersections with descriptive errors', async () => {
		const path = [v3(0, 0, 0), v3(0, 0, 4), v3(0, 0, 8)]
		const profile = square({ size: 2 })
		await expect(
			guidedSweepBase({ path, profile: annulus({ inner: 0.5, outer: 1 }) })
		).rejects.toThrow(/holes/)
		await expect(
			guidedSweepBase({
				path: [v3(0, 0, 0), v3(0, 0, 0), v3(0, 0, 4)],
				profile,
				segments: 2,
			})
		).rejects.toThrow(/coincide/)
		await expect(
			guidedSweepBase({
				path: [v3(0, 0, 0), v3(0, 0, 4), v3(0, 0, 0)],
				profile,
				segments: 2,
			})
		).rejects.toThrow(/closed: true/)
		await expect(guidedSweepBase({ path, profile, segments: 0 })).rejects.toThrow(
			/segments must be/
		)
		await expect(
			guidedSweepBase({
				path,
				profile,
				segments: 2,
				profileStations: [
					{ at: 0.6, scale: 1 },
					{ at: 0.4, scale: 1 },
				],
			})
		).rejects.toThrow(/strictly increasing/)
		await expect(
			guidedSweepBase({
				path,
				profile,
				segments: 2,
				profileStations: [{ at: 0, scale: -1 }],
			})
		).rejects.toThrow(/scale/)
		await expect(guidedSweepBase({ path, profile, segments: 2, anchor: 4 })).rejects.toThrow(
			/anchor vertex index/
		)
		await expect(
			guidedSweepBase({
				path: circlePath(),
				profile,
				closed: true,
				segments: 8,
				twist: Math.PI,
			})
		).rejects.toThrow(/whole number of turns/)
		await expect(
			guidedSweepBase({
				path: circlePath(),
				profile,
				closed: true,
				segments: 8,
				profileStations: [
					{ at: 0, scale: 1 },
					{ at: 1, scale: 0.5 },
				],
			})
		).rejects.toThrow(/profile stations to close/)
		// A profile wider than the closed loop radius overlaps opposite sides.
		await expect(
			guidedSweepBase({
				path: circlePath(16, 2),
				profile: rect({ size: v2(8, 1) }),
				closed: true,
				segments: 12,
			})
		).rejects.toThrow(/intersect|failed validation/)
	})

	it('supports open strips, replacement profiles and twist keyframes', async () => {
		const path = [v3(0, 0, 0), v3(0.6, 0, 2), v3(0.6, 0, 4), v3(0, 0, 6)]
		const open = await guidedSweepBase({
			path,
			profile: rect({ size: v2(2, 2) }),
			segments: 3,
			caps: false,
			twist: [
				{ at: 0, angle: 0 },
				{ at: 0.5, angle: 0.4 },
				{ at: 1, angle: 0.2 },
			],
		})
		const openStats = analyzeGeometry(open)
		expect(openStats.isManifold).toBe(true)
		expect(openStats.boundaryEdges).toBe(8)
		const otherProfile = await guidedSweepBase({
			path,
			profile: rect({ size: v2(2, 2) }),
			segments: 3,
			profileStations: [
				{ at: 0, contour: square({ size: 2 }) },
				{ at: 1, contour: square({ size: 4 }) },
			],
		})
		const otherStats = analyzeGeometry(otherProfile)
		expect(otherStats.printability).toBe('printable')
		expect(otherStats.boundaryEdges).toBe(0)
	})

	it('resolves computed path, profile, stations and twist through the facade', async () => {
		const path = lift(() => [v3(0, 0, 0), v3(0, 0, 4)])()
		const profile = lift(() => square({ size: 2 }))()
		const scale = lift(() => 0.5)()
		const twist = lift(() => Math.PI / 4)()
		const computed = guidedSweep({
			path,
			profile,
			segments: 2,
			profileStations: [
				{ at: 0, scale: 1 },
				{ at: 1, scale },
			],
			twist,
		})
		expect(isComputed(computed)).toBe(true)
		const resolved = await computed.compute()
		const eager = await guidedSweepBase({
			path: [v3(0, 0, 0), v3(0, 0, 4)],
			profile: square({ size: 2 }),
			segments: 2,
			profileStations: [
				{ at: 0, scale: 1 },
				{ at: 1, scale: 0.5 },
			],
			twist: Math.PI / 4,
		})
		expect(resolved.faces).toEqual(eager.faces)
		expect(resolved.vectors.map((v) => [...v])).toEqual(eager.vectors.map((v) => [...v]))
		// Whole options object and promise inputs.
		const baseProfile = square({ size: 2 })
		const optionsObject = lift(() => ({
			path: [v3(0, 0, 0), v3(0, 0, 4)],
			profile: baseProfile,
			segments: 2,
		}))()
		expect((await guidedSweep(optionsObject).compute()).faces.length).toBe(eager.faces.length)
		expect(
			(
				await guidedSweep(
					Promise.resolve({
						path: [v3(0, 0, 0), v3(0, 0, 4)],
						profile: baseProfile,
						segments: 2,
					})
				).compute()
			).faces.length
		).toBe(eager.faces.length)
		// Default sampling honors generation.grain through the scoped globals.
		const grainPath = [v3(0, 0, 0), v3(0, 0, 8)]
		const coarse = await withGlobals(
			async () =>
				(await guidedSweep({ path: grainPath, profile: baseProfile }).compute()).faces.length,
			{ grain: 4 }
		)
		const fine = await withGlobals(
			async () =>
				(await guidedSweep({ path: grainPath, profile: baseProfile }).compute()).faces.length,
			{ grain: 1 }
		)
		expect(fine).toBeGreaterThan(coarse)
	})
})
