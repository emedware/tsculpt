# Design

## Context

Repair currently skips non-planar loops and reports non-manifold edges. Add explicit repair options for unambiguous cases while preserving current default behavior.

## Goals / Non-Goals

**Goals**

- Repair supported non-planar holes and non-manifold seams.

**Non-Goals**

- Changes to unrelated sculpt operations or file formats.

## Decisions

Add opt-in policies to the existing repair report and pipeline. For simple non-planar cycles use a projection only when it gives a simple loop and lift cap triangulation to original vertices with collision checks. For non-manifold seams separate disconnected manifold vertex fans or duplicate a shared edge when incident faces can be partitioned into independently manifold shells; report unresolved topology. Preserve default repair and source mesh immutability.

## Risks / Trade-offs

A plausible repair can introduce intersecting faces or change intended connectivity. Leave ambiguous cases open and report them.
