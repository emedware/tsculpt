# cavity-drainage Specification

## Purpose

Support hollow-part drainage consistently across parameterized sculpt models and repeated evaluations.

## Requirements

### Requirement: Hollow-part drainage

The public API SHALL detect enclosed cavities and trapped material by orientation. Place drain and vent openings and recheck shell thickness and connectivity.

#### Scenario: Hollow-part drainage in use

- **WHEN** a hollow body contains two isolated chambers
- **THEN** each chamber gets its own verified drain and vent path or a localized warning

#### Scenario: Additional behavior for cavity drainage

- **WHEN** the build orientation reverses
- **THEN** drain and vent accessibility is recomputed for the new low and high points

### Requirement: Invalid or unresolved inputs

When all candidate sites violate wall limits, the operation SHALL retain the source and report the trapped chamber.

#### Scenario: Invalid or unresolved inputs in use

- **WHEN** all candidate sites violate wall limits
- **THEN** the operation must retain the source and report the trapped chamber.
