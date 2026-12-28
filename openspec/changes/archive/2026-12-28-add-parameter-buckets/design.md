# Design

## Context

The Vite metadata extractor stores one flat map per function. Matching parts can silently receive different dimensions. Integration points include src/vite/paramMetadata.ts, src/core/types/parameters.ts, CLI compiler and coat-rack example. Prerequisites include existing labeled signatures.

## Goals / Non-Goals

Provide shared labels and nested function arguments through reusable public interfaces. Keep existing unconfigured models working. Avoid special cases tied to one example or printer.

## Decisions

Extract a recursive binding tree once for both Vite and CLI. Index leaves by exact label and store per-export argument paths separately. Preserve flat signatures, @group, destructuring aliases and ordinary calls without file-level config exports.

Use a leading `// @unit <unit>` comment on a parameter declaration to display the unit in the viewer and include it in shared declaration comparisons. Units are labels and do not convert values.

Require a type assertion to expose a managed control. Resolve literals and simple constant expressions without executing sculpt code. Mutable bindings and calls stay with the original function.

Compare normalized metadata before evaluation. Keep unresolved defaults executable only in the original function and diagnose unverifiable shared defaults. Preserve distinct keys for model, generation and package controls.

Extend coat-rack signatures and replace fixed rod radii in sockets, preview, hooks and angle calculations. Preserve the 18 mm reference and validate thin or impossible walls at range edges.

## Risks / Trade-offs

A group moves and a binding is renamed. Expected handling — the saved label still resolves and direct calls without arguments use the declared defaults. Test this alongside the success path before enabling the public interface.
