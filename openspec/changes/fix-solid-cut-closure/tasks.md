# Tasks

## 1. Reproduce and correct subtraction

- [ ] 1.1 Add a regression for the pointed, socketed hub minus one box. Measure directed edge incidence and check the cut plane, cap footprint, and socket geometry.
- [ ] 1.2 Trace unmatched edges through convex clipping, indexed triangle conversion, and adapter cleanup. Correct the failing stage and keep the existing Boolean regression cases passing.
- [ ] 1.3 Rebuild ts-csg WASM and verify the same acceptance checks through the public subtraction operation.

## 2. Use and verify the constructive cut

- [ ] 2.1 Replace the hub’s manual underside truncation with the verified box subtraction using the current cut height and preserve the assembly preview transform.
- [ ] 2.2 Verify closed CLI exports at default parameters and at the supported angle and depth extremes. Exercise the show-rods preview as well.
- [ ] 2.3 Update the single-cutter entry in `docs/missing.md` with the verified outcome and run the native and real-backend Boolean regression suites.
