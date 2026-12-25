# Design

## Context

`src/core/globals.ts` defines `GenerationParameters` (with an index signature), `globalsConfig`, `defaultGlobals` and `generation`, plus `withGlobals` which copies keys through a `Semaphore`. `Parameters.vue` merges `globalsConfig` with model parameters automatically, so a new entry renders without UI code. `extrude()` in `src/core/types/extrusion.ts` computes `pathSamples` as `ceil(pathLength / (sampling.maxSegmentLength || generation.grain))`. `linearExtrude` and `rotateExtrude` pass `{ type: 'count', samples }` computed from `grain`, so they are unaffected.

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
- **Sampling resolution**: replace `sampling.maxSegmentLength || generation.grain` with a helper that returns the first positive finite value among `sampling.maxSegmentLength`, `generation.maxEdgeLength`, `generation.grain`. This preserves the existing fallback and treats 0/invalid as unset.
- **Default disabled**: 0 keeps current behavior; no existing geometry changes.
- **Docs**: update `docs/missing.md` to show `maxEdgeLength` delivered and `tolerance`/`angleTolerance`/`minEdgeLength` deferred with rationale (`grain` already controls chordal deviation; the others need new tessellation logic).

## Risks / Trade-offs

- A global cap affects every adaptive extrusion in a render; users may forget it is set. Mitigation: default 0 (disabled) and visible in the Parameters panel.
- `withGlobals` is serialized via a semaphore; no concurrency change.
- `tolerance` naming may be expected by users; documenting `grain` as the chordal tolerance control mitigates confusion.
