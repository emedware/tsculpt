# Design

## Context

Authors repeat trigonometry and reverse triangles by hand for inclined or mirrored parts. Expose frame({origin,z,xHint}), point, direction, inverse, compose, mirror and place(mesh).

## Goals / Non-Goals

Support repeated angled brackets and unrelated parameterized parts through the same public operations. Keep model code free of triangle assembly. Exact analytic surface retention is outside this change.

## Decisions

Normalize Z, project the hint onto its perpendicular plane and derive Y by cross product. Without a hint use the least aligned world basis with XYZ tie order. Reject parallel hints, zero axes and nonfinite values. Store handedness through composition. Transform each unique vertex once and swap winding once for negative determinant.

Resolve computed inputs at the public boundary. Reuse unchanged samples during parameter edits and keep scratch buffers local to each evaluation. A global remesh would discard shared boundaries and make small edits scale with unrelated geometry.

## Risks / Trade-offs

Near-degenerate inputs can change topology under rounding. Test at multiple scales and fail with the input location before publishing invalid output. Compare equivalent sampling and topology before interpreting timings.

## Migration Plan

Expose frame({origin,z,xHint}), point, direction, inverse, compose, mirror and place(mesh). Keep direct reference fixtures until parity is verified. Roll back the public integration independently if geometry or timing regresses.
