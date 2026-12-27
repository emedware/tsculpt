# Design

## Context

The four-cylinder cut leaves open edges and varies with component order. The hub-and-box intersection also leaves open edges.

The native result previously showed 18 to 34 boundary edges across runs. The trial hub intersection produced 285 open edges in its default CLI export. These are separate acceptance fixtures even if they share a conversion defect.

## Goals / Non-Goals

**Goals**

- Close disconnected cuts and nonconvex intersections.

**Non-Goals**

- Changes to unrelated sculpt operations or file formats.

## Decisions

Run after fix-solid-cut-closure and reuse its seam fix wherever it resolves these fixtures. In bsp.rs order disconnected components by geometry before clipping, inspect the shared polygon-to-triangle conversion, and compare the existing sequential path with a combined-boundary path. An already-unioned disconnected cutter still enters decomposition. Preserve cavities and coplanar faces. Measure triangle counts and runtime before selecting the path.

Check both fixtures against the `fix-solid-cut-closure` implementation before adding kernel changes. Preserve any coverage that already passes after that change.

## Risks / Trade-offs

Changing seam processing can damage small features. Check opening clearance and volume alongside edge incidence.
