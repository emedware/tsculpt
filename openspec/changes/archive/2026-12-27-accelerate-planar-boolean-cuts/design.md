# Design

## Context

The existing section operation returns 2D loops. Solid clipping also needs shared boundary indices and oriented caps.

## Goals / Non-Goals

Preserve tessellation and ordered subtraction. Exclude general Boolean kernel replacement.

## Decisions

Expose cutByPlane(normal, origin = zero) on mesh and computed mesh. Keep the nonnegative signed half-space. Normalize the normal, classify vertices with a scale-aware tolerance, cache intersections per undirected edge and triangulate clipped faces. Reuse section framing and nesting rules, preserving collinear seam vertices when triangulating caps toward the negative normal.

Only accelerate ts-csg subtraction for verified axis-aligned solid boxes with five faces strictly clearing the operand and one transverse cut. Bounds alone cannot prove box shape. Preserve operand order and backend selection. Compare to forced general CSG before enabling dispatch.

## Risks / Trade-offs

Ambiguous coplanarity or failed manifold checks → fall back to general subtraction. For explicit cuts use a bounding cutter for recoverable degeneracies and report invalid inputs. Keep a direct route to general CSG to avoid recursion.
