# Tasks

## 1. Conventions

- [ ] 1.1 Define declarations, legacy fallback, dimension tags and normalized snapshot keys. Test invalid axes, unknown units, simultaneous hosts and cache separation.
- [ ] 1.2 Implement physical, model and relative conversion. Test inch and metric round trips, area, volume, angles, missing reference lengths and unitless attributes.
- [ ] 1.3 Map geometry-conventions in press/spec-map.json and update Press and tsculpt-modeling. Execute the documented equivalent-scale models.

## 2. Placement

- [ ] 2.1 Add lightweight references and compose affine placements using existing local frames. Test reflected normals, winding, inversion, singular transforms and nested translations.
- [ ] 2.2 Exercise output adaptation against existing multipart millimetre fixtures. Check repeated conversions, original geometry and CLI/worker parity.
- [ ] 2.3 Update Press and tsculpt-export unit guidance and verify the documented 3MF dimensions with the reader.

## 3. Integration

- [ ] 3.1 Run targeted suites and `npm run test:smoke` locally during implementation and review fixes. Repeat affected checks after corrections.
- [ ] 3.2 Run `npm --prefix press run check:docs` and verify English mappings and zh-Hans pages or translationPending flags. Run `npm --prefix press run check:demos` for any changed demos.
