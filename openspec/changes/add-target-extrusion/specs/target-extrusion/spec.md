# Spec Delta

## Purpose

Support extrude to face / until intersection consistently across parameterized sculpt models and repeated evaluations.

## ADDED Requirements

### Requirement: Extrude to face / until intersection

The public API SHALL stop at a selected face or first intersection, with signed offset and diagnostics for missed or ambiguous targets.

#### Scenario: Extrude to face / until intersection in use

- **WHEN** a profile ends 2 mm short of an inclined plate that moves
- **THEN** all cap samples retain the 2 mm axial setback after recomputation

#### Scenario: Additional behavior for target extrusion

- **WHEN** two plates intersect the extrusion path
- **THEN** nearest-hit mode stops at the nearer plate while explicit targeting can select the farther one

### Requirement: Invalid or unresolved inputs

When a ray misses or multiple distinct surfaces tie, the operation SHALL report the affected region and competing targets.

#### Scenario: Invalid or unresolved inputs in use

- **WHEN** a ray misses or multiple distinct surfaces tie
- **THEN** the operation must report the affected region and competing targets.
