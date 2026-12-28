# Design

## Context

See `proposal.md` for motivation. The core already provides the pieces a shell operation needs: `faceNormals`/`vertexNormals` in `src/core/geometry-utils.ts`, `analyzeGeometry` (watertight, manifold, orientation and signed volume), `Mesh.preservingTopology` for topology-preserving construction without epsilon merging, and the `smoothMesh`/`AMesh.smooth` pattern for a mesh-returning method registered with `markComputedMethod`. Meshes are tessellated triangle meshes, so "faces" are triangles and every surface is planar-faceted by construction.

## Goals / Non-Goals

**Goals:**

- A closed solid with an outer shell identical to the input and an inward cavity shell.
- Wall thickness guaranteed perpendicular to each outer face, including at corners of planar solids.
- Deterministic, non-mutating, validated output.

**Non-Goals:**

- Openings or drain holes in `shell`; callers subtract a box/cylinder afterwards (constructive, as with the coat-rack hub cut).
- Variable thickness, per-face thickness, or thickening an open surface (a separate `thicken` operation).
- Shelling non-closed, non-manifold or inconsistently oriented meshes.
- Repairing self-intersections in the input or offset.

## Decisions

- **Offset face planes, miter at vertices.** Each outer triangle's plane is offset inward by `thickness`. For a vertex, the inner position is the solution of the incident offset planes: with three distinct non-parallel incident planes (the common planar-solid corner) the 3×3 plane intersection gives exact thickness on all three faces; otherwise displace along the area-weighted vertex normal by `thickness / min_f(vertexNormal·faceNormal)` over incident faces, which keeps the perpendicular distance to every incident face at least `thickness` (slightly thicker walls, never thinner). *Alternative:* displace every vertex by `thickness` along the vertex normal — rejected: on a box corner the wall would thin to `thickness/√3`.
- **Build the cavity shell directly, no Boolean.** Concatenate the outer faces with the reversed inward mesh (same vertex indices offset, no shared vertices), producing a two-shell closed mesh whose signed volume is outer minus cavity. *Alternative:* subtract the inward-offset solid from the outer mesh with ts-csg — rejected: it can alter the outer surface, pays BSP cost, and inherits the disconnected-cutter closure risk; direct construction leaves the outer surface bitwise unchanged.
- **Validate before and after.** Pre-check with `analyzeGeometry(mesh)`: require `isWatertight`, `isManifold`, consistent orientation and positive volume, else throw "shell requires a closed manifold solid". Post-check the cavity: every offset triangle, before winding reversal, must have positive area and a normal with positive dot against its source triangle normal; failure means the thickness exceeded the local feature size and throws. Finally require the combined mesh to stay watertight/manifold with positive volume.
- **Tessellated-wall semantics.** Because the result is tessellated, curved outer walls are offset facet-wise: thickness is guaranteed per triangle face, and the error at curved regions shrinks with the sampling density chosen at construction (`generation.grain`, `segments`). Documented in `press/docs/geometry-model.md`.
- **Orientation and determinism.** Outer faces keep their winding and order; cavity faces are the same triangles in reverse index order appended after the outer faces; vertex order is outer vertices followed by offset vertices. Equal inputs yield identical output.
- **Facade exposure.** `AMesh.shell(thickness): Mesh` delegates to a helper, and `markComputedMethod(AMesh.prototype, 'shell')` makes the computed facade resolve it like `smooth`.

## Risks / Trade-offs

- A non-convex solid can self-intersect in the cavity even when no individual face flips (e.g. offset surfaces from opposite walls meeting) → the face-flip/area validation catches the common case; deeper self-intersection is not detected, so documentation tells callers to check `analyze()`/printability and to keep thickness below local feature size.
- Two-shell meshes (void inside solid) are valid closed solids but some downstream tools treat multiple shells specially → documented; the mesh satisfies the existing validation contract (`watertight`, `manifold`, positive volume).
- Vertex-normal fallback for non-3-plane vertices can be thicker than requested at sharp corners → the spec requires at least `thickness`; exact thickness is specified only for planar faces and corners solved by plane intersection.
- Very small `thickness` relative to mesh epsilon can collapse cavity vertices in the epsilon-based `Mesh` constructor → use `preservingTopology` so topology is kept; the final health check rejects invalid results.
