# Tasks

## 1. Laplacian smoothing

- [x] 1.1 Build vertex adjacency and boundary-edge detection and implement `smooth` with `factor`/`iterations`; verify tests cover interior vertex movement, zero factor, zero iterations and topology/input preservation.
- [x] 1.2 Add parameter validation for `factor` and `iterations` and verify tests cover out-of-range, NaN and fractional values throwing.

## 2. Boundary handling

- [x] 2.1 Implement `boundary: 'fixed'` and `boundary: 'smooth'`; verify tests cover a fixed open boundary, a shrinking closed cube that stays watertight and a smoothed-boundary cube with unchanged face count.

## 3. Computed facade and integration

- [x] 3.1 Register `smooth` with `markComputedMethod` and verify the computed facade test resolves a smoothed mesh.
- [x] 3.2 Update `openspec/missing.md` (mark mesh smoothing as done; note Taubin out of scope) and run `npm test` and `npm run check:type`.
