# wall-draft Specification

## Purpose

Support draft and taper consistently across parameterized sculpt models and repeated evaluations.

## Requirements

### Requirement: Draft and taper

The public API SHALL for molds, housings and mechanical parts, tilt selected walls about a neutral plane along a pull direction while preserving mating dimensions.

#### Scenario: Draft and taper in use

- **WHEN** a wall is drafted 5 degrees over 20 mm
- **THEN** the neutral edge is fixed and its opposite edge moves by 20 times tan(5 degrees) mm

#### Scenario: Additional behavior for wall draft

- **WHEN** the pull axis reverses
- **THEN** the wall slope reverses while neutral-plane dimensions stay fixed

### Requirement: Invalid or unresolved inputs

When the displacement collapses a wall, the operation SHALL identify the face and return no modified mesh.

#### Scenario: Invalid or unresolved inputs in use

- **WHEN** the displacement collapses a wall
- **THEN** the operation must identify the face and return no modified mesh.
