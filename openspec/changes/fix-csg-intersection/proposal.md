# Proposal

## Why

The native intersect_coplanar_partial_overlap regression returns only four triangles for overlapping boxes.

## What Changes

- Repair coplanar BSP intersection classification and face retention. Preserve outward orientation and triangulate complete boundaries. Check geometry rather than weakening the failing face-count assertion.
- Add focused regression coverage and document observable behavior.

## Capabilities

### New Capabilities

- `solid-intersection` covers the behavior described by this change.

### Modified Capabilities

None.

## Impact

Affected areas include crates/ts-csg/src/bsp.rs and crates/ts-csg/src/lib.rs. Dependencies and coordination include none. Keep unrelated model and geometry changes outside scope.
