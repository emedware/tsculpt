# Tasks

## 1. Profile selection

- [ ] 1.1 Expose the manufacturing descriptor with contextual groups and presets. Test density-only reads, catalog defaults, invalid values and unchanged direct imports.
- [ ] 1.2 Resolve recommendations below explicit values. Benchmark curved fixtures for deviation, triangle count and runtime across presets. Test target isolation.
- [ ] 1.3 Map printable-targets in press/spec-map.json and update Press and tsculpt-manufacturing. Verify generic FDM and custom printer examples against the catalog.

- [ ] 1.4 Verify legacy imports and calibration still work with a fixture sibling target. Check that printer settings and print checks stay confined to Printable unless directly consumed by the model.

## 2. Printable geometry

- [ ] 2.1 Bind external finish labels and reuse calibrated compensation stages. Test split labels, missing calibration, duplicate corrections and nominal dimensions.
- [ ] 2.2 Run oriented volume, solid health, wall, overhang and feature checks on the final result. Test oversize rejection, unresolved detail and absence of UV allocations.
- [ ] 2.3 Connect existing STL and 3MF writers. Decode both outputs in integration tests and compare corrected dimensions with browser inspection and CLI reports.
- [ ] 2.4 Update Press and tsculpt-export guidance for warnings and correction order. Run both documented export paths and verify findings.

## 3. Integration

- [ ] 3.1 Run targeted suites for each changed area and `npm run test:smoke` locally during implementation and review fixes. Repeat affected checks after corrections.
- [ ] 3.2 Run `npm --prefix press run check:docs` and verify all capability mappings, English pages and zh-Hans counterparts or translationPending markers. Run `npm --prefix press run check:demos` for changed demos.
