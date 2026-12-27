import {
	computedRegistry,
	createDerivedComputation,
	isComputation,
	isPromiseLike,
	lift,
} from './computed'
import type { Computable, Computed } from './computed/types'
import {
	type FrameOptions,
	type LocalFrameBase,
	type Vec3Input,
	frameBase,
} from './local-coordinate-frames'
export { Contour, Mesh } from './facades'
import {
	bezier as bezierBase,
	bspline as bsplineBase,
	catmullRom as catmullRomBase,
} from './curves'
import {
	box as boxBase,
	capsule3D as capsule3DBase,
	cone as coneBase,
	cylinder as cylinderBase,
	ellipsoid as ellipsoidBase,
	frustum as frustumBase,
	hemisphere as hemisphereBase,
	prism as prismBase,
	pyramid as pyramidBase,
	sphere as sphereBase,
	torus as torusBase,
	tube as tubeBase,
} from './geometries'
import { type PlanarFaceOptions, planarFaceBase } from './planar-face'
import {
	annulus as annulusBase,
	capsule as capsuleBase,
	circle as circleBase,
	ellipse as ellipseBase,
	rect as rectBase,
	regularPolygon as regularPolygonBase,
	ringSector as ringSectorBase,
	roundedRectangle as roundedRectangleBase,
	sector as sectorBase,
	slot as slotBase,
	square as squareBase,
	star as starBase,
} from './shapes'
import { type LoftSection, type LoftSolidOptions, loftSolidBase } from './solid-loft'
import { textContourBase } from './text'
import type { ContourBase, MeshBase } from './types'

export const rect = lift(rectBase, { name: 'rect', previewEligible: true })
export const square = lift(squareBase, { name: 'square', previewEligible: true })
export const ellipse = lift(ellipseBase, { name: 'ellipse', previewEligible: true })
export const circle = lift(circleBase, { name: 'circle', previewEligible: true })
export const annulus = lift(annulusBase, { name: 'annulus', previewEligible: true })
export const sector = lift(sectorBase, { name: 'sector', previewEligible: true })
export const ringSector = lift(ringSectorBase, { name: 'ringSector', previewEligible: true })
export const roundedRectangle = lift(roundedRectangleBase, {
	name: 'roundedRectangle',
	previewEligible: true,
})
export const regularPolygon = lift(regularPolygonBase, {
	name: 'regularPolygon',
	previewEligible: true,
})
export const capsule = lift(capsuleBase, { name: 'capsule', previewEligible: true })
export const slot = lift(slotBase, { name: 'slot', previewEligible: true })
export const star = lift(starBase, { name: 'star', previewEligible: true })
export const textContour = lift(textContourBase, { name: 'textContour', previewEligible: true })
export const bezier = lift(bezierBase, { name: 'bezier', previewEligible: true })
export const catmullRom = lift(catmullRomBase, { name: 'catmullRom', previewEligible: true })
export const bspline = lift(bsplineBase, { name: 'bspline', previewEligible: true })

export const box = lift(boxBase, { name: 'box', previewEligible: true })
export const sphere = lift(sphereBase, { name: 'sphere', previewEligible: true })
export const cylinder = lift(cylinderBase, { name: 'cylinder', previewEligible: true })
export const cone = lift(coneBase, { name: 'cone', previewEligible: true })
export const torus = lift(torusBase, { name: 'torus', previewEligible: true })
export const frustum = lift(frustumBase, { name: 'frustum', previewEligible: true })
export const tube = lift(tubeBase, { name: 'tube', previewEligible: true })
export const ellipsoid = lift(ellipsoidBase, { name: 'ellipsoid', previewEligible: true })
export const prism = lift(prismBase, { name: 'prism', previewEligible: true })
export const pyramid = lift(pyramidBase, { name: 'pyramid', previewEligible: true })
export const capsule3D = lift(capsule3DBase, { name: 'capsule3D', previewEligible: true })
export const hemisphere = lift(hemisphereBase, { name: 'hemisphere', previewEligible: true })
/** `frame({ origin, z, xHint })` options whose fields may themselves be computed. */
export interface ComputableFrameOptions {
	origin?: Computable<Vec3Input>
	z?: Computable<Vec3Input>
	xHint?: Computable<Vec3Input>
}

/**
 * Computed `frame({ origin, z, xHint })`: the options object, or each of
 * its fields, may be computed; they resolve with the same semantics as
 * the concrete `frameBase` form. The returned frame supports the
 * computed `point`/`direction`/`inverse`/`compose`/`mirror`/`place`
 * methods through the LocalFrame facade.
 */
export function frame(
	options: ComputableFrameOptions | Computable<FrameOptions> = {}
): Computed<LocalFrameBase> {
	if (isComputation(options) || isPromiseLike(options)) {
		return computedRegistry.wrap(
			createDerivedComputation(
				[options],
				([resolved]) => {
					return frameBase(resolved as FrameOptions)
				},
				{ previewEligible: true }
			)
		) as Computed<LocalFrameBase>
	}
	const opts = options as ComputableFrameOptions
	if (!opts || typeof opts !== 'object' || Array.isArray(opts))
		throw new Error('frame: options must be an object { origin, z, xHint }')
	return computedRegistry.wrap(
		createDerivedComputation(
			[opts.origin, opts.z, opts.xHint],
			([origin, z, xHint]) => {
				return frameBase({
					...(origin === undefined ? {} : { origin: origin as Vec3Input }),
					...(z === undefined ? {} : { z: z as Vec3Input }),
					...(xHint === undefined ? {} : { xHint: xHint as Vec3Input }),
				})
			},
			{ previewEligible: true }
		)
	) as Computed<LocalFrameBase>
}

/** `planarFace` options whose fields (or whole object) may be computed. */
export interface ComputablePlanarFaceOptions {
	outer: Computable<PlanarFaceOptions['outer']>
	holes?:
		| Computable<NonNullable<PlanarFaceOptions['holes']>>
		| readonly Computable<NonNullable<PlanarFaceOptions['holes']>[number]>[]
	normal?: Computable<Vec3Input>
}

/**
 * Computed `planarFace({ outer, holes, normal })`: the options object, the
 * outer loop, each hole loop, or the normal may be computed; they resolve
 * with the same semantics as concrete `planarFaceBase` inputs.
 */
export function planarFace(
	options: ComputablePlanarFaceOptions | Computable<PlanarFaceOptions>
): Computed<MeshBase> {
	if (isComputation(options) || isPromiseLike(options)) {
		return computedRegistry.wrap(
			createDerivedComputation(
				[options],
				([resolved]) => planarFaceBase(resolved as PlanarFaceOptions),
				{
					previewEligible: true,
				}
			)
		) as Computed<MeshBase>
	}
	const opts = options as ComputablePlanarFaceOptions
	if (!opts || typeof opts !== 'object' || Array.isArray(opts))
		throw new Error('planarFace: options must be an object { outer, holes, normal }')
	const holesIsComputed =
		opts.holes !== undefined && (isComputation(opts.holes) || isPromiseLike(opts.holes))
	// Validate raw holes upfront like the concrete form: a non-array holes
	// value, or a non-array non-computed hole loop, must not be silently
	// dropped. Computed holes/elements resolve later and are validated by
	// planarFaceBase on resolution.
	if (opts.holes !== undefined && !holesIsComputed) {
		if (!Array.isArray(opts.holes)) throw new Error('planarFace: holes must be an array of loops')
		;(opts.holes as readonly unknown[]).forEach((h, i) => {
			if (!Array.isArray(h) && !isComputation(h) && !isPromiseLike(h))
				throw new Error(
					`planarFace: holes must be an array of loops; hole loop ${i + 1} must be an array of 3D points`
				)
		})
	}
	const holeLoops: readonly unknown[] | undefined = Array.isArray(opts.holes)
		? (opts.holes as readonly unknown[])
		: undefined
	const deps: unknown[] = [opts.outer, opts.normal]
	if (holesIsComputed) deps.push(opts.holes)
	else if (holeLoops) deps.push(...holeLoops)
	return computedRegistry.wrap(
		createDerivedComputation(
			deps,
			(resolved) => {
				const outer = resolved[0] as PlanarFaceOptions['outer']
				const normal = resolved[1] as Vec3Input | undefined
				let holes: PlanarFaceOptions['holes']
				if (holesIsComputed) holes = resolved[2] as PlanarFaceOptions['holes']
				else if (holeLoops) holes = resolved.slice(2) as PlanarFaceOptions['holes']
				return planarFaceBase({
					outer,
					...(holes === undefined ? {} : { holes }),
					...(normal === undefined ? {} : { normal }),
				})
			},
			{ previewEligible: true }
		)
	) as Computed<MeshBase>
}

type ComputableLoftSection = Omit<LoftSection, 'contour'> & { contour: Computable<ContourBase> }

/** Computed `loftSolid`: section contours (nested in the section objects) and options may be computed. */
export function loftSolid(
	sections: readonly ComputableLoftSection[],
	options: Computable<LoftSolidOptions> = {}
): Computed<MeshBase> {
	const contours = sections.map((s) => s?.contour)
	return computedRegistry.wrap(
		createDerivedComputation(
			[...contours, options],
			(resolved) => {
				const resolvedOptions = resolved[resolved.length - 1] as LoftSolidOptions
				const resolvedSections = sections.map((s, i) => ({
					...s,
					contour: resolved[i] as ContourBase,
				})) as LoftSection[]
				return loftSolidBase(resolvedSections, resolvedOptions)
			},
			{ previewEligible: true }
		)
	) as Computed<MeshBase>
}
