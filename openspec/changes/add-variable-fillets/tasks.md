# Tasks

## 1. Integration

- [ ] 1.1 Confirm prerequisites (add-persistent-selection and extend-solid-fillet-selection) and add a failing test in which a straight chain varies linearly from radius 1 to 3.
- [ ] 1.2 Interpolate nonnegative radius stations by chain arc length. Sample adaptive tangent rails using the existing solid fillet machinery.
- [ ] 1.3 Share junction trims and test collision envelopes before replacing selected faces.
- [ ] 1.4 Compare a parameter edit against direct mesh construction at equal sampling using press/docs/benchmarks.md. Verify boundary incidence, winding and expected dimensions before timing.

## 2. Verification

- [ ] 2.1 Test variable-radius fillets. When a straight chain varies linearly from radius 1 to 3, verify that the midpoint measures radius 2 within sampling tolerance and both ends meet their specified radii.
- [ ] 2.2 Test invalid or unresolved inputs. When two stations at the same distance prescribe different radii, verify that the operation can reject the conflict with station IDs.

- [ ] 2.3 Verify that when a radius station lies at a three-edge junction, all incident trims meet without a hole or an inverted triangle.

## 3. Delivery

- [ ] 3.1 Document defaults, failure behavior and a runnable example for variable-radius fillets. Update openspec/missing.md.
- [ ] 3.2 Run npm run check:type, npm run test:smoke during implementation and targeted tests for changed areas; leave npm run test:ci to GitHub Actions. Exercise the public workflow in src/core public and computed geometry APIs and record results.

## 4. Demo

- [ ] 4.1 Implement and verify the demo for this change as specified in the [demo backlog](../../demos.md). Remove its entry once the demo and checks pass.
