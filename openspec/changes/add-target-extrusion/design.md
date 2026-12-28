# Design

## Context

Fixed extrusion lengths become stale as nearby targets move. Integration points include src/core public and computed geometry APIs. Prerequisites include add-persistent-selection.

## Goals / Non-Goals

Provide extrude to face / until intersection through reusable public interfaces. Keep existing unconfigured models working. Avoid special cases tied to one example or printer.

## Decisions

Intersect directed profile samples with a selected face or the nearest positive hit using a spatial index. Refine at target triangle boundaries.

Apply signed distance along the extrusion direction and clip the cap to target facets. Validate full footprint coverage.

Compare a parameter edit against direct mesh construction at equal sampling using press/docs/benchmarks.md. Verify boundary incidence, winding and expected dimensions before timing.

## Risks / Trade-offs

A ray misses or multiple distinct surfaces tie. The operation must report the affected region and competing targets. Test this alongside the success path before enabling the public interface.
