# Design

## Context

The current maxEdgeLength control bounds adaptive extrusion paths, while primitive and curve constructors still sample through their own paths.

Coordinate after `add-tessellation-controls`. If an automatic sample count cannot meet both a maximum and a minimum edge length, prioritize the maximum cap and document that conflict.

## Goals / Non-Goals

**Goals**

- Apply maximum edge length to curved constructor samples.

**Non-Goals**

- Changes to unrelated sculpt operations or file formats.

## Decisions

Coordinate with add-tessellation-controls and use its shared segment-count policy. Extend the positive cap to sampled chords for automatic curved constructors using arc length or checked refinement. Preserve explicit segments and define the priority when minEdgeLength conflicts. Flat interior edges remain outside this sampling guarantee.

Check automatically sampled curved boundaries at the active cap and explicit-override behavior without altering the adaptive extrusion path contract.

## Risks / Trade-offs

Conflicting sampling requests can inflate meshes or violate established overrides. Test disabled defaults and document precedence.
