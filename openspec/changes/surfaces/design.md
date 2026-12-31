# Design

## Context

See proposal.md for motivation. AMesh exposes global indexed faces. Mesh construction welds vertices and filters faces. TypedMesh and ts-extrude also supply faces directly. AContour already exports Surface as a triangulation type. The packed CSG integration suite expects one reduction call, final buffers and explicit release.

## Goals / Non-Goals

Reuse the existing geometry computations and make origin observable at every evaluated result. Keep the identity lifetime scoped to a construction. Persistent selection still handles matching across parameter edits. Defer UVs, per-vertex options, materials, interpolation and the decorated entry point. No mesh class migration or analytic geometry.

## Decisions

### Store membership beside connectivity

Expose read-only active SurfaceRef values with optional names and a face-index lookup on AMesh. Give AContour analogous region and ring-edge lookups, including the closing edge. Use opaque handles for equality and result-local dense integer indices for storage. Remap local tables by handle when combining inputs. Preserve handles through transforms and repeated use of the same source. Independently constructed primitives get independent handles. Names alone collide on two cylinders.

Use a constant assignment for uniform inputs and a packed index per element otherwise. Keep shared vectors and existing face ordering. Surface-owned triangle lists would force adjacency consumers to flatten and renumber. Distinguish raw input construction from internal result finalization. Validate alignment, discard inactive handles and reject missing assignments. Propagate mappings through computed caches without aliasing distinct inputs or detaching reusable arrays.

### Record decisions where geometry is emitted

Reuse assignment arrays for verified one-to-one maps. Feed retained indices, parent indices or explicit generated roles into a common finalizer for all other paths. Apply constructor filters and sorting to both streams. Preserve group borders during repair, remeshing and collapse. Group new fillet strips by feature, shell interiors by original surface, rims by boundary and plane caps by cut region. Hull facets spanning sources get generated groups by connected planar patch. Do not recover ownership from nearest centroids.

For 2D clipping, index input segments in backend coordinates and match output spans by collinearity and interval overlap within backend precision. Restore intermediate group breaks lost to collinear simplification. Prefer the earliest equivalent operand. Keep surviving region identities for splits and holes, create a region for a fused interior. In ts-extrude carry boundary indices with samples through ring reversal and distinguish start/end cap emission. Use the same grouping rule for revolved profiles and sweeps.

### Transfer compact source keys through CSG

Pack an operand and face lookup behind one integer key per input triangle. Copy keys in Rust BSP splits, winding reversals and triangulation. Preserve surface partitions when combining coplanar fragments and resolve equivalent coincident patches by input order. Return final keys alongside packed faces in the same reduction. Align keys through adapter filtering and boolean cleanup. Handle optimized box cuts using the cutter face, unlike standalone plane caps. Apply the same contract to alternate backends and fallbacks.

A transient face key leaves room for future interpolation within a parent triangle. A fragment spanning several triangles of one surface can retain its surface alone. Future UV support must also protect mapping seams or retain finer ancestry. Avoid storing permanent face history.

### Render diagnostic colors on demand

Transfer a copy of packed membership with preview geometry. Assign colors in stable table order accounting for adjacency. Expand only display attributes at shared borders as needed. Keep ordinary shading, analysis and export on original geometry.

## Risks / Trade-offs

- Extra memory and transfer costs → measure dense and uniform cases against existing packed benchmarks.
- Protected boundaries limit decimation → reuse target-shortfall reporting and test topology.
- Fast paths bypass normal emission → exercise both optimized and general operations with the same attribution fixtures.

## Migration Plan

Land membership and construction helpers first, then generators and operations, then viewer support. Rebuild and ship WASM with its matching adapter. Gate release on operation coverage and geometry regression tests. Roll back paired backend and adapter changes together. No manufacturing file migration is required.

## Extension boundaries

Consumers can key an external Map by SurfaceRef within one construction. Transfer dense slots and rebind them to the receiving result table. Consumers crossing a worker boundary must send any external associations explicitly by slot with the same snapshot. Neither names nor slot numbers identify surfaces across rebuilds.

Document the last point where each operation knows its source elements. Splitters know parent faces and intersection positions, winding changes know corner permutations, and mergers know contributors before cleanup. Future attribute code can interpolate there or prevent a merge at an independent seam inside a surface. A shared identity alone cannot reconstruct corner data. Keep these decisions local without allocating unused channel buffers or retaining ancestry after evaluation.
