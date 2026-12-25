## Why

The packaged CLI exports the box-minus-cylinder reference model with 77 edge incidences or orientations that fail the closed-mesh check. The model has approximately the right volume, but the exported surface cannot be relied on as a closed solid for printing.

## What Changes

- Correct the ts-csg subtraction topology for the reference through-hole.
- Make the packaged STL regression enforce closed, consistently oriented topology alongside its existing dimensional and volume checks.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `solid-booleans` requires closed and oriented topology for the representative through-hole subtraction.
- `cli-geometry-compilation` enforces that topology on the exported STL.

## Impact

Affects the Rust CSG backend, its WASM build and the packaged CLI regression. Public APIs and file formats remain the same.
