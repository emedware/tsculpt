# branching-lofts Specification

## Purpose

Support loft with topology changes consistently across parameterized sculpt models and repeated evaluations.

## Requirements

### Requirement: Loft with topology changes

The public API SHALL specify splits, merges and hole starts or ends explicitly, including branching ducts.

#### Scenario: Loft with topology changes in use

- **WHEN** one inlet branches to two hollow outlets
- **THEN** both paths remain connected, wall boundaries close and the solid is manifold

#### Scenario: Additional behavior for branching lofts

- **WHEN** a hole terminates inside a loft then another starts later
- **THEN** each termination is sealed without a spurious connecting tunnel

### Requirement: Invalid or unresolved inputs

When a branch has no assigned parent, the operation SHALL report the event and unmatched loop before meshing.

#### Scenario: Invalid or unresolved inputs in use

- **WHEN** a branch has no assigned parent
- **THEN** the operation must report the event and unmatched loop before meshing.
