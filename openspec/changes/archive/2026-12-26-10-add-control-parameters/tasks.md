# Tasks

## 1. Global parameter

- [x] 1.1 Add `maxEdgeLength` to `GenerationParameters`, `globalsConfig` (default 0, Decimal bounds) and `defaultGlobals`; verify tests confirm the config entry and `withGlobals` scoping/restoration.
- [x] 1.2 Verify non-positive/non-finite values behave as disabled.

## 2. Adaptive extrusion sampling

- [x] 2.1 Update adaptive `extrude()` sampling to resolve `sampling.maxSegmentLength`, then positive `generation.maxEdgeLength`, then `generation.grain`; verify tests cover the global cap driving sample count, explicit override precedence and disabled-control grain behavior.
- [x] 2.2 Run existing extrusion tests to verify outputs are unchanged with `maxEdgeLength` at its default.

## 3. Integration

- [x] 3.1 Verify the parameters panel exposes the new control through `globalsConfig` (type/default compatible with `Parameter.vue`).
- [x] 3.2 Update `openspec/missing.md` (mark `maxEdgeLength` delivered; document deferred `tolerance`/`angleTolerance`/`minEdgeLength`) and run `npm test` and `npm run check:type`.
