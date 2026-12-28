# Proposal

## Why

Only `grain` is exposed as a global generation control; the backlog lists `tolerance`, `angleTolerance`, `maxEdgeLength` and `minEdgeLength`. This change delivers the well-defined, low-risk subset now: a global `maxEdgeLength` wired into adaptive extrusion sampling, while explicitly deferring parameters that need new algorithm support. Quick-win order 10 of 10.

## What Changes

- Add `maxEdgeLength` to `GenerationParameters`, `globalsConfig` and `defaultGlobals` with default 0 (disabled).
- Use `generation.maxEdgeLength` as the default adaptive sampling cap in `extrude()` when `sampling.maxSegmentLength` is not provided and the value is positive; otherwise keep using `generation.grain`.
- Keep existing behavior when `maxEdgeLength` is 0 so current outputs do not change.
- Document `grain` as the chordal tolerance control; explicitly defer `tolerance`, `angleTolerance` and `minEdgeLength` to a later change requiring tessellation algorithm support.

## Capabilities

### New Capabilities

- `control-parameters`: global generation controls beyond `grain`, starting with `maxEdgeLength`.

### Modified Capabilities

None.

## Impact

Affected code: `src/core/globals.ts`, `src/core/types/extrusion.ts`, tests, `openspec/missing.md`. The UI renders the new parameter automatically through `globalsConfig`; no UI component change is required.
