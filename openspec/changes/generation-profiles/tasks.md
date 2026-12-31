# Tasks

## 1. Profile resolution

- [ ] 1.1 Add immutable profile definitions, explicit key tracking and validation. Test defaults, disabled values, units, conflicting layers, locks and invalid files.
- [ ] 1.2 Connect parameter files, CLI and workers. Test legacy configurations, reset and identical effective values across hosts.
- [ ] 1.3 Map generation-profiles in press/spec-map.json and update Press and tsculpt-parametric. Execute an inheritance example against both hosts.

## 2. Sampling coverage

- [ ] 2.1 Update count and geodesic resolvers. Extend tessellation.test.ts with conflicting bounds, explicit counts, rounding and allocation limits.
- [ ] 2.2 Audit primitives, arcs, contours, text, Béziers and NURBS. Fix bypasses and measure deviation, angle and chord limits on scale-varied fixtures.
- [ ] 2.3 Check extrusion, revolution, sweeps, lofts, threads, holes, fillets and deformations. Test closed paths, shared boundaries and backend parity.
- [ ] 2.4 Record every remaining public operation as sampling, preserving or inapplicable. Verify transforms, booleans, imports and flat faces avoid unintended resampling.
- [ ] 2.5 Update mapped control-parameters and geometry-representation pages and tsculpt-primitives. Run documented examples and compare legacy and named profile benchmarks.

## 3. Preferences

- [ ] 3.1 Add profile controls and advanced fields in the global panel without changing discovery. Browser-test unit conversion, reset and validation.
- [ ] 3.2 Add viewer quality modes, compatibility storage and cache isolation. Test stale edits, full restoration and unchanged final counts across modes.
- [ ] 3.3 Update Press and tsculpt-modeling preference guidance and reproduce the workflow in the viewer.

## 4. Integration

- [ ] 4.1 Run targeted tests for changed areas and `npm run test:smoke` locally during implementation and review fixes. Repeat affected checks after corrections.
- [ ] 4.2 Verify mappings and English pages with zh-Hans translations or translationPending markers. Run `npm --prefix press run check:docs` and check:demos for changed demos.
