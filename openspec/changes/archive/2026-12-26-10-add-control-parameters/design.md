# Design

## Context

`src/core/globals.ts` defines `GenerationParameters` (with an index signature), `globalsConfig`, `defaultGlobals` and `generation`, plus `withGlobals`, which applies scoped overrides to `generation`, restores the previous globals afterwards, and serializes access through a `Semaphore`. `Parameters.vue` merges `globalsConfig` with model parameters automatically, so a new entry renders without UI code. `extrude()` in `src/core/types/extrusion.ts` resolves an adaptive segment length from `sampling.maxSegmentLength`, positive `generation.maxEdgeLength`, then `generation.grain`. Legacy `maxSegmentLength`/`grain` sampling keeps the original `ceil(endpointDistance / segmentLength)` count; positive `maxEdgeLength` chooses a uniform sample count and refines it until consecutive sampled path origins stay within the cap, probing the path when endpoints coincide so closed paths are supported. `linearExtrude` and `rotateExtrude` pass `{ type: 'count', samples }` computed from `grain`, so they are unaffected.

## Goals / Non-Goals

**Goals:**
- Add `maxEdgeLength` with default 0 and wire it into adaptive extrusion sampling.
- Preserve all existing outputs when the control is disabled.
- Document the deferred parameters and why.

**Non-Goals:**
- No `tolerance` alias for `grain` (avoid two overlapping controls).
- No `angleTolerance` or `minEdgeLength` (need tessellation algorithm support).
- No changes to `linearExtrude`/`rotateExtrude` sampling.

## Decisions

- **Parameter shape**: `maxEdgeLength: number` in `GenerationParameters`; `globalsConfig.maxEdgeLength = { default: 0, type: 'Decimal', args: [0, 100] }` (UI supports Decimal with min/max). `defaultGlobals.maxEdgeLength = 0`.
- **Sampling resolution**: an explicit positive finite `sampling.maxSegmentLength` and the `grain` fallback preserve the legacy count `ceil(endpointDistance / length)` with no extra sample, so disabled/default meshes do not change. When positive finite `generation.maxEdgeLength` is the active control, a helper starts from the endpoint-distance estimate, probes the path to estimate length for coincident/near-coincident endpoints (closed paths), and verifies/refines the uniform sample count until every consecutive sampled path origin is within `maxEdgeLength` (applying at most 16 refinement passes and stopping refinement beyond 1,000,000 samples). This enforces the cap on curved and unevenly parameterized paths rather than only using the endpoint chord.
- **Default disabled**: 0 keeps current behavior; no existing geometry changes.
- **Scoped globals (`withGlobals`)**: widen the override argument to `Partial<GenerationParameters>` so callers can set only the keys they need (for example `{ maxEdgeLength: 0.25 }`). Partial overrides merge over the current globals so omitted keys keep their existing/default values. Snapshot the current `generation` before applying the override and restore the previous globals exactly (including removing any extra keys) in a `finally` block, so `generation` is left unchanged when the scoped function returns (or throws). The `Semaphore` still serializes these mutations; the behavioral change is the partial override plus previous-globals restoration.
- **Docs**: update `openspec/missing.md` to show `maxEdgeLength` delivered and `tolerance`/`angleTolerance`/`minEdgeLength` deferred with rationale (`grain` already controls chordal deviation; the others need new tessellation logic).

## Risks / Trade-offs

- A global cap affects every adaptive extrusion in a render; users may forget it is set. Mitigation: default 0 (disabled) and visible in the Parameters panel.
- `withGlobals` now accepts partial overrides and restores previous globals when the scoped function returns, so callers cannot rely on a scoped override leaking out of the function; serialization via the semaphore still keeps concurrent scopes from interleaving.
- `tolerance` naming may be expected by users; documenting `grain` as the chordal tolerance control mitigates confusion.
