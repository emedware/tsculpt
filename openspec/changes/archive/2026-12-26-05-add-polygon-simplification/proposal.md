# Proposal

## Why

Discretized curves, traced outlines and boolean results carry redundant vertices; Douglas–Peucker simplification reduces vertex counts while bounding the geometric error. `openspec/missing.md` lists polygon simplification as a medium-priority gap. Quick-win order 5 of 10.

## What Changes

- Add `APolygon.simplify(tolerance)` implementing Douglas–Peucker on closed polygons, keeping at least 3 vertices.
- Add `AContour.simplify(tolerance)` simplifying every shape's outer polygon and holes.
- Validate tolerance (finite, non-negative); tolerance 0 returns an unchanged copy; never mutate the source.
- Expose `simplify` on the computed polygon and contour facades.

## Capabilities

### New Capabilities

- `polygon-simplification`: Douglas–Peucker vertex reduction for polygons and contours.

### Modified Capabilities

None.

## Impact

Affected code: `src/core/types/contour.ts`, tests, docs. No dependencies.
