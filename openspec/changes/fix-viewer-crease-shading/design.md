# Design

## Context

Viewer.vue wraps transferred arrays in indexed BufferGeometry. A shared index can carry only one normal. The viewer also caches geometry and builds edge overlays lazily.

## Goals / Non-Goals

Preserve sharp rims and smooth walls while limiting extra allocations. Leave public normals, tessellation, display controls and worker payloads unchanged.

## Decisions

Use a fixed 30° cutoff between unit face normals. This separates right angles and keeps the 7.5° steps of a 48-sided cylinder smooth. Global flat shading would expose every wall facet. Three.js toCreasedNormals expands indexed meshes and groups by position, which can blend disconnected surfaces.

Prepare indexed render geometry once per changed source. Group incident triangle corners at each vertex by connectivity across shared indexed edges with two valid faces and a normal angle below the cutoff. Treat boundaries and non-manifold edges as breaks. Sum unit face normals weighted by corner angle per group so uneven triangulation has less influence. Ignore zero-area faces and use a finite fallback for empty sums.

Reuse source buffers when no splits are needed. Otherwise duplicate only vertices requiring multiple groups and remap a private index buffer, widening indices if necessary. Preserve triangle order, positions and winding. Keep source statistics and export paths intact. Reuse prepared geometry across mode switches and dispose it on replacement.

## Risks / Trade-offs

- Adjacency consumes memory proportional to triangle count. Measure preparation time and allocation on a dense preview before merging.
- Coarse curves can show facets at the cutoff. Cover the threshold explicitly and document this trade-off.
- Split indices can affect overlays. Verify wireframe and lazy edges against the same source triangles.
