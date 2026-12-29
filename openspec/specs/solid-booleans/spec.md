# solid-booleans Specification

## Purpose

Combine solid meshes through the computed geometry API. Operands are already-tessellated triangle meshes; results inherit operand tessellation and no analytic curve is retained. This baseline describes operand handling and basic set operations. Intersection robustness is tracked separately.

## Requirements

### Requirement: Union and intersection

`union` and `intersect` SHALL accept one or more mesh inputs and return a computed mesh. The ts-csg backend SHALL combine successive operands with the accumulated union or intersection.

#### Scenario: Single operand

- **WHEN** either operation is computed with one mesh
- **THEN** the resulting geometry is unchanged

#### Scenario: Disjoint union

- **WHEN** three mutually disjoint closed boxes are unioned
- **THEN** the resulting mesh contains all three solids

#### Scenario: Successive intersection

- **WHEN** three meshes A, B and C are intersected
- **THEN** the backend intersects A with B and uses that result as the first operand against C

### Requirement: Ordered subtraction

`subtract(A, B)` SHALL return a computed mesh representing the part of A outside B for simple closed solids.

#### Scenario: Disjoint cutter

- **WHEN** a box is subtracted from a second box separated from it by a gap
- **THEN** the second box remains unchanged and the cutter is absent

#### Scenario: Through-hole in a closed box

- **WHEN** a centered cylinder of radius 3 and height 30 is subtracted from a centered 20×20×20 box using ts-csg
- **THEN** the resulting mesh has a through-hole and no degenerate triangles
- **AND** every undirected edge has exactly two incident faces with opposite traversal

### Requirement: Degenerate-face cleanup

The ts-csg adapter SHALL omit zero-area faces and faces with invalid or repeated indices from union, intersection, subtraction and hull results, using the same scale-independent collinearity test as mesh repair.

#### Scenario: Degenerate backend face

- **WHEN** a boolean backend returns a valid triangle alongside a zero-area triangle
- **THEN** the resulting mesh keeps the valid face and exposes no zero-area, invalid-index or repeated-index faces

### Requirement: Booleans consume tessellated operands

Boolean operands SHALL be treated as already-tessellated triangle meshes. Union, intersection, subtraction and hull SHALL consume the operands' existing vertices and faces, SHALL NOT resample or refine operand curves, and SHALL yield results that inherit operand tessellation with additional vertices only from boolean intersection and splitting.

#### Scenario: Curved operand keeps its sampled boundary

- **WHEN** a through-cylinder is subtracted from a box
- **THEN** the curved wall of the result is bounded by the cylinder's sampled segments and boolean intersection vertices
- **AND** the operation does not resample the cylinder at higher resolution

#### Scenario: Result inherits operand approximation

- **WHEN** a boolean is computed from low-density curved operands
- **THEN** the result's curved boundaries follow those operands' straight segments and are not replaced by a smoother analytic boundary

### Requirement: Closed planar truncation by a box

Subtracting a box from a closed, consistently oriented solid to truncate a tip along one box face SHALL retain the surface above the cut and close the result along the cut plane when the plane crosses the tip in a simple loop and clears the solid’s other features.

#### Scenario: Flatten the socketed coat-rack hub

- **GIVEN** the pointed coat-rack hub and a box spanning the underside up to the intended horizontal sole plane
- **WHEN** the box is subtracted using ts-csg
- **THEN** the triangular sole lies on the cut plane and the removed tip is absent
- **AND** the socket mouths, walls, and blind stops are preserved
- **AND** every undirected edge has exactly two incident faces with opposite traversal

### Requirement: Deterministic closed subtraction with disconnected cutters

Subtracting a disconnected union of separated cylinders from a closed plate SHALL produce a deterministic closed mesh for equivalent cutter component orders.

#### Scenario: Four-cylinder plate cut

- **WHEN** a plate is cut by the union of four separated through-cylinders
- **THEN** all four bores are clear, each edge has two oppositely directed incidences, and component order does not change canonical geometry

### Requirement: Capped plane clipping

Mesh and computed mesh cutByPlane(normal, origin?) SHALL retain the closed portion on the positive side of the plane including its boundary, defaulting the origin to zero. A zero or nonfinite normal or nonfinite origin SHALL raise a descriptive error.

#### Scenario: Bisect a hollow box

- **WHEN** a horizontal plane through the cavity cuts a closed hollow box with upward normal
- **THEN** the upper half has a downward-facing annular cap and every edge has two opposite incidences

#### Scenario: Plane misses the mesh

- **WHEN** the solid lies strictly on one side
- **THEN** the positive side returns the unchanged solid and the negative side returns an empty mesh

### Requirement: Equivalent planar subtraction

Optimized box subtraction SHALL preserve ordered subtraction and use general CSG whenever a single clipping plane cannot be proven equivalent.

#### Scenario: Partial coverage

- **WHEN** a cutter side also crosses the operand
- **THEN** the bounded cut preserves material outside the cutter footprint

#### Scenario: Full coverage

- **WHEN** only the top face of a spanning box crosses the pointed hub transversely
- **THEN** the accelerated result matches the general cut in volume, sole plane, closed topology and socket geometry

### Requirement: Printable boolean results

Every boolean result (`union`, `intersect`, `subtract`) over closed solids in transverse contact SHALL be a closed, consistently oriented, manifold triangle mesh with no degenerate, invalid-index or repeated-index faces. `analyze()` SHALL classify such results as printable, and binary STL export SHALL keep every undirected edge shared by exactly two triangles traversed in opposite directions at exact float32 vertex coordinates.

#### Scenario: 48-segment brick and plate are printable

- **WHEN** the 4×2 brick and plate are built from a box, eight 48-segment stud cylinders, cavity subtraction and three ring unions
- **THEN** `analyze()` reports watertight, manifold, zero inconsistent-orientation edges, zero degenerate faces and `printable`
- **AND** the exported binary STL has zero bad edges (every undirected edge shared by exactly two opposite traversals at exact coordinates) and zero degenerate triangles

#### Scenario: Existing boolean fixtures stay printable

- **WHEN** a through-cylinder is subtracted from a box or four separated through-cylinders are subtracted from a plate
- **THEN** the result stays closed, manifold and consistently oriented with no degenerate triangles

#### Scenario: Rotated-cylinder unions are printable

- **WHEN** a cylinder rotated about X by 1.1 rad (36 segments, offset centre) is unioned with a box, or the box[9,7,5] rotX(1.25) fuzz variants are unioned
- **THEN** `analyze()` reports `printable` with zero boundary/non-manifold/orientation/degenerate counts and the exported STL has zero bad edges

### Requirement: Unresolved boolean closure diagnostics

When a boolean result still fails closed, manifold or orientation validation after cleanup, the ts-csg adapter SHALL report the unresolved counts and return the mesh without throwing so callers can inspect it with `analyze()`.

#### Scenario: Non-closed operands report counts

- **WHEN** a boolean over malformed or open operands produces remaining boundary, non-manifold, orientation or degenerate counts
- **THEN** the adapter logs a diagnostic naming those counts and returns the result instead of silently presenting it as clean

#### Scenario: Exact corner coincidence is printable

- **WHEN** a cylinder of radius equal to the box half-width is rotated by π/4 (or 3π/4) about X and subtracted from the box, so its surface passes exactly through box corners
- **THEN** cleanup retriangulates the coplanar box-face pair sharing the tangent diagonal so the result is printable with zero boundary and non-manifold edges and a clean exact-coordinate STL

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
