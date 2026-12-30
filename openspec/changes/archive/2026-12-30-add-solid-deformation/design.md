# Design

## Context

Sweep twist alone cannot deform a finished assembly component. Integration points include src/core public and computed geometry APIs. Prerequisites include add-local-coordinate-frames.

## Goals / Non-Goals

Provide bend, twist and deformation through reusable public interfaces. Keep existing unconfigured models working. Avoid special cases tied to one example or printer.

## Decisions

Map shared vertices once in a chosen frame over a bounded axial interval. Support bend radius, twist angle and a user point map.

Refine long edges before bending and carry endpoint frames outside the active interval. Check orientation and collisions.

Compare a parameter edit against direct mesh construction at equal sampling using press/docs/benchmarks.md. Verify boundary incidence, winding and expected dimensions before timing.

## Risks / Trade-offs

A mapping collapses distinct faces into zero area. The operation must report the affected faces and preserve the original. Test this alongside the success path before enabling the public interface.
