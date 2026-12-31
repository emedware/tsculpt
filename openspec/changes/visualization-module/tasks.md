# Tasks

## 1. Scene resources
- [ ] 1.1 Publish the optional subpath and descriptor. Test browser and CLI discovery, mixed print imports and parent-only bundles without optimization.
- [ ] 1.2 Implement named nodes, resource reuse, transforms, cameras and lights. Test cycles, repeated windows, world placements and single-mesh defaults.
- [ ] 1.3 Map visualization-export in press/spec-map.json and update Press and tsculpt-modeling. Execute a two-storey house example and inspect shared window nodes.

## 2. Surface appearance
- [ ] 2.1 Bind physically based materials and embedded local texture references. Test transparent glass, missing assets and image reuse.
- [ ] 2.2 Preserve or project corner UVs and compute normals. Test hard borders, collapsed projections, textured seams and untextured surfaces.
- [ ] 2.3 Update Press and tsculpt-modeling material guidance and run the glazed-window example against the public API.

## 3. Static delivery
- [ ] 3.1 Prepare immutable scenes for contributed operations. Test source detail, selection changes and provider-specific diagnostics without importing child packages.
- [ ] 3.2 Implement GLB serialization and blocking checks. Verify aligned chunks, units, mirrored winding, invalid indices, nonfinite data and required UV coverage with targeted fixtures.
- [ ] 3.3 Compare browser and CLI files with an independent reader and glTF validator including cameras, lights, material groups and shared resources.
- [ ] 3.4 Update Press and tsculpt-export instructions. Run the documented single-file workflow and inspect decoded bounds.

## 4. Integration
- [ ] 4.1 Run targeted tests and `npm run test:smoke` locally during implementation and review fixes. Repeat affected checks after corrections.
- [ ] 4.2 Verify mappings and English pages with zh-Hans counterparts or translationPending markers. Run `npm --prefix press run check:docs` and check:demos for changed demos.
