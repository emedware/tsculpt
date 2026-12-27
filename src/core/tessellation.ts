import { generation } from './globals'

export interface TessellationControls {
	tolerance?: number
	angleTolerance?: number
	minEdgeLength?: number
	maxEdgeLength?: number
}

export interface SegmentCountOptions extends TessellationControls {
	/** Legacy grain-derived count (already includes any legacy minimum). */
	grainEstimate: number
	/** Structural minimum that always wins over minEdgeLength capping. */
	structuralMinimum?: number
	/** Explicit per-constructor segments; overrides every global control. */
	explicit?: number
	/** Total angle swept by the curved run, radians. */
	sweepAngle?: number
	/** Worst-case (largest) curvature radius along the run. */
	curvatureRadius?: number
	/** Sampled arc/boundary length used for the minEdgeLength cap. */
	referenceLength?: number
	/**
	 * Radius of the shortest circular run governed by this count (inner
	 * radius, smallest corner, minor axis, ...). When given, the
	 * minEdgeLength cap uses the exact chord relation
	 * chord = 2R·sin(sweep/(2n)) instead of arc length.
	 */
	minChordRadius?: number
	/**
	 * Radius governing the maxEdgeLength cap (largest sampled chord run).
	 * When given, the cap uses the exact chord relation
	 * chord = 2R·sin(sweep/(2n)) ≤ maxEdgeLength instead of the curvature
	 * radius. Defaults to `curvatureRadius` when that is present.
	 */
	maxChordRadius?: number
	/**
	 * Multiplier on the sweep for the angleTolerance requirement (>=1).
	 * For uniformly-parameterized non-circular curves the tangent turns
	 * faster than the parameter advances; e.g. an ellipse with semi-axes
	 * a,b has worst tangent rate max(a,b)/min(a,b) per radian of parameter.
	 */
	angleTurnFactor?: number
}

export interface SubdivisionOptions extends TessellationControls {
	grainEstimate: number
	explicit?: number
	/** Largest radius, governing tolerance/angle requirements. */
	radius: number
	/**
	 * Radius governing the minEdgeLength cap (shortest scaled edge).
	 * For anisotropic (ellipsoid-like) radii this is the smallest axis:
	 * every scaled edge has length at least minAxis × unit-sphere edge.
	 * Defaults to `radius`.
	 */
	minEdgeRadius?: number
}

/** Central angle of an icosahedron edge: 2*asin(1.051/2) ≈ 1.107 rad. */
export const ICOSAHEDRON_EDGE_ANGLE = 2 * Math.asin(1.051 / 2)

export function activeControl(value: number | undefined): number {
	return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
}

function controlsFrom(options: TessellationControls): Required<TessellationControls> {
	return {
		tolerance: activeControl(options.tolerance ?? generation.tolerance),
		angleTolerance: activeControl(options.angleTolerance ?? generation.angleTolerance),
		minEdgeLength: activeControl(options.minEdgeLength ?? generation.minEdgeLength),
		maxEdgeLength: activeControl(options.maxEdgeLength ?? generation.maxEdgeLength),
	}
}

/**
 * Segments needed so the sagitta of each chord of an arc of the given
 * curvature radius stays within `tolerance`: per-segment angle
 * θ = 2·acos(1 − tolerance/radius), clamped to [0, π].
 */
export function toleranceSegmentCount(
	curvatureRadius: number,
	sweepAngle: number,
	tolerance: number
): number {
	const tol = activeControl(tolerance)
	const radius = curvatureRadius
	const sweep = Math.abs(sweepAngle)
	if (!tol || !(radius > 0) || !Number.isFinite(radius) || !(sweep > 0)) return 0
	const cosHalf = Math.min(1, Math.max(-1, 1 - tol / radius))
	const theta = Math.min(Math.PI, 2 * Math.acos(cosHalf))
	if (!(theta > 0)) return 0
	return Math.ceil(sweep / theta)
}

export function angleSegmentCount(sweepAngle: number, angleTolerance: number): number {
	const tol = activeControl(angleTolerance)
	const sweep = Math.abs(sweepAngle)
	if (!tol || !(sweep > 0)) return 0
	return Math.ceil(sweep / tol)
}

/**
 * Largest segment count whose chords on a circular run of the given
 * (shortest-run) radius are at least minEdgeLength long. Chord length for
 * sweep θ over n segments is 2R·sin(θ/2n) ≥ minEdge, i.e.
 * n ≤ θ / (2·asin(minEdge/2R)). Returns 0 when minEdge ≥ 2R (only the
 * structural minimum, applied by the caller, can satisfy construction).
 */
export function minChordSegmentCap(
	sweepAngle: number,
	chordRadius: number,
	minEdgeLength: number
): number {
	const minEdge = activeControl(minEdgeLength)
	const sweep = Math.abs(sweepAngle)
	const radius = chordRadius
	if (!minEdge || !(sweep > 0) || !(radius > 0) || !Number.isFinite(radius))
		return Number.POSITIVE_INFINITY
	if (minEdge >= 2 * radius) return 0
	return Math.floor(sweep / (2 * Math.asin(minEdge / (2 * radius))))
}

/** Cap a count so sampled chords are at least minEdgeLength, floored at the structural minimum. */
export function capByMinChordLength(
	count: number,
	sweepAngle: number,
	chordRadius: number,
	minEdgeLength: number,
	structuralMinimum: number
): number {
	const cap = minChordSegmentCap(sweepAngle, chordRadius, minEdgeLength)
	if (!Number.isFinite(cap)) return Math.max(count, structuralMinimum)
	return Math.min(count, Math.max(structuralMinimum, cap))
}

/**
 * Smallest segment count whose chords on a circular run of the given
 * (largest-run) radius are at most maxEdgeLength long. Chord length for
 * sweep θ over n segments is 2R·sin(θ/2n) ≤ maxEdge, i.e.
 * n ≥ θ / (2·asin(min(1, maxEdge/2R))). Returns 0 when disabled/unusable.
 */
export function maxChordSegmentCount(
	sweepAngle: number,
	chordRadius: number,
	maxEdgeLength: number
): number {
	const maxEdge = activeControl(maxEdgeLength)
	const sweep = Math.abs(sweepAngle)
	const radius = chordRadius
	if (!maxEdge || !(sweep > 0) || !(radius > 0) || !Number.isFinite(radius)) return 0
	const ratio = Math.min(1, maxEdge / (2 * radius))
	return Math.ceil(sweep / (2 * Math.asin(ratio)))
}

/** Cap a count by minEdgeLength, floored at the structural minimum. */
export function capByMinEdgeLength(
	count: number,
	referenceLength: number,
	minEdgeLength: number,
	structuralMinimum: number
): number {
	const minEdge = activeControl(minEdgeLength)
	if (!minEdge || !(referenceLength > 0) || !Number.isFinite(referenceLength)) {
		return Math.max(count, structuralMinimum)
	}
	const cap = Math.floor(referenceLength / minEdge)
	return Math.min(count, Math.max(structuralMinimum, cap))
}

/**
 * Shared segment-count resolver. Effective count is the largest of the
 * grain estimate, tolerance requirement, angleTolerance requirement and
 * the maxEdgeLength requirement, capped by minEdgeLength down to the
 * structural minimum. When maxEdgeLength and minEdgeLength conflict (no
 * count satisfies both), the maximum cap wins: the minEdgeLength cap is
 * floored at the count required by maxEdgeLength. With all controls
 * disabled it returns the grain estimate unchanged (floored at the
 * structural minimum, which legacy estimates already satisfy).
 */
export function resolveSegmentCount(options: SegmentCountOptions): number {
	if (options.explicit !== undefined) return options.explicit
	const structuralMinimum = options.structuralMinimum ?? 1
	const controls = controlsFrom(options)
	let count = options.grainEstimate
	if (controls.tolerance && options.curvatureRadius && options.sweepAngle) {
		count = Math.max(
			count,
			toleranceSegmentCount(options.curvatureRadius, options.sweepAngle, controls.tolerance)
		)
	}
	if (controls.angleTolerance && options.sweepAngle) {
		const turnFactor =
			options.angleTurnFactor && options.angleTurnFactor > 1 ? options.angleTurnFactor : 1
		count = Math.max(
			count,
			angleSegmentCount(options.sweepAngle * turnFactor, controls.angleTolerance)
		)
	}
	let requiredByMax = 0
	if (controls.maxEdgeLength) {
		const maxRadius = options.maxChordRadius ?? options.curvatureRadius
		if (maxRadius && options.sweepAngle) {
			requiredByMax = maxChordSegmentCount(options.sweepAngle, maxRadius, controls.maxEdgeLength)
		} else if (options.referenceLength && options.referenceLength > 0) {
			requiredByMax = Math.ceil(options.referenceLength / controls.maxEdgeLength)
		}
		if (requiredByMax > count) count = requiredByMax
	}
	// The maximum cap wins any min/max conflict, so it acts as a floor.
	const minFloor = Math.max(structuralMinimum, requiredByMax)
	if (controls.minEdgeLength && options.minChordRadius && options.sweepAngle) {
		count = capByMinChordLength(
			count,
			options.sweepAngle,
			options.minChordRadius,
			controls.minEdgeLength,
			minFloor
		)
	} else {
		count = capByMinEdgeLength(
			count,
			options.referenceLength ?? 0,
			controls.minEdgeLength,
			minFloor
		)
	}
	return Math.max(count, structuralMinimum)
}

/**
 * Geodesic subdivision level from controls (icosahedron edge angle bound).
 *
 * After projection, the longest subdivided edge's central angle exceeds
 * the nominal θ₀/2ⁿ by a factor up to ~1.20 (measured on levels 0–5); the
 * 1.25 safety factor below keeps the actual mesh-edge sagitta/angle
 * within the requested bounds.
 */
export const GEODESIC_EDGE_ANGLE_FACTOR = 1.25

/**
 * Worst-case ratio between the actual longest projected geodesic edge
 * length and the nominal estimate 1.051·R/2ⁿ, measured on levels 0–6
 * (1.000, 1.176, 1.237, 1.253, 1.258, 1.259, 1.259 — converging to ~1.259).
 * The 1.27 factor below keeps actual mesh edges within maxEdgeLength;
 * the nominal estimate alone undershoots (e.g. R=2 at level 3: nominal
 * 0.2628 but actual longest edge ≈ 0.329).
 */
export const GEODESIC_MAX_EDGE_FACTOR = 1.27

export function resolveSubdivisions(options: SubdivisionOptions): number {
	if (options.explicit !== undefined) return options.explicit
	const controls = controlsFrom(options)
	const radius = options.radius
	let level = Math.max(0, options.grainEstimate)
	if (radius > 0 && Number.isFinite(radius)) {
		const worstEdgeAngle = GEODESIC_EDGE_ANGLE_FACTOR * ICOSAHEDRON_EDGE_ANGLE
		if (controls.angleTolerance) {
			const needed = Math.ceil(Math.log2(worstEdgeAngle / controls.angleTolerance))
			if (Number.isFinite(needed)) level = Math.max(level, needed)
		}
		if (controls.tolerance) {
			const cosHalf = Math.min(1, Math.max(-1, 1 - controls.tolerance / radius))
			const theta = Math.min(Math.PI, 2 * Math.acos(cosHalf))
			if (theta > 0) {
				const needed = Math.ceil(Math.log2(worstEdgeAngle / theta))
				if (Number.isFinite(needed)) level = Math.max(level, needed)
			}
		}
		let requiredByMax = 0
		if (controls.maxEdgeLength) {
			// Longest projected edge ≈ factor · 1.051·rMax / 2^n ≤ maxEdgeLength
			// (projection onto the sphere stretches edges beyond the nominal
			// estimate; see GEODESIC_MAX_EDGE_FACTOR). The maximum cap wins
			// any min/max conflict, so record it as a floor applied after the
			// minEdgeLength cap below.
			const needed = Math.ceil(
				Math.log2((GEODESIC_MAX_EDGE_FACTOR * 1.051 * radius) / controls.maxEdgeLength)
			)
			if (Number.isFinite(needed)) requiredByMax = Math.max(0, needed)
			level = Math.max(level, requiredByMax)
		}
		if (controls.minEdgeLength) {
			// Shortest edge length estimate 1.051·rMin / 2^n ≥ minEdgeLength,
			// down to level 0. rMin is the smallest semi-axis for anisotropic
			// radii (scaled edges are at least rMin × the unit edge length).
			const edgeRadius = options.minEdgeRadius ?? radius
			const cap =
				edgeRadius > 0 ? Math.floor(Math.log2((1.051 * edgeRadius) / controls.minEdgeLength)) : 0
			level = Math.min(level, Math.max(0, cap))
			// Prioritise the maximum cap over the minimum conflict.
			if (controls.maxEdgeLength) level = Math.max(level, requiredByMax)
		}
	}
	return Math.max(0, level)
}
