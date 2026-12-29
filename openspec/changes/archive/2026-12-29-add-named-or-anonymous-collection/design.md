# Design

## Context

Lofts build a map of hole IDs. Mating checks iterate footprint arrays. Fillets check station count before sorting by arc length. The variable-fillets spec still lives in the active add-variable-fillets change, so the new option contract belongs to the existing solid fillet entry point and leaves that change intact.

## Goals / Non-Goals

Keep one geometry path per operation and preserve existing array validation. Leave ordered loft sections, parallel holeIds, shape-carried holes, calibration and output types alone.

## Decisions

Use payload types without identity. Preserve existing item interfaces for array callers.

```ts
type NamedCollection<T> = Readonly<Record<string, T & { id?: never }>>
type NamedOrAnonymousCollection<T> =
  | NamedCollection<T>
  | readonly (T & { id?: string })[]
```

Use NamedOrAnonymousCollection with Omit<RadiusStation, 'id'>. For holes and features union the existing readonly array with NamedCollection of the corresponding payload. Making every array ID optional would weaken correspondence checks.

Normalize with a shared adapter using Object.entries, validating keys and resolved payloads before creating fresh objects with the key as id. Reject inline IDs even if equal to prevent two sources of identity. Pass arrays through to existing validators. JavaScript already collapses duplicate record keys before evaluation, so retain duplicate checks for array holes.

For explicit loft holes in public.ts, capture keyed entries once for dependency collection and reconstruction. Resolve computed entries before attaching IDs. Resolve whole computed collections before normalization. Feed concrete calls through the same adapter. Preserve shape-hole conflict detection.

Normalize mating features before footprint validation. In filletMesh resolve option precedence before normalization and the length check. Keep bare objects as options to avoid ambiguity with station names like segments. Preserve positional arrays. Check the computed mesh option resolver for both station field names.

## Risks / Trade-offs

- Widened input unions affect consumers reading array fields. Document array narrowing and test existing typed calls.
- Numeric-looking keys can enumerate in unexpected order. Test identity matching and arc-length sorting with reversed keys.
- Computed dependencies can drift between passes. Reuse the captured entries and test reevaluation with distinct loops.

## Migration Plan

Ship additively. Authors can move each array ID to a key, e.g. `features: { tab: { points } }`. Keep anonymous stations in arrays. To roll back, convert keyed examples to identified arrays before reverting the adapters and public unions. No persisted data migration is needed.
