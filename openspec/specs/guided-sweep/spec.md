# guided-sweep Specification

## Purpose

Support advanced sweep consistently across parameterized sculpt models and repeated evaluations.

## Requirements

### Requirement: Advanced sweep

The public API SHALL vary sections along a path with guide rails, controlled twist, stable orientation through inflections and seam closure on loops.

#### Scenario: Advanced sweep in use

- **WHEN** a tapered rectangular sweep crosses an inflection and follows a guide
- **THEN** the designated side follows the rail without flipping and closed loops share a seam

#### Scenario: Additional behavior for guided sweep

- **WHEN** a closed rail uses a full turn of twist
- **THEN** the final frame matches the initial frame without a duplicated seam

### Requirement: Invalid or unresolved inputs

When the guide crosses the path at a constrained station, the operation SHALL identify the singular station and request a replacement direction.

#### Scenario: Invalid or unresolved inputs in use

- **WHEN** the guide crosses the path at a constrained station
- **THEN** the operation must identify the singular station and request a replacement direction.
