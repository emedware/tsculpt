# Tasks

## 1. Scoped implementation and regressions

- [x] 1.1 Add a regression exercising the observed failure in src/io/jscadGen.ts and src/cli/compiler.ts. Verify the current behavior fails the stated scenario or demonstrates the coverage gap.
- [x] 1.2 Implement the design decisions and focused edge cases. Verify that when users export an asymmetric translated solid through browser and CLI, decoded coordinates and outward winding agree with source coordinates in both files.
- [x] 1.3 Document corrected behavior, supported limits, and compatibility effects in the affected project documentation. Verify examples agree with regression output.

## 2. Integration

- [x] 2.1 Coordinate with fix-export and run affected existing tests plus the project type check where applicable. Verify earlier related regression coverage remains passing and record actual backend execution where geometry is involved.
