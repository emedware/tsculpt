# Proposal

## Why

Scaling an entire part changes wall positions and cannot express a controlled fit for an asymmetric socket.

## What Changes

- Explicit per-side clearance will override a named calibrated fit, then the manufacturing default, then zero. Negative means interference. Unknown requested fits will fail. Sampling settings will leave nominal clearance unchanged.
- Round, asymmetric, keyed, polygonal and tapered profiles will support keeping either member fixed or splitting allowance, independent axial play and an explicit seating depth.
- The operation will reject collapsed or lost features and report sampled versus requested gaps.

## Capabilities

### New Capabilities

- `mating-fits` — Matched interfaces and signed clearance.

### Modified Capabilities

None.

## Impact

Affects tsculpt/manufacturing, contour offsets, hole features and assembly fixtures. Builds on add-manufacturing-profiles, add-hole-features and extend-solid-loft-correspondence. See [modeling and workflow backlog](../../../../openspec/missing.md) for examples.
