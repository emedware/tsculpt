# Modeling and workflow backlog

This inventory records candidate improvements. Check current code and active OpenSpec changes before scheduling an item.

Implemented operations and behaviors are described in the [specs](../openspec/specs): [solid booleans](../openspec/specs/solid-booleans/spec.md), [solid intersection](../openspec/specs/solid-intersection/spec.md), [contour offset](../openspec/specs/contour-offset/spec.md), [convex hull](../openspec/specs/convex-hull/spec.md), [mesh validation](../openspec/specs/mesh-validation/spec.md), [mesh repair](../openspec/specs/mesh-repair/spec.md), [mesh export](../openspec/specs/mesh-export/spec.md), [computed runtime](../openspec/specs/computed-runtime/spec.md) and [parameter controls](../openspec/specs/parameter-controls/spec.md). The [geometry model](geometry-model.md) explains how curves and primitives are sampled to vertices before operations.

## 📌 Planned quick-wins (active OpenSpec changes)

The following quick-win items are planned as active OpenSpec changes, listed in the order they should be operated (not by their backlog order). They are proposed but not implemented yet; see `openspec/changes/`.

| Order | Change | Backlog item | Capability | Scope note |
|---|---|---|---|---|
| 1 | [`01-add-mirror`](../openspec/changes/01-add-mirror/proposal.md) | Mirror (3D + 2D) | `mirror` | Reflection with winding restoration |
| 2 | [`02-add-bezier-spline-curves`](../openspec/changes/02-add-bezier-spline-curves/proposal.md) | Bezier / Spline curves | `parametric-curves` | Cubic Bezier, Catmull-Rom, cubic B-spline; NURBS excluded |
| 3 | [`03-add-array-pattern`](../openspec/changes/03-add-array-pattern/proposal.md) | Array / Pattern | `geometry-patterns` | Linear, grid, circular; mesh merge mode without booleans |
| 4 | [`04-add-polygon-smoothing`](../openspec/changes/04-add-polygon-smoothing/proposal.md) | Polygon smoothing | `polygon-smoothing` | Chaikin corner cutting |
| 5 | [`05-add-polygon-simplification`](../openspec/changes/05-add-polygon-simplification/proposal.md) | Polygon simplification | `polygon-simplification` | Douglas–Peucker on closed rings, minimum 3 vertices |
| 6 | [`06-add-mesh-normals`](../openspec/changes/06-add-mesh-normals/proposal.md) | Normal computation | `mesh-normals` | Face normals and area-weighted vertex normals |
| 7 | [`07-add-mesh-smoothing`](../openspec/changes/07-add-mesh-smoothing/proposal.md) | Mesh smoothing | `mesh-smoothing` | Laplacian only; Taubin out of scope |
| 8 | [`08-add-polygon-fillet-chamfer`](../openspec/changes/08-add-polygon-fillet-chamfer/proposal.md) | Polygon fillet/chamfer | `polygon-fillet-chamfer` | 2D only; 3D fillet/chamfer remains unplanned |
| 9 | [`09-add-mesh-section`](../openspec/changes/09-add-mesh-section/proposal.md) | Section / Slice | `mesh-section` | Closed loops in a deterministic 2D plane frame; open chains dropped |
| 10 | [`10-add-control-parameters`](../openspec/changes/10-add-control-parameters/proposal.md) | Missing control parameters | `control-parameters` | `maxEdgeLength` only; `tolerance`/`angleTolerance`/`minEdgeLength` deferred |

## Geometry follow-up

Remaining geometry follow-up: subtraction with a **disconnected cutter**, such as a plate minus the union of four cylinders. The original inventory reported incorrect results for this case, and the native `subtract_four_cylinders_from_plate` test still finds boundary edges in the decomposed-difference path (asserted only as a bounded regression count, not yet closed). See the [CSG testing plan](../plans/ts-csg-testing.md) and [WASM design](../plans/ts-csg-wasm.md).

## Potential modeling additions

### No Fillet / Chamfer (3D)

No edge/vertex rounding or beveling exists for 3D meshes. This is the most-requested CAD operation.

- **2D polygon fillet/chamfer** is ✅ implemented (order 8, [`08-add-polygon-fillet-chamfer`](../openspec/changes/08-add-polygon-fillet-chamfer/proposal.md)): `APolygon.fillet(radius, segments?)` / `APolygon.chamfer(distance)` and `AContour.fillet(...)` / `AContour.chamfer(...)`, also available on the computed facades.
- **3D edge/vertex fillet/chamfer** remains unplanned.

### No Shell / Hollow

No operation to make a solid mesh hollow with a specified wall thickness (`shell(mesh, thickness)`).

---

## 🔵 Significant Modeling Operations Missing

### 3D Operations

| Operation | Description | Priority |
|---|---|---|
| **Mirror** | Mirror meshes across an arbitrary plane (`AMesh.mirror`/`mirrorX`/`mirrorY`/`mirrorZ`) and contours across an arbitrary line (`AContour.mirror`), with winding restored | High · ✅ implemented ([`01-add-mirror`](../openspec/changes/01-add-mirror/proposal.md)) |
| **Array / Pattern** | Linear, circular, or grid pattern duplication (`AMesh`/`AContour` `linearArray`/`gridArray`/`circularArray`; mesh merge mode without booleans) | High · ✅ implemented (order 3, [`03-add-array-pattern`](../openspec/changes/03-add-array-pattern/proposal.md)) |
| **Projection** | 3D mesh → 2D contour projection onto a plane | Medium |
| **Section / Slice** | Cut mesh with a plane → cross-section contour (`AMesh.section(normal, origin?)`) | Medium · ✅ implemented (order 9, [`09-add-mesh-section`](../openspec/changes/09-add-mesh-section/proposal.md)) |
| **Thicken** | Convert a surface/thin mesh into a solid with thickness | Medium |
| **Bend / Twist (non-linear)** | Non-linear deformations beyond the linear-extrude twist | Low |

### 2D / Contour Operations

| Operation | Description | Priority |
|---|---|---|
| **Bezier / Spline curves** | Parametric curves (cubic Bezier, Catmull-Rom, cubic B-spline, NURBS) → contour | High · 🟡 partially implemented (order 2, [`02-add-bezier-spline-curves`](../openspec/changes/archive/2026-12-26-02-add-bezier-spline-curves/proposal.md); cubic Bezier, Catmull-Rom and cubic B-spline done, NURBS remains) |
| **Text-to-contour** | Vectorize text strings into 2D contours | High |
| **Polygon fillet/chamfer** | Per-vertex rounding on polygons (`APolygon.fillet`/`chamfer`, `AContour.fillet`/`chamfer`) | Medium · ✅ implemented (order 8, [`08-add-polygon-fillet-chamfer`](../openspec/changes/08-add-polygon-fillet-chamfer/proposal.md); 2D only — 3D fillet/chamfer remains) |
| **Polygon simplification** | Douglas-Peucker vertex reduction for closed rings (`APolygon.simplify`/`AContour.simplify`, minimum 3 vertices) | Medium · ✅ implemented (order 5, [`05-add-polygon-simplification`](../openspec/changes/05-add-polygon-simplification/proposal.md)) |
| **Polygon smoothing** | Chaikin subdivision for curve smoothing (`APolygon.smooth`/`AContour.smooth`) | Medium · ✅ implemented (order 4, [`04-add-polygon-smoothing`](../openspec/changes/04-add-polygon-smoothing/proposal.md)) |
| **Contour from image** | Bitmap tracing → vector contour | Low |

### Mesh Operations

Mesh validation/analysis, mesh repair and post-boolean degenerate-face cleanup are implemented (see [mesh validation](../openspec/specs/mesh-validation/spec.md), [mesh repair](../openspec/specs/mesh-repair/spec.md) and [solid booleans](../openspec/specs/solid-booleans/spec.md)). Remaining repair follow-up: non-planar boundary loops and non-manifold topology.

| Operation | Description | Priority |
|---|---|---|
| **Subdivision surface** | Catmull-Clark, Loop, or √3 subdivision | Medium |
| **Mesh decimation** | Polygon reduction for LOD generation | Medium |
| **Non-planar hole filling** | Fill boundary loops that are not planar or unambiguous — repair currently leaves them open and reports them | Low |
| **Non-manifold resolution** | Resolve edges shared by >2 faces, split non-manifold vertices — not yet implemented | Medium |
| **Mesh smoothing** | Laplacian smoothing (`AMesh.smooth({ factor, iterations, boundary })`; boundary vertices fixed by default, `'smooth'` moves them) | Medium · ✅ implemented (order 7, [`07-add-mesh-smoothing`](../openspec/changes/07-add-mesh-smoothing/proposal.md); Laplacian only, Taubin volume-preserving smoothing out of scope) |
| **Normal computation** | Compute per-face or per-vertex normals (`AMesh.faceNormals`/`AMesh.vertexNormals`, computed on demand, area-weighted for vertices) | Medium · ✅ implemented (order 6, [`06-add-mesh-normals`](../openspec/changes/06-add-mesh-normals/proposal.md)) |
| **Edge split / weld** | Mesh topology editing | Low |

**Files:**
- [`src/core/geometry-utils.ts`](../src/core/geometry-utils.ts) — `analyzeGeometry()`, `faceNormals()`, `vertexNormals()`, `smoothMesh()`, `repairMesh()`, `removeDegenerateFaces()`, `fillHoles()`, `RepairReport`
- [`src/core/types/mesh.ts`](../src/core/types/mesh.ts) — `AMesh.analyze()`, `AMesh.repair()`, `AMesh.faceNormals()`, `AMesh.vertexNormals()` and `AMesh.smooth()` methods

---

## 🟠 Import / Export Gaps

STL, OBJ, DXF, SVG, AMF and X3D are wired through [`jscadGen`](../src/io/jscadGen.ts) ([`src/io/index.ts`](../src/io/index.ts)). The viewer exports STL, OBJ, AMF and X3D for 3D meshes ([`EntryViewer.vue`](../src/client/components/EntryViewer.vue)); the CLI accepts all six formats.

### Formats Not Available

| Format | Notes |
|---|---|
| **STEP** (AP203/AP214) | The standard CAD exchange format — absent |
| **IGES** | Legacy CAD format — absent |
| **3MF** | Modern 3D manufacturing format — absent |
| **GLTF / GLB** | Web-standard 3D format — absent |
| **Collada (DAE)** | Interchange format — absent |
| **PLY** | Point cloud / mesh format — absent |

**Files involved:**
- [`src/io/generator.ts`](../src/io/generator.ts) — likely IO entry point, needs review
- [`src/io/index.ts`](../src/io/index.ts) — IO barrel

---

## 🟡 Algorithm Robustness & Performance

### Caching and optimization

- Cache partial computation results across parameter edits (for example content-addressed/hash-based reuse of unchanged sub-results between different parameter values). Per-node memoization within a render already exists in the computed runtime ([builders.md](builders.md), [computed-runtime](../openspec/specs/computed-runtime/spec.md)); cross-parameter partial-result caching remains the gap.
- Profile representative sculpts after launch and optimize the measured bottlenecks in geometry computation and preview.
- Profile the preview data path for large meshes: the worker packs geometry into typed arrays in [`pack.ts`](../src/client/lib/pack.ts), the UI converts those arrays back into `Vector3` and face objects, and [`Viewer.vue`](../src/client/components/Viewer.vue) builds GPU buffers from them again. If conversion or transfer is significant, keep typed arrays through the preview path and avoid unnecessary copies; retain object-based mesh access where analysis, repair, and export need it.
- After array/pattern is implemented, benchmark repeated mesh unions separately from preview rendering. Consider GPU geometry computation only if representative large, interactive workloads remain limited by parallelizable work after CPU/WASM and data-path improvements.

### WASM Integration Issues

| Issue | Details |
|---|---|
| **Extrusion WASM fallback** | [`extrusion.ts`](../src/core/types/extrusion.ts) logs `console.warn('WASM extrusion failed, falling back to JS')` — JS fallback doesn't use the WASM math crate either. The real-backend suite (`npm run test:integration`) now fails loudly instead of silently accepting this fallback |
| **WASM Math crate** | [`crates/ts-math/`](../crates/ts-math/) is wrapped by [`src/algorithms/ts-math.ts`](../src/algorithms/ts-math.ts) (Node byte-init; JS-namespace exports) and covered by `src/integration/math.integration.test.ts` + native cargo tests, but is not yet wired into core transforms, which remain pure JS |
| **WASM Extrude crate** | [`crates/ts-extrude/`](../crates/ts-extrude/) is the primary extrusion path (see `src/integration/extrusion.integration.test.ts`); the JS fallback still exists for init failures |

### Triangulation

The current triangulation goes through DI → likely JSCAD or earcut. No robustness guarantees for:
- Complex concave polygons with many vertices
- Deeply nested hole hierarchies
- Self-intersecting contours
- Nearly-degenerate triangles

---

## 🟢 Workflow & UX Gaps

### Constraint System

No geometric constraint engine. A production CAD needs:
- Dimensional constraints (distance, angle, radius)
- Geometric constraints (parallel, perpendicular, coincident, concentric, tangent, collinear, equal-length, equal-radius, horizontal, vertical)
- Constraint solver (iterative or graph-based)

### Sketching System

No interactive 2D sketch → contour workflow. Missing:
- Sketch plane selection
- Interactive line/arc/circle/spline drawing
- Dimension-driven sketching
- Sketch → contour extrusion pipeline

### Undo / Redo

No operation history stack. All mutations are immediate with no rollback.

### Measurement

No built-in measurement tools for distances or angles between points/edges/faces. Mesh statistics are available through `AMesh.analyze()` and shown in the Status panel (bounding-box dimensions, surface area, volume); `AMesh.bbox()` queries the bounding box programmatically.

### Snapping

No snap system:
- Grid snap
- Endpoint / midpoint / center snap
- Intersection snap
- Tangent / perpendicular snap

### Selection / Picking

No 3D viewport selection:
- No raycasting for object selection
- No face/edge/vertex picking
- No multi-select or selection filters

### Layer / Grouping

No model organization:
- No layers
- No groups / components
- No transform hierarchy
- No naming of objects

### Parameter Editor

The UI components at [`src/client/components/Parameter.vue`](../src/client/components/Parameter.vue) and [`src/client/components/Parameters.vue`](../src/client/components/Parameters.vue) support parameter grouping (`@group` metadata) and live slider values. Missing:
- Parameter expression support (e.g., `width = height * 2`)
- Parameter dependencies and cascade updates
- User-defined parameters

---

## 🟣 API Design / DX Gaps

### Missing Control Parameters

Available global generation parameters ([`src/core/globals.ts`](../src/core/globals.ts)):
- `grain` — the chordal tolerance control (smallest straight-line approximation for curves)
- `maxEdgeLength` — cap on edge length in tessellation — ✅ implemented (order 10, [`10-add-control-parameters`](../openspec/changes/10-add-control-parameters/proposal.md)): global `generation.maxEdgeLength` (default 0 = disabled; non-positive/non-finite treated as disabled) bounds adaptive `extrude()` sampling when `sampling.maxSegmentLength` is not provided, refining uniform samples (including closed/curved paths) so consecutive sampled path origins stay within the cap; otherwise the legacy `grain` sample count is preserved; exposed in the parameters panel via `globalsConfig` (`Decimal`, args `[0, 100]`)

Curves and curved primitives are sampled to vertices when constructed, before operations (see the [geometry model](geometry-model.md)); `grain`, per-constructor `segments` and `maxEdgeLength` therefore control precision up front.

Remaining deferred controls:
- `tolerance` — chordal deviation for curve approximation (deferred: `grain` already covers chordal approximation; a separate overlapping control needs a design decision)
- `angleTolerance` — maximum angle between adjacent faces (deferred: needs new tessellation algorithm support)
- `minEdgeLength` — prevent degenerate edges (deferred: needs new tessellation algorithm support)

---

## 🧪 Test Coverage Gaps

E2E covers console errors ([`console-errors.spec.ts`](../e2e/console-errors.spec.ts)), parameter slider commits ([`parameter-slider.spec.ts`](../e2e/parameter-slider.spec.ts)) and constant-export parameter re-rendering ([`computed-exports.spec.ts`](../e2e/computed-exports.spec.ts)). Remaining gaps:
- 2D shape and 3D geometry coverage in [`src/core/geometry.test.ts`](../src/core/geometry.test.ts) is partial (circle, square, grain; cylinder, torus, box).
- No Vue component tests; UI behaviour is covered through Playwright e2e only.
- Broader e2e workflows (viewer interaction, import/export menus, undo/redo) are not covered.

---

## 📋 Summary — Priority Ranking

### Tier 1: Must-Have (unblocks basic CAD workflow)

| # | Feature | Reason |
|---|---|---|
| 1 | Add 3D fillet/chamfer (2D polygon fillet/chamfer ✅ implemented, order 8) | Most-requested CAD operation |

### Tier 2: Should-Have (significantly improves capability)

| # | Feature | Reason |
|---|---|---|
| 2 | Add shell/hollow | Needed for 3D printing, lightweight parts |
| 3 | Add mirror | Symmetry is universal in CAD — ✅ implemented (order 1) |
| 4 | Add array/pattern | Duplication is a basic workflow — ✅ implemented (order 3) |
| 5 | Add text-to-contour | Essential for labels, logos, text parts |
| 6 | Add Bezier/spline curves | Needed for organic shapes — 🟡 partially implemented (order 2; NURBS remains) |

### Tier 3: Nice-to-Have (enhances polish)

| # | Feature |
|---|---|
| 7 | Subdivision surfaces |
| 8 | Mesh decimation |
| 9 | Normal computation — ✅ implemented (order 6) |
| 10 | Undo/redo |
| 11 | Constraint system |
| 12 | Measurement tools |
| 13 | Snapping |
| 14 | Non-manifold resolution (edges shared by >2 faces) |
| 15 | Additional export formats (STEP, 3MF, GLTF) |

Planned quick-wins outside the ranking above: polygon smoothing (order 4), polygon simplification (order 5), mesh smoothing (order 7), 2D polygon fillet/chamfer (order 8), section/slice (order 9), and control parameters (order 10). See the planned quick-wins table at the top of this document.
