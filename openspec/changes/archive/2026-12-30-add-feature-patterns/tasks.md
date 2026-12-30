# Tasks

## 1. Integration

- [x] 1.1 Confirm prerequisites (add-persistent-selection and add-local-coordinate-frames) and add a failing test in which six hole sites follow a curved panel with site three excluded.
- [x] 1.2 Sample frames by curve distance, face coordinates or caller placements. Apply orientation rules and stable exclusions before invoking each feature.
- [x] 1.3 Batch independent edits and preserve input order for overlapping operations. Retain the existing geometry array APIs.
- [x] 1.4 Compare a parameter edit against direct mesh construction at equal sampling using press/docs/benchmarks.md. Verify boundary incidence, winding and expected dimensions before timing.

## 2. Verification

- [x] 2.1 Test generic feature patterns. When six hole sites follow a curved panel with site three excluded, verify that five cuts align to their local normals and keep their site identities after edits.
- [x] 2.2 Test invalid or unresolved inputs. When a site leaves the host surface, verify that the operation can report that site without committing a partial pattern.

- [x] 2.3 Verify that when a pattern uses explicit frames on unrelated faces, site order and exclusions survive face resampling.

## 3. Delivery

- [x] 3.1 Document defaults, failure behavior and a runnable example for generic feature patterns. Update openspec/missing.md.
- [x] 3.2 Run npm run check:type, npm run test:smoke during implementation and targeted tests for changed areas; leave npm run test:ci to GitHub Actions. Exercise the public workflow in src/core public and computed geometry APIs and record results.

## 4. Demo

- [x] 4.1 Implement and verify the demo for this change as specified in the [demo backlog](../../../demos.md). Remove its entry once the demo and checks pass.
