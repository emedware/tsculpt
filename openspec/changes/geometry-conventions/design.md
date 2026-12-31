# Design

## Context

Local frames already compose rigid placements. The multipart writer accepts millimetres and visual formats use other units. Keep the existing frame and writer contracts.

## Goals / Non-Goals

Share conventions without storing exact primitives, changing every numeric argument or requiring a scene graph.

## Decisions

### Carry conventions with evaluation

Normalize declarations to metres per unit and a signed orthonormal basis with explicit forward and up axes. Derive defaults from +Z up and +Y forward. Reject conflicting declarations before evaluation. Keep origin and basis in the snapshot and cache key. Existing scalar APIs stay in model coordinates. A global mutable scale would leak between simultaneous exports.

### Convert at boundaries

Convert a length by source scale divided by destination scale, raising this factor to the dimension for area and volume. Resolve relative values against a supplied length before construction to avoid a bounds feedback loop. Use tagged angle conversions at UI boundaries. Keep numerical solver tolerances separate.

Reuse local frames for rigid transforms and an affine adapter for nonuniform placement. Compose parent times local for column vectors. Transform directions by the linear part, normals by normalized inverse transpose and reverse winding on negative determinant when baking. Reject singular inverses. Convert node translations and resource geometry once in their respective spaces. Record destination conventions on the derived snapshot. Keep the millimetre-only multipart encoder behind this adapter.

## Risks / Trade-offs

Double scaling → compare equivalent source units, repeated output and nested transformations. Basis ambiguities → use asymmetric fixtures with known front faces.

## Migration Plan

Introduce adapters before profiles. Verify unannotated legacy fixtures and roll back by removing opt-in declarations while retaining numeric paths.
