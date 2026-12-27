# Design

## Context

Parameters.vue divides globals from model values, while conditional geometry can change which controls matter during editing. Integration points include src/client/components/Parameters.vue, src/core/computed/base.ts and worker evaluation. Prerequisites include add-parameter-buckets.

## Goals / Non-Goals

Provide relevant controls and isolated updates through reusable public interfaces. Keep existing unconfigured models working. Avoid special cases tied to one example or printer.

## Decisions

Combine static export reachability through imports with per-evaluation read sets. Retain uncertain paths as conditional. Expose a package-keyed descriptor and scoped read interface to third-party libraries. Preserve globalsConfig and explicit sampling precedence.

Render recursive collapsible groups keyed by source and label. Reuse slider commit handling. Bind parameter snapshots to evaluation and preview cache keys, invalidate affected nodes and discard late results from older snapshots.

Add a typed dependency graph for derived expressions and validation. Evaluate pure arithmetic and comparisons in dependency order, detect cycles and keep post-build measurements read-only.

## Risks / Trade-offs

A derived radius exceeds the available wall or depends on itself. Expected handling — the viewer reports the failing relationship and retains the last valid result. Test this alongside the success path before enabling the public interface.
