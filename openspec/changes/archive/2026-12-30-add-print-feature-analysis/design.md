# Design

## Context

Topological printability misses thin walls and small details. Integration points include the optional manufacturing library and viewer diagnostics. Prerequisites include add-manufacturing-profiles.

## Goals / Non-Goals

Provide wall and feature analysis through reusable public interfaces. Keep existing unconfigured models working. Avoid special cases tied to one example or printer.

## Decisions

Use opposing surface distances and sampled cross sections to measure walls, pins, slots, raised and recessed marks in build coordinates.

Compare measurements to per-feature profile minima. Attach location, measured value, threshold and sampling uncertainty to every finding.

Expose measurements in the part frame and test the same assembly in a rotated build frame. Keep calibration scoped to the current evaluation.

## Risks / Trade-offs

The resolution cannot distinguish a narrow slot. The operation must return an unresolved measurement with the required refinement. Test this alongside the success path before enabling the public interface.
