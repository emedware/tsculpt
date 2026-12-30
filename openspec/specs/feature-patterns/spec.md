# feature-patterns Specification

## Purpose

Support generic feature patterns consistently across parameterized sculpt models and repeated evaluations.

## Requirements

### Requirement: Generic feature patterns

The public API SHALL extend linear, grid and circular arrays to repeat operations along curves, across faces and at arbitrary frames with orientation and exclusions.

#### Scenario: Generic feature patterns in use

- **WHEN** six hole sites follow a curved panel with site three excluded
- **THEN** five cuts align to their local normals and keep their site identities after edits

#### Scenario: Additional behavior for feature patterns

- **WHEN** a pattern uses explicit frames on unrelated faces
- **THEN** site order and exclusions survive face resampling

### Requirement: Invalid or unresolved inputs

When a site leaves the host surface, the operation SHALL report that site without committing a partial pattern.

#### Scenario: Invalid or unresolved inputs in use

- **WHEN** a site leaves the host surface
- **THEN** the operation must report that site without committing a partial pattern.
