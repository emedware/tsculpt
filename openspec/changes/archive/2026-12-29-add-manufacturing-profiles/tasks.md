# Tasks

## 1. Integration

- [x] 1.1 Confirm prerequisites (add-configuration-presets) and add a failing test in which a model uses only material density for mass.
- [x] 1.2 Publish fit, printers and materials via the library descriptor contract. Use stable catalog IDs, editable user copies, explicit units and versioned calibration records keyed by printer, material, process, orientation and feature class.
- [x] 1.3 Resolve input allowance independently of process corrections. Apply opt-in compensation in build coordinates once after placement. Record applied corrections and flag slicer overlap when supplied. Avoid inferring actual slicer state.
- [x] 1.4 Generate labeled coupon pairs from candidate gaps in the target orientation. Save user measurements separately from nominal values and show effective corrections in the viewer.

## 2. Verification

- [x] 2.1 Test optional catalogs. When a model uses only material density for mass, verify that the material selection is available without unrelated fit controls.
- [x] 2.2 Test calibration. When a sliding coupon is calibrated for horizontal bores and a vertical bore requests that fit without a matching record, verify that the missing context is reported instead of reusing the horizontal correction.
- [x] 2.3 Test compensation. When a corrected mesh is previewed then exported with the same profile, verify that the export applies the corrections once and lists nominal and compensated dimensions.

## 3. Delivery

- [x] 3.1 Document defaults, failure behavior and a runnable example for optional printer and material catalogs. Update openspec/missing.md.
- [x] 3.2 Run npm run check:type, npm run test:smoke during implementation and targeted tests for changed areas; leave npm run test:ci to GitHub Actions. Exercise the public workflow in optional tsculpt/manufacturing entry point, package exports and profile editor and record results.

## 4. Demo

- [x] 4.1 Implement and verify the demo for this change as specified in the [demo backlog](../../../demos.md). Remove its entry once the demo and checks pass.
