# Tasks

## 1. Integration

- [x] 1.1 Confirm prerequisites (add-parameter-buckets) and add a failing test in which a box-only model imports an unused library, then a conditional curved part is added.
- [x] 1.2 Combine static export reachability through imports with per-evaluation read sets. Retain uncertain paths as conditional. Expose a package-keyed descriptor and scoped read interface to third-party libraries. Preserve globalsConfig and explicit sampling precedence.
- [x] 1.3 Render recursive collapsible groups keyed by source and label. Reuse slider commit handling. Bind parameter snapshots to evaluation and preview cache keys, invalidate affected nodes and discard late results from older snapshots.
- [x] 1.4 Add a typed dependency graph for derived expressions and validation. Evaluate pure arithmetic and comparisons in dependency order, detect cycles and keep post-build measurements read-only.

## 2. Verification

- [x] 2.1 Test discovery. When a box-only model imports an unused library, then a conditional curved part is added, verify that unused library settings stay hidden, curve settings become discoverable even before the branch runs and unrelated exports show them disabled.
- [x] 2.2 Test scoped updates. When two previews use different grain and only one changes foot angle, verify that the other preview retains its sampling and unaffected cached nodes are reused.
- [x] 2.3 Test dependencies. When a derived radius exceeds the available wall or depends on itself, verify that the viewer reports the failing relationship and retains the last valid result.

## 3. Delivery

- [x] 3.1 Document defaults, failure behavior and a runnable example for relevant controls and isolated updates. Update openspec/missing.md.
- [x] 3.2 Run npm run check:type, npm test and npm run test:integration. Exercise the public workflow in src/client/components/Parameters.vue, src/core/computed/base.ts and worker evaluation and record results.

## 4. Demo

- [x] 4.1 Implement and verify the demo for this change as specified in the [demo backlog](../../../demos.md). Remove its entry once the demo and checks pass.
