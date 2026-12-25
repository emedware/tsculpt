# Design

## Context

`AMesh` exposes indexed triangles (`faces`) and `vectors`. `geometry-utils.ts` has adjacency/edge-count helpers (`buildEdgeMap`, `edgeKey`) used by repair. `Mesh` constructor deduplicates vertices through `VectorMap`, which quantizes coordinates to the `epsilon` grid (1e-6) and filters degenerate faces; returning `new MeshBase(faces, vectors)` can therefore merge vertices that coincide within epsilon. `markComputedMethod` defaults to `registry` return mode for geometry results.

## Goals / Non-Goals

**Goals:**
- Simple, deterministic Laplacian smoothing with boundary control.
- Topology preservation and no input mutation.
- Computed-facade exposure.

**Non-Goals:**
- No Taubin/volume-preserving smoothing, no cotangent weights, no crease preservation.
- No decimation or subdivision.
- No UI control.

## Decisions

- **Adjacency**: build vertex neighbour sets from face edges; count undirected edges to identify boundary edges (count 1) and boundary vertices.
- **Step**: `p' = p + factor · (avg(neighbours) − p)`; vertices with no neighbours are unchanged. Repeat `iterations` times.
- **Boundary**: `boundary: 'fixed'` (default) leaves boundary vertices untouched; `'smooth'` includes them using only their existing neighbours.
- **Result**: `new MeshBase(faces, vectors)` with the same face array; document that vertices coinciding within the mesh epsilon may be merged (with `factor < 1` and non-degenerate inputs, vertex count is preserved).
- **Validation**: `iterations` integer ≥ 0; `factor` finite in `[0, 1]`; descriptive `Error`s otherwise (matching shape-constructor validation style).
- **Computed registration**: `markComputedMethod(AMesh.prototype, 'smooth')` (default `registry`).

## Risks / Trade-offs

- Laplacian smoothing shrinks closed solids (every vertex is interior on a closed manifold). Mitigation: documented; `factor` and `iterations` control shrinkage; Taubin is a follow-up.
- `factor: 1` can collapse vertices onto each other and trigger `VectorMap` deduplication, reducing vertex count. Mitigation: document; tests use `factor < 1` for count assertions.
- Non-manifold meshes have ambiguous adjacency; smoothing still averages existing neighbours and does not repair topology.
