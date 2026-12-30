# captive-mechanisms Specification

## Purpose

Support print-in-place mechanisms consistently across parameterized sculpt models and repeated evaluations.

## Requirements

### Requirement: Print-in-place mechanisms

The public API SHALL preserve separate moving bodies in hinges, sliders and captive joints. Check gaps through travel and flag inaccessible supports or fused first layers.

#### Scenario: Print-in-place mechanisms in use

- **WHEN** a captive hinge opens through 90 degrees
- **THEN** the pin remains captive, the leaves remain separate and gap results cover the full arc

#### Scenario: Additional behavior for captive mechanisms

- **WHEN** a sliding joint loses its first-layer gap after compensation
- **THEN** the affected build layers and potential fusion are flagged

### Requirement: Invalid or unresolved inputs

When a support cannot leave the joint, the operation SHALL flag its location and the blocked removal path.

#### Scenario: Invalid or unresolved inputs in use

- **WHEN** a support cannot leave the joint
- **THEN** the operation must flag its location and the blocked removal path.
