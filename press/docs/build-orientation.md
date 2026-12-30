---
title: build-orientation
---

# Build orientation and supports

`analyzeBuildOrientation(mesh, options?)` from `tsculpt/manufacturing` compares
candidate build directions for a part. Each candidate is transformed into print
coordinates without mutating the source, sliced into successive layer
footprints, and scored for bed contact, overhangs, bridges, unsupported
islands, affected mating faces and planned support volume. Optional
self-supporting hole profiles and detachable support bodies are separate
operations: analysis never changes the mesh, and support generation returns
independent closed bodies or a conflict report before adding geometry.

<<< @/demos/orientation.sculpt.ts

<Demo name="orientation" />

## API

```ts
import {
  analyzeBuildOrientation,
  generateBuildSupports,
  selfSupportingHoleProfile,
} from 'tsculpt/manufacturing'

const orientations = [
  { id: 'flat', buildDirection: [0, 0, 1] },   // part +Z becomes build +Z
  { id: 'on-edge', buildDirection: [1, 0, 0] }, // part +X becomes build +Z
]

// Compare orientations; part-frame locations are reported alongside build-frame ones.
const comparison = analyzeBuildOrientation(part, {
  orientations,
  matingFaces: [
    { id: 'bore-ceiling', normal: [0, 0, -1], point: [0, 0, 7] },
  ],
  weights: { bedContact: 1, bridges: 2, islands: 4, supports: 0.05 },
})

for (const orientation of comparison.orientations) {
  console.log(
    orientation.id,
    orientation.bedContactAreaMm2,
    orientation.bridgeSpans,
    orientation.unsupportedIslands,
    orientation.affectedMatingFaces,
    orientation.conflicts,
    orientation.score,
  )
}
console.log('best:', comparison.bestOrientationId, comparison.ranked[0]?.id)

// Plan detachable support bodies for one orientation. If a support would block
// a protected fit surface, no geometry is created and conflicts are reported.
const supports = generateBuildSupports(part, {
  orientations,
  orientation: 'flat', // candidate id or 'best'; default first candidate
  matingFaces: [
    { id: 'bore-ceiling', normal: [0, 0, -1], point: [0, 0, 7] },
  ],
})
if (!supports.ok) {
  console.log(supports.status, supports.conflicts)
} else {
  // supports.supports / supports.bodies: separate DetachableSupportBody meshes
  // supports.supportMeshes: their meshes, never merged into `part`
}

// Optional self-supporting hole profile (teardrop by default), as a 2D contour.
const profile = selfSupportingHoleProfile({ diameter: 5, overhangAngleDeg: 45 })
```

`analyzeBuildOrientation` also accepts a single options object with `mesh`, and
is aliased as `compareBuildOrientations`, `buildOrientationAnalysis` and
`orientationAnalysis`. `generateBuildSupports` accepts an options object with
`mesh` and is aliased as `planBuildSupports` and `removableSupports`.
`selfSupportingHoleProfile` is aliased as `selfSupportingHole` and
`selfSupportingHoleContour`.

### Options

- `orientations` (alias `candidates`) — non-empty list of candidates. A
  candidate has an optional `id` (default `orientation-<n>`), `label`, and
  either an explicit `frame`/`partFrame` mapping part coordinates into the
  candidate build frame, or `buildDirection`/`up` in part coordinates (the
  part direction that becomes build `+Z`, with optional `xHint` and `origin`).
  `buildDirections` is a convenience list of part-space directions. Defaults
  to the six axis-aligned build directions `+z`, `-z`, `+x`, `-x`, `+y`, `-y`.
- `partFrame` (alias `frame`) — frame mapping part coordinates into the
  coordinates of the supplied `mesh`. Default identity. Measurements are
  reported in the part frame (`location`, `locationBuildFrame`) so the same
  assembly remains comparable when supplied in a rotated build frame.
- `weights` — explicit ranking terms in
  `DEFAULT_BUILD_ORIENTATION_WEIGHTS`: `bedContact: 1`, `overhang: 1`,
  `bridges: 2`, `unsupported: 2`, `islands: 4`, `matingFaces: 10`,
  `supports: 0.05`. The score is
  `-bedContact × bedContactAreaMm2 + overhang × overhangAreaMm2 +
  bridges × bridgeAreaMm2 + unsupported × unsupportedAreaMm2 +
  islands × unsupportedIslandAreaMm2 + matingFaces × affectedMatingFaceCount
  + supports × supportVolumeMm3`; lower is better. Raw measurements are always
  reported alongside `scoreTerms`.
- `overhangThresholdDeg` — overhang angle from vertical in degrees. Default 45.
- `layerHeightMm` / `maxLayers` — slice/sample controls. Defaults derive slabs
  from distinct vertex Z levels when there are at most `maxLayers` (default
  96) intervals, otherwise use `max(height / 96, 1e-4)` mm layers.
- `resolutionMm` / `maxCells` — horizontal footprint grid controls. Defaults
  derive cell size from `maxCells` (default 1600).
- `bedZ` — bed plane height in candidate build coordinates. Default minimum
  build Z.
- `matingFaces` (aliases `protectedFaces`, `fitSurfaces`) — critical fit
  surfaces. Each entry has `id`, optional `faces` source face indices, or a
  planar `normal` and `point` in part coordinates (with optional `toleranceMm`,
  default `max(1e-4, diagonal × 5e-3)`), plus optional `areaMm2` and `protected`
  (default true). Reports include all
  `matingFaces` and the subset `affectedMatingFaces` with reasons `overhang`,
  `bed-contact` and `support-conflict`.
- `support` — removable support settings: `zGapMm` (default 0.2),
  `bedGapMm` (default 0), `conflictClearanceMm` (default 0.2),
  `columnInsetMm` (default 10% of the grid cell), `minAreaMm2` (default 0) and
  `maxColumns` (default 2000).
- `diagnostics` — `'auto'` (default), `'warn'` or `'silent'` for automatic
  findings.
- `generateBuildSupports` also accepts `orientation` (alias
  `buildOrientation`): a candidate object, an id from `orientations`, or
  `'best'`. Default is the first candidate (identity by default).
  `throwOnConflict: true` throws instead of returning a conflict report.
- `selfSupportingHoleProfile` accepts a diameter number or an options object:
  `diameter` (default 5 mm), `radius` alias, `kind` (`'teardrop'` default or
  `'diamond'`), `overhangAngleDeg` (default 45, strictly between 0 and 90) and
  `segments` (default 32, at least 4).

## Report

`analyzeBuildOrientation` returns:

- `ok`, `status` (`'ok'` or `'conflict'`), `partFrame`, normalized `weights`,
  `layerHeightMm`, `resolutionMm`, `grid`, `overhangThresholdDeg`,
  `orientations` (input order; alias `candidates`), `ranked`, `best`,
  `bestOrientationId`, `conflicts` and `message`.
- Each orientation reports `id`, `label`, `index`, `rank`, `frame`,
  `buildDirectionPartFrame`, `score`, `scoreTerms`, `bedZ`, `buildHeightMm`,
  `bedContactAreaMm2`, `projectedFootprintAreaMm2`, `bedContactFraction`,
  `overhangAreaMm2` and `overhangs`, `bridgeAreaMm2` and `bridgeSpans`/`bridges`
  (each with `spanMm`, `areaMm2`, `layerZMm`, `supportedEnds: 2`, `axis` and
  part/build locations), `unsupportedIslandAreaMm2`,
  `unsupportedIslands`/`islands` (`supportedEnds: 0`), all
  `unsupportedSpans`, `unsupportedAreaMm2`, `matingFaces`,
  `affectedMatingFaces`, `conflicts`, `support` (`required`, `columnCount`,
  `areaMm2`, `volumeMm3`, optional `bounds`) and `message`.
- Bridge spans are unsupported layer regions touching previously printed
  material on two opposite sides; unsupported islands have no preceding
  contact at all. Source triangles are considered bed contact when they lie
  on the bed plane and face down.

`generateBuildSupports` returns `ok`, `status` (`'ok'` or `'conflict'`),
`orientationId`, `frame`, `partFrame`, `report`, `conflicts`, `supports` (alias
`bodies`) and `supportMeshes`. Each `DetachableSupportBody` has `id`, a closed
`mesh`, `columnCount`, `areaMm2`, `volumeMm3`, `zMinMm`/`zMaxMm`, part/build
bounds and locations, and `detachable: true`. `sourceMeshUnchanged` is always
true.

Each evaluation resolves its own frames, weights and support plan; no state or
calibration leaks between calls.

## Failure behavior and diagnostics

Malformed options throw before analysis: empty or duplicate orientation ids,
non-finite or negative weights, non-positive resolution/layer height or grid
sizes, an invalid overhang threshold, an unsafe support setting, an invalid
frame, malformed mating faces (missing `faces` or planar `normal`/`point`), a
missing or empty mesh, or an unknown `orientation` selector in support
generation. A mating face whose plane matches no triangles is reported as
`resolved: false` with zero area rather than throwing.

During a managed evaluation, each orientation support conflict records a
warning diagnostic (`build-orientation-support-conflict`) from
`build-orientation` naming the protected fit face and blocked area before any
support geometry is created. Pass `diagnostics: 'warn'` to keep conflicts as
warnings, or `'silent'` to suppress diagnostics while keeping the report.
Withholds geometry on conflict: `supports`, `bodies` and `supportMeshes` are
empty when `status` is `'conflict'`.

## Example and commands

The default export of `example/manufacturing/orientation.sculpt.ts` rotates a
bracket with a horizontal bore between flat and on-edge build directions,
compares bed contact, overhangs, bridge spans, islands and affected mating
faces, flags the protected bore support conflict, plans detachable supports
separately and shows a self-supporting teardrop hole in its own coupon. Compile
it with:

```sh
node bin/tsculpt.cjs compile example/manufacturing/orientation.sculpt.ts -o orientation.stl
```
