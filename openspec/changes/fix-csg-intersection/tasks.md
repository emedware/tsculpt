# Tasks

## 1. Scoped implementation and regressions

- [ ] 1.1 Add a regression exercising the observed failure in crates/ts-csg/src/bsp.rs and crates/ts-csg/src/lib.rs. Verify the current behavior fails the stated scenario or demonstrates the coverage gap. (Seeded by add-geometry-integration-tests: `subtract_two_cubes` now asserts the analytic A\B region — vertices inside A, none strictly inside the removed block, A's corner planes present. The TS integration suite asserts backend identity only for subtract and must not assert extents.)
- [ ] 1.2 Implement the design decisions and focused edge cases. Verify that when users intersect boxes [0,3]×[0,2]×[0,2] and [2,5]×[0,2]×[0,2], the result is the closed slab [2,3]×[0,2]×[0,2] with volume four. Pass the native `subtract_x_offset_cube_leaves_half_slab` regression (currently returns maxX=1 instead of 0). Also verify the seeded subtraction regression above (correct A\B slab/L-region with maxX/extents owned here), then tighten the TS integration fixtures.
- [ ] 1.3 Document corrected behavior, supported limits, and compatibility effects in the affected project documentation. Verify examples agree with regression output.

## 2. Integration

- [ ] 2.1 Coordinate with none and run affected existing tests plus the project type check where applicable. Verify earlier related regression coverage remains passing and record actual backend execution where geometry is involved.
