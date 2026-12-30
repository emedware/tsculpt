# printable-threads Specification

## Purpose

Support threads consistently across parameterized sculpt models and repeated evaluations.

## Requirements

### Requirement: Threads

The public API SHALL generate matching internal and external threads from pitch, profile, handedness, starts, engagement length, lead-in and flank clearance.

#### Scenario: Threads in use

- **WHEN** a two-start thread has pitch 1.5 mm
- **THEN** one turn advances 3 mm and matching members retain their requested flank gap

#### Scenario: Additional behavior for printable threads

- **WHEN** a left-handed pair is generated with a lead-in
- **THEN** rotation advances in the opposite direction and flank clearance is retained past the lead-in

### Requirement: Invalid or unresolved inputs

When the chosen clearance erases the crest, the operation SHALL report the conflicting profile dimensions and reject the pair.

#### Scenario: Invalid or unresolved inputs in use

- **WHEN** the chosen clearance erases the crest
- **THEN** the operation must report the conflicting profile dimensions and reject the pair.
