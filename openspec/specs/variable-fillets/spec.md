# variable-fillets Specification

## Purpose

Support variable-radius fillets consistently across parameterized sculpt models and repeated evaluations.

## Requirements

### Requirement: Variable-radius fillets

The public API SHALL interpolate radius along selected chains, handle junctions and locate infeasible blends.

#### Scenario: Variable-radius fillets in use

- **WHEN** a straight chain varies linearly from radius 1 to 3
- **THEN** the midpoint measures radius 2 within sampling tolerance and both ends meet their specified radii

#### Scenario: Additional behavior for variable fillets

- **WHEN** a radius station lies at a three-edge junction
- **THEN** all incident trims meet without a hole or an inverted triangle

### Requirement: Invalid or unresolved inputs

When two stations at the same distance prescribe different radii, the operation SHALL reject the conflict with station IDs.

#### Scenario: Invalid or unresolved inputs in use

- **WHEN** two stations at the same distance prescribe different radii
- **THEN** the operation must reject the conflict with station IDs.
