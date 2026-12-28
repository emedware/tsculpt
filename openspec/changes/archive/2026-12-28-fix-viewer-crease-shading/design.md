# Design

## Context

Viewer.vue wraps transferred arrays in indexed BufferGeometry. A shared index can carry only one normal. The viewer also caches geometry and builds edge overlays lazily.

## Goals / Non-Goals

Preserve sharp rims and smooth walls while limiting extra allocations. Leave public normals, tessellation, display controls and worker payloads unchanged.

## Decisions

Use a fixed 30° cutoff between unit face normals. This separates right angles and keeps the 7.5° steps of a 48-sided cylinder smooth. Global flat shading would expose every wall facet. Three.js toCreasedNormals expands indexed meshes and groups by position, which can blend disconnected surfaces.

Prepare indexed render geometry once per changed source. Group incident triangle corners at each vertex by connectivity across shared indexed edges with two valid faces and a normal angle below the cutoff. Treat boundaries and non-manifold edges as breaks. Corners on opposite sides of any shared edge at or above the cutoff are never unified, even when a third face bridges them through smooth edges at the same vertex (e.g. normals stepping ~10° then ~26° around a vertex while the first and third faces meet at ~35°): such a bridged component is dissolved into per-corner groups at that vertex, so the bridging smooth edges also split there. Sum unit face normals weighted by corner angle per group so uneven triangulation has less influence. Ignore zero-area faces and use a finite fallback for empty sums.

Reuse source buffers when no splits are needed. Otherwise duplicate only vertices requiring multiple groups and remap a private index buffer, widening indices if necessary. Preserve triangle order, positions and winding. Keep source statistics and export paths intact. Reuse prepared geometry across mode switches and dispose it on replacement.

## Risks / Trade-offs

- Adjacency consumes memory proportional to triangle count. Measured on a dense preview (below).
- Coarse curves can show facets at the cutoff. Cover the threshold explicitly and document this trade-off.
- Split indices can affect overlays. Verify wireframe and lazy edges against the same source triangles.

## Measurements (dense mesh, 2026-12-28)

Benchmark: indexed sphere, 131,841 vertices / 262,144 faces, Node (`--expose-gc`), median of 5 runs.

- `prepareCreasedGeometry`: **329 ms** median (runs 311–386 ms), vs **8 ms** median for an old-style unweighted `computeVertexNormals`-equivalent loop (~40× slower, but once per source change and reused across mode switches).
- Transient heap delta during preparation: **~145–167 MB**, dominated by the shared-edge `Map` (one entry plus a small array per undirected edge, ~393k edges); typed-array scratch is small by comparison (face normals 6 MB as Float64, union-find parent 3 MB, corner→vertex 3 MB).
- Persistent extra allocations kept with the prepared geometry: normals 1.5 MB, plus — only when splits occur — a private index copy (3 MB at this size) and duplicated split positions (48 extra vertices here, ~0 MB). When nothing splits, source position/index buffers are reused by reference.
- The earlier executor-side spot check on the joined stud preview measured ~205–221 ms preparation vs ~13 ms previously, consistent in magnitude with the dense-sphere figures above.
