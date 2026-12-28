# Proposal

## Why

Edge/vertex rounding and beveling is the highest-priority missing modeling operation (Tier 1) and the counterpart of the 2D `fillet`/`chamfer` already shipped for polygons. A solid model built from boxes, prisms and extruded straight-sided profiles currently keeps every edge razor-sharp: authors cannot express "round this corner" or "break this edge" without hand-building bevel topology, which harms printability and design intent.

## What Changes

- Add `AMesh.chamfer(distance)` and `AMesh.fillet(radius, segments?)` for closed, consistently oriented planar-faceted solids where every corner vertex joins exactly three planar facets and every edge is convex (interior one-facet and straight two-facet vertices are ignored; facets turning less than 30° (within coordinate-precision tolerance) are treated as a curved tessellation) — boxes, prisms, extruded straight-sided profiles and convex polyhedra.
- `chamfer` replaces every edge with a planar band and every corner vertex with a corner triangle; `fillet` replaces every edge with a tangent arc strip sampled into `segments` (default from `generation.grain`) and every corner vertex with a spherical corner patch.
- Size is clamped to half the shortest facet edge and to the available in-plane room at corners/edges (which can be the tighter bound on acute solids); size 0 returns an unchanged copy; invalid sizes throw.
- Meshes outside the qualification (curved-face edges such as cylinder caps, concave edges, edge/vertex valences other than three, open or non-manifold input) are rejected with a descriptive error instead of a partial result.
- Expose both operations on the computed facade and document the domain of applicability with examples.

## Capabilities

### New Capabilities

- `solid-fillet-chamfer`: uniform 3D edge beveling and rounding on qualifying planar-faceted solids.

### Modified Capabilities

None.

## Impact

New core module for facet analysis and bevel construction, `AMesh` methods with computed-method registration, core barrel exports, tests, and docs (`openspec/missing.md` Tier 1 entry, `press/docs/geometry-model.md`). No new dependency and no Boolean backend change.
