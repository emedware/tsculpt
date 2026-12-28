---
title: mesh-repair
---

# mesh-repair

Provide predictable mesh repair behavior across the supported geometry workflows and their consumers.

## How it works

### Reliable mesh repair
The system satisfies the following observable behavior for supported inputs.

When users repair a solid with a simple concave planar hole and a locally reversed triangle, repair creates a nonoverlapping cap, consistent winding, and a report while leaving input unchanged.

When a connected solid contains a locally reversed triangle (neighbouring faces traverse shared edges in the same direction) with positive total signed volume, repair re-winds only the disagreeing faces, reports them in `reoriented`, and the repaired mesh has consistent orientation without flipping the whole solid.

When every triangle of a solid component is reversed (consistent local winding, negative signed volume), repair flips the component outward, reports `normalsFlipped`, and the repaired mesh has positive signed volume.

When users repair a valid small solid whose triangles are individually tiny but non-degenerate (collinearity judged scale-independently, as in mesh validation), no faces are removed as degenerate and the repaired mesh remains printable.

When a hole boundary is non-planar, self-intersecting, ambiguous (a vertex with other than one incoming and one outgoing boundary edge), or does not trace as a single directed cycle, repair leaves that hole open, creates no cap for it, and reports the skip reason in `issues`; other fillable holes are still filled.

When users repair a mesh containing a face with an out-of-range or non-integer index, or referencing a non-finite vertex, repair completes without throwing, drops those faces, reports them in `issues`, and proceeds with the remaining faces.

When a component cannot be oriented consistently (non-orientable), or an edge is shared by more than two faces (non-manifold), repair leaves a non-orientable component's faces exactly as input and reports it as non-orientable, reports non-manifold edges separately without propagating orientation across them, and still applies the outward volume flip to an orientable component.

When users repair any mesh, the input mesh's faces and vectors are unchanged, caps reuse existing vertices (no new vertices are appended), and the returned report describes every action taken or skipped.

### Opt-in repair of additional boundary topology

Opt-in repair caps supported non-planar loops and separate unambiguous non-manifold fans while reporting unresolved cases and preserving the source mesh.

When the caller opts in and the simple boundary admits a nonintersecting cap, repair closes the loop with consistently wound faces and reports the repair.

### Opt-in fan separation

Opt-in fan separation splits independently manifold shells sharing a vertex or edge when the split is unambiguous.

When two otherwise closed shells touch at a single indexed vertex and fan separation is enabled, the shells have separate topology and the repair report records the split.

When two otherwise closed shells share an indexed edge and the incident faces can be assigned unambiguously to the two shells, the repaired shells have distinct copies of the shared edge and are each manifold.

## Try it

Repair a broken solid instead of remodeling it: caps simple holes, re-orients locally reversed triangles, drops invalid faces, and reports every action. The public `box(...)` is a computed facade, so resolve it with `.compute()` first and run the repair on the concrete mesh — calling `repair()` on the computed value would not give you the `{ repaired, report }` pair. Repository example: `example/features/repair.sculpt.ts` (`opening` and `seam` exports) builds a non-planar opening and two shells sharing an edge, repairs them, and prints the report.

```ts
import { box } from 'tsculpt'

const broken = await box({ radius: 2 }).compute() // replace with your imported/open mesh, resolved the same way
const { repaired, report } = broken.repair({
  fillNonPlanarHoles: true,
  separateNonManifoldFans: true,
})
console.log('issues:', report.issues, 'reoriented:', report.reoriented, 'filled:', report.holesFilled)
console.log('repaired faces:', repaired.faces.length, 'printable:', repaired.analyze().printability)
```

Run it as a script (for example `npx tsx repair.ts`) and read the report it prints. The source mesh is unchanged; unsuitable hole boundaries are skipped and named in `report.issues` rather than throwing. Drop the options object for plain `broken.repair()` when you only need planar-hole caps and re-orientation.

## See also

- [Getting started](./quickstart.md)
