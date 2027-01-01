# Tasks

## 1. Shared physical features

- [ ] 1.1 Compose nominal round stock and a per-relationship fit with existing mating profiles, socket members and bore cutters. Verify direct and deferred geometry, allowance precedence, missing calibration and single application of compensation.
- [ ] 1.2 Rewrite rack foot and hook features using the same stock/fit declaration. Compare nominal and fitted diameters, depth and native placement at both calibration fixtures.
- [ ] 1.3 Derive one named board mounting pattern and consume it in the PCB and enclosure builders. Verify every matching axis after footprint, inset and pose edits, including independently exported parts.

## 2. Revolute joints and motion

- [ ] 2.1 Implement typed instance-local mounts and deterministic revolute pose composition using existing rigid frames. Test angle sign, zero pose, invalid frames, duplicate parents, missing instances and cycles.
- [ ] 2.2 Drive arm preview and multipart assembly transforms from shoulder and elbow connections. Verify independent forward kinematics throughout the existing range, pin alignment and pose-independent print coordinates.
- [ ] 2.3 Derive single-joint sweeps from the placement graph and reuse assembly-path checks. Compare clear, intermediate collision and unresolved cases with direct evaluation at the same tolerances.
- [ ] 2.4 Exercise the migrated models through viewer and CLI with saved configurations. Review the consumer sources for repeated fit, site or pivot calculations.

## 3. Documentation and verification

- [ ] 3.1 Update mapped mating-fit, pattern and integration demo pages and add the assembly-joints capability to the Press map. Update English and zh-Hans guidance, runnable Press demos and affected modeling/manufacturing skills. Verify signatures and example output.
- [ ] 3.2 Run targeted mating, pattern, frame, assembly-path, multipart and integration tests plus npm run test:smoke locally during implementation and review. Run npm --prefix press run check:demos and npm --prefix press run check:docs.
