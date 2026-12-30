# Feature demos

Run `npm run dev` from the repository root and open **features** in the viewer. Switch exports to compare variants. Dimensions are in millimeters.

- [Mesh resolution](mesh-resolution.sculpt.ts) — Compare the original box, its Loop-refined copy and the simplified copy between them. Check face counts and the subdivide/decimate diagnostics in the console or CLI stderr. The `openBox` export keeps its rim boundary loop as refinement splits it and decimation reduces the interior.
- [Projection and thickening](projection.sculpt.ts) — Compare the source `bracket` with its projected plate. Tilting the plane around X changes the footprint. The plate lies flat for measurement and extends half the thickness on either side of Z = 0.
- [Topology repair](repair.sculpt.ts) — Select **Original**, **Default** or **Opt-in** for either export. Check the Status panel and the repair counts in the browser console or CLI stderr. The default export has four open edges until opt-in repair caps the raised rim. The `seam` export has one nonmanifold edge until repair separates the two shells. The demo then shifts the lower shell by 3 mm to make the separation visible and prevent STL readers from welding the vertices again.
- [Edge treatments](fillet-chamfer.sculpt.ts) — Compare the sharp, beveled and rounded boxes. The narrow prism clamps its bevel to 2 mm.
- [Shell](shell.sculpt.ts) — Measure the wall on the cutaway or export the whole enclosure.
- [Loft](loft.sculpt.ts) — Change the top width and tilt, then compare capped and open ends. The `squareToCircle` export anchors the four square corners to a tilted circle and twists the seam; the `reducer` export tapers two identified bores while the upper sections list them in swapped order.
- [Text](text.sculpt.ts) — Vary alignment, size and depth while inspecting the openings in B and O.
- [Surface sewing](stitching.sculpt.ts) — Sew six independently built panels with unequal lid-edge sampling into a watertight box. Change the box size and lid segments; check the sew diagnostics and zero unmatched edges. The `lid` export shows the open subdivided lid panel alone.
- [Guided sweep](sweep.sculpt.ts) — Sweep a tapered rectangular profile through an inflection with a guide rail and twist control. The `loop` export closes a circular rail with a full turn of twist and shares its seam instead of duplicating the end station.
- [Surface patches](patches.sculpt.ts) — Compare a ruled strip with unequal 5/3 sample chains against a smooth four-boundary patch with a smooth planar neighbor on the bottom edge. Change lift and sag to reshape both patches; check the boundary error, tangent error and zero corner gaps in the console or CLI stderr.
- [NURBS surfaces](nurbs.sculpt.ts) — Sweep a rational quadratic quarter circle across a control net or a short degree-1 ribbon. Change the middle weight and height; the default middle weight `sqrt(0.5)` keeps unit-radius samples and the console or CLI stderr reports shared boundary samples and the reference radius.
- [Wall draft](draft.sculpt.ts) — Select the four vertical enclosure walls and tilt them about the fixed bottom neutral plane. Change the draft angle to taper the housing; the `reversed` export reverses the pull axis and wall slope while keeping the neutral section fixed.
- [Target extrusion](extrude-to-face.sculpt.ts) — Extrude a square profile to the infinite supporting plane of a small inclined planar face, or to a horizontal world-Z height in the `horizontal` export. Change the reference height, tilt and signed setback to stop short of, meet or extend beyond the plane.
- [Branching lofts](branching-loft.sculpt.ts) — Split a hollow square inlet into two hollow outlets by loop ids and split events. Change the outlet offset and bore size to move the branches and resize the bores; the `sealedPassage` export starts and stops two separate blind cavities between section stations.
- [Feature patterns](patterns.sculpt.ts) — Repeat hole features along a curved polyline on a plate or across coordinates on a selected face. Skip one site and inspect the local normal alignment in the console; change the hole diameter or skipped site.
- [Local mesh edits](local-edits.sculpt.ts) — Edit one pocket of a tiled plate while remote pockets stay untouched. Change the edited pocket diameter and remote pocket count; compare the local report with the `fullRebuild` export in the console or CLI stderr.
- [Solid deformation](deformation.sculpt.ts) — Bend, twist and taper a finished bar about its fixed base. Change the bend radius or twist angle; the `bend`, `twist` and `custom` exports isolate each deformation field and the console or CLI stderr reports seam closure and printability.
- [Geometric constraints](constraints.sculpt.ts) — Resize a shaft inside a concentric sleeve while a constraint system maintains the center, radial gap and wall. Change the shaft diameter, gap or wall; the `free` export reports one remaining degree of freedom and the `conflict` export reports both conflicting dimensions while keeping the last valid 10 mm shaft.

## CLI examples

Run these commands from the repository root with the WASM backends built. Each file also has a named export for comparison.

```sh
npm run build:lib
node bin/tsculpt.cjs compile example/features/fillet-chamfer.sculpt.ts --params '{"Edge size":2,"Arc segments":6}' -o edges.stl
node bin/tsculpt.cjs compile example/features/fillet-chamfer.sculpt.ts --export narrow -o narrow.stl
node bin/tsculpt.cjs compile example/features/shell.sculpt.ts --params '{"Wall":3}' -o cutaway.stl
node bin/tsculpt.cjs compile example/features/shell.sculpt.ts --export complete -o shell.stl
node bin/tsculpt.cjs compile example/features/loft.sculpt.ts --params '{"Top width":10,"Tilt (degrees)":0}' -o straight.stl
node bin/tsculpt.cjs compile example/features/loft.sculpt.ts --export openEnds -o open.stl
node bin/tsculpt.cjs compile example/features/loft.sculpt.ts --export squareToCircle --params '{"Seam twist (degrees)":45}' -o twist.stl
node bin/tsculpt.cjs compile example/features/loft.sculpt.ts --export reducer --params '{"Neck width":12}' -o reducer.stl
node bin/tsculpt.cjs compile example/features/text.sculpt.ts --params '{"Alignment":"left","Depth":2}' -o bo.stl
node bin/tsculpt.cjs compile example/features/text.sculpt.ts --export letterB -o b.stl
node bin/tsculpt.cjs compile example/features/projection.sculpt.ts --export bracket -o bracket.stl
node bin/tsculpt.cjs compile example/features/projection.sculpt.ts --params '{"Tilt (degrees)":30,"Thickness":2}' -o plate.stl
node bin/tsculpt.cjs compile example/features/repair.sculpt.ts --params '{"Mode":"Default"}' -o opening.stl
node bin/tsculpt.cjs compile example/features/repair.sculpt.ts --export seam --params '{"Mode":"Opt-in"}' -o separated.stl
node bin/tsculpt.cjs compile example/features/mesh-resolution.sculpt.ts --params '{"Subdivide iterations":1,"Target triangles":24}' -o compare.stl
node bin/tsculpt.cjs compile example/features/mesh-resolution.sculpt.ts --export openBox --params '{"Subdivide iterations":1,"Target triangles":4}' -o rim.stl
node bin/tsculpt.cjs compile example/features/stitching.sculpt.ts --params '{"Box size":20,"Lid segments":4}' -o stitched.stl
node bin/tsculpt.cjs compile example/features/sweep.sculpt.ts --params '{"Taper":0.6,"Twist (degrees)":20}' -o sweep.stl
node bin/tsculpt.cjs compile example/features/sweep.sculpt.ts --export loop --params '{"Radius":9}' -o loop.stl
node bin/tsculpt.cjs compile example/features/patches.sculpt.ts --params '{"Lift":4,"Sag":1}' -o patch.stl
node bin/tsculpt.cjs compile example/features/patches.sculpt.ts --export ruled --params '{"Lift":4,"Sag":1}' -o ruled.stl
node bin/tsculpt.cjs compile example/features/draft.sculpt.ts --params '{"Draft (degrees)":5}' -o draft.stl
node bin/tsculpt.cjs compile example/features/draft.sculpt.ts --export reversed --params '{"Draft (degrees)":5}' -o reversed.stl
node bin/tsculpt.cjs compile example/features/extrude-to-face.sculpt.ts --params '{"Reference height":12,"Tilt (degrees)":8,"Setback":2}' -o inclined.stl
node bin/tsculpt.cjs compile example/features/extrude-to-face.sculpt.ts --export horizontal --params '{"Reference height":14,"Setback":1}' -o horizontal.stl
node bin/tsculpt.cjs compile example/features/branching-loft.sculpt.ts --params '{"Outlet offset":5.5,"Bore size":2}' -o branch.stl
node bin/tsculpt.cjs compile example/features/branching-loft.sculpt.ts --export sealedPassage --params '{"Cavity diameter":4}' -o sealed.stl
node bin/tsculpt.cjs compile example/features/patterns.sculpt.ts --params '{"Hole diameter":4,"Skipped site":3}' -o patterns.stl
node bin/tsculpt.cjs compile example/features/patterns.sculpt.ts --export acrossFaces --params '{"Face bore diameter":8,"Skipped site":3}' -o faces.stl
node bin/tsculpt.cjs compile example/features/local-edits.sculpt.ts --params '{"Pocket diameter":8,"Remote pockets":2}' -o local-edits.stl
node bin/tsculpt.cjs compile example/features/local-edits.sculpt.ts --export fullRebuild --params '{"Pocket diameter":8,"Remote pockets":2}' -o full-rebuild.stl
node bin/tsculpt.cjs compile example/features/deformation.sculpt.ts --params '{"Bend radius":60,"Twist (degrees)":30}' -o deformation.stl
node bin/tsculpt.cjs compile example/features/deformation.sculpt.ts --export twist --params '{"Twist (degrees)":90}' -o twisted.stl
node bin/tsculpt.cjs compile example/features/constraints.sculpt.ts --params '{"Shaft diameter":12,"Radial gap":2,"Sleeve wall":3}' -o constrained.stl
node bin/tsculpt.cjs compile example/features/constraints.sculpt.ts --export free -o free.stl
node bin/tsculpt.cjs compile example/features/constraints.sculpt.ts --export conflict -o conflict.stl
```

The open loft intentionally has two boundary loops. The [text example](./text.sculpt.ts) uses a [licensed local font](./OFL-LiberationSansNarrow-subset.txt). Its 2D contours and extruded meshes preserve all three openings as two disconnected closed solids: B has two counters and O has one.

Run `npm run test:integration -- feature-demos` for the [CLI and contour checks](../../src/integration/feature-demos.integration.test.ts) and `npx playwright test -c e2e/playwright.config.ts feature-demos` for the [viewer checks](../../e2e/feature-demos.spec.ts).

## Frames and planar faces

- [Frames](frames.sculpt.ts) places two copies of a bracket with composed local frames and mirrors one copy. Change tilt to compare orientation while the total solid volume stays fixed.
- [Perforated panel](perforated-panel.sculpt.ts) builds an inclined, open face with a concave outline and two holes. Change the opening width to vary its area. The mesh intentionally has 15 boundary edges, including a split along the straight bottom edge.
