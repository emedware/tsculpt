# axis-rotation Specification

## Purpose

Provide predictable axis rotation behavior across the supported geometry workflows and their consumers.

## Requirements

### Requirement: Reliable axis rotation

The system SHALL satisfy the following observable behavior for supported inputs.

#### Scenario: Regression behavior

- **WHEN** users rotate a mesh around (-1,0,0) through angle a
- **THEN** the result agrees with rotateX(-a), including transformed vertices