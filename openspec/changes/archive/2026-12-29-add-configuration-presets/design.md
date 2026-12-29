# Design

## Context

Re-entering printer, material and assembly values makes comparisons across exports difficult to reproduce. Integration points include viewer parameter workspace and CLI compile orchestration. Prerequisites include add-parameter-files.

## Goals / Non-Goals

Provide reusable presets and batch variants through reusable public interfaces. Keep existing unconfigured models working. Avoid special cases tied to one example or printer.

## Decisions

Represent profiles as named partial parameter documents with ordered parent references. Expand parents first, detect cycles by active path and retain per-key provenance. A lock blocks preset writes and lists skipped fields.

Compare resolved snapshots by stable identifier and unit. Scope optional last-used state to file and schema version. Reset removes the selected override layer to reveal defaults.

Expand finite named axes in declaration order. Preflight every combination, export and output name before evaluation. Isolate evaluation snapshots and report each failed variant by name.

## Risks / Trade-offs

Two variant names expand to one path. Expected handling — the error identifies both combinations and no file is overwritten. Test this alongside the success path before enabling the public interface.
