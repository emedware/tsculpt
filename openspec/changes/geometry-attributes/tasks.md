# Tasks

## 1. Channel representation

- [ ] 1.1 Add optional typed channel schemas and facade access. Test every domain, empty meshes, malformed widths and counts, duplicate keys and two UVs at one position.
- [ ] 1.2 Preserve aligned channels across computed caches and worker packs. Test concurrent colors, detached buffers and unchanged plain allocations.
- [ ] 1.3 Map geometry-attributes in press/spec-map.json and update geometry-model and tsculpt-modeling. Execute a corner seam example and verify shared positions.

## 2. Operation propagation

- [ ] 2.1 Remap retained elements, permutations and transforms at emission. Test winding, directional data, subdivision and surface remaps.
- [ ] 2.2 Protect discontinuities in welding, repair and decimation. Test unmet budgets, generated defaults, unavailable cap ranges and unsupported operations.
- [ ] 2.3 Carry split ancestry through decorated CSG and update paired WASM adapters. Compare interpolation on real packed, optimized and fallback paths and verify buffer release.
- [ ] 2.4 Update Press operation guidance and tsculpt-csg examples. Run cut and reversal fixtures and compare reported coverage.
- [ ] 2.5 Benchmark decorated and ordinary transfers against the surfaces baseline. Verify no optional channel buffers or additional backend dispatch for plain meshes.

## 3. Integration

- [ ] 3.1 Run targeted suites for each changed area and `npm run test:smoke` locally during implementation and review fixes. Repeat affected checks after corrections.
- [ ] 3.2 Run `npm --prefix press run check:docs` and verify all capability mappings, English pages and zh-Hans counterparts or translationPending markers. Run `npm --prefix press run check:demos` for changed demos.
