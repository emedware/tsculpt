# Proposal

## Why

The export dialog edits persistent preview and final grain alongside unrelated output options. Users need a direct download path and a clear view of the geometry that will be written.

## What Changes

- Replace both grain fields with a structured summary of effective reference quality and optional temporary settings.
- Present compatible targets, formats, contributed controls and final diagnostics using the modules lifecycle.
- Handle pending preparation, repair, failure and retry without extra configuration prompts.

## Capabilities

### New Capabilities
- `export-workspace` defines browser output selection, inspection and confirmation.

### Modified Capabilities
- `mesh-export` clarifies which inspected result is downloaded when preview and output differ.

## Impact

Requires generation-profiles and modules. Affects EntryViewer, browser controls and download tests. Reuses existing encoders and leaves CLI syntax and domain logic to their owners.
