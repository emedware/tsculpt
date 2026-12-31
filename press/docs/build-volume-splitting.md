---
title: build-volume-splitting
---

# Build-volume splitting

`splitToBuildVolume(mesh, options?)` from `tsculpt/manufacturing` splits an
oversized closed solid into printable pieces with opposing registration keys,
assembly clearance, glue relief and individually oriented print exports.
Candidate cut planes are searched in build coordinates with space reserved for
bed margins, registration-key protrusion, fit offsets and glue channels, and
cuts are kept clear of protected regions. Every cut is capped and carries a
matched pin/socket pair; each piece records its reversible assembly and print
transforms, and conflicting plans report their obstructing constraints without
emitting partial pieces.

<<< @/demos/split.sculpt.ts

<Demo name="split" />

## API

```ts
import { splitToBuildVolume } from 'tsculpt/manufacturing'

const result = splitToBuildVolume(beam, {
  buildVolumeMm: [200, 200, 200],
  clearance: 0.2,
  glueReliefMm: 0.4,
  glueReliefDepthMm: 0.8,
})
if (!result.ok) {
  console.log(result.status, result.report.constraints)
} else {
  // result.pieces[i].mesh        assembly/part coordinates (for reassembly)
  // result.pieces[i].printMesh   oriented and placed on the bed (for export)
  console.log(result.report.cutPlanes, result.keys)
}
```

`splitToBuildVolume` is aliased as `splitBuildVolume` and `buildVolumeSplit`,
and also accepts a single options object with `mesh`.

### Options

- `buildVolumeMm` (alias `buildVolume`) — printer envelope `[x, y, z]` in mm.
  Defaults to the `printerId` catalog entry, else 220×220×250.
- `bedMarginMm` (alias `marginMm`) — margin reserved on every bed side. Default
  `2`.
- `buildFrame` (alias `frame`) — frame mapping input/part coordinates into
  build coordinates. Default identity. Candidate cuts are searched in build
  coordinates; part-frame measurements remain comparable under a rotated build
  frame.
- `partFrame` — frame for reported measurements and locations. Default identity
  (input coordinates).
- `keyDiameterMm` — registration pin diameter. Default `4`.
- `keyLengthMm` — pin protrusion beyond the cut face. Default `4`.
- `axialClearanceMm` — clearance at the socket bottom. Default `0.2`.
- `glueReliefMm` — radial width of the entry glue-relief recess around each
  socket. Default `0.4`.
- `glueReliefDepthMm` — depth of that entry recess. Default `0.8`; must be
  smaller than the socket depth.
- `keySegments` — pin/socket cylinder segments. Default `24`.
- `maxPieces` — maximum pieces before rejecting the split. Default `12`.
- `protectedRegions` — regions no cut plane may cross. Each entry has optional
  `id`, `min`, `max`, optional `frame` (`'part'` default or `'build'`) and
  optional `toleranceMm`.
- `printOrientation` — `'auto'` (default, tries the build frame and axis-aligned
  piece orientations) or an explicit frame mapping part coordinates to print
  coordinates.
- `toleranceMm` — envelope check tolerance. Default `1e-6`.
- `clearance`, `fit`, `calibrationRecords`, `printerId`, `materialId`,
  `process`, `orientation`, `featureClass`, `defaultClearance` — forward to
  `resolveInputAllowance` for per-side assembly clearance. Calibration is
  resolved fresh per call and never reused across evaluations; omitted
  context fields default from the evaluation-scoped shared printing context
  while explicit allowances (including zero) win.
- `diagnostics` — `'auto'` (default), `'warn'` or `'silent'` for automatic
  conflict findings.

### Result and report

`result` carries `ok`, `status` (`'fits'`, `'split'` or `'conflict'`),
`pieces`, `keys`, `meshes`/`printMeshes` (print-ready exports) and `report`.
On conflict, `pieces`, `keys`, `meshes` and `printMeshes` are empty.

Each piece has `id`, `index`, `mesh` (assembly/part coordinates), `printMesh`
(oriented and placed on the bed), `printTransform`, `inversePrintTransform`,
`inverseAssemblyTransform`, `printOrientation`, part/build/print bounds,
`volumeMm3` and `fitsBuildVolume`.

Each cut plane reports `id`, `axis`, `positionMm`, `normalBuildFrame` and
`keyIds`. Each key pair reports both piece ids, `pinDiameterMm`,
`socketDiameterMm`, `pinLengthMm`, `socketDepthMm`, `clearancePerSideMm`,
`axialClearanceMm`, glue-relief dimensions and part/build locations.

The report carries `partFrame`, `buildFrame`, `buildVolumeMm`, `bedMarginMm`,
`pieceCount`, `cutPlanes`/`cuts`, `keys`/`keyPairs`, `constraints` /
`obstructions`, `revised`, `revisions`, `revisionReasons`, `allowance` /
`clearance`, `measurements` and per-piece `pieceBounds`. Measurements include
original part/build bounds and extent, source volume, piece/cut/key counts,
key/socket/clearance/glue dimensions, reserved space and maximum print extent.

## Failure behavior and diagnostics

Malformed options throw before geometry is produced: non-positive build volume
or key dimensions, invalid margins, negative clearances/glue relief or
protected-region tolerance, a glue-relief depth reaching the socket depth, an
invalid key segment count or `maxPieces`, an unknown printer id, or an open,
non-manifold, inconsistently oriented or non-positive-volume input mesh.

When protected regions block every allowed cut plane, when registration keys
and margins require more pieces than `maxPieces`, when the pin, socket and
glue-relief radii plus wall clearance do not fit inside the local material
across the key's full swept depth (including taper, slope or rotation of the
solid), when an intermediate cell cut fails watertight/manifold validation
(for example on some non-axis-aligned rotated frames), or when a keyed piece
still exceeds the oriented envelope, the split returns `ok: false`, `status:
'conflict'`, empty piece/export arrays and `report.constraints` (also
`obstructions`) naming the blocked region, axis, range, cut/piece or
required/available key clearance. During a managed evaluation this records a
`build-split-conflict` diagnostic from `build-volume-splitting`; `diagnostics:
'warn'` downgrades it to a warning and `'silent'` suppresses it.

## Example and commands

The default export of `example/manufacturing/split.sculpt.ts` splits a 300 mm
beam for a 200 mm bed, reports the keys, clearance, glue relief and reassembled
bounds/volume, and runs a protected-region probe that records the blocking
warning. Compile it with:

```sh
node bin/tsculpt.cjs compile example/manufacturing/split.sculpt.ts -o split.stl
```
