# Reusable parameter buckets

## Why

The enclosure repeats board dimensions and their ranges across eight exports. Position and target can have identical fields and captions yet need independent values. The current flat label identity makes both cases cumbersome.

## What Changes

- **Breaking:** use the case-sensitive input property path for model controls in TypeScript, CLI arguments, saved documents and presets. Adopt the new shape across the alpha repository without compatibility aliases.
- Declare reusable field defaults and metadata once with `parameterBucket`. Apply a bucket at the root or a named input. Resolve partial inputs in place and expose a typed input shape.
- Read viewer captions from field JSDoc. Keep export-specific controls discoverable through statically identifiable bucket calls and explicit projections.

## Capabilities

### Modified Capabilities

- `parameter-buckets` defines bucket declarations, runtime behavior and path identity.
- `parameter-files` defines nested model documents and leaf-wise resolution.
- `parameter-workspace` discovers fields and displays captions per binding.
- `configuration-presets` addresses locks and batch axes by field path.

## Impact

Affects the public modeling API, Vite metadata, argument reconstruction, viewer and worker, CLI and batch, fixtures, example parameter documents, Press and sculpt-authoring skills. Existing generation and printing settings retain their separate scopes. Geometry and surface APIs are outside this change.
