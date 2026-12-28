# Tasks

## 1. Reference

- [x] 1.1 Preserve the original pointed hub in test support. Verify the existing ts-csg regression still runs a real subtraction and record reference geometry for defaults and range corners.
- [x] 1.2 Add the direct workload to the runner and document fixture labels in press/docs/benchmarks.md. Verify cold process isolation and per-fixture backend checks with npm run benchmark after step 2.1.

## 2. Direct sole

- [x] 2.1 Share the ridge outline and cap in example/coat-rack.sculpt.ts. Verify zero Boolean calls, unchanged rods and print orientation, manifold edges, socket sections, bounds and volume against reference within documented numeric tolerances.
- [x] 2.2 Run npm run benchmark and repeat the Chromium trace over 30 warmed depth and angle edits. Publish median and p95 edit-to-updated-frame times against a sub-50 ms median target and identify any remaining delay.
