# Tasks

## 1. Scene graph

- [ ] 1.1 Publish the optional descriptor and representation. Verify package isolation with no domain modules and no scene allocations on plain meshes.
- [ ] 1.2 Validate references and resolve nested world poses. Test duplicates, cycles, multiple parents and two storeys sharing windows.
- [ ] 1.3 Pack definitions once per revision. Compare worker and CLI world matrices and distinct selectable instance IDs.
- [ ] 1.4 Map scene-composition in press/spec-map.json and update Press and tsculpt-modeling. Run the shared-window example.

## 2. Views and states

- [ ] 2.1 Implement cameras and inherited visibility. Test invalid clipping bounds and child visibility under hidden ancestors.
- [ ] 2.2 Resolve states and explode offsets independently. Test direct seeking, stale references and immutable physical placement.
- [ ] 2.3 Add viewer state navigation and disposal. Browser-test switching entries, camera restoration and highlights without visualization.
- [ ] 2.4 Update Press and tsculpt-modeling with a named-view walkthrough and verify it interactively.

## 3. Integration

- [ ] 3.1 Run targeted suites and `npm run test:smoke` locally during implementation and review fixes. Repeat affected checks after corrections.
- [ ] 3.2 Run `npm --prefix press run check:docs` and verify English mappings and zh-Hans pages or translationPending flags. Run `npm --prefix press run check:demos` for any changed demos.
