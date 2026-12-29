# Design

## Context

One-to-one ring correspondence leaves branched ducts to hand triangulation. Integration points include src/core public and computed geometry APIs. Prerequisites include extend-solid-loft-correspondence and add-surface-patches.

## Goals / Non-Goals

Provide loft with topology changes through reusable public interfaces. Keep existing unconfigured models working. Avoid special cases tied to one example or printer.

## Decisions

Accept explicit split, merge, hole-start and hole-stop events keyed by loop IDs between stations. Build trimmed junction patches with shared seams.

Reverse inner strips and verify closed links around each junction, component connectivity and passage continuity.

Compare a parameter edit against direct mesh construction at equal sampling using press/docs/benchmarks.md. Verify boundary incidence, winding and expected dimensions before timing.

## Risks / Trade-offs

A branch has no assigned parent. The operation must report the event and unmatched loop before meshing. Test this alongside the success path before enabling the public interface.
