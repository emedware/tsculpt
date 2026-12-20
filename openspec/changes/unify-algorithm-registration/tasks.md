# Tasks

## 1. Scoped implementation and regressions

- [x] 1.1 Add a regression exercising the observed failure in src/worker/vite.worker.ts, src/vite/di.ts, vite.config.ts and src/core/ts/di.ts. Verify the current behavior fails the stated scenario or demonstrates the coverage gap.
- [x] 1.2 Implement the design decisions and focused edge cases. Verify that when users browser, worker, and CLI initialize geometry services, each uses the same documented backend preference for equivalent capabilities.
- [x] 1.3 Document corrected behavior, supported limits, and compatibility effects in the affected project documentation. Verify examples agree with regression output.

## 2. Integration

- [x] 2.1 Coordinate with none and run affected existing tests plus the project type check where applicable. Verify earlier related regression coverage remains passing and record actual backend execution where geometry is involved.

Review verification (2026-12-20): 25 focused DI/compiler tests passed, as did
`npm run check:type`. The bundled CLI compiled a model containing the literal
`import "tsculpt"` without altering its contents, and executed a 3D union through
the ts-csg backend (20 vertices, 40 faces). Added coverage for synchronous factory
failures, errors mentioning “already”, atomic service registration, and bundle
paths containing apostrophes.
