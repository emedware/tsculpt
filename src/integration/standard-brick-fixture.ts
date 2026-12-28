import { subtract, union } from '../core/algorithms'
import { box, cylinder } from '../core/public'
import { v3 } from '../core/types/builders'

export const standardBrickParameters = {
	body: [31.8, 15.8, 9.6],
	pitch: 8,
	segments: 48,
	studRadius: 2.4,
	studHeight: 1.8,
	studOverlap: 0.5,
	wall: 1.2,
	roof: 1,
	ringHeight: 6,
	ringOverlap: 0.5,
	ringOuterRadius: 3.255,
	ringInnerRadius: 2.13,
} as const

export function standardBrickOperands(studOverlap: number = standardBrickParameters.studOverlap) {
	const p = standardBrickParameters
	const [width, depth, height] = p.body
	const cavityDepth = height - p.roof
	const body = box({ radius: v3(width / 2, depth / 2, height / 2), center: v3(0, 0, height / 2) })
	const studs = [-12, -4, 4, 12].flatMap((x) =>
		[-4, 4].map((y) =>
			cylinder({
				radius: p.studRadius,
				height: p.studHeight + studOverlap,
				center: v3(x, y, height + p.studHeight / 2 - studOverlap / 2),
				segments: p.segments,
			})
		)
	)
	const cavity = box({
		radius: v3((width - 2 * p.wall) / 2, (depth - 2 * p.wall) / 2, cavityDepth / 2 + 0.5),
		center: v3(0, 0, cavityDepth / 2 - 0.5),
	})
	const ringOperands = [-8, 0, 8].map((x) => {
		const height = p.ringHeight + p.ringOverlap
		const center = v3(x, 0, cavityDepth - height / 2 + p.ringOverlap)
		return {
			outer: cylinder({ radius: p.ringOuterRadius, height, center, segments: p.segments }),
			inner: cylinder({
				radius: p.ringInnerRadius,
				height: height + 2,
				center,
				segments: p.segments,
			}),
		}
	})
	return { body, studs, cavity, ringOperands }
}

export function standardBrickFixture() {
	const { body, studs, cavity, ringOperands } = standardBrickOperands()
	const withStuds = union(body, ...studs)
	const hollow = subtract(withStuds, cavity)
	const rings = ringOperands.map(({ outer, inner }) => subtract(outer, inner))
	const brick = union(hollow, ...rings)
	return { withStuds, hollow, rings, brick }
}

export interface BrickReference {
	volume: number
	area: number
	bounds: { min: [number, number, number]; max: [number, number, number] }
}

/**
 * Polygonal analytic reference for the standard brick graph: regular 48-gon
 * stud and ring areas/perimeters, the box and cavity volumes/areas, and the
 * annulus rings embedded 0.5 mm into the 1 mm roof (see reduction-benchmark.md).
 */
export function standardBrickReference(): {
	studs: BrickReference
	hollow: BrickReference
	rings: BrickReference[]
	brick: BrickReference
} {
	const p = standardBrickParameters
	const polygonArea = (r: number) => (p.segments / 2) * r * r * Math.sin((2 * Math.PI) / p.segments)
	const polygonPerimeter = (r: number) => p.segments * 2 * r * Math.sin(Math.PI / p.segments)
	const [width, depth, height] = p.body
	const cavityDepth = height - p.roof
	const ringHeight = p.ringHeight + p.ringOverlap
	const ringExposed = ringHeight - p.ringOverlap
	const studsArea = polygonArea(p.studRadius)
	const studsPerimeter = polygonPerimeter(p.studRadius)
	const ringArea = polygonArea(p.ringOuterRadius) - polygonArea(p.ringInnerRadius)
	const ringPerimeter = polygonPerimeter(p.ringOuterRadius) + polygonPerimeter(p.ringInnerRadius)
	const boxBounds = {
		min: [-width / 2, -depth / 2, 0] as [number, number, number],
		max: [width / 2, depth / 2, height + p.studHeight] as [number, number, number],
	}
	const studs: BrickReference = {
		volume: width * depth * height + 8 * studsArea * p.studHeight,
		area: 2 * (width * depth + width * height + depth * height) + 8 * studsPerimeter * p.studHeight,
		bounds: boxBounds,
	}
	const hollow: BrickReference = {
		volume: studs.volume - (width - 2 * p.wall) * (depth - 2 * p.wall) * cavityDepth,
		area: studs.area + 2 * (width - 2 * p.wall + (depth - 2 * p.wall)) * cavityDepth,
		bounds: boxBounds,
	}
	const ringCenterZ = cavityDepth - ringHeight / 2 + p.ringOverlap
	const rings: BrickReference[] = [-8, 0, 8].map((x) => ({
		volume: ringArea * ringHeight,
		area: ringPerimeter * ringHeight + 2 * ringArea,
		bounds: {
			min: [x - p.ringOuterRadius, -p.ringOuterRadius, ringCenterZ - ringHeight / 2],
			max: [x + p.ringOuterRadius, p.ringOuterRadius, ringCenterZ + ringHeight / 2],
		},
	}))
	const brick: BrickReference = {
		volume: hollow.volume + 3 * ringArea * ringExposed,
		area: hollow.area + 3 * ringPerimeter * ringExposed,
		bounds: boxBounds,
	}
	return { studs, hollow, rings, brick }
}
