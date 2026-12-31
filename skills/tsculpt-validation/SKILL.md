---
name: tsculpt-validation
description: "Check tsculpt models for size, volume, open or non-manifold edges and orientation; use analyze()/repair(), face/vertex normals, section(), project()/thicken(), smooth(), subdivide()/decimate(), and diagnose boolean closure."
---

# Verify tsculpt geometry and dimensions

Look up signatures, option types, and methods in the local [tsculpt API reference](../tsculpt-modeling/api-reference.md).

Run the project's type check if available. The CLI transpiles without a full type check. Compile to a fresh binary STL. Run `node <skill-directory>/scripts/check-stl.mjs part.stl 20 10 4` using this skill's actual path and expected XYZ dimensions. Omit the three numbers for diagnostics. The example should have volume 800.

Allow for serialization rounding (the dimension check accepts the larger of 0.001 model units or 0.001%). Curved surfaces can undershoot nominal bounds because curves are approximated as vertices before operations; choose a finer `grain` or per-shape `segments` and recompile rather than expecting an operation to refine them. The [checker](scripts/check-stl.mjs) compares exact STL vertex coordinates, checks opposite edge use and positive total signed volume. Boolean results over closed solids in transverse contact are printable by default — the CSG adapter welds seams, eliminates split edges/T-junctions and drops zero-area faces reusing exact coordinates (see [CSG](../tsculpt-csg/SKILL.md)) — so a checker flag or a non-printable `analyze()` after a boolean means unresolved counts remain: look for the adapter's `unresolved counts after cleanup` diagnostic (naming boundary/non-manifold/orientation/degenerate counts; the mesh is returned, not thrown) and inspect the operands before repairing. Passing does not establish absence of intersections, correct clearances or manufacturability. Inspect unexpected boundaries before repairing geometry.

Inspect in code with `analyze()` on a resolved mesh (public constructors are computed facades — resolve with `.compute()` first, e.g. in an async function/script). It reports vertex/face counts, bounds, surface area, signed/absolute volume, watertight/manifold flags, `printability` (`'printable' | 'not-watertight' | 'non-manifold' | 'inconsistent-orientation' | 'degenerate'`), and counts/issues: `boundaryEdges`, `nonManifoldEdges`, `inconsistentOrientationEdges`, `degenerateFaces`, `invalidIndices`, `nonFiniteVertices`. Faces with invalid indices, non-finite vertices or zero area are excluded from totals and classify as `degenerate`; a merely reversed triangle stays in totals and classifies as `inconsistent-orientation`. The viewer Status panel shows the same analysis. During a managed evaluation, non-printable analysis records an error diagnostic (`mesh-invalid`, source `mesh-validation`) unless suppressed: `analyze({ diagnostics: 'silent' | 'warn' | 'auto' })`; clean meshes stay quiet and internal probe analyses use silent mode to avoid duplicates. Add explicit checks with `assert(condition).error`/`.warn`/`.info`, and the `info`, `warn` and `error` tagged templates from `tsculpt`; these record findings without throwing, in execution order, and leave geometry unchanged.

Read normals for shading/export debugging: `faceNormals()` (one unit normal per face, winding-signed, zero vector for degenerate faces) and `vertexNormals()` (area-weighted unit normals per vertex, zero for isolated/zero-net vertices). These are inspect-only — they do not modify the mesh. On computed facades they return computed values, so resolve first to print concrete arrays.

Keep named references across edits with `mesh.select(name, {kind: 'face'|'edge'|'vertex', …}, options?)` and `mesh.resolveSelection(handle, options?)` (or `resolveSelection(mesh, handle)`, base forms `nameSelectionBase`/`resolveSelectionBase`). Handles carry a snapshot and lineage; resolution propagates through placement, transforms, mirror, map, subdivide, decimate, cutByPlane, fillet, chamfer and shell. `tolerance` defaults to `1e-6`; position is used only to disambiguate tied candidates within that tolerance. Check `result.status`: `'resolved'` has `faces`/`edges`/`vertices`/`points`, `'ambiguous'` lists every candidate in `candidates` (e.g. face splits or identical loops), and `'lost'` is empty and never redirects (e.g. a trimmed vertex). Naming invalid/ambiguous criteria throws before producing geometry.

Cross-section to verify interiors/fits: `section(normal, origin?)` returns closed intersection loops as a 2D `Contour` in a deterministic plane frame (nested loops become holes, disjoint loops separate shapes; a miss or open chains yield empty/omitted loops; zero/non-finite normal throws). It inspects — it does not modify or return an exportable mesh; extrude the resolved contour (see [profiles](../tsculpt-profiles/SKILL.md)) to export a slice. `project(normal, origin?)` likewise returns the union footprint contour of all projected triangles (no duplicate regions) for layout/measurement.

Modify geometry only with the processing/repair operations, checking preconditions first:

- `repair(options?): {repaired, report}` — never mutates input. By default caps simple planar holes, re-winds locally reversed triangles, flips wholly reversed components outward, drops invalid/degenerate faces, and reports every action/skip in `report` (`issues`, `reoriented`, `holesFilled`, `normalsFlipped`, …). Opt in with `{fillNonPlanarHoles: true}` for supported non-planar loops and `{separateNonManifoldFans: true}` to split shells sharing a vertex/edge unambiguously; unsuitable holes are left open and named in `issues`, not thrown. Re-running repair is idempotent.
- `smooth({iterations, factor, boundary})` — Laplacian smoothing; topology unchanged, input unmutated. `factor` ∈ [0,1], `iterations` a non-negative integer (0 on either = unchanged); boundary vertices stay fixed by default, `boundary: 'smooth'` moves them. Expect closed meshes to shrink slightly.
- `subdivide(iterationsOrOptions?)` (standalone `subdivideMesh(mesh, iterations?)`) — Loop subdivision, each iteration ×4 triangles, preserving connectivity/boundary loops; non-manifold input throws.
- `decimate(targetTriangles)` or `decimate({targetTriangles})` — the target is required; calling `decimate()`/`decimate({})` without a positive-integer target throws (standalone `decimateMesh`/`decimateMeshDetailed`) — topology-preserving reduction toward `targetTriangles`; `decimateMeshDetailed` returns `{mesh, sourceTriangles, achievedTriangles, reachedTarget, stoppedReason: 'target'|'topology', collapses}` — check `stoppedReason` before assuming the target was met. Manifold input only.
- `thicken(thickness)` — turns a supported planar open patch (e.g. a `planarFace` or a triangulated `project` footprint laid flat) into a closed solid, stitching outer and hole rims; closed/non-planar/non-manifold/inconsistently-oriented patches and non-positive thickness throw. This is a modeling step — see [modeling](../tsculpt-modeling/SKILL.md).

Rule of thumb: `analyze`/`faceNormals`/`vertexNormals`/`section`/`project` inspect; `repair`/`smooth`/`subdivide`/`decimate`/`thicken` modify. After any boolean or repair, re-run `analyze()` and this skill's STL checker — closure means every undirected edge has exactly two oppositely-traversed faces (see [CSG](../tsculpt-csg/SKILL.md)).

Run `npx tsculpt dev -d .` from the model directory or use the existing preview. Inspect top, side and oblique views, check open bores and count repeated features. Compare extremes of editable controls. If a defect appears, isolate the first failing feature and recompile after correcting it. Report any unavailable checks explicitly.

## Working example

Save as `src/part.sculpt.ts` in the project and run `npx tsculpt compile src/part.sculpt.ts -f stl -o part.stl`. Use a fresh filename when needed.

```ts
import { box, v3 } from 'tsculpt'

export default function gauge() {
  return box({ radius: v3(10, 5, 2) })
}
```
