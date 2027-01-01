# Design

## Context

The rack already uses matingProfiles and matingPair, the enclosure computes board half-extents minus mounting inset in multiple places, and the arm constructs world-space pivots in jointGeometry. Existing feature patterns accept explicit frames. checkAssemblyPath evaluates rotation with a supplied pivot and axis. Multipart export already distinguishes assembly and print poses.

## Goals / Non-Goals

Make the nominal member, mating intent, mounting sites and local joint frames visible in the sculpt. Scope the first joint implementation to rooted rigid linkages and one moving angle per requested sweep. Surface-derived frames, illustrated assembly steps, closed-loop constraint solving and multi-axis motion planning belong to separate work.

## Decisions

The following consumer code illustrates the intended level of expression. API spelling may follow existing public conventions.

```ts
const rod = roundStock({ diameter: rodDiameter })
const joint = rod.mating({ fit })
const footSocket = joint.socket({ depth: socketDepth, wall: 3 })
const hookBore = joint.bore({ depth: collarDepth })
```

Return geometry usable in existing placement and Boolean operations. Resolve stock cross section, sampling and fit through existing contour and mating code in the active evaluation. A cutter request should require only its relevant inputs. Keep each consumer's depth explicit. Expose resolved dimensions and diagnostics through existing results. Avoid module-global caching of material-specific geometry.

Give the board one local mounting pattern, derived once from its footprint and inset. Reuse its stable IDs and rigid site frames for PCB cuts and standoff seats. Convert each site from the board datum into the receiving part's local coordinates before constructing geometry. Prefer existing frame and pattern values wherever they suffice.

```ts
const shoulder = revolute(base.shoulderMount, upperArm.proximal, { angle: shoulderAngle })
const elbow = revolute(upperArm.distal, forearm.proximal, { angle: elbowAngle })
```

Each endpoint identifies an instance and a local frame. With column-vector notation the child world transform is parentWorld × parentMount × rotateZ(angle) × inverse(childMount). Specify angular units explicitly at the public boundary and convert the demo's degree controls once. Pin instances can be fixed placements on the corresponding member. Resolve placements by instance ID so repeated uses of one part definition stay independent. Export native members with their print transforms and feed computed assembly transforms to the existing multipart representation.

For a sweep, hold the other angles fixed. At the starting pose resolve the parent mount into world coordinates, then rotate the selected child and its rigidly moving descendants about that pivot through the requested angle delta. Reuse checkAssemblyPath for each requested moving-member/obstacle pair. Preserve pair identities, tolerances, intentional-contact handling and unresolved intervals. Verify the sign and origin using an off-origin, rotated parent and a non-identity child mount.

## Risks / Trade-offs

Swapped axes can look correct in a neutral pose. Test asymmetric frames, nonzero angles and actual pin/hole alignment. Geometric agreement alone can hide a duplicated fit or transform in the sculpt. Review each example together with its helpers and use independent geometric references only in tests.

## Migration Plan

Deliver shared features first, then joint placements and path checks. Migrate the rack, enclosure and arm separately against their existing fixtures. Use existing gridArray and tube operations; integer triple counts are already accepted. Neither named surfaces nor parameter bucket migration is a prerequisite.
