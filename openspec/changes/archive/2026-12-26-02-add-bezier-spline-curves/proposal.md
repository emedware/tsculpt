# Proposal

## Why

Contours are limited to fixed primitives (rectangles, ellipses, regular polygons) and hand-written vertex lists; organic shapes need parametric curves. `openspec/missing.md` lists Bezier/spline curves as a high-priority gap. Quick-win order 2 of 10.

## What Changes

- Add grain-sampled curve constructors that return a `Contour`: `bezier` (cubic), `catmullRom` (interpolating spline) and `bspline` (cubic B-spline).
- Support an optional `segments` sampling override and `closed` mode for splines; default sampling follows `generation.grain`.
- Export the constructors through the computed public surface (`lift`), usable in contour expressions like existing shapes.
- Validate point counts and coordinates with descriptive errors.
- Explicitly exclude NURBS and 3D curve paths from this change.

## Capabilities

### New Capabilities

- `parametric-curves`: sampled parametric 2D curve constructors that produce valid contours.

### Modified Capabilities

None.

## Impact

New module `src/core/curves.ts` (or additions to `src/core/shapes.ts`), exports in `src/core/public.ts` and `src/core/index.ts`, tests in `src/core/curves.test.ts` (or `geometry.test.ts`). No new dependencies.
