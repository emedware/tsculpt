# Tasks

## 1. Scoped implementation and regressions

- [x] 1.1 Add a regression exercising the observed failure in src/core/geometry-utils.ts and src/client/components/EntryViewer.vue. Verify the current behavior fails the stated scenario or demonstrates the coverage gap.
- [x] 1.2 Implement the design decisions and focused edge cases. Verify that when an otherwise closed cube contains one reversed triangle, analysis rejects printable status and reports inconsistent orientation.
- [x] 1.3 Document corrected behavior, supported limits, and compatibility effects in the affected project documentation. Verify examples agree with regression output.

## 2. Integration

- [x] 2.1 Coordinate with none and run affected existing tests plus the project type check where applicable. Verify earlier related regression coverage remains passing and record actual backend execution where geometry is involved.

## Verification

- `npm test` passed all 330 unit tests, including the zero-volume translation and narrow-triangle regressions.
- `npm run test:integration` passed all 27 integration tests with real backends enabled.
- `npm run check:type` and `openspec validate fix-mesh-validation --strict` passed.
