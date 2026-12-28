# Proposal

## Why

Hollowing a solid to a uniform wall thickness is a basic 3D-printing and lightweighting operation (Tier 2 of the modeling backlog), and tsculpt has no way to express it. Today an author must compute an offset copy by hand, reverse it and stitch both shells. A named `shell(thickness)` operation lets a sculpt file state the intent directly, while drain holes or openings stay ordinary subtractions.

## What Changes

- Add `AMesh.shell(thickness)`: return a new mesh that keeps the outer surface unchanged and adds an inward-offset cavity shell with reversed orientation, so the result is one closed, consistently oriented mesh whose signed volume is outer minus cavity.
- On planar-faceted solids, offset each face inward by `thickness` and place inner corners at the intersection of the offset face planes so wall thickness holds at edges and corners.
- Reject invalid input with descriptive errors: non-positive or non-finite thickness, meshes that are not closed/manifold/consistently oriented, and thickness that collapses or inverts the cavity.
- Expose `shell` on the computed facade and document the operation and its limits.

## Capabilities

### New Capabilities

- `solid-shell`: hollow a closed solid with a uniform wall thickness.

### Modified Capabilities

None.

## Impact

Affects mesh geometry helpers (a new offset/shell module or `geometry-utils.ts`), `AMesh` and its computed-method registration, the core barrel, tests, and docs (`openspec/missing.md`, `press/docs/geometry-model.md`). No new dependency; no change to the Boolean backends.
