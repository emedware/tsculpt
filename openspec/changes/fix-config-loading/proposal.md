# Proposal

## Why

JS, CJS and TS configs are discovered but silently replaced with defaults, and -c uses only a directory.

## What Changes

- Honor an explicit config filename exactly. Evaluate supported JS/CJS configs and transpile TS configs using the existing TypeScript dependency. Resolve paths with file URLs and key any cache by resolved config identity. Validate config values and report loading failures. Keep documented default merging.
- Add focused regression coverage and document observable behavior.

## Capabilities

### New Capabilities

- `configuration-loading` covers the behavior described by this change.

### Modified Capabilities

None.

## Impact

Affected areas include src/cli/config.ts and src/cli/commands/compile.ts and dev.ts. Dependencies and coordination include fix-cli-temp-files. Keep unrelated model and geometry changes outside scope.
