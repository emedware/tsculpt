# Design

## Context

Copying completed solids cannot replay a cut on changing host faces. Integration points include src/core public and computed geometry APIs. Prerequisites include add-persistent-selection and add-local-coordinate-frames.

## Goals / Non-Goals

Provide generic feature patterns through reusable public interfaces. Keep existing unconfigured models working. Avoid special cases tied to one example or printer.

## Decisions

Sample frames by curve distance, face coordinates or caller placements. Apply orientation rules and stable exclusions before invoking each feature.

Batch independent edits and preserve input order for overlapping operations. Retain the existing geometry array APIs.

Compare a parameter edit against direct mesh construction at equal sampling using press/docs/benchmarks.md. Verify boundary incidence, winding and expected dimensions before timing.

## Risks / Trade-offs

A site leaves the host surface. The operation must report that site without committing a partial pattern. Test this alongside the success path before enabling the public interface.
