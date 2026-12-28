# Proposal

## Why

`generation.grain` is the only tolerance control over the tessellation that fixes a model's precision at construction, and it is a chord-length target, not a deviation or angle guarantee. The remaining backlog controls — `tolerance`, `angleTolerance` and `minEdgeLength` — were deferred by `10-add-control-parameters` because each needs tessellation behavior that does not exist yet. Authors and agents need them to express precision intent directly instead of guessing a grain value and discovering faceting or sliver edges after a boolean or export.

## What Changes

- Add three global generation controls with default `0` (disabled): `tolerance` (chordal deviation bound), `angleTolerance` (maximum angle between adjacent facets, radians) and `minEdgeLength` (minimum sampled edge length).
- Introduce one shared tessellation rule so curves, curved 2D shapes, curved 3D primitives, fillet arcs and rotation/twist extrusion sampling resolve segment counts from the active controls: the largest requirement (existing grain estimate, `tolerance`, `angleTolerance`) capped by `minEdgeLength` without dropping below each constructor's structural minimum. Explicit per-constructor `segments` keeps overriding everything.
- Expose the three controls through `globalsConfig` so the parameters panel renders them, and make `withGlobals` handle them like `maxEdgeLength`.
- Document the controls and their limits in `openspec/missing.md` and `press/docs/geometry-model.md`, replacing the deferred entries.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `control-parameters`: adds requirements for the chordal deviation, angular and minimum-edge-length controls, their combination rules, and their presence in the generation parameter configuration.

## Impact

Affects `src/core/globals.ts`, `src/core/curves.ts`, `src/core/shapes.ts`, `src/core/geometries.ts`, `src/core/extrusions.ts`, `src/core/types/contour.ts` (fillet arc sampling), a new shared tessellation helper, tests, and docs. No public API shape changes and no behavior change while all three controls are at `0`.
