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

### Computed pattern access

Pattern methods are exposed on the computed mesh and contour facades and resolve to the same geometry as the base methods.

When `box({}).linearArray(3, v3(5, 0, 0))` is called, the result is computed geometry that resolves to the three-copy union.

When `square({ size: 1 }).linearArray(2, v2(2, 0))` is called, the result is computed geometry that resolves to the two-shape contour.

## Example

<<< @/demos/pattern.sculpt.ts

<Demo name="pattern" />

## See also

- [Getting started](./quickstart.md)
