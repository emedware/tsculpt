# Proposal

## Why

Models that pass through more than two profiles — a rounded pad narrowing into a tilted neck, a tapered housing, a transition between differently oriented sections — have no constructive way to become a solid. The existing `loft(a, b)` only interpolates two 2D polygons for `extrude()`, so authors hand-build side faces and caps (as the coat-rack example did for its underside), which is exactly the topology work sculpt files should avoid.

## What Changes

- Add `loftSolid(sections, options?)`: build a closed, outward-oriented solid through an ordered list of closed 2D profiles, each placed in 3D by an origin and two axes.
- Connect corresponding vertices of consecutive sections with a triangulated strip and cap the first and last sections; `caps: false` leaves the ends open.
- Initial version contract: every section has a single outer polygon with the same vertex count and consistent winding; vertex `i` of one section joins vertex `i` of the next. Sections with holes, differing counts, inconsistent winding, duplicate placements or invalid frames are rejected with descriptive errors.
- Export the operation through the public API (computed/lifted) and document its inputs, correspondence rule and limits with an example.

## Capabilities

### New Capabilities

- `solid-loft`: constructive closed solids through ordered, placed 2D profiles.

### Modified Capabilities

None.

## Impact

New core module plus public exports (`src/core/index.ts`, `src/core/public.ts`), tests, and docs (`openspec/missing.md` and `press/docs/geometry-model.md`). Uses existing 2D cap triangulation and mesh construction; no new dependency and no Boolean backend change.
