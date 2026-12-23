# Tasks

> Status (2026-12-23): the CLI initialization and the sculpt import rewrite
> landed in `8f8d3e5` under `unify-algorithm-registration` (`compileMesh` now
> registers the runtime backends through the shared order, and
> `rewriteTsculptImports` shares the bundle's DI instance). The bundled CLI
> build now compiles boolean and extrusion sculpts (see the verification in
> `unify-algorithm-registration/tasks.md`); the packaged (npm pack) install
> check of a subtraction sculpt remains open, so the two changes are no longer
> tracked as independent work.

## 1. Scoped implementation and regressions

- [ ] 1.1 Add a regression exercising the observed failure in src/cli/compiler.ts and src/core/ts/di.ts. Verify the current behavior fails the stated scenario or demonstrates the coverage gap.
- [ ] 1.2 Implement the design decisions and focused edge cases. Verify that when users compile a sculpt containing subtraction through the packaged CLI, the process succeeds and exports the expected closed solid.
- [ ] 1.3 Document corrected behavior, supported limits, and compatibility effects in the affected project documentation. Verify examples agree with regression output.

## 2. Integration

- [ ] 2.1 Coordinate with unify-algorithm-registration and run affected existing tests plus the project type check where applicable. Verify earlier related regression coverage remains passing and record actual backend execution where geometry is involved.
