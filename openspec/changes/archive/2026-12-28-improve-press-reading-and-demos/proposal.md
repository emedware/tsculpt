# Proposal

## Why

The reorganized Guide still contains copied acceptance scenarios. Its live examples also need reliable camera interaction, type-aware controls and source listings that fit the reading area.

## What Changes

- Rewrite specification-style prose in both locales as explanations, instructions and troubleshooting guidance. Keep traceability in the spec map and retain visible spec links only where useful to readers.
- Let readers activate a demo viewport to orbit, pan and zoom using the main viewer's gesture conventions. Preserve page scrolling while the viewport is inactive.
- Honor parameter types, ranges and valid defaults in demo controls. Review existing declarations and correct the main viewer wherever it shares the reported invalid-input behavior.
- Format the actual demo sources with Biome, shorten instructional lines and verify the rendered listings at desktop and mobile widths.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `press-documentation` covers explanatory prose and traceability through the capability map.
- `press-demos` covers camera activation, typed controls and readable source listings.
- `parameter-controls` covers legal numeric values emitted by controls without changing the existing preview and commit contract.

## Impact

Affects the bilingual Guide, docs checker and contributor guidance, embedded demo renderer, sculpt declarations and parameter controls. Geometry APIs remain outside this change.
