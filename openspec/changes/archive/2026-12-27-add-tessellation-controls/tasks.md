# Tasks

## 1. Shared resolver and global controls

- [x] 1.1 Add `tolerance`, `angleTolerance` and `minEdgeLength` to `GenerationParameters`, `globalsConfig` and `defaultGlobals` with default 0 and non-negative bounds; verify `src/core/globals.test.ts` covers the config entries and `withGlobals` partial overrides and restoration for all three.
- [x] 1.2 Implement the shared resolver in `src/core/tessellation.ts` for segment counts and geodesic subdivisions; verify unit tests cover explicit `segments` override, largest-requirement selection, `minEdgeLength` capping with structural-minimum floor, and that all controls at 0 return the legacy grain estimate unchanged.
- [x] 1.3 Verify negative, zero and non-finite control values behave as disabled in tests for the resolver.

## 2. 2D sampling

- [x] 2.1 Wire the resolver into `src/core/shapes.ts` (circle, ellipse, annulus, sector, ringSector, roundedRectangle, capsule, slot); verify tests assert the circle sagitta stays within `tolerance`, `angleTolerance: Math.PI / 8` gives at least 16 segments, `minEdgeLength: 2` caps a radius-10 circle at 31 segments, a tiny circle keeps its structural minimum of 8, and default-0 counts are unchanged.
- [x] 2.2 Wire the resolver into `src/core/curves.ts` (`bezier`, `catmullRom`, `bspline`) with midpoint-deviation refinement for `tolerance`; verify tests assert a cubic Bezier at `tolerance: 0.05` has every span midpoint within 0.05 of its chord, explicit `segments` still wins, and default-0 sampling is unchanged.
- [x] 2.3 Wire the resolver into fillet arc sampling in `src/core/types/contour.ts`; verify tests assert `tolerance`/`angleTolerance` refine arc vertices, explicit `segments` still wins, and the existing grain-controlled arc test is unchanged.

## 3. 3D primitives

- [x] 3.1 Wire the resolver into `src/core/geometries.ts` (cylinder, cone, frustum, tube, torus, sphere, ellipsoid); verify tests cover segment counts around rotation axes, torus ring segments, geodesic subdivision levels derived from `angleTolerance` and `tolerance`, the `minEdgeLength` cap down to subdivision level 0, and unchanged default-0 geometry.

## 4. Extrusions

- [x] 4.1 Wire the resolver into `linearExtrude` twist sampling and `rotateExtrude` rotation sampling in `src/core/extrusions.ts`; verify tests assert `twist: Math.PI / 2` with `angleTolerance: Math.PI / 16` produces at least 8 steps, `minEdgeLength` caps the rotation segments, and existing extrusion tests pass unchanged at default 0.

## 5. Documentation and integration

- [x] 5.1 Update `openspec/missing.md` (mark `tolerance`, `angleTolerance` and `minEdgeLength` delivered and remove the deferred rationale) and `press/docs/geometry-model.md` (document the three controls and their precedence); verify the documented examples match tests.
- [x] 5.2 Run `npm test`, `npm run check:type` and `npm run test:integration`; verify all pass and defaults produce unchanged geometry.

## Workflow follow-up

- Archive the change after review and verification pass.
