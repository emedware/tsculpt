import {
	computedRegistry,
	createComputation,
	createDerivedComputation,
	isComputation,
	isPromiseLike,
	lift,
	previewInputKeyCallbacks,
	resolveComputable,
} from './computed'
import type { Computable, Computation, Computed } from './computed/types'
import {
	type ConstraintSolveResult,
	type ConstraintSystemOptions,
	type GeometricConstraint,
	solveConstraintsBase,
} from './geometric-constraints'
import {
	type FrameOptions,
	LocalFrameBase,
	type Vec3Input,
	frameBase,
} from './local-coordinate-frames'
export { Contour, Mesh } from './facades'
import {
	type CurvePoint,
	bezier as bezierBase,
	bspline as bsplineBase,
	catmullRom as catmullRomBase,
} from './curves'
import {
	type BoxSpec,
	type CylinderSpec,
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
import type { NamedCollection } from './named-collections'
import {
	type NurbsCurveOptions,
	type NurbsSurfaceOptions,
	type NurbsSurfaceResult,
	nurbsCurveBase,
	nurbsSurfaceBase,
} from './nurbs'
import { type PlanarFaceOptions, planarFaceBase } from './planar-face'
import {
	type ComputableTargetExtrusionOptions,
	type TargetExtrusionOptions,
	type TargetExtrusionResult,
	extrudeToTargetBase,
} from './target-extrusion'
export type {
	ComputableTargetExtrusionFaceOptions,
	ComputableTargetExtrusionHeightOptions,
	ComputableTargetExtrusionOptions,
	ComputableTargetExtrusionSharedOptions,
} from './target-extrusion'
import {
	type ComputableFeaturePatternMethodOptions,
	type FeaturePatternOptions,
	type FeaturePatternResult,
	featurePatternBase,
} from './feature-patterns'
import {
	type LocalMeshEditCallback,
	type LocalMeshEditDependencies,
	type LocalMeshEditOptions,
	type LocalMeshEditRebuildCallback,
	type LocalMeshEditResult,
	localMeshEditBase,
} from './local-mesh-edits'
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
	type SolidDeformationMap,
	type SolidDeformationOptions,
	type SolidDeformationResult,
	deformSolidBase,
} from './solid-deformation'
import {
	type LoftAnchor,
	type LoftHoleInput,
	type LoftHolePayload,
	type LoftHolesInput,
	type LoftLoopInput,
	type LoftLoopPayload,
	type LoftLoopRole,
	type LoftLoopsInput,
	type LoftSection,
	type LoftSectionInput,
	type LoftSolidOptions,
	type LoftTopologyEvent,
	type LoftTopologySection,
	loftSolidBase,
} from './solid-loft'
import {
	type SurfacePatchBoundaries,
	type SurfacePatchCurve,
	type SurfacePatchOptions,
	type SurfacePatchResult,
	type SurfacePatchSegments,
	type SurfacePatchTangent,
	type SurfacePatchTangents,
	surfacePatchBase,
} from './surface-patches'
import {
	type SurfaceSewingOptions,
	type SurfaceSewingResult,
	sewSurfacesBase,
} from './surface-sewing'
import { textContourBase } from './text'
import {
	type ComputableWallDraftOptions,
	type WallDraftOptions,
	type WallDraftResult,
	draftMesh,
} from './wall-draft'
export type { ComputableWallDraftOptions } from './wall-draft'
import type { AMesh, ContourBase, MeshBase, Vector3 } from './types'
import { Mesh as ConcreteMesh } from './types/mesh'

/**
 * Combine composed meshes into one preview mesh by concatenating their
 * closed shells without a boolean operation. Intended for assemblies whose
 * members remain independently printable; geometry stays exact.
 */
export function combine(...meshes: Computable<AMesh>[]): Computed<AMesh> {
	if (meshes.length === 0) throw new Error('combine: at least one mesh is required')
	return computedRegistry.wrap(
		createDerivedComputation(meshes, (resolved) => {
			const concrete = resolved.map((mesh) => mesh as AMesh)
			if (concrete.length === 1) return concrete[0]!
			const vectors = concrete.flatMap((mesh) => mesh.vectors)
			const faces: [number, number, number][] = []
			let offset = 0
			for (const mesh of concrete) {
				for (const face of mesh.faces)
					faces.push([face[0] + offset, face[1] + offset, face[2] + offset])
				offset += mesh.vectors.length
			}
			return ConcreteMesh.preservingTopology(faces, vectors)
		})
	)
}

/**
 * Observe resolved meshes of composed geometry without leaving the composable
 * graph. The callback receives concrete meshes at evaluation time (for public
 * analysis or reporting) and the first geometry is returned unchanged.
 */
export function inspect(
	geometries: readonly Computable<AMesh>[],
	observe: (meshes: readonly AMesh[]) => void | Promise<void>
): Computed<AMesh> {
	if (geometries.length === 0) throw new Error('inspect: at least one geometry is required')
	return computedRegistry.wrap(
		createDerivedComputation(geometries, async (resolved) => {
			const meshes = resolved.map((mesh) => mesh as AMesh)
			await observe(meshes)
			return meshes[0]!
		})
	)
}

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

export interface ComputableNurbsCurveOptions {
	degree?: Computable<number>
	knots?: Computable<readonly number[]>
	weights?: Computable<readonly number[]>
	segments?: Computable<number>
}

export type ComputableNurbsCurveControls =
	| readonly CurvePoint[]
	| Computable<readonly CurvePoint[]>
	| readonly (CurvePoint | Computable<CurvePoint>)[]

/**
 * Computed `nurbsCurve(controls, options?)`: the control list and option
 * fields may be computed and resolve to the same 2D contour as `nurbsCurveBase`.
 */
export function nurbsCurve(
	controls: ComputableNurbsCurveControls,
	options: ComputableNurbsCurveOptions | Computable<NurbsCurveOptions> = {}
): Computed<ContourBase> {
	const deps: unknown[] = []
	const seen = new Set<unknown>()
	const add = (value: unknown) => {
		if (seen.has(value)) return
		seen.add(value)
		deps.push(value)
	}
	add(controls)
	add(options)
	if (isComputableValue(options)) {
		// The whole options object resolves as one dependency.
	} else if (options && typeof options === 'object' && !Array.isArray(options)) {
		for (const value of Object.values(options as Record<string, unknown>)) add(value)
	} else {
		add(options)
	}
	collectFeaturePatternComputables(controls, deps, seen)
	collectFeaturePatternComputables(options, deps, seen)
	return computedRegistry.wrap(
		createDerivedComputation(
			deps,
			(resolved) => {
				const resolvedByDep = new Map<unknown, unknown>()
				for (let index = 0; index < deps.length; index++)
					resolvedByDep.set(deps[index], resolved[index])
				const resolvedControls = resolveFeaturePatternValues(
					controls,
					resolvedByDep
				) as CurvePoint[]
				const resolvedOptions = resolveFeaturePatternValues(
					options,
					resolvedByDep
				) as NurbsCurveOptions
				return nurbsCurveBase(resolvedControls, resolvedOptions)
			},
			{ previewEligible: true }
		)
	) as Computed<ContourBase>
}

export interface ComputableNurbsSurfaceOptions {
	controls: NurbsSurfaceOptions['controls'] | Computable<NurbsSurfaceOptions['controls']>
	degreeU?: Computable<number> | number
	degreeV?: Computable<number> | number
	degree?: Computable<NurbsSurfaceOptions['degree']> | NurbsSurfaceOptions['degree']
	knotsU?: Computable<readonly number[]> | readonly number[]
	knotsV?: Computable<readonly number[]> | readonly number[]
	knots?: Computable<NurbsSurfaceOptions['knots']> | NurbsSurfaceOptions['knots']
	weights?: Computable<NurbsSurfaceOptions['weights']> | NurbsSurfaceOptions['weights']
	segments?:
		| Computable<number | { u?: number; v?: number }>
		| number
		| { u?: Computable<number> | number; v?: Computable<number> | number }
	segmentsU?: Computable<number> | number
	segmentsV?: Computable<number> | number
}

/**
 * Computed `nurbsSurface(options)`: the control net, degrees, knots,
 * weights and segmentation may be computed and resolve to the same sampled
 * mesh and report as `nurbsSurfaceBase`.
 */
export function nurbsSurface(
	options: ComputableNurbsSurfaceOptions | Computable<NurbsSurfaceOptions>
): Computed<NurbsSurfaceResult> {
	const deps: unknown[] = [options]
	const seen = new Set<unknown>([options])
	if (!isComputableValue(options)) {
		if (!options || typeof options !== 'object' || Array.isArray(options))
			throw new Error('nurbsSurface: options must be an object')
		for (const value of Object.values(options as unknown as Record<string, unknown>)) {
			if (seen.has(value)) continue
			seen.add(value)
			deps.push(value)
		}
		collectFeaturePatternComputables(options, deps, seen)
	}
	return computedRegistry.wrap(
		createDerivedComputation(
			deps,
			(resolved) => {
				const resolvedByDep = new Map<unknown, unknown>()
				for (let index = 0; index < deps.length; index++)
					resolvedByDep.set(deps[index], resolved[index])
				const built = resolveFeaturePatternValues(options, resolvedByDep) as NurbsSurfaceOptions
				return nurbsSurfaceBase(built)
			},
			{ previewEligible: true }
		)
	) as Computed<NurbsSurfaceResult>
}

function liveOptionFingerprint(
	getField: (key: string) => unknown,
	keys: readonly string[],
	knownTokens: ReadonlyMap<unknown, number>
): Record<string, unknown> {
	const live: Record<string, unknown> = {}
	let unknownComputationToken = 0
	for (const key of keys) {
		Object.defineProperty(live, key, {
			enumerable: true,
			configurable: true,
			get: () => {
				const value = getField(key)
				if (!isComputableValue(value)) return value
				const known = knownTokens.get(value)
				if (known !== undefined) {
					// Stable identity token distinct from concrete `undefined` and
					// from other computations; dependency versions track this value.
					return { __computedOption: known }
				}
				// An unknown computation (for example a plain field mutated to a
				// computed value after construction) has no registered dependency
				// yet, so defeat reuse to rerun and resolve its current value.
				return { __unknownComputedOption: ++unknownComputationToken }
			},
		})
	}
	return live
}

function createLiveOptionComputation<T>(
	fieldKeys: readonly string[],
	getField: (key: string) => unknown,
	build: (fields: Record<string, unknown>) => T
): Computed<T> {
	const knownDeps: unknown[] = []
	for (const key of fieldKeys) {
		const value = getField(key)
		if (isComputableValue(value) && !knownDeps.includes(value)) knownDeps.push(value)
	}
	const knownTokens = new Map(knownDeps.map((value, index) => [value, index + 1]))
	const live = liveOptionFingerprint(getField, fieldKeys, knownTokens)
	// Keep construction-time computations subscribed for invalidation, but read
	// and resolve the fields currently on the options object on every run. The
	// fixed dependency list is never resolved as inputs, so a replaced promise
	// or computation cannot stall or fail evaluation after the field changes.
	const dependencies: unknown[] = [live, ...knownDeps]
	return computedRegistry.wrap(
		createComputation(
			async () => {
				const current: Record<string, unknown> = {}
				for (const key of fieldKeys) current[key] = getField(key)
				const pendingByValue = new Map<unknown, Promise<unknown>>()
				const fields: Record<string, unknown> = {}
				for (const key of fieldKeys) {
					const value = current[key]
					if (!isComputableValue(value)) {
						fields[key] = value
						continue
					}
					let pending = pendingByValue.get(value)
					if (!pending) {
						pending = Promise.resolve(resolveComputable(value as Computable<unknown>))
						pendingByValue.set(value, pending)
					}
					fields[key] = await pending
				}
				return build(fields)
			},
			dependencies,
			{
				previewEligible: true,
				...previewInputKeyCallbacks([live]),
			}
		) as Computation<Awaited<T>>
	) as unknown as Computed<T>
}

/** `box` options whose fields (or whole spec/tuple) may be computed. */
export interface ComputableBoxOptions {
	radius?: Computable<number | Vector3>
	center?: Computable<Vector3>
}

export type ComputableBoxSpec =
	| Computable<BoxSpec>
	| ComputableBoxOptions
	| readonly [Computable<Vector3>, Computable<Vector3>]

/**
 * Computed `box(spec)`: the spec object, tuple corners or any individual
 * `radius`/`center` field may be computed and resolve with the same sampling
 * and semantics as `boxBase`.
 */
export function box(spec: ComputableBoxSpec = {}): Computed<MeshBase> {
	if (isComputableValue(spec)) {
		return computedRegistry.wrap(
			createDerivedComputation([spec], ([resolved]) => boxBase(resolved as BoxSpec), {
				previewEligible: true,
			})
		) as unknown as Computed<MeshBase>
	}
	if (!spec || typeof spec !== 'object') {
		throw new Error('box: spec must be an options object or [min, max] tuple')
	}
	const isTuple = Array.isArray(spec) && spec.length === 2
	const fieldKeys = isTuple ? ['0', '1'] : ['radius', 'center']
	const getField = (key: string) => (spec as Record<string, unknown>)[key]
	return createLiveOptionComputation<MeshBase>(fieldKeys, getField, (fields) =>
		boxBase(
			(isTuple
				? [fields['0'], fields['1']]
				: { radius: fields.radius, center: fields.center }) as BoxSpec
		)
	) as unknown as Computed<MeshBase>
}

export const sphere = lift(sphereBase, { name: 'sphere', previewEligible: true })
/** `cylinder` options whose fields (or whole spec) may be computed. */
export interface ComputableCylinderOptions {
	radius?: Computable<number | Vector3>
	height?: Computable<number>
	center?: Computable<Vector3>
	segments?: Computable<number>
}

export type ComputableCylinderSpec = Computable<CylinderSpec> | ComputableCylinderOptions

/**
 * Computed `cylinder(spec)`: the spec object or any field may be computed and
 * resolves with the same sampling and semantics as `cylinderBase`.
 */
export function cylinder(spec: ComputableCylinderSpec = {}): Computed<MeshBase> {
	if (isComputableValue(spec)) {
		return computedRegistry.wrap(
			createDerivedComputation([spec], ([resolved]) => cylinderBase(resolved as CylinderSpec), {
				previewEligible: true,
			})
		) as unknown as Computed<MeshBase>
	}
	if (!spec || typeof spec !== 'object') {
		throw new Error('cylinder: spec must be an options object')
	}
	const fieldKeys = ['radius', 'height', 'center', 'segments']
	const getField = (key: string) => (spec as Record<string, unknown>)[key]
	return createLiveOptionComputation<MeshBase>(fieldKeys, getField, (fields) =>
		cylinderBase({
			radius: fields.radius,
			height: fields.height,
			center: fields.center,
			segments: fields.segments,
		} as CylinderSpec)
	) as unknown as Computed<MeshBase>
}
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

/** `surfacePatch` tangent whose fields may be computed. */
export interface ComputableSurfacePatchTangent {
	surface?: Computable<MeshBase>
	neighbor?: Computable<MeshBase>
	direction?:
		| Computable<SurfacePatchTangent['direction']>
		| readonly (Computable<Vec3Input> | Vec3Input)[]
	angleTolerance?: Computable<number>
}

export type ComputableSurfacePatchTangentEntry =
	| ComputableSurfacePatchTangent
	| Computable<SurfacePatchTangent>
	| undefined

export type ComputableSurfacePatchTangents =
	| Computable<SurfacePatchTangents>
	| Partial<
			Record<
				'bottom' | 'right' | 'top' | 'left' | 'first' | 'second' | 'start' | 'end',
				ComputableSurfacePatchTangentEntry
			>
	  >
	| readonly ComputableSurfacePatchTangentEntry[]

export interface ComputableSurfacePatchSegments {
	u?: Computable<number>
	v?: Computable<number>
}

export type ComputableSurfacePatchBoundaries =
	| Computable<SurfacePatchBoundaries>
	| readonly (Computable<SurfacePatchCurve> | SurfacePatchCurve)[]
	| {
			bottom: Computable<SurfacePatchCurve> | SurfacePatchCurve
			right: Computable<SurfacePatchCurve> | SurfacePatchCurve
			top: Computable<SurfacePatchCurve> | SurfacePatchCurve
			left: Computable<SurfacePatchCurve> | SurfacePatchCurve
	  }
	| {
			first: Computable<SurfacePatchCurve> | SurfacePatchCurve
			second: Computable<SurfacePatchCurve> | SurfacePatchCurve
	  }

export type ComputableSurfacePatchCurve = Computable<SurfacePatchCurve> | SurfacePatchCurve

/** `surfacePatch` options whose fields (or whole object) may be computed. */
export interface ComputableSurfacePatchOptions {
	boundaries?: ComputableSurfacePatchBoundaries
	curves?: ComputableSurfacePatchBoundaries
	bottom?: ComputableSurfacePatchCurve
	right?: ComputableSurfacePatchCurve
	top?: ComputableSurfacePatchCurve
	left?: ComputableSurfacePatchCurve
	first?: ComputableSurfacePatchCurve
	second?: ComputableSurfacePatchCurve
	tolerance?: Computable<number>
	angleTolerance?: Computable<number>
	segments?: Computable<number | SurfacePatchSegments> | ComputableSurfacePatchSegments
	tangents?: ComputableSurfacePatchTangents
	flip?: Computable<boolean>
}

export type ComputableRuledSurfaceOptions = Omit<
	ComputableSurfacePatchOptions,
	'boundaries' | 'curves' | 'bottom' | 'right' | 'top' | 'left' | 'first' | 'second'
>

type PatchBoundaryPlan =
	| { kind: 'computed' }
	| { kind: 'array'; raw: readonly unknown[] }
	| { kind: 'object'; keys: string[] }
	| { kind: 'plain' }

function planPatchBoundaries(raw: unknown, deps: unknown[]): PatchBoundaryPlan {
	if (isComputableValue(raw)) {
		deps.push(raw)
		return { kind: 'computed' }
	}
	if (Array.isArray(raw)) {
		for (const entry of raw) deps.push(entry)
		return { kind: 'array', raw }
	}
	if (raw && typeof raw === 'object') {
		const obj = raw as Record<string, unknown>
		const keys = Object.keys(obj)
		for (const key of keys) deps.push(obj[key])
		return { kind: 'object', keys }
	}
	deps.push(raw)
	return { kind: 'plain' }
}

function resolvePatchBoundaries(
	plan: PatchBoundaryPlan,
	take: () => unknown
): SurfacePatchBoundaries | undefined {
	switch (plan.kind) {
		case 'computed':
			return take() as SurfacePatchBoundaries | undefined
		case 'array':
			return plan.raw.map(() => take()) as SurfacePatchBoundaries
		case 'object': {
			const out: Record<string, unknown> = {}
			for (const key of plan.keys) out[key] = take()
			return out as unknown as SurfacePatchBoundaries
		}
		default:
			return take() as SurfacePatchBoundaries | undefined
	}
}

type PatchSegmentsPlan =
	| { kind: 'none' }
	| { kind: 'computed' }
	| { kind: 'plain' }
	| { kind: 'object'; raw: Record<string, unknown> }

function planPatchSegments(raw: unknown, deps: unknown[]): PatchSegmentsPlan {
	if (raw === undefined) return { kind: 'none' }
	if (isComputableValue(raw)) {
		deps.push(raw)
		return { kind: 'computed' }
	}
	if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
		const obj = raw as Record<string, unknown>
		deps.push(obj.u)
		deps.push(obj.v)
		return { kind: 'object', raw: obj }
	}
	deps.push(raw)
	return { kind: 'plain' }
}

function resolvePatchSegments(
	plan: PatchSegmentsPlan,
	take: () => unknown
): number | SurfacePatchSegments | undefined {
	switch (plan.kind) {
		case 'none':
			return undefined
		case 'computed':
		case 'plain':
			return take() as number | SurfacePatchSegments | undefined
		case 'object': {
			const out = { ...plan.raw } as Record<string, unknown>
			const u = take()
			const v = take()
			out.u = u === undefined ? undefined : u
			out.v = v === undefined ? undefined : v
			return out as SurfacePatchSegments
		}
	}
}

type PatchTangentEntryPlan =
	| { kind: 'undefined' }
	| { kind: 'computed' }
	| { kind: 'plain' }
	| {
			kind: 'object'
			raw: Record<string, unknown>
			directionKind: 'computed' | 'array' | 'plain'
			directionArrayRaw?: readonly unknown[]
	  }

type PatchTangentsPlan =
	| { kind: 'none' }
	| { kind: 'computed' }
	| { kind: 'plain' }
	| { kind: 'array'; entries: PatchTangentEntryPlan[] }
	| { kind: 'object'; keys: string[]; entries: PatchTangentEntryPlan[] }

function planPatchTangentEntry(raw: unknown, deps: unknown[]): PatchTangentEntryPlan {
	if (raw === undefined) return { kind: 'undefined' }
	if (isComputableValue(raw)) {
		deps.push(raw)
		return { kind: 'computed' }
	}
	if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
		const obj = raw as Record<string, unknown>
		deps.push(obj.surface)
		deps.push(obj.neighbor)
		const direction = obj.direction
		let directionKind: 'computed' | 'array' | 'plain' = 'plain'
		let directionArrayRaw: readonly unknown[] | undefined
		if (direction !== undefined && isComputableValue(direction)) {
			deps.push(direction)
			directionKind = 'computed'
		} else if (
			Array.isArray(direction) &&
			!(direction.length === 3 && direction.every((c) => typeof c === 'number')) &&
			direction.some(isComputableValue)
		) {
			for (const component of direction) deps.push(component)
			directionKind = 'array'
			directionArrayRaw = direction
		} else {
			deps.push(direction)
		}
		deps.push(obj.angleTolerance)
		return { kind: 'object', raw: obj, directionKind, directionArrayRaw }
	}
	deps.push(raw)
	return { kind: 'plain' }
}

function resolvePatchTangentEntry(
	plan: PatchTangentEntryPlan,
	take: () => unknown
): SurfacePatchTangent | undefined {
	switch (plan.kind) {
		case 'undefined':
			return undefined
		case 'computed':
		case 'plain':
			return take() as SurfacePatchTangent | undefined
		case 'object': {
			const surface = take() as MeshBase | undefined
			const neighbor = take() as MeshBase | undefined
			let direction: unknown
			if (plan.directionKind === 'computed') direction = take()
			else if (plan.directionKind === 'array') direction = plan.directionArrayRaw!.map(() => take())
			else direction = take()
			const angleTolerance = take() as number | undefined
			const out = { ...plan.raw } as Record<string, unknown>
			out.surface = surface === undefined ? undefined : surface
			out.neighbor = neighbor === undefined ? undefined : neighbor
			out.direction = direction === undefined ? undefined : direction
			out.angleTolerance = angleTolerance === undefined ? undefined : angleTolerance
			return out as SurfacePatchTangent
		}
	}
}

function planPatchTangents(raw: unknown, deps: unknown[]): PatchTangentsPlan {
	if (raw === undefined) return { kind: 'none' }
	if (isComputableValue(raw)) {
		deps.push(raw)
		return { kind: 'computed' }
	}
	if (Array.isArray(raw)) {
		return { kind: 'array', entries: raw.map((entry) => planPatchTangentEntry(entry, deps)) }
	}
	if (raw && typeof raw === 'object') {
		const obj = raw as Record<string, unknown>
		const keys = Object.keys(obj)
		return {
			kind: 'object',
			keys,
			entries: keys.map((key) => planPatchTangentEntry(obj[key], deps)),
		}
	}
	deps.push(raw)
	return { kind: 'plain' }
}

function resolvePatchTangents(plan: PatchTangentsPlan, take: () => unknown): unknown {
	switch (plan.kind) {
		case 'none':
			return undefined
		case 'computed':
		case 'plain':
			return take()
		case 'array':
			return plan.entries.map((entry) => resolvePatchTangentEntry(entry, take))
		case 'object': {
			const out: Record<string, unknown> = {}
			for (let i = 0; i < plan.keys.length; i++)
				out[plan.keys[i]] = resolvePatchTangentEntry(plan.entries[i], take)
			return out
		}
	}
}

/**
 * Computed `surfacePatch(options)`: build a ruled patch from two paired chains or
 * a transfinite/Coons boundary patch from four curves with locked shared samples
 * and optional tangent continuity to adjacent surfaces.
 */
export function surfacePatch(
	options: ComputableSurfacePatchOptions | Computable<SurfacePatchOptions>
): Computed<SurfacePatchResult> {
	if (isComputableValue(options)) {
		return computedRegistry.wrap(
			createDerivedComputation(
				[options],
				([resolved]) => surfacePatchBase(resolved as SurfacePatchOptions),
				{ previewEligible: true }
			)
		) as Computed<SurfacePatchResult>
	}
	if (!options || typeof options !== 'object' || Array.isArray(options))
		throw new Error('surfacePatch: options must be an object')
	const opts = options as ComputableSurfacePatchOptions
	const deps: unknown[] = []
	const boundaryKey =
		opts.boundaries !== undefined ? 'boundaries' : opts.curves !== undefined ? 'curves' : undefined
	const boundaryPlan = boundaryKey
		? planPatchBoundaries((opts as unknown as Record<string, unknown>)[boundaryKey], deps)
		: undefined
	const sideKeys = ['bottom', 'right', 'top', 'left', 'first', 'second'] as const
	for (const key of sideKeys) deps.push(opts[key])
	deps.push(opts.tolerance)
	deps.push(opts.angleTolerance)
	const segmentsPlan = planPatchSegments(opts.segments, deps)
	const tangentsPlan = planPatchTangents(opts.tangents, deps)
	deps.push(opts.flip)
	return computedRegistry.wrap(
		createDerivedComputation(
			deps,
			(resolved) => {
				let cursor = 0
				const take = () => resolved[cursor++]
				const built: SurfacePatchOptions = {}
				if (boundaryKey && boundaryPlan) {
					const boundaries = resolvePatchBoundaries(boundaryPlan, take)
					if (boundaries !== undefined)
						(built as unknown as Record<string, unknown>)[boundaryKey] = boundaries
				}
				for (const key of sideKeys) {
					const value = take()
					if (value !== undefined) (built as unknown as Record<string, unknown>)[key] = value
				}
				const tolerance = take()
				if (tolerance !== undefined) built.tolerance = tolerance as number
				const angleTolerance = take()
				if (angleTolerance !== undefined) built.angleTolerance = angleTolerance as number
				const segments = resolvePatchSegments(segmentsPlan, take)
				if (segments !== undefined) built.segments = segments
				const tangents = resolvePatchTangents(tangentsPlan, take)
				if (tangents !== undefined) built.tangents = tangents as SurfacePatchTangents
				const flip = take()
				if (flip !== undefined) built.flip = flip as boolean
				return surfacePatchBase(built)
			},
			{ previewEligible: true }
		)
	) as Computed<SurfacePatchResult>
}

/** Computed ruled surface wrapper; `boundaries` are oriented along the same u direction. */
export function ruledSurface(
	first: Computable<SurfacePatchCurve> | SurfacePatchCurve,
	second: Computable<SurfacePatchCurve> | SurfacePatchCurve,
	options:
		| ComputableRuledSurfaceOptions
		| Computable<
				Omit<
					SurfacePatchOptions,
					'boundaries' | 'curves' | 'bottom' | 'right' | 'top' | 'left' | 'first' | 'second'
				>
		  > = {}
): Computed<SurfacePatchResult> {
	if (isComputableValue(options)) {
		return computedRegistry.wrap(
			createDerivedComputation(
				[first, second, options],
				([resolvedFirst, resolvedSecond, resolvedOptions]) =>
					surfacePatchBase({
						...(resolvedOptions as SurfacePatchOptions),
						boundaries: [resolvedFirst as SurfacePatchCurve, resolvedSecond as SurfacePatchCurve],
					}),
				{ previewEligible: true }
			)
		) as Computed<SurfacePatchResult>
	}
	if (!options || typeof options !== 'object' || Array.isArray(options))
		throw new Error('ruledSurface: options must be an object')
	return surfacePatch({
		...(options as ComputableRuledSurfaceOptions),
		boundaries: [first, second],
	} as ComputableSurfacePatchOptions)
}

/** Alias for {@link surfacePatch} for four-boundary network patches. */
export function boundaryPatch(
	options: ComputableSurfacePatchOptions | Computable<SurfacePatchOptions>
): Computed<SurfacePatchResult> {
	return surfacePatch(options)
}

/** A hole payload whose loop fields may be computed. */
export interface ComputableLoftHolePayload {
	polygon?: Computable<NonNullable<LoftHoleInput['polygon']>>
	contour?: Computable<ContourBase>
	points?: Computable<NonNullable<LoftHoleInput['points']>>
	ring?: Computable<NonNullable<LoftHoleInput['ring']>>
}

/** A hole whose loop (or whole entry) may be computed. */
export interface ComputableLoftHoleInput extends ComputableLoftHolePayload {
	id: string
}

export type ComputableLoftHoleEntry = ComputableLoftHolePayload | Computable<LoftHolePayload>

export type ComputableLoftHoles =
	| Computable<LoftHolesInput>
	| readonly (ComputableLoftHoleInput | Computable<LoftHoleInput>)[]
	| NamedCollection<ComputableLoftHoleEntry>

/** A loop payload whose loop fields may be computed. */
export interface ComputableLoftLoopPayload {
	role?: LoftLoopRole
	parent?: string
	polygon?: Computable<NonNullable<LoftLoopInput['polygon']>>
	contour?: Computable<ContourBase>
	points?: Computable<NonNullable<LoftLoopInput['points']>>
	ring?: Computable<NonNullable<LoftLoopInput['ring']>>
}

/** One explicit loop whose payload fields may be computed. */
export interface ComputableLoftLoopInput extends ComputableLoftLoopPayload {
	id: string
}

export type ComputableLoftLoopEntry = ComputableLoftLoopInput | Computable<LoftLoopInput>

export type ComputableLoftLoops =
	| Computable<LoftLoopsInput>
	| readonly ComputableLoftLoopEntry[]
	| NamedCollection<ComputableLoftLoopPayload | Computable<LoftLoopPayload>>

export type ComputableLoftSection = Omit<
	LoftSection,
	'contour' | 'loopId' | 'origin' | 'xAxis' | 'yAxis' | 'holes' | 'holeIds'
> & {
	contour: Computable<ContourBase>
	loopId?: Computable<string>
	origin: Computable<LoftSection['origin']>
	xAxis: Computable<LoftSection['xAxis']>
	yAxis: Computable<LoftSection['yAxis']>
	holes?: ComputableLoftHoles
	holeIds?: Computable<readonly string[]> | readonly Computable<string>[]
}

/** Explicit-loops section whose loop payloads may be computed. */
export type ComputableLoftTopologySection = Omit<
	LoftTopologySection,
	'contour' | 'loopId' | 'loops' | 'origin' | 'xAxis' | 'yAxis' | 'holes' | 'holeIds'
> & {
	contour?: undefined
	loopId?: Computable<string>
	loops: ComputableLoftLoops
	origin: Computable<LoftTopologySection['origin']>
	xAxis: Computable<LoftTopologySection['xAxis']>
	yAxis: Computable<LoftTopologySection['yAxis']>
	holes?: undefined
	holeIds?: undefined
}

export type ComputableLoftSectionInput = ComputableLoftSection | ComputableLoftTopologySection

/** `loftSolid` options whose fields may themselves be computed. */
export interface ComputableLoftSolidOptions {
	caps?: Computable<boolean>
	correspondence?: Computable<LoftSolidOptions['correspondence']>
	mode?: Computable<LoftSolidOptions['mode']>
	matching?: Computable<LoftSolidOptions['matching']>
	anchors?: Computable<readonly LoftAnchor[]> | readonly Computable<LoftAnchor>[]
	seamAnchors?: Computable<readonly LoftAnchor[]> | readonly Computable<LoftAnchor>[]
	events?:
		| Computable<readonly LoftTopologyEvent[]>
		| readonly (LoftTopologyEvent | Computable<LoftTopologyEvent>)[]
}

const isComputableValue = (v: unknown): boolean => isComputation(v) || isPromiseLike(v)

/**
 * Computed `draftWalls(mesh, options)`: the mesh, the whole options object or
 * any option field (including a computed selection handle or list of handles)
 * may be computed and resolves with the same semantics as `draftMesh`/`draftWallsBase`.
 */
export function draftWalls(
	mesh: Computable<AMesh>,
	options: ComputableWallDraftOptions | Computable<WallDraftOptions>
): Computed<WallDraftResult> {
	if (isComputableValue(options)) {
		return computedRegistry.wrap(
			createDerivedComputation(
				[mesh, options],
				([resolvedMesh, resolvedOptions]) =>
					draftMesh(resolvedMesh as AMesh, resolvedOptions as WallDraftOptions),
				{ previewEligible: true }
			)
		) as Computed<WallDraftResult>
	}
	if (!options || typeof options !== 'object' || Array.isArray(options))
		throw new Error('draftWalls: options must be an object')
	const opts = options as ComputableWallDraftOptions
	const deps: unknown[] = [mesh]
	const selectionKey =
		opts.selection !== undefined ? 'selection' : opts.walls !== undefined ? 'walls' : undefined
	const rawSelection = selectionKey
		? (opts as unknown as Record<string, unknown>)[selectionKey]
		: undefined
	const selectionIsArray = Array.isArray(rawSelection)
	const selectionCount = selectionIsArray ? (rawSelection as readonly unknown[]).length : 1
	if (selectionKey) {
		if (selectionIsArray) for (const entry of rawSelection as readonly unknown[]) deps.push(entry)
		else deps.push(rawSelection)
	}
	deps.push(opts.pull, opts.neutral, opts.angle, opts.tolerance)
	return computedRegistry.wrap(
		createDerivedComputation(
			deps,
			(resolved) => {
				let cursor = 1
				let selection: unknown
				if (selectionKey) {
					selection = selectionIsArray
						? resolved.slice(cursor, cursor + selectionCount)
						: resolved[cursor]
					cursor += selectionCount
				}
				const pull = resolved[cursor++]
				const neutral = resolved[cursor++]
				const angle = resolved[cursor++]
				const tolerance = resolved[cursor++]
				const built: WallDraftOptions = {}
				if (selectionKey && selection !== undefined)
					(built as unknown as Record<string, unknown>)[selectionKey] = selection
				if (pull !== undefined) built.pull = pull as WallDraftOptions['pull']
				if (neutral !== undefined) built.neutral = neutral as WallDraftOptions['neutral']
				if (angle !== undefined) built.angle = angle as number
				if (tolerance !== undefined) built.tolerance = tolerance as number
				return draftMesh(resolved[0] as AMesh, built)
			},
			{ previewEligible: true }
		)
	) as Computed<WallDraftResult>
}

/**
 * Computed `extrudeToTarget(profile, options)`: the profile, the whole options
 * object or any option field may be computed and resolves with the same
 * semantics as `extrudeToTargetBase`. The reference is either a world-Z
 * `height` or one selected planar face with its current `owner`. Negative
 * `offset` stops short of the reference plane, positive extends beyond it.
 */
export function extrudeToTarget(
	profile: Computable<ContourBase>,
	options: ComputableTargetExtrusionOptions | Computable<TargetExtrusionOptions>
): Computed<TargetExtrusionResult> {
	if (isComputableValue(options)) {
		return computedRegistry.wrap(
			createDerivedComputation(
				[profile, options],
				([resolvedProfile, resolvedOptions]) =>
					extrudeToTargetBase(
						resolvedProfile as ContourBase,
						resolvedOptions as TargetExtrusionOptions
					),
				{ previewEligible: true }
			)
		) as Computed<TargetExtrusionResult>
	}
	if (!options || typeof options !== 'object' || Array.isArray(options))
		throw new Error('extrudeToTarget: options must be an object')
	const opts = options as ComputableTargetExtrusionOptions
	const keys = [
		'height',
		'selection',
		'owner',
		'direction',
		'origin',
		'xAxis',
		'yAxis',
		'offset',
		'tolerance',
	] as const
	// Start from the caller's own properties so legacy/unknown reference keys
	// (for example `targets`) reach the same validation as the concrete API.
	const template = options as unknown as Record<string, unknown>
	const deps: unknown[] = [profile]
	for (const key of keys) deps.push(opts[key])
	return computedRegistry.wrap(
		createDerivedComputation<TargetExtrusionResult>(
			deps,
			(resolved) => {
				const built: Record<string, unknown> = { ...template }
				for (let index = 0; index < keys.length; index++) {
					const value = resolved[index + 1]
					if (value !== undefined) built[keys[index]] = value
					else delete built[keys[index]]
				}
				return extrudeToTargetBase(
					resolved[0] as ContourBase,
					built as unknown as TargetExtrusionOptions
				)
			},
			{ previewEligible: true }
		)
	) as Computed<TargetExtrusionResult>
}

/** Alias for {@link extrudeToTarget}. */
export const extrudeToFace = extrudeToTarget

/** Computed `featurePattern` options whose fields (or nested site values) may be computed. */
export interface ComputableFeaturePatternOptions extends ComputableFeaturePatternMethodOptions {
	host: Computable<AMesh>
}

function isOpaqueComputedObject(value: unknown): boolean {
	if (!value || typeof value !== 'object') return false
	if (isComputableValue(value)) return true
	if (value instanceof LocalFrameBase) return true
	if (
		'kind' in (value as object) &&
		'snapshot' in (value as object) &&
		'lineage' in (value as object)
	)
		return true
	const proto = Object.getPrototypeOf(value)
	return proto !== Object.prototype && proto !== null
}

function collectFeaturePatternComputables(
	value: unknown,
	deps: unknown[],
	seen: Set<unknown>
): void {
	if (isComputableValue(value)) {
		if (!seen.has(value)) {
			seen.add(value)
			deps.push(value)
		}
		return
	}
	if (Array.isArray(value)) {
		for (const entry of value) collectFeaturePatternComputables(entry, deps, seen)
		return
	}
	if (isOpaqueComputedObject(value)) return
	if (value && typeof value === 'object') {
		for (const entry of Object.values(value as Record<string, unknown>))
			collectFeaturePatternComputables(entry, deps, seen)
	}
}

function resolveFeaturePatternValues<T>(value: T, resolvedByDep: ReadonlyMap<unknown, unknown>): T {
	if (isComputableValue(value)) return resolvedByDep.get(value) as T
	if (Array.isArray(value))
		return value.map((entry) => resolveFeaturePatternValues(entry, resolvedByDep)) as unknown as T
	if (isOpaqueComputedObject(value)) return value
	if (value && typeof value === 'object') {
		const out: Record<string, unknown> = {}
		for (const [key, entry] of Object.entries(value as Record<string, unknown>))
			out[key] = resolveFeaturePatternValues(entry, resolvedByDep)
		return out as T
	}
	return value
}

/**
 * Computed `featurePattern(options)`: the host mesh, options fields, site
 * sources (frames, curve points/distances or face coordinates) and feature
 * callback/spec may be computed and resolve with the same semantics as
 * concrete `featurePatternBase` inputs. Plain option fields are dependencies,
 * so mutating `sites` or `exclude` between evaluations is observed; reusing
 * one computed value at several sites resolves it once and substitutes it
 * everywhere. The result resolves to `{ mesh?, report }`; unresolved site
 * failures omit `mesh` and name the site.
 */
export function featurePattern(
	options: ComputableFeaturePatternOptions | Computable<FeaturePatternOptions>
): Computed<FeaturePatternResult> {
	if (isComputableValue(options)) {
		return computedRegistry.wrap(
			createDerivedComputation(
				[options],
				([resolved]) => featurePatternBase(resolved as FeaturePatternOptions),
				{ previewEligible: true }
			)
		) as Computed<FeaturePatternResult>
	}
	if (!options || typeof options !== 'object' || Array.isArray(options))
		throw new Error('featurePattern: options must be an object { host, sites, feature }')
	const opts = options as unknown as Record<string, unknown>
	const deps: unknown[] = []
	const seen = new Set<unknown>()
	for (const key of ['host', 'sites', 'ids', 'exclude', 'orientation', 'tolerance', 'feature']) {
		const value = opts[key]
		if (!seen.has(value)) {
			seen.add(value)
			deps.push(value)
		}
	}
	collectFeaturePatternComputables(options, deps, seen)
	return computedRegistry.wrap(
		createDerivedComputation(
			deps,
			(resolved) => {
				const resolvedByDep = new Map<unknown, unknown>()
				for (let index = 0; index < deps.length; index++)
					resolvedByDep.set(deps[index], resolved[index])
				const built = resolveFeaturePatternValues(
					options as unknown as ComputableFeaturePatternOptions,
					resolvedByDep
				)
				return featurePatternBase(built as unknown as FeaturePatternOptions)
			},
			{ previewEligible: true }
		)
	) as Computed<FeaturePatternResult>
}

/** Options for the computed `localMeshEdit` facade, whose fields may be computed. */
export interface ComputableLocalMeshEditOptions {
	host: Computable<AMesh>
	dependencies: Computable<LocalMeshEditDependencies> | LocalMeshEditDependencies
	edit: Computable<LocalMeshEditCallback> | LocalMeshEditCallback
	tolerance?: Computable<number>
	maxExpansion?: Computable<number>
	rebuild?: Computable<LocalMeshEditRebuildCallback> | LocalMeshEditRebuildCallback
	validate?: Computable<boolean>
}

/**
 * Computed `localMeshEdit(options)`: resolves the host, dependency face
 * selections/indices/predicate, tolerance/expansion options and callbacks
 * with the same semantics as `localMeshEditBase`. Only the dirty region and
 * any required adjacency expansion are replaced; untouched faces, locked
 * boundary samples and persistent selections survive.
 */
export function localMeshEdit(
	options: ComputableLocalMeshEditOptions | Computable<LocalMeshEditOptions>
): Computed<LocalMeshEditResult> {
	if (isComputableValue(options)) {
		return computedRegistry.wrap(
			createDerivedComputation(
				[options],
				([resolved]) => localMeshEditBase(resolved as LocalMeshEditOptions),
				{ previewEligible: true }
			)
		) as Computed<LocalMeshEditResult>
	}
	if (!options || typeof options !== 'object' || Array.isArray(options))
		throw new Error('localMeshEdit: options must be an object { host, dependencies, edit }')
	const opts = options as unknown as Record<string, unknown>
	const deps: unknown[] = []
	const seen = new Set<unknown>()
	for (const key of [
		'host',
		'dependencies',
		'edit',
		'tolerance',
		'maxExpansion',
		'rebuild',
		'validate',
	]) {
		const value = opts[key]
		if (!seen.has(value)) {
			seen.add(value)
			deps.push(value)
		}
	}
	collectFeaturePatternComputables(options, deps, seen)
	return computedRegistry.wrap(
		createDerivedComputation(
			deps,
			(resolved) => {
				const resolvedByDep = new Map<unknown, unknown>()
				for (let index = 0; index < deps.length; index++)
					resolvedByDep.set(deps[index], resolved[index])
				const built = resolveFeaturePatternValues(
					options as unknown as ComputableLocalMeshEditOptions,
					resolvedByDep
				)
				return localMeshEditBase(built as unknown as LocalMeshEditOptions)
			},
			{ previewEligible: true }
		)
	) as Computed<LocalMeshEditResult>
}

/** Options for the computed `deformSolid` facade, whose fields may be computed. */
export interface ComputableSolidDeformationOptions {
	frame?: Computable<FrameOptions | LocalFrameBase> | FrameOptions | LocalFrameBase
	from?: Computable<number>
	to?: Computable<number>
	interval?: Computable<readonly [number, number]>
	bendRadius?: Computable<number>
	bend?: Computable<number>
	twistAngle?: Computable<number>
	twist?: Computable<number>
	map?: Computable<SolidDeformationMap> | SolidDeformationMap
	maxEdgeLength?: Computable<number>
	segments?: Computable<number>
	tolerance?: Computable<number>
	validate?: Computable<boolean>
}

/**
 * Computed `deformSolid(mesh, options?)`: the mesh, the options object or any
 * option field (including a computed frame, bend radius, twist angle or map)
 * may be computed and resolves with the same semantics as `deformSolidBase`.
 */
export function deformSolid(
	mesh: Computable<AMesh>,
	options: ComputableSolidDeformationOptions | Computable<SolidDeformationOptions> = {}
): Computed<SolidDeformationResult> {
	if (isComputableValue(options)) {
		return computedRegistry.wrap(
			createDerivedComputation(
				[mesh, options],
				([resolvedMesh, resolvedOptions]) =>
					deformSolidBase(resolvedMesh as AMesh, resolvedOptions as SolidDeformationOptions),
				{ previewEligible: true }
			)
		) as Computed<SolidDeformationResult>
	}
	if (!options || typeof options !== 'object' || Array.isArray(options))
		throw new Error('deformSolid: options must be an object')
	// Track plain option fields through live getters so mutating the captured
	// options object (scalars, arrays or nested frame objects) between
	// evaluations changes the dependency fingerprint and forces recomputation.
	// Computed fields are tracked separately below; returning undefined for them
	// here keeps the opaque Computed value from defeating preview reuse.
	const liveOptions: Record<string, unknown> = {}
	for (const key of [
		'frame',
		'from',
		'to',
		'interval',
		'bendRadius',
		'bend',
		'twistAngle',
		'twist',
		'map',
		'maxEdgeLength',
		'segments',
		'tolerance',
		'validate',
	]) {
		Object.defineProperty(liveOptions, key, {
			enumerable: true,
			configurable: true,
			get: () => {
				const value = (options as Record<string, unknown>)[key]
				return isComputableValue(value) ? undefined : value
			},
		})
	}
	const deps: unknown[] = [mesh, liveOptions]
	const seen = new Set<unknown>([mesh, liveOptions])
	collectFeaturePatternComputables(options, deps, seen)
	return computedRegistry.wrap(
		createDerivedComputation(
			deps,
			(resolved) => {
				const resolvedByDep = new Map<unknown, unknown>()
				for (let index = 0; index < deps.length; index++)
					resolvedByDep.set(deps[index], resolved[index])
				const built = resolveFeaturePatternValues(
					options as unknown as ComputableSolidDeformationOptions,
					resolvedByDep
				)
				return deformSolidBase(resolved[0] as AMesh, built as SolidDeformationOptions)
			},
			{ previewEligible: true }
		)
	) as Computed<SolidDeformationResult>
}

/** Alias for {@link deformSolid}. */
export const deform = deformSolid

/** Options for the computed `solveConstraints` facade, whose fields may be computed. */
export interface ComputableGeometricConstraintOptions {
	variables:
		| Computable<Readonly<Record<string, number | readonly number[]>>>
		| Readonly<Record<string, Computable<number | readonly number[]> | number | readonly number[]>>
	constraints:
		| Computable<readonly GeometricConstraint[]>
		| readonly (GeometricConstraint | Computable<GeometricConstraint>)[]
	tolerance?: Computable<number>
	angleTolerance?: Computable<number>
	maxIterations?: Computable<number>
	stepTolerance?: Computable<number>
	rankTolerance?: Computable<number>
	diagnostics?: Computable<ConstraintSystemOptions['diagnostics']>
}

/**
 * Computed `solveConstraints(options)`: variables, constraints or option fields
 * may be computed and resolve to the same deterministic solve result as
 * `ConstraintSystemBase`. Plain option mutations are observed between
 * evaluations. This pure facade starts from the supplied variable values;
 * use `createConstraintSystem` when the last valid solution must survive
 * conflicting edits across calls.
 */
export function solveConstraints(
	options: ComputableGeometricConstraintOptions | Computable<ConstraintSystemOptions>
): Computed<ConstraintSolveResult> {
	if (isComputableValue(options)) {
		return computedRegistry.wrap(
			createDerivedComputation(
				[options],
				([resolved]) => solveConstraintsBase(resolved as ConstraintSystemOptions),
				{ previewEligible: true }
			)
		) as Computed<ConstraintSolveResult>
	}
	if (!options || typeof options !== 'object' || Array.isArray(options))
		throw new Error('solveConstraints: options must be an object')
	const liveOptions: Record<string, unknown> = {}
	for (const key of [
		'variables',
		'constraints',
		'tolerance',
		'angleTolerance',
		'maxIterations',
		'stepTolerance',
		'rankTolerance',
		'diagnostics',
	]) {
		Object.defineProperty(liveOptions, key, {
			enumerable: true,
			configurable: true,
			get: () => {
				const value = (options as unknown as Record<string, unknown>)[key]
				return isComputableValue(value) ? undefined : value
			},
		})
	}
	const deps: unknown[] = [liveOptions]
	const seen = new Set<unknown>([liveOptions])
	collectFeaturePatternComputables(options, deps, seen)
	return computedRegistry.wrap(
		createDerivedComputation(
			deps,
			(resolved) => {
				const resolvedByDep = new Map<unknown, unknown>()
				for (let index = 0; index < deps.length; index++)
					resolvedByDep.set(deps[index], resolved[index])
				const built = resolveFeaturePatternValues(
					options as unknown as ComputableGeometricConstraintOptions,
					resolvedByDep
				)
				return solveConstraintsBase(built as unknown as ConstraintSystemOptions)
			},
			{ previewEligible: true }
		)
	) as Computed<ConstraintSolveResult>
}

/** Alias for {@link draftWalls}. */
export const draft = draftWalls

/**
 * Computed `loftSolid`: the whole options object or any of its fields
 * (`caps`, `correspondence`, `anchors`, …), each section's contour and
 * frame fields, and each section's `holes`/`holeIds` (whole list, single
 * hole, hole loop, or single id) may be computed; they resolve with the
 * same semantics as concrete `loftSolidBase` inputs.
 */
export function loftSolid(
	sections: readonly ComputableLoftSectionInput[],
	options: Computable<LoftSolidOptions> | ComputableLoftSolidOptions = {}
): Computed<MeshBase> {
	if (!Array.isArray(sections))
		throw new Error('loftSolid: sections must be an array of loft sections')
	const optionsIsComputed = isComputableValue(options)
	const optFields = optionsIsComputed ? null : (options as ComputableLoftSolidOptions)

	// Collect dependencies in a fixed traversal order; the resolver below
	// walks the same order with a cursor over the resolved values.
	const deps: unknown[] = []
	type CapturedEntries = readonly [string, unknown][] | undefined
	const capturedHoleEntries: CapturedEntries[] = []
	const capturedLoopEntries: CapturedEntries[] = []
	const fields = ['polygon', 'contour', 'points', 'ring'] as const
	const capture = (collection: unknown, label: string): CapturedEntries => {
		if (collection === undefined) return
		if (isComputableValue(collection)) {
			deps.push(collection)
			return
		}
		if (!collection || typeof collection !== 'object')
			throw new Error(`loftSolid: section ${label} must be an array or a record keyed by ID`)
		const entries = Array.isArray(collection) ? undefined : Object.entries(collection)
		for (const entry of entries ? entries.map(([, value]) => value) : (collection as unknown[])) {
			if (isComputableValue(entry)) deps.push(entry)
			else if (entry && typeof entry === 'object') {
				const payload = entry as ComputableLoftLoopPayload
				for (const field of fields) if (isComputableValue(payload[field])) deps.push(payload[field])
			}
		}
		return entries
	}
	const pushValue = (v: unknown) => {
		deps.push(v)
	}
	for (const s of sections) {
		if (s?.contour !== undefined) pushValue(s.contour)
		pushValue(s?.origin)
		pushValue(s?.xAxis)
		pushValue(s?.yAxis)
		if (s?.loopId !== undefined && isComputableValue(s.loopId)) pushValue(s.loopId)
		const loops = (s as ComputableLoftTopologySection | undefined)?.loops
		capturedLoopEntries.push(capture(loops, 'loops'))
		capturedHoleEntries.push(capture(s?.holes, 'holes'))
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
		const events = optFields.events
		if (events !== undefined) {
			if (isComputableValue(events) || !Array.isArray(events)) pushValue(events)
			else for (const ev of events) if (isComputableValue(ev)) pushValue(ev)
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
				const resolveCollection = (raw: unknown, entries: CapturedEntries) => {
					if (raw === undefined || isComputableValue(raw)) return take(raw)
					const resolveEntry = (entry: unknown) => {
						if (isComputableValue(entry)) return take(entry)
						if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return entry
						const payload = entry as ComputableLoftLoopPayload
						const out: Record<string, unknown> = { ...payload }
						for (const field of fields)
							if (payload[field] !== undefined) out[field] = take(payload[field])
						return out
					}
					return entries
						? Object.fromEntries(entries.map(([key, entry]) => [key, resolveEntry(entry)]))
						: (raw as unknown[]).map(resolveEntry)
				}
				const resolvedSections = sections.map((s, si) => {
					const contour = take(s?.contour, s?.contour !== undefined) as ContourBase | undefined
					const origin = take(s?.origin, true) as LoftSection['origin']
					const xAxis = take(s?.xAxis, true) as LoftSection['xAxis']
					const yAxis = take(s?.yAxis, true) as LoftSection['yAxis']
					let loopId: string | undefined
					if (s?.loopId !== undefined) {
						loopId = isComputableValue(s.loopId) ? (take(s.loopId) as string) : s.loopId
					}
					const loops = resolveCollection(
						(s as ComputableLoftTopologySection)?.loops,
						capturedLoopEntries[si]
					)
					const holes = resolveCollection(s?.holes, capturedHoleEntries[si])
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
						...(contour === undefined ? {} : { contour }),
						origin,
						xAxis,
						yAxis,
						...(loopId === undefined ? {} : { loopId }),
						...(loops === undefined ? {} : { loops }),
						...(holes === undefined ? {} : { holes }),
						...(holeIds === undefined ? {} : { holeIds }),
					} as LoftSectionInput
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
					const eventsRaw = o.events
					if (eventsRaw !== undefined) {
						if (isComputableValue(eventsRaw) || !Array.isArray(eventsRaw)) {
							opts.events = take(eventsRaw) as LoftTopologyEvent[]
						} else {
							opts.events = eventsRaw.map((ev) => take(ev) as LoftTopologyEvent)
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
