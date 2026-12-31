# Design

## Context

EntryViewer.vue currently combines format commands, stored quality edits and mesh inspection. After modules, both built-in and contributed writers use one preparation lifecycle.

## Goals / Non-Goals

Replace the browser dialog while keeping familiar format shortcuts. Consume generation-profiles and modules. Keep geometry resolution, provider execution, CLI and serialization outside the dialog.

## Decisions

### One export session

Open a disposable draft from the current configuration and selected format. Preserve named presets and skipped-lock explanations. Show a target selector only where meaningful. Resolve compatible formats through the manifest and preserve the current choice if possible. Isolate draft values by target and discard them on cancel, completion or entry change. Never bind fields to the persisted quality store.

### Progressive disclosure

Use labeled Output, Geometry and Validation groups with a conditional target section. Place labels and values in aligned columns, stacking on narrow screens. Show effective quality and source by default. Expand optional output profile selection with reset and locked-field reasons. Keep raw sampling controls in Generation settings and preview preferences in the viewer. Use schema-driven fields so a new provider needs no dialog branch. Keep keyboard focus, announced status and confirmation accessible while scrolling.

### Bind to the prepared revision

Subscribe to the modules lifecycle instead of rendering again. On edits, repair or undo, clear obsolete counts and findings and disable download immediately. Display preparation progress, provider-specific warnings and blocking errors. Retry the current draft. Confirm only the inspected revision and keep the draft available on encoding failure.

## Risks / Trade-offs

Rapid edits → debounce preparation but invalidate immediately. A provider removed on reload → clear its stale controls and explain the required reselection.

## Migration Plan

Retain existing format commands and automation labels where applicable. Replace the old dialog after parity tests with built-ins and synthetic providers. Keep the previous launcher available for rollback against the same preparation service.
