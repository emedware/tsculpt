# Proposal

## Why

Expected warnings and build instructions describe the sculpt source. Authors should be able to write them as ordinary JSDoc, and readers should be able to see them before a model finishes rendering.

## What Changes

- Use leading JSDoc before the first import as file-wide Markdown and the selected model's JSDoc as model-specific Markdown. Keep both in the existing Notes panel.
- **BREAKING** Replace the public runtime note tag with static documentation. Migrate existing notes in examples and Press demos, preserving warning triggers and expected failure descriptions.
- Remove runtime note capture, cache replay, and render-result transport.

## Capabilities

### New Capabilities

### Modified Capabilities

- `model-notes` changes the source and lifecycle of sidebar notes.

## Impact

Affects sculpt metadata extraction, the public TypeScript API, preview worker and viewer, example models, Press demos and docs, and authoring skills.
