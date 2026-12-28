# Tasks

## 1. Mesh patterns

- [x] 1.1 Implement `linearArray`, `gridArray` and `circularArray` on `AMesh` using transforms plus `union3`, with count/step validation; verify unit tests cover 3-copy linear, 2×2 grid, full-turn and partial-sweep circular placement and invalid counts throwing.
- [x] 1.2 Implement `mode: 'merge'` for mesh patterns and verify tests cover concatenated face counts and no boolean invocation for disjoint copies.

## 2. Contour patterns

- [x] 2.1 Implement `linearArray`, `gridArray` and `circularArray` on `AContour` using transforms plus `union2`; verify tests cover linear and circular placement, area checks and invalid counts.

## 3. Computed facade and integration

- [x] 3.1 Register the pattern methods with `markComputedMethod` and verify computed `Mesh` and `Contour` facade tests resolve to the expected geometry.
- [x] 3.2 Update `openspec/missing.md` (mark Array/Pattern as done) and run `npm test` and `npm run check:type`.
