# Spec Delta

## ADDED Requirements

### Requirement: Rust-owned solid boolean execution

The WASM backend SHALL execute reduction, topology construction, cleanup, coplanar simplification and result validation in Rust using reusable indexed topology. TypeScript SHALL retain the public API, computation graph, caching, backend selection, buffer conversion and diagnostic presentation.

#### Scenario: Execute a resolved operation

- **WHEN** a nontrivial union, intersection or subtraction runs with WASM available
- **THEN** one compute invocation receives all operands and returns the final mesh and diagnostics
- **AND** intermediate meshes stay in Rust without TypeScript cleanup or repeated full-buffer reads

#### Scenario: Backend failure

- **WHEN** WASM initialization fails
- **THEN** JSCAD and its cleanup remain usable without WASM

#### Scenario: Kernel error

- **WHEN** an initialized WASM operation throws
- **THEN** the error reaches the caller without rerouting computation to JSCAD

### Requirement: Topology-preserving simplification

Rust cleanup SHALL consolidate filtering, deterministic welding, seam and T-junction repair, duplicate and incident-face handling, orientation repair and defect reporting. Simplification SHALL preserve shared boundaries, holes, creases, winding and intended tessellation.

#### Scenario: Simplify a shared chain

- **WHEN** adjacent planar patches contain redundant collinear splits
- **THEN** all incident patches agree on the replacement chain and use existing boundary coordinates
- **AND** disconnected coplanar regions, concavities, thin walls and holes remain distinct and intact

#### Scenario: Reject a damaged candidate

- **WHEN** a candidate worsens any topology category, introduces degeneracy, changes feature coverage or exceeds the design's bounds, area or signed-volume tolerances
- **THEN** retain the last validated geometry and report the rejection in profiling mode
- **AND** unchanged rejected work is not repeated and cumulative diagnostics account for all accepted passes

### Requirement: Compact printable boolean results

For the specified closed fixtures, boolean results SHALL be watertight, manifold, consistently oriented, printable and free of degenerate triangles in analysis and exact-coordinate binary STL. Repeated runs SHALL preserve triangle counts, topology and geometry within the documented tolerances.

#### Scenario: One stud at either embedding depth

- **WHEN** a 48-segment radius 2.4 mm stud at (-12, -4) protrudes 1.8 mm above the example body with 0.5 or 1 mm embedded
- **THEN** both runs preserve all 48 facets and omit the buried cap
- **AND** the exposed stud uses at most 150 triangles and the entire solid at most 220

#### Scenario: Batched and sequential studs

- **WHEN** the eight example studs are unioned in one call or as eight public calls
- **THEN** each path produces at most 1,700 final body-plus-stud triangles with equivalent geometry
- **AND** each sequential result remains printable

#### Scenario: Complete brick

- **WHEN** the example cavity is subtracted and the three cylinder-difference rings are unioned
- **THEN** the final result has at most 5,000 triangles and preserves the reference bounds, volume, area, cavity and open tube bores

#### Scenario: Reduction shortcuts

- **WHEN** operands are strictly separated beyond the tolerance margin
- **THEN** union may concatenate components, intersection returns empty and subtraction preserves the minuend
- **AND** touching, near-touching, overlapping or uncertain cases use validated geometry processing, preserving subtraction order
