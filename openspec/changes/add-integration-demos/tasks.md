# Tasks

## 1. Baselines and fixtures

- [ ] 1.1 Freeze the current direct coat-rack source and record default and extreme metrics before the first change to its signatures or geometry. Preserve the separate Boolean benchmark.
- [ ] 1.2 Add a fixture table of default and alternate model configurations, print exports, dimensions, tolerances and preview-only bodies. Verify the prerequisites for each model against design.md.

## 2. Integrated examples

- [ ] 2.1 Rework example/coat-rack.sculpt.ts with shared diameter and public modeling operations. Retain all four exports. Test both preview states, socket depth, tilt, mating sections and the existing slider regression.
- [ ] 2.2 Add example/electronics-enclosure.sculpt.ts with the six specified exports, PCB keep-outs, bosses, insert and snap variants, ventilation, button clearance, optional gasket, engraved label and exploded view. Check registration and multipart output without the reference board.
- [ ] 2.3 Add example/articulated-arm.sculpt.ts with assembly, base, individual links and pin exports. Compare end positions to forward kinematics and verify clear and obstructed travel including intermediate poses.
- [ ] 2.4 Add example/duct-manifold.sculpt.ts with complete duct and inspection exports. Verify both flow paths by interior connectivity, wall measurements at ports and branch sections, and closed mesh topology.
- [ ] 2.5 Rewrite example/lego.sculpt.ts around a shared shell and patterned studs and tubes. Remove the winding workaround and hard-coded Boolean offsets. Preserve the Height control and all three existing exports. Test both heights, feature positions, tube attachment and seating in the stacked preview.

## 3. Acceptance

- [ ] 3.1 Compile every part at defaults and valid parameter limits. Test viewer edits and compare alternate configurations with CLI dimensions, volume and export placements. Confirm pose edits leave print coordinates unchanged.
- [ ] 3.2 Run the paired rack benchmark in press/docs/benchmarks.md, record distributions and resolve regressions before acceptance.
- [ ] 3.3 Run type checks, integration and browser tests. Document runnable commands, controls and configuration paths and link the examples from openspec/demos.md.

## 4. Demo

- [ ] 4.1 Implement and verify the demo for this change as specified in the [demo backlog](../../demos.md). Remove its entry once the demo and checks pass.
