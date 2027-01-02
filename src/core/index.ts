export * from './types'
export * from '../io/multipart-export'
export * from '../io/multipart-reader'
export * from './named-collections'
export * from './computed'
export * from './parameter-workspace'
export * from './parameter-files'
export * from './configuration-presets'
export * from './manufacturing'
export { Contour, LocalFrame, Mesh } from './facades'
export type { ContourType, LocalFrameType, MeshType } from './facades'
export {
	frameBase,
	LocalFrameBase,
	type FrameOptions,
	type Vec3Input,
} from './local-coordinate-frames'

export {
	generation,
	withGlobals,
	withGlobalsRoot,
	withGlobalParameters,
	withGlobalParametersSync,
	withGlobalParametersRoot,
	defaultGlobals,
	globalsConfig,
	trackGenerationReads,
	trackGlobalReads,
	generationReadsChanged,
	generationReadsMatchCurrent,
	normalizeGlobalScopeOverrides,
	setGenerationForTests,
	resetGenerationForTests,
	type GenerationParameters,
	type GlobalParameterAddress,
	type ModuleGlobalValues,
	type GlobalScopeOverrides,
} from './globals'
export {
	registerGlobalParameters,
	validateModuleGlobalValue,
	validateModuleGlobalOverrides,
	readModuleGlobalValue,
	globalAddress,
	globalAddressKey,
	parseGlobalAddressKey,
	listModuleGlobalRegistrations,
	getModuleGlobalRegistration,
	snapshotModuleGlobalValues,
	resetModuleGlobalRegistrationsForTests,
	type GlobalParameterReader,
	type GlobalParameterOverrides,
	type ModuleGlobalDescriptor,
	type ModuleGlobalRegistration,
	type ParameterAddress,
	type ModelParameterAddress,
} from './module-globals'
export * from './expression/linear'
export {
	box,
	sphere,
	cylinder,
	cone,
	torus,
	frustum,
	tube,
	ellipsoid,
	prism,
	pyramid,
	capsule3D,
	hemisphere,
	loftSolid,
	guidedSweep,
	planarFace,
	combine,
	inspect,
	sewSurfaces,
	surfacePatch,
	ruledSurface,
	boundaryPatch,
	draftWalls,
	draft,
	extrudeToTarget,
	extrudeToFace,
	featurePattern,
	localMeshEdit,
	deformSolid,
	deform,
	solveConstraints,
	rect,
	square,
	ellipse,
	circle,
	annulus,
	sector,
	ringSector,
	roundedRectangle,
	regularPolygon,
	capsule,
	slot,
	star,
	bezier,
	catmullRom,
	bspline,
	nurbsCurve,
	nurbsSurface,
	textContour,
	frame,
	type ComputableFrameOptions,
} from './public'
export type {
	ComputableBoxOptions,
	ComputableBoxSpec,
	ComputableCylinderOptions,
	ComputableCylinderSpec,
} from './public'
export { textContourBase } from './text'
export type { CurveOptions, CurvePoint } from './curves'
export {
	nurbsCurveBase,
	nurbsSurfaceBase,
	type NurbsCurveOptions,
	type NurbsSurfaceOptions,
	type NurbsSurfaceReport,
	type NurbsSurfaceResult,
} from './nurbs'
export type {
	ComputableNurbsCurveControls,
	ComputableNurbsCurveOptions,
	ComputableNurbsSurfaceOptions,
} from './public'
export {
	linearExtrude,
	rotateExtrude,
	linearExtrudeBase,
	rotateExtrudeBase,
	sweep,
	loft,
} from './extrusions'
export { extrude, type ExtrusionSpec } from './types/extrusion'
export type { ContourFn, PathFn } from './types/extrusion'
export * from './diagnostics'
export { assert as debugAssert } from './ts/debug'
export * from './math'
export {
	analyzeSolidFacets,
	chamferMesh,
	filletMesh,
	selectSolidEdges,
	type FilletOptions,
	type RadiusStation,
	type RadiusStationPayload,
	type SolidChamferOptions,
	type SolidEdgeInfo,
	type SolidEdgeRef,
	type SolidEdgeSelectionOptions,
	type SolidEdgeSelectionPredicate,
	type SolidFacet,
	type SolidFacetAnalysis,
	type SolidFacetEdge,
	type SolidFilletOptions,
	type SolidFilletRadiusInput,
	type VariableFilletOptions,
} from './solid-fillet-chamfer'
export { shellMesh } from './shell'
export {
	holeMesh,
	holesMesh,
	type HoleCounterboreSpec,
	type HoleCountersinkSpec,
	type HoleSpec,
} from './holes'
export {
	featurePatternBase,
	type CurvePatternSource,
	type FacePatternSource,
	type FeatureFrameInput,
	type FeaturePatternFailedSite,
	type FeaturePatternFeature,
	type FeaturePatternFeatureResult,
	type FeaturePatternMethodOptions,
	type FeaturePatternOptions,
	type FeaturePatternOrientation,
	type FeaturePatternReport,
	type FeaturePatternResult,
	type FeaturePatternSite,
	type FeaturePatternSiteInfo,
	type FeaturePatternSites,
} from './feature-patterns'
export type { ComputableFeaturePatternOptions } from './public'
export {
	localMeshEditBase,
	DEFAULT_LOCAL_EDIT_TOLERANCE,
	type LocalBoundaryEdge,
	type LocalBoundarySample,
	type LocalMeshEditCallback,
	type LocalMeshEditContext,
	type LocalMeshEditDependencies,
	type LocalMeshEditFallback,
	type LocalMeshEditFeatureResult,
	type LocalMeshEditOptions,
	type LocalMeshEditOutput,
	type LocalMeshEditRebuildCallback,
	type LocalMeshEditRebuildContext,
	type LocalMeshEditReport,
	type LocalMeshEditResult,
} from './local-mesh-edits'
export type { ComputableLocalMeshEditOptions } from './public'
export {
	deformSolidBase,
	deformMesh,
	type SolidDeformationMap,
	type SolidDeformationOptions,
	type SolidDeformationPointContext,
	type SolidDeformationReport,
	type SolidDeformationResult,
} from './solid-deformation'
export type { ComputableSolidDeformationOptions } from './public'
export {
	ConstraintSystemBase,
	createConstraintSystem,
	solveConstraintsBase,
	DEFAULT_CONSTRAINT_TOLERANCE,
	DEFAULT_CONSTRAINT_ANGLE_TOLERANCE,
	DEFAULT_CONSTRAINT_MAX_ITERATIONS,
	DEFAULT_CONSTRAINT_STEP_TOLERANCE,
	DEFAULT_CONSTRAINT_RANK_TOLERANCE,
	type ConstraintAxis,
	type ConstraintCircleRef,
	type ConstraintGroupResult,
	type ConstraintResidualDetail,
	type ConstraintResidualUnit,
	type ConstraintSolveOptions,
	type ConstraintSolveResult,
	type ConstraintSolveStatus,
	type ConstraintSystemOptions,
	type ConstraintVariableValue,
	type ConstraintVariableValues,
	type GeometricConstraint,
} from './geometric-constraints'
export type { ComputableGeometricConstraintOptions } from './public'
export {
	decimateMesh,
	decimateMeshDetailed,
	subdivideMesh,
	type MeshDecimationOptions,
	type MeshDecimationResult,
	type MeshSubdivisionOptions,
} from './mesh-subdivision-decimation'
export { projectMesh, thickenMesh } from './mesh-projection-thickening'
export {
	loftSolidBase,
	LoftTopologyError,
	type LoftAnchor,
	type LoftCorrespondence,
	type LoftHole,
	type LoftHoleInput,
	type LoftHolePayload,
	type LoftHolesInput,
	type LoftLoopInput,
	type LoftLoopsInput,
	type LoftLoopPayload,
	type LoftLoopRole,
	type LoftSeamAnchor,
	type LoftSection,
	type LoftSectionInput,
	type LoftSolidOptions,
	type LoftTopologyEvent,
	type LoftTopologySection,
} from './solid-loft'
export {
	guidedSweepBase,
	type GuidedSweepAnchor,
	type GuidedSweepOptions,
	type GuidedSweepProfileStation,
	type GuidedSweepTwistStation,
	type GuidedSweepVec2Input,
} from './guided-sweep'
export type {
	ComputableLoftLoopEntry,
	ComputableLoftLoops,
	ComputableLoftLoopInput,
	ComputableLoftLoopPayload,
	ComputableLoftSection,
	ComputableLoftSectionInput,
	ComputableLoftSolidOptions,
	ComputableLoftTopologySection,
} from './public'
export type { ComputableGuidedSweepOptions } from './public'
export type { ComputableWallDraftOptions } from './public'
export {
	extrudeToFaceBase,
	extrudeToTargetBase,
	type ComputableTargetExtrusionFaceOptions,
	type ComputableTargetExtrusionHeightOptions,
	type ComputableTargetExtrusionOptions,
	type ComputableTargetExtrusionSharedOptions,
	type TargetExtrusionFaceOptions,
	type TargetExtrusionHeightOptions,
	type TargetExtrusionOptions,
	type TargetExtrusionReport,
	type TargetExtrusionResult,
	type TargetExtrusionSharedOptions,
} from './target-extrusion'
export {
	draftMesh,
	draftWallsBase,
	type WallDraftOptions,
	type WallDraftReport,
	type WallDraftResult,
	type WallDraftSelection,
	type WallDraftWallReport,
} from './wall-draft'
export type { TextContourOptions } from './text'
export {
	planarFaceBase,
	type PlanarFaceOptions,
} from './planar-face'
export type { ComputablePlanarFaceOptions } from './public'
export {
	sewSurfacesBase,
	type SurfaceBoundaryEdgeInfo,
	type SurfaceSeamInfo,
	type SurfaceSeamIssue,
	type SurfaceSewingOptions,
	type SurfaceSewingReport,
	type SurfaceSewingResult,
} from './surface-sewing'
export type { ComputableSurfaceSewingOptions } from './public'
export {
	surfacePatchBase,
	ruledSurfaceBase,
	boundaryPatchBase,
	DEFAULT_ANGLE_TOLERANCE,
	DEFAULT_TOLERANCE,
	type SurfacePatchBaseOptions,
	type SurfacePatchBoundaries,
	type SurfacePatchBoundaryReport,
	type SurfacePatchCornerGap,
	type SurfacePatchCurve,
	type SurfacePatchOptions,
	type SurfacePatchReport,
	type SurfacePatchResult,
	type SurfacePatchSegments,
	type SurfacePatchSide,
	type SurfacePatchTangent,
	type SurfacePatchTangentMap,
	type SurfacePatchTangents,
} from './surface-patches'
export type {
	ComputableRuledSurfaceOptions,
	ComputableSurfacePatchBoundaries,
	ComputableSurfacePatchCurve,
	ComputableSurfacePatchOptions,
	ComputableSurfacePatchSegments,
	ComputableSurfacePatchTangent,
	ComputableSurfacePatchTangentEntry,
	ComputableSurfacePatchTangents,
} from './public'

export * from './algorithms'
export {
	DEFAULT_SELECTION_TOLERANCE,
	nameSelection,
	nameSelectionBase,
	resolveNamedSelection,
	resolveSelection,
	resolveSelectionBase,
	selectEdge,
	selectEdgeBase,
	selectFace,
	selectFaceBase,
	selectNamed,
	selectVertex,
	selectVertexBase,
	type EdgeLoopSnapshot,
	type EdgeRef,
	type EdgeSelectionCriteria,
	type EdgeSelectionInfo,
	type EdgeSnapshot,
	type FaceSelectionCriteria,
	type FaceSelectionInfo,
	type FaceSnapshot,
	type ResolveSelectionOptions,
	type SelectionCandidate,
	type SelectionCriteria,
	type SelectionHandle,
	type SelectionKind,
	type SelectionLineageStep,
	type SelectionOptions,
	type SelectionResult,
	type SelectionSnapshot,
	type SelectionStatus,
	type Vec3Tuple,
	type VertexSelectionCriteria,
	type VertexSelectionInfo,
	type VertexSnapshot,
} from './persistent-selection'
export {
	analyzeGeometry,
	type AnalyzeOptions,
	type GeometryStats,
	type Printability,
	repairMesh,
	repairReportText,
	type RepairOptions,
	type RepairReport,
	faceNormals,
	vertexNormals,
	sectionMesh,
	cutMeshByPlane,
	smoothMesh,
	type MeshSmoothOptions,
	type MeshSmoothBoundary,
} from './geometry-utils'
