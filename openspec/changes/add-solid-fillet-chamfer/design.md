# Design

## Context

See `proposal.md` for motivation. The 2D counterpart in `src/core/types/contour.ts` establishes the API shape and clamping semantics: `fillet(radius, segments?)` and `chamfer(distance)` return new geometry, clamp the size to half the shorter adjacent edge, derive default arc segments from `generation.grain`, and preserve winding. For meshes, `src/algorithms/merge-coplanar.ts` already shows grouping triangles by quantized face normal, `analyzeGeometry` supplies watertight/manifold/orientation checks, `Mesh.preservingTopology` builds without epsilon merging, and `AMesh` methods are exposed to computed facades with `markComputedMethod`. Meshes are tessellated: every face is a triangle, so a curved surface is a set of facets meeting at a vertex.

## Goals / Non-Goals

**Goals:**

- Correct, validated bevels/rounds on the common solid primitives (boxes, prisms, extruded straight-sided profiles, convex polyhedra).
- Deterministic topology with shared boundary vertices between edge strips and corner patches (no T-junctions).
- Predictable behaviour: clamp like 2D, throw on unsupported input, validate output.

**Non-Goals:**

- Edges adjacent to curved faces (cylinder/cone/sphere caps), concave edges, partial edge selection, variable or per-edge sizes, vertex-only operations, open meshes, non-manifold input.
- Boolean-based approximation (e.g. subtracting per-edge wedges) — rejected: corner interference and cost.
- Fillet radii large enough to consume a whole face.

## Decisions

- **Qualification by facet analysis.** Group coplanar connected triangles into planar facets (normal plus plane-offset clustering with a tight epsilon, then connected components). Accept only when: the mesh is closed and manifold; every undirected edge belongs to exactly two facets; every vertex is incident to exactly three facets; every edge has a convex dihedral angle (the neighbouring facet lies on the inward side of the plane). Anything else throws, naming the failed condition. *Alternative:* attempt a best-effort partial bevel — rejected: silent partial results are worse than a clear rejection, and curved meshes cannot be inset as one facet.
- **Inset facets in-plane with mitered corners.** For each facet, move each boundary edge line inward by the effective size within the facet plane and intersect adjacent offset lines to get the inset polygon vertices — the same construction as the 2D polygon chamfer/fillet. The inset facet is triangulated with the existing earcut path.
- **Chamfer topology.** Each original vertex yields one new vertex per incident edge (3 for the qualified case); each edge's band quad joins the two inset edge segments of its two facets and is split into two triangles; each original vertex becomes one corner triangle through its three new vertices. For a cube this gives 24 vertices and 44 triangles (6 inset squares + 12 bands + 8 corner triangles, triangulated).
- **Fillet topology.** For each edge, the arc centre line is the intersection of the two facet planes offset inward by `radius`; the strip lies on a cylinder of that radius and is sampled into `segments` bands between the two tangent lines. At each vertex, the three offset facet planes meet at a point that is the centre of a spherical corner patch of radius `radius`; the patch is a spherical triangle bounded by the three edge arcs, tessellated with the same `segments`. Boundary vertices are computed from the shared edge/vertex data so the strip ends and patch boundary coincide exactly, keeping the surface closed without T-junctions.
- **Uniform clamping.** Effective size = `min(size, shortestEdge / 2)` over all mesh edges, matching 2D clamping intent while staying uniform across a vertex so adjacent arcs stay tangent. Size 0 returns a `preservingTopology` copy of the source; negative/non-finite sizes and non-positive-integer `segments` throw.
- **Default arc segments.** When `segments` is omitted, derive a positive count from `generation.grain` on the largest arc length (`max(1, ceil(arcLength / grain))`), mirroring `Polygon.fillet`.
- **Orientation and validation.** New faces inherit the input's orientation convention (inset facets keep their source facet winding, bands and corner faces are ordered to be outward). After construction, `analyzeGeometry` must report watertight, manifold, consistent orientation and positive volume; otherwise the operation throws instead of returning a broken mesh. Results are built with `preservingTopology` so small features are not merged away.
- **Public surface.** `AMesh.chamfer(distance): Mesh` and `AMesh.fillet(radius, segments?): Mesh`, marked with `markComputedMethod` and exported helpers from the core barrel.

## Risks / Trade-offs

- Facet grouping epsilon on near-coplanar curved tessellations → use a tight angular/offset epsilon; a curved surface then fails the three-facets-per-vertex test and is rejected rather than silently grouped.
- Corner patch construction is the most intricate part → build boundary vertices from shared edge data, triangulate inward, and assert watertight/manifold plus exact edge incidence in tests.
- Inset collapse when the size approaches half the shortest edge → clamping prevents most cases; if an inset polygon degenerates, the operation throws rather than dropping faces.
- Sharp feature combinations can produce self-intersecting corner patches → validated by the post-build analysis check; unsupported geometry is rejected.
- Volume difference to the ideal (analytic) fillet depends on `segments` → documented; tests assert ordering (fillet volume between chamfer and source) rather than an exact analytic value.
