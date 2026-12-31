# Tasks

## 1. Integration

- [x] 1.1 Confirm prerequisites (add-local-coordinate-frames) and add a failing test in which two instances of one named body and a second part are exported.
- [x] 1.2 Add an assembly writer beside src/io file handlers with stable part IDs, millimeter units, names, instancing and separate assembly and print transforms.
- [x] 1.3 Write 3MF object resources and build items with a companion placement manifest for both coordinate sets. Offer separate part files with the same manifest. Preserve existing single-mesh writers.
- [x] 1.4 Validate package structure with an independent reader and compare each transformed part with its source.

## 2. Verification

- [x] 2.1 Test multi-part export. When two instances of one named body and a second part are exported, verify that independent readback preserves three placements, two definitions, units and assembly reconstruction.
- [x] 2.2 Test invalid or unresolved inputs. When duplicate IDs or nonfinite transforms are supplied, verify that the operation can reject before writing any package or part files.

- [x] 2.3 Verify that when the user selects separate files instead of 3MF, each body is written independently with a placement manifest.

## 3. Delivery

- [x] 3.1 Document defaults, failure behavior and a runnable example for multi-part export. Update openspec/missing.md.
- [x] 3.2 Run npm run check:type, npm run test:smoke during implementation and targeted tests for changed areas; leave npm run test:ci to GitHub Actions. Exercise the public workflow in src/io, CLI and viewer export and record results.
- [x] 3.3 Review and update affected skill guides for the new CLI formats and viewer 3MF export (`skills/tsculpt-export/SKILL.md`, `skills/tsculpt-export/agents/openai.yaml`); verify the guidance matches the public interface and run `npm --prefix press run check:docs`.
- [x] 3.4 Update the Press page and zh-Hans counterpart for coordinate-only `faces` input and manifest-name collision behavior; verify the capability mapping, demo and docs with `npm --prefix press run check:docs` and `npm --prefix press run check:demos`, plus targeted multipart tests and `npm run test:smoke` for the fixes.

## 4. Demo

- [x] 4.1 Implement and verify the demo for this change as specified in the [demo backlog](../../../demos.md). Remove its entry once the demo and checks pass.
