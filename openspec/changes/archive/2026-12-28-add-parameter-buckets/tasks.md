# Tasks

## 1. Integration

- [x] 1.1 Confirm prerequisites (existing labeled signatures) and add a failing test in which a user sets Rod diameter to 19 across differently grouped declarations.
- [x] 1.2 Extract a recursive binding tree once for both Vite and CLI. Index leaves by exact label and store per-export argument paths separately. Preserve flat signatures, @group, destructuring aliases and ordinary calls without file-level config exports.
- [x] 1.3 Compare normalized metadata before evaluation. Keep unresolved defaults executable only in the original function and diagnose unverifiable shared defaults. Preserve distinct keys for model, generation and package controls.
- [x] 1.4 Extend coat-rack signatures and replace fixed rod radii in sockets, preview, hooks and angle calculations. Preserve the 18 mm reference and validate thin or impossible walls at range edges.

## 2. Verification

- [x] 2.1 Test model identity. When a user sets Rod diameter to 19 across differently grouped declarations, verify that hangerHub, foot, centerHooks and sideHooks use radius 9.5 before allowances, while Show rods remains exclusive to the hub.
- [x] 2.2 Test declaration errors. When two Socket depth declarations have different ranges, verify that both export paths are reported and neither declaration wins by order.
- [x] 2.3 Test compatibility. When a group moves and a binding is renamed, verify that the saved label still resolves and direct calls without arguments use the declared defaults.

## 3. Delivery

- [x] 3.1 Document defaults, failure behavior and a runnable example for shared labels and nested function arguments. Update openspec/missing.md.
- [x] 3.2 Run npm run check:type, npm test and npm run test:integration. Exercise the public workflow in src/vite/paramMetadata.ts, src/core/types/parameters.ts, CLI compiler and coat-rack example and record results.

## 4. Demo

- [x] 4.1 Implement and verify the demo for this change as specified in the [demo backlog](../../../demos.md). Remove its entry once the demo and checks pass.

## Verification results

- `npm run check:type` and `npm --prefix example run typecheck` passed.
- `npm test` passed all 1,015 tests, including extraction, argument reconstruction, and CLI conflict checks.
- `npm run test:integration` passed all 133 tests, including the coat-rack geometry and the pin and socket demo.
- The viewer parameter suite passed all 13 browser tests, including shared values across exports and isolation between files.
- The Press build, documentation check, all eight demo checks, and nine browser smoke tests passed.
- `npm run test:skills` installed and compiled all eight packaged skills.
