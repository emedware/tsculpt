# Modeling and workflow backlog

**Planned** items link to active OpenSpec changes. **Unplanned** items are candidates for future work. See the [OpenSpec inventory](../openspec/specs) for current behavior.

Modeling additions should help human authors and coding agents express design intent directly in sculpt files through named operations and dimensions. Document each operation’s inputs and limits with examples.

## Correctness

| Gap | Status |
|---|---|
| A box subtraction that flattens the coat-rack hub produced 60 open edges in the default export. | Fixed: single-plane truncations derive the cap from the retained surface's boundary. The hub example now builds its sole directly (ridge outline + cap, no Boolean; 8,134 triangles, volume 313,433.02 mm³ at defaults), while the verified box cut is retained as the frozen ts-csg reference in test support (`src/integration/coat-rack-reference.ts`, raw general subtraction). Intersection and disconnected cutters are covered below. [fix-solid-cut-closure](../openspec/changes/fix-solid-cut-closure/proposal.md), [construct-coat-rack-sole-directly](../openspec/changes/archive/2026-12-27-construct-coat-rack-sole-directly/proposal.md) |
| The four-cylinder disconnected cutter leaves open edges in the plate. Intersecting the coat-rack hub with a box also leaves open edges. | Fixed: disconnected components are geometrically ordered before sequential clipping, seam weld/stitch tolerances are scale-aware with micro-hole filling in polygon conversion, and single-plane intersections derive their cap from the retained surface like truncating subtractions. Four-cylinder plate: 10,880 faces (native) / 9,212 faces (WASM union order), 0 boundary/non-manifold edges, volume 14,250.66 vs analytic 14,250.67, deterministic across runs and component orders (previously 8k–17k faces and 9–27 boundary edges, varying per process); timings ≈0.95 s for the full native four-cylinder regression in a debug build (three subtractions) and ≈0.41 s for one WASM build (three unions + subtract). Hub tip intersection: closed with sockets preserved, ≈40 ms via WASM (previously 222+ boundary edges). CLI closure verified by compiling `example/coat-rack.sculpt.ts` to STL: 8,134 triangles (direct sole construction; the frozen ts-csg box-cut reference produces 8,248), 0 non-manifold edges, 0 unmatched directed edges, volume 313,433.02 mm³. [fix-boolean-closure-regressions](../openspec/changes/fix-boolean-closure-regressions/proposal.md) |
| Planar mesh repair can fail in the bundled CLI when invoking Earcut. | [Planned](../openspec/changes/fix-packaged-cli-mesh-repair/proposal.md) |
| Triangulation robustness for complex concave polygons, nested holes, self-intersections, and nearly degenerate triangles. | Unplanned |

## Modeling

| Operation | Scope | Priority | Status |
|---|---|---|---|
| 3D fillet and chamfer | Round and bevel edges on qualifying planar-faceted solids. | High | [Planned](../openspec/changes/add-solid-fillet-chamfer/proposal.md) |
| Shell and hollow | Hollow a solid to a specified wall thickness. | High | [Planned](../openspec/changes/add-shell-hollow/proposal.md) |
| Multi-section solid loft | Connect ordered closed profiles positioned in 3D, with optional caps. For example, loft the coat-rack foot’s horizontal pad profiles into tilted neck profiles, then subtract the blind socket. | — | [Planned](../openspec/changes/add-solid-loft/proposal.md) |
| Text-to-contour | Turn glyph outlines into 2D contours. | High | [Planned](../openspec/changes/add-text-to-contour/proposal.md) |
| NURBS | Sample NURBS curves into contours. | High | Unplanned |
| Projection | Project a mesh onto a plane as a 2D contour. | Medium | [Planned](../openspec/changes/add-mesh-projection-and-thickening/proposal.md) |
| Thicken | Give a planar open surface a specified thickness. | Medium | [Planned](../openspec/changes/add-mesh-projection-and-thickening/proposal.md) |
| Subdivision and decimation | Refine triangle meshes or reduce their triangle count while preserving topology. | Medium | [Planned](../openspec/changes/add-mesh-subdivision-and-decimation/proposal.md) |
| Non-manifold resolution | Separate unambiguous non-manifold vertex fans or shared edges. | Medium | [Planned](../openspec/changes/extend-mesh-repair-topology/proposal.md) |
| Non-planar hole filling | Cap supported non-planar boundary loops. | Low | [Planned](../openspec/changes/extend-mesh-repair-topology/proposal.md) |
| Nonlinear bend and twist | Deform a mesh along a nonlinear bend or twist. | Low | Unplanned |
| Contour from image | Trace a bitmap into vector contours. | Low | Unplanned |
| Edge split and weld | Edit mesh topology at edges. | Low | Unplanned |

## Tessellation controls

| Gap | Status |
|---|---|
| Chordal deviation (`tolerance`), angular tolerance (`angleTolerance`), and minimum sampled edge length (`minEdgeLength`). | Delivered: global generation controls (default `0`, disabled) resolved through one shared tessellation rule in `src/core/tessellation.ts` for shapes, curves, curved primitives, fillet arcs and twist/rotation extrusion sampling. |
| Apply `maxEdgeLength` to automatically sampled curved primitives and contours. | [Planned](../openspec/changes/extend-maximum-edge-length-sampling/proposal.md) |

## Performance

| Gap | Status |
|---|---|
| Repeatable benchmarks for parameter edits, preview stages, and multi-cutter subtraction. | Done: `npm run benchmark` reports cold/warmed stage timings and exact geometry/topology metrics for the coat-rack hub parameter sequence and the four-cylinder cut — see [benchmarks.md](./benchmarks.md). |
| Transfer packed mesh data directly to the preview, move diagnostics and statistics off the main thread, and avoid unnecessary edge and grid rebuilds. | [Planned](../openspec/changes/optimize-preview-mesh-pipeline/proposal.md) |
| Reuse unchanged computed geometry across parameter edits. | [Planned](../openspec/changes/cache-preview-computations-across-parameters/proposal.md) |
| Measure batched math WASM and numeric vertex indexing, and evaluate the extrusion fallback policy. | [Planned evaluation](../openspec/changes/evaluate-geometry-backend-optimizations/proposal.md) |
| Benchmark repeated mesh unions separately from preview rendering. Consider GPU geometry computation if measurements show a remaining parallelizable bottleneck. | Unplanned |

## Import and export

Unplanned formats include STEP (AP203/AP214), IGES, 3MF, glTF/GLB, Collada (DAE), and PLY.

## Workflow and UX

| Gap | Scope | Status |
|---|---|---|
| Constraints | Dimensional and geometric constraints with a solver. | Unplanned |
| Interactive sketching | Sketch plane selection, line/arc/circle/spline drawing, dimension-driven editing, and extrusion from sketches. | Unplanned |
| Undo and redo | Operation history and rollback. | Unplanned |
| Measurement | Distances and angles between points, edges, and faces. | Unplanned |
| Snapping | Grid, endpoint, midpoint, center, intersection, tangent, and perpendicular snapping. | Unplanned |
| Selection | Viewport picking for objects, faces, edges, and vertices, with multi-select and filters. | Unplanned |
| Model organization | Layers, named objects, groups, components, and transform hierarchies. | Unplanned |
| Parameter editor | Expressions, dependent updates, and user-defined parameters. | Unplanned |

## Test coverage

Unplanned gaps include broader 2D and 3D geometry coverage, Vue component tests, and end-to-end coverage for viewer interaction and import/export menus. Add undo and redo coverage when the workflow exists.
