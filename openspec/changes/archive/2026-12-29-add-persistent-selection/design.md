# Design

## Context

Triangle indices change with tessellation, making index-based attachments unstable. Integration points include src/core public and computed geometry APIs. Prerequisites include add-local-coordinate-frames.

## Goals / Non-Goals

Provide persistent face, edge and vertex selection through reusable public interfaces. Keep existing unconfigured models working. Avoid special cases tied to one example or printer.

## Decisions

Attach source names and operation lineage to selection handles. Propagate correspondence through placement, triangulation and edits.

Resolve candidates by lineage and topology, with position used only to disambiguate within a stated tolerance.

Compare a parameter edit against direct mesh construction at equal sampling using press/docs/benchmarks.md. Verify boundary incidence, winding and expected dimensions before timing.

## Risks / Trade-offs

A face splits into two indistinguishable descendants. The operation must report ambiguity and both candidates instead of silently choosing one. Test this alongside the success path before enabling the public interface.
