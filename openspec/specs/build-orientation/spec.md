# build-orientation Specification

## Purpose

Support orientation and supports consistently across parameterized sculpt models and repeated evaluations.

## Requirements

### Requirement: Orientation and supports

The public API SHALL compare build directions for bed contact, overhangs, bridges, unsupported islands and critical fit surfaces. Offer self-supporting hole profiles and removable support geometry.

#### Scenario: Orientation and supports in use

- **WHEN** a plate with horizontal holes is compared in two orientations
- **THEN** each orientation reports contact and unsupported spans and the source geometry stays unchanged

#### Scenario: Additional behavior for build orientation

- **WHEN** a bridge has two supported ends while an island has none
- **THEN** the report distinguishes the bridge span from the unsupported island

### Requirement: Invalid or unresolved inputs

When a requested support would block a protected fit surface, the operation SHALL flag the conflict before adding geometry.

#### Scenario: Invalid or unresolved inputs in use

- **WHEN** a requested support would block a protected fit surface
- **THEN** the operation must flag the conflict before adding geometry.
