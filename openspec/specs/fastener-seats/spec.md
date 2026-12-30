# fastener-seats Specification

## Purpose

Support fasteners consistently across parameterized sculpt models and repeated evaluations.

## Requirements

### Requirement: Fasteners

The public API SHALL build screw bosses, pilot holes, nut traps, captive fastener pockets and heat-set insert seats from editable hardware dimensions. Check remaining wall thickness and tool access.

#### Scenario: Fasteners in use

- **WHEN** an insert depth changes in a boss
- **THEN** the seat and pilot update and measured floor thickness is reported

#### Scenario: Additional behavior for fastener seats

- **WHEN** a captive nut has a lateral entry slot
- **THEN** the tool path and residual pocket walls are checked in the chosen orientation

### Requirement: Invalid or unresolved inputs

When the driver intersects a neighboring wall, the operation SHALL identify the blocked tool path and seat.

#### Scenario: Invalid or unresolved inputs in use

- **WHEN** the driver intersects a neighboring wall
- **THEN** the operation must identify the blocked tool path and seat.
