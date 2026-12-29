# Design

## Context

Scaling a whole housing moves its mating plane. Integration points include src/core public and computed geometry APIs. Prerequisites include add-persistent-selection.

## Goals / Non-Goals

Provide draft and taper through reusable public interfaces. Keep existing unconfigured models working. Avoid special cases tied to one example or printer.

## Decisions

Intersect selected walls with a neutral plane and displace sections by signed axial distance times tangent of draft angle.

Retrim incident neighbors along shared lines and verify positive oriented volume and clearance.

Compare a parameter edit against direct mesh construction at equal sampling using press/docs/benchmarks.md. Verify boundary incidence, winding and expected dimensions before timing.

## Risks / Trade-offs

The displacement collapses a wall. The operation must identify the face and return no modified mesh. Test this alongside the success path before enabling the public interface.
