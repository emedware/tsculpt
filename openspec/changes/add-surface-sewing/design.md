# Design

## Context

Coincident patches with different edge samples can leak or accidentally close a designed gap. Integration points include src/core public and computed geometry APIs. Prerequisites include add-planar-face-with-holes.

## Goals / Non-Goals

Provide generic surface stitching and sewing through reusable public interfaces. Keep existing unconfigured models working. Avoid special cases tied to one example or printer.

## Decisions

Index open half-edges spatially and match opposite chains only within caller tolerance. Split longer edges at matched samples and reuse one ordered seam.

Require explicit pairing for ambiguous seams. Validate orientation and edge incidence without CSG.

Compare a parameter edit against direct mesh construction at equal sampling using press/docs/benchmarks.md. Verify boundary incidence, winding and expected dimensions before timing.

## Risks / Trade-offs

Three panels claim one seam. The operation must return the competing edge IDs and leave the panels intact. Test this alongside the success path before enabling the public interface.
