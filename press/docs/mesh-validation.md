---
title: mesh-validation
---

# mesh-validation

Provide predictable mesh validation behavior across the supported geometry workflows and their consumers.

## How it works

### Reliable mesh validation
Mesh analysis check face indices, vertex coordinates, triangle area, and local winding before classifying a mesh as printable.

When an otherwise consistently wound closed cube contains one reversed triangle, analysis reports inconsistent orientation on three edges regardless of translation or total signed volume.

When a face references a negative, fractional, or out-of-range vertex index, analysis counts that face once, excludes it from geometric totals, and reports degenerate status.

When a vertex has a non-finite coordinate, analysis counts that vertex, excludes its incident faces from geometric totals, and reports degenerate status.

When a triangle has repeated or collinear vertices, analysis counts and excludes the face and reports degenerate status.

When more than two faces share an edge, analysis counts that edge as non-manifold and excludes it from the local winding conflict count.

### Status panel reporting

The viewer's Status panel reports the analyzed mesh's vertices, faces, watertight and manifold flags, printability classification, bounding-box dimensions, surface area, volume and issue counts, and offer repair and revert actions when the mesh is not printable.

When a 2×2×2 cube is displayed, the Status panel shows dimensions 2.00 × 2.00 × 2.00 together with its surface area and volume.

When a mesh with holes is displayed, the Status panel reports it as not watertight and offers repair.

## Try it

Check printability before exporting: `analyze()` reports vertices, faces, watertight/manifold flags, area, volume, bounds and issue counts. Faces with invalid indices or non-finite vertices are excluded from the geometric totals and classify the mesh `degenerate`. A merely *reversed* triangle is different: it stays in the totals and is counted in `inconsistentOrientationEdges`, classifying the mesh `inconsistent-orientation`. The public `box(...)` is a computed facade, so resolve it with `.compute()` before calling `analyze()` on the concrete mesh.

`analyze(options?)` accepts `{ diagnostics: 'auto' | 'warn' | 'silent' }`.
During a managed evaluation, non-printable geometry or any reported issue
records an `error` diagnostic (`mesh-invalid`) whose details include the
printability classification and issue counts. Printable, clean meshes stay
quiet; `'warn'` downgrades the finding to warning severity and `'silent'`
omits automatic validation findings. Internal geometry operations pass silent
mode for their own probe analyses so one call does not duplicate findings.
See [Model diagnostics](./model-diagnostics.md).

```ts
import { box } from 'tsculpt'

const report = (await box({ radius: 1 }).compute()).analyze()
console.log(report.printability, report.volume, report.boundingBox.size) // 'printable' for a good box
```

Run it as a script (for example `npx tsx check.ts`) and read the printed classification. The viewer Status panel shows the same analysis and offers repair when a mesh is not printable.

Boolean results over closed solids in transverse contact need no repair pass before this check: the ts-csg adapter cleans each result (seam welding, T-junction/split-edge elimination, coplanar merging and degenerate-face removal, reusing exact vertex coordinates) so `analyze()` reports `printable` and binary STL export keeps every edge shared by exactly two oppositely traversed triangles at identical float32 coordinates — see [Solid booleans](./solid-booleans.md). The exception is visible rather than silent: if a result over open or malformed operands — or over an exact-coincidence contact, such as a cutter surface passing exactly through operand corners — still has unresolved counts after cleanup, the adapter logs them (`boundaryEdges`, `nonManifoldEdges`, `inconsistentOrientationEdges`, `degenerateFaces`) and returns the mesh for inspection instead of throwing. Treat such a diagnostic as a sign to fix the operand, then re-check.

## See also

- [Getting started](./quickstart.md)
