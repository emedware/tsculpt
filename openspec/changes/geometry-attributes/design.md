# Design

## Context

Depends on surfaces alone. Indexed face construction welds positions, operations filter faces and packed Boolean backends can discard parent information. Identity alone cannot locate a corner within a parent.

## Goals / Non-Goals

Provide opt-in mesh decoration and portable channels. Defer atlas layout, rendering materials, analytic geometry and domain-specific exporters.

## Decisions

### Store channels beside connectivity

Use an optional decorated facade over the indexed mesh. Validate domain, scalar type, tuple width, policy and buffer size against vertex, face, three-times-face or active surface counts. Keep corner data separate from position indices so seams do not split geometric adjacency. Use immutable owned buffers and copy on transfer when cached. Include schema, policy and data revisions in cache keys.

### Propagate at emission

Reuse surface finalization maps for retained faces, permutations and parent references. Remap surface slots by handle. For splits interpolate continuous values with parent barycentric weights before losing source keys. Copy discrete parent values, transform directional channels according to their policy and recompute normals when required. For generated or ambiguous values use registered defaults or recomputation, otherwise record unavailable ranges. Unknown operations must diagnose unsupported channels before discarding data.

Guard welds, coplanar merges, repair and decimation where values disagree. For decorated CSG retain parent keys and corner correspondence until interpolation, including reversal and optimized paths. Use a compatible fallback or report failure when a backend cannot preserve required ancestry. Permanent face history would burden every mesh. Serialize policy IDs and typed arrays only for decorated evaluations.

## Risks / Trade-offs

Backend drift → compare split values and seam partitions across paths. Memory growth → measure plain and decorated transfers separately and release temporary maps.

## Migration Plan

Land the opt-in facade, propagation adapters and worker support together with matching WASM. Keep plain signatures and packed fast paths. Roll back paired adapters and disable decorated entry points together.
