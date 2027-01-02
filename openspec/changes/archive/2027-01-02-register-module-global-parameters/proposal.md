# Proposal

## Why

The parameter-bucket refactor left library settings as duplicated metadata and namespaced function arguments, while shipped models still use captions as property names. Modules need typed, registered globals that operations read from the current evaluation, and model inputs need consistent identifier-based declarations.

## What Changes

- Introduce module-load registration of typed global defaults and reflection metadata, with typed reads scoped to each evaluation.
- Register built-in generation and manufacturing settings through the same contract; discover reachable controls without sculpt-side descriptor re-exports.
- **BREAKING** Remove global settings from sculpt function arguments and remove `lib:<package>:<label>` keys throughout source, runtime stores, saved configuration, selectors and public APIs. Use structured module identities and identifier field paths.
- **BREAKING** Migrate remaining shipped model declarations such as `'Part width': width` to `width`, with JSDoc captions and reusable buckets where fields are shared. No caption aliases or legacy readers.
- Preserve validation, layering, relevance, presets, cache invalidation and isolated preview/export behavior across the new representation.

## Capabilities

### New Capabilities

- `module-global-parameters`: Typed module registration, discoverable metadata and evaluation-scoped global reads.

### Modified Capabilities

- `parameter-workspace`: Discover registered module controls and address them structurally without encoded library keys.
- `parameter-files`: Persist globals using module identities and identifier paths; reject removed representations atomically.
- `parameter-buckets`: Require identifier-based shipped model declarations and keep globals out of model arguments.
- `configuration-presets`: Address module global fields structurally in presets, locks and batch axes.

## Impact

Touches core globals/types/workspace/files, manufacturing printing context, metadata discovery, worker and CLI evaluation, client stores and controls, presets/batches, examples, Press demos/docs and modeling skills. Existing alpha APIs and saved library settings change without a compatibility layer. Coordinate with the pending modules and generation-profiles designs; this change supplies parameter registration, not a general module system or quality-profile redesign.
