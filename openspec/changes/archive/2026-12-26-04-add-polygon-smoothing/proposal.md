# Proposal

## Why

Contours built from rectangles, stars or traced geometry have hard corners; Chaikin corner cutting is a simple way to round them without changing topology. `openspec/missing.md` lists polygon smoothing as a medium-priority gap. Quick-win order 4 of 10.

## What Changes

- Add `APolygon.smooth(iterations)` implementing Chaikin corner cutting on closed polygons.
- Add `AContour.smooth(iterations)` applying the same smoothing to every shape's outer polygon and holes.
- Preserve shape/hole structure and winding; reject negative or non-integer iteration counts; never mutate the source.
- Expose `smooth` on the computed polygon and contour facades.

## Capabilities

### New Capabilities

- `polygon-smoothing`: Chaikin corner-cutting smoothing for polygons and contours.

### Modified Capabilities

None.

## Impact

Affected code: `src/core/types/contour.ts`, tests in `src/core/types/contour.test.ts`, docs. No dependencies.
