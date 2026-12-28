# Design

## Context

Whole-mesh edits repeatedly process distant unaffected triangles. Integration points include src/core public and computed geometry APIs. Prerequisites include add-persistent-selection and add-surface-sewing.

## Goals / Non-Goals

Provide local mesh modification through reusable public interfaces. Keep existing unconfigured models working. Avoid special cases tied to one example or printer.

## Decisions

Track dirty face sets from feature dependencies and expand through affected adjacency until the boundary is unchanged.

Replace patches against locked boundary samples. Report fallback scope when dependencies cannot prove locality.

Compare a parameter edit against direct mesh construction at equal sampling using press/docs/benchmarks.md. Verify boundary incidence, winding and expected dimensions before timing.

## Risks / Trade-offs

An edit crosses the original dirty boundary. The operation must expand the region or explicitly fall back to a validated rebuild. Test this alongside the success path before enabling the public interface.
