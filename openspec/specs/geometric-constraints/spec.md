# geometric-constraints Specification

## Purpose

Support geometric constraints consistently across parameterized sculpt models and repeated evaluations.

## Requirements

### Requirement: Geometric constraints

The public API SHALL maintain dimensional relationships, alignment, concentricity, tangency and perpendicularity through edits. Report conflicting and underconstrained relationships.

#### Scenario: Geometric constraints in use

- **WHEN** a constrained shaft changes diameter inside a concentric sleeve
- **THEN** the center and prescribed gap remain within tolerance and tangent contacts persist

#### Scenario: Additional behavior for geometric constraints

- **WHEN** a constrained planar point is free along one line
- **THEN** one remaining degree of freedom is reported

### Requirement: Invalid or unresolved inputs

When two dimensions force incompatible lengths, the operation SHALL report the conflicting constraints and keep the last valid solution.

#### Scenario: Invalid or unresolved inputs in use

- **WHEN** two dimensions force incompatible lengths
- **THEN** the operation must report the conflicting constraints and keep the last valid solution.
