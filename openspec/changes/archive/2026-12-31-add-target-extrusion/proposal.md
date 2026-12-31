# Proposal

## Why

A fixed extrusion length becomes stale when a reference plate moves or tilts. A model should be able to follow that plate and preserve a specified clearance without recalculating the extrusion length by hand.

## What Changes

- Extrude an existing closed profile to a horizontal plane defined by its height.
- Use the infinite supporting plane of one explicitly selected planar face, including an inclined face. The face supplies the plane even when the profile extends beyond its edges.
- Apply a signed axial offset and recompute the cap when the reference moves.

General surface intersection, finite-face clipping and automatic choice among targets are deferred. They would require a separate proposal and are outside the acceptance criteria for this change.

## Capabilities

### New Capabilities

- `target-extrusion` — Extrude to a horizontal plane or one selected planar face with signed axial clearance.

### Modified Capabilities

None.

## Impact

Affects the concrete and computed geometry APIs, persistent face selection integration, the extrude-to-face demo, Press documentation and paired benchmarks. The broader implementation in the working tree is a prototype. Replace its geometry path as part of this change.
