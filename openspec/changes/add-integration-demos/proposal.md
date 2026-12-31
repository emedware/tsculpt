# Proposal

## Why

Single-operation demos cannot show whether shared dimensions, mating clearances and printed parts stay consistent across exports. The existing coat-rack also needs a readable public-API implementation measured against its direct construction. The LEGO demo obscures how the brick fits together with hand-tuned overlaps, cutter offsets and a workaround for tube winding.

## What Changes

- Rewrite the coat-rack and LEGO brick/plate demos using readable public modeling operations. Add an electronics enclosure, articulated arm and duct manifold in `example/`.
- Give each model printable part exports, an assembly view and reproducible dimension, fit or connectivity checks.
- Preserve the original rack and its performance baseline before changing geometry.

## Capabilities

### New Capabilities

- `integration-demos` — Five parameterized, end-to-end modeling examples with cross-part verification.

### Modified Capabilities

None.

## Impact

Affects examples, integration and browser fixtures, benchmark references and usage documentation. Schedule after the modeling, parameter and manufacturing prerequisites in the design. Keep kernel implementations in their own changes.
