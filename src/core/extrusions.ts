import { generation } from './globals'
import { cross, lerp } from './math'
import './facades'
import { createDerivedComputation } from './computed/base'
import { computedRegistry } from './computed/registry'
import type { Computable, Computed } from './computed/types'
import {
	activeControl,
	capByMinEdgeLength,
	maxChordSegmentCount,
	resolveSegmentCount,
} from './tessellation'
import { MaybePromise } from './ts/async'
import { Vector2, Vector3, v2, v3 } from './types'
import { Contour, ContourBase, Polygon, PolygonBase } from './types/contour'
import { ContourFn, PathFn, extrude } from './types/extrusion'
import { MeshBase } from './types/mesh'

// Extrusion functions
export type LinearExtrudeSpec = {
	height?: number
	center?: boolean
	twist?: number
	scale?: number | Vector2
}

export function linearExtrudeBase(
	contour: ContourBase,
	spec: LinearExtrudeSpec = {}
): MaybePromise<MeshBase> {
	const { height = 1, center = false, twist = 0, scale = 1 } = spec
	const { grain } = generation

	// Create the linear path function
	const path: PathFn = (t: number) => {
		const z = center ? (t - 0.5) * height : t * height
		return {
			o: v3(0, 0, z),
			x: v3(1, 0, 0), // X axis stays constant
			y: v3(0, 1, 0), // Y axis stays constant
		}
	}

	// Create the contour function with twist and scale
	const contourFn = (t: number): Contour => {
		if (twist === 0 && scale === 1) {
			return contour
		}

		// Apply twist and scale transformations to the entire contour
		const currentTwist = t * twist
		// Interpolate scale from 1.0 at bottom to target scale at top
		const currentScale =
			typeof scale === 'number'
				? 1.0 + (scale - 1.0) * t
				: v2(1.0 + (scale.x - 1.0) * t, 1.0 + (scale.y - 1.0) * t)

		// Transform the entire contour using mapVertex
		return contour.mapVertex((vertex) => {
			// Apply rotation around Z axis
			const cos = Math.cos(currentTwist)
			const sin = Math.sin(currentTwist)
			const rotatedX = vertex.x * cos - vertex.y * sin
			const rotatedY = vertex.x * sin + vertex.y * cos

			// Apply scaling
			const scaleX = typeof currentScale === 'number' ? currentScale : currentScale.x
			const scaleY = typeof currentScale === 'number' ? currentScale : currentScale.y
			const scaledX = rotatedX * scaleX
			const scaledY = rotatedY * scaleY

			return v2(scaledX, scaledY)
		})
	}

	// Calculate segments based on height and grain (matching original behavior),
	// raised by tolerance/angleTolerance around the twist and capped by minEdgeLength.
	const heightSegments = Math.max(1, Math.ceil(height / grain))
	const twistSegments = Math.max(1, Math.ceil(Math.abs(twist) / (Math.PI / 8)))
	const grainEstimate = Math.max(heightSegments, twistSegments)
	const contourRadii = contour.flatPolygons.flatMap((polygon) =>
		polygon.map((v) => Math.hypot(v.x, v.y))
	)
	const maxRadius = Math.max(0, ...contourRadii)
	const minPositiveRadius = Math.min(...contourRadii.filter((r) => r > 0))
	const hasAxisVertex = contourRadii.some((r) => r === 0)
	let segments = resolveSegmentCount({
		grainEstimate,
		structuralMinimum: 1,
		sweepAngle: Math.abs(twist),
		curvatureRadius: maxRadius,
		referenceLength: Math.max(Math.abs(height), Math.abs(twist) * maxRadius),
		// A contour point at radius ρ traces a twist chord
		// 2ρ·sin(|twist|/2n) per step (plus the height step); the smallest
		// positive radius governs the minEdgeLength cap.
		minChordRadius: Number.isFinite(minPositiveRadius) ? minPositiveRadius : undefined,
	})
	// maxEdgeLength requirement for the extrusion steps themselves,
	// independent of the resolver's twist-chord estimate: the height step
	// |height|/n, the twist chord at the largest radius, and the combined
	// helical chord sqrt((2ρ·sin(|twist|/2n))² + (|height|/n)²) of a point
	// at the largest (scale-adjusted) radius must each fit the cap. The
	// helical check subsumes the other two, but keep all three explicit.
	const maxEdge = activeControl(generation.maxEdgeLength)
	const scaleFactor =
		typeof scale === 'number'
			? Math.max(1, Math.abs(scale))
			: Math.max(1, Math.abs(scale.x), Math.abs(scale.y))
	const helicalRadius = maxRadius * scaleFactor
	let requiredByMax = 0
	if (maxEdge > 0) {
		const heightRequired = Math.ceil(Math.abs(height) / maxEdge)
		const twistRequired = maxChordSegmentCount(Math.abs(twist), helicalRadius, maxEdge)
		let helicalRequired = Math.max(1, heightRequired, twistRequired)
		for (let guard = 0; guard < 1000; guard++) {
			const n = helicalRequired
			const combined = Math.hypot(
				2 * helicalRadius * Math.sin(Math.abs(twist) / (2 * n)),
				Math.abs(height) / n
			)
			if (combined <= maxEdge) break
			const next = Math.ceil((n * combined) / maxEdge)
			helicalRequired = next > n ? next : n + 1
		}
		requiredByMax = helicalRequired
		if (segments < requiredByMax) segments = requiredByMax
	}
	// A vertex on the twist axis (radius 0) traces no twist arc, so its edge
	// between consecutive rings is purely vertical, of length |height|/n.
	// Cap by that step as well when the contour touches the axis, floored
	// at the maxEdgeLength requirement (which wins on a genuine conflict,
	// but does not disable the cap when it is non-binding).
	if (hasAxisVertex) {
		segments = capByMinEdgeLength(
			segments,
			Math.abs(height),
			generation.minEdgeLength,
			Math.max(1, requiredByMax)
		)
	}

	// Use the generic extrusion engine
	return extrude({
		path,
		contour: contourFn,
		sampling: { type: 'count', samples: segments + 1 }, // +1 to include both ends
		caps: true,
	})
}

export function linearExtrude(
	contour: Computable<ContourBase>,
	spec: Computable<LinearExtrudeSpec> = {}
): Computed<MeshBase> {
	return computedRegistry.wrap(
		createDerivedComputation(
			[contour, spec],
			(resolvedArgs) => {
				const [resolvedContour, resolvedSpec] = resolvedArgs
				return linearExtrudeBase(resolvedContour as ContourBase, resolvedSpec as LinearExtrudeSpec)
			},
			{ previewEligible: true }
		)
	)
}

export type RotateExtrudeSpec = {
	angle?: number
	segments?: number
}

export function rotateExtrudeBase(
	contour: ContourBase,
	spec: RotateExtrudeSpec = {}
): MaybePromise<MeshBase> {
	const { angle = 2 * Math.PI, segments } = spec
	const { grain } = generation

	// Calculate segments based on angle and grain
	// For rotation, we need enough segments so that the arc length between segments is <= grain
	// Find the maximum radius from all polygon vertices in the contour
	// Normalize the explicit segment request once (legacy semantics: a
	// falsy value such as 0 or NaN means "not provided") and use the same
	// normalized value for resolution and for the samples conversion below.
	const requestedSegments = segments || undefined
	const absValues = contour.flatPolygons.flatMap((polygon) => polygon.map((v) => Math.abs(v.x)))
	const maxRadius = Math.max(...absValues)
	// A contour point at x traces a circle of radius |x|; the smallest
	// positive |x| governs the minEdgeLength chord cap.
	const minPositiveAbsX = Math.min(...absValues.filter((v) => v > 0))
	const arcLength = Math.abs(angle) * maxRadius
	const trueMaxRadius = Math.max(
		0,
		...contour.flatPolygons.flatMap((polygon) => polygon.map((v) => Math.hypot(v.x, v.y)))
	)
	const calculatedSegments = resolveSegmentCount({
		explicit: requestedSegments,
		grainEstimate: Math.max(9, Math.ceil(arcLength / grain)),
		structuralMinimum: 9,
		sweepAngle: Math.abs(angle),
		curvatureRadius: trueMaxRadius,
		referenceLength: arcLength,
		minChordRadius: Number.isFinite(minPositiveAbsX) ? minPositiveAbsX : undefined,
		// A profile point at x traces a circle of radius |x|; the largest
		// governs the maxEdgeLength chord cap.
		maxChordRadius: maxRadius > 0 && Number.isFinite(maxRadius) ? maxRadius : undefined,
	})
	// `extrude` count sampling takes a point count (facets = samples − 1).
	// Legacy behavior passes the segment count as the sample count; when a
	// tessellation control is active we instead convert segments to points
	// (+1) so the resolved count is the actual facet count and the
	// angle/tolerance bounds hold per facet. Default-0 output is unchanged.
	const tessellationActive =
		requestedSegments === undefined &&
		(activeControl(generation.tolerance) > 0 ||
			activeControl(generation.angleTolerance) > 0 ||
			activeControl(generation.minEdgeLength) > 0 ||
			activeControl(generation.maxEdgeLength) > 0)
	const sampleCount = tessellationActive ? calculatedSegments + 1 : calculatedSegments

	// For rotation extrusion, we need to create a circular path and use Frenet orientation
	const path: PathFn = (t: number) => {
		const currentAngle = t * angle
		return {
			o: v3(0, 0, 0),
			x: v3(-Math.sin(currentAngle), 0, Math.cos(currentAngle)), // Tangent to circle
			y: v3(0, 1, 0), // Always point up
		}
	}

	// Use the generic extrusion engine
	const mesh = extrude({
		path,
		contour,
		sampling: { type: 'count', samples: sampleCount },
		caps: Math.abs(angle - 2 * Math.PI) > 0.001, // Cap for partial rotations
	})

	return mesh
}

export function rotateExtrude(
	contour: Computable<ContourBase>,
	spec: Computable<RotateExtrudeSpec> = {}
): Computed<MeshBase> {
	return computedRegistry.wrap(
		createDerivedComputation(
			[contour, spec],
			(resolvedArgs) => {
				const [resolvedContour, resolvedSpec] = resolvedArgs
				return rotateExtrudeBase(resolvedContour as ContourBase, resolvedSpec as RotateExtrudeSpec)
			},
			{ previewEligible: true }
		)
	)
}

/**
 * Helper function to create a loft between two polygons
 * Returns a ContourFn that interpolates between the two polygons
 */
export function loft(polygon1: PolygonBase, polygon2: PolygonBase): ContourFn {
	// For now, assume both polygons have the same number of vertices
	if (polygon1.length !== polygon2.length) {
		throw new Error('Lofting requires polygons with the same number of vertices')
	}

	return (t: number) => {
		// Clamp t to [0, 1]
		t = Math.max(0, Math.min(1, t))

		if (t <= 0) return Contour.from(polygon1)
		if (t >= 1) return Contour.from(polygon2)

		// Interpolate between the two polygons
		const interpolatedVertices = polygon1.map((vertex, i) => {
			const otherVertex = polygon2[i]
			return v2(lerp(vertex.x, otherVertex.x, t), lerp(vertex.y, otherVertex.y, t))
		})
		return Contour.from(new Polygon(...interpolatedVertices))
	}
}

/**
 * Helper function to create a sweep along a 3D path
 * Converts a point function to a coordinate frame function
 */
export function sweep(pathFn: (t: number) => Vector3): PathFn {
	return (t: number) => {
		const point = pathFn(t)

		// Calculate tangent (derivative) for orientation
		const dt = 0.01
		const nextT = Math.min(t + dt, 1)
		const nextPoint = pathFn(nextT)
		const tangent = nextPoint.sub(point).normalized

		// Create coordinate frame
		const up = v3(0, 0, 1) // Default up direction
		const right = cross(tangent, up).normalized
		const adjustedUp = cross(right, tangent).normalized

		return {
			o: point,
			x: right,
			y: adjustedUp,
		}
	}
}
