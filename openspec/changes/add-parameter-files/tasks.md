# Tasks

## 1. Integration

- [ ] 1.1 Confirm prerequisites (add-parameter-buckets and add-parameter-workspace) and add a failing test in which a viewer saves Rod diameter 19 and Show rods true and compile selects foot with --params-file rack.yaml.
- [ ] 1.2 Define version 1 with model keyed by label, generation keyed by control and libraries keyed by package then bucket. Use a shared data-only YAML and JSON decoder with duplicate detection before object construction. Reject tags, nonfinite values and unsafe object keys.
- [ ] 1.3 Normalize to one typed snapshot before calling an export. Preserve --config project discovery, --export selection and legacy --params when no document is supplied. Include alias migrations for renamed labels and reject ambiguous old/new pairs.
- [ ] 1.4 Add full and partial save/load commands in the viewer, CLI --params-file and normalized parameter output via --save-params. Use separate paths for geometry and settings.

## 2. Verification

- [ ] 2.1 Test round trip. When a viewer saves Rod diameter 19 and Show rods true and compile selects foot with --params-file rack.yaml, verify that foot receives its diameter without Show rods, the JSON equivalent produces identical geometry and switching back restores Show rods.
- [ ] 2.2 Test layering. When project, file and inline settings request 17, 18 and 19 for the same diameter, verify that 19 wins and the source is the inline override.
- [ ] 2.3 Test atomic validation. When a YAML document repeats a model key, verify that the viewer retains prior settings and CLI exits unsuccessfully with no output replacement.

## 3. Delivery

- [ ] 3.1 Document defaults, failure behavior and a runnable example for portable parameter documents. Update openspec/missing.md.
- [ ] 3.2 Run npm run check:type, npm run test:smoke during implementation and npm run test:ci before completion. Exercise the public workflow in src/cli/commands/compile.ts, src/cli/compiler.ts and viewer load/save and record results.

## 4. Demo

- [ ] 4.1 Implement and verify the demo for this change as specified in the [demo backlog](../../demos.md). Remove its entry once the demo and checks pass.
