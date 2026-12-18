# Tasks

## 1. Scoped implementation and regressions

- [ ] 1.1 Add a regression exercising the observed failure in src/core/geometry-utils.ts and geometry tests. Verify the current behavior fails the stated scenario or demonstrates the coverage gap.
- [ ] 1.2 Implement the design decisions and focused edge cases. Verify that when users repair a solid with a simple concave planar hole and a locally reversed triangle, repair creates a nonoverlapping cap, consistent winding, and a report while leaving input unchanged.
- [ ] 1.3 Document corrected behavior, supported limits, and compatibility effects in the affected project documentation. Verify examples agree with regression output.

## 2. Integration

- [ ] 2.1 Coordinate with fix-mesh-validation and run affected existing tests plus the project type check where applicable. Verify earlier related regression coverage remains passing and record actual backend execution where geometry is involved.
