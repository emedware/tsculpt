---
title: cavity-drainage
---

# Cavity drainage

`drainCavities(mesh, options?)` from `tsculpt/manufacturing` finds enclosed
cavities in a closed solid, places a low drain and a high vent opening for each
chamber in the configured build orientation, cuts the openings through the wall
with the hole API, and rechecks shell thickness, connectivity and residual
pockets. The source mesh is never mutated. When no candidate site satisfies
the wall or forbidden-surface limits, the operation returns the unchanged
source mesh and reports the trapped chamber locally.

<<< @/demos/drainage.sculpt.ts

<Demo name="drainage" />

## API

```ts
import { drainCavities } from 'tsculpt/manufacturing'

const result = drainCavities(shell, {
  buildFrame: frame({ z: [0, 0, 1] }),
  drainDiameterMm: 3,
  ventDiameterMm: 2,
  minWallMm: 0.8,
})
if (!result.ok) {
  console.log(result.status, result.report.trappedChambers)
} else {
  // result.mesh is the drained closed solid; the source inside `shell` is intact
  console.log(result.report.openings, result.report.measurements)
}
```

`drainCavities` is aliased as `ensureCavityDrainage` and `cavityDrainage`, and
also accepts a single options object with `mesh`. Because a non-planar cavity
wall may require a Boolean cut, the call may return a promise; `await` works in
both cases.

### Options

- `buildFrame` (alias `frame`) — frame mapping the supplied mesh coordinates
  into build coordinates. Default identity. Drain candidates are searched at
  the lowest build-Z faces and vent candidates at the highest build-Z faces, so
  reversing the build frame recomputes both roles.
- `partFrame` — frame mapping part coordinates into the supplied mesh
  coordinates. Default identity. Report locations and bounds are expressed in
  the part frame and stay comparable under a rotated build frame.
- `drainDiameterMm` / `ventDiameterMm` — opening diameters in mm. Default `2`
  each. `openingDiameterMm` sets both when the specific option is omitted.
- `segments` — opening cylinder segments. Default `24`.
- `minWallMm` — minimum wall thickness required along the opening axis and
  around its rim. Default `0.8`, the shared printing-context validation/material
  guidance when active, or the catalog `minWallMm` when `materialId` is
  supplied (an explicit `minWallMm` still wins).
- `maxWallMm` — maximum allowed wall thickness along the opening axis. Default
  unbounded; must not be less than `minWallMm`.
- `materialId` — optional material catalog id used to resolve the default
  minimum wall. Settings resolve fresh for each call; no calibration or
  candidate state leaks between evaluations.
- `forbiddenFaces` — source face indices no opening may cut through.
- `forbiddenSurfaces` — forbidden planar or face-based surfaces in part
  coordinates. Each entry has an optional `id`, optional `faces` source face
  indices, or a plane `normal` + `point` (with optional `toleranceMm`).
- `diagnostics` — `'auto'` (default), `'warn'` or `'silent'` for automatic
  trapped-chamber findings.

### Result and report

`result` carries `ok`, `status` (`'drained'`, `'clear'` or `'trapped'`),
`mesh` and `report`. On success `mesh` is the drained closed solid; when no
cavity exists or a chamber is trapped, `mesh` is the retained source mesh and
`report.sourceRetained` is true.

Each chamber reports its `id`, `volumeMm3`, part/build `bounds`,
`centroid`, `lowPoint`/`highPoint`, `status`, `drain`/`vent` openings,
`rejectedSites`, `rejectionReasons` and a localized message. Each opening
reports its `role`, `diameterMm`, `wallThicknessMm`, `remainingWallMm`,
`entryFace`/`exitFace`, part/build `location` and `exit`, part/build
`direction` and `verified`. `report.measurements` includes cavity/opening
counts, limits, wall-thickness range, minimum remaining wall and residual
pocket count; `report.verification` records output validity, residual cavity
count and connectivity.

## Failure behavior and diagnostics

Malformed inputs throw before any geometry is produced: an open, non-manifold,
inconsistently oriented or non-positive-volume mesh; invalid frame, diameter,
segment count or wall limits; an out-of-range forbidden face; or a forbidden
surface missing its plane or face specification.

When all candidate sites for a chamber violate the wall limits, hit a forbidden
surface, cannot reach the exterior or leave insufficient remaining material
around the cut, the operation does not partially cut other chambers: it retains
the source mesh and returns `ok: false`, `status: 'trapped'`, with the affected
`trappedChambers` (also `trapped`) and `residualPockets` reported locally.
During a managed evaluation this records a `cavity-trapped` warning from
`cavity-drainage` with the chamber id, reason, location, bounds and rejected
site count; `diagnostics: 'silent'` suppresses it.
