# Proposal

## Why

Model authors need a place to share print and assembly instructions in the viewer. Example models also need to explain what users should see, particularly when an error is intentional.

## What Changes

- Export a Markdown tagged template named `note` for file-wide notes and notes emitted by the selected model and its helpers.
- Render both in one sidebar accordion, preserving Markdown headings and showing identical notes once.
- Preserve notes from failed renders so users can compare expected behavior with actual Status findings.
- Add expected-behavior notes to representative examples.

## Capabilities

### New Capabilities

- `model-notes` covers authoring, collecting, and displaying notes for sculpt files and model evaluations.

### Modified Capabilities

## Impact

Affects the public TypeScript API, evaluation and cache metadata, preview worker transport, sidebar, examples, and author documentation.
