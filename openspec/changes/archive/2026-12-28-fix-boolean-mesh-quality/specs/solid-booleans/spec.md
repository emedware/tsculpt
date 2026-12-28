# Spec Delta

## ADDED Requirements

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

#### Scenario: Exact corner coincidence is diagnosed

- **WHEN** a cylinder of radius equal to the box half-width is rotated by π/4 (or 3π/4) about X and subtracted from the box, so its surface passes exactly through box corners
- **THEN** cleanup returns the mesh with the residual count-4 non-manifold edge reported by the diagnostic below, instead of throwing or silently presenting it as clean
