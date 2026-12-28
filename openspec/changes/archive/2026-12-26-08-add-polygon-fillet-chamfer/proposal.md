# Proposal

## Why

Polygon corners are always sharp; rounding (fillet) or beveling (chamfer) corners is the 2D subset of the most-requested CAD operation and unblocks rounded outlines and printable corners. `openspec/missing.md` lists polygon fillet/chamfer as a medium-priority gap. Quick-win order 8 of 10. 3D fillet/chamfer remains a separate, larger change.

## What Changes

- Add `APolygon.chamfer(distance)` replacing each vertex with two points along its adjacent edges, clamped to half the shorter edge.
- Add `APolygon.fillet(radius, segments?)` replacing each vertex with a tangent circular arc sampled by `segments` or `generation.grain`.
- Add `AContour.fillet(...)` and `AContour.chamfer(...)` applying to every shape's outer polygon and holes.
- Preserve winding and structure; reject negative or non-finite values; `0` returns an unchanged copy.
- Expose the methods on the computed polygon and contour facades.

## Capabilities

### New Capabilities

- `polygon-fillet-chamfer`: corner rounding and beveling for 2D polygons and contours.

### Modified Capabilities

None.

## Impact

Affected code: `src/core/types/contour.ts`, tests, docs. No dependencies. 3D mesh fillet/chamfer is explicitly out of scope.
