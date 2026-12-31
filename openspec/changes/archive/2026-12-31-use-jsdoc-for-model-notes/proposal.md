# Proposal

## Why

Authors can put model documentation such as build instructions in ordinary JSDoc, and readers can see it before the model finishes rendering. Models emit informational messages, warnings, and errors at runtime through a consistent API that supports interpolation and conditional reporting.

## What Changes

- Use leading JSDoc before the first import as file-wide Markdown and the selected model's JSDoc as model-specific Markdown. Keep both in the existing Notes panel.
- **BREAKING** Replace the public runtime note tag with static documentation. Migrate existing notes in examples and Press demos, preserving warning triggers and expected failure descriptions.
- Remove runtime note capture, cache replay, and render-result transport. Keep Notes independently collapsible in the viewer and omit JSDoc notes from CLI output.
- **BREAKING** Make `info`, `warn`, and `error` tagged templates. Make `assert(condition)` return those same reporting functions for falsy conditions and no-op tags for truthy conditions.
- Keep dynamic messages in Status. Block geometry export on errors in the viewer and CLI while allowing warnings and informational findings.
- Add a CLI diagnostic verbosity threshold with `info`, `warn`, and `error` levels. Default to `warn`.

## Capabilities

### New Capabilities

### Modified Capabilities

- `model-notes` changes the source and lifecycle of sidebar notes.
- `model-diagnostics` defines the new reporting API, export enforcement, and CLI verbosity.

## Impact

Affects sculpt metadata extraction, the public TypeScript API, preview worker and viewer, example models, Press demos and docs, and authoring skills.
