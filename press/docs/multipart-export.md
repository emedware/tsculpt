---
title: multipart-export
---

# Multi-part export

`exportMultipart(options)` (alias `multipartExport`) builds a multi-part 3MF
project or independent print-ready part files with one placement manifest. It
preserves independent bodies, stable part IDs, names, millimeter units,
instancing and separate assembly and print transforms. `readMultipart3mf`
reads the package back independently for validation.

<<< @/demos/multipart.sculpt.ts

<Demo name="multipart" />

## API

```ts
import { exportMultipart, frameBase, readMultipart3mf } from 'tsculpt'

const result = exportMultipart({
  parts: [
    { id: 'bracket', name: 'Bracket body', mesh: bracket },
    { id: 'spacer', name: 'Spacer body', mesh: spacer },
  ],
  placements: [
    {
      id: 'bracket-left',
      name: 'Bracket left',
      partId: 'bracket',
      assemblyTransform: frameBase({ origin: [-14, 0, 0] }),
      printTransform: frameBase({ origin: [-14, 0, 6] }),
    },
    {
      id: 'bracket-right',
      partId: 'bracket',
      assemblyTransform: frameBase({ origin: [14, 0, 0] }),
      printTransform: frameBase({ origin: [14, 0, 6] }),
    },
    {
      id: 'spacer',
      partId: 'spacer',
      assemblyTransform: frameBase({ origin: [0, 14, 3] }),
      printTransform: frameBase({ origin: [0, 14, 9] }),
    },
  ],
  format: 'both',
})

const readback = readMultipart3mf(result.package!)
console.log(readback.units, readback.objects, readback.buildItems)
console.log(result.partFiles, result.manifestFile)
```

### Inputs

- `parts` (aliases `bodies`, `definitions`) — body definitions with a stable
  `id`, optional display `name` and a `mesh` in part-local coordinates. Accepts
  `Mesh` instances, `MeshData` with `vertices` and indexed `faces`, or
  coordinate-only `MeshData` whose `faces` are triangle coordinate triples
  without a `vertices` array.
- `placements` (alias `instances`) — placement `id`, optional `name` and
  `partId` (aliases `bodyId`, `definitionId`). Multiple placements may reference
  the same part, preserving instancing. Missing names default to the body name.
- `assemblyTransform` — frame mapping part-local coordinates into assembly
  coordinates. Default identity.
- `printTransform` — frame mapping part-local coordinates into print/build
  coordinates. Default identity. 3MF build items and separate part files use
  this coordinate set.
- `format` (alias `mode`) — `'3mf'` (default), `'separate'`, or `'both'`.
  Aliases `'package'` and `'files'` map to `'3mf'` and `'separate'`.
- `units` — only `'millimeter'` (or `'mm'`) is supported. Default `'millimeter'`.
- `partFormat` — separate part files are `'stl'` (default, binary STL in print
  coordinates) or `'3mf'` (one package per placement, print coordinates baked
  in).
- `manifestName` — sidecar manifest file name for separate output. Default
  `placement-manifest.json`.

### Result and manifest

The result carries `format`, `units`, `package`/`threeMf` (3MF bytes),
`partFiles`/`separateFiles`, `manifestFile`, and `files` (part files followed by
the manifest for separate output). The 3MF package also embeds the manifest as
`Metadata/placement.json`. Both outputs share the same manifest core:

- `version: 1`, `units: 'millimeter'`
- `definitions`: `{ id, name, objectId, vertexCount, triangleCount }` with
  deterministic numeric 3MF object IDs and the stable string part id in
  `partnumber`.
- `placements`: `{ id, name, partId, objectId, assemblyTransform,
  printTransform }` plus `fileName` for separate output. Transforms use the local
  frame report form `{ origin, xAxis, yAxis, zAxis, handedness }`.

3MF object resources hold part-local geometry; build items carry the print
transform. Compare each transformed build item or separate part with its source
geometry to verify placement and winding (mirrored placements swap winding).

## CLI and viewer workflow

`tsculpt compile` supports `-f 3mf` for a single mesh (one named part) or a
multipart scene returning `{ parts, placements }` (or aliases), writing the 3MF
package to `-o`. With `-f separate -o <directory>`, each placement is written as
an independent part file plus `placement-manifest.json`; validation completes
before the directory or any part file is created. Batch compilation rejects
`separate`; use `3mf` or a single-mesh format.

The dev viewer's **Export** menu offers **Export 3MF**, which writes the
displayed mesh through the same assembly writer as a named millimeter project.

## Failure behavior

Malformed options, duplicate part or placement IDs, unresolved `partId`
references, empty or invalid meshes, non-finite transform components, invalid
axes and unsupported units or formats throw before any package or part file is
written. `manifestName` must be a plain file name without path separators and
must not collide with any generated part file name or, when writing both
outputs, the `multipart.3mf` package name. `writeMultipartExport(options, sink)`
validates and serializes fully before the first sink call, so a sink never sees
partial output on failure.
