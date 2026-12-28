# Proposal

## Why

The documentation sidebar follows OpenSpec capability names, and most pages repeat acceptance scenarios. Readers need a guide organized around modeling tasks, with examples that show how to use the implemented features.

## What Changes

- Rebuild the Guide around getting started, creating profiles and faces, building and modifying solids, placing and repeating parts, inspecting and modifying meshes, and tuning and exporting.
- Put Internals at the end of the Guide and keep user-facing behavior where readers need it.
- Merge and rewrite pages around reader tasks. Preserve access through redirects for moved or merged routes.
- Illustrate every public operation beyond basic primitive construction with an example on the page that teaches it. Use existing feature sculpts where they fit, including a square-to-circle example for `loftSolid`.
- Preserve bilingual coverage and OpenSpec traceability while making navigation independent of the capability map.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `press-documentation` gains requirements for task-based guide navigation, on-page examples, and continuity for reorganized routes. Traceability supports pages covering multiple capabilities.
- `press-demos` clarifies coverage checks for interactive demos on pages that document multiple capabilities.

## Impact

The change affects the bilingual VitePress content, navigation, route handling, spec map, examples, documentation checks, and links into the Guide. It leaves geometry APIs, CLI behavior, and live deployment outside the scope.
