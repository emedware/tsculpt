# print-joints Specification

## Purpose

Support assembly joints consistently across parameterized sculpt models and repeated evaluations.

## Requirements

### Requirement: Assembly joints

The public API SHALL generate matched pins, keyed sockets, dovetails, tongue-and-groove joints and snap fits with lead-ins, stops, root relief and accessible assembly paths.

#### Scenario: Assembly joints in use

- **WHEN** a dovetail is lengthened with a fixed stop allowance
- **THEN** both members update together and retain the specified stop gap

#### Scenario: Additional behavior for print joints

- **WHEN** a snap arm has a specified entry chamfer and root radius
- **THEN** both dimensions survive joint generation and the stop limits travel

### Requirement: Invalid or unresolved inputs

When a socket blocks insertion, the operation SHALL locate the obstruction and flag the joint as inaccessible.

#### Scenario: Invalid or unresolved inputs in use

- **WHEN** a socket blocks insertion
- **THEN** the operation must locate the obstruction and flag the joint as inaccessible.
