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
import {
	type GuidedSweepAnchor,
	type GuidedSweepOptions,
	type GuidedSweepProfileStation,
	type GuidedSweepTwistStation,
	guidedSweepBase,
} from './guided-sweep'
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
import {
	type LoftAnchor,
	type LoftHoleInput,
	type LoftSection,
	type LoftSolidOptions,
	loftSolidBase,
} from './solid-loft'
import {
	type SurfaceSewingOptions,
	type SurfaceSewingResult,
	sewSurfacesBase,
} from './surface-sewing'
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

/** `sewSurfaces` options whose fields (or whole object) may be computed. */
export interface ComputableSurfaceSewingOptions {
	tolerance?: Computable<number>
	pairs?: Computable<readonly (readonly [number, number])[]>
	separate?: Computable<readonly (readonly [number, number])[]>
}

/**
 * Computed `sewSurfaces(surfaces, options?)`: the surfaces array (or any
 * element), and the options object or any of its fields, may be computed and
 * resolve with the same semantics as concrete `sewSurfacesBase` inputs.
 */
export function sewSurfaces(
	surfaces: readonly Computable<MeshBase>[] | Computable<readonly MeshBase[]>,
	options: ComputableSurfaceSewingOptions | Computable<SurfaceSewingOptions> = {}
): Computed<SurfaceSewingResult> {
	const deps: unknown[] = []
	const surfacesComputed = isComputableValue(surfaces)
	if (surfacesComputed) {
		deps.push(surfaces)
	} else {
		if (!Array.isArray(surfaces))
			throw new Error('sewSurfaces: surfaces must be an array of meshes')
		if (surfaces.length === 0)
			throw new Error('sewSurfaces: surfaces must be a non-empty array of meshes')
		for (const surface of surfaces) deps.push(surface)
	}
	const surfaceDepsCount = surfacesComputed ? 1 : (surfaces as readonly unknown[]).length
	const optionsComputed = isComputableValue(options)
	if (optionsComputed) {
		deps.push(options)
	} else {
		if (!options || typeof options !== 'object' || Array.isArray(options))
			throw new Error('sewSurfaces: options must be an object')
		const opts = options as ComputableSurfaceSewingOptions
		deps.push(opts.tolerance, opts.pairs, opts.separate)
	}
	return computedRegistry.wrap(
		createDerivedComputation(
			deps,
			(resolved) => {
				const resolvedSurfaces = surfacesComputed
					? (resolved[0] as readonly MeshBase[])
					: (resolved.slice(0, surfaceDepsCount) as readonly MeshBase[])
				let resolvedOptions: SurfaceSewingOptions | undefined
				if (optionsComputed) {
					resolvedOptions = resolved[surfaceDepsCount] as SurfaceSewingOptions | undefined
				} else {
					const opts: SurfaceSewingOptions = {}
					const tolerance = resolved[surfaceDepsCount] as number | undefined
					const pairs = resolved[surfaceDepsCount + 1] as SurfaceSewingOptions['pairs'] | undefined
					const separate = resolved[surfaceDepsCount + 2] as
						| SurfaceSewingOptions['separate']
						| undefined
					if (tolerance !== undefined) opts.tolerance = tolerance
					if (pairs !== undefined) opts.pairs = pairs
					if (separate !== undefined) opts.separate = separate
					resolvedOptions = opts
				}
				return sewSurfacesBase(resolvedSurfaces, resolvedOptions)
			},
			{ previewEligible: true }
		)
	) as Computed<SurfaceSewingResult>
}

/** A hole whose loop (or whole entry) may be computed. */
export interface ComputableLoftHoleInput {
	id: string
	polygon?: Computable<NonNullable<LoftHoleInput['polygon']>>
	contour?: Computable<ContourBase>
	points?: Computable<NonNullable<LoftHoleInput['points']>>
	ring?: Computable<NonNullable<LoftHoleInput['ring']>>
}

export type ComputableLoftSection = Omit<
	LoftSection,
	'contour' | 'origin' | 'xAxis' | 'yAxis' | 'holes' | 'holeIds'
> & {
	contour: Computable<ContourBase>
	origin: Computable<LoftSection['origin']>
	xAxis: Computable<LoftSection['xAxis']>
	yAxis: Computable<LoftSection['yAxis']>
	holes?:
		| Computable<readonly LoftHoleInput[]>
		| readonly (ComputableLoftHoleInput | Computable<LoftHoleInput>)[]
	holeIds?: Computable<readonly string[]> | readonly Computable<string>[]
}

/** `loftSolid` options whose fields may themselves be computed. */
export interface ComputableLoftSolidOptions {
	caps?: Computable<boolean>
	correspondence?: Computable<LoftSolidOptions['correspondence']>
	mode?: Computable<LoftSolidOptions['mode']>
	matching?: Computable<LoftSolidOptions['matching']>
	anchors?: Computable<readonly LoftAnchor[]> | readonly Computable<LoftAnchor>[]
	seamAnchors?: Computable<readonly LoftAnchor[]> | readonly Computable<LoftAnchor>[]
}

const isComputableValue = (v: unknown): boolean => isComputation(v) || isPromiseLike(v)

/**
 * Computed `loftSolid`: the whole options object or any of its fields
 * (`caps`, `correspondence`, `anchors`, …), each section's contour and
 * frame fields, and each section's `holes`/`holeIds` (whole list, single
 * hole, hole loop, or single id) may be computed; they resolve with the
 * same semantics as concrete `loftSolidBase` inputs.
 */
export function loftSolid(
	sections: readonly ComputableLoftSection[],
	options: Computable<LoftSolidOptions> | ComputableLoftSolidOptions = {}
): Computed<MeshBase> {
	if (!Array.isArray(sections))
		throw new Error('loftSolid: sections must be an array of loft sections')
	const optionsIsComputed = isComputableValue(options)
	const optFields = optionsIsComputed ? null : (options as ComputableLoftSolidOptions)

	// Collect dependencies in a fixed traversal order; the resolver below
	// walks the same order with a cursor over the resolved values.
	const deps: unknown[] = []
	const pushValue = (v: unknown) => {
		deps.push(v)
	}
	for (const s of sections) {
		pushValue(s?.contour)
		pushValue(s?.origin)
		pushValue(s?.xAxis)
		pushValue(s?.yAxis)
		const holes = s?.holes
		if (holes !== undefined && !isComputableValue(holes)) {
			if (!Array.isArray(holes))
				throw new Error('loftSolid: section holes must be an array of identified holes')
			for (const hole of holes) {
				if (isComputableValue(hole)) pushValue(hole)
				else if (hole && typeof hole === 'object') {
					const h = hole as ComputableLoftHoleInput
					for (const key of ['polygon', 'contour', 'points', 'ring'] as const)
						if (isComputableValue(h[key])) pushValue(h[key])
				}
			}
		} else if (holes !== undefined) pushValue(holes)
		const holeIds = s?.holeIds
		if (holeIds !== undefined && !isComputableValue(holeIds) && Array.isArray(holeIds)) {
			for (const id of holeIds) if (isComputableValue(id)) pushValue(id)
		} else if (holeIds !== undefined) pushValue(holeIds)
	}
	if (optionsIsComputed) {
		pushValue(options)
	} else if (optFields) {
		for (const key of ['caps', 'correspondence', 'mode', 'matching'] as const)
			if (isComputableValue(optFields[key])) pushValue(optFields[key])
		for (const key of ['anchors', 'seamAnchors'] as const) {
			const v = optFields[key]
			if (v === undefined) continue
			if (isComputableValue(v) || !Array.isArray(v)) pushValue(v)
			else for (const a of v) if (isComputableValue(a)) pushValue(a)
		}
	}

	return computedRegistry.wrap(
		createDerivedComputation(
			deps,
			(resolved) => {
				let cur = 0
				// Contour/frame deps are always pushed; every other dep is
				// pushed only when its raw value is computable.
				const take = (raw: unknown, always = false): unknown =>
					always || isComputableValue(raw) ? resolved[cur++] : raw
				const resolvedSections = sections.map((s) => {
					const contour = take(s?.contour, true) as ContourBase
					const origin = take(s?.origin, true) as LoftSection['origin']
					const xAxis = take(s?.xAxis, true) as LoftSection['xAxis']
					const yAxis = take(s?.yAxis, true) as LoftSection['yAxis']
					let holes: LoftHoleInput[] | undefined
					const rawHoles = s?.holes
					if (rawHoles !== undefined) {
						if (isComputableValue(rawHoles)) {
							holes = take(rawHoles) as LoftHoleInput[]
						} else {
							holes = (rawHoles as readonly unknown[]).map((hole) => {
								if (isComputableValue(hole)) return take(hole) as LoftHoleInput
								const h = hole as ComputableLoftHoleInput
								const out: LoftHoleInput = { id: h.id }
								for (const key of ['polygon', 'contour', 'points', 'ring'] as const) {
									if (h[key] !== undefined) {
										;(out as unknown as Record<string, unknown>)[key] = take(h[key])
									}
								}
								return out
							})
						}
					}
					let holeIds: string[] | undefined
					const rawIds = s?.holeIds
					if (rawIds !== undefined) {
						if (isComputableValue(rawIds) || !Array.isArray(rawIds)) {
							holeIds = take(rawIds) as string[]
						} else {
							holeIds = rawIds.map((id) => take(id) as string)
						}
					}
					return {
						...(s as object),
						contour,
						origin,
						xAxis,
						yAxis,
						...(holes === undefined ? {} : { holes }),
						...(holeIds === undefined ? {} : { holeIds }),
					} as LoftSection
				})
				let resolvedOptions: LoftSolidOptions
				if (optionsIsComputed) {
					resolvedOptions = take(options) as LoftSolidOptions
				} else {
					const opts: LoftSolidOptions = {}
					const o = (optFields ?? {}) as ComputableLoftSolidOptions
					for (const key of ['caps', 'correspondence', 'mode', 'matching'] as const) {
						if (o[key] !== undefined) {
							;(opts as unknown as Record<string, unknown>)[key] = take(o[key])
						}
					}
					for (const key of ['anchors', 'seamAnchors'] as const) {
						const v = o[key]
						if (v === undefined) continue
						if (isComputableValue(v) || !Array.isArray(v)) {
							;(opts as unknown as Record<string, unknown>)[key] = take(v)
						} else {
							;(opts as unknown as Record<string, unknown>)[key] = v.map((a) => take(a))
						}
					}
					resolvedOptions = opts
				}
				return loftSolidBase(resolvedSections, resolvedOptions ?? {})
			},
			{ previewEligible: true }
		)
	) as Computed<MeshBase>
}

/** A profile keyframe whose fields may be computed. */
export interface ComputableGuidedSweepProfileStation {
	at?: Computable<number>
	scale?: Computable<GuidedSweepProfileStation['scale']>
	contour?: Computable<ContourBase>
}

/** A twist keyframe whose fields may be computed. */
export interface ComputableGuidedSweepTwistStation {
	at?: Computable<number>
	angle: Computable<number>
}

/** `guidedSweep` options whose fields or nested entries may be computed. */
export interface ComputableGuidedSweepOptions {
	path: Computable<readonly Vec3Input[]> | readonly Computable<Vec3Input>[]
	profile: Computable<ContourBase>
	closed?: Computable<boolean>
	guideClosed?: Computable<boolean>
	segments?: Computable<number>
	guide?: Computable<readonly Vec3Input[]> | readonly Computable<Vec3Input>[]
	replacementDirection?: Computable<Vec3Input>
	anchor?: Computable<GuidedSweepAnchor>
	profileStations?:
		| Computable<readonly GuidedSweepProfileStation[]>
		| readonly (ComputableGuidedSweepProfileStation | Computable<GuidedSweepProfileStation>)[]
	twist?:
		| Computable<number | readonly GuidedSweepTwistStation[]>
		| readonly (ComputableGuidedSweepTwistStation | Computable<GuidedSweepTwistStation>)[]
	caps?: Computable<boolean>
	xHint?: Computable<Vec3Input>
}

/**
 * Computed `guidedSweep(options)`: the whole options object, path/guide
 * stations, profile, profile/twist keyframes, guide fields and controls may
 * be computed and resolve with the same semantics as `guidedSweepBase`.
 */
export function guidedSweep(
	options: ComputableGuidedSweepOptions | Computable<GuidedSweepOptions>
): Computed<MeshBase> {
	const deps: unknown[] = []
	const push = (value: unknown) => {
		deps.push(value)
	}
	if (isComputableValue(options)) {
		push(options)
		return computedRegistry.wrap(
			createDerivedComputation(
				deps,
				([resolved]) => guidedSweepBase(resolved as GuidedSweepOptions),
				{ previewEligible: true }
			)
		) as Computed<MeshBase>
	}
	if (!options || typeof options !== 'object' || Array.isArray(options))
		throw new Error('guidedSweep: options must be an object')
	const opts = options as ComputableGuidedSweepOptions
	const pathIsArray = !isComputableValue(opts.path) && Array.isArray(opts.path)
	if (pathIsArray) for (const point of opts.path as readonly unknown[]) push(point)
	else push(opts.path)
	const guideIsArray =
		opts.guide !== undefined && !isComputableValue(opts.guide) && Array.isArray(opts.guide)
	if (opts.guide !== undefined) {
		if (guideIsArray) for (const point of opts.guide as readonly unknown[]) push(point)
		else push(opts.guide)
	}
	push(opts.profile)
	push(opts.closed)
	push(opts.guideClosed)
	push(opts.segments)
	push(opts.replacementDirection)
	push(opts.anchor)
	push(opts.caps)
	push(opts.xHint)
	const rawStations = opts.profileStations
	const stationsIsComputed = rawStations !== undefined && isComputableValue(rawStations)
	const stationsIsArray =
		rawStations !== undefined && !stationsIsComputed && Array.isArray(rawStations)
	if (stationsIsComputed) {
		push(rawStations)
	} else if (stationsIsArray) {
		for (const raw of rawStations as readonly unknown[]) {
			if (isComputableValue(raw)) push(raw)
			else if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
				const station = raw as ComputableGuidedSweepProfileStation
				push(station.at)
				push(station.scale)
				push(station.contour)
			} else push(raw)
		}
	} else if (rawStations !== undefined) push(rawStations)
	const rawTwist = opts.twist
	const twistIsComputed = rawTwist !== undefined && isComputableValue(rawTwist)
	const twistIsArray = rawTwist !== undefined && !twistIsComputed && Array.isArray(rawTwist)
	if (twistIsComputed) {
		push(rawTwist)
	} else if (twistIsArray) {
		for (const raw of rawTwist as readonly unknown[]) {
			if (isComputableValue(raw)) push(raw)
			else if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
				const station = raw as ComputableGuidedSweepTwistStation
				push(station.at)
				push(station.angle)
			} else push(raw)
		}
	} else if (rawTwist !== undefined) push(rawTwist)

	return computedRegistry.wrap(
		createDerivedComputation(
			deps,
			(resolved) => {
				let cur = 0
				const take = () => resolved[cur++]
				const path = pathIsArray
					? (opts.path as readonly unknown[]).map(() => take() as Vec3Input)
					: (take() as readonly Vec3Input[])
				let guide: readonly Vec3Input[] | undefined
				if (opts.guide !== undefined) {
					guide = guideIsArray
						? (opts.guide as readonly unknown[]).map(() => take() as Vec3Input)
						: (take() as readonly Vec3Input[])
				}
				const profile = take() as ContourBase
				const closed = take() as boolean | undefined
				const guideClosed = take() as boolean | undefined
				const segments = take() as number | undefined
				const replacementDirection = take() as Vec3Input | undefined
				const anchor = take() as GuidedSweepAnchor | undefined
				const caps = take() as boolean | undefined
				const xHint = take() as Vec3Input | undefined
				let profileStations: GuidedSweepProfileStation[] | undefined
				if (stationsIsComputed) {
					profileStations = take() as GuidedSweepProfileStation[]
				} else if (stationsIsArray) {
					profileStations = (rawStations as readonly unknown[]).map((raw) => {
						if (isComputableValue(raw)) return take() as GuidedSweepProfileStation
						if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
							return {
								...(raw as object),
								at: take() as number | undefined,
								scale: take() as GuidedSweepProfileStation['scale'],
								contour: take() as ContourBase | undefined,
							} as GuidedSweepProfileStation
						}
						return take() as GuidedSweepProfileStation
					})
				} else if (rawStations !== undefined) {
					profileStations = take() as GuidedSweepProfileStation[]
				}
				let twist: GuidedSweepOptions['twist']
				if (twistIsComputed) {
					twist = take() as GuidedSweepOptions['twist']
				} else if (twistIsArray) {
					twist = (rawTwist as readonly unknown[]).map((raw) => {
						if (isComputableValue(raw)) return take() as GuidedSweepTwistStation
						if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
							return {
								...(raw as object),
								at: take() as number | undefined,
								angle: take() as number,
							} as GuidedSweepTwistStation
						}
						return take() as GuidedSweepTwistStation
					})
				} else if (rawTwist !== undefined) {
					twist = take() as GuidedSweepOptions['twist']
				}
				const built: GuidedSweepOptions = { path, profile }
				if (closed !== undefined) built.closed = closed
				if (guideClosed !== undefined) built.guideClosed = guideClosed
				if (segments !== undefined) built.segments = segments
				if (guide !== undefined) built.guide = guide
				if (replacementDirection !== undefined) built.replacementDirection = replacementDirection
				if (anchor !== undefined) built.anchor = anchor
				if (profileStations !== undefined) built.profileStations = profileStations
				if (twist !== undefined) built.twist = twist
				if (caps !== undefined) built.caps = caps
				if (xHint !== undefined) built.xHint = xHint
				return guidedSweepBase(built)
			},
			{ previewEligible: true }
		)
	) as Computed<MeshBase>
}
