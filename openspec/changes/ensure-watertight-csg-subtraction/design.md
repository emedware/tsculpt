## Context

The packaged CLI test already checks the fixture's extent, analytic volume and ts-csg execution. Its edge checks currently report metrics only. The existing coplanar box intersection regression passes and exercises a different operation.

## Goals / Non-Goals

Preserve the reference through-hole and close its surface. General mesh repair and new modeling features are outside this change.

## Decisions

First reproduce the fixture at the native backend and compare its topology with the serialized WASM result. Identify whether the failing edges originate in clipping, cap triangulation, stitching or export before changing that stage. Fixing the originating stage protects every consumer of its output.

Keep the CLI regression's backend verification so a fallback result cannot mask a ts-csg defect. Check indexed adjacency in the backend fixture and match coincident positions for STL, which stores independent triangle vertices.

## Risks / Trade-offs

- Broad vertex welding can erase small features. Keep the fix scoped to the diagnosed seam behavior and keep the existing geometry regressions.
- A topologically closed mesh can still have the wrong shape. Keep the extent and volume checks and verify that the bore remains open.

## Migration Plan

Rebuild the WASM backend and rerun native, integration and packaged CLI checks. The change requires no migration of models or configuration.
