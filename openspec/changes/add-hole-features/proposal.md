# Proposal

## Why

Repeated Boolean cutters obscure machining dimensions and rebuild untouched geometry on parameter edits.

## What Changes

- Add mesh.hole(spec) and mesh.holes(specs) with entry frame, diameter, blind depth or through extent, optional end diameter, counterbore or countersink. Depends on frames and planar faces.
- Require a direct mesh path and benchmark it against hand-built geometry for a multi-hole mounting plate.

## Capabilities

### New Capabilities

- `hole-features` — Cut dimensioned holes in local frames.

### Modified Capabilities



## Impact

Core geometry, computed facade, public exports, examples and geometry benchmarks. Keep tessellated inputs and existing call forms. No new runtime dependency expected.
