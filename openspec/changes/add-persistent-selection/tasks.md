# Tasks

## 1. Integration

- [ ] 1.1 Confirm prerequisites (add-local-coordinate-frames) and add a failing test in which a named rim is resampled at twice the resolution.
- [ ] 1.2 Attach source names and operation lineage to selection handles. Propagate correspondence through placement, triangulation and edits.
- [ ] 1.3 Resolve candidates by lineage and topology, with position used only to disambiguate within a stated tolerance.
- [ ] 1.4 Compare a parameter edit against direct mesh construction at equal sampling using press/docs/benchmarks.md. Verify boundary incidence, winding and expected dimensions before timing.

## 2. Verification

- [ ] 2.1 Test persistent face, edge and vertex selection. When a named rim is resampled at twice the resolution, verify that the selector returns the same geometric loop with its new edges.
- [ ] 2.2 Test invalid or unresolved inputs. When a face splits into two indistinguishable descendants, verify that the operation can report ambiguity and both candidates instead of silently choosing one.

- [ ] 2.3 Verify that when a named vertex disappears after trimming, the selector reports a lost reference without redirecting it.

## 3. Delivery

- [ ] 3.1 Document defaults, failure behavior and a runnable example for persistent face, edge and vertex selection. Update openspec/missing.md.
- [ ] 3.2 Run npm run check:type, npm run test:smoke during implementation and targeted tests for changed areas; leave npm run test:ci to GitHub Actions. Exercise the public workflow in src/core public and computed geometry APIs and record results.

## 4. Demo

- [ ] 4.1 Implement and verify the demo for this change as specified in the [demo backlog](../../demos.md). Remove its entry once the demo and checks pass.
