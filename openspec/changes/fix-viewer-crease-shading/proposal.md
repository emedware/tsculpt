# Proposal

## Why

Flat stud caps show triangular patches because the viewer averages their normals with the vertical walls. On a 48-segment stud joined to a box, all cap triangles were level yet rim normals tilted by up to 48.37°.

## What Changes

- Separate shading across sharp edges in solid and solid-with-edges previews.
- Keep finely tessellated curves smooth and preserve the original mesh for statistics and export.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `mesh-preview` gains crease-aware shading for adjacent faces.

## Impact

Viewer.vue and its geometry preparation, preview tests and the mapped Press page change. Mesh APIs, worker transport, exports and dependencies stay unchanged.
