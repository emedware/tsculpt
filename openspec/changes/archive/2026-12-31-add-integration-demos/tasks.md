# Tasks

## 1. Baselines and fixtures

- [x] 1.1 Freeze the current direct coat-rack source and record default and extreme metrics before the first change to its signatures or geometry. Preserve the separate Boolean benchmark.
- [x] 1.2 Add a fixture table of default and alternate model configurations, print exports, dimensions, tolerances and preview-only bodies. Verify the prerequisites for each model against design.md.

## 2. Integrated examples

- [x] 2.1 Rework example/coat-rack.sculpt.ts with shared diameter and public modeling operations. Retain all four exports. Test both preview states, socket depth, tilt, mating sections and the existing slider regression.
- [x] 2.2 Add example/electronics-enclosure.sculpt.ts with the six specified exports, PCB keep-outs, bosses, insert and snap variants, ventilation, button clearance, optional gasket, engraved label and exploded view. Check registration and multipart output without the reference board.
- [x] 2.3 Add example/articulated-arm.sculpt.ts with assembly, base, individual links and pin exports. Compare end positions to forward kinematics and verify clear and obstructed travel including intermediate poses.
- [x] 2.4 Add example/duct-manifold.sculpt.ts with complete duct and inspection exports. Verify both flow paths by interior connectivity, wall measurements at ports and branch sections, and closed mesh topology.
- [x] 2.5 Rewrite example/lego.sculpt.ts around shared public body construction and patterned studs and tubes. Remove the winding workaround, hand-tuned seat margins and hard-coded Boolean offsets. Preserve the Height control and existing exports. Test both heights, feature positions, tube attachment and seating in the stacked preview.
- [x] 2.6 Keep parameter labels and defaults single-source at each export signature, use narrow typed internal parameter shapes, and exclude label lookup adapters and duplicate fallback defaults from the examples.
- [x] 2.7 Recast example/coat-rack.sculpt.ts as a high-level mating-fit showcase: resolve socket and hook clearances through the public mating-fit allowance workflow from one shared source, remove rodRadii and repeated clearance arithmetic, and keep the direct reference benchmark-only.
- [x] 2.8 Route example/electronics-enclosure.sculpt.ts clearances, fastening and checks through public manufacturing workflows: replace the local fit-gap table and manual clearance arithmetic with mating-fit resolution, use fastener seats and print joints for fastening, source fit/profile/compensation controls from the manufacturing descriptors, and evaluate wall and engraving limits through print-feature analysis.
- [x] 2.9 Route example/articulated-arm.sculpt.ts pin/hole play through mating-fit allowance resolution and motion/obstruction reporting through the public assembly-path check instead of local clearance and collision math.
- [x] 2.10 Route example/lego.sculpt.ts wall, stud and tube checks through public print-feature analysis and profile selection, removing hand-tuned seat margins in favor of public modeling and boolean operations with verified non-overlap seating.
- [x] 2.11 Route example/duct-manifold.sculpt.ts wall checks and hollow-passage checks through public print-feature analysis, mating-fit clearance and drainage operations.

## 3. Acceptance

- [x] 3.1 Compile every part at defaults and valid parameter limits. Test viewer parameter loading/edits and compare alternate configurations with CLI dimensions, volume and multipart placement counts. Confirm pose edits leave print coordinates unchanged.
- [x] 3.2 Measure socket-depth and foot-angle edits in the current mounted rack preview from queued edit to the matching displayed frame. Record the setup, median and p95. Verify median below 50 ms and the current socket dimensions, calibrated fits and closed printable parts. Compare optimizations at identical geometry and sampling. (`e2e/rack-responsiveness.spec.ts`; recorded in `press/docs/benchmarks.md`: median 44.7 / 45.2 / 45.3 ms, p95 45.9 / 46.2 / 46.2 ms over three 30-sample runs.)
- [x] 3.3 Run type checks, integration and browser tests. Document runnable commands, controls and configuration paths and link the examples from openspec/demos.md.
- [x] 3.4 Update integration fixtures, tests and usage docs to assert high-level manufacturing reports, profile selections and resolved allowances instead of legacy clearance formulas or pre-recorded mesh metrics; keep the coat-rack reference benchmark-only. Rerun type checks, smoke and targeted integration tests.

## 4. Demo

- [x] 4.1 Implement and verify the demo for this change as specified in the [demo backlog](../../../demos.md). Remove its entry once the demo and checks pass.

## 5. Authoring acceptance after the two prerequisite changes

Sections 1–4 track the initial integration implementation. The viewer measurement in 3.2 is recorded in `press/docs/benchmarks.md` and checked with `e2e/rack-responsiveness.spec.ts`.

- [x] Migrate LEGO to direct geometric composition and check studs, tubes, printable topology and seating at both heights.
- [x] Migrate rack and enclosure to shared printing parameters and fixture-backed fits. Compare independently exported parts across printer/material selections.
- [x] Review the enclosure's shared design controls and document whether a separate parameter declaration change is justified.
- [x] Simplify the arm and manifold sources while preserving path, gap, connectivity and wall checks. Move general analysis and message formatting out of the model descriptions.
- [x] Verify all five models against default and alternate configurations, including viewer/CLI parity, native print coordinates and structured manufacturing results. Review sources and imported helpers using the modeling skill.
- [x] Verify the affected Press pages in English and zh-Hans, capability mappings and sculpt skill examples against the implemented API. Run `npm --prefix press run check:docs`.
- [x] Run targeted integration tests and `npm run test:smoke` locally during implementation and review fixes.

## 6. Final acceptance after review

- [x] Define each enclosure and arm member's geometry, role and assembly/print placement once. Derive preview and multipart output from those definitions, remove preview-time multipart packaging/readback and summary report formatting, and move export/readback assertions into the integration test. Verify exploded poses move preview while preserving printable coordinates.
- [x] Express the duct bore directly as `sectionSize - 2 * wall`, remove the dummy mating cutter geometry, and keep the explicit branch loft, measured wall analysis and passage-connectivity checks in host/test code with today's API.
- [x] Resolve rack, arm and enclosure geometry from the resolved mating profiles, cutters or members. Add the profile-only `matingProfiles` result for operations that need dimensions without building a dummy solid, and remove scalar dependence on diagnostic reports from geometry sizing.
- [x] Move ordinary LEGO and duct export analysis to host/test calls; keep the LEGO assembly's seating check separate from print-feature analysis.
- [x] Evaluate saved default and alternate configurations through the viewer worker and the CLI, comparing bounds and the rack's calibrated socket diameter. Keep task 3.2 visibly open until the current viewer measurements are recorded.
- [x] Select SLA once in the saved LEGO alternate configuration (`Process profile: sla`) and observe the 0.3 mm wall limit in the host print-feature report without hardcoding a second profile value.
- [x] Expose `dimensions.male`/`dimensions.female` extents and diameters on `matingProfiles` and `matingPair` results, and remove the rack, arm and enclosure profile-scanning helpers.
- [x] List the active `add-integration-demos` change on the manufacturing roadmap while keeping task 3.2 visibly open.
- [x] Add host-managed standard print-feature reporting for a selected `Process profile` in both the CLI and viewer worker, and verify the saved SLA configuration produces the 0.3 mm wall threshold through those host paths.
- [x] Resolve `foot()` from one `matingPair` for both bore radius and socket member; expose `hub` as one printable export, mount the rack as the default export from shared member definitions, and publish `multipart` for its printable 3MF pieces.
- [x] Scope host print-feature reporting to an explicit module declaration (`printFeatureAnalysis = { processProfile }`) checked against the selected export's bindings, so an unrelated `Process profile` model choice never triggers preset lookup; add a compile regression test.
- [x] Defer viewer host print-feature analysis out of the render path: deliver geometry and a lightweight request first, run analysis on the separate analysis worker, and attach late diagnostics only to the matching displayed render; CLI may still wait for its report.
