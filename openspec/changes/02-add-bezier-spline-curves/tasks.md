# Tasks

## 1. Curve sampling core

- [ ] 1.1 Add a curve module with de Casteljau cubic Bezier evaluation and grain/`segments` sampling; verify unit tests cover endpoint interpolation, fixed `segments`, grain density and invalid point counts.
- [ ] 1.2 Add Catmull-Rom sampling (centripetal, open and closed) and verify tests cover interpolation of supplied points, closed loops without duplicate start/end vertex and invalid inputs.
- [ ] 1.3 Add clamped cubic and periodic closed B-spline sampling and verify tests cover endpoint clamping, closed loops and collinear control points.

## 2. Public and computed surface

- [ ] 2.1 Export `bezier`, `catmullRom` and `bspline` through `public.ts` with `lift` and re-export from `src/core/index.ts`; verify `public.test.ts`-style tests confirm computed results resolve to `Contour`.
- [ ] 2.2 Verify a contour expression combining a curve with `circle(...)` resolves without error.

## 3. Integration

- [ ] 3.1 Update `docs/missing.md` (mark Bezier/Spline curves partially done, noting NURBS remains) and run `npm test` and `npm run check:type`.
