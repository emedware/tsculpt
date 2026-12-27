# Proposal

## Why

Authors repeat trigonometry and reverse triangles by hand for inclined or mirrored parts.

## What Changes

- Expose frame({origin,z,xHint}), point, direction, inverse, compose, mirror and place(mesh).
- Require a direct mesh path and benchmark it against hand-built geometry for repeated angled brackets.

## Capabilities

### New Capabilities

- `local-coordinate-frames` — Place geometry in reusable local frames.

### Modified Capabilities



## Impact

Core geometry, computed facade, public exports, examples and geometry benchmarks. Keep tessellated inputs and existing call forms. No new runtime dependency expected.
