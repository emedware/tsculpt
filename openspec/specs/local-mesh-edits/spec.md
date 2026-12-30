# local-mesh-edits Specification

## Purpose

Support local mesh modification consistently across parameterized sculpt models and repeated evaluations.

## Requirements

### Requirement: Local mesh modification

The public API SHALL rebuild only affected regions when editing a feature. Preserve untouched boundaries and selections, and measure work as unrelated geometry grows.

#### Scenario: Local mesh modification in use

- **WHEN** one pocket changes on a plate with remote repeated features
- **THEN** untouched vertices and handles survive and the local result matches full regeneration

#### Scenario: Additional behavior for local mesh edits

- **WHEN** the number of remote faces doubles
- **THEN** a local edit touches the same dirty region and preserves remote selections

### Requirement: Invalid or unresolved inputs

When an edit crosses the original dirty boundary, the operation SHALL expand the region or explicitly fall back to a validated rebuild.

#### Scenario: Invalid or unresolved inputs in use

- **WHEN** an edit crosses the original dirty boundary
- **THEN** the operation must expand the region or explicitly fall back to a validated rebuild.
