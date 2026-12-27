# Design

## Context

`src/core/types/extrusion.ts` already implements the shared machinery this operation needs: a frame (`{ o, x, y }`) transforms 2D contour vertices with `v2.x·x + v2.y·y + o`, consecutive contour rings are joined with the two quad triangles `[vNL, vPR, vNR]` and `[vPL, vPR, vNL]`, and caps triangulate the contour with `Shape.triangulate('cw')` at the start and `'ccw'` at the end so outward winding matches a CCW profile swept along the section order. Public constructors are exported through `lift()` in `src/core/public.ts` for computed access. The existing `loft(polygon1, polygon2)` in `src/core/extrusions.ts` stays as the 2D `ContourFn` helper for `extrude()`.

## Goals / Non-Goals

**Goals:**

- A closed, printable solid from any ordered list of two or more placed profiles with matching vertex counts.
- Fail loudly on inputs that would produce ambiguous correspondence or degenerate faces.
- Reuse the frame mapping, quad winding and cap triangulation conventions of `extrude()` so extruded and lofted solids look identical in winding.

**Non-Goals:**

- Holes in sections, automatic vertex resampling or correspondence matching, and blending/smoothing between sections.
- Lofting multiple polygons per section.
- Replacing or changing `loft(a, b)` for `extrude()`.
- Self-intersection detection when sections cross through each other (documented limitation; the result is still a closed oriented mesh).

## Decisions

- **Section input carries an explicit frame.** `LoftSection = { contour, origin, xAxis, yAxis }` mapping `(u, v)` to `origin + u·xAxis + v·yAxis`. *Alternative:* derive the frame from `origin` and a normal — rejected because the profile's rotation about the axis is undefined then, and a tilted neck needs a chosen orientation anyway.
- **Strict single-ring sections in v1.** Every section must hold exactly one `Shape` with one outer polygon and no holes; the vertex count and traversal direction must match across sections. *Alternative:* support matching holes — deferred: hole correspondence and per-ring cap winding double the validation surface for an operation whose first users have solid profiles. The error messages name the unmet condition so authors can adapt.
- **Positional correspondence.** Vertex `i` of section `k` connects to vertex `i` of `k+1`; no matching heuristic. This is the predictable rule for authors and for generated code.
- **Winding derives from profile winding and section order.** Side faces reuse the extrusion quad split and triangle order; the first cap uses `triangulate('cw')` and the last `'ccw'`. Consistency across sections is validated before meshing (signed area sign of each placed ring, compared in the shared frame orientation) so mismatched winding cannot silently twist the strip.
- **Validate frames and coincident rings up front.** A section frame must be finite and its axes non-parallel; consecutive sections whose placed vertices all coincide within the mesh epsilon are rejected instead of producing zero-area quads that the `Mesh` constructor would drop (leaving unmatched edges).
- **Mesh construction and final check.** Collect per-section placed vertices once, build side faces and caps against those indices, construct the mesh, then verify with `analyzeGeometry` that it is watertight, manifold and has positive volume; a failure throws rather than returning an open shell.
- **Deterministic output.** Section order, ring order, quad split and cap triangulation are fixed, so equal inputs yield identical vertices and faces.

## Risks / Trade-offs

- Sections that cross or twist beyond 180° between consecutive rings create self-intersecting side faces → not detected; tests cover valid cases and the limitation is documented.
- Twisted correspondence (same vertex count but rotated assignment) can produce a bow-tie solid without a validation error → positional correspondence is the contract; documentation tells authors to match the starting vertex.
- Epsilon-based vertex merging in the `Mesh` constructor can collapse near-coincident ring vertices → coincident consecutive sections are rejected up front, and the final watertight check catches other collapses.
- Triangulating a non-convex end cap relies on `Shape.triangulate`, already used by extrusions; cap winding follows the extrusion convention so existing cap behaviour applies unchanged.
