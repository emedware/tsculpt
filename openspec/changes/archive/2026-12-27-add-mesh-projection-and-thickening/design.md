# Design

## Context

Sectioning produces contours where a plane crosses a mesh. Authors also need projected footprints and solids made from open surfaces.

## Goals / Non-Goals

**Goals**

- Project meshes and give open surfaces thickness.

**Non-Goals**

- Changes to unrelated sculpt operations or file formats.

## Decisions

Reuse section plane-frame conventions and contour union on projected triangles. Start thickening with planar, orientable open patches, offset both sides by half the thickness, and stitch the corresponding boundary loops. Validate unsupported curved or non-manifold surfaces before generating faces.

## Risks / Trade-offs

Projection can collapse triangles and bad patch boundaries can self-intersect. Test degenerate projections and validate patches before stitching.
