# Proposal

## Why

Contour triangulation works in 2D. Fitting a perforated face to neighboring 3D surfaces still requires manual stitching.

## What Changes

- Add planarFace({outer,holes,normal}) returning an open Mesh patch with reusable boundary vertices. Depends on add-local-coordinate-frames.
- Require a direct mesh path and benchmark it against hand-built geometry for a perforated electronics panel.

## Capabilities

### New Capabilities

- `planar-face-with-holes` — Build oriented surface patches from spatial loops.

### Modified Capabilities



## Impact

Core geometry, computed facade, public exports, examples and geometry benchmarks. Keep tessellated inputs and existing call forms. No new runtime dependency expected.
