# Design

## Context

Land after surfaces. Vite parameter metadata tracks control reads, while EntryViewer owns preview, repair and download. A static read list can miss global controls used inside primitives. The CLI must resolve the same contributions without a UI.

## Goals / Non-Goals

Support trusted imported packages and optional contributions. Leave arbitrary plugin installation, domain presets and a new sampling solver outside this change.

## Decisions

### Discover per entry

Resolve a package-declared descriptor export on runtime dependency edges before tree shaking. Count explicit side-effect imports and follow model dependencies, stopping at provider and core boundaries. Reuse the Vite metadata traversal and a common CLI resolver. Deduplicate by canonical origin and ID. Reject collisions in each contribution category including built-ins. A process singleton would leak across parallel compiles. On reload replace the immutable entry manifest and discard stale dispatches.

### Separate metadata from execution

Send serializable IDs, versions, labels, schemas and requirements to the UI. Resolve callbacks in the evaluating host by ID. Allow descriptors containing any subset of controls, presets, surface properties, overlays, operations, generation recommendations, diagnostics, targets and writers. Bind external properties by result-local surface slot and snapshot. Re-resolve selections after rebuilding and report unresolved selections. No UV dependency.

Reuse namespaced library storage and existing validation, reset, locks and preset serialization. Keep global controls in a dedicated section independent of read discovery. Scope edits to model reads, target generation, analysis, output or display. Apply recommendations over defaults before explicit values and locks. Preserve explicitness separately from a defaults-filled store. Preview overrides stay local.

### Prepare once

Resolve target and writer IDs independently by advertised capabilities. Preserve ordinary mesh export as the default. Expose optional target and format IDs to CLI and viewer. Key preparation by entry revision, manifest versions, resolved inputs, target, format and repair state. Run generation, target operations and required attribute preparation, then freeze the result. Inspect that result in the dialog and reuse it for encoding. Repair creates a new revision. Discard obsolete completions and block confirmation while pending.

Filter checks by declared target, format and capabilities. Run each once per result in stable qualified ID order, capturing severity, message and optional element references. A required missing provider, failed check or error blocks output. Stage bytes before publication. This addresses issue #1 even for the built-in path. Separate inspection and encoding renders could disagree.

## Risks / Trade-offs

Stale worker IDs → verify the manifest revision before invoking providers. Expensive checks → reuse results for unchanged snapshots and cancel superseded jobs.

## Migration Plan

Introduce the resolver with fixture packages, then wrap built-in writers and route both hosts through preparation. Preserve legacy commands, extensions and presets. Disable contributed registrations independently if rollback is needed.

## Composing modules

Treat package paths as discovery hints. A descriptor declares required provider IDs with resolvable entry points, optional capability IDs and contribution destinations by host ID and slot. Resolve the required graph before binding optional hooks. Sort dependencies first with qualified ID tie breaks. Validate missing IDs, cycles and slot collisions before committing the manifest. Resolve optional integrations against that complete set without importing absent providers. A required destination belongs in the required graph. Placement alone never imports a module or gives the host ownership of child settings.

A child can add a parameter group, preparation operation, diagnostic or writer to an existing target. Order enabled operations by declared phase and then provider order. Allow a preparation step to return a named set of results, defaulting to one. Validate every member and stage all bytes before publishing. Revision keys include active providers and resolved contributions. Reload removes obsolete contributions even when a shared parent stays active.
