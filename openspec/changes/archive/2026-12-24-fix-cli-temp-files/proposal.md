# Proposal

## Why

Compilation writes a predictable source-adjacent .temp.js file and imports a reusable module URL.

## What Changes

- Create exclusively allocated unique temporary module filenames beside the source to preserve relative imports. Keep the existing pathToFileURL import (already used before this change; preserved and now covered by a packaged-CLI escaped-path scenario) and always clean up in finally. Unique URLs avoid stale module caching and concurrent collisions. Do not overwrite preexisting files.
- Add focused regression coverage and document observable behavior.

## Capabilities

### New Capabilities

- `cli-module-evaluation` covers the behavior described by this change.

### Modified Capabilities

None.

## Impact

Affected areas include src/cli/compiler.ts. Dependencies and coordination include none. Keep unrelated model and geometry changes outside scope.
