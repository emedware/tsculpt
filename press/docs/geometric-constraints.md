---
title: geometric-constraints
---

# Geometric constraints

`createConstraintSystem(options)` (stateful base API) and
`solveConstraints(options)` (computed facade) solve named linear and angular
constraint residuals over scalar variables and 2D/3D point variables. The
stateful system maintains dimensional relationships, alignment,
concentricity, tangency and perpendicularity through edits, reports free
degrees of freedom and conflicting constraints, and keeps the last valid
solution when a solve conflicts.

<<< @/demos/constraints.sculpt.ts

<Demo name="constraints" />

## API

```ts
import { createConstraintSystem, solveConstraints } from 'tsculpt'

const system = createConstraintSystem({
  variables: {
    sleeveCenter: [0.6, -0.4],
    shaftCenter: [-0.9, 0.7],
    shaftRadius: 5,
    boreRadius: 7,
    outerRadius: 10,
  },
  constraints: [
    { name: 'center x', kind: 'align', a: 'sleeveCenter', axis: 'x', value: 0 },
    { name: 'center y', kind: 'align', a: 'sleeveCenter', axis: 'y', value: 0 },
    { name: 'concentric', kind: 'concentric', a: 'shaftCenter', b: 'sleeveCenter' },
    { name: 'shaft diameter', kind: 'linear', terms: { shaftRadius: 2 }, value: 10 },
    { name: 'gap', kind: 'linear', terms: { boreRadius: 1, shaftRadius: -1 }, value: 2 },
    { name: 'wall', kind: 'linear', terms: { outerRadius: 1, boreRadius: -1 }, value: 3 },
  ],
})

const first = system.solve()
// first.status === 'solved', first.degreesOfFreedom === 0

system.setConstraintValue('shaft diameter', 8)
const resized = system.solve()
// resized.values.shaftRadius === 4, center and gap stay within tolerance
```

### Variables and constraints

Variables are named finite numbers (scalars) or non-empty arrays (2D/3D points).
Each constraint has an optional unique `name` (defaults to `<kind>-<index>`):

- `dimension` — `{ variable, value }` sets a scalar target in model units.
- `distance` — `{ from, to, value }` fixes the Euclidean distance between two
  points of equal arity (value non-negative).
- `align` — `{ a, axis, b | value }` aligns one coordinate of point `a` with
  point `b` or with a numeric target; accepts `0/1/2` or `'x'/'y'/'z'`.
- `concentric` — `{ a, b }` makes two point variables or circle refs
  `{ center, radius }` share their center coordinates.
- `tangent` — `{ a, b, mode? }` makes two circles `{ center, radius }` tangent;
  `mode: 'external'` (default) uses `r₁ + r₂`, `'internal'` uses `|r₁ − r₂|`.
- `perpendicular` — `{ a: [from, to], b: [from, to] }` constrains the angle
  between two point-pair lines to 90° (radians residual).
- `linear` — `{ terms: { variable: coefficient }, value? }` sums scalar
  `coefficient · variable` against `value` (default `0`).
- `residual` — `{ variables, evaluate, unit? }` defines a custom named residual
  over a variable list, with `unit: 'linear'` (default) or `'angular'`.

### Tolerances, groups and reports

Linear residuals are in model units with `tolerance` default `1e-6`; angular
residuals are in radians with `angleTolerance` default `1e-6`. `maxIterations`
defaults to `100`, `stepTolerance` to `1e-12` and `rankTolerance` to `1e-7`.
Malformed options, unknown/duplicate names, invalid arities, non-finite values,
negative distances and malformed `align`/`tangent`/`residual` definitions throw
descriptive errors naming the constraint or variable.

Connected variable groups are solved independently with deterministic seeds
from the committed values (plus any pending `setVariable` values). A converged
solve commits only when every residual is within its unit tolerance. The
Jacobian rank distinguishes free variables from incompatible constraints:

- `status: 'solved'` — converged with `degreesOfFreedom === 0`.
- `status: 'underconstrained'` — converged with `degreesOfFreedom > 0`;
  the solution still commits and reports the remaining free DOFs (for example a
  planar point constrained only along one line reports one DOF).
- `status: 'conflict'` — at least one residual stays beyond tolerance;
  `ok` and `committed` are `false`, `conflictingConstraints` lists a minimal
  conflicting constraint core, `violatedConstraints` lists every violated
  constraint, `solution` is omitted and `values` stays at the last valid
  solution. `attemptedValues` exposes the solver's least-squares attempt.

`solve()` returns `ok`, `status`, `converged`, `committed`,
`degreesOfFreedom`, `rank`, `variableCount` (scalar unknowns),
`namedVariableCount`, `constraintCount`, `values`, `attemptedValues`,
`conflictingConstraints`, `violatedConstraints`, per-constraint `residuals`,
per-group `groups` (variables, constraints, status, DOF, rank, residuals and
conflict core), tolerances and a human-readable `message` such as
`constraints: conflict (shaft diameter, shaft radius); kept last valid solution`.

`updateConstraint(name, patch)` updates constraint fields (except `name` and
`kind`) and `setConstraintValue(name, value)` updates a numeric target on a
`dimension`, `distance`, `linear` or single-point `align` constraint.
`setVariable(name, value)` stages a seed until a solve converges. The computed
`solveConstraints(options)` facade resolves computed variables/constraints and
option fields (and observes plain option mutations between evaluations); it is
a fresh solve from the supplied values, so use `createConstraintSystem` when
the last valid solution must survive conflicting edits across calls.

### Diagnostics

`createConstraintSystem({ ..., diagnostics })` and `solve({ diagnostics })`
accept `'auto'` (default), `'warn'` and `'silent'`. A conflict records an
`error` diagnostic naming the conflicting constraints and the retained last
valid solution (`constraint-conflict`); an underconstrained solve records a
`warning` with the remaining degrees of freedom
(`constraint-underconstrained`). Solved systems stay quiet. `'warn'` downgrades
the conflict to a warning, and `'silent'` omits automatic findings; return
values and retained values never change. See [Model diagnostics](./model-diagnostics.md).

## Geometry, demo and commands

The default export of `example/features/constraints.sculpt.ts` resizes a
32-segment shaft (`height 20`) inside a concentric sleeve tube (`height 12`,
prescribed radial gap `2`, wall `3`) and reports center, gap and diameter
errors as `info` findings. The `free` export adds one free planar point to
report one remaining DOF; the `conflict` export edits the diameter to `14`
while a radius dimension remains at `5`, reports both conflicting constraints
and keeps the last valid 10 mm shaft using warning mode for the intentional
failure.

```sh
node bin/tsculpt.cjs compile example/features/constraints.sculpt.ts \
  --params '{"Shaft diameter":12,"Radial gap":2,"Sleeve wall":3}' -o constrained.stl
node bin/tsculpt.cjs compile example/features/constraints.sculpt.ts \
  --export free -o free.stl
node bin/tsculpt.cjs compile example/features/constraints.sculpt.ts \
  --export conflict -o conflict.stl
```

## See also

- [Parameter controls](./parameter-controls.md) — bind labeled controls to edited constraint values.
- [Solid deformation](./solid-deformation.md) — another edit-driven transformation of finished parts.
- [Benchmarks](./benchmarks.md) — parity protocol and the direct/public geometric-constraints fixtures.
