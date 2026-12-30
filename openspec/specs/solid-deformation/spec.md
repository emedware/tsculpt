# solid-deformation Specification

## Purpose

Support bend, twist and deformation consistently across parameterized sculpt models and repeated evaluations.

## Requirements

### Requirement: Bend, twist and deformation

The public API SHALL parametrically deform complete solids with nonlinear bends, twists and other deformation fields.

#### Scenario: Bend, twist and deformation in use

- **WHEN** a closed bar is twisted 90 degrees over its height
- **THEN** the base stays fixed, the end rotates 90 degrees and the surface stays closed

#### Scenario: Additional behavior for solid deformation

- **WHEN** a bend followed by a custom deformation is evaluated twice
- **THEN** shared seams stay closed and inputs remain unchanged

### Requirement: Invalid or unresolved inputs

When a mapping collapses distinct faces into zero area, the operation SHALL report the affected faces and preserve the original.

#### Scenario: Invalid or unresolved inputs in use

- **WHEN** a mapping collapses distinct faces into zero area
- **THEN** the operation must report the affected faces and preserve the original.
