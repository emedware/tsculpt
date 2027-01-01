# Compose mechanical relationships

## Why

The rack has calibrated mating operations, yet its designer still translates a round stock diameter into contours and chooses how to cut each counterpart. The enclosure derives its mounting coordinates in multiple builders. The arm computes elbow and tip positions and separately describes the elbow travel for collision analysis. A reader should be able to trace one physical relationship from its declaration to all the parts it governs.

## What Changes

- Define a reusable nominal mating feature and derive socket members and bore cutters at explicit depths and placements.
- Share named mounting sites between PCB holes and case standoffs in their respective local coordinates.
- Define revolute connections between local mount frames and derive assembled poses, multipart assembly transforms and requested single-joint motion checks from those connections.
- Demonstrate the public authoring workflow on the rack, enclosure and articulated arm.

## Capabilities

### New Capabilities

- `assembly-joints` covers hierarchical revolute placement and single-joint path evaluation.

### Modified Capabilities

- `mating-fits` adds reusable design relationships over the existing calibrated fit operations.
- `feature-patterns` adds reuse of mounting sites across part builders.

## Impact

Extends the modeling and manufacturing APIs and their consumer examples. Existing local frames, feature patterns, printing context, assembly checks and multipart exporter supply the underlying operations. The planned manufacturing-assembly change owns illustrated guides. Parameter buckets and surface identity can progress independently.
