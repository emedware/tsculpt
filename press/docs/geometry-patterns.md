---
title: geometry-patterns
---

# geometry-patterns

Provide linear, grid and circular duplication for meshes and contours so repeated features can be created without manual loops or ad-hoc unions.

## How it works

### Linear array

`linearArray(count, step)` places `count` copies at offsets `i·step` for `i = 0…count−1` and returns their combined geometry; `count = 1` returns the source geometry unchanged, and `count < 1` or non-finite `step` throws.

When a unit cube is linearly arrayed with `count: 3` and `step: (5, 0, 0)`, the result contains three copies with bounds spanning `x = -1` to `x = 11` and volume equal to three cube volumes.

When `count` is 1, the result has the same faces and vertices as the source and no boolean is invoked.

When `count` is 0 or negative, a descriptive error is thrown.

### Grid array

`gridArray(counts, spacing)` places copies at every integer grid position within `counts` along each axis with the given spacing and returns their combined geometry; a count of 1 along an axis produces no duplication along that axis.

When a cube is gridded with counts `(2, 2, 1)` and spacing `(5, 5, 0)`, the result contains four copies and its volume is four cube volumes.

When counts are `(1, 1, 1)`, the result equals the source geometry without a boolean.

### Circular array

`circularArray(count, options)` rotate `count` copies around an axis through a center: a full turn (default `angle = 2π`) space copies by `angle / count` with no duplicate at the end, and an explicit partial angle space copies from `0` to `angle` inclusive by `angle / (count − 1)`.

When a box is circularly arrayed with `count: 4` around the Z axis, the result contains four copies at 0°, 90°, 180° and 270° and volume is four box volumes.

When `count: 3` and `angle: π/2` are supplied, copies are placed at 0°, 45° and 90°.

When `count` is 1, the result equals the source geometry.

### Mesh combine modes

Mesh patterns combine copies with boolean union by default and support `mode: 'merge'` to concatenate all copies into one mesh without boolean operations, with valid vertex indices and face count equal to `count × sourceFaceCount` for non-overlapping copies. Each copy keeps its own vertex indices (no cross-copy vertex welding), so vertex count equals `count × sourceVertexCount` even when copies touch.

When two overlapping or touching boxes are arrayed in union mode, the result is a single boolean-merged solid.

When three disjoint boxes are arrayed with `mode: 'merge'`, the result has three times the source face count and no boolean backend is invoked.

When two copies of a one-triangle mesh that touch at a single vertex are merged, the result has six vertices and two faces, the second face indexing vertices 3–5.

### Contour patterns

`AContour` provides `linearArray`, `gridArray` and `circularArray` with the same placement semantics as mesh patterns, combining copies with the contour boolean backend.

When two squares are linearly arrayed with a step larger than their size, the resulting contour contains both shapes and its triangulated area equals twice the square area.

### Generic feature patterns

`featurePattern(options)` (computed), `featurePatternBase(options)` (concrete, async) and `mesh.featurePattern(options)` repeat a feature at sites on a host mesh. A site source is either caller placements (an array of frames, frame options `{ origin, z, xHint }`, or `{ id, frame }`), a 3D polyline sampled by arc length (`{ points, count?, distances?, closed?, xHint? }`), or planar face coordinates on a selected coplanar face (`{ face, coordinates, frame?, xHint? }`, where `face` is a persistent face selection handle or face index and each coordinate is `[u, v]`).

Curve sites sample evenly by arc length when `count` is given (defaults to `points.length`; open curves include both ends, closed curves omit the duplicate end), or at explicit `distances` along the polyline. `xHint` overrides the derived X axis (otherwise curve frames use the curve tangent; the face frame X axis applies to face coordinates). Face coordinates map through `frame` when supplied, otherwise through the selected face's area-weighted centroid, normal and least-aligned basis so resampling the same planar face keeps the placement stable.

`ids` supplies stable site identities in input order (defaults to the 0-based index) and must be unique and match the generated site count. `exclude` lists site ids or indices; exclusions are applied before any active site is validated or any feature callback runs, excluded sites are skipped without touching them, and the report still records every site in input order with its id and `excluded` status.

`orientation` defaults to `'frame'` for explicit frames (the supplied axes are kept) and `'inward'` for curve and face sources (frame Z points into the host along the local face normal). `'normal'`/`'outward'` align Z with the outward host normal, `'tangent'` is available for curve sites only (Z along the curve tangent), and `'frame'` is available for face sources with a supplied frame. Every active site is snapped to the nearest host surface point within `tolerance` (default `max(1e-6, bounding diagonal × 1e-7)`) and its frame origin, outward `normal` and frame are recorded in the report.

`feature` is either a hole spec template (the pattern supplies the site frame when the spec has no frame/origin) or a callback receiving `{ index, id, frame, origin, normal, tangent? }` and returning a `HoleSpec` or a cutter mesh. Hole specs are batched through `holesMesh`: independent planar cuts rebuild shared faces once and overlapping cuts keep site order. Cutter meshes are subtracted sequentially in site order. Mixed hole specs and cutter meshes throw.

Invalid configuration (bad counts, distances, ids, exclusions, orientation, tolerance, missing feature, or mixed hole/cutter result kinds) throws descriptive errors. A feature callback that throws or returns an invalid per-site result is reported on that site in `failedSites`; if any active site leaves the host surface or selected face, a face selection is unresolved, or a feature fails, the result is `{ report: { ok: false, status: 'unresolved', failedSites }, mesh: undefined }` with the failed site's `index`, `id` and message; no partial mesh is committed and no feature callback runs until every active site has resolved. `report` also carries `appliedSites`, `excludedSites`, per-site status/frame/normal and mesh counts/volume. Inputs are never mutated. Existing `linearArray`, `gridArray` and `circularArray` APIs are unchanged.

A runnable example is [`example/features/patterns.sculpt.ts`](https://github.com/emedware/tsculpt/blob/main/example/features/patterns.sculpt.ts): six holes follow a curved polyline on a plate with site three skipped (local normals inspected in the console), plus an `acrossFaces` export using face coordinates.

### Computed pattern access

Pattern methods are exposed on the computed mesh and contour facades and resolve to the same geometry as the base methods.

When `box({}).linearArray(3, v3(5, 0, 0))` is called, the result is computed geometry that resolves to the three-copy union.

When `square({ size: 1 }).linearArray(2, v2(2, 0))` is called, the result is computed geometry that resolves to the two-shape contour.

## Example

<<< @/demos/pattern.sculpt.ts

<Demo name="pattern" />

## See also

- [Getting started](./quickstart.md)
