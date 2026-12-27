# Sculpt demo inventory

**Done** and **Planned** describe feature implementation. Each row specifies what its demo should show, whether or not the file already exists. Paths are relative to [example/](../example/).

Move a row to Done when the feature ships. Keep later extensions in Planned until they ship, even when they share the same demo file.

- Keep examples short and self-contained. Use labeled controls with safe ranges, public operations and named exports for meaningful variations. Include any required local assets and their licenses.
- Register each demo as an integration fixture. Compile every geometry export at defaults and valid boundary values. Check the observable result below, including dimensions, topology or diagnostics as appropriate. Test intentional errors separately.
- Exercise interactive controls in the viewer. For CLI and configuration demos, check equivalent viewer and CLI results and include reproducible commands. For performance claims, use the [parity protocol](../docs/benchmarks.md#parity-protocol).

The [feature demo specification](specs/feature-demos/spec.md) covers the four shipped operations below. The [integration demo plan](changes/add-integration-demos/proposal.md) combines features in four models under `example/`.

| Integrated example | What to verify |
|---|---|
| `coat-rack.sculpt.ts` | Shared rod diameter, matching sockets and hooks, and performance parity with direct construction. |
| `electronics-enclosure.sculpt.ts` | PCB fit, lid fastening, buttons, optional gasket and printable part placement. |
| `articulated-arm.sculpt.ts` | Pivot alignment, clearance and interference throughout motion. |
| `duct-manifold.sculpt.ts` | Branch connectivity, wall thickness and watertight junctions. |

## Done

| Demo artifact | OpenSpec change | What to demonstrate and verify |
|---|---|---|
| [`features/fillet-chamfer.sculpt.ts`](../example/features/fillet-chamfer.sculpt.ts) | `add-solid-fillet-chamfer` | Compare a sharp box, chamfer and fillet. Vary size and sampling and show clamping on a narrow prism. |
| [`features/shell.sculpt.ts`](../example/features/shell.sculpt.ts) | `add-shell-hollow` | Section a hollow enclosure to reveal wall thickness. Change thickness while keeping exterior dimensions fixed. |
| [`features/loft.sculpt.ts`](../example/features/loft.sculpt.ts) | `add-solid-loft` | Compare capped and open lofts through equal-count sections with changing size and inclination. |
| [`features/text.sculpt.ts`](../example/features/text.sculpt.ts) | `add-text-to-contour` | Extrude aligned text using a licensed local font fixture. Preserve counters in letters such as B and O. |

Run these commands from the repository root with the WASM backends built. Each file also has a named export for comparison.

```sh
npm run build:lib
node bin/tsculpt.cjs compile example/features/fillet-chamfer.sculpt.ts --params '{"Edge size":2,"Arc segments":6}' -o edges.stl
node bin/tsculpt.cjs compile example/features/fillet-chamfer.sculpt.ts --export narrow -o narrow.stl
node bin/tsculpt.cjs compile example/features/shell.sculpt.ts --params '{"Wall":3}' -o cutaway.stl
node bin/tsculpt.cjs compile example/features/shell.sculpt.ts --export complete -o shell.stl
node bin/tsculpt.cjs compile example/features/loft.sculpt.ts --params '{"Top width":10,"Tilt (degrees)":0}' -o straight.stl
node bin/tsculpt.cjs compile example/features/loft.sculpt.ts --export openEnds -o open.stl
node bin/tsculpt.cjs compile example/features/text.sculpt.ts --params '{"Alignment":"left","Depth":2}' -o bo.stl
node bin/tsculpt.cjs compile example/features/text.sculpt.ts --export letterB -o b.stl
```

The open loft intentionally has two boundary loops. The [text example](../example/features/text.sculpt.ts) uses a [licensed local font](../example/features/OFL-LiberationSansNarrow-subset.txt). Its 2D contours and extruded meshes preserve all three openings as two disconnected closed solids: B has two counters and O has one.

Run `npm run test:integration -- feature-demos` for the [CLI and contour checks](../src/integration/feature-demos.integration.test.ts) and `npx playwright test -c e2e/playwright.config.ts feature-demos` for the [viewer checks](../e2e/feature-demos.spec.ts).

## Planned

| Demo artifact | OpenSpec change | What to demonstrate and verify |
|---|---|---|
| `features/projection.sculpt.ts` | `add-mesh-projection-and-thickening` | Project a bracket onto an inclined plane and thicken the planar result. Measure thickness and footprint. |
| `features/repair.sculpt.ts` | `extend-mesh-repair-topology` | Compare original, default repair and opt-in repair for a nonplanar opening and a nonmanifold seam. Show repair counts. |
| `features/mesh-resolution.sculpt.ts` | `add-mesh-subdivision-and-decimation` | Refine and simplify the same part. Compare face counts and retained boundaries. |
| `features/frames.sculpt.ts` | `add-local-coordinate-frames` | Place and mirror brackets in nested frames. Check inverse placement and outward winding. |
| `features/perforated-panel.sculpt.ts` | `add-planar-face-with-holes` | Cut disjoint openings into an inclined concave face and preserve all boundary segments. |
| `features/loft.sculpt.ts` | `extend-solid-loft-correspondence` | Transition a square into a tilted circle with seam anchors and maintain two identified bores through a reducer. |
| `features/fillet-chamfer.sculpt.ts` | `extend-solid-fillet-selection` | Select one cylinder rim and a recessed edge. Keep unselected edges sharp. |
| `features/holes.sculpt.ts` | `add-hole-features` | Compare blind, tapered, through, countersunk and counterbored cuts on one plate, including a batch. |
| `parameters/shared-parameters.sculpt.ts` | `add-parameter-buckets` | Change one labeled diameter across pin and socket exports with different nested groups and local names. |
| `parameters/controls.sculpt.ts` | `add-parameter-workspace` | Toggle a curved branch, switch exports and inspect active, conditional and disabled controls, derived units and validation. |
| `parameters/parameter-files.sculpt.ts` | `add-parameter-files` | Supply matching `rack.yaml` and `rack.json` beside the demo. Round-trip inactive controls and compare --params-file with inline overrides. |
| `parameters/presets.sculpt.ts` | `add-configuration-presets` | Include parent and child presets plus a size × material matrix. Compare locked values, reset behavior and the batch manifest. |
| `manufacturing/calibration.sculpt.ts` | `add-manufacturing-profiles` | Generate labeled gap coupons. Save a printer, material and orientation profile and compare nominal and compensated dimensions. |
| `manufacturing/clearance.sculpt.ts` | `add-mating-fits` | Compare round and keyed pairs, signed allowance, axial play and calibrated fits. A fixed 10 mm pin at +0.15 mm per side needs a 10.30 mm bore. |
| `features/stitching.sculpt.ts` | `add-surface-sewing` | Sew independently built panels with unequal seam sampling into a watertight box without Boolean cuts. |
| `features/selection.sculpt.ts` | `add-persistent-selection` | Resample a named rim and keep its attachment. Demonstrate diagnostics when the reference disappears. |
| `features/sweep.sculpt.ts` | `add-guided-sweep` | Sweep a changing profile through an inflection with guide and twist controls. Verify closed-loop alignment. |
| `features/patches.sculpt.ts` | `add-surface-patches` | Compare a ruled strip and a smooth four-boundary patch. Check seams and tangent continuity. |
| `features/draft.sculpt.ts` | `add-wall-draft` | Tilt selected enclosure walls while holding the neutral section fixed. |
| `features/variable-fillet.sculpt.ts` | `add-variable-fillets` | Vary radius along a rib and inspect a junction and the midpoint section. |
| `features/branching-loft.sculpt.ts` | `add-branching-lofts` | Split a hollow duct into two outlets and show a passage starting or ending between sections. |
| `features/extrude-to-face.sculpt.ts` | `add-target-extrusion` | Move two inclined stops and compare first-hit extrusion with a selected target and signed setback. |
| `features/patterns.sculpt.ts` | `add-feature-patterns` | Repeat holes along a curve and across faces. Skip one site and inspect local orientation. |
| `features/local-edits.sculpt.ts` | `add-local-mesh-edits` | Edit one pocket among repeated features. Compare touched faces and geometry with a full rebuild. |
| `features/nurbs.sculpt.ts` | `add-nurbs-surfaces` | Vary weights on a rational arc and surface patch. Check the reference radius and shared samples. |
| `features/deformation.sculpt.ts` | `add-solid-deformation` | Bend, twist and apply a custom deformation to a finished part. Check seam closure. |
| `features/constraints.sculpt.ts` | `add-geometric-constraints` | Resize a shaft while maintaining concentricity and clearance. Report free and conflicting dimensions. |
| `manufacturing/travel.sculpt.ts` | `add-assembly-checks` | Slide a pin past an obstruction that only collides midway. Report pose, gap and tolerance extremes. |
| `manufacturing/joints.sculpt.ts` | `add-print-joints` | Compare keyed pins, dovetails, tongue-and-groove and snap fits. Show stops, lead-ins and insertion paths. |
| `manufacturing/fasteners.sculpt.ts` | `add-fastener-seats` | Section a screw boss, pilot, insert seat and captive nut trap. Check tool access and remaining walls. |
| `manufacturing/threads.sculpt.ts` | `add-printable-threads` | Match internal and external threads. Vary pitch, starts, handedness, lead-in and flank clearance. |
| `manufacturing/print-in-place.sculpt.ts` | `add-captive-mechanisms` | Move a captive hinge and slider through their limits. Highlight first-layer fusion and trapped supports. |
| `manufacturing/feature-gauge.sculpt.ts` | `add-print-feature-analysis` | Sweep wall, pin, slot and lettering sizes across process thresholds. Locate undersized features. |
| `manufacturing/orientation.sculpt.ts` | `add-build-orientation` | Rotate a bracket and compare bed contact, bridges, islands, overhangs, self-supporting holes and removable supports. |
| `manufacturing/split.sculpt.ts` | `add-build-volume-splitting` | Fit an oversized beam onto a small bed with registration keys, clearance and glue relief. Reassemble the exported pieces. |
| `manufacturing/drainage.sculpt.ts` | `add-cavity-drainage` | Rotate a two-chamber shell. Verify low drains, high vents and remaining wall thickness for each chamber. |
| `manufacturing/multipart.sculpt.ts` | `add-multipart-export` | Export a repeated part and a second body to 3MF and separate files. Read back names, units, instances and print and assembly transforms. |
