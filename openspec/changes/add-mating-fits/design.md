# Design

## Context

Scaling an entire part changes wall positions and cannot express a controlled fit for an asymmetric socket. Integration points include tsculpt/manufacturing, contour offsets, hole features and assembly fixtures. Prerequisites include add-manufacturing-profiles, add-hole-features and extend-solid-loft-correspondence.

## Goals / Non-Goals

Provide matched interfaces and signed clearance through reusable public interfaces. Keep existing unconfigured models working. Avoid special cases tied to one example or printer.

## Decisions

Expose matingPair(profile, options) and a single cutter helper through the optional library. Offset corresponding boundaries in a common frame using adjacent edge normals, preserving unaffected surfaces. Define axial play independently at the seated stop.

For a positive gap g and female share f in [0,1], expand the socket by f*g and contract the male by (1-f)*g. Use f=1 by default. Check offsets for lost loops, self-intersections and collapsed keys. Measure tapered profiles at the declared seating plane.

Use a direct ring path for round pairs and general offsets for keyed profiles. Compare actual sampled sections to the requested tolerance and report deviation separately from fit.

## Risks / Trade-offs

A negative offset eliminates a key. Expected handling — the key and failed allowance are identified before returning either member. Test this alongside the success path before enabling the public interface.
