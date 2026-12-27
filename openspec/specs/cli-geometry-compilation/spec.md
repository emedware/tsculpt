# cli-geometry-compilation Specification

## Purpose

Provide predictable CLI geometry compilation behavior across the supported
geometry workflows and their consumers, including the packaged (installed)
CLI entry point.

## Requirements

### Requirement: Reliable cli geometry compilation

The system SHALL satisfy the following observable behavior for supported inputs.

#### Scenario: Subtraction through the packaged CLI

- **WHEN** users compile a sculpt containing subtraction — a centered box with radius 10 minus a centered through-cylinder with radius 3 and height 30 — through the packaged CLI (`npm pack` → install → `tsculpt compile`)
- **THEN** the process exits 0 with no `No registration done/pending` DI error
- **AND** the output is a valid nonempty binary STL (`84 + 50 × triangles` bytes)
- **AND** its bounding box is 20×20×20 within 1e-3
- **AND** its volume is within 2% of the analytic box-minus-cylinder volume

#### Scenario: Primitive-only sculpt through the packaged CLI

- **WHEN** users compile a primitive-only sculpt (no boolean) through the packaged CLI
- **THEN** the process succeeds and exports the primitive's STL (registration must not break the no-DI path)

#### Scenario: Backend output quality metrics are tracked separately

- **WHEN** the packaged CLI exports the subtraction fixture using ts-csg
- **THEN** the STL has no degenerate triangles
- **AND** every undirected edge has exactly two incident faces with opposite traversal after matching coincident STL vertices
- **AND** topology is asserted as its own check, separately from the CLI registration assertions

### Requirement: Packaged planar mesh repair

The packaged CLI SHALL compile a sculpt that repairs a supported planar hole and returns the repaired geometry.

#### Scenario: Repair and export

- **WHEN** an installed CLI runs a sculpt that repairs a simple concave planar hole
- **THEN** compilation succeeds and the exported cap is nonoverlapping and consistently wound
