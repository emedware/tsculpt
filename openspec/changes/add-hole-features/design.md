# Design

## Context

Repeated Boolean cutters obscure machining dimensions and rebuild untouched geometry on parameter edits. Add mesh.hole(spec) and mesh.holes(specs) with entry frame, diameter, blind depth or through extent, optional end diameter, counterbore or countersink. Depends on frames and planar faces.

## Goals / Non-Goals

Support a multi-hole mounting plate and unrelated parameterized parts through the same public operations. Keep model code free of triangle assembly. Exact analytic surface retention is outside this change.

## Decisions

Measure depth from entry along inward local Z. Define counterbore by diameter and depth, countersink by diameter and included angle. Compute through length to last solid exit. Group disjoint planar openings by face, triangulate once, bridge sampled rings and cap blind ends. Prove clearance using spatial queries. Route interacting cuts and curved entries through existing Boolean subtraction with validated output. Reject nonpositive dimensions, impossible shoulders, blind breakout and missed targets with feature index.

Resolve computed inputs at the public boundary. Reuse unchanged samples during parameter edits and keep scratch buffers local to each evaluation. A global remesh would discard shared boundaries and make small edits scale with unrelated geometry.

## Risks / Trade-offs

Near-degenerate inputs can change topology under rounding. Test at multiple scales and fail with the input location before publishing invalid output. Compare equivalent sampling and topology before interpreting timings.

## Migration Plan

Add mesh.hole(spec) and mesh.holes(specs) with entry frame, diameter, blind depth or through extent, optional end diameter, counterbore or countersink. Depends on frames and planar faces. Keep direct reference fixtures until parity is verified. Roll back the public integration independently if geometry or timing regresses.
