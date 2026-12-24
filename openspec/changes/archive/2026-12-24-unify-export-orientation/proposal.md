# Proposal

## Why

Browser export swaps Y/Z while CLI preserves source axes.

## What Changes

- After fix-export, use source coordinates consistently for browser and CLI STL/OBJ output. Remove the browser-only swap and winding reversal. Document the browser orientation compatibility change. Update fix-export acceptance tests after that proposal is implemented. Import conventions remain outside this change.
- Add focused regression coverage and document observable behavior.

## Capabilities

### New Capabilities

- `export-orientation` covers the behavior described by this change.

### Modified Capabilities

None.

## Impact

Affected areas include src/io/jscadGen.ts and src/cli/compiler.ts. Dependencies and coordination include fix-export. Keep unrelated model and geometry changes outside scope.
