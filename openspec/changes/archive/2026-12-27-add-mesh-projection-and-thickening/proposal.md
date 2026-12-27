# Proposal

## Why

Sectioning produces contours where a plane crosses a mesh. Authors also need projected footprints and solids made from open surfaces.

## What Changes

- Project meshes and give open surfaces thickness.
- Expose computed methods and document inputs, limits, and examples for sculpt authors and agents.

## Capabilities

### New Capabilities

- mesh-projection provides orthographic mesh projection.
- mesh-thickening provides planar surface thickening.

### Modified Capabilities

None.

## Impact

Reuse section plane-frame conventions and contour union on projected triangles.
