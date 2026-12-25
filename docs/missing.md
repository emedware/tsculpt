# Modeling and workflow backlog

This inventory records candidate improvements. Check current code and active OpenSpec changes before scheduling an item.

Implemented operations are described in [solid booleans](../openspec/specs/solid-booleans/spec.md) and [contour offset](../openspec/specs/contour-offset/spec.md).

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

Watertight through-hole subtraction is done (`ensure-watertight-csg-subtraction`): the box-minus-cylinder reference model is closed and consistently oriented, enforced by a native fixture and the packaged CLI regression. The coplanar box intersection regression also passes.

Remaining geometry follow-up: subtraction with a **disconnected cutter**, such as a plate minus the union of four cylinders. The original inventory reported incorrect results for this case, and the native `subtract_four_cylinders_from_plate` test still finds boundary edges in the decomposed-difference path (asserted only as a bounded regression count, not yet closed). See the [CSG testing plan](../plans/ts-csg-testing.md) and [WASM design](../plans/ts-csg-wasm.md).

## Potential modeling additions

### No Fillet / Chamfer

No edge/vertex rounding or beveling exists for either 2D contours or 3D meshes. This is the most-requested CAD operation.

- **2D polygon fillet/chamfer** is planned in [`08-add-polygon-fillet-chamfer`](../openspec/changes/08-add-polygon-fillet-chamfer/proposal.md) (operation order 8).
- **3D edge/vertex fillet/chamfer** remains unplanned.

### No Shell / Hollow

No operation to make a solid mesh hollow with a specified wall thickness (`shell(mesh, thickness)`).

---

## 🔵 Significant Modeling Operations Missing

### 3D Operations

| Operation | Description | Priority |
|---|---|---|
| **Mirror** | Mirror meshes across an arbitrary plane | High · 📋 planned (order 1, [`01-add-mirror`](../openspec/changes/01-add-mirror/proposal.md)) |
| **Array / Pattern** | Linear, circular, or grid pattern duplication | High · 📋 planned (order 3, [`03-add-array-pattern`](../openspec/changes/03-add-array-pattern/proposal.md)) |
| **Projection** | 3D mesh → 2D contour projection onto a plane | Medium |
| **Section / Slice** | Cut mesh with a plane → cross-section contour | Medium · 📋 planned (order 9, [`09-add-mesh-section`](../openspec/changes/09-add-mesh-section/proposal.md)) |
| **Thicken** | Convert a surface/thin mesh into a solid with thickness | Medium |
| **Bend / Twist (non-linear)** | Non-linear deformations beyond the linear-extrude twist | Low |

### 2D / Contour Operations

| Operation | Description | Priority |
|---|---|---|
| **Bezier / Spline curves** | Parametric curves (cubic Bezier, B-spline, NURBS) → contour | High · 📋 planned (order 2, [`02-add-bezier-spline-curves`](../openspec/changes/02-add-bezier-spline-curves/proposal.md); NURBS excluded) |
| **Text-to-contour** | Vectorize text strings into 2D contours | High |
| **Polygon fillet/chamfer** | Per-vertex rounding on polygons | Medium · 📋 planned (order 8, [`08-add-polygon-fillet-chamfer`](../openspec/changes/08-add-polygon-fillet-chamfer/proposal.md); 2D only) |
| **Polygon simplification** | Douglas-Peucker or similar vertex reduction | Medium · 📋 planned (order 5, [`05-add-polygon-simplification`](../openspec/changes/05-add-polygon-simplification/proposal.md)) |
| **Polygon smoothing** | Chaikin subdivision for curve smoothing | Medium · 📋 planned (order 4, [`04-add-polygon-smoothing`](../openspec/changes/04-add-polygon-smoothing/proposal.md)) |
| **Contour from image** | Bitmap tracing → vector contour | Low |

### Mesh Operations

Advanced repair follow-up includes safely handling non-planar boundary loops and resolving non-manifold topology. The table below describes the current repair capabilities and remaining gaps.

| Operation | Description | Priority |
|---|---|---|
| **Mesh validation / analysis** | Watertight/manifold check, printability assessment, volume/surface area — exposed via `AMesh.analyze()` and wired into the UI (Statistics panel + Viewer badge + pre-export dialog) | ✅ Done |
| **Subdivision surface** | Catmull-Clark, Loop, or √3 subdivision | Medium |
| **Mesh decimation** | Polygon reduction for LOD generation | Medium |
| **Mesh repair** | Hole-filling (triangulate simple planar boundary loops by projecting onto their plane and earcut-triangulating; no new vertices), adjacency-based orientation consistency (re-winds locally reversed triangles, flips components with negative signed volume), degenerate face removal — `AMesh.repair()` with one-click Repair button on Viewer badge + undoable toast. Ambiguous, self-intersecting, or non-planar boundary loops are left open and reported in `RepairReport.issues` with `reoriented`/`issues` counts; faces with invalid indices or non-finite vertices are dropped and reported instead of throwing, zero-area is judged scale-independently (small valid triangles survive), non-orientable components are returned unchanged while non-manifold edges are reported separately, and `fillHoles` no longer appends centroid vertices, so caps reuse the existing ring vertices | ✅ Mostly done |
| **Non-manifold resolution** | Resolve edges shared by >2 faces, split non-manifold vertices — not yet implemented | Medium |
| **Mesh smoothing** | Laplacian or Taubin smoothing | Medium · 📋 planned (order 7, [`07-add-mesh-smoothing`](../openspec/changes/07-add-mesh-smoothing/proposal.md); Laplacian only, Taubin out of scope) |
| **Normal computation** | Compute per-face or per-vertex normals | Medium · 📋 planned (order 6, [`06-add-mesh-normals`](../openspec/changes/06-add-mesh-normals/proposal.md)) |
| **Edge split / weld** | Mesh topology editing | Low |
| **Boolean cleanup** | Degenerate face removal after boolean ops | Low |

**Files:**
- [`src/core/geometry-utils.ts`](../src/core/geometry-utils.ts) — `analyzeGeometry()`, `GeometryStats`, `Printability`, `repairMesh()`, `repairNormals()`, `removeDegenerateFaces()`, `fillHoles()`, `RepairReport`
- [`src/core/types/mesh.ts`](../src/core/types/mesh.ts) — `AMesh.analyze()` and `AMesh.repair()` methods
- [`src/client/components/Parameters.vue`](../src/client/components/Parameters.vue) — Statistics panel with mesh health
- [`src/client/components/Viewer.vue`](../src/client/components/Viewer.vue) — Mesh-health badge + Repair button
- [`src/client/components/EntryViewer.vue`](../src/client/components/EntryViewer.vue) — Export menu + repair orchestration with undo toast

---

## 🟠 Import / Export Gaps

### Libraries Installed and Wired

All 6 JSCAD format libraries are connected in [`src/io/index.ts`](../src/io/index.ts) via the generic [`jscadGen`](../src/io/jscadGen.ts) adapter:

| Format | npm Package | Status |
|---|---|---|
| STL | `@jscad/stl-deserializer`, `@jscad/stl-serializer` | ✅ Wired ([`src/io/index.ts`](../src/io/index.ts)) |
| OBJ | `@jscad/obj-deserializer`, `@jscad/obj-serializer` | ✅ Wired ([`src/io/index.ts`](../src/io/index.ts)) |
| DXF | `@jscad/dxf-deserializer`, `@jscad/dxf-serializer` | ✅ Wired ([`src/io/index.ts`](../src/io/index.ts)) |
| SVG | `@jscad/svg-deserializer`, `@jscad/svg-serializer` | ✅ Wired ([`src/io/index.ts`](../src/io/index.ts)) |
| AMF | `@jscad/amf-deserializer`, `@jscad/amf-serializer` | ✅ Wired ([`src/io/index.ts`](../src/io/index.ts)) |
| X3D | `@jscad/x3d-deserializer`, `@jscad/x3d-serializer` | ✅ Wired ([`src/io/index.ts`](../src/io/index.ts)) |

No new IO wiring is needed. The formats already work through the [`jscadGen`](../src/io/jscadGen.ts) adapter pattern, which handles the JSCAD geometry ↔ MeshData conversion.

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

- Cache partial computation results so unchanged parts of a sculpt can be reused when parameters change.
- Profile representative sculpts after launch and optimize the measured bottlenecks in geometry computation and preview.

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

No built-in measurement tools:
- Distance between points/edges/faces
- Angle between edges/faces
- Surface area / volume
- Bounding box querying (partially present in [`mesh.ts`](../src/core/types/mesh.ts) as `bbox()` but not exposed as a tool)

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

### Viewer Toolbar

- Rework the right-hand Properties toolbar. Show the current slider value while dragging, and evolve the Statistics section into a Status section with watertightness, printability, manifold checks and repair actions.

### Parameter Editor

The UI components at [`src/client/components/Parameter.vue`](../src/client/components/Parameter.vue) and [`src/client/components/Parameters.vue`](../src/client/components/Parameters.vue) exist but appear basic. Missing:
- Parameter expression support (e.g., `width = height * 2`)
- Parameter dependencies and cascade updates
- User-defined parameters
- Parameter groups / categories

---

## 🟣 API Design / DX Gaps

### Missing Control Parameters

Only `grain` is available as a global generation parameter ([`src/core/globals.ts`](../src/core/globals.ts)). Missing user-facing controls:
- `tolerance` — chordal deviation for curve approximation (deferred: `grain` currently covers chordal approximation; a separate control needs a design decision)
- `angleTolerance` — maximum angle between adjacent faces (deferred: needs tessellation algorithm support)
- `maxEdgeLength` — cap on edge length in tessellation — 📋 planned in [`10-add-control-parameters`](../openspec/changes/10-add-control-parameters/proposal.md) (operation order 10)
- `minEdgeLength` — prevent degenerate edges (deferred: needs tessellation algorithm support)

### Computed System

Audit remaining public APIs for migration from `PromiseChain` to the [computed architecture](builders.md).

---

## 🧪 Test Coverage Holes

| Area | Test File | Coverage |
|---|---|---|
| 2D shapes | [`src/core/geometry.test.ts`](../src/core/geometry.test.ts) | ✅ Partial (circle, square, grain) |
| 3D geometries | [`src/core/geometry.test.ts`](../src/core/geometry.test.ts) | ✅ Partial (cylinder, torus, box) |
| Extrusion | [`src/core/types/extrusion.test.ts`](../src/core/types/extrusion.test.ts) | ✅ Partial |
| Loft | [`src/core/types/extrusion/loft.test.ts`](../src/core/types/extrusion/loft.test.ts) | ✅ Exists |
| Expression system | [`src/core/expression/expression.test.ts`](../src/core/expression/expression.test.ts), [`expression/linear.test.ts`](../src/core/expression/linear.test.ts) | ✅ Good |
| Computed system | [`src/core/computed/runtime.test.ts`](../src/core/computed/runtime.test.ts), [`decorators.test.ts`](../src/core/computed/decorators.test.ts) | ✅ Good |
| E2E | [Console errors](../e2e/console-errors.spec.ts) | Basic smoke checks |

Review integration coverage for boolean, contour, mesh, I/O and algorithm behavior. Include the Rust CSG tests and [I/O tests](../src/io/jscadGen.test.ts) in the assessment.

---

## 📋 Summary — Priority Ranking

### Tier 1: Must-Have (unblocks basic CAD workflow)

| # | Feature | Reason |
|---|---|---|
| 1 | Add fillet/chamfer | Most-requested CAD operation |

### Tier 2: Should-Have (significantly improves capability)

| # | Feature | Reason |
|---|---|---|
| 2 | Add shell/hollow | Needed for 3D printing, lightweight parts |
| 3 | Add mirror | Symmetry is universal in CAD — 📋 planned (order 1) |
| 4 | Add array/pattern | Duplication is a basic workflow — 📋 planned (order 3) |
| 5 | Add text-to-contour | Essential for labels, logos, text parts |
| 6 | Add Bezier/spline curves | Needed for organic shapes — 📋 planned (order 2) |

### Tier 3: Nice-to-Have (enhances polish)

| # | Feature |
|---|---|
| 7 | Subdivision surfaces |
| 8 | Mesh decimation |
| 9 | Normal computation — 📋 planned (order 6) |
| 10 | Undo/redo |
| 11 | Constraint system |
| 12 | Measurement tools |
| 13 | Snapping |
| 14 | Non-manifold resolution (edges shared by >2 faces) |
| 15 | Additional export formats (STEP, 3MF, GLTF) |
| 16 | Test coverage for booleans, contours, and mesh operations |

Planned quick-wins outside the ranking above: polygon smoothing (order 4), polygon simplification (order 5), mesh smoothing (order 7), 2D polygon fillet/chamfer (order 8), section/slice (order 9), and control parameters (order 10). See the planned quick-wins table at the top of this document.
