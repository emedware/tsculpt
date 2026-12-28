# Tasks

## 1. Integration

- [ ] 1.1 Confirm prerequisites (existing labeled signatures) and add a failing test in which a user sets Rod diameter to 19 across differently grouped declarations.
- [ ] 1.2 Extract a recursive binding tree once for both Vite and CLI. Index leaves by exact label and store per-export argument paths separately. Preserve flat signatures, @group, destructuring aliases and ordinary calls without file-level config exports.
- [ ] 1.3 Compare normalized metadata before evaluation. Keep unresolved defaults executable only in the original function and diagnose unverifiable shared defaults. Preserve distinct keys for model, generation and package controls.
- [ ] 1.4 Extend coat-rack signatures and replace fixed rod radii in sockets, preview, hooks and angle calculations. Preserve the 18 mm reference and validate thin or impossible walls at range edges.

## 2. Verification

- [ ] 2.1 Test model identity. When a user sets Rod diameter to 19 across differently grouped declarations, verify that hangerHub, foot, centerHooks and sideHooks use radius 9.5 before allowances, while Show rods remains exclusive to the hub.
- [ ] 2.2 Test declaration errors. When two Socket depth declarations have different ranges, verify that both export paths are reported and neither declaration wins by order.
- [ ] 2.3 Test compatibility. When a group moves and a binding is renamed, verify that the saved label still resolves and direct calls without arguments use the declared defaults.

## 3. Delivery

- [ ] 3.1 Document defaults, failure behavior and a runnable example for shared labels and nested function arguments. Update openspec/missing.md.
- [ ] 3.2 Run npm run check:type, npm test and npm run test:integration. Exercise the public workflow in src/vite/paramMetadata.ts, src/core/types/parameters.ts, CLI compiler and coat-rack example and record results.

## 4. Demo

- [ ] 4.1 Implement and verify the demo for this change as specified in the [demo backlog](../../demos.md). Remove its entry once the demo and checks pass.
