# Design

## Context

The first solid loft requires equal vertex counts and rejects hollow sections. Resampling by hand destroys shared seams. After add-solid-loft archives, replace its correspondence rules. Add automatic matching, indexed mode, seam anchors and persistent hole identifiers. Preserve loft(a,b).

## Goals / Non-Goals

Support a two-channel duct reducer and unrelated parameterized parts through the same public operations. Keep model code free of triangle assembly. Exact analytic surface retention is outside this change.

## Decisions

Use index mode for equal counts by default. Otherwise choose a deterministic nearest seam in section coordinates with index tie breaks, then merge normalized perimeter events in linear time after seam selection. Advance one ring per triangle or both for a quad. Honor explicit paired anchors by splitting into spans. Match holes by ID, reverse inner walls and triangulate perforated caps. Reject missing IDs, topology changes, crossing anchors, invalid frames, duplicate placements, inconsistent winding and intersecting strips.

Resolve computed inputs at the public boundary. Reuse unchanged samples during parameter edits and keep scratch buffers local to each evaluation. A global remesh would discard shared boundaries and make small edits scale with unrelated geometry.

## Risks / Trade-offs

Near-degenerate inputs can change topology under rounding. Test at multiple scales and fail with the input location before publishing invalid output. Compare equivalent sampling and topology before interpreting timings.

## Migration Plan

After add-solid-loft archives, replace its correspondence rules. Add automatic matching, indexed mode, seam anchors and persistent hole identifiers. Preserve loft(a,b). Keep direct reference fixtures until parity is verified. Roll back the public integration independently if geometry or timing regresses.
