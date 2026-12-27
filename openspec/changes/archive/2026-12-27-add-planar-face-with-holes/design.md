# Design

## Context

Contour triangulation works in 2D. Fitting a perforated face to neighboring 3D surfaces still requires manual stitching. Add planarFace({outer,holes,normal}) returning an open Mesh patch with reusable boundary vertices. Depends on add-local-coordinate-frames.

## Goals / Non-Goals

Support a perforated electronics panel and unrelated parameterized parts through the same public operations. Keep model code free of triangle assembly. Exact analytic surface retention is outside this change.

## Decisions

Derive the plane from the outer area vector, orient by optional parallel normal and project through a frame. Validate simplicity, coplanarity and strict containment using scale-aware tolerances. Normalize hole winding, triangulate via Contour.triangulate and map indices back to original positions. Restore skipped collinear boundary splits. Reject touching or nested holes and degenerate loops with loop indices.

Resolve computed inputs at the public boundary. Reuse unchanged samples during parameter edits and keep scratch buffers local to each evaluation. A global remesh would discard shared boundaries and make small edits scale with unrelated geometry.

## Risks / Trade-offs

Near-degenerate inputs can change topology under rounding. Test at multiple scales and fail with the input location before publishing invalid output. Compare equivalent sampling and topology before interpreting timings.

## Migration Plan

Add planarFace({outer,holes,normal}) returning an open Mesh patch with reusable boundary vertices. Depends on add-local-coordinate-frames. Keep direct reference fixtures until parity is verified. Roll back the public integration independently if geometry or timing regresses.
