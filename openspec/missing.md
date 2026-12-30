# Modeling and workflow backlog

**Planned** items link to active OpenSpec changes. **Unplanned** items are candidates for future work. See the [OpenSpec inventory](../openspec/specs) for current behavior.

Modeling additions should help human authors and coding agents express design intent directly in sculpt files through named operations and dimensions. Document each operation’s inputs and limits with examples.

## Correctness

| Gap | Status |
|---|---|
| A box subtraction that flattens the coat-rack hub produced 60 open edges in the default export. | Fixed: single-plane truncations derive the cap from the retained surface's boundary. The hub example now builds its sole directly (ridge outline + cap, no Boolean; 8,134 triangles, volume 313,433.02 mm³ at defaults), while the verified box cut is retained as the frozen ts-csg reference in test support (`src/integration/coat-rack-reference.ts`, raw general subtraction). Intersection and disconnected cutters are covered below. [fix-solid-cut-closure](../openspec/changes/archive/2026-12-26-fix-solid-cut-closure/proposal.md), [construct-coat-rack-sole-directly](../openspec/changes/archive/2026-12-27-construct-coat-rack-sole-directly/proposal.md) |
| The four-cylinder disconnected cutter leaves open edges in the plate. Intersecting the coat-rack hub with a box also leaves open edges. | Fixed: disconnected components are geometrically ordered before sequential clipping, seam weld/stitch tolerances are scale-aware with micro-hole filling in polygon conversion, and single-plane intersections derive their cap from the retained surface like truncating subtractions. Four-cylinder plate: 10,880 faces (native) / 9,212 faces (WASM union order), 0 boundary/non-manifold edges, volume 14,250.66 vs analytic 14,250.67, deterministic across runs and component orders (previously 8k–17k faces and 9–27 boundary edges, varying per process); timings ≈0.95 s for the full native four-cylinder regression in a debug build (three subtractions) and ≈0.41 s for one WASM build (three unions + subtract). Hub tip intersection: closed with sockets preserved, ≈40 ms via WASM (previously 222+ boundary edges). CLI closure verified by compiling `example/coat-rack.sculpt.ts` to STL: 8,134 triangles (direct sole construction; the frozen ts-csg box-cut reference produces 8,248), 0 non-manifold edges, 0 unmatched directed edges, volume 313,433.02 mm³. [fix-boolean-closure-regressions](../openspec/changes/archive/2026-12-26-fix-boolean-closure-regressions/proposal.md) |
| Planar mesh repair can fail in the bundled CLI when invoking Earcut. | [Archived](../openspec/changes/archive/2026-12-27-fix-packaged-cli-mesh-repair/proposal.md) |
| A 48-segment 4×2 brick built with box/stud/cavity/ring booleans has 1,739 boundary edges, 850 non-manifold edges and 2 degenerate triangles and is not printable. | Fixed: a deterministic post-boolean cleanup pass in the ts-csg adapter (degenerate-face removal, scale-aware seam welding with guarded tolerance escalation and targeted bad-edge welding, T-junction/split-edge elimination at existing vertices, guarded coplanar merging and sliver collapse, orientation repair) plus exact-coordinate binary STL writing (no epsilon-grid snapping) make boolean results over closed solids printable out of the box; unresolved counts are logged instead of thrown. Regression fixture (48-segment brick/plate/body+studs, 24-segment baseline, through-hole and four-cylinder cases) reports `printable` with zero boundary/non-manifold/orientation/degenerate counts and zero bad STL edges; CLI-compiled brick passes the validation skill STL checker (310,654 triangles, volume 2178.97, 0 bad edges/degenerate). [fix-boolean-mesh-quality](../openspec/changes/archive/2026-12-28-fix-boolean-mesh-quality/proposal.md) |
| Triangulation robustness for complex concave polygons, nested holes, self-intersections, and nearly degenerate triangles. | Unplanned |

## Modeling

Archive each base change before applying its extension. The loft and edge treatment extensions supersede the corresponding base restrictions. Frames precede spatial faces, and both precede hole features.

| Operation | Scope | Priority | Status |
|---|---|---|---|
| Local coordinate frames | Place, compose, invert and reflect parts using an origin, axis and optional orientation hint. Preserve winding. | High | [Delivered](../openspec/changes/archive/2026-12-27-add-local-coordinate-frames/proposal.md) |
| Planar faces with holes | Triangulate arbitrary coplanar 3D outlines with multiple openings, preserving shared boundary segments and orientation. | High | [Delivered](../openspec/changes/archive/2026-12-27-add-planar-face-with-holes/proposal.md) |
| 3D fillet and chamfer | Delivered: `mesh.chamfer(distance, selection?)` / `mesh.fillet(radius, segmentsOrOptions?)` (also `chamferMesh`/`filletMesh`, plus `selectSolidEdges`) treat selected feature edges on closed, consistently oriented, manifold solids, including curved tessellations, concave edges and arbitrary-valence junctions. Default selection is every facet edge turning at least 30° (within coordinate-precision tolerance), excluding smooth seams and coplanar diagonals; selection also supports explicit edge sets, position, minimum angle, connected chains/loops and predicates. Unselected edges stay sharp, rim size is independent of tessellation chord length, size clamps to the available room, 0 returns an unchanged copy, and invalid sizes/segments/selections, unknown edges, colliding trims and open/non-manifold input throw descriptive errors with no partial geometry. | High | [Delivered base](../openspec/changes/archive/2026-12-27-add-solid-fillet-chamfer/proposal.md) and [extension](../openspec/changes/archive/2026-12-27-extend-solid-fillet-selection/proposal.md) |
| Shell and hollow | Delivered: `mesh.shell(thickness)` (also `shellMesh`) keeps the outer surface unchanged and appends an inward-offset, reversed cavity shell, forming one closed, consistently oriented two-shell mesh (volume = outer − cavity). Planar facets and corners get exactly `thickness` perpendicular wall (inner vertices at the intersection of offset face planes); curved tessellated walls are facet-wise (thickness per triangle, error shrinks with sampling density). Requires a closed, manifold, consistently oriented solid with positive volume; non-positive/non-finite thickness and thickness that collapses/inverts the cavity throw descriptive errors. No openings/drain holes or variable thickness — cut those afterwards with ordinary subtractions. Example: `box({ radius: v3(10, 5, 3) }).shell(1)` is printable with volume 624 (20×10×6 outer, 18×8×4 cavity). | High | [Delivered](../openspec/changes/archive/2026-12-27-add-shell-hollow/proposal.md) |
| Multi-section solid loft | Delivered base: `loftSolid(sections, options?)` connects placed profiles with optional caps. Each section is `{ contour, origin, xAxis, yAxis }` mapping `(u, v)` to `origin + u·xAxis + v·yAxis`; vertex `i` of one section joins vertex `i` of the next (positional correspondence — match starting vertices and winding), the first section is capped with `cw` triangulation and the last with `ccw`, and `caps: false` leaves the ends open. Every section must hold a single outer polygon with no holes, all sections must share the same vertex count and consistent winding (consistently clockwise is flipped outward), frames must be finite with distinct non-parallel axes, and consecutive sections must not coincide; violations throw descriptive errors. Sections that cross or twist through each other are not detected. Example: lofting two 10×10 squares 4 apart (origins `(0,0,0)` and `(0,0,4)`, identity axes) gives a printable solid of volume 400. Extend indexed matching to unequal sample counts, automatic alignment, seam anchors and persistent through holes. | High | [Delivered base](../openspec/changes/archive/2026-12-27-add-solid-loft/proposal.md) and [extension](../openspec/changes/archive/2026-12-27-extend-solid-loft-correspondence/proposal.md) |
| Hole features | Cut single or batched blind, through, tapered, countersunk and counterbored holes in local frames. Rebuild shared faces once for disjoint planar cuts. | High | [Delivered](../openspec/changes/archive/2026-12-28-add-hole-features/proposal.md) |
| Generic surface stitching and sewing | Join independently generated surfaces into watertight solids without Boolean operations. Reconcile boundary subdivisions within an explicit tolerance and report gaps, overlaps and ambiguous joins. Preserve intentional clearances. | Very high | [Delivered](../openspec/changes/archive/2026-12-29-add-surface-sewing/proposal.md): `sewSurfaces(surfaces, options?)` (computed facade), `sewSurfacesBase` and `mesh.sew(others, options?)` index open half-edges spatially and match opposite boundary chains within `tolerance` (default `1e-6`), splitting longer edges at opposing samples and reusing one ordered seam per surface pair; no Boolean calls. Inputs validate finite vertices, manifold interior edge incidence and consistent winding. `report` carries ordered `seams` (canonical vertices, length, closed flag, input edge IDs), `gaps`, `overlaps` (same-facing coincidence), `ambiguous` (three or more claiming surfaces return every competing `<surface>:e<edge>` ID and leave all panels untouched with `ok: false`), `separated` (explicit `separate` surface pairs preserve the gap and independent components), `boundaryEdges`, `unmatchedEdges` and `sewnEdges`. `pairs` resolves ambiguous seams to one explicit surface pair. Inputs are never mutated. Example/demo: `example/features/stitching.sculpt.ts` (six-panel cube with unequal lid-edge sampling, volume = cube, zero unmatched edges); press page `surface-sewing.md`; paired benchmark fixtures `surface-sewing-direct`/`surface-sewing-public`. | Very high |
| Persistent face, edge and vertex selection | Delivered: `mesh.select(name, criteria, options?)` / `nameSelectionBase` names faces, edges, vertices and planar/smooth-region boundary loops; handles carry the source name, operation lineage and a geometry/topology snapshot, and `mesh.resolveSelection(handle, options?)` / `resolveSelection` / `resolveSelectionBase` reports `resolved`, `ambiguous` (listing every candidate) or `lost` without redirecting. Auto-propagates through placement, transforms, mirror, map, subdivide, decimate, cutByPlane, chamfer, fillet and shell. Loop matching uses closedness/orientation/shape then position only within stated tolerance; face splits report all descendants; lost trimmed vertices stay lost. `tolerance` defaults to `1e-6`; invalid naming inputs throw, unresolved handles return diagnostics. Example/demo: `example/features/selection.sculpt.ts` with `trimmed` diagnostics; press page `persistent-selection.md`; paired benchmark fixtures `persistent-selection-direct`/`persistent-selection-public`. | Very high | [Delivered](../openspec/changes/archive/2026-12-29-add-persistent-selection/proposal.md) |
| Advanced sweep | Vary sections along a path with guide rails, controlled twist, stable orientation through inflections and seam closure on loops. | Very high | [Delivered](../openspec/changes/archive/2026-12-29-add-guided-sweep/proposal.md): `guidedSweep(options)` (computed facade) and `guidedSweepBase` sweep a closed 2D profile along an arc-length-resampled 3D polyline with parallel-transport frames (minimal rotation through inflections), interpolated profile keyframes (`profileStations: {at, scale?, contour?}`), interpolated twist (`twist`: radians or `{at, angle}` keyframes), optional guide rail (`guide`, `anchor`, `guideClosed`) that projects nearest guide offsets onto normal planes and aligns the designated anchor direction, and an open/closed path option (`closed`). A guide crossing the path at a constrained station throws naming the singular station and arc fraction and accepts `replacementDirection`; closed loops distribute transport residual rotation, reject non-whole-turn twist, require matching profile stations at `t=0`/`t=1`, and share the station-0 seam ring with no duplicated end station. Inputs validate finite distinct path/guide stations, single-outer-polygon non-degenerate profiles, ordered keyframes, positive scales, anchors away from the profile origin and intersecting side strips. Example/demo: `example/features/sweep.sculpt.ts` (open inflection guide/taper/twist plus closed full-turn `loop`); press page `guided-sweep.md`; paired benchmark fixtures `guided-sweep-direct`/`guided-sweep-public`. | Very high |
| Generic surface patches | Delivered: `surfacePatch(options)` (computed facade) and `surfacePatchBase` build ruled surfaces from two paired chains (`ruledSurface`/`ruledSurfaceBase`) and Coons transfinite boundary networks from four curves (`boundaryPatch`/`boundaryPatchBase`) with locked shared boundary samples, optional `segments` refinement, and per-side tangent continuity (`tangents`: adjacent `surface` mesh tangent-plane projection or explicit inward `direction`), `tolerance` (default `1e-6`) and `angleTolerance` (default `Math.PI / 180`) checks. `report` exposes `ok`, `kind`, `sides`, `boundaryError`, `tangentError`, per-side boundary diagnostics, `cornerGaps` and counts; corners beyond tolerance report corner/side pair/endpoints/gap without stretching either boundary, while corners within tolerance snap to their average. Invalid input combinations throw naming the option. Example/demo: `example/features/patches.sculpt.ts` (`ruled` and smooth four-boundary exports); press page `surface-patches.md`; paired benchmark fixtures `surface-patch-direct`/`surface-patch-public`. | Very high | [Delivered](../openspec/changes/archive/2026-12-29-add-surface-patches/proposal.md) |
| Draft and taper | For molds, housings and mechanical parts, tilt selected walls about a neutral plane along a pull direction while preserving mating dimensions. Delivered: `draftWalls(mesh, options)` (computed facade, alias `draft`) and concrete `draftMesh`/`draftWallsBase` (also `mesh.draft(options)` or `mesh.draft(selection, options)`) tilt selected planar wall faces (persistent face selection handles) about a neutral plane perpendicular to `pull` by `-t * tan(angle)` along the wall's horizontal outward normal; `neutral` is a point or signed axial offset (default origin), `pull` defaults `[0,0,1]`, `angle` is radians (default 0) and `tolerance` defaults to `1e-9` of the bounding diagonal. The neutral section is split conformingly and stays fixed; incident neighbors retrim along shared edges; reversing `pull` reverses the slope while neutral dimensions stay fixed (e.g. 5 degrees over 20 mm moves the opposite edge by 20·tan(5°) mm). Output must remain closed, manifold, consistently oriented and positive-volume; collapsed/inverted walls, neighbor degeneration, non-positive volume, unresolved selections or walls parallel to the pull return `report.ok: false`, `failedFace`/`failedName` and no `mesh` (invalid options or open/non-manifold inputs throw). Example/demo: `example/features/draft.sculpt.ts` (`reversed` export); press page `wall-draft.md`; paired benchmark fixtures `wall-draft-direct`/`wall-draft-public`. | High | [Delivered](../openspec/changes/archive/2026-12-29-add-wall-draft/proposal.md) |
| Variable-radius fillets | Delivered: `mesh.fillet(stations, options?)` (computed facade), `filletMesh(mesh, stations, options?)` and the concrete `Mesh.fillet` accept `{ id?, at, radius }` radius stations interpolated linearly by selected-chain arc length (also via `radiusStations` or `stations` options). Stations subdivide selected edges adaptively and sample tangent rails through the existing solid fillet machinery; chain starts at the lowest-coordinate endpoint/vertex, branched selections share vertex distance so three-edge junction trims meet without holes or inverted triangles. Two stations at the same distance with different radii throw naming both station IDs; negative/non-finite values throw naming the station; colliding station profiles throw naming the edge, facet and station IDs without mutating input; all-zero profiles return an unchanged copy. Example/demo: `example/features/variable-fillet.sculpt.ts` (`junction` export); press page `variable-fillets.md`; paired benchmark fixtures `variable-fillet-direct`/`variable-fillet-public`. | High | [Delivered](../openspec/changes/archive/2026-12-29-add-variable-fillets/proposal.md) |
| Loft with topology changes | Delivered: `loftSolid` accepts explicit `split`, `merge`, `hole-start` and `hole-stop` events keyed by loop ids between section pairs (explicit `loops` sections for multiple outers, optional `parent` for holes, inferred pair when unique). Junction patches share seams and reverse hole strips; interior hole terminations are sealed independently, so a stopped hole and a later started hole stay separate without a tunnel. Unmatched loops, missing/ambiguous/conflicting events throw `LoftTopologyError` naming the event and unmatched loop before meshing; section-definition errors such as invalid roles/parents or mixed `loops`/`contour` inputs throw descriptive errors. Computed `loftSolid` resolves computed loops/events/options; `loftSolidBase` is eager. Example/demo: `example/features/branching-loft.sculpt.ts` (`sealedPassage` export); press page `branching-lofts.md`; paired benchmark fixtures `branching-loft-direct`/`branching-loft-public`. | High | [Delivered](../openspec/changes/archive/2026-12-29-add-branching-lofts/proposal.md) |
| Extrude to a plane or selected planar face | Follow a horizontal reference at a finite world-Z height or the infinite supporting plane of one selected planar face. Maintain signed axial clearance as the face moves. Delivered: `extrudeToTarget(profile, options)` (computed facade, alias `extrudeToFace`) and concrete `extrudeToTargetBase`/`extrudeToFaceBase` narrow references to `{ height }` or `{ owner, selection }`, resolve one coplanar face plane and apply normalized ray-plane intersection with signed offset along the direction. Ordinary extrusion topology is reused for concave outlines, through-holes and separate components; invalid references/frames/directions/behind or crossing intersections/offset collapse throw diagnostics with no solid, and lost or ambiguous selections report `ok: false`, `status: 'unresolved'` with no mesh. Example/demo: `example/features/extrude-to-face.sculpt.ts` (`horizontal` export); press page `target-extrusion.md`; paired benchmark fixtures `target-extrusion-direct`/`target-extrusion-public`. | High | [Delivered](../openspec/changes/add-target-extrusion/proposal.md) |
| Generic feature patterns | Extend [linear, grid and circular arrays](../openspec/specs/geometry-patterns/spec.md) to repeat operations along curves, across faces and at arbitrary frames with orientation and exclusions. | High | [Planned](../openspec/changes/add-feature-patterns/proposal.md) |
| Local mesh modification | Rebuild only affected regions when editing a feature. Preserve untouched boundaries and selections, and measure work as unrelated geometry grows. | High | [Planned](../openspec/changes/add-local-mesh-edits/proposal.md) |
| NURBS and freeform surfaces | Sample weighted spline curves and freeform surface patches into contours and meshes for industrial and organic forms. | Medium | [Planned](../openspec/changes/add-nurbs-surfaces/proposal.md) |
| Bend, twist and deformation | Parametrically deform complete solids with nonlinear bends, twists and other deformation fields. | Medium | [Planned](../openspec/changes/add-solid-deformation/proposal.md) |
| Geometric constraints | Maintain dimensional relationships, alignment, concentricity, tangency and perpendicularity through edits. Report conflicting and underconstrained relationships. | Medium | [Planned](../openspec/changes/add-geometric-constraints/proposal.md) |
| Text-to-contour | Delivered: `textContour(text, { font, size?, align? })` turns one line of text into a 2D `Contour` using caller-supplied TTF/OTF bytes (`ArrayBuffer`/`Uint8Array`, parsed lazily with `opentype.js`; no font is bundled, so supply a font you are licensed to use). Glyphs are laid out left-to-right with font advances and kerning, scaled so the em equals `size` (default 1), baseline at `y = 0`; `align: 'left' \| 'center' \| 'right'` (default `'left'`) shifts the total advance. Outlines are flattened at `generation.grain` precision and normalised into non-overlapping CCW shapes with counters (e.g. in `o`, `B`) as CW holes, ready to extrude — e.g. linearly extruding the `size: 10` contour of `'A'` to height 3 gives a closed, printable solid. Empty/whitespace text returns an empty contour; missing/unparseable font data, characters absent from the font, newlines, and invalid `size`/`align` throw descriptive errors. Limits: single line only, no multi-line layout, wrapping, complex-script shaping, variable fonts or vertical text; glyph flattening honours `generation.grain` only (the `tolerance`/`angleTolerance`/`maxEdgeLength`/`minEdgeLength` controls do not yet apply to it). | High | [Delivered](../openspec/changes/archive/2026-12-27-add-text-to-contour/proposal.md) |
| Projection | Delivered: `mesh.project(normal, origin?)` (also `projectMesh`) returns the union of the mesh triangles orthographically projected into the deterministic section plane frame as a 2D contour (`u` least-parallel axis projected, `v = n × u`, relative to `origin`), with overlaps unioned and footprint holes preserved; collapsed triangles are skipped and a zero/non-finite normal or origin throws. It returns a `MaybePromise` like contour booleans. E.g. `box({ radius: 1 }).project(v3(0, 0, 1))` has area 4. | Medium | [Delivered](../openspec/changes/archive/2026-12-27-add-mesh-projection-and-thickening/proposal.md) |
| Thicken | Delivered: `mesh.thicken(thickness)` (also `thickenMesh`) offsets a planar, orientable, manifold open patch by ±thickness/2 along its normal and stitches every boundary loop (outer and hole rims) into a closed solid; closed, curved/bent, non-manifold or inconsistently oriented patches and non-positive thickness throw. E.g. a 4×4 patch thickened by 2 is a printable slab of volume 32. | Medium | [Delivered](../openspec/changes/archive/2026-12-27-add-mesh-projection-and-thickening/proposal.md) |
| Subdivision and decimation | Delivered: `mesh.subdivide(iterations?)` (also `subdivideMesh`) applies Loop subdivision, quadrupling the triangle count per iteration while preserving closedness and boundary loops; `mesh.decimate(targetTriangles)` (also `decimateMesh`) greedily collapses the shortest edge that passes the link condition, preserving boundary loops exactly and staying manifold. `decimateMeshDetailed` reports `achievedTriangles`, `reachedTarget` and `stoppedReason` (`target` or `topology`); non-manifold or malformed input throws and inputs are never mutated. Example: `box({}).subdivide(1)` has 48 closed triangles and `.decimate(24)` reaches 24. | Medium | [Delivered](../openspec/changes/archive/2026-12-27-add-mesh-subdivision-and-decimation/proposal.md) |
| Non-manifold resolution | Separate unambiguous non-manifold vertex fans or shared edges. Opt-in via `mesh.repair({ separateNonManifoldFans: true })` (or `repairMesh(mesh, { separateNonManifoldFans: true })`): shells touching at a single indexed vertex get a duplicated vertex per fan, and shells sharing an indexed edge get duplicated edge endpoints per shell, when the incident faces partition into independently manifold components. Ambiguous configurations are reported in `report.issues` and left as-is; the report counts splits in `vertexFansSeparated` / `edgesDuplicated`. Default repair is unchanged. | Medium | Delivered (opt-in): [extend-mesh-repair-topology](../openspec/changes/archive/2026-12-27-extend-mesh-repair-topology/proposal.md) |
| Non-planar hole filling | Cap supported non-planar boundary loops. Opt-in via `mesh.repair({ fillNonPlanarHoles: true })`: a loop is capped only when its projection onto the dominant Newell plane is simple and the lifted cap (triangulated in that projection over the original vertices) tiles the projected loop and collides with neither itself nor the existing surface. Self-intersecting, ambiguous, or colliding loops are skipped and reported; filled non-planar caps are counted in `report.nonPlanarHolesFilled`. Default repair still fills only planar loops. Example: `const { repaired, report } = mesh.repair({ fillNonPlanarHoles: true, separateNonManifoldFans: true })`, then check `report.holesFilled`, `report.nonPlanarHolesFilled`, and `report.issues`. | Low | Delivered (opt-in): [extend-mesh-repair-topology](../openspec/changes/archive/2026-12-27-extend-mesh-repair-topology/proposal.md) |
| Contour from image | Trace a bitmap into vector contours. | Low | Unplanned |
| Edge split and weld | Edit mesh topology at edges. | Low | Unplanned |

## 3D printing and mechanical assemblies

Each capability links to its OpenSpec plan. The first three form a useful end-to-end workflow. Design a mating pair, calibrate it on the target process and verify the assembled result. Existing [mesh validation](../openspec/specs/mesh-validation/spec.md) checks geometry. A `printable` mesh can still bind, have thin walls or need supports.

### Fit and clearance

| Capability | Expected behavior | Priority |
|---|---|---|
| [Mating profiles](../openspec/changes/archive/2026-12-29-add-mating-fits/proposal.md) | Delivered: `matingPair(profile, options)` derives both members from one nominal interface (round, asymmetric, keyed, polygonal, tapered) by offsetting along adjacent edge normals in a common frame; signed per-side allowance resolves explicit > calibrated fit > default > zero (unknown fits throw, sampling never changes nominal clearance), splits by `femaleShare` (default 1, male fixed; negative = interference), with independent `axialClearance` at the seated stop and measurement at `seatingPlane` for tapers. `matingSocketCutter` returns the single bore cutter. The report carries requested vs measured clearance, nominal/sampled diameters and deviation separately from fit; collapsed offsets and eliminated named features throw naming the feature/member and failed allowance before either member is returned. Demo: `example/manufacturing/clearance.sculpt.ts`; press page `mating-fits.md`. | Very high |
| [Calibration coupons and profiles](../openspec/changes/archive/2026-12-29-add-manufacturing-profiles/proposal.md) | Delivered: `generateLabeledCoupons` builds labeled pin/socket pairs over candidate gaps in the target orientation (`vertical` = bore axis Z, `horizontal` = X); `calibrationRecordFromCoupon`/`recordCouponMeasurement` save version-1 records keyed by printer, material, process, orientation, feature class and fit, with user measurements separate from nominal values. `resolveCalibration` reports a missing context (e.g. vertical bore with only a horizontal sliding record) instead of reusing another correction; `resolveInputAllowance` resolves explicit allowance, then calibrated fit, then bucket default, then zero. | Very high |
| [Assembly checks](../openspec/changes/add-assembly-checks/proposal.md) | Measure minimum gap and locate interference along insertion, sliding or rotation paths. Check tolerance extremes, distinguish intentional interference from collisions and report sampling resolution. | Very high |
| [Dimensional compensation](../openspec/changes/archive/2026-12-29-add-manufacturing-profiles/proposal.md) | Delivered: opt-in XY/Z shrinkage, internal hole correction and first-layer relief via `applyManufacturingCompensation`/`compensateMesh`, applied once in build coordinates after placement (reuse of a compensated mesh is a reported no-op), with nominal vs compensated dimensions in the report and duplicate correction flagged only from a caller-supplied `slicerDeclared` (actual slicer state never inferred). | High |

**Clearance convention.** For a round pin and bore, per-side clearance is `(boreDiameter - pinDiameter) / 2`. Holding a 10.00 mm pin fixed and requesting +0.15 mm per side gives a 10.30 mm bore. Zero means nominal contact and negative values mean designed interference. This example illustrates units only. Keep the requested clearance separate from manufacturing variation, mesh tessellation tolerance and numerical welding tolerance. For tapered interfaces, measure at the specified seating depth. Check the sampled geometry as well as the nominal dimensions.

With the male diameter fixed, apply twice the signed per-side allowance to the female diameter. These examples illustrate the convention in millimeters, without prescribing fit values.

| Clearance per side | Male diameter | Female diameter |
|---:|---:|---:|
| +0.20 | 10.00 | 10.40 |
| +0.10 | 10.00 | 10.20 |
| 0.00 | 10.00 | 10.00 |
| −0.05 | 10.00 | 9.90 |

The following API specifies the same interface in two ways. The first example keeps the male profile fixed and adjusts the female profile. The second uses a sliding fit chosen from a printed calibration coupon for this printer and material.

```ts
const { male, female } = matingPair(profile, {
	clearance: 0.15,
	axialClearance: 0.3,
	femaleShare: 1,
})

const joint = matingPair(profile, {
	fit: 'sliding',
	calibrationRecords: [myPrinterPLA],
})
```

### Printable features and checks

| Capability | Expected behavior | Priority |
|---|---|---|
| [Assembly joints](../openspec/changes/add-print-joints/proposal.md) | Generate matched pins, keyed sockets, dovetails, tongue-and-groove joints and snap fits with lead-ins, stops, root relief and accessible assembly paths. | High |
| [Fasteners](../openspec/changes/add-fastener-seats/proposal.md) | Build screw bosses, pilot holes, nut traps, captive fastener pockets and heat-set insert seats from editable hardware dimensions. Check remaining wall thickness and tool access. | High |
| [Threads](../openspec/changes/add-printable-threads/proposal.md) | Generate matching internal and external threads from pitch, profile, handedness, starts, engagement length, lead-in and flank clearance. | High |
| [Print-in-place mechanisms](../openspec/changes/add-captive-mechanisms/proposal.md) | Preserve separate moving bodies in hinges, sliders and captive joints. Check gaps through travel and flag inaccessible supports or fused first layers. | High |
| [Wall and feature analysis](../openspec/changes/add-print-feature-analysis/proposal.md) | Highlight thin walls, weak pin sections, narrow slots and undersized embossed or engraved details against a selected process profile. Report measured values and locations. | Very high |
| [Orientation and supports](../openspec/changes/add-build-orientation/proposal.md) | Compare build directions for bed contact, overhangs, bridges, unsupported islands and critical fit surfaces. Offer self-supporting hole profiles and removable support geometry. | High |
| [Build-volume splitting](../openspec/changes/add-build-volume-splitting/proposal.md) | Split oversized parts into printable pieces with registration keys, assembly clearance, glue relief and individually oriented exports. | High |
| [Hollow-part drainage](../openspec/changes/add-cavity-drainage/proposal.md) | Detect enclosed cavities and trapped material by orientation. Place drain and vent openings and recheck shell thickness and connectivity. | High |
| [Multi-part export](../openspec/changes/add-multipart-export/proposal.md) | Preserve independent bodies, names, units, assembly placement and print transforms in a 3MF project or separate part files. | Medium |

## Tessellation controls

| Gap | Status |
|---|---|
| Chordal deviation (`tolerance`), angular tolerance (`angleTolerance`), and minimum sampled edge length (`minEdgeLength`). | Delivered: global generation controls (default `0`, disabled) resolved through one shared tessellation rule in `src/core/tessellation.ts` for shapes, curves, curved primitives, fillet arcs and twist/rotation extrusion sampling. |
| Apply `maxEdgeLength` to automatically sampled curved primitives and contours. | Delivered: positive `generation.maxEdgeLength` bounds automatically sampled curved chords (explicit `segments` still win; the maximum cap wins over `minEdgeLength` on conflict; flat interior edges are out of scope). |

## Performance

Readable sculpt code and direct mesh performance are joint acceptance criteria. Follow the [parity protocol](../press/docs/benchmarks.md#parity-protocol) for the five new operations and extensions. Compare equivalent geometry on both the coat-rack and independent fixtures. Keep manual triangle loops in benchmark references and library internals. Verify topology and dimensions before comparing cold and warm timings.

| Gap | Status |
|---|---|
| Repeatable benchmarks for parameter edits, preview stages, and multi-cutter subtraction. | Done: `npm run benchmark` reports cold/warmed stage timings and exact geometry/topology metrics for the coat-rack hub parameter sequence and the four-cylinder cut — see [benchmarks.md](../press/docs/benchmarks.md). |
| Transfer packed mesh data directly to the preview, move diagnostics and statistics off the main thread, and avoid unnecessary edge and grid rebuilds. | [Archived](../openspec/changes/archive/2026-12-27-optimize-preview-mesh-pipeline/proposal.md) |
| Reuse unchanged computed geometry across parameter edits. | [Archived](../openspec/changes/archive/2026-12-27-cache-preview-computations-across-parameters/proposal.md) |
| Measure batched math WASM and numeric vertex indexing, and evaluate the extrusion fallback policy. | [Archived evaluation](../openspec/changes/archive/2026-12-27-evaluate-geometry-backend-optimizations/proposal.md) |
| Successive pairwise BSP booleans fragment multi-feature models: the 48-segment brick reaches 160,652 faces after stud unions and 250,766 before cleanup, taking ~8.3 s to compile. | Implemented: [optimize-boolean-performance](../openspec/changes/archive/2026-12-28-optimize-boolean-performance/proposal.md) bounds fragmentation and adds a boolean-heavy benchmark workload. |
| Benchmark repeated mesh unions separately from preview rendering. Consider GPU geometry computation if measurements show a remaining parallelizable bottleneck. | Unplanned |

## Import and export

[Multi-part 3MF export](../openspec/changes/add-multipart-export/proposal.md) is planned. Unplanned formats include STEP (AP203/AP214), IGES, glTF/GLB, Collada (DAE), and PLY.

## Workflow and UX

| Gap | Scope | Status |
|---|---|---|
| Interactive sketching | Sketch plane selection, line/arc/circle/spline drawing, dimension-driven editing, and extrusion from sketches. | Unplanned |
| Undo and redo | Operation history and rollback. | Unplanned |
| Measurement | Distances and angles between points, edges, and faces. | Unplanned |
| Snapping | Grid, endpoint, midpoint, center, intersection, tangent, and perpendicular snapping. | Unplanned |
| Selection | Viewport picking for objects, faces, edges, and vertices, with multi-select and filters. | Unplanned |
| Model organization | Layers, named objects, groups, components, and transform hierarchies. | Unplanned |
| Preview progress and cancellation | Elapsed pending time, cancel through worker restart, and a finite request timeout instead of an indefinite cog. | Implemented: [add-preview-progress-and-cancel](../openspec/changes/archive/2026-12-28-add-preview-progress-and-cancel/proposal.md) |
| Parameter editor | [Shared labels, nested controls, presets and parameter files](#parameter-buckets-and-configurations). | Implemented: buckets, workspace and parameter files shipped; presets/inheritance/batch shipped by [add-configuration-presets](../openspec/changes/archive/2026-12-29-add-configuration-presets/proposal.md) |

## Parameter buckets and configurations

**Planned changes in dependency order**

- [Shared labels and nested function arguments](../openspec/changes/archive/2026-12-28-add-parameter-buckets/proposal.md)
- [Viewer discovery and dependency tracking](../openspec/changes/archive/2026-12-28-add-parameter-workspace/proposal.md) — implemented: static reachability through imports/helpers combined with per-evaluation reads classifies controls active/conditional/unrelated/hidden (unused libraries hidden, box-only exports omit curved globals), with search, a relevant-only toggle, recursive collapsible groups, namespaced library buckets + scoped reads, independent preview/final quality profiles, and pure-expression derived values/cross-field validation that report cycles and retain the last valid result. Demo: `example/parameters/controls.sculpt.ts`.
- [YAML and JSON parameter files](../openspec/changes/add-parameter-files/proposal.md) — implemented: version-1 YAML/JSON documents (`model`/`generation`/`libraries` buckets (keyed by label/control/package) with one strict data-only decoder (duplicate keys, tags, non-finite, unsafe keys rejected with paths), layered resolution (defaults < project `defaultParams` < ordered profiles < document < `--params`) exposing the winning source, viewer Save…/Load… (atomic, bucket-aware) and CLI `--params-file`/`--save-params` with separate atomic geometry/settings paths. Demo: `example/parameters/parameter-files.sculpt.ts` with matching `rack.yaml`/`rack.json`; press page `parameter-files.md`.
- [Presets, inheritance and batch variants](../openspec/changes/archive/2026-12-29-add-configuration-presets/proposal.md) — implemented: version-1 presets documents (named partial snapshots with ordered `parents`, active-path cycle detection, per-key provenance, stable field ids), viewer save/apply presets with per-field locks (locked skips listed with attempted/kept values), field/bucket/model reset by layer removal, snapshot compare by stable id + unit, viewer-only last-used restore scoped to file + schema version (CLI never reads it), and CLI `--presets-file`/`--preset`/`--lock` plus `--batch` cartesian axes×exports with full preflight (cycles, incompatible snapshots, duplicate outputs naming both combos), per-variant failure isolation and a JSON manifest. Demo: `example/parameters/presets.sculpt.ts` with `presets.yaml`; press page `parameter-files.md` (Presets and batches).
- [Optional manufacturing profiles](../openspec/changes/archive/2026-12-29-add-manufacturing-profiles/proposal.md) — implemented: `tsculpt/manufacturing` entry point publishing printer/material catalogs (stable ids, editable copies, explicit units), fit/compensation/validation controls via the library descriptor contract (granular per-concern descriptors for reachable-only controls), versioned calibration records and one-time compensation. Demo: `example/manufacturing/calibration.sculpt.ts`; press page `manufacturing-profiles.md`.
- [Mating fits and clearances](../openspec/changes/archive/2026-12-29-add-mating-fits/proposal.md) — implemented: `matingPair`/`matingSocketCutter` derive matched male/female solids from one profile with signed allowance distribution, axial play and seating-plane measurement; collapsed offsets and lost keys throw naming the feature and allowance. Demo: `example/manufacturing/clearance.sculpt.ts`; press page `mating-fits.md`.

Keep labeled function parameters as the source of model controls. Use the same discovery, validation, editing and persistence mechanism for three bucket sources. Avoid a separate global/local switch and a second file-level declaration such as `export const parameters` or `export const config`.

| Source | Discovery and grouping |
|---|---|
| Model | Read all exported sculpt functions, including the default export. Keep flat destructuring valid. Nested object destructuring declares named groups and subgroups. Preserve labels, defaults, types, ranges and independently callable functions. |
| Built-in | Expose individual controls such as `generation.grain` only if a reachable operation can consume them. Keep preview and final quality settings distinct. Preserve explicit per-operation overrides. |
| Optional library | Discover controls from reachable library uses. Namespace by library and bucket to prevent accidental matches with model labels. Apply the same contract to third-party hardware, gear or enclosure libraries. |

### Sharing by label

Within a sculpt file, the exact, case-sensitive **parameter label** identifies a model value across exports. Group names organize the UI. Local variable names, group paths and export names do not change identity. Store the value once and reconstruct each function's own argument shape at evaluation. Direct function calls still accept ordinary arguments.

For example, the proposed coat-rack signatures could include these groups. The bodies and other controls are omitted.

```ts
export default function hangerHub({
  Dimensions: {
    'Rod diameter': diameter = 18 as Decimal<10, 30>,
    'Socket depth': depth = 25 as Decimal<20, 30>,
  } = {},
  Assembly: { 'Show rods': showRods = false } = {},
} = {}) { /* ... */ }

export function foot({
  Socket: {
    'Rod diameter': rodDiameter = 18 as Decimal<10, 30>,
    'Socket depth': depth = 25 as Decimal<20, 30>,
  } = {},
} = {}) { /* ... */ }
```

- Declare `Rod diameter` on **hangerHub, foot, centerHooks and sideHooks**. One edit must update the rod preview, matching sockets and hook interfaces in all four exports. Derive radii from that diameter and keep fit allowances separate. Share socket depth and foot angle only among parts using those dimensions.
- Show a shared value once with its consuming exports, or synchronize references across groups. Keep distinct labels independent even if their defaults match. No YAML references or repeated per-export overrides are required.
- Proposed conflict rule — if matching labels disagree on type, unit, range, choices or default, report both declaration paths before evaluation. Use distinct labels for unrelated dimensions. Preserve saved values across group moves and variable renames. Support explicit migration aliases for label changes.

Implemented (`add-parameter-buckets`): the extractor walks one recursive binding tree for both the Vite plugin and the CLI, indexes leaves by exact label, and stores each export's argument paths separately. Flat signatures, `// @group`, destructuring aliases, and nested groups coexist; the viewer and CLI reconstruct only the selected export's declared arguments from the shared label map, falling back to concrete declared defaults (unresolved `{raw}` defaults stay with their original function). Conflicting declarations stop managed evaluation and name both paths. The coat-rack declares `Rod diameter` (Ø18 reference) on all four exports and derives rod/bore/rim radii from it, and `example/parameters/shared-parameters.sculpt.ts` demonstrates the same label under different nested groups. Parameter files, presets, and manufacturing buckets remain separate changes below.

### Discovery and viewer behavior

Discover potential dependencies across the whole file, including imported helpers and conditional branches. Use static reachability to omit unused built-ins and library controls. Track actual reads at runtime for incremental recomputation. Keep uncertain dependencies available when static analysis cannot resolve them.

- By default keep all discovered groups visible while switching exports. Enable active controls, mark conditional controls and gray out controls unrelated to the selected export. Offer search, collapsible groups and a relevant-only filter. Preserve inactive values on save.
- For example, `Show rods` is inactive for the foot. A rod length used only when rods are shown remains discoverable on the hub. A file containing only boxes should omit unused curve sampling controls.
- Support units, derived expressions, read-only results such as mass or cost, conditional visibility and cross-parameter validation. Diagnose dependency cycles. Invalidate only affected geometry and isolate values across files, concurrent evaluations, previews and batch exports.

### Parameter files and generation

The viewer and CLI should read and write one versioned data format in YAML or JSON. The following proposed file stores model values by label once, irrespective of grouping. Unspecified inputs retain their resolved defaults. A file is optional and supplies values only to discovered controls.

```yaml
version: 1
model:
  Rod diameter: 18
  Socket depth: 25
  Foot angle from vertical: 32
  Show rods: false
generation:
  grain: 0.1
libraries:
  tsculpt/manufacturing:
    printer: bambu-a1
    material: petg
    fit: sliding
```

The example assumes the model uses the manufacturing library. Proposed CLI syntax extends [the existing compile command](../README.md) with a dedicated parameter file flag, leaving `--config` for project configuration.

```sh
tsculpt compile example/coat-rack.sculpt.ts --params-file rack.yaml -o hub.stl
tsculpt compile example/coat-rack.sculpt.ts --params-file rack.json -o hub.stl
```

- [Delivered (`add-parameter-files`)]: selected exports round-trip YAML/JSON/viewer identically and inactive values survive export switching (foot receives `Rod diameter` without `Show rods`; the hub restores it).
- [Delivered (`add-configuration-presets`)]: batch/variant matrices (`--batch` axes × exports with preflight and manifest), named presets with inheritance and per-key provenance, locks against preset changes (visible skips), reset by field/bucket/model, snapshot compare by stable id + unit, and optional per-file last-used viewer restore kept out of unattended CLI builds.
- [Delivered]: precedence (lowest→highest) declaration defaults, project `defaultParams`, ordered profiles, document values, explicit `--params`, with the winning source exposed (`resolveParameterSources`, `--save-params`). Unknown/duplicate keys, incompatible versions, invalid types/units/bounds and conflicting aliases are rejected with paths before any state change or output write. Dependency cycles in derived/validation expressions remain reported by the workspace evaluator.
- [Delivered (`add-configuration-presets`)]: save, compare and reload entire configurations or individual buckets; compose named presets with inheritance, lock values against preset changes, reset a field, bucket or file, and optionally restore last-used values per model — last-used viewer state stays out of unattended CLI builds.

### Optional manufacturing library

A printable model could import `fit`, `printers` and `materials` from `tsculpt/manufacturing`. Only expose relevant controls when used. Ship reusable printer and material catalogs and allow user-calibrated profiles. Keep core modeling usable without those catalogs.

| Bucket | Examples |
|---|---|
| Manufacturing | Signed per-side clearance, independent axial play, compensation side, hole correction, elephant-foot relief and calibrated press, snug, sliding and loose fits |
| Printer | Model, nozzle diameter, layer height and build volume |
| Material | Material type, density, shrinkage and minimum wall guidance |
| Validation | Minimum wall and feature sizes, overhang threshold and overrides for profile-derived limits |

For [mating features](#fit-and-clearance), resolve explicit operation clearance first, then a requested calibrated fit, then the manufacturing bucket default, then zero. Diagnose an unknown requested fit. Apply dimensional compensation separately and only once. Changing tessellation quality must preserve the nominal mechanical gap.

## Test coverage

Unplanned gaps include broader 2D and 3D geometry coverage, Vue component tests, and end-to-end coverage for viewer interaction and import/export menus. Add undo and redo coverage when the workflow exists.

## Mesh performance backlog

- Decimation complexity: `mesh.decimate` rebuilds adjacency/edge ordering and revalidates a full copy of the mesh per candidate attempt after every collapse (up to O(F³) work overall on large meshes). Incremental adjacency with a lazy edge heap is deferred until large-mesh decimation is a measured need.
- Boolean pipeline (`optimize-boolean-performance`): the ts-csg adapter resolves each public union/intersection/subtraction in one packed `csg_reduce` call with Rust cleanup, grouped reduction strategy and validation; truncated BSP results are rejected and no TypeScript cleanup or pairwise recomputation runs on the WASM path. Verified on the standard brick: batched studs 1,634 and sequential studs 1,618 triangles (≤ 1,700 ceiling), complete brick 2,836 triangles (≤ 5,000 ceiling, below the ~3,000 aspiration), printable with clean exact-coordinate STL; `npm run benchmark` reports cold 887 ms / warm 792 ms total for the standard-brick fixture; reference-machine cold CLI 1.43 s median (≤ 2 s) and preview with analysis 1.25 s median (≤ 5 s). Remaining follow-up: the example plate final union leaves 12,134 faces (simplification rejected after heavy seam repair).
