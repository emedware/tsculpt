# Proposal

## Why

A tube made by subtracting two cylinders should still identify the cutter wall and the original caps. Triangle indices alone cannot explain those origins after clipping, which makes geometry errors difficult to inspect and later decoration difficult to attach.

## What Changes

- Give tessellated 2D regions, boundary groups and 3D surfaces stable identities within a construction. Expose membership for each segment and triangle.
- Carry identities through existing operations and backend transfers. Assign deliberate identities to newly generated geometry and derive walls and caps from profiles.
- Add an optional surface color mode to the mesh viewer for inspecting attribution.
- Support external lookups keyed by construction-scoped identities without allocating optional attribute channels or loading modules.
- Keep UVs, interpolation, materials, vertex properties and a decorated entry point for a subsequent change.

## Capabilities

### New Capabilities
- `surface-identity` covers membership, propagation and generated regions across dimensions.

### Modified Capabilities
- `geometry-representation` allows identity metadata alongside vertex data.
- `mesh-preview` adds diagnostic coloring by surface.

## Impact

Touches contour and mesh APIs, primitive generators, computed results, TypeScript algorithms, Clipper and Rust/WASM adapters, preview transfer, viewer, tests and geometry documentation. Existing modeling calls and manufacturing export formats remain available.
