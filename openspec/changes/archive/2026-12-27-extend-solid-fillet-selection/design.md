# Design

## Context

The initial convex trihedral algorithm excludes ordinary rims, recesses and junctions. Replace the archived base rejection threshold with default feature selection and retain post-validation. Extend both methods with selection by position, angle, connected chain or loop and explicit edge sets. Support all feature edges by default.

## Goals / Non-Goals

Support parameterized parts (including flanged-pipe-style rims and recessed bosses) through the same public operations. Keep model code free of triangle assembly. Exact analytic surface retention is outside this change. (A runnable flanged-pipe example/benchmark is scoped out — see task 2.2; the shipped demos and benchmark cover selected rims and a recessed edge.)

## Decisions

Build half-edge adjacency once. Suppress coplanar diagonals and smooth tessellation seams by local normal continuity with a configurable crease threshold and explicit overrides. Trace selected chains, offset neighboring sampled surfaces, trim locally and join rails by ruled bands or sampled tangent arcs. Stitch endpoints and arbitrary-valence junctions via shared trim loops. Reverse offset sense at reentrant edges. Check collisions spatially and report offending edges atomically. Keep the existing simple convex path, avoid clamping rim radii to tessellation chord length.

Resolve computed inputs at the public boundary. Reuse unchanged samples during parameter edits and keep scratch buffers local to each evaluation. A global remesh would discard shared boundaries and make small edits scale with unrelated geometry.

## Risks / Trade-offs

Near-degenerate inputs can change topology under rounding. Test at multiple scales and fail with the input location before publishing invalid output. Compare equivalent sampling and topology before interpreting timings.

## Migration Plan

Replace the archived base rejection threshold with default feature selection and retain post-validation. Extend both methods with selection by position, angle, connected chain or loop and explicit edge sets. Support all feature edges by default. Keep direct reference fixtures until parity is verified. Roll back the public integration independently if geometry or timing regresses.
