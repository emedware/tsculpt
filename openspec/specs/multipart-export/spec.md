# multipart-export Specification

## Purpose

Support multi-part export consistently across parameterized sculpt models and repeated evaluations.

## Requirements

### Requirement: Multi-part export

The public API SHALL preserve independent bodies, names, units, assembly placement and print transforms in a 3MF project or separate part files.

#### Scenario: Multi-part export in use

- **WHEN** two instances of one named body and a second part are exported
- **THEN** independent readback preserves three placements, two definitions, units and assembly reconstruction

#### Scenario: Additional behavior for multipart export

- **WHEN** the user selects separate files instead of 3MF
- **THEN** each body is written independently with a placement manifest

### Requirement: Invalid or unresolved inputs

When duplicate IDs or nonfinite transforms are supplied, the operation SHALL reject before writing any package or part files.

#### Scenario: Invalid or unresolved inputs in use

- **WHEN** duplicate IDs or nonfinite transforms are supplied
- **THEN** the operation must reject before writing any package or part files.
