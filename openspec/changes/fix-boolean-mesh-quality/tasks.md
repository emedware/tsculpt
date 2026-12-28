# Tasks

## 1. Diagnosis and regression fixtures

- [ ] 1.1 Add a deterministic 4×2 brick/plate test fixture (box, eight 48-segment stud cylinders, cavity subtraction, three ring unions) and an exact-coordinate STL edge checker in test support; verify the new test reproduces nonzero boundary/non-manifold/degenerate counts on the current code.
- [ ] 1.2 Instrument per-boolean face and seam counts to identify which step introduces the 48-segment seams (body + studs, cavity subtraction, ring unions) and confirm the 24-segment baseline; verify the recorded counts in the test output/debug log.

## 2. Cleanup pass and boolean integration

- [ ] 2.1 Implement a deterministic post-boolean cleanup pass: keep degenerate/invalid face removal, add scale-aware vertex welding, T-junction/split-edge elimination using existing vertex coordinates, and coplanar fragment merging with boundary-preserving retriangulation; verify synthetic T-junction, coplanar and small-scale tests preserve bounds, volume and closed manifold topology.
- [ ] 2.2 Integrate the cleanup pass and post-cleanup closure validation into the ts-csg union/intersect/subtract paths; unresolved counts log a diagnostic and return the mesh without throwing; verify a malformed/open-operand test logs the counts and returns an analyzable mesh.
- [ ] 2.3 Update the brick, plate and body-plus-studs fixtures plus existing through-hole/four-cylinder tests to assert `analyze()` reports printable with zero boundary/non-manifold/orientation/degenerate counts and exported STL has zero bad edges and zero degenerate triangles; verify volume and bounds are preserved within tolerance.

## 3. Documentation and skills

- [ ] 3.1 Update `press/docs/solid-booleans.md` and `press/docs/mesh-validation.md` (and their `press/zh-Hans/docs/` counterparts or translationPending markers) for the printable-output guarantee, exact-coordinate STL behavior and unresolved-count diagnostics; verify with `npm --prefix press run check:docs`.
- [ ] 3.2 Update `skills/tsculpt-csg/SKILL.md` and `skills/tsculpt-validation/SKILL.md` (plus `agents/openai.yaml` if discovery wording changes) to replace split-edge/zero-area boolean guidance with the default printable guarantee and diagnostic behavior; verify with `npm run test:skills`.
- [ ] 3.3 No new demo row is required (no new public operation); confirm the existing `plate` demo mapped to `solid-booleans` still passes with `npm --prefix press run check:demos`.

## 4. Integration verification

- [ ] 4.1 Run `npm run check:type`, `npm test` and `npm run test:integration`; verify the 4×2 brick and plate compile through the CLI and pass the validation skill STL checker (zero bad edges/degenerate, exit 0).
- [ ] 4.2 Update `openspec/missing.md` and `openspec/debt.md` for any resolved boolean-quality entries and existing documented gaps after verification; verify with `npm --prefix press run check:docs`.

## Workflow follow-up

- Archive the change after the project's review requirements are satisfied.
- Verify the archived result.
